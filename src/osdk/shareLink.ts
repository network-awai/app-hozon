// Encrypted, expiring, revocable share links for Hozon (Awai Drive).
// Supports:
//   - "fragment-key": random 256-bit AES-GCM key placed ONLY in URL hash fragment
//     (#hozon-share=<permissionId>.<keyB64Url>), never stored in the envelope.
//   - "passphrase-protected": PBKDF2-HMAC-SHA256 (210,000 iterations) with a random
//     16-byte salt deriving an AES-256-GCM key; passphrase is never stored or logged.
import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";
import { sha256Bytes, sha256Hex } from "../../osdk/sha256.mts";
import { isExpired, shareTermProblem } from "../../osdk/share-term.mts";

export const SHARE_LINK_SCHEMA = "awai.hozon.encrypted-share.v1";
export const SHARE_PAYLOAD_SCHEMA = "awai.hozon.share-payload.v1";
export const SHARE_PBKDF2_ITERATIONS = 210_000;
export const SHARE_FRAGMENT_PREFIX = "#hozon-share=";
export const SHARE_STORAGE_KEY = "awai.hozon.share-envelopes.v1";
export const MIN_SHARE_PASSPHRASE_LENGTH = 8;

const PRIMARY_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const B64URL_KEY_RE = /^[A-Za-z0-9_-]{43}$/;

export type ShareLinkPolicy = "fragment-key" | "passphrase-protected";

export type ShareLinkErrorCode =
  | "share-revoked"
  | "share-expired"
  | "invalid-key"
  | "invalid-passphrase"
  | "integrity-mismatch"
  | "malformed-envelope";

export interface EncryptedShareEnvelope {
  readonly schema: typeof SHARE_LINK_SCHEMA;
  readonly permissionId: string;
  readonly fileId: string;
  readonly policy: ShareLinkPolicy;
  readonly role: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly revokedAt?: string;
  readonly metadataOnly?: boolean;
  readonly saltBase64?: string;
  readonly iterations?: number;
  readonly ivBase64: string;
  readonly ciphertextBase64: string;
  readonly ciphertextSha256: string;
  readonly envelopeDigest: string;
}

export interface CreateEncryptedShareLinkInput {
  readonly permissionId: string;
  readonly fileId: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
  readonly contentSha256: string;
  readonly role: string;
  readonly policy: ShareLinkPolicy;
  readonly passphrase?: string;
  readonly expiresAt: string;
  readonly now: string;
  readonly baseUrl?: string;
  readonly metadataOnly?: boolean;
}

export interface ShareLinkCreateResult {
  readonly envelope: EncryptedShareEnvelope;
  readonly shareUrl: string;
  readonly fragmentKeyPresent: boolean;
}

export interface ParsedShareFragment {
  readonly permissionId: string;
  readonly fragmentKey?: string;
}

export type ShareLinkInspectResult =
  | { readonly ok: true; readonly permissionId: string; readonly fileId: string; readonly policy: ShareLinkPolicy; readonly expiresAt: string; readonly role: string; readonly metadataOnly: boolean }
  | { readonly ok: false; readonly code: ShareLinkErrorCode };

export type ShareLinkOpenResult =
  | {
      readonly ok: true;
      readonly fileId: string;
      readonly fileName: string;
      readonly mimeType: string;
      readonly sizeBytes: number;
      readonly contentSha256: string;
      readonly bytes: Uint8Array;
      readonly metadataOnly: boolean;
    }
  | { readonly ok: false; readonly code: ShareLinkErrorCode };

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

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replaceAll("-", "+").replaceAll("_", "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return base64ToBytes(padded + "=".repeat(padLen));
}

function shareAad(permissionId: string, expiresAt: string): ArrayBuffer {
  return toArrayBuffer(new TextEncoder().encode(`awai.hozon.share.v1:${permissionId}:${expiresAt}`));
}

function computeEnvelopeDigest(envelope: Omit<EncryptedShareEnvelope, "envelopeDigest">): string {
  return sha256Hex(
    JSON.stringify({
      schema: envelope.schema,
      permissionId: envelope.permissionId,
      fileId: envelope.fileId,
      policy: envelope.policy,
      role: envelope.role,
      createdAt: envelope.createdAt,
      expiresAt: envelope.expiresAt,
      revokedAt: envelope.revokedAt ?? null,
      metadataOnly: Boolean(envelope.metadataOnly),
      saltBase64: envelope.saltBase64 ?? null,
      iterations: envelope.iterations ?? null,
      ivBase64: envelope.ivBase64,
      ciphertextSha256: envelope.ciphertextSha256,
    }),
  );
}

