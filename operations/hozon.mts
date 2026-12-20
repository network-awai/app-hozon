// Hozon's app-local operations module (AWAI-4388/4389, item 1380).
//
// Hozon is an Awai app installed from Itonami Store. It ships this module for the
// single Itonami MCP app, which registers it in packages/itonami-mcp-app/apps.json
// and offers these operations as MCP tools and Hozon's own screen as a ui://
// resource. The app's React body remains the screen; there is no MCP-only screen.
//
// The descriptor is generated from osdk/ontology.json and
// osdk/ontology-metadata.json by operations/generate.mts. Reads project the same
// on-device OSDK runtime as the app. Writes execute ontology Actions through
// VALIDATE_ONLY then VALIDATE_AND_EXECUTE, and the bridge refuses them unless
// the host can ask for operation-specific consent. A host without elicitation
// gets no writes. The app-only get_state / put_state tools let the same React
// screen use the MCP host's storage.
//
// Protocol mappings follow awai-os packages/itonami-mcp-app/protocol-bridge.mts:
//   - AG-UI: STATE_SNAPSHOT for object and function reads; ACTION_REQUEST for actions.
//   - A2UI: List for object collections; Button for actions; Text for function results.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import catalog from "./catalog.json" with { type: "json" };
import descriptor from "./descriptor.json" with { type: "json" };
import { buildScreen } from "./screen.mts";
import { ACTION_BINDINGS } from "../osdk/constants.mts";
import { createDomainOsdkRuntime } from "../osdk/runtime.mts";

type Json = Record<string, unknown>;
interface Catalog {
  app: { appId: string; title: string; version: string };
  objects: ReadonlyArray<{ apiName: string; primaryKey: string; titleProperty: string; properties: readonly string[] }>;
  actions: ReadonlyArray<{ apiName: string; displayName: string; description: string; input: Json }>;
  functions: ReadonlyArray<{ apiName: string; displayName: string; description: string }>;
}
interface OperationDescriptor {
  name: string;
  title: string;
  readOnly: boolean;
  destructive: boolean;
  openWorld: boolean;
  screen?: string;
  visibility?: readonly string[];
  input: Json;
  sourceKind?: "object" | "action" | "function";
  sourceApiName?: string;
}
interface MappingDescriptor {
  mappingId: string;
  packageId: string;
  operationId: string;
  eventName?: string;
  stateField?: string;
  actionName?: string;
  sourceKind?: string;
  sourceApiName?: string;
  direction?: string;
  payloadSchema?: string;
  surfaceId?: string;
  componentType?: string;
  dataField?: string;
  mappingStatus?: string;
  evidencePath?: string;
}
interface Descriptor {
  schema: string;
  appId: string;
  packageId: string;
  app: { appId: string; title: string; version: string; description: string };
  screen: { id: string; title: string; displayModes: readonly string[]; connectDomains: readonly string[]; resourceUri?: string };
  operationsModule: string;
  operations: readonly OperationDescriptor[];
  screenTools: readonly OperationDescriptor[];
  mcpTools: readonly Json[];
  agUiMappings: readonly MappingDescriptor[];
  a2UiMappings: readonly MappingDescriptor[];
}

const catalogData = catalog as unknown as Catalog;
const descriptorData = descriptor as unknown as Descriptor;

export const app = descriptorData.app;
export const APP = Object.freeze({
  ...app,
  packageId: descriptorData.packageId,
  androidAppId: (descriptorData as Descriptor & { androidAppId?: string }).androidAppId,
  screenId: descriptorData.screen.id,
  resourceUri: descriptorData.screen.resourceUri ?? `ui://${descriptorData.packageId}/${descriptorData.screen.id}`,
});

export const screens = [{
  ...descriptorData.screen,
  resourceUri: APP.resourceUri,
  mimeType: "text/html;profile=mcp-app",
  sameAsAppBody: true,
  html: (options?: { distDir?: string }) => buildScreen("mcp", options),
}] as const;

