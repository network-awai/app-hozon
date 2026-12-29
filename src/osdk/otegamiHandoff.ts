// Typed Otegami -> Hozon encrypted mail attachment handoff contract (AWAI-4778).
// Fail-closed validation enforces MIME, filename, byte size, SHA-256 integrity,
// sourceMessageIdDigest, SSRF-safe AwaiFS origin checks, ADR-0093 secret checks,
// and strict rejection of raw plaintext mail headers/body fields.
import { sha256Bytes, sha256Hex } from "../../osdk/sha256.mts";
import type { DriveKeep } from "./driveKeep";
import type { LocalOntologyEngine } from "./localOntologyEngine";

export const OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA = "awai.handoff.otegami-to-hozon.attachment.v1";
export const OTEGAMI_DEFAULT_FOLDER_ID = "fld-otegami-attachments";
export const OTEGAMI_DEFAULT_FOLDER_NAME = "おてがみ添付ファイル";
export const MAX_HANDOFF_BYTES = 25 * 1024 * 1024;

export const ALLOWED_OTEGAMI_ORIGINS: ReadonlySet<string> = new Set([
  "https://awai.network",
  "https://mail.awai.network",
  "https://otegami.awai.network",
  "https://drive.awai.network",
]);

const ALLOWED_TOP_KEYS = new Set([
  "schema",
  "filename",
  "mimeType",
  "byteSize",
  "sha256",
  "sourceMessageIdDigest",
  "attachmentIdDigest",
  "targetFolderId",
  "content",
]);

const FORBIDDEN_CREDENTIAL_KEYS = new Set([
  "privatekey",
  "private_key",
  "passphrase",
  "secret",
  "apikey",
  "api_key",
  "password",
  "token",
  "accesstoken",
  "access_token",
  "authorization",
  "cookie",
]);

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\blin_api_[A-Za-z0-9_]{16,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN (?:RSA |EC |ED25519 |OPENSSH )?PRIVATE KEY-----/,
];

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,127}$/i;
const CID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const PRIMARY_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;

export type OtegamiHandoffContent =
  | { readonly kind: "plaintext-bytes"; readonly bytes: Uint8Array }
  | {
      readonly kind: "encrypted-blob";
      readonly alg: "AES-256-GCM";
      readonly ivBase64: string;
      readonly ciphertextBase64: string;
      readonly ciphertextSha256: string;
      readonly wrappedKeyRef?: string;
    }
  | {
      readonly kind: "awaifs-ref";
      readonly cid: string;
      readonly origin: string;
      readonly ciphertextSha256: string;
      readonly ciphertextBytes: number;
    };

export interface OtegamiAttachmentHandoffV1 {
  readonly schema: typeof OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA;
  readonly filename: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly sourceMessageIdDigest: string;
  readonly attachmentIdDigest?: string;
  readonly targetFolderId?: string;
  readonly content?: OtegamiHandoffContent;
}

export type HandoffErrorCode =
  | "invalid-schema"
  | "forbidden-field"
  | "secret-detected"
  | "invalid-filename"
  | "invalid-mime"
  | "invalid-size"
  | "invalid-sha256"
  | "invalid-message-digest"
  | "invalid-folder-id"
  | "invalid-content"
  | "size-mismatch"
  | "blob-hash-mismatch"
  | "unsafe-origin"
  | "invalid-cid"
  | "store-failed";

export interface RedactedHandoffAuditRecord {
  readonly schema: typeof OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA;
  readonly status: "imported" | "rejected";
  readonly code?: HandoffErrorCode;
  readonly fileId?: string;
  readonly folderId?: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly sha256Prefix: string;
  readonly sourceMessageIdDigest: string;
  readonly contentKind: OtegamiHandoffContent["kind"] | "metadata-only";
}

export type ParseHandoffResult =
  | { readonly ok: true; readonly handoff: OtegamiAttachmentHandoffV1 }
  | { readonly ok: false; readonly code: HandoffErrorCode };

export type ImportHandoffResult =
  | {
      readonly ok: true;
      readonly fileId: string;
      readonly folderId: string;
      readonly fileName: string;
      readonly encryptedRecordId: string;
      readonly audit: RedactedHandoffAuditRecord;
    }
  | {
      readonly ok: false;
      readonly code: HandoffErrorCode;
      readonly audit: RedactedHandoffAuditRecord;
    };

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

