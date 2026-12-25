// Count and hash of a full export (AWAI-3992): a restore takes records in only when both match.
// It finds records that are missing, cut or changed by accident. It is not a signature: whoever can
// rewrite the export can also write a new hash. That part is the job of the encrypted store.
import type { StoredRecord } from "./rules.mts";
import { sha256Hex } from "./sha256.mts";

export type Records = Readonly<Record<string, readonly StoredRecord[]>>;
export interface ExportCheck { readonly count: number; readonly sha256: string }

/** Object keys in one order, because a store may give them back in another. The order of records counts. */
const stable = (_: string, v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v;

export function checkOf(records: Records): ExportCheck {
  return { count: Object.values(records).reduce((n, r) => n + r.length, 0), sha256: sha256Hex(JSON.stringify(records, stable)) };
}
/** Undefined when `records` are what was exported, otherwise the reason to refuse them. */
export function exportProblem(records: Records, check: unknown): "count-differs" | "hash-differs" | "no-check" | undefined {
  const c = check as Partial<ExportCheck> | null | undefined;
  if (typeof c?.count !== "number" || typeof c.sha256 !== "string") return "no-check";
  const now = checkOf(records);
  return now.count !== c.count ? "count-differs" : now.sha256 !== c.sha256 ? "hash-differs" : undefined;
}