function consentText(title: string, args: Json = {}): string {
  const target = args.fileName
    ? `ファイル「${String(args.fileName)}」`
    : args.folderName
      ? `フォルダ「${String(args.folderName)}」`
      : args.spaceName
        ? `共有ドライブ「${String(args.spaceName)}」`
        : "この端末のドライブ";
  return `Awai Drive の「${title}」を実行します。${target}が変わります。`;
}

const modelOperations = descriptorData.operations.map((operation) => ({
  ...operation,
  ...(operation.readOnly ? {} : { consent: (args: Json) => consentText(operation.title, args) }),
}));
const stateOperations = descriptorData.screenTools.map((operation) => ({
  ...operation,
  input: operation.name === "put_state"
    ? { type: "object", properties: { expectedRevision: { type: "integer", minimum: 0 }, data: { type: "object" } }, required: ["expectedRevision", "data"], additionalProperties: false }
    : { type: "object", properties: {}, additionalProperties: false },
  ...(operation.name === "put_state" ? { consent: (_args: Json) => "Awai Drive の画面の状態を保存します。この端末のドライブだけが変わります。" } : {}),
}));

export const operations = [...modelOperations, ...stateOperations] as const;
export type OperationName = (typeof operations)[number]["name"];
export const operationBindings = Object.freeze(Object.fromEntries(operations.map((operation) => [
  operation.name,
  Object.freeze({ action: operation.sourceKind === "action" ? operation.sourceApiName : null, consentRequired: !operation.readOnly }),
])));

export const agUiMappings = Object.freeze(descriptorData.agUiMappings.map((mapping) => ({
  ...mapping,
  mappingStatus: "implemented" as const,
  evidencePath: "operations/hozon.mts",
})));
export const a2UiMappings = Object.freeze(descriptorData.a2UiMappings.map((mapping) => ({
  ...mapping,
  mappingStatus: "implemented" as const,
  evidencePath: "operations/hozon.mts",
})));