async function derivePassphraseKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await globalThis.crypto.subtle.importKey(
    "raw",
    toArrayBuffer(new TextEncoder().encode(passphrase)),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: toArrayBuffer(salt), iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function createEncryptedShareLink(input: CreateEncryptedShareLinkInput): Promise<ShareLinkCreateResult> {
  if (!PRIMARY_KEY_RE.test(input.permissionId)) throw new Error("invalid-permission-id");
  if (!PRIMARY_KEY_RE.test(input.fileId)) throw new Error("invalid-file-id");
  if (!SHA256_HEX_RE.test(input.contentSha256)) throw new Error("invalid-sha256");
  const termErr = shareTermProblem(input.expiresAt, input.now);
  if (termErr) throw new Error(termErr);
  if (!input.metadataOnly && hex(sha256Bytes(input.bytes)) !== input.contentSha256) {
    throw new Error("integrity-mismatch");
  }

  let key: CryptoKey;
  let fragmentKey: string | undefined;
  let saltBase64: string | undefined;
  let iterations: number | undefined;

  if (input.policy === "fragment-key") {
    const rawKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
    fragmentKey = bytesToBase64Url(rawKey);
    key = await globalThis.crypto.subtle.importKey("raw", toArrayBuffer(rawKey), "AES-GCM", false, ["encrypt"]);
  } else {
    const passphrase = input.passphrase ?? "";
    if (passphrase.trim().length < MIN_SHARE_PASSPHRASE_LENGTH) {
      throw new Error("invalid-passphrase");
    }
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    saltBase64 = bytesToBase64(salt);
    iterations = SHARE_PBKDF2_ITERATIONS;
    key = await derivePassphraseKey(passphrase, salt, iterations);
  }

  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const payloadJson = JSON.stringify({
    schema: SHARE_PAYLOAD_SCHEMA,
    fileId: input.fileId,
    fileName: input.fileName,
    mimeType: input.mimeType || "application/octet-stream",
    sizeBytes: input.bytes.byteLength,
    contentSha256: input.contentSha256,
    metadataOnly: Boolean(input.metadataOnly),
    plaintextBase64: bytesToBase64(input.bytes),
  });
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: shareAad(input.permissionId, input.expiresAt) },
    key,
    toArrayBuffer(new TextEncoder().encode(payloadJson)),
  );
  const ciphertext = new Uint8Array(encrypted);
  const baseEnvelope: Omit<EncryptedShareEnvelope, "envelopeDigest"> = {
    schema: SHARE_LINK_SCHEMA,
    permissionId: input.permissionId,
    fileId: input.fileId,
    policy: input.policy,
    role: input.role,
    createdAt: input.now,
    expiresAt: input.expiresAt,
    ...(input.metadataOnly ? { metadataOnly: true } : {}),
    ...(saltBase64 ? { saltBase64, iterations } : {}),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(ciphertext),
    ciphertextSha256: hex(sha256Bytes(ciphertext)),
  };
  const envelope: EncryptedShareEnvelope = {
    ...baseEnvelope,
    envelopeDigest: computeEnvelopeDigest(baseEnvelope),
  };
  const base = input.baseUrl ?? "";
  const hash = fragmentKey ? `${SHARE_FRAGMENT_PREFIX}${input.permissionId}.${fragmentKey}` : `${SHARE_FRAGMENT_PREFIX}${input.permissionId}`;
  return {
    envelope,
    shareUrl: `${base}${hash}`,
    fragmentKeyPresent: Boolean(fragmentKey),
  };
}

export function parseShareFragment(urlOrHash: string): ParsedShareFragment | null {
  if (typeof urlOrHash !== "string") return null;
  const idx = urlOrHash.indexOf(SHARE_FRAGMENT_PREFIX);
  if (idx < 0) return null;
  const value = urlOrHash.slice(idx + SHARE_FRAGMENT_PREFIX.length).trim();
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot < 0) {
    return PRIMARY_KEY_RE.test(value) ? { permissionId: value } : null;
  }
  const permissionId = value.slice(0, dot);
  const fragmentKey = value.slice(dot + 1);
  if (!PRIMARY_KEY_RE.test(permissionId) || !B64URL_KEY_RE.test(fragmentKey)) return null;
  return { permissionId, fragmentKey };
}

