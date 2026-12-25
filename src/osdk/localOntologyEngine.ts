// On-device Ontology engine: answers the public Foundry Ontology REST v2
// calls that @osdk/client makes, from this repo's in-process OSDK runtime
// (osdk/runtime.mts) and its compiled metadata (osdk/ontology-metadata.json).
// Nothing leaves the device: the client's fetch is this function, and the
// object store is persisted in the app-scoped Awai Shell host state.
// Shared verbatim by app-hozon, app-fairu and app-shashin.
import { createClient, type Client } from "@osdk/client";
import { ACTION_BINDINGS, type ActionApiName } from "../../osdk/constants.mts";
import { checkOf, exportProblem } from "../../osdk/export-check.mts";
import type { ActionRule, StoredRecord } from "../../osdk/rules.mts";
import { createDomainOsdkRuntime, type DomainOsdkRuntime } from "../../osdk/runtime.mts";

export const LOCAL_ORIGIN = "https://ontology.awai.local";
const STATE_SCHEMA = "awai.ontology.records.v1";

type Wire = Record<string, unknown>;

interface LinkTypeMeta {
  apiName: string;
  cardinality: "ONE" | "MANY";
  foreignKeyPropertyApiName?: string;
  linkTypeRid: string;
  objectTypeApiName: string;
}

interface ObjectTypeFullMeta {
  objectType: { apiName: string; primaryKey: string; titleProperty: string; rid?: string };
  linkTypes: LinkTypeMeta[];
}

export interface OntologyMetadataJson {
  ontology: { apiName: string; rid: string; displayName?: string; description?: string };
  objectTypes: Record<string, ObjectTypeFullMeta>;
  actionTypes: Record<string, unknown>;
  queryTypes: Record<string, { output?: { type?: string } } & Wire>;
  interfaceTypes?: Record<string, unknown>;
}

/** The bounded, app-scoped state store (Awai Shell host v1 shape). */
export interface RecordStore {
  read(): Promise<{ revision: number; data: unknown }>;
  write(args: { expectedRevision: number; data: unknown }): Promise<{ revision: number }>;
}

export interface EngineEvent {
  readonly method: string;
  readonly path: string;
  readonly mode?: string;
  readonly actionApiName?: string;
  readonly queryApiName?: string;
  readonly ok?: boolean;
}

interface WhereNode {
  type: string;
  field?: string;
  value?: unknown;
}

interface ObjectSetNode {
  type: string;
  objectType?: string;
  objectSet?: ObjectSetNode;
  objectSets?: ObjectSetNode[];
  objects?: string[];
  where?: WhereNode;
  link?: string;
}

/** Generated SDK action api names are camelCase; the ontology keys are kebab-case. */
const camel = (kebab: string) => kebab.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const ACTION_KEYS = new Map<string, ActionApiName>(
  (Object.keys(ACTION_BINDINGS) as ActionApiName[]).flatMap((k) => [[k, k], [camel(k), k]] as const),
);
/** @osdk/maker names the edited object's parameter; the runtime rules name its primary key. */
const OBJECT_PARAMS = ["objectToModifyParameter", "objectToDeleteParameter"] as const;

function toRuntimeParams(rule: ActionRule, raw: Wire): Wire {
  const params: Wire = {};
  for (const [k, v] of Object.entries(raw)) if (v !== null && v !== undefined) params[k] = v;
  for (const key of OBJECT_PARAMS) {
    if (!(key in params)) continue;
    const ref = params[key] as unknown;
    const pk = typeof ref === "object" && ref !== null ? ((ref as Wire).$primaryKey ?? (ref as Wire).primaryKey ?? (ref as Wire).__primaryKey) : ref;
    delete params[key];
    params[rule.primaryKey] = pk;
  }
  return params;
}

const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });

const notFound = (errorName: string) => json({ errorCode: "NOT_FOUND", errorName, parameters: {} }, 404);

const RID_PREFIX = "ri.awai-ontology.local.object.";
export const objectRid = (objectType: string, pk: string) => `${RID_PREFIX}${encodeURIComponent(objectType)}.${encodeURIComponent(pk)}`;
function parseRid(rid: string): { objectType: string; pk: string } | undefined {
  if (!rid.startsWith(RID_PREFIX)) return undefined;
  const [type, pk] = rid.slice(RID_PREFIX.length).split(".");
  if (type === undefined || pk === undefined) return undefined;
  return { objectType: decodeURIComponent(type), pk: decodeURIComponent(pk) };
}