export const contract = Object.freeze({
  schema: descriptorData.schema,
  agUi: Object.freeze({ events: Object.freeze(["STATE_SNAPSHOT", "ACTION_REQUEST"]), mappings: agUiMappings }),
  a2ui: Object.freeze({ version: "1.0", catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json", components: Object.freeze(["List", "Button", "Text"]), mappings: a2UiMappings }),
});

export const catalogSummary = Object.freeze({
  packageId: descriptorData.packageId,
  objects: Object.freeze(catalogData.objects.map((object) => object.apiName)),
  actions: Object.freeze(catalogData.actions.map((action) => action.apiName)),
  functions: Object.freeze(catalogData.functions.map((fn) => fn.apiName)),
});

/** JSON-serialisable evidence for the bridge's compatibility matrix and CI checks. */
export function protocolEvidence() {
  return {
    packageId: APP.appId,
    appId: "hozon",
    operationsModule: "operations/hozon.mts",
    descriptorPath: "operations/descriptor.json",
    screens: screens.map((screen) => ({ id: screen.id, resourceUri: screen.resourceUri, sameAsAppBody: screen.sameAsAppBody })),
    operations: operations.map((operation) => ({ ...operation, binding: operationBindings[operation.name] })),
    agUiMappings,
    a2UiMappings,
    mcpTools: descriptorData.mcpTools,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(`${JSON.stringify(protocolEvidence(), null, 2)}\n`);
}

// ---------------------------------------------------------------------------------------------
// Local OSDK execution and app-only state tools.
// ---------------------------------------------------------------------------------------------

export interface LocalHozonRuntime {
  readonly runtime: ReturnType<typeof createDomainOsdkRuntime>;
  readonly view: {
    list(objectType: string): ReturnType<ReturnType<typeof createDomainOsdkRuntime>["listObjects"]>;
    get(objectType: string, primaryKey: string): ReturnType<ReturnType<typeof createDomainOsdkRuntime>["getObject"]>;
  };
  readonly query: (apiName: string, params?: Json) => ReturnType<ReturnType<typeof createDomainOsdkRuntime>["query"]>;
  readonly apply: (apiName: string, params?: Json, mode?: "VALIDATE_ONLY" | "VALIDATE_AND_EXECUTE") => ReturnType<ReturnType<typeof createDomainOsdkRuntime>["submit"]>;
}

export function createLocalRuntime(options: { initialRecords?: Readonly<Record<string, readonly Json[]>>; now?: () => string } = {}): LocalHozonRuntime {
  const runtime = createDomainOsdkRuntime({ initialRecords: options.initialRecords as never, now: options.now });
  return {
    runtime,
    view: { list: (objectType) => runtime.listObjects(objectType), get: (objectType, primaryKey) => runtime.getObject(objectType, primaryKey) },
    query: (apiName, params = {}) => runtime.query(apiName, params),
    apply: (apiName, params = {}, mode = "VALIDATE_AND_EXECUTE") => mode === "VALIDATE_ONLY"
      ? runtime.executeAction(apiName as never, "VALIDATE_ONLY", { egressPermitted: false, ...params })
      : runtime.submit(apiName as never, params),
  };
}

function actionOperation(name: string): OperationDescriptor {
  const operation = descriptorData.operations.find((candidate) => candidate.name === name);
  if (!operation || operation.sourceKind !== "action") throw new Error(`unknown action operation: ${name}`);
  return operation;
}

function normalizeActionArgs(apiName: string, args: Json): Json {
  const rule = (ACTION_BINDINGS as Record<string, any>)[apiName];
  const params: Json = { ...args };
  if (rule?.kind !== "create") {
    const objectParameter = rule?.kind === "delete" ? "objectToDeleteParameter" : "objectToModifyParameter";
    const ref = params[objectParameter];
    if (ref !== undefined) {
      params[rule.primaryKey] = typeof ref === "object" && ref !== null
        ? ((ref as Json).$primaryKey ?? (ref as Json).primaryKey ?? (ref as Json).__primaryKey)
        : ref;
      delete params[objectParameter];
    }
  }
  return params;
}

/** Execute one operation through the same on-device OSDK runtime as the app. */
export function applyOperation(
  runtime: LocalHozonRuntime,
  name: string,
  args: Json = {},
  options: { consent?: boolean; mode?: "VALIDATE_ONLY" | "VALIDATE_AND_EXECUTE" } = {},
) {
  const operation = operations.find((candidate) => candidate.name === name);
  if (!operation) return { ok: false as const, code: "unknown-operation" as const };
  if (!operation.readOnly && options.consent !== true) return { ok: false as const, code: "consent-required" as const };
  if (operation.sourceKind === "object") {
    const rows = runtime.view.list(operation.sourceApiName ?? "");
    const primaryKey = catalogData.objects.find((item) => item.apiName === operation.sourceApiName)?.primaryKey ?? "";
    const filtered = typeof args.id === "string" && args.id ? rows.filter((row) => String(row[primaryKey]) === args.id) : rows;
    const limit = typeof args.limit === "number" ? Math.max(0, Math.min(500, Math.trunc(args.limit))) : filtered.length;
    return { ok: true as const, records: filtered.slice(0, limit) };
  }
  if (operation.sourceKind === "function") {
    const result = runtime.query(operation.sourceApiName ?? "", args);
    if (!result.ok) return { ok: false as const, code: "query-failed" as const, reason: result.reason };
    return { ok: true as const, records: result.value ?? [] };
  }
  const action = actionOperation(name);
  return runtime.apply(action.sourceApiName ?? "", normalizeActionArgs(action.sourceApiName ?? "", args), options.mode ?? "VALIDATE_AND_EXECUTE");
}

const HOST = "awai.shell.host.v1";
const STATE_SCHEMA = "awai.ontology.records.v1";
const dataDir = platform() === "darwin" ? join(homedir(), "Library", "Application Support") : process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share");
const statePath = () => process.env.HOZON_STATE ?? join(dataDir, APP.appId, "operations-state.json");

type StateEnvelope = { schema: string; revision: number; data: unknown };
function envelope(): StateEnvelope {
  if (!existsSync(statePath())) return { schema: HOST, revision: 0, data: null };
  const parsed = JSON.parse(readFileSync(statePath(), "utf8")) as Partial<StateEnvelope>;
  const revision = parsed?.revision;
  if (parsed?.schema !== HOST || !Number.isSafeInteger(revision) || revision === undefined || revision < 0 || !Object.hasOwn(parsed, "data")) {
    throw Object.assign(new Error("state-invalid"), { code: "state-invalid" });
  }
  return parsed as StateEnvelope;
}

function writeEnvelope(data: unknown, expectedRevision: number): StateEnvelope {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Object.assign(new Error("invalid-revision"), { code: "invalid-revision" });
  const current = envelope();
  if (current.revision !== expectedRevision) throw Object.assign(new Error("state-conflict"), { code: "state-conflict" });
  const next: StateEnvelope = { schema: HOST, revision: expectedRevision + 1, data };
  const path = statePath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(next)}\n`);
  renameSync(`${path}.tmp`, path);
  return next;
}

function recordsFromState(data: unknown): Readonly<Record<string, readonly Json[]>> | undefined {
  if (data === null || data === undefined) return undefined;
  if (typeof data !== "object" || Array.isArray(data)) throw Object.assign(new Error("state-invalid"), { code: "state-invalid" });
  const value = data as { schema?: string; records?: Record<string, Json[]> };
  if (value.schema !== STATE_SCHEMA || typeof value.records !== "object" || value.records === null) {
    throw Object.assign(new Error("state-invalid"), { code: "state-invalid" });
  }
  return value.records;
}

function currentRuntime(): LocalHozonRuntime {
  return createLocalRuntime({ initialRecords: recordsFromState(envelope().data) });
}

function persistRuntime(runtime: LocalHozonRuntime): StateEnvelope {
  const current = envelope();
  return writeEnvelope({ schema: STATE_SCHEMA, records: runtime.runtime.exportRecords() }, current.revision);
}

/** Stable read/write view for callers that use the bridge's MCP shape. */
export function call(name: string, args: Json = {}) {
  if (name === "get_state") {
    const state = envelope();
    return { text: `revision ${state.revision}`, structured: state };
  }
  if (name === "put_state") {
    if (!args || typeof args !== "object" || typeof args.data !== "object" || args.data === null || Array.isArray(args.data)) {
      throw Object.assign(new Error("state-invalid"), { code: "state-invalid" });
    }
    const next = writeEnvelope(args.data, Number(args.expectedRevision));
    return { text: `保存しました（revision ${next.revision}）`, structured: next };
  }
  const operation = operations.find((candidate) => candidate.name === name);
  if (!operation) throw new Error(`unknown operation ${name}`);
  const runtime = currentRuntime();
  if (operation.readOnly) {
    if (operation.sourceKind === "object") {
      const result = applyOperation(runtime, name, args);
      if (!result.ok || !("records" in result)) throw Object.assign(new Error("object-read-failed"), { code: "object-read-failed" });
      return { text: `${operation.sourceApiName}: ${result.records.length} 件`, structured: { objectType: operation.sourceApiName, count: result.records.length, items: result.records } };
    }
    if (operation.sourceKind === "function") {
      const result = applyOperation(runtime, name, args);
      if (!result.ok || !("records" in result)) throw Object.assign(new Error(result.reason ?? "function-failed"), { code: "function-failed" });
      return { text: `${operation.sourceApiName}: ${result.records.length} 件`, structured: { function: operation.sourceApiName, result: result.records } };
    }
    throw new Error(`unknown read operation ${name}`);
  }
  const result = applyOperation(runtime, name, args, { consent: true });
  if (!result.ok) throw Object.assign(new Error(result.reason ?? "action-failed"), { code: "action-failed" });
  persistRuntime(runtime);
  return { text: `${operation.sourceApiName} を実行しました`, structured: { action: operation.sourceApiName, result } };
}
