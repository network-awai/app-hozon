// Generate Hozon's Itonami operations contract from the checked-in ontology.
// Run `node operations/generate.mts` after changing osdk/ontology.json or
// osdk/ontology-metadata.json. The generated descriptor is the source for the
// MCP tools, AG-UI mappings, and A2UI mappings; hozon.mts consumes it.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const ontology = JSON.parse(readFileSync(resolve(root, "osdk/ontology.json"), "utf8"));
const metadata = JSON.parse(readFileSync(resolve(root, "osdk/ontology-metadata.json"), "utf8"));
const tauri = JSON.parse(readFileSync(resolve(root, "tauri/src-tauri/tauri.conf.json"), "utf8"));
const tauriAndroid = JSON.parse(readFileSync(resolve(root, "tauri/src-tauri/tauri.android.conf.json"), "utf8"));

const packageId = "network.awai.drive";
const androidAppId = tauriAndroid.identifier as string;
const app = {
  appId: packageId,
  title: tauri.productName as string,
  version: tauri.version as string,
  description: "Awai Drive keeps files, folders, permissions, revisions, comments, devices, and sync records on this device. Writes require operation-specific consent.",
};
const screen = {
  id: "app",
  title: tauri.productName as string,
  resourceUri: `ui://${packageId}/app`,
  source: "src/DriveScreen.tsx",
  screenSource: "operations/screen.mts",
  sameAsAppBody: true,
  displayModes: ["inline", "fullscreen"],
  connectDomains: [] as string[],
};
const snake = (value: string) => value.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "").toLowerCase();
const kebab = (value: string) => value.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
const objectOperation = (name: string) => `${snake(name)}_read`;
const actionOperation = (name: string) => snake(name);

const objects = Object.keys(ontology.ontology.objectTypes).filter((name) => metadata.objectTypes[name]);
const actions = Object.keys(ontology.ontology.actionTypes);
const functions = Object.keys(metadata.queryTypes);

const parameterSchema = (parameter: any) => {
  const type = parameter.dataType.type;
  const schema: Record<string, unknown> = type === "timestamp"
    ? { type: "string", format: "date-time" }
    : type === "integer" || type === "long"
      ? { type: "integer" }
      : type === "double" || type === "float"
        ? { type: "number" }
        : type === "boolean"
          ? { type: "boolean" }
          : type === "object"
            ? { type: "object" }
            : { type: "string" };
  const options = parameter.validation?.defaultValidation?.allowedValues?.options as Array<{ value: unknown }> | undefined;
  if (options) schema.enum = options.map((entry) => entry.value);
  return schema;
};

const inputSchema = (parameters: Record<string, any>) => {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [name, parameter] of Object.entries(parameters)) {
    properties[name] = parameterSchema(parameter);
    if (parameter.required) required.push(name);
  }
  return { type: "object", properties, required, additionalProperties: false };
};

const consent = (displayName: string, args: Record<string, unknown> = {}) => {
  const target = args.fileName ? `ファイル「${String(args.fileName)}」` : args.folderName ? `フォルダ「${String(args.folderName)}」` : args.spaceName ? `共有ドライブ「${String(args.spaceName)}」` : "この端末のドライブ";
  return `Awai Drive の「${displayName}」を実行します。${target}が変わります。`;
};

const modelOperations = [
  ...objects.map((objectName) => ({
    name: objectOperation(objectName),
    title: `${objectName} を読む`,
    readOnly: true,
    destructive: false,
    openWorld: false,
    screen: screen.id,
    sourceKind: "object" as const,
    sourceApiName: objectName,
    input: { type: "object", properties: { id: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 500 } }, additionalProperties: false },
  })),
  ...functions.map((functionName) => ({
    name: snake(functionName),
    title: `${metadata.queryTypes[functionName].displayName ?? functionName} を読む`,
    readOnly: true,
    destructive: false,
    openWorld: false,
    screen: screen.id,
    sourceKind: "function" as const,
    sourceApiName: functionName,
    input: inputSchema(metadata.queryTypes[functionName].parameters ?? {}),
  })),
  ...actions.map((actionName) => ({
    name: actionOperation(actionName),
    title: metadata.actionTypes[actionName].displayName ?? actionName,
    readOnly: false,
    destructive: /delete|trash|revoke/.test(actionName),
    openWorld: /^share-/.test(actionName) || actionName === "add-shared-space-member",
    screen: screen.id,
    sourceKind: "action" as const,
    sourceApiName: actionName,
    input: inputSchema(metadata.actionTypes[actionName].parameters),
    consent: (args: Record<string, unknown>) => consent(metadata.actionTypes[actionName].displayName ?? actionName, args),
  })),
];

