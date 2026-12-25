// In-process OSDK runtime: VALIDATE_ONLY -> VALIDATE_AND_EXECUTE over the
// generated SDK's object types, with declarative action rules (rules.mts),
// domain guards and the KOTOBA-164 consent gate. Shared verbatim by
// app-hozon, app-fairu and app-shashin; domain data comes from constants.mts
// and domain.mts. It has no Node-only imports, so the app's WebView runs the
// same runtime on the device (schema-summary.mts holds the file-system part).
import { createClient, type Client } from "@osdk/client";
import { checkConsent, evaluateConsentScope, type ConsentScope } from "./consent.mts";
import {
  ACTION_BINDINGS,
  CREDENTIAL_CARDS_ADR,
  GREEN_CROSS_ADR,
  OBJECT_TYPE_PRIMARY_KEYS,
  ONTOLOGY_API_NAME,
  ONTOLOGY_NAMESPACE,
  ONTOLOGY_RID,
  REPO_FULL_NAME,
  RESERVED_YATAVERSE_PORT,
  type ActionApiName,
  type ExecutionMode,
} from "./constants.mts";
import { ACTION_GUARDS, QUERIES } from "./domain.mts";
import { checkQueryParams } from "./query-types.mts";
import { ENVELOPE_PARAMS, type ActionRule, type GuardContext, type Scalar, type StoredRecord } from "./rules.mts";
import { $Actions, $Interfaces, $Objects, $Queries, $ontologyRid } from "./sdk/dist/index.js";
import { sha256Hex } from "./sha256.mts";

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\blin_api_[A-Za-z0-9_]{16,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN (?:RSA |EC |ED25519 |OPENSSH )?PRIVATE KEY-----/,
];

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

const GOVERNANCE_FIELDS = new Set(["egressPermitted", "executionMode", "validationDigest", "governanceStatus"]);
const CONSENT_FIELDS = new Set(["consentReceiptId", "consentScope", "actor", "containsPersonalData"]);

export { $Actions, $Interfaces, $Objects, $Queries, $ontologyRid };

export interface ActionReceipt {
  readonly actionApiName: ActionApiName;
  readonly objectType: string;
  readonly primaryKeyValue: string;
  readonly executionMode: ExecutionMode;
  readonly validationDigest: string;
  readonly egressPermitted: boolean;
  readonly consentScope: ConsentScope;
  readonly requiresOwner: boolean;
  readonly recordedAt: string;
}

export interface OsdkActionResult {
  readonly ok: boolean;
  readonly reason?: string;
  readonly receipt?: ActionReceipt;
  readonly record?: StoredRecord;
}

export function computeValidationDigest(payload: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(payload).sort()) {
    if (k !== "validationDigest" && k !== "executionMode") sorted[k] = payload[k];
  }
  return sha256Hex(JSON.stringify(sorted));
}

export function assertGreenCrossSafe(params: Record<string, unknown>): void {
  if (params.egressPermitted === true) {
    throw new Error(`Green-Cross violation (${GREEN_CROSS_ADR}): egressPermitted=true rejected fail-closed`);
  }
  for (const [k, v] of Object.entries(params)) {
    if (FORBIDDEN_CREDENTIAL_KEYS.has(k.toLowerCase())) {
      throw new Error(`Credential Cards violation (${CREDENTIAL_CARDS_ADR}): forbidden key "${k}"`);
    }
    if (typeof v === "string") {
      for (const re of SECRET_PATTERNS) {
        if (re.test(v)) {
          throw new Error(`Credential Cards violation (${CREDENTIAL_CARDS_ADR}): secret pattern in "${k}"`);
        }
      }
    }
  }
}

const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

function checkRule(rule: ActionRule, params: Record<string, unknown>, existing: StoredRecord | undefined): string | undefined {
  const allowed = new Set<string>([rule.primaryKey, ...(rule.required ?? []), ...(rule.optional ?? []), ...ENVELOPE_PARAMS]);
  for (const key of Object.keys(params)) {
    if (!allowed.has(key)) return `Unknown parameter "${key}"`;
  }
  for (const key of rule.required ?? []) {
    if (isBlank(params[key])) return `Missing required parameter "${key}"`;
  }
  for (const [key, values] of Object.entries(rule.enums ?? {})) {
    const value = params[key];
    if (value !== undefined && !values.includes(value as Scalar)) {
      return `Parameter "${key}" must be one of ${values.join(", ")}`;
    }
  }
  for (const key of rule.nonNegative ?? []) {
    const value = params[key];
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
      return `Parameter "${key}" must be a non-negative number`;
    }
  }
  if (rule.kind !== "create") {
    if (!existing) return `No ${rule.objectType} with ${rule.primaryKey}=${String(params[rule.primaryKey])}`;
    for (const [field, values] of Object.entries(rule.requireState ?? {})) {
      if (!values.includes(existing[field] as Scalar)) {
        return `${rule.objectType}.${field} is ${String(existing[field])}; this action needs ${values.join(" or ")}`;
      }
    }
  } else if (existing) {
    return `Duplicate ${rule.objectType} primary key: ${String(params[rule.primaryKey])}`;
  }
  return undefined;
}

