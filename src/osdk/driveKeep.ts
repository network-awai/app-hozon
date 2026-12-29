// What the Drive screens keep on an Android device (AWAI-4697): the records in one file, and the content of
// each file by its SHA-256. Both are on disk before a save is confirmed (DriveStore.java). WebView storage
// is not used for it: it is written seconds later and holds 128 KiB. A browser has only that, and keeps no content.
import { createContext, useContext } from "react";
import type { LocalOntologyEngine, RecordStore } from "./localOntologyEngine";
import { sha256Hex } from "../../osdk/sha256.mts";

type Invoke = (command: string, args: Record<string, unknown>) => Promise<unknown>;
const PART = 60_000;

/** A file or folder that an earlier version of the app saved. It stays where it is. */
export interface EarlierEntry {
  readonly path: string;
  readonly directory: boolean;
  readonly bytes: number;
  readonly modifiedAt: number;
  readonly mime: string;
}

export interface WebVaultStats {
  readonly blockCount: number;
  readonly plaintextBytes: number;
  readonly ciphertextBytes: number;
  readonly persistence: "indexeddb" | "memory-session";
  readonly quotaBytes: number | null;
  readonly usageBytes: number | null;
}

export interface VaultConnectionState {
  readonly mode: "local-webcrypto" | "remote-synced";
  readonly encryptionLabel: string;
  readonly remoteSyncConnected: boolean;
  readonly remoteOrigin: string | null;
  readonly receiptVerified: boolean;
  readonly receiptCid: string | null;
  readonly verifiedAt: string | null;
  readonly cannotNoticeRollback: true;
  readonly rollbackNotice: string;
}

export interface DriveKeep {
  readonly mode?: "android-drive-store" | "web-crypto-vault";
  readonly store: RecordStore;
  put(sha256: string, bytes: Uint8Array): Promise<void>;
  text(sha256: string): Promise<string>;
  open(sha256: string, name: string): Promise<void>;
  drop(sha256: string): Promise<void>;
  earlier(): Promise<EarlierEntry[]>;
  /** Makes the content of an earlier file readable by its SHA-256. */
  refer(path: string): Promise<{ sha256: string; bytes: number }>;
  readBytes?(sha256: string): Promise<Uint8Array>;
  download?(sha256: string, name: string, mimeType?: string): Promise<void>;
  vaultStats?(): Promise<WebVaultStats>;
  connectionState?(): VaultConnectionState;
}