export function inspectShareLink(
  envelope: EncryptedShareEnvelope | null | undefined,
  options: { readonly now: string; readonly permissionState?: string },
): ShareLinkInspectResult {
  if (!envelope || typeof envelope !== "object") return { ok: false, code: "malformed-envelope" };
  if (
    envelope.schema !== SHARE_LINK_SCHEMA ||
    !PRIMARY_KEY_RE.test(envelope.permissionId) ||
    !PRIMARY_KEY_RE.test(envelope.fileId) ||
    (envelope.policy !== "fragment-key" && envelope.policy !== "passphrase-protected") ||
    typeof envelope.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(envelope.expiresAt)) ||
    typeof envelope.envelopeDigest !== "string"
  ) {
    return { ok: false, code: "malformed-envelope" };
  }
  if (options.permissionState === "revoked" || Boolean(envelope.revokedAt)) {
    return { ok: false, code: "share-revoked" };
  }
  if (isExpired(envelope, options.now)) {
    return { ok: false, code: "share-expired" };
  }
  if (!SHA256_HEX_RE.test(envelope.ciphertextSha256) || !envelope.ciphertextBase64 || !envelope.ivBase64) {
    return { ok: false, code: "integrity-mismatch" };
  }
  let ciphertext: Uint8Array;
  try {
    ciphertext = base64ToBytes(envelope.ciphertextBase64);
  } catch {
    return { ok: false, code: "integrity-mismatch" };
  }
  if (hex(sha256Bytes(ciphertext)) !== envelope.ciphertextSha256) {
    return { ok: false, code: "integrity-mismatch" };
  }
  const { envelopeDigest, ...rest } = envelope;
  if (computeEnvelopeDigest(rest) !== envelopeDigest) {
    return { ok: false, code: "integrity-mismatch" };
  }
  return {
    ok: true,
    permissionId: envelope.permissionId,
    fileId: envelope.fileId,
    policy: envelope.policy,
    expiresAt: envelope.expiresAt,
    role: envelope.role,
    metadataOnly: Boolean(envelope.metadataOnly),
  };
}

export async function openEncryptedShareLink(
  envelope: EncryptedShareEnvelope | null | undefined,
  options: { readonly now: string; readonly permissionState?: string; readonly fragmentKey?: string; readonly passphrase?: string },
): Promise<ShareLinkOpenResult> {
  const checked = inspectShareLink(envelope, options);
  if (!checked.ok || !envelope) return checked as { readonly ok: false; readonly code: ShareLinkErrorCode };

  let key: CryptoKey;
  try {
    if (envelope.policy === "fragment-key") {
      if (!options.fragmentKey || !B64URL_KEY_RE.test(options.fragmentKey)) {
        return { ok: false, code: "invalid-key" };
      }
      const rawKey = base64UrlToBytes(options.fragmentKey);
      if (rawKey.byteLength !== 32) return { ok: false, code: "invalid-key" };
      key = await globalThis.crypto.subtle.importKey("raw", toArrayBuffer(rawKey), "AES-GCM", false, ["decrypt"]);
    } else {
      if (!options.passphrase || options.passphrase.trim().length === 0) {
        return { ok: false, code: "invalid-passphrase" };
      }
      if (!envelope.saltBase64 || typeof envelope.iterations !== "number" || envelope.iterations < 100_000) {
        return { ok: false, code: "malformed-envelope" };
      }
      key = await derivePassphraseKey(options.passphrase, base64ToBytes(envelope.saltBase64), envelope.iterations);
    }
  } catch {
    return { ok: false, code: envelope.policy === "fragment-key" ? "invalid-key" : "invalid-passphrase" };
  }

  let plainBytes: ArrayBuffer;
  try {
    const iv = base64ToBytes(envelope.ivBase64);
    const ciphertext = base64ToBytes(envelope.ciphertextBase64);
    plainBytes = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: shareAad(envelope.permissionId, envelope.expiresAt) },
      key,
      toArrayBuffer(ciphertext),
    );
  } catch {
    return { ok: false, code: envelope.policy === "fragment-key" ? "invalid-key" : "invalid-passphrase" };
  }

  try {
    const payload = JSON.parse(new TextDecoder().decode(plainBytes)) as {
      schema?: string;
      fileId?: string;
      fileName?: string;
      mimeType?: string;
      sizeBytes?: number;
      contentSha256?: string;
      metadataOnly?: boolean;
      plaintextBase64?: string;
    };
    if (
      payload.schema !== SHARE_PAYLOAD_SCHEMA ||
      payload.fileId !== envelope.fileId ||
      typeof payload.fileName !== "string" ||
      typeof payload.mimeType !== "string" ||
      typeof payload.sizeBytes !== "number" ||
      !SHA256_HEX_RE.test(String(payload.contentSha256 ?? "")) ||
      typeof payload.plaintextBase64 !== "string"
    ) {
      return { ok: false, code: "integrity-mismatch" };
    }
    const bytes = base64ToBytes(payload.plaintextBase64);
    if (bytes.byteLength !== payload.sizeBytes) return { ok: false, code: "integrity-mismatch" };
    if (!payload.metadataOnly && hex(sha256Bytes(bytes)) !== payload.contentSha256) {
      return { ok: false, code: "integrity-mismatch" };
    }
    return {
      ok: true,
      fileId: payload.fileId,
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      sizeBytes: payload.sizeBytes,
      contentSha256: payload.contentSha256!,
      bytes,
      metadataOnly: Boolean(payload.metadataOnly),
    };
  } catch {
    return { ok: false, code: "integrity-mismatch" };
  }
}

