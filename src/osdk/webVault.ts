// Local encrypted WebCrypto vault for the static Web/PWA build of Awai Drive (Hozon).
// Stores AES-256-GCM ciphertext blocks and ontology records in IndexedDB (falling
// back to session memory when IndexedDB is unavailable). Never writes raw keys to
// localStorage or logs, and reports honest local-only vs verified-remote sync state.
import { sha256Bytes } from "../../osdk/sha256.mts";
import type { DriveKeep, VaultConnectionState, WebVaultStats } from "./driveKeep";
import type { RecordStore } from "./localOntologyEngine";

export const WEB_VAULT_DB = "awai-hozon-vault-v1";
export const WEB_VAULT_BLOCK_SCHEMA = "awai.hozon.encrypted-block.v1";
export const WEB_VAULT_MAX_BYTES = 256 * 1024 * 1024;
export const CANNOT_NOTICE_ROLLBACK_TEXT =
  "端末やブラウザの保存領域全体を前の状態に戻すと、内容も古くなります。その巻き戻しは、この端末だけでは検出できません。";

const STORE_KEYS = "keys";
const STORE_BLOCKS = "blocks";
const STORE_RECORDS = "records";
const VAULT_KEY_ID = "primary-aes-gcm-256";
const RECORDS_ID = "ontology-records";
const SHA256_HEX = /^[0-9a-f]{64}$/;

export interface EncryptedBlock {
  readonly schema: typeof WEB_VAULT_BLOCK_SCHEMA;
  readonly alg: "AES-256-GCM";
  readonly ivBase64: string;
  readonly ciphertext: Uint8Array;
  readonly plaintextSha256: string;
  readonly plaintextBytes: number;
  readonly ciphertextSha256: string;
  readonly ciphertextBytes: number;
  readonly sealedAt: string;
}

export interface RemoteSyncProof {
  readonly origin: string;
  readonly receiptCid: string;
  readonly verifiedAt: string;
}

export interface OpenWebVaultOptions {
  readonly before?: { read(): Promise<{ revision: number; data: unknown }> };
  readonly remoteSync?: RemoteSyncProof | null;
  readonly forceMemory?: boolean;
  /** Optional backing map used by tests to inspect or tamper ciphertext directly. */
  readonly backingBlocks?: Map<string, EncryptedBlock>;
  readonly now?: () => string;
}

export interface WebVaultKeep extends DriveKeep {
  readonly mode: "web-crypto-vault";
  readBytes(sha256: string): Promise<Uint8Array>;
  download(sha256: string, name: string, mimeType?: string): Promise<void>;
  vaultStats(): Promise<WebVaultStats>;
  connectionState(): VaultConnectionState;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function safeDownloadName(name: string): string {
  const cleaned = name.replace(/[\u0000-\u001f\u007f/\\]+/g, "_").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return "download";
  return cleaned.slice(0, 160);
}

function blockAad(plaintextSha256: string): ArrayBuffer {
  return toArrayBuffer(new TextEncoder().encode(`awai.hozon.block.v1:${plaintextSha256}`));
}

function isValidRemoteSync(proof: RemoteSyncProof | null | undefined): proof is RemoteSyncProof {
  if (!proof || typeof proof.origin !== "string" || typeof proof.receiptCid !== "string" || typeof proof.verifiedAt !== "string") {
    return false;
  }
  if (!proof.receiptCid.trim() || !Number.isFinite(Date.parse(proof.verifiedAt))) return false;
  try {
    const parsed = new URL(proof.origin);
    return parsed.protocol === "https:" && parsed.username === "" && parsed.password === "";
  } catch {
    return false;
  }
}

interface StoredRecordEnvelope {
  readonly revision: number;
  readonly data: unknown;
}

interface VaultBackend {
  readonly persistence: "indexeddb" | "memory-session";
  getKey(): Promise<CryptoKey>;
  getBlock(sha256: string): Promise<EncryptedBlock | undefined>;
  putBlock(block: EncryptedBlock): Promise<void>;
  deleteBlock(sha256: string): Promise<void>;
  listBlocks(): Promise<EncryptedBlock[]>;
  readRecord(): Promise<StoredRecordEnvelope>;
  writeRecord(envelope: StoredRecordEnvelope): Promise<void>;
}

async function generateVaultKey(): Promise<CryptoKey> {
  return globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

function createMemoryBackend(backingBlocks?: Map<string, EncryptedBlock>): VaultBackend {
  const blocks = backingBlocks ?? new Map<string, EncryptedBlock>();
  let key: CryptoKey | undefined;
  let saved: StoredRecordEnvelope = { revision: 0, data: null };
  return {
    persistence: "memory-session",
    async getKey() {
      if (!key) key = await generateVaultKey();
      return key;
    },
    async getBlock(sha256) {
      return blocks.get(sha256);
    },
    async putBlock(block) {
      blocks.set(block.plaintextSha256, block);
    },
    async deleteBlock(sha256) {
      blocks.delete(sha256);
    },
    async listBlocks() {
      return [...blocks.values()];
    },
    async readRecord() {
      return { revision: saved.revision, data: saved.data };
    },
    async writeRecord(envelope) {
      saved = { revision: envelope.revision, data: JSON.parse(JSON.stringify(envelope.data)) };
    },
  };
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("storage-unavailable"));
  });
}

function idbDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("storage-unavailable"));
    tx.onabort = () => reject(tx.error ?? new Error("storage-unavailable"));
  });
}

async function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = globalThis.indexedDB.open(WEB_VAULT_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KEYS)) db.createObjectStore(STORE_KEYS);
      if (!db.objectStoreNames.contains(STORE_BLOCKS)) db.createObjectStore(STORE_BLOCKS, { keyPath: "plaintextSha256" });
      if (!db.objectStoreNames.contains(STORE_RECORDS)) db.createObjectStore(STORE_RECORDS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("storage-unavailable"));
  });
}

async function createIndexedDbBackend(): Promise<VaultBackend> {
  const db = await openIndexedDb();
  let cachedKey: CryptoKey | undefined;
  return {
    persistence: "indexeddb",
    async getKey() {
      if (cachedKey) return cachedKey;
      const readTx = db.transaction(STORE_KEYS, "readonly");
      const existing = (await idbReq(readTx.objectStore(STORE_KEYS).get(VAULT_KEY_ID))) as CryptoKey | undefined;
      if (existing) {
        cachedKey = existing;
        return existing;
      }
      const created = await generateVaultKey();
      const writeTx = db.transaction(STORE_KEYS, "readwrite");
      writeTx.objectStore(STORE_KEYS).put(created, VAULT_KEY_ID);
      await idbDone(writeTx);
      cachedKey = created;
      return created;
    },
    async getBlock(sha256) {
      const tx = db.transaction(STORE_BLOCKS, "readonly");
      return (await idbReq(tx.objectStore(STORE_BLOCKS).get(sha256))) as EncryptedBlock | undefined;
    },
    async putBlock(block) {
      const tx = db.transaction(STORE_BLOCKS, "readwrite");
      tx.objectStore(STORE_BLOCKS).put(block);
      await idbDone(tx);
    },
    async deleteBlock(sha256) {
      const tx = db.transaction(STORE_BLOCKS, "readwrite");
      tx.objectStore(STORE_BLOCKS).delete(sha256);
      await idbDone(tx);
    },
    async listBlocks() {
      const tx = db.transaction(STORE_BLOCKS, "readonly");
      return ((await idbReq(tx.objectStore(STORE_BLOCKS).getAll())) as EncryptedBlock[]) ?? [];
    },
    async readRecord() {
      const tx = db.transaction(STORE_RECORDS, "readonly");
      const saved = (await idbReq(tx.objectStore(STORE_RECORDS).get(RECORDS_ID))) as StoredRecordEnvelope | undefined;
      return saved ?? { revision: 0, data: null };
    },
    async writeRecord(envelope) {
      const tx = db.transaction(STORE_RECORDS, "readwrite");
      tx.objectStore(STORE_RECORDS).put(envelope, RECORDS_ID);
      await idbDone(tx);
    },
  };
}