export interface RuntimeOptions {
  /** Clock for receipts and stamped fields; defaults to the wall clock. */
  readonly now?: () => string;
  /**
   * Records saved by a previous `exportRecords()` (on-device persistence).
   * Unknown object types and records without their primary key are skipped.
   */
  readonly initialRecords?: Readonly<Record<string, readonly StoredRecord[]>>;
}

export function createDomainOsdkRuntime(options: RuntimeOptions = {}) {
  const now = options.now ?? (() => new Date().toISOString());
  const stores = new Map<string, Map<string, StoredRecord>>();
  for (const objectType of Object.keys(OBJECT_TYPE_PRIMARY_KEYS)) {
    stores.set(objectType, new Map());
  }
  for (const [objectType, records] of Object.entries(options.initialRecords ?? {})) {
    const store = stores.get(objectType);
    const pkField = (OBJECT_TYPE_PRIMARY_KEYS as Readonly<Record<string, string>>)[objectType];
    if (!store || !pkField) continue;
    for (const record of records) {
      const pk = record[pkField];
      if (typeof pk === "string" && pk) store.set(pk, { ...record, __apiName: objectType, __primaryKey: pk });
    }
  }
  const receipts: ActionReceipt[] = [];

  const localClient: Client = createClient("http://127.0.0.1:0", $ontologyRid, async () => "local-inprocess");

  const list = (objectType: string): StoredRecord[] => Array.from(stores.get(objectType)?.values() ?? []);
  const get = (objectType: string, pk: string): StoredRecord | undefined => stores.get(objectType)?.get(pk);

  function executeAction(
    actionApiName: ActionApiName,
    mode: ExecutionMode,
    params: Record<string, unknown>,
  ): OsdkActionResult {
    const rule = (ACTION_BINDINGS as Readonly<Record<string, ActionRule>>)[actionApiName];
    if (!rule) {
      return { ok: false, reason: `Unknown action: ${String(actionApiName)}` };
    }
    try {
      assertGreenCrossSafe(params);
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
    const pkVal = params[rule.primaryKey];
    if (typeof pkVal !== "string" || !pkVal.trim()) {
      return { ok: false, reason: `Missing required primary key "${rule.primaryKey}"` };
    }
    const expectedDigest = computeValidationDigest(params);
    if (typeof params.validationDigest === "string" && params.validationDigest.length > 0 && params.validationDigest !== expectedDigest) {
      return { ok: false, reason: "Validation digest mismatch between VALIDATE_ONLY and execute payload" };
    }
    const store = stores.get(rule.objectType);
    if (!store) {
      return { ok: false, reason: `Unregistered objectType store: ${rule.objectType}` };
    }
    const existing = store.get(pkVal);
    const ruleError = checkRule(rule, params, existing);
    if (ruleError) return { ok: false, reason: ruleError };

    let source: StoredRecord | undefined;
    if (rule.copyFrom) {
      const sourcePk = params[rule.copyFrom.param];
      const sourceType = rule.copyFrom.objectType ?? rule.objectType;
      source = typeof sourcePk === "string" ? get(sourceType, sourcePk) : undefined;
      if (!source) return { ok: false, reason: `No ${sourceType} to copy from: ${rule.copyFrom.param}=${String(sourcePk)}` };
    }

    const recordedAt = now();
    const userFields: StoredRecord = {};
    for (const [k, v] of Object.entries(params)) {
      if (!GOVERNANCE_FIELDS.has(k) && !CONSENT_FIELDS.has(k) && v !== undefined) userFields[k] = v;
    }
    const merged: StoredRecord = {
      ...(rule.kind === "create" ? { ...(rule.defaults ?? {}) } : { ...existing }),
      ...(source ? Object.fromEntries(rule.copyFrom!.fields.map((f) => [f, source![f]])) : {}),
      ...userFields,
      ...(rule.set ?? {}),
    };
    for (const field of rule.clear ?? []) delete merged[field];
    for (const field of rule.stampNow ?? []) {
      if (isBlank(params[field])) merged[field] = recordedAt;
    }

    for (const [field, ref] of Object.entries(rule.references ?? {})) {
      const target = merged[field];
      if (isBlank(target)) continue;
      const referenced = get(ref.objectType, String(target));
      if (!referenced) return { ok: false, reason: `${field} points to a missing ${ref.objectType}: ${String(target)}` };
      for (const [stateField, values] of Object.entries(ref.state ?? {})) {
        if (!values.includes(referenced[stateField] as Scalar)) {
          return { ok: false, reason: `${ref.objectType} ${String(target)} has ${stateField}=${String(referenced[stateField])}; needs ${values.join(" or ")}` };
        }
      }
    }

    const guard = (ACTION_GUARDS as Readonly<Record<string, ((ctx: GuardContext) => string | undefined) | undefined>>)[actionApiName];
    if (guard) {
      const guardError = guard({ now: recordedAt, params, existing, merged, list, get });
      if (guardError) return { ok: false, reason: guardError };
    }

    let consentScope: ConsentScope = "none";
    let requiresOwner = false;
    if (rule.consent) {
      const audience = String(merged[rule.consent.audienceParam] ?? "");
      const impactScope = rule.consent.impact[audience];
      if (!impactScope) return { ok: false, reason: `Unknown audience for consent rule: ${audience}` };
      const decision = evaluateConsentScope({
        reversible: rule.consent.reversible,
        impactScope,
        externalTransmission: impactScope === "named-recipients" || impactScope === "public",
        personalData: rule.consent.personalData === "fromParam" ? params.containsPersonalData !== false : rule.consent.personalData,
      });
      const consentError = checkConsent(decision, params);
      if (consentError) return { ok: false, reason: consentError };
      consentScope = decision.scope;
      requiresOwner = decision.requiresOwner;
    }

    const receipt: ActionReceipt = {
      actionApiName,
      objectType: rule.objectType,
      primaryKeyValue: pkVal,
      executionMode: mode,
      validationDigest: expectedDigest,
      egressPermitted: false,
      consentScope,
      requiresOwner,
      recordedAt,
    };

    if (mode === "VALIDATE_ONLY") {
      return { ok: true, receipt };
    }

    if (rule.kind === "delete") {
      store.delete(pkVal);
      receipts.push(receipt);
      return { ok: true, receipt, record: existing };
    }

    const record: StoredRecord = {
      ...merged,
      __apiName: rule.objectType,
      __primaryKey: pkVal,
      egressPermitted: false,
      executionMode: mode,
      validationDigest: expectedDigest,
      governanceStatus: "recorded",
      createdAt: existing?.createdAt ?? params.createdAt ?? recordedAt,
      updatedAt: recordedAt,
    };
    store.set(pkVal, record);
    if (rule.alsoModify) {
      const target = get(rule.alsoModify.objectType, String(record[rule.alsoModify.keyField]));
      if (target) {
        for (const [targetField, sourceField] of Object.entries(rule.alsoModify.fields)) target[targetField] = record[sourceField];
        target.updatedAt = recordedAt;
      }
    }
    receipts.push(receipt);
    return { ok: true, receipt, record };
  }

  /** Validate, then execute with the digest bound by the dry run. */
  function submit(actionApiName: ActionApiName, params: Record<string, unknown>): OsdkActionResult {
    const payload: Record<string, unknown> = { egressPermitted: false, ...params };
    payload.validationDigest = computeValidationDigest(payload);
    const dry = executeAction(actionApiName, "VALIDATE_ONLY", payload);
    if (!dry.ok) return dry;
    return executeAction(actionApiName, "VALIDATE_AND_EXECUTE", payload);
  }

  function query(queryApiName: string, params: Record<string, unknown> = {}): { ok: boolean; reason?: string; value?: StoredRecord[] } {
    const q = QUERIES.find((candidate) => candidate.apiName === queryApiName);
    if (!q) return { ok: false, reason: `Unknown query: ${queryApiName}` };
    const paramError = checkQueryParams(q, params);
    if (paramError) return { ok: false, reason: paramError };
    return { ok: true, value: q.run({ now: now(), list, get }, params) };
  }

  return {
    repo: REPO_FULL_NAME,
    ontologyRid: ONTOLOGY_RID,
    sdkOntologyRid: $ontologyRid,
    namespace: ONTOLOGY_NAMESPACE,
    ontologyApiName: ONTOLOGY_API_NAME,
    reservedYataversePort: RESERVED_YATAVERSE_PORT,
    client: localClient,
    executeAction,
    submit,
    query,
    listObjects: list,
    getObject: get,
    getReceipts: () => [...receipts],
    /** Plain copy of every stored record, keyed by object type, for on-device persistence. */
    exportRecords: (): Record<string, StoredRecord[]> =>
      Object.fromEntries(Array.from(stores, ([objectType, store]) => [objectType, Array.from(store.values(), (r) => ({ ...r }))])),
  };
}

export type DomainOsdkRuntime = ReturnType<typeof createDomainOsdkRuntime>;
