// Query types (Functions) in the public OSDK QueryTypeV2 shape, plus a tiny
// typed registry. generate-sdk.mts merges QUERY metadata into the ontology
// metadata so @osdk/generator emits $Queries; runtime.mts runs the
// implementations against the in-process object store.
import type { StoredRecord } from "./rules.mts";

export type QueryDataType =
  | { readonly type: "string" }
  | { readonly type: "integer" }
  | { readonly type: "long" }
  | { readonly type: "boolean" }
  | { readonly type: "timestamp" }
  | { readonly type: "objectSet"; readonly objectApiName: string; readonly objectTypeApiName: string };

export const qStr = (): QueryDataType => ({ type: "string" });
export const qInt = (): QueryDataType => ({ type: "integer" });
export const qLong = (): QueryDataType => ({ type: "long" });
export const qBool = (): QueryDataType => ({ type: "boolean" });
export const qTs = (): QueryDataType => ({ type: "timestamp" });
export const qObjects = (objectType: string): QueryDataType => ({
  type: "objectSet",
  objectApiName: objectType,
  objectTypeApiName: objectType,
});

export interface QueryParameter {
  readonly dataType: QueryDataType;
  readonly required: boolean;
  readonly description: string;
}

export interface QueryContext {
  readonly now: string;
  list(objectType: string): readonly StoredRecord[];
  get(objectType: string, primaryKey: string): StoredRecord | undefined;
}

export interface QueryDefinition {
  readonly apiName: string;
  readonly displayName: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, QueryParameter>>;
  readonly output: QueryDataType;
  readonly run: (ctx: QueryContext, params: Readonly<Record<string, unknown>>) => StoredRecord[];
}

export const QUERY_VERSION = "1.0.0" as const;

/** QueryTypeV2 metadata for @osdk/generator, keyed by api name. */
export function toQueryTypeMetadata(queries: readonly QueryDefinition[], ridPrefix: string) {
  return Object.fromEntries(
    queries.map((q) => [
      q.apiName,
      {
        apiName: q.apiName,
        displayName: q.displayName,
        description: q.description,
        rid: `${ridPrefix}.${q.apiName}`,
        version: QUERY_VERSION,
        parameters: Object.fromEntries(
          Object.entries(q.parameters).map(([id, p]) => [id, { dataType: p.dataType, required: p.required, description: p.description }]),
        ),
        output: q.output,
        typeReferences: {},
      },
    ]),
  );
}

/** Rejects missing required parameters and values of the wrong primitive type. */
export function checkQueryParams(q: QueryDefinition, params: Readonly<Record<string, unknown>>): string | undefined {
  for (const key of Object.keys(params)) {
    if (!(key in q.parameters)) return `Unknown parameter "${key}" for ${q.apiName}`;
  }
  for (const [id, p] of Object.entries(q.parameters)) {
    const value = params[id];
    if (value === undefined || value === null || value === "") {
      if (p.required) return `Missing required parameter "${id}" for ${q.apiName}`;
      continue;
    }
    switch (p.dataType.type) {
      case "string":
        if (typeof value !== "string") return `Parameter "${id}" must be a string`;
        break;
      case "integer":
      case "long":
        if (typeof value !== "number" || !Number.isInteger(value)) return `Parameter "${id}" must be an integer`;
        break;
      case "boolean":
        if (typeof value !== "boolean") return `Parameter "${id}" must be a boolean`;
        break;
      case "timestamp":
        if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return `Parameter "${id}" must be an ISO timestamp`;
        break;
      default:
        return `Unsupported parameter type for "${id}"`;
    }
  }
  return undefined;
}

/** Code-point order, so results do not depend on the host locale. */
export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const byString = (field: string) => (a: StoredRecord, b: StoredRecord) =>
  compareText(String(a[field] ?? ""), String(b[field] ?? ""));
export const byNumberDesc = (field: string) => (a: StoredRecord, b: StoredRecord) =>
  Number(b[field] ?? 0) - Number(a[field] ?? 0);
export const byTimeDesc = (field: string) => (a: StoredRecord, b: StoredRecord) =>
  Date.parse(String(b[field] ?? 0)) - Date.parse(String(a[field] ?? 0));
