// Count + SHA-256 export and restore verification for Hozon (AWAI-3992 / AWAI-4778).
// Reuses osdk/export-check.mts and never mutates the live engine on failure.
import { OBJECT_TYPE_PRIMARY_KEYS } from "../../osdk/constants.mts";
import { checkOf, exportProblem, type ExportCheck } from "../../osdk/export-check.mts";
import type { StoredRecord } from "../../osdk/rules.mts";
import { createDomainOsdkRuntime, type DomainOsdkRuntime } from "../../osdk/runtime.mts";
import type { LocalOntologyEngine } from "./localOntologyEngine";

export const BACKUP_SCHEMA = "awai.ontology.records.v1";

export interface VerifiedBackupPayload {
  readonly schema: typeof BACKUP_SCHEMA;
  readonly exportedAt: string;
  readonly records: Record<string, StoredRecord[]>;
  readonly check: ExportCheck;
}

export interface VerifiedExportResult {
  readonly payload: VerifiedBackupPayload;
  readonly json: string;
}

export type RestoreVerifyResult =
  | {
      readonly ok: true;
      readonly count: number;
      readonly sha256: string;
      readonly records: Record<string, StoredRecord[]>;
      readonly byType: Readonly<Record<string, number>>;
    }
  | {
      readonly ok: false;
      readonly code: "invalid-json" | "invalid-schema" | "no-check" | "count-differs" | "hash-differs";
      readonly expectedCount?: number;
      readonly actualCount?: number;
      readonly expectedSha256?: string;
      readonly actualSha256?: string;
    };

export function collectEngineRecords(engine: Pick<LocalOntologyEngine, "list">): Record<string, StoredRecord[]> {
  const records: Record<string, StoredRecord[]> = {};
  for (const objectType of Object.keys(OBJECT_TYPE_PRIMARY_KEYS)) {
    records[objectType] = engine.list(objectType).map((r) => ({ ...r }));
  }
  return records;
}

export function createVerifiedExport(
  engine: Pick<LocalOntologyEngine, "list">,
  now: string = new Date().toISOString(),
): VerifiedExportResult {
  const records = collectEngineRecords(engine);
  const payload: VerifiedBackupPayload = {
    schema: BACKUP_SCHEMA,
    exportedAt: now,
    records,
    check: checkOf(records),
  };
  return { payload, json: `${JSON.stringify(payload, null, 2)}\n` };
}

function isValidRecordsMap(value: unknown): value is Record<string, StoredRecord[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  for (const list of Object.values(value as Record<string, unknown>)) {
    if (!Array.isArray(list)) return false;
    for (const item of list) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    }
  }
  return true;
}

export function verifyRestorePayload(rawJson: string): RestoreVerifyResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, code: "invalid-json" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, code: "invalid-schema" };
  }
  const obj = parsed as { schema?: unknown; records?: unknown; check?: unknown };
  if (obj.schema !== BACKUP_SCHEMA || !isValidRecordsMap(obj.records)) {
    return { ok: false, code: "invalid-schema" };
  }
  const problem = exportProblem(obj.records, obj.check);
  if (problem) {
    const actual = checkOf(obj.records);
    const expected = (obj.check ?? {}) as Partial<ExportCheck>;
    return {
      ok: false,
      code: problem,
      ...(typeof expected.count === "number" ? { expectedCount: expected.count } : {}),
      actualCount: actual.count,
      ...(typeof expected.sha256 === "string" ? { expectedSha256: expected.sha256 } : {}),
      actualSha256: actual.sha256,
    };
  }
  const check = checkOf(obj.records);
  const byType: Record<string, number> = {};
  for (const [objectType, list] of Object.entries(obj.records)) {
    byType[objectType] = list.length;
  }
  return {
    ok: true,
    count: check.count,
    sha256: check.sha256,
    records: obj.records,
    byType,
  };
}

export function verifyAgainstEngine(rawJson: string, engine: Pick<LocalOntologyEngine, "list">) {
  const verified = verifyRestorePayload(rawJson);
  const live = checkOf(collectEngineRecords(engine));
  if (!verified.ok) {
    return { ...verified, matchesLive: false, liveCount: live.count, liveSha256: live.sha256 };
  }
  return {
    ...verified,
    matchesLive: verified.count === live.count && verified.sha256 === live.sha256,
    liveCount: live.count,
    liveSha256: live.sha256,
  };
}

export function restoreIntoFreshRuntime(
  rawJson: string,
  options: { readonly now?: () => string } = {},
): { readonly ok: true; readonly runtime: DomainOsdkRuntime; readonly count: number; readonly sha256: string } | { readonly ok: false; readonly code: Exclude<RestoreVerifyResult, { ok: true }>["code"] } {
  const verified = verifyRestorePayload(rawJson);
  if (!verified.ok) return { ok: false, code: verified.code };
  const runtime = createDomainOsdkRuntime({ now: options.now, initialRecords: verified.records });
  const restored = checkOf(runtime.exportRecords());
  if (restored.count !== verified.count || restored.sha256 !== verified.sha256) {
    return {
      ok: false,
      code: restored.count !== verified.count ? "count-differs" : "hash-differs",
    };
  }
  return { ok: true, runtime, count: restored.count, sha256: restored.sha256 };
}