function decodeBase64Strict(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value.length === 0 || value.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null;
  try {
    const binary = atob(value);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function hasSecretValue(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || value === undefined) return false;
  if (typeof value === "string") {
    return SECRET_PATTERNS.some((re) => re.test(value));
  }
  if (value instanceof Uint8Array) return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasSecretValue(item, depth + 1));
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_CREDENTIAL_KEYS.has(k.toLowerCase())) return true;
      if (hasSecretValue(v, depth + 1)) return true;
    }
  }
  return false;
}

function isSafeFilename(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 160 || trimmed !== name) return false;
  if (trimmed === "." || trimmed === "..") return false;
  if (/[\\/]/.test(trimmed) || trimmed.includes("..")) return false;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  return true;
}

function isPrivateOrUnsafeHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "::" || host === "::1" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("::ffff:")) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function isSafeHttpsOrigin(origin: unknown): origin is string {
  if (typeof origin !== "string" || !origin) return false;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:") return false;
    if (url.username !== "" || url.password !== "") return false;
    if (url.pathname !== "/" && url.pathname !== "") return false;
    if (url.search !== "" || url.hash !== "") return false;
    if (isPrivateOrUnsafeHost(url.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function isAllowedOtegamiOrigin(origin: string, currentOrigin?: string): boolean {
  if (!origin || origin === "null") return false;
  if (currentOrigin && origin === currentOrigin) return true;
  return ALLOWED_OTEGAMI_ORIGINS.has(origin);
}

export function parseOtegamiAttachmentHandoff(raw: unknown): ParseHandoffResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, code: "invalid-schema" };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schema !== OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA) {
    return { ok: false, code: "invalid-schema" };
  }
  if (hasSecretValue(obj)) {
    return { ok: false, code: "secret-detected" };
  }
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_TOP_KEYS.has(key)) {
      return { ok: false, code: "forbidden-field" };
    }
  }
  if (!isSafeFilename(obj.filename)) return { ok: false, code: "invalid-filename" };
  if (typeof obj.mimeType !== "string" || !MIME_RE.test(obj.mimeType)) return { ok: false, code: "invalid-mime" };
  if (typeof obj.byteSize !== "number" || !Number.isSafeInteger(obj.byteSize) || obj.byteSize < 0 || obj.byteSize > MAX_HANDOFF_BYTES) {
    return { ok: false, code: "invalid-size" };
  }
  if (typeof obj.sha256 !== "string" || !SHA256_HEX_RE.test(obj.sha256)) return { ok: false, code: "invalid-sha256" };
  if (typeof obj.sourceMessageIdDigest !== "string" || !SHA256_HEX_RE.test(obj.sourceMessageIdDigest)) {
    return { ok: false, code: "invalid-message-digest" };
  }
  if (obj.attachmentIdDigest !== undefined && (typeof obj.attachmentIdDigest !== "string" || !SHA256_HEX_RE.test(obj.attachmentIdDigest))) {
    return { ok: false, code: "invalid-sha256" };
  }
  if (obj.targetFolderId !== undefined && (typeof obj.targetFolderId !== "string" || !PRIMARY_KEY_RE.test(obj.targetFolderId))) {
    return { ok: false, code: "invalid-folder-id" };
  }

  let content: OtegamiHandoffContent | undefined;
  if (obj.content !== undefined) {
    if (!obj.content || typeof obj.content !== "object" || Array.isArray(obj.content)) {
      return { ok: false, code: "invalid-content" };
    }
    const c = obj.content as Record<string, unknown>;
    if (c.kind === "plaintext-bytes") {
      if (!(c.bytes instanceof Uint8Array)) return { ok: false, code: "invalid-content" };
      for (const k of Object.keys(c)) if (k !== "kind" && k !== "bytes") return { ok: false, code: "forbidden-field" };
      if (c.bytes.byteLength !== obj.byteSize) return { ok: false, code: "size-mismatch" };
      if (hex(sha256Bytes(c.bytes)) !== obj.sha256) return { ok: false, code: "blob-hash-mismatch" };
      content = { kind: "plaintext-bytes", bytes: c.bytes };
    } else if (c.kind === "encrypted-blob") {
      const allowed = new Set(["kind", "alg", "ivBase64", "ciphertextBase64", "ciphertextSha256", "wrappedKeyRef"]);
      for (const k of Object.keys(c)) if (!allowed.has(k)) return { ok: false, code: "forbidden-field" };
      if (c.alg !== "AES-256-GCM") return { ok: false, code: "invalid-content" };
      const iv = decodeBase64Strict(c.ivBase64);
      const ciphertext = decodeBase64Strict(c.ciphertextBase64);
      if (!iv || iv.byteLength !== 12 || !ciphertext) return { ok: false, code: "invalid-content" };
      if (ciphertext.byteLength > MAX_HANDOFF_BYTES + 1024) return { ok: false, code: "invalid-size" };
      if (typeof c.ciphertextSha256 !== "string" || !SHA256_HEX_RE.test(c.ciphertextSha256)) {
        return { ok: false, code: "invalid-sha256" };
      }
      if (hex(sha256Bytes(ciphertext)) !== c.ciphertextSha256) return { ok: false, code: "blob-hash-mismatch" };
      if (c.wrappedKeyRef !== undefined && (typeof c.wrappedKeyRef !== "string" || c.wrappedKeyRef.length > 160)) {
        return { ok: false, code: "invalid-content" };
      }
      content = {
        kind: "encrypted-blob",
        alg: "AES-256-GCM",
        ivBase64: c.ivBase64 as string,
        ciphertextBase64: c.ciphertextBase64 as string,
        ciphertextSha256: c.ciphertextSha256,
        ...(typeof c.wrappedKeyRef === "string" ? { wrappedKeyRef: c.wrappedKeyRef } : {}),
      };
    } else if (c.kind === "awaifs-ref") {
      const allowed = new Set(["kind", "cid", "origin", "ciphertextSha256", "ciphertextBytes"]);
      for (const k of Object.keys(c)) if (!allowed.has(k)) return { ok: false, code: "forbidden-field" };
      if (typeof c.cid !== "string" || !CID_RE.test(c.cid)) return { ok: false, code: "invalid-cid" };
      if (!isSafeHttpsOrigin(c.origin)) return { ok: false, code: "unsafe-origin" };
      if (typeof c.ciphertextSha256 !== "string" || !SHA256_HEX_RE.test(c.ciphertextSha256)) {
        return { ok: false, code: "invalid-sha256" };
      }
      if (typeof c.ciphertextBytes !== "number" || !Number.isSafeInteger(c.ciphertextBytes) || c.ciphertextBytes < 0 || c.ciphertextBytes > MAX_HANDOFF_BYTES + 1024) {
        return { ok: false, code: "invalid-size" };
      }
      content = {
        kind: "awaifs-ref",
        cid: c.cid,
        origin: c.origin,
        ciphertextSha256: c.ciphertextSha256,
        ciphertextBytes: c.ciphertextBytes,
      };
    } else {
      return { ok: false, code: "invalid-content" };
    }
  }

  return {
    ok: true,
    handoff: {
      schema: OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA,
      filename: obj.filename,
      mimeType: obj.mimeType,
      byteSize: obj.byteSize,
      sha256: obj.sha256,
      sourceMessageIdDigest: obj.sourceMessageIdDigest,
      ...(typeof obj.attachmentIdDigest === "string" ? { attachmentIdDigest: obj.attachmentIdDigest } : {}),
      ...(typeof obj.targetFolderId === "string" ? { targetFolderId: obj.targetFolderId } : {}),
      ...(content ? { content } : {}),
    },
  };
}