/** `before` holds what a build without this store saved in the WebView. It is taken over once and left there. */
export async function openDriveKeep(invoke: Invoke | undefined, before: { read(): Promise<{ revision: number; data: unknown }> }): Promise<DriveKeep | null> {
  if (!invoke) return null;
  const call = async <T>(op: string, extra: Record<string, unknown> = {}): Promise<T> => {
    try {
      return (await invoke("drive_call", { request: { op, ...extra } })) as T;
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  };
  const read = async () => {
    const saved = await call<{ revision: number; state: string }>("storeRead");
    return { revision: saved.revision, data: saved.revision ? (JSON.parse(saved.state) as unknown) : null };
  };
  const write = async ({ expectedRevision, data }: { expectedRevision: number; data: unknown }) => {
    const { revision } = await call<{ revision: number }>("storeWrite", { expectedRevision, state: JSON.stringify(data) });
    return { revision };
  };
  try {
    await call("storeRead");
  } catch (error) {
    // macOS has no such store yet. Any other error is the engine's to report: it stops saving and keeps the file.
    if (/android-adapter-required|unsupported-operation/.test(String(error))) return null;
  }
  return {
    store: {
      async read() {
        const saved = await read();
        if (saved.revision) return saved;
        const old = await before.read();
        if (!old.revision) return saved;
        return { ...(await write({ expectedRevision: 0, data: old.data })), data: old.data };
      },
      write,
    },
    async put(sha256, bytes) {
      let at = 0;
      do {
        const part = bytes.subarray(at, at + PART);
        await call("contentPut", { sha256, part: btoa(Array.from(part, (b) => String.fromCharCode(b)).join("")), first: at === 0, last: at + PART >= bytes.length });
        at += PART;
      } while (at < bytes.length);
    },
    text: async (sha256) => (await call<{ text: string }>("contentText", { sha256 })).text,
    open: (sha256, name) => call("contentOpen", { sha256, name, lang: "ja" }),
    drop: (sha256) => call("contentDrop", { sha256 }),
    earlier: async () => (await call<{ entries: EarlierEntry[] }>("earlierFiles")).entries,
    refer: (path) => call("contentRefer", { path }),
  };
}

const KeepContext = createContext<DriveKeep | null>(null);
export const DriveKeepProvider = KeepContext.Provider;
export const useDriveKeep = () => useContext(KeepContext);

const BATCH = 20;
const idOf = (path: string) => sha256Hex(path).slice(0, 32);

/**
 * Shows in the new screens what an earlier version saved. A path is handled once: its records and the note that
 * it is done are saved together, so an interrupted run goes on and a file deleted later does not come back.
 * Files that another app shares into Drive are saved the same way and appear with the next start.
 */
export async function carryOver(keep: DriveKeep, engine: LocalOntologyEngine, owner: string, changed: () => void): Promise<{ added: number; left: number }> {
  const todo = (await keep.earlier()).filter((e) => !engine.carried.has(e.path));
  if (!todo.length) return { added: 0, left: 0 };
  let added = 0;
  let left = 0;
  const active = (id: string) => engine.getObject("Folder", id)?.lifecycleState === "active";
  type Submit = Parameters<Parameters<LocalOntologyEngine["submitAll"]>[0]>[0];
  /** The name is changed only when it is taken or not allowed; the entry is never left out for its name. */
  const named = (submit: Submit, action: "create-folder" | "upload-file", key: string, name: string, path: string, params: Record<string, unknown>) => {
    const dot = action === "upload-file" ? name.lastIndexOf(".") : -1;
    const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    return [name, `${stem}（以前のもの）${end}`, `以前のもの ${idOf(path).slice(0, 8)}${end}`].some((n) => submit(action, { ...params, [key]: n }));
  };
  /** Files that lay outside a folder, or in one that is in the trash now. */
  const loose = (submit: Submit): string => {
    for (let n = 1; ; n++) {
      const folderId = n === 1 ? "old-loose" : `old-loose-${n}`;
      if (active(folderId)) return folderId;
      if (engine.getObject("Folder", folderId)) continue;
      if (!named(submit, "create-folder", "folderName", "この端末のファイル", folderId, { folderId, ownerPersonId: owner })) throw new Error("carry-over-folder");
      return folderId;
    }
  };
  const parts = (path: string) => {
    const at = path.lastIndexOf("/");
    return { parent: at < 0 ? "" : path.slice(0, at), name: path.slice(at + 1) };
  };
  const save = async (entries: readonly EarlierEntry[], step: (submit: Submit, e: EarlierEntry) => boolean) => {
    if (!entries.length) return;
    let ok = 0;
    const saved = await engine.submitAll((submit) => entries.filter((e) => step(submit, e) && ++ok).map((e) => e.path));
    if (!saved) ok = 0;
    added += ok;
    left += entries.length - ok;
    changed();
  };

  await save(todo.filter((e) => e.directory), (submit, e) => {
    const { parent, name } = parts(e.path);
    const parentFolderId = parent && active(`old-${idOf(parent)}`) ? `old-${idOf(parent)}` : undefined;
    return named(submit, "create-folder", "folderName", name, e.path, { folderId: `old-${idOf(e.path)}`, ownerPersonId: owner, ...(parentFolderId ? { parentFolderId } : {}) });
  });

  const files = todo.filter((e) => !e.directory);
  for (let at = 0; at < files.length; at += BATCH) {
    const content = new Map<string, { sha256: string; bytes: number }>();
    for (const e of files.slice(at, at + BATCH)) {
      try {
        content.set(e.path, await keep.refer(e.path));
      } catch {
        left += 1;
      }
    }
    await save(files.slice(at, at + BATCH).filter((e) => content.has(e.path)), (submit, e) => {
      const { parent, name } = parts(e.path);
      const { sha256, bytes } = content.get(e.path)!;
      const id = `old-${idOf(e.path)}`;
      const when = new Date(e.modifiedAt).toISOString();
      let deviceHostId = engine.list("DeviceHost").find((d) => d.isOnline)?.deviceHostId;
      if (!deviceHostId) {
        deviceHostId = "old-device";
        if (!submit("register-device-host", { deviceHostId, deviceName: "この端末", platformType: "android", registeredAt: when, attestationScore: 1 })) return false;
      }
      const folder = parent && active(`old-${idOf(parent)}`) ? `old-${idOf(parent)}` : loose(submit);
      if (!submit("seal-encrypted-file", { encryptedRecordId: id, ciphertextSizeBytes: bytes, ciphertextSha256: sha256, deviceHostId, sealedAt: when })) return false;
      return named(submit, "upload-file", "fileName", name, e.path, { fileId: id, mimeType: e.mime, sizeBytes: bytes, contentSha256: sha256, folderId: folder, ownerPersonId: owner, encryptedRecordId: id, modifiedAt: when });
    });
  }
  return { added, left };
}
