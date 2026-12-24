// Fail-closed validation and resolution for incoming OPEN_OBJECT requests.
// Shared bounds match shell.rs and AwaiOpenObject.java; never echo raw IDs.
import type { ObjectRef } from "./awaiHost";
import type { LocalOntologyEngine } from "./localOntologyEngine";

export const OBJECT_TYPE_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
export const PRIMARY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;

export function isValidObjectType(value: unknown): value is string {
  return typeof value === "string" && OBJECT_TYPE_PATTERN.test(value);
}

export function isValidPrimaryKey(value: unknown): value is string {
  return typeof value === "string" && PRIMARY_KEY_PATTERN.test(value);
}

export type OpenObjectErrorCode =
  | "malformed-file-id"
  | "malformed-folder-id"
  | "malformed-object-ref"
  | "unsupported-object-type"
  | "file-not-found"
  | "folder-not-found"
  | "file-trashed"
  | "folder-trashed"
  | "state-unavailable"
  | "pending-open-failed";

export interface OpenObjectError {
  readonly code: OpenObjectErrorCode;
  readonly objectType?: string;
  readonly message: string;
}

const MESSAGES: Readonly<Record<OpenObjectErrorCode, string>> = {
  "malformed-file-id": "指定されたファイル ID が正しくありません。",
  "malformed-folder-id": "指定されたフォルダ ID が正しくありません。",
  "malformed-object-ref": "開く対象の指定が正しくありません。",
  "unsupported-object-type": "この対象は Awai Drive で開けません。",
  "file-not-found": "指定されたファイルが見つかりません。",
  "folder-not-found": "指定されたフォルダが見つかりません。",
  "file-trashed": "このファイルはゴミ箱にあるため開けません。",
  "folder-trashed": "このフォルダはゴミ箱にあるため開けません。",
  "state-unavailable": "保存データを読み込めなかったため開けません。",
  "pending-open-failed": "外部からの要求を読み取れませんでした。",
};

const NATIVE_ERROR_CODES = new Set<OpenObjectErrorCode>([
  "malformed-file-id",
  "malformed-folder-id",
  "malformed-object-ref",
  "unsupported-object-type",
  "pending-open-failed",
]);

export function openObjectMessage(code: OpenObjectErrorCode): string {
  return MESSAGES[code];
}

export function createOpenObjectError(code: OpenObjectErrorCode, objectType?: string): OpenObjectError {
  return {
    code,
    ...(objectType !== undefined && isValidObjectType(objectType) ? { objectType } : {}),
    message: MESSAGES[code],
  };
}

export type PendingOpenResult =
  | { readonly status: "none" }
  | { readonly status: "ref"; readonly ref: ObjectRef }
  | { readonly status: "error"; readonly error: OpenObjectError };

export function parsePendingOpenPayload(value: unknown): PendingOpenResult {
  if (value === null || value === undefined) return { status: "none" };
  if (typeof value !== "object" || Array.isArray(value)) {
    return { status: "error", error: createOpenObjectError("malformed-object-ref") };
  }
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  if (keys.length === 0) return { status: "none" };
  if (typeof v.error === "string") {
    const code = NATIVE_ERROR_CODES.has(v.error as OpenObjectErrorCode)
      ? (v.error as OpenObjectErrorCode)
      : "malformed-object-ref";
    return { status: "error", error: createOpenObjectError(code, typeof v.objectType === "string" ? v.objectType : undefined) };
  }
  if (!isValidObjectType(v.objectType)) {
    return { status: "error", error: createOpenObjectError("malformed-object-ref") };
  }
  if (!isValidPrimaryKey(v.primaryKey)) {
    const code: OpenObjectErrorCode =
      v.objectType === "File"
        ? "malformed-file-id"
        : v.objectType === "Folder"
          ? "malformed-folder-id"
          : "malformed-object-ref";
    return { status: "error", error: createOpenObjectError(code, v.objectType) };
  }
  return { status: "ref", ref: { objectType: v.objectType, primaryKey: v.primaryKey } };
}

export type OpenObjectTarget =
  | { readonly kind: "file"; readonly fileId: string }
  | { readonly kind: "folder"; readonly folderId: string };

export type OpenObjectResolution =
  | { readonly status: "none" }
  | { readonly status: "ok"; readonly target: OpenObjectTarget }
  | { readonly status: "error"; readonly error: OpenObjectError };

export function resolveOpenObject(
  engine: Pick<LocalOntologyEngine, "getObject" | "status">,
  initialOpen: ObjectRef | null | undefined,
  initialOpenError?: OpenObjectError | null,
): OpenObjectResolution {
  if (initialOpenError) return { status: "error", error: initialOpenError };
  if (initialOpen === null || initialOpen === undefined) return { status: "none" };
  const parsed = parsePendingOpenPayload(initialOpen);
  if (parsed.status === "error") return parsed;
  if (parsed.status === "none") {
    return { status: "error", error: createOpenObjectError("malformed-object-ref") };
  }
  const { objectType, primaryKey } = parsed.ref;
  if (objectType !== "File" && objectType !== "Folder") {
    return { status: "error", error: createOpenObjectError("unsupported-object-type", objectType) };
  }
  if (engine.status.loadError) {
    return { status: "error", error: createOpenObjectError("state-unavailable", objectType) };
  }
  const record = engine.getObject(objectType, primaryKey);
  if (objectType === "File") {
    if (!record) return { status: "error", error: createOpenObjectError("file-not-found", objectType) };
    if (record.lifecycleState === "trashed") return { status: "error", error: createOpenObjectError("file-trashed", objectType) };
    if (record.lifecycleState !== "active") return { status: "error", error: createOpenObjectError("file-not-found", objectType) };
    return { status: "ok", target: { kind: "file", fileId: primaryKey } };
  }
  if (!record) return { status: "error", error: createOpenObjectError("folder-not-found", objectType) };
  if (record.lifecycleState === "trashed") return { status: "error", error: createOpenObjectError("folder-trashed", objectType) };
  if (record.lifecycleState !== "active") return { status: "error", error: createOpenObjectError("folder-not-found", objectType) };
  return { status: "ok", target: { kind: "folder", folderId: primaryKey } };
}