/** Safe audit projection: omits filename, plaintext bytes, origins and keys. */
export function redactHandoffAuditRecord(input: {
  readonly status: "imported" | "rejected";
  readonly code?: HandoffErrorCode;
  readonly fileId?: string;
  readonly folderId?: string;
  readonly mimeType?: string;
  readonly byteSize?: number;
  readonly sha256?: string;
  readonly sourceMessageIdDigest?: string;
  readonly contentKind?: OtegamiHandoffContent["kind"] | "metadata-only";
}): RedactedHandoffAuditRecord {
  const sha = typeof input.sha256 === "string" && SHA256_HEX_RE.test(input.sha256) ? input.sha256.slice(0, 12) : "invalid";
  const msgDigest = typeof input.sourceMessageIdDigest === "string" && SHA256_HEX_RE.test(input.sourceMessageIdDigest) ? input.sourceMessageIdDigest : "invalid";
  return {
    schema: OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA,
    status: input.status,
    ...(input.code ? { code: input.code } : {}),
    ...(input.fileId ? { fileId: input.fileId } : {}),
    ...(input.folderId ? { folderId: input.folderId } : {}),
    mimeType: typeof input.mimeType === "string" && MIME_RE.test(input.mimeType) ? input.mimeType : "unknown",
    byteSize: typeof input.byteSize === "number" && Number.isFinite(input.byteSize) && input.byteSize >= 0 ? input.byteSize : -1,
    sha256Prefix: sha,
    sourceMessageIdDigest: msgDigest,
    contentKind: input.contentKind ?? "metadata-only",
  };
}