function compare(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

function evaluateWhere(obj: Wire, node?: WhereNode): boolean {
  if (!node) return true;
  const val = node.field ? obj[node.field] : undefined;
  const terms = (v: unknown) => String(v ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  switch (node.type) {
    case "eq":
      return val === node.value;
    case "in":
      return Array.isArray(node.value) && node.value.includes(val);
    case "gt":
      return val != null && node.value != null && compare(val, node.value) > 0;
    case "gte":
      return val != null && node.value != null && compare(val, node.value) >= 0;
    case "lt":
      return val != null && node.value != null && compare(val, node.value) < 0;
    case "lte":
      return val != null && node.value != null && compare(val, node.value) <= 0;
    case "isNull":
      return node.value ? val == null : val != null;
    case "startsWith":
      return typeof val === "string" && val.toLowerCase().startsWith(String(node.value).toLowerCase());
    case "containsAnyTerm":
      return typeof val === "string" && terms(node.value).some((t) => val.toLowerCase().includes(t));
    case "containsAllTerms":
      return typeof val === "string" && terms(node.value).every((t) => val.toLowerCase().includes(t));
    case "containsAllTermsInOrder":
      return typeof val === "string" && val.toLowerCase().includes(String(node.value).toLowerCase());
    case "and":
      return Array.isArray(node.value) && (node.value as WhereNode[]).every((c) => evaluateWhere(obj, c));
    case "or":
      return Array.isArray(node.value) && (node.value as WhereNode[]).some((c) => evaluateWhere(obj, c));
    case "not":
      return !evaluateWhere(obj, node.value as WhereNode);
    default:
      // Unknown filters fail closed: an unsupported filter returns nothing rather than everything.
      return false;
  }
}

/** Edits between two exports, in the Foundry `edits` response shape. */
function diffEdits(before: Record<string, StoredRecord[]>, after: Record<string, StoredRecord[]>) {
  const edits: Array<{ type: "addObject" | "modifyObject" | "deleteObject"; objectType: string; primaryKey: string }> = [];
  for (const objectType of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const old = new Map((before[objectType] ?? []).map((r) => [String(r.__primaryKey), JSON.stringify(r)]));
    const next = new Map((after[objectType] ?? []).map((r) => [String(r.__primaryKey), JSON.stringify(r)]));
    for (const [pk, raw] of next) {
      if (!old.has(pk)) edits.push({ type: "addObject", objectType, primaryKey: pk });
      else if (old.get(pk) !== raw) edits.push({ type: "modifyObject", objectType, primaryKey: pk });
    }
    for (const pk of old.keys()) if (!next.has(pk)) edits.push({ type: "deleteObject", objectType, primaryKey: pk });
  }
  return edits;
}

export interface EngineOptions {
  readonly metadata: OntologyMetadataJson;
  readonly store?: RecordStore;
  readonly now?: () => string;
}

export class LocalOntologyEngine {
  readonly metadata: OntologyMetadataJson;
  readonly events: EngineEvent[] = [];
  private runtime: DomainOsdkRuntime;
  private readonly store?: RecordStore;
  private readonly now?: () => string;
  private revision = 0;
  private loadError: string | undefined;
  private saving: Promise<unknown> = Promise.resolve();
  /** Paths of an earlier version whose files and folders are in the records, or were deleted since. */
  readonly carried = new Set<string>();

  constructor(options: EngineOptions) {
    this.metadata = options.metadata;
    this.store = options.store;
    this.now = options.now;
    this.runtime = createDomainOsdkRuntime({ now: options.now });
  }

  get ontologyRid(): string {
    return this.metadata.ontology.rid;
  }

  /** Loads saved records. Unreadable state is kept and refused, never reset. */
  async load(): Promise<void> {
    if (!this.store) return;
    try {
      const state = await this.store.read();
      this.revision = state.revision;
      const data = state.data as { schema?: string; records?: Record<string, StoredRecord[]>; carried?: string[]; check?: unknown } | null;
      if (state.revision > 0) {
        if (data?.schema !== STATE_SCHEMA || typeof data.records !== "object" || data.records === null) {
          this.loadError = "unreadable-state";
          return;
        }
        // States from before AWAI-3992 have no check; the next save adds it.
        const problem = "check" in data ? exportProblem(data.records, data.check) : undefined;
        if (problem) {
          this.loadError = problem;
          return;
        }
        this.runtime = createDomainOsdkRuntime({ now: this.now, initialRecords: data.records });
        for (const path of data.carried ?? []) this.carried.add(path);
      }
    } catch (err) {
      this.loadError = err instanceof Error ? err.message : String(err);
    }
  }

  get status(): { loadError?: string; revision: number } {
    return { loadError: this.loadError, revision: this.revision };
  }

  isEmpty(): boolean {
    return Object.values(this.runtime.exportRecords()).every((records) => records.length === 0);
  }

  getObject(objectType: string, primaryKey: string): StoredRecord | undefined {
    const record = this.runtime.getObject(objectType, primaryKey);
    return record ? { ...record } : undefined;
  }

  /** Receipts of every executed action (proposal-only audit trail; no secrets). */
  receipts() {
    return this.runtime.getReceipts();
  }

  list(objectType: string): StoredRecord[] {
    return this.runtime.listObjects(objectType);
  }

  /** Several actions in one save. `steps` returns the earlier paths that they stand for. Nothing stays when the save fails. */
  async submitAll(steps: (submit: (action: ActionApiName, params: Wire) => boolean) => string[]): Promise<boolean> {
    if (this.loadError) return false;
    const before = this.runtime.exportRecords();
    let paths: string[] = [];
    try {
      paths = steps((action, params) => this.runtime.submit(action, params).ok);
      for (const path of paths) this.carried.add(path);
      await this.persist();
      return true;
    } catch {
      this.runtime = createDomainOsdkRuntime({ now: this.now, initialRecords: before });
      for (const path of paths) this.carried.delete(path);
      return false;
    }
  }

  /** One save after the other, so that two at once do not refuse each other. */
  private persist(): Promise<void> {
    const store = this.store;
    if (!store) return Promise.resolve();
    const next = this.saving.catch(() => undefined).then(async () => {
      const carried = this.carried.size ? { carried: [...this.carried] } : {};
      const records = this.runtime.exportRecords();
      const saved = await store.write({ expectedRevision: this.revision, data: { schema: STATE_SCHEMA, records, check: checkOf(records), ...carried } });
      this.revision = saved.revision;
    });
    this.saving = next;
    return next;
  }

  private typeMeta(objectType: string): ObjectTypeFullMeta | undefined {
    return this.metadata.objectTypes[objectType];
  }

  private toWire(objectType: string, record: StoredRecord, includeRid: boolean): Wire {
    const meta = this.typeMeta(objectType);
    const pk = String(record.__primaryKey ?? record[meta?.objectType.primaryKey ?? ""]);
    const wire: Wire = { ...record, __apiName: objectType, __primaryKey: pk };
    wire.__title = record[meta?.objectType.titleProperty ?? ""] ?? pk;
    if (includeRid) wire.__rid = objectRid(objectType, pk);
    return wire;
  }

  private base(objectType: string, includeRid: boolean): Wire[] {
    return this.runtime.listObjects(objectType).map((r) => this.toWire(objectType, r, includeRid));
  }

  /** Follows a link by its foreign key, on whichever side the key is. */
  private traverse(sources: Wire[], linkName: string, includeRid: boolean): Wire[] {
    const out = new Map<string, Wire>();
    for (const source of sources) {
      const sourceType = String(source.__apiName);
      const link = this.typeMeta(sourceType)?.linkTypes.find((l) => l.apiName === linkName);
      if (!link) continue;
      const targetType = link.objectTypeApiName;
      if (link.foreignKeyPropertyApiName) {
        const fk = source[link.foreignKeyPropertyApiName];
        if (typeof fk !== "string" || !fk) continue;
        const target = this.runtime.getObject(targetType, fk);
        if (target) out.set(fk, this.toWire(targetType, target, includeRid));
        continue;
      }
      const reverse = this.typeMeta(targetType)?.linkTypes.find(
        (l) => l.linkTypeRid === link.linkTypeRid && l.objectTypeApiName === sourceType && l.foreignKeyPropertyApiName,
      );
      if (!reverse?.foreignKeyPropertyApiName) continue;
      for (const target of this.runtime.listObjects(targetType)) {
        if (target[reverse.foreignKeyPropertyApiName] === source.__primaryKey) {
          out.set(String(target.__primaryKey), this.toWire(targetType, target, includeRid));
        }
      }
    }
    return [...out.values()];
  }

  private evaluate(node: ObjectSetNode | undefined, includeRid: boolean): Wire[] {
    if (!node) return [];
    const key = (o: Wire) => `${String(o.__apiName)}:${String(o.__primaryKey)}`;
    switch (node.type) {
      case "base":
        return this.base(node.objectType ?? "", includeRid);
      case "static":
        return (node.objects ?? []).flatMap((rid) => {
          const ref = parseRid(rid);
          const record = ref && this.runtime.getObject(ref.objectType, ref.pk);
          return ref && record ? [this.toWire(ref.objectType, record, includeRid)] : [];
        });
      case "filter":
        return this.evaluate(node.objectSet, includeRid).filter((o) => evaluateWhere(o, node.where));
      case "searchAround":
        return this.traverse(this.evaluate(node.objectSet, includeRid), node.link ?? "", includeRid);
      case "union": {
        const seen = new Map<string, Wire>();
        for (const sub of node.objectSets ?? []) for (const o of this.evaluate(sub, includeRid)) seen.set(key(o), o);
        return [...seen.values()];
      }
      case "intersect": {
        const lists = (node.objectSets ?? []).map((s) => this.evaluate(s, includeRid));
        if (lists.length === 0) return [];
        const rest = lists.slice(1).map((l) => new Set(l.map(key)));
        return lists[0].filter((o) => rest.every((s) => s.has(key(o))));
      }
      case "subtract": {
        const lists = (node.objectSets ?? []).map((s) => this.evaluate(s, includeRid));
        if (lists.length === 0) return [];
        const drop = new Set(lists.slice(1).flat().map(key));
        return lists[0].filter((o) => !drop.has(key(o)));
      }
      default:
        return [];
    }
  }

  private page(all: Wire[], body: Wire) {
    const fields = (body.orderBy as { fields?: Array<{ field: string; direction?: "asc" | "desc" }> } | undefined)?.fields ?? [];
    const sorted = fields.length
      ? [...all].sort((a, b) => {
          for (const { field, direction } of fields) {
            const av = a[field];
            const bv = b[field];
            if (av === bv) continue;
            if (av == null) return 1;
            if (bv == null) return -1;
            const c = compare(av, bv);
            if (c !== 0) return direction === "desc" ? -c : c;
          }
          return 0;
        })
      : all;
    const select = Array.isArray(body.select) && body.select.length ? new Set(body.select as string[]) : undefined;
    const projected = select
      ? sorted.map((o) => Object.fromEntries(Object.entries(o).filter(([k]) => k.startsWith("__") || select.has(k))))
      : sorted;
    const offset = Math.max(0, Number.parseInt(String(body.pageToken ?? "0"), 10) || 0);
    const size = typeof body.pageSize === "number" && body.pageSize > 0 ? body.pageSize : 1000;
    const data = projected.slice(offset, offset + size);
    const next = offset + data.length;
    return { data, nextPageToken: next < projected.length ? String(next) : undefined, totalCount: String(projected.length) };
  }

  private validation(ok: boolean, reason?: string) {
    return {
      result: ok ? "VALID" : "INVALID",
      submissionCriteria: ok ? [] : [{ configuredFailureMessage: reason ?? "invalid", result: "INVALID" }],
      parameters: {},
    };
  }

  private async apply(requestedName: string, body: Wire): Promise<Response> {
    const actionApiName = ACTION_KEYS.get(requestedName);
    const mode = (body.options as { mode?: string } | undefined)?.mode ?? "VALIDATE_AND_EXECUTE";
    if (!actionApiName || !(actionApiName in this.metadata.actionTypes)) return notFound("ActionTypeNotFound");
    const rule = (ACTION_BINDINGS as Readonly<Record<string, ActionRule>>)[actionApiName];
    const params = toRuntimeParams(rule, (body.parameters as Wire | undefined) ?? {});
    if (this.loadError) {
      this.events.push({ method: "POST", path: "apply", mode, actionApiName, ok: false });
      return json({ validation: this.validation(false, `state-unavailable: ${this.loadError}`) });
    }
    const name = actionApiName;
    if (mode === "VALIDATE_ONLY") {
      const dry = this.runtime.executeAction(name, "VALIDATE_ONLY", { egressPermitted: false, ...params });
      this.events.push({ method: "POST", path: "apply", mode, actionApiName, ok: dry.ok });
      return json({ validation: this.validation(dry.ok, dry.reason) });
    }
    const before = this.runtime.exportRecords();
    const result = this.runtime.submit(name, params);
    this.events.push({ method: "POST", path: "apply", mode, actionApiName, ok: result.ok });
    if (!result.ok) return json({ validation: this.validation(false, result.reason) });
    try {
      await this.persist();
    } catch (err) {
      // The write did not land: roll the in-memory store back so the screen never shows unsaved data.
      this.runtime = createDomainOsdkRuntime({ now: this.now, initialRecords: before });
      return json({ validation: this.validation(false, `save-failed: ${err instanceof Error ? err.message : String(err)}`) });
    }
    const edits = diffEdits(before, this.runtime.exportRecords());
    return json({
      validation: this.validation(true),
      edits: {
        type: "edits",
        edits,
        addedObjectCount: edits.filter((e) => e.type === "addObject").length,
        modifiedObjectsCount: edits.filter((e) => e.type === "modifyObject").length,
        deletedObjectsCount: edits.filter((e) => e.type === "deleteObject").length,
        addedLinksCount: 0,
        deletedLinksCount: 0,
        editedObjectTypes: [...new Set(edits.map((e) => e.objectType))],
      },
    });
  }

  private executeQuery(queryApiName: string, body: Wire): Response {
    const meta = this.metadata.queryTypes[queryApiName];
    if (!meta) return notFound("QueryNotFound");
    // The generated signature marks every parameter as present; an empty value means "not given".
    const params = Object.fromEntries(
      Object.entries((body.parameters as Wire | undefined) ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== ""),
    );
    const result = this.runtime.query(queryApiName, params);
    this.events.push({ method: "POST", path: "execute", queryApiName, ok: result.ok });
    if (!result.ok) {
      return json({ errorCode: "INVALID_ARGUMENT", errorName: "QueryEncounteredUserFacingError", parameters: { message: result.reason } }, 400);
    }
    const rows = result.value ?? [];
    if (meta.output?.type === "objectSet") {
      return json({ value: { type: "static", objects: rows.map((r) => objectRid(String(r.__apiName), String(r.__primaryKey))) } });
    }
    return json({ value: rows });
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), LOCAL_ORIGIN);
    const method = (input instanceof Request ? input.method : (init?.method ?? "GET")).toUpperCase();
    const raw = input instanceof Request ? await input.clone().text() : typeof init?.body === "string" ? init.body : "";
    const body = (raw ? JSON.parse(raw) : {}) as Wire;
    const path = url.pathname;

    if (url.origin !== LOCAL_ORIGIN) return notFound("ExternalEgressRefused");
    if (method === "GET" && path === "/api/v2/ontologies") {
      return json({ data: [this.metadata.ontology] });
    }
    const prefix = `/api/v2/ontologies/${this.ontologyRid}`;
    const altPrefix = `/api/v2/ontologies/${this.metadata.ontology.apiName}`;
    const rest = path.startsWith(prefix) ? path.slice(prefix.length) : path.startsWith(altPrefix) ? path.slice(altPrefix.length) : undefined;
    if (rest === undefined) return notFound("OntologyNotFound");
    this.events.push({ method, path: rest });
    if (method === "GET" && rest === "") return json(this.metadata.ontology);

    let m: RegExpExecArray | null;
    if (method === "GET" && (m = /^\/objectTypes\/([^/]+)\/fullMetadata$/.exec(rest))) {
      const meta = this.typeMeta(decodeURIComponent(m[1]));
      return meta ? json(meta) : notFound("ObjectTypeNotFound");
    }
    if (method === "GET" && (m = /^\/objectTypes\/([^/]+)$/.exec(rest))) {
      const meta = this.typeMeta(decodeURIComponent(m[1]));
      return meta ? json(meta.objectType) : notFound("ObjectTypeNotFound");
    }
    if (method === "GET" && (m = /^\/actionTypes\/([^/]+)$/.exec(rest))) {
      const key = ACTION_KEYS.get(decodeURIComponent(m[1]));
      const meta = key ? (this.metadata.actionTypes[key] as Wire) : undefined;
      // Answer under the name the client asked for, so its definition and the metadata agree.
      return meta ? json({ ...meta, apiName: decodeURIComponent(m[1]) }) : notFound("ActionTypeNotFound");
    }
    if (method === "GET" && (m = /^\/queryTypes\/([^/]+)$/.exec(rest))) {
      const meta = this.metadata.queryTypes[decodeURIComponent(m[1])];
      return meta ? json(meta) : notFound("QueryTypeNotFound");
    }
    if (method === "GET" && (m = /^\/interfaceTypes\/([^/]+)$/.exec(rest))) {
      const meta = this.metadata.interfaceTypes?.[decodeURIComponent(m[1])];
      return meta ? json(meta) : notFound("InterfaceTypeNotFound");
    }
    if (method === "GET" && (m = /^\/objects\/([^/]+)\/([^/]+)\/links\/([^/]+)$/.exec(rest))) {
      const type = decodeURIComponent(m[1]);
      const record = this.runtime.getObject(type, decodeURIComponent(m[2]));
      const linked = record ? this.traverse([this.toWire(type, record, true)], decodeURIComponent(m[3]), true) : [];
      return json(this.page(linked, Object.fromEntries(url.searchParams)));
    }
    if (method === "GET" && (m = /^\/objects\/([^/]+)\/([^/]+)$/.exec(rest))) {
      const type = decodeURIComponent(m[1]);
      const record = this.runtime.getObject(type, decodeURIComponent(m[2]));
      return record ? json(this.toWire(type, record, true)) : notFound("ObjectNotFound");
    }
    if (method === "POST" && rest === "/objectSets/loadObjects") {
      return json(this.page(this.evaluate(body.objectSet as ObjectSetNode, body.excludeRid !== true), body));
    }
    if (method === "POST" && rest === "/objectSets/loadObjectsMultipleObjectTypes") {
      const page = this.page(this.evaluate(body.objectSet as ObjectSetNode, body.excludeRid !== true), body);
      return json({ ...page, interfaceToObjectTypeMappings: {}, interfaceToObjectTypeMappingsV2: {} });
    }
    if (method === "POST" && (m = /^\/actions\/([^/]+)\/apply$/.exec(rest))) {
      return this.apply(decodeURIComponent(m[1]), body);
    }
    if (method === "POST" && (m = /^\/actions\/([^/]+)\/applyBatch$/.exec(rest))) {
      const requests = (body.requests as Array<{ parameters?: Wire }> | undefined) ?? [];
      const edits: unknown[] = [];
      for (const req of requests) {
        const res = (await (await this.apply(decodeURIComponent(m[1]), { parameters: req.parameters ?? {} })).json()) as {
          validation?: { result?: string };
          edits?: { edits?: unknown[] };
        };
        if (res.validation?.result !== "VALID") return json({ errorCode: "INVALID_ARGUMENT", errorName: "ActionValidationFailed", parameters: {} }, 400);
        edits.push(...(res.edits?.edits ?? []));
      }
      return json({ edits: { type: "edits", edits, addedObjectCount: 0, modifiedObjectsCount: edits.length, deletedObjectsCount: 0, addedLinksCount: 0, deletedLinksCount: 0 } });
    }
    if (method === "POST" && (m = /^\/queries\/([^/]+)\/execute$/.exec(rest))) {
      return this.executeQuery(decodeURIComponent(m[1]), body);
    }
    return notFound("NotFound");
  };

  createClient(): Client {
    return createClient(LOCAL_ORIGIN, this.ontologyRid, async () => "awai-on-device", {}, this.fetch);
  }
}