export function revokeShareEnvelope(envelope: EncryptedShareEnvelope, revokedAt: string): EncryptedShareEnvelope {
  const base: Omit<EncryptedShareEnvelope, "envelopeDigest"> = {
    schema: envelope.schema,
    permissionId: envelope.permissionId,
    fileId: envelope.fileId,
    policy: envelope.policy,
    role: envelope.role,
    createdAt: envelope.createdAt,
    expiresAt: envelope.expiresAt,
    revokedAt,
    ...(envelope.metadataOnly ? { metadataOnly: true } : {}),
    ...(envelope.saltBase64 ? { saltBase64: envelope.saltBase64, iterations: envelope.iterations } : {}),
    ivBase64: "",
    ciphertextBase64: "",
    ciphertextSha256: "",
  };
  return { ...base, envelopeDigest: computeEnvelopeDigest(base) };
}

export interface ShareLinkStore {
  save(envelope: EncryptedShareEnvelope): void;
  get(permissionId: string): EncryptedShareEnvelope | undefined;
  list(fileId?: string): EncryptedShareEnvelope[];
  revoke(permissionId: string, revokedAt: string): EncryptedShareEnvelope | undefined;
}

/** Stores ONLY encrypted share envelopes (never URL fragment keys or passphrases). */
export function createShareLinkStore(storage?: Pick<Storage, "getItem" | "setItem">): ShareLinkStore {
  const map = new Map<string, EncryptedShareEnvelope>();
  const target = storage ?? (() => {
    try {
      return globalThis.localStorage;
    } catch {
      return undefined;
    }
  })();
  try {
    const raw = target?.getItem(SHARE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as EncryptedShareEnvelope[];
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === "object" && PRIMARY_KEY_RE.test(item.permissionId) && item.schema === SHARE_LINK_SCHEMA) {
            map.set(item.permissionId, item);
          }
        }
      }
    }
  } catch {
    // Ignore unreadable cache; fail closed when opening links.
  }
  const flush = () => {
    try {
      target?.setItem(SHARE_STORAGE_KEY, JSON.stringify([...map.values()]));
    } catch {
      // Session map stays authoritative if storage quota is unavailable.
    }
  };
  return {
    save(envelope) {
      map.set(envelope.permissionId, envelope);
      flush();
    },
    get(permissionId) {
      return map.get(permissionId);
    },
    list(fileId) {
      const all = [...map.values()];
      return fileId ? all.filter((e) => e.fileId === fileId) : all;
    },
    revoke(permissionId, revokedAt) {
      const existing = map.get(permissionId);
      if (!existing) return undefined;
      const revoked = revokeShareEnvelope(existing, revokedAt);
      map.set(permissionId, revoked);
      flush();
      return revoked;
    },
  };
}

const ShareLinkStoreContext = createContext<ShareLinkStore | null>(null);

export function ShareLinkStoreProvider({ store, children }: { readonly store?: ShareLinkStore; readonly children: ReactNode }) {
  const parent = useContext(ShareLinkStoreContext);
  const value = useMemo(() => store ?? parent ?? createShareLinkStore(), [store, parent]);
  return createElement(ShareLinkStoreContext.Provider, { value }, children);
}

export function useShareLinkStore(): ShareLinkStore {
  const ctx = useContext(ShareLinkStoreContext);
  return useMemo(() => ctx ?? createShareLinkStore({ getItem: () => null, setItem: () => {} }), [ctx]);
}