function deduplicateFileName(engine: LocalOntologyEngine, folderId: string, desired: string): string {
  const existing = new Set(
    engine
      .list("File")
      .filter((f) => f.lifecycleState === "active" && f.folderId === folderId)
      .map((f) => String(f.fileName)),
  );
  if (!existing.has(desired)) return desired;
  const dot = desired.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [desired.slice(0, dot), desired.slice(dot)] : [desired, ""];
  for (let i = 1; i < 1000; i++) {
    const suffix = ` (${i})`;
    const candidate = `${stem.slice(0, Math.max(1, 160 - suffix.length - ext.length))}${suffix}${ext}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `att-${sha256Hex(desired).slice(0, 8)}${ext}`;
}

export async function importOtegamiAttachment(input: {
  readonly handoff: unknown;
  readonly engine: LocalOntologyEngine;
  readonly keep?: DriveKeep | null;
  readonly ownerPersonId: string;
  readonly now?: string;
}): Promise<ImportHandoffResult> {
  const parsed = parseOtegamiAttachmentHandoff(input.handoff);
  if (!parsed.ok) {
    const raw = (input.handoff ?? {}) as Record<string, unknown>;
    const rawContent = raw.content as { kind?: unknown } | undefined;
    const kind =
      rawContent?.kind === "plaintext-bytes" || rawContent?.kind === "encrypted-blob" || rawContent?.kind === "awaifs-ref"
        ? rawContent.kind
        : "metadata-only";
    return {
      ok: false,
      code: parsed.code,
      audit: redactHandoffAuditRecord({
        status: "rejected",
        code: parsed.code,
        mimeType: typeof raw.mimeType === "string" ? raw.mimeType : undefined,
        byteSize: typeof raw.byteSize === "number" ? raw.byteSize : undefined,
        sha256: typeof raw.sha256 === "string" ? raw.sha256 : undefined,
        sourceMessageIdDigest: typeof raw.sourceMessageIdDigest === "string" ? raw.sourceMessageIdDigest : undefined,
        contentKind: kind,
      }),
    };
  }

  const h = parsed.handoff;
  const now = input.now ?? new Date().toISOString();
  const suffix = sha256Hex(`${h.sourceMessageIdDigest}:${h.sha256}:${now}`).slice(0, 12);
  const fileId = `fil-otg-${suffix}`;
  const encryptedRecordId = `rec-otg-${suffix}`;

  const ciphertextSha256 =
    h.content?.kind === "encrypted-blob" || h.content?.kind === "awaifs-ref" ? h.content.ciphertextSha256 : h.sha256;
  const ciphertextSizeBytes =
    h.content?.kind === "encrypted-blob"
      ? decodeBase64Strict(h.content.ciphertextBase64)?.byteLength ?? h.byteSize
      : h.content?.kind === "awaifs-ref"
        ? h.content.ciphertextBytes
        : h.byteSize;

  if (h.content?.kind === "plaintext-bytes" && input.keep) {
    try {
      await input.keep.put(h.sha256, h.content.bytes);
    } catch {
      return {
        ok: false,
        code: "store-failed",
        audit: redactHandoffAuditRecord({
          status: "rejected",
          code: "store-failed",
          mimeType: h.mimeType,
          byteSize: h.byteSize,
          sha256: h.sha256,
          sourceMessageIdDigest: h.sourceMessageIdDigest,
          contentKind: h.content.kind,
        }),
      };
    }
  }

  const requestedFolderId = h.targetFolderId;
  const folderObj = requestedFolderId ? input.engine.getObject("Folder", requestedFolderId) : undefined;
  if (requestedFolderId && folderObj?.lifecycleState !== "active") {
    return {
      ok: false,
      code: "invalid-folder-id",
      audit: redactHandoffAuditRecord({
        status: "rejected",
        code: "invalid-folder-id",
        mimeType: h.mimeType,
        byteSize: h.byteSize,
        sha256: h.sha256,
        sourceMessageIdDigest: h.sourceMessageIdDigest,
        contentKind: h.content?.kind ?? "metadata-only",
      }),
    };
  }

  const targetFolderId = requestedFolderId ?? OTEGAMI_DEFAULT_FOLDER_ID;
  const existingDefault = !requestedFolderId ? input.engine.getObject("Folder", targetFolderId) : undefined;
  if (existingDefault && existingDefault.lifecycleState !== "active") {
    return {
      ok: false,
      code: "invalid-folder-id",
      audit: redactHandoffAuditRecord({
        status: "rejected",
        code: "invalid-folder-id",
        mimeType: h.mimeType,
        byteSize: h.byteSize,
        sha256: h.sha256,
        sourceMessageIdDigest: h.sourceMessageIdDigest,
        contentKind: h.content?.kind ?? "metadata-only",
      }),
    };
  }
  let storedFileName = h.filename;

  const saved = await input.engine.submitAll((submit) => {
    let deviceHostId = input.engine.list("DeviceHost").find((d) => d.isOnline === true)?.deviceHostId;
    if (!deviceHostId) {
      deviceHostId = "dev-otegami-local";
      if (
        !submit("register-device-host", {
          deviceHostId,
          deviceName: "この端末",
          platformType: typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent) ? "android" : "web",
          registeredAt: now,
          attestationScore: 1,
        })
      ) {
        throw new Error("device-failed");
      }
    }
    const currentFolder = input.engine.getObject("Folder", targetFolderId);
    if (!currentFolder) {
      if (
        !submit("create-folder", {
          folderId: targetFolderId,
          folderName: OTEGAMI_DEFAULT_FOLDER_NAME,
          ownerPersonId: input.ownerPersonId,
        })
      ) {
        throw new Error("folder-failed");
      }
    }
    storedFileName = deduplicateFileName(input.engine, targetFolderId, h.filename);
    const sharedSpaceId = input.engine.getObject("Folder", targetFolderId)?.sharedSpaceId;
    if (
      !submit("seal-encrypted-file", {
        encryptedRecordId,
        ciphertextSizeBytes,
        ciphertextSha256,
        deviceHostId,
        sealedAt: now,
      })
    ) {
      throw new Error("seal-failed");
    }
    if (
      !submit("upload-file", {
        fileId,
        fileName: storedFileName,
        mimeType: h.mimeType,
        sizeBytes: h.byteSize,
        contentSha256: h.sha256,
        folderId: targetFolderId,
        ...(typeof sharedSpaceId === "string" && sharedSpaceId ? { sharedSpaceId } : {}),
        ownerPersonId: input.ownerPersonId,
        encryptedRecordId,
        modifiedAt: now,
      })
    ) {
      throw new Error("upload-failed");
    }
    return [];
  });

  if (!saved) {
    return {
      ok: false,
      code: "store-failed",
      audit: redactHandoffAuditRecord({
        status: "rejected",
        code: "store-failed",
        mimeType: h.mimeType,
        byteSize: h.byteSize,
        sha256: h.sha256,
        sourceMessageIdDigest: h.sourceMessageIdDigest,
        contentKind: h.content?.kind ?? "metadata-only",
      }),
    };
  }

  return {
    ok: true,
    fileId,
    folderId: targetFolderId,
    fileName: storedFileName,
    encryptedRecordId,
    audit: redactHandoffAuditRecord({
      status: "imported",
      fileId,
      folderId: targetFolderId,
      mimeType: h.mimeType,
      byteSize: h.byteSize,
      sha256: h.sha256,
      sourceMessageIdDigest: h.sourceMessageIdDigest,
      contentKind: h.content?.kind ?? "metadata-only",
    }),
  };
}
