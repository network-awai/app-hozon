// Drive parts: file and folder rows, the folder picker, role labels, the
// share dialog with the consent step, and adding content (seal + upload).
import { DeviceHost, File, Folder, registerDeviceHost, sealEncryptedFile } from "@app/osdk";
import type { Osdk } from "@osdk/client";
import { useOsdkObjects } from "@osdk/react";
import { useCallback, useState } from "react";
import { ME } from "../../osdk/fixtures.mts";
import { sha256Bytes } from "../../osdk/sha256.mts";
import { DEFAULT_SHARE_DAYS, SHARE_DAYS, shareEnd } from "../../osdk/share-term.mts";
import { useDriveKeep } from "../osdk/driveKeep";
import { MIN_SHARE_PASSPHRASE_LENGTH, type ShareLinkPolicy } from "../osdk/shareLink";
import { Button, Dialog, Empty, Field, consentShare, formatBytes, formatDateTime, newId, nowIso, useAction, useApp, type ConsentReceipt } from "../ui/kit";

export type FileObj = Osdk.Instance<File>;
export type FolderObj = Osdk.Instance<Folder>;

/**
 * The device owner's renrakusaki Person key. Until the contacts app provides
 * an owner card, the app uses the synthetic owner of the sample data.
 */
export const OWNER = ME;

export const ROLE_LABEL: Readonly<Record<string, string>> = { reader: "閲覧者", commenter: "閲覧者（コメント可）", writer: "編集者", manager: "管理者" };

export function fileIcon(mime: unknown): string {
  const m = String(mime ?? "");
  if (m.startsWith("image/")) return "🖼";
  if (m.startsWith("video/")) return "🎞";
  if (m.startsWith("audio/")) return "♪";
  if (m === "application/pdf") return "📕";
  if (m.includes("sheet") || m.includes("excel")) return "▦";
  if (m.startsWith("text/")) return "📄";
  return "•";
}