const screenTools = [
  { name: "get_state", title: "Awai Drive の画面が状態を読む", readOnly: true, destructive: false, openWorld: false, visibility: ["app"], screen: screen.id },
  { name: "put_state", title: "Awai Drive の画面が状態を保存する", readOnly: false, destructive: true, openWorld: false, visibility: ["app"], screen: screen.id },
];

const descriptor = {
  schema: "awai.app.operations.v1",
  appId: packageId,
  packageId,
  androidAppId,
  app,
  screen,
  operationsModule: "operations/hozon.mts",
  bridgeRegistration: {
    registry: "packages/itonami-mcp-app/apps.json",
    appId: packageId,
    prefix: "hozon",
    operations: "../../apps/hozon/operations/hozon.mts",
  },
  operations: modelOperations.map(({ consent: _consent, ...operation }) => operation),
  screenTools,
  mcpTools: modelOperations.map((operation) => ({
    toolName: `hozon_${operation.name}`,
    operationId: operation.name,
    sourceKind: operation.sourceKind,
    sourceApiName: operation.sourceApiName,
    readOnly: operation.readOnly,
    destructive: operation.destructive,
    openWorld: operation.openWorld,
    consentRequired: !operation.readOnly,
    resourceUri: screen.resourceUri,
  })),
  agUiMappings: [
    ...objects.map((objectName) => ({
      operationId: objectOperation(objectName), eventName: "STATE_SNAPSHOT", stateField: objectName,
      sourceKind: "object", sourceApiName: objectName, direction: "state", mappingStatus: "implemented",
    })),
    ...functions.map((functionName) => ({
      operationId: snake(functionName), eventName: "STATE_SNAPSHOT", stateField: functionName,
      sourceKind: "function", sourceApiName: functionName, direction: "output", mappingStatus: "implemented",
    })),
    ...actions.map((actionName) => ({
      operationId: actionOperation(actionName), eventName: "ACTION_REQUEST", actionName,
      sourceKind: "action", sourceApiName: actionName, direction: "action", consentRequired: true, mappingStatus: "implemented",
    })),
  ],
  a2UiMappings: [
    ...objects.map((objectName) => ({
      operationId: objectOperation(objectName), surfaceId: `hozon-${kebab(objectName)}`, componentType: "List",
      dataField: objectName, sourceKind: "object", sourceApiName: objectName, mappingStatus: "implemented",
    })),
    ...actions.map((actionName) => ({
      operationId: actionOperation(actionName), surfaceId: "hozon-actions", componentType: "Button", dataField: actionOperation(actionName),
      actionName, sourceKind: "action", sourceApiName: actionName, mappingStatus: "implemented",
    })),
    ...functions.map((functionName) => ({
      operationId: snake(functionName), surfaceId: "hozon-functions", componentType: "Text", dataField: functionName,
      sourceKind: "function", sourceApiName: functionName, mappingStatus: "implemented",
    })),
  ],
  catalog: { source: "osdk/ontology.json", objects, actions, functions, toolCount: modelOperations.length },
};

const catalog = {
  schema: "awai.app.operations-catalog.v1",
  app,
  ontology: {
    rid: metadata.ontology.rid,
    apiName: metadata.ontology.apiName,
    displayName: metadata.ontology.displayName,
  },
  objects: objects.map((name) => {
    const spec = ontology.ontology.objectTypes[name].objectType;
    const meta = metadata.objectTypes[name].objectType;
    return { apiName: name, primaryKey: spec.primaryKeys[0], titleProperty: meta.titleProperty, properties: Object.keys(spec.propertyTypes) };
  }),
  actions: actions.map((name) => ({
    apiName: name,
    displayName: metadata.actionTypes[name].displayName ?? name,
    description: metadata.actionTypes[name].description ?? "",
    input: inputSchema(metadata.actionTypes[name].parameters),
  })),
  functions: functions.map((name) => ({
    apiName: name,
    displayName: metadata.queryTypes[name].displayName ?? name,
    description: metadata.queryTypes[name].description ?? "",
    input: inputSchema(metadata.queryTypes[name].parameters ?? {}),
  })),
};

writeFileSync(resolve(root, "operations/catalog.json"), `${JSON.stringify(catalog, null, 2)}\n`);
writeFileSync(resolve(root, "operations/descriptor.json"), `${JSON.stringify(descriptor, null, 2)}\n`);
console.log(`Generated ${modelOperations.length} Hozon operations (${objects.length} objects, ${functions.length} functions, ${actions.length} consent-gated writes)`);