async function estimateBrowserStorage(): Promise<{ quotaBytes: number | null; usageBytes: number | null }> {
  try {
    const estimate = await globalThis.navigator?.storage?.estimate?.();
    if (!estimate) return { quotaBytes: null, usageBytes: null };
    return {
      quotaBytes: typeof estimate.quota === "number" && Number.isFinite(estimate.quota) ? estimate.quota : null,
      usageBytes: typeof estimate.usage === "number" && Number.isFinite(estimate.usage) ? estimate.usage : null,
    };
  } catch {
    return { quotaBytes: null, usageBytes: null };
  }
}

export async function encryptBlockWithKey(
  key: CryptoKey,
  plaintextSha256: string,
  bytes: Uint8Array,
  sealedAt: string,
): Promise<EncryptedBlock> {
  if (!SHA256_HEX.test(plaintextSha256)) throw new Error("invalid-sha256");
  if (bytes.byteLength > WEB_VAULT_MAX_BYTES) throw new Error("file-too-large");
  if (hex(sha256Bytes(bytes)) !== plaintextSha256) throw new Error("integrity-mismatch");
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: blockAad(plaintextSha256) },
    key,
    toArrayBuffer(bytes),
  );
  const ciphertext = new Uint8Array(encrypted);
  return {
    schema: WEB_VAULT_BLOCK_SCHEMA,
    alg: "AES-256-GCM",
    ivBase64: bytesToBase64(iv),
    ciphertext,
    plaintextSha256,
    plaintextBytes: bytes.byteLength,
    ciphertextSha256: hex(sha256Bytes(ciphertext)),
    ciphertextBytes: ciphertext.byteLength,
    sealedAt,
  };
}

export async function decryptBlockWithKey(key: CryptoKey, expectedSha256: string, block: EncryptedBlock): Promise<Uint8Array> {
  if (!SHA256_HEX.test(expectedSha256)) throw new Error("invalid-sha256");
  if (block.schema !== WEB_VAULT_BLOCK_SCHEMA || block.alg !== "AES-256-GCM" || block.plaintextSha256 !== expectedSha256) {
    throw new Error("integrity-mismatch");
  }
  const ciphertext = block.ciphertext instanceof Uint8Array ? block.ciphertext : new Uint8Array(block.ciphertext);
  if (hex(sha256Bytes(ciphertext)) !== block.ciphertextSha256) {
    throw new Error("integrity-mismatch");
  }
  const iv = base64ToBytes(block.ivBase64);
  if (iv.byteLength !== 12) throw new Error("integrity-mismatch");
  let plainBuffer: ArrayBuffer;
  try {
    plainBuffer = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: blockAad(expectedSha256) },
      key,
      toArrayBuffer(ciphertext),
    );
  } catch {
    throw new Error("integrity-mismatch");
  }
  const plain = new Uint8Array(plainBuffer);
  if (plain.byteLength !== block.plaintextBytes || hex(sha256Bytes(plain)) !== expectedSha256) {
    throw new Error("integrity-mismatch");
  }
  return plain;
}