export function FileList({ files, onOpen, empty, meta, actions }: { files: FileObj[] | undefined; onOpen?: (f: FileObj) => void; empty: string; meta?: (f: FileObj) => string; actions?: (f: FileObj) => React.ReactNode }) {
  if (!files) return null;
  if (files.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="row-list" aria-label="ファイル">
      {files.map((f) => (
        <li className="row" key={f.fileId}>
          <span className="row__icon" aria-hidden="true">
            {fileIcon(f.mimeType)}
          </span>
          <button type="button" className="row__main" onClick={onOpen ? () => onOpen(f) : undefined} disabled={!onOpen}>
            <span className="row__title">
              {f.fileName}
              {f.isStarred ? <span aria-label="スター付き"> ★</span> : null}
            </span>
            <span className="row__meta">{meta ? meta(f) : `${formatDateTime(f.modifiedAt)} 更新 · ${formatBytes(f.sizeBytes)}`}</span>
          </button>
          {actions ? <span className="row__actions">{actions(f)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

export function FolderList({ folders, onOpen }: { folders: FolderObj[] | undefined; onOpen: (f: FolderObj) => void }) {
  if (!folders || folders.length === 0) return null;
  return (
    <ul className="row-list" aria-label="フォルダ">
      {folders.map((f) => (
        <li className="row" key={f.folderId}>
          <span className="row__icon" aria-hidden="true">📁</span>
          <button type="button" className="row__main" onClick={() => onOpen(f)}>
            <span className="row__title">{f.folderName}</span>
            <span className="row__meta">フォルダ</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Destination folder in the same place (My Drive or one shared drive). */
export function FolderPicker({ sharedSpaceId, exclude, onPick, onClose }: { sharedSpaceId?: string; exclude?: string; onPick: (f: FolderObj) => Promise<boolean>; onClose: () => void }) {
  const { data } = useOsdkObjects(Folder, { where: { lifecycleState: "active" }, orderBy: { folderName: "asc" } });
  const [busy, setBusy] = useState(false);
  const folders = (data ?? []).filter((f) => (f.sharedSpaceId ?? "") === (sharedSpaceId ?? "") && f.folderId !== exclude);
  return (
    <Dialog title="移動先のフォルダ" onClose={onClose} footer={<Button kind="text" onClick={onClose}>キャンセル</Button>}>
      {data && folders.length === 0 ? <Empty>移動できるフォルダがありません。</Empty> : null}
      <ul className="row-list">
        {folders.map((f) => (
          <li className="row" key={f.folderId}>
            <span className="row__icon" aria-hidden="true">📁</span>
            <button
              type="button"
              className="row__main"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const ok = await onPick(f as FolderObj);
                setBusy(false);
                if (ok) onClose();
              }}
            >
              <span className="row__title">{f.folderName}</span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

export interface SealedContent {
  readonly encryptedRecordId: string;
  readonly sizeBytes: number;
  readonly contentSha256: string;
  readonly mimeType: string;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Records new content on this device: registers the device the first time,
 * keeps the bytes in the device's Drive storage, then seals a record of them
 * (size and SHA-256). A browser has no such storage and keeps only the record.
 */
export function useSealContent() {
  const { data: devices } = useOsdkObjects(DeviceHost, { where: { isOnline: true } });
  const register = useAction(registerDeviceHost);
  const seal = useAction(sealEncryptedFile);
  const keep = useDriveKeep();
  const { notify } = useApp();
  return useCallback(
    async (bytes: Uint8Array, mimeType: string): Promise<SealedContent | undefined> => {
      let deviceHostId = devices?.[0]?.deviceHostId;
      if (!deviceHostId) {
        deviceHostId = newId("dev");
        const ok = await register.run({ deviceHostId, deviceName: "この端末", platformType: /Android/i.test(navigator.userAgent) ? "android" : "web", registeredAt: nowIso(), attestationScore: 1 });
        if (!ok) return undefined;
      }
      const contentSha256 = hex(sha256Bytes(bytes));
      try {
        await keep?.put(contentSha256, bytes);
      } catch (error) {
        notify(/storage-full/.test(String(error)) ? "空き容量が足りないため、保存できませんでした。" : /file-too-large/.test(String(error)) ? "256 MB を超えるファイルは保存できません。" : "保存できませんでした。もう一度お試しください。", "error");
        return undefined;
      }
      const encryptedRecordId = newId("rec");
      const ok = await seal.run({ encryptedRecordId, ciphertextSizeBytes: bytes.length, ciphertextSha256: contentSha256, deviceHostId, sealedAt: nowIso() });
      return ok ? { encryptedRecordId, sizeBytes: bytes.length, contentSha256, mimeType } : undefined;
    },
    [devices, register, seal, keep, notify],
  );
}

/** Pick a file from the device, or write a short text, then hand back its bytes. */
export function ContentDialog({ title, askName, onContent, onClose, children }: { title: string; askName: boolean; children?: React.ReactNode; onContent: (name: string, bytes: Uint8Array, mimeType: string) => Promise<boolean>; onClose: () => void }) {
  const [mode, setMode] = useState<"text" | "pick">("text");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<globalThis.File | null>(null);
  const [busy, setBusy] = useState(false);
  const keep = useDriveKeep();
  const ready = mode === "text" ? (!askName || name.trim()) && text.length > 0 : Boolean(picked);
  const submit = async () => {
    setBusy(true);
    let ok = false;
    // A written text without an extension is saved as .txt.
    const n = name.trim();
    if (mode === "text") ok = await onContent(!askName || /\.[A-Za-z0-9]{1,8}$/.test(n) ? n : `${n}.txt`, new TextEncoder().encode(text), "text/plain");
    else if (picked) ok = await onContent(picked.name, new Uint8Array(await picked.arrayBuffer()), picked.type || "application/octet-stream");
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button kind="text" onClick={onClose}>キャンセル</Button>
          <Button kind="primary" disabled={!ready || busy} aria-busy={busy} onClick={submit}>保存</Button>
        </>
      }
    >
      <fieldset className="choice">
        <legend>追加する内容</legend>
        <label>
          <input type="radio" name="content-mode" checked={mode === "text"} onChange={() => setMode("text")} />
          <span>テキストを書く</span>
        </label>
        <label>
          <input type="radio" name="content-mode" checked={mode === "pick"} onChange={() => setMode("pick")} />
          <span>端末のファイルを選ぶ</span>
        </label>
      </fieldset>
      {mode === "text" ? (
        <>
          {askName ? <Field label="ファイル名">{(id) => <input id={id} value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />}</Field> : null}
          <Field label="内容">{(id) => <textarea id={id} rows={5} maxLength={65536} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
        </>
      ) : (
        <Field label="ファイル">{(id) => <input id={id} type="file" onChange={(e) => setPicked(e.target.files?.[0] ?? null)} />}</Field>
      )}
      {children}
      <p className="awai-muted awai-caption">
        {keep?.mode === "web-crypto-vault"
          ? "内容はこのブラウザの暗号化保管庫（AES-256-GCM）に保存します。外部には送りません。"
          : keep
            ? "内容はこの端末に保存します。外部には送りません。"
            : "ここでは名前と大きさだけを記録します。内容は保存しません。"}
      </p>
    </Dialog>
  );
}

export interface ShareChoice {
  readonly granteeKind: "person" | "link";
  readonly granteePersonId?: string;
  readonly role: string;
  readonly containsPersonalData: boolean;
}

export interface ShareLinkPolicySelection {
  readonly mode: ShareLinkPolicy;
  readonly passphrase?: string;
}

/** Who and which role, then the KOTOBA-164 consent step computed from the ontology rule. */
export function ShareDialog({
  title,
  actionApiName,
  what,
  roles,
  allowLink = true,
  onShare,
  onClose,
}: {
  title: string;
  actionApiName: "share-file" | "share-folder" | "add-shared-space-member";
  what: string;
  roles: readonly string[];
  allowLink?: boolean;
  onShare: (choice: ShareChoice, receipt: ConsentReceipt, days: number, linkPolicy?: ShareLinkPolicySelection) => Promise<boolean>;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"person" | "link">("person");
  const [personId, setPersonId] = useState("");
  const [role, setRole] = useState(roles[0]);
  const [personal, setPersonal] = useState(true);
  const [days, setDays] = useState<number>(DEFAULT_SHARE_DAYS);
  const [linkMode, setLinkMode] = useState<ShareLinkPolicy>("fragment-key");
  const [passphrase, setPassphrase] = useState("");
  // A member of a shared drive stays until removed; a share ends by itself.
  const ends = actionApiName !== "add-shared-space-member";
  const showLinkPolicy = kind === "link" && actionApiName === "share-file";
  const passphraseOk = !showLinkPolicy || linkMode !== "passphrase-protected" || passphrase.trim().length >= MIN_SHARE_PASSPHRASE_LENGTH;
  const ready = (kind === "link" || /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(personId.trim())) && passphraseOk;
  const choice: ShareChoice = { granteeKind: kind, ...(kind === "person" ? { granteePersonId: personId.trim() } : {}), role, containsPersonalData: personal };
  const [busy, setBusy] = useState(false);
  const begin = async () => {
    setBusy(true);
    const receipt: ConsentReceipt = { consentReceiptId: newId("consent"), consentScope: kind === "link" || personal ? "owner" : "confirm", actor: "user" };
    const policy: ShareLinkPolicySelection | undefined = showLinkPolicy
      ? { mode: linkMode, ...(linkMode === "passphrase-protected" ? { passphrase } : {}) }
      : undefined;
    const ok = await consentShare({ actionApiName, choice }, () => onShare(choice, receipt, days, policy));
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button kind="text" onClick={onClose}>キャンセル</Button>
          <Button kind="primary" disabled={!ready || busy} aria-busy={busy} onClick={() => void begin()}>共有する</Button>
        </>
      }
    >
      {allowLink ? (
        <fieldset className="choice">
          <legend>共有する相手</legend>
          <label>
            <input type="radio" name="grantee" checked={kind === "person"} onChange={() => setKind("person")} />
            <span>連絡先の人</span>
          </label>
          <label>
            <input type="radio" name="grantee" checked={kind === "link"} onChange={() => setKind("link")} />
            <span>リンクを知っている人</span>
          </label>
        </fieldset>
      ) : null}
      {kind === "person" ? (
        <Field label="連絡先の ID" hint="「連絡先」アプリで相手を開くと ID が表示されます。">
          {(id) => <input id={id} value={personId} maxLength={120} autoCapitalize="none" onChange={(e) => setPersonId(e.target.value)} />}
        </Field>
      ) : null}
      <Field label="権限">
        {(id) => (
          <select id={id} value={role} onChange={(e) => setRole(e.target.value)}>
            {roles.map((r) => (
              <option key={r} value={r}>{ROLE_LABEL[r]}</option>
            ))}
          </select>
        )}
      </Field>
      {showLinkPolicy ? (
        <>
          <fieldset className="choice">
            <legend>リンクの保護方法</legend>
            <label>
              <input type="radio" name="link-policy" checked={linkMode === "fragment-key"} onChange={() => setLinkMode("fragment-key")} />
              <span>URL フラグメント鍵（推奨・サーバ非送信）</span>
            </label>
            <label>
              <input type="radio" name="link-policy" checked={linkMode === "passphrase-protected"} onChange={() => setLinkMode("passphrase-protected")} />
              <span>パスフレーズ保護</span>
            </label>
          </fieldset>
          {linkMode === "passphrase-protected" ? (
            <Field label="共有パスフレーズ" hint={`${MIN_SHARE_PASSPHRASE_LENGTH} 文字以上。記録や URL には保存しません。`}>
              {(id) => <input id={id} type="password" value={passphrase} autoComplete="new-password" onChange={(e) => setPassphrase(e.target.value)} />}
            </Field>
          ) : null}
        </>
      ) : null}
      {ends ? (
        <Field label="期限" hint={`${formatDateTime(shareEnd(nowIso(), days))}に共有が終わります。`}>
          {(id) => (
            <select id={id} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {SHARE_DAYS.map((d) => (
                <option key={d} value={d}>{d === 365 ? "1 年" : `${d} 日`}</option>
              ))}
            </select>
          )}
        </Field>
      ) : null}
      <label className="consent-check">
        <input type="checkbox" checked={personal} onChange={(e) => setPersonal(e.target.checked)} />
        <span>個人に関わる情報を含む</span>
      </label>
    </Dialog>
  );
}