export async function openWebVault(options: OpenWebVaultOptions = {}): Promise<WebVaultKeep> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("webcrypto-unavailable");
  }
  const now = options.now ?? (() => new Date().toISOString());
  let backend: VaultBackend;
  if (!options.forceMemory && !options.backingBlocks && typeof globalThis.indexedDB !== "undefined") {
    try {
      backend = await createIndexedDbBackend();
    } catch {
      backend = createMemoryBackend(options.backingBlocks);
    }
  } else {
    backend = createMemoryBackend(options.backingBlocks);
  }
  // Ensure the vault key exists before returning so read/write paths stay predictable.
  await backend.getKey();

  const verifiedRemote = isValidRemoteSync(options.remoteSync) ? options.remoteSync : null;
  let writeQueue: Promise<unknown> = Promise.resolve();

  const writeRecord = async ({ expectedRevision, data }: { expectedRevision: number; data: unknown }) => {
    const run = async () => {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error("invalid-revision");
      const current = await backend.readRecord();
      if (current.revision !== expectedRevision) throw new Error("state-conflict");
      const next: StoredRecordEnvelope = { revision: expectedRevision + 1, data };
      await backend.writeRecord(next);
      return { revision: next.revision };
    };
    const nextPromise = writeQueue.catch(() => undefined).then(run);
    writeQueue = nextPromise;
    return nextPromise;
  };

  const store: RecordStore = {
    async read() {
      const saved = await backend.readRecord();
      if (saved.revision > 0 || !options.before) return saved;
      try {
        const old = await options.before.read();
        if (!old.revision) return saved;
        const written = await writeRecord({ expectedRevision: 0, data: old.data });
        return { revision: written.revision, data: old.data };
      } catch {
        return saved;
      }
    },
    write: writeRecord,
  };

  const readBytes = async (sha256: string): Promise<Uint8Array> => {
    if (!SHA256_HEX.test(sha256)) throw new Error("content-missing");
    const block = await backend.getBlock(sha256);
    if (!block) throw new Error("content-missing");
    const key = await backend.getKey();
    return decryptBlockWithKey(key, sha256, block);
  };

  const download = async (sha256: string, name: string, mimeType = "application/octet-stream"): Promise<void> => {
    const bytes = await readBytes(sha256);
    if (typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      throw new Error("download-unavailable");
    }
    const blob = new Blob([toArrayBuffer(bytes)], { type: mimeType || "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = safeDownloadName(name);
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  return {
    mode: "web-crypto-vault",
    store,
    async put(sha256, bytes) {
      const key = await backend.getKey();
      const block = await encryptBlockWithKey(key, sha256, bytes, now());
      await backend.putBlock(block);
    },
    readBytes,
    async text(sha256) {
      return new TextDecoder().decode(await readBytes(sha256));
    },
    download,
    async open(sha256, name) {
      await download(sha256, name);
    },
    async drop(sha256) {
      if (!SHA256_HEX.test(sha256)) return;
      await backend.deleteBlock(sha256);
    },
    async earlier() {
      return [];
    },
    async refer() {
      throw new Error("unsupported-operation");
    },
    async vaultStats(): Promise<WebVaultStats> {
      const blocks = await backend.listBlocks();
      const storage = await estimateBrowserStorage();
      return {
        blockCount: blocks.length,
        plaintextBytes: blocks.reduce((sum, b) => sum + b.plaintextBytes, 0),
        ciphertextBytes: blocks.reduce((sum, b) => sum + b.ciphertextBytes, 0),
        persistence: backend.persistence,
        quotaBytes: storage.quotaBytes,
        usageBytes: storage.usageBytes,
      };
    },
    connectionState(): VaultConnectionState {
      return {
        mode: verifiedRemote ? "remote-synced" : "local-webcrypto",
        encryptionLabel: "AES-256-GCM（ブラウザ暗号化保管庫）",
        remoteSyncConnected: Boolean(verifiedRemote),
        remoteOrigin: verifiedRemote?.origin ?? null,
        receiptVerified: Boolean(verifiedRemote),
        receiptCid: verifiedRemote?.receiptCid ?? null,
        verifiedAt: verifiedRemote?.verifiedAt ?? null,
        cannotNoticeRollback: true,
        rollbackNotice: CANNOT_NOTICE_ROLLBACK_TEXT,
      };
    },
  };
}
