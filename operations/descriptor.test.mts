import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { APP, a2UiMappings, agUiMappings, applyOperation, catalogSummary, contract, createLocalRuntime, operations, protocolEvidence, screens } from "./hozon.mts";

const root = resolve(import.meta.dirname, "..");
const descriptor = JSON.parse(readFileSync(resolve(root, "operations/descriptor.json"), "utf8"));

 test("descriptor is generated from the Hozon ontology catalog", () => {
  assert.equal(descriptor.appId, "network.awai.drive");
  assert.equal(descriptor.packageId, "network.awai.drive");
  assert.equal(descriptor.androidAppId, "network.awai.hozon");
  assert.equal(descriptor.screen.id, "app");
  assert.equal(descriptor.screen.resourceUri, "ui://network.awai.drive/app");
  assert.equal(descriptor.operationsModule, "operations/hozon.mts");
  assert.equal(descriptor.bridgeRegistration.appId, descriptor.appId);
  assert.equal(descriptor.bridgeRegistration.prefix, "hozon");
  assert.deepEqual(descriptor.catalog.objects, ["File", "Folder", "SharedSpace", "Permission", "Revision", "Comment", "EncryptedFileRecord", "DeviceHost", "SyncSnapshot"]);
  assert.equal(descriptor.catalog.actions.length, 28);
  assert.deepEqual(descriptor.catalog.functions, ["fileRevisions", "filesInFolder", "openComments", "recentFiles", "searchFiles", "sharedWithMe", "starredFiles", "subfolders", "trashedFiles"]);
  assert.equal(descriptor.catalog.toolCount, 46);
  assert.equal(descriptor.operations.length, 46);
  assert.equal(descriptor.operations.filter((operation: any) => operation.readOnly).length, 18);
  assert.equal(descriptor.operations.filter((operation: any) => !operation.readOnly).length, 28);
  assert.equal(descriptor.screenTools.length, 2);
  assert.ok(descriptor.screenTools.every((operation: any) => operation.visibility?.[0] === "app"));
});

test("every operation has an MCP tool, AG-UI mapping, and A2UI mapping", () => {
  for (const operation of descriptor.operations) {
    const tool = descriptor.mcpTools.find((entry: any) => entry.operationId === operation.name);
    assert.ok(tool, `missing MCP tool for ${operation.name}`);
    assert.equal(tool.consentRequired, !operation.readOnly);
    assert.equal(tool.resourceUri, "ui://network.awai.drive/app");
    const agUi = descriptor.agUiMappings.find((entry: any) => entry.operationId === operation.name);
    assert.ok(agUi, `missing AG-UI mapping for ${operation.name}`);
    assert.equal(agUi.eventName, operation.sourceKind === "action" ? "ACTION_REQUEST" : "STATE_SNAPSHOT");
    const a2ui = descriptor.a2UiMappings.find((entry: any) => entry.operationId === operation.name);
    assert.ok(a2ui, `missing A2UI mapping for ${operation.name}`);
    const expected = operation.sourceKind === "action" ? "Button" : operation.sourceKind === "function" ? "Text" : "List";
    assert.equal(a2ui.componentType, expected);
  }
});

test("the module loads, exposes tools, and serves the app-body screen", async () => {
  assert.equal(APP.appId, "network.awai.drive");
  assert.equal(APP.androidAppId, "network.awai.hozon");
  assert.equal(APP.resourceUri, "ui://network.awai.drive/app");
  assert.equal(operations.length, 48);
  assert.equal(agUiMappings.length, 46);
  assert.equal(a2UiMappings.length, 46);
  assert.ok(agUiMappings.every((mapping) => mapping.mappingStatus === "implemented"));
  assert.ok(a2UiMappings.every((mapping) => mapping.mappingStatus === "implemented"));
  assert.equal(contract.schema, "awai.app.operations.v1");
  assert.equal(screens[0].sameAsAppBody, true);
  assert.equal(screens[0].source, "src/DriveScreen.tsx");
  assert.match(screens[0].html(), /Awai Drive/);
  assert.match(screens[0].html(), /__HOZON_MCP__/);
  const evidence = protocolEvidence();
  assert.equal(evidence.mcpTools.length, 46);
  assert.ok(evidence.mcpTools.every((tool) => tool.resourceUri === APP.resourceUri));
  assert.ok(evidence.mcpTools.some((tool) => tool.toolName === "hozon_share_file" && tool.openWorld));
  assert.ok(evidence.mcpTools.some((tool) => tool.toolName === "hozon_delete_file" && tool.destructive));
  assert.equal(catalogSummary.objects.length, 9);
  assert.equal(catalogSummary.functions.length, 9);
});

test("reads use the shared on-device OSDK runtime and writes fail closed without consent", () => {
  const runtime = createLocalRuntime();
  assert.deepEqual(applyOperation(runtime, "file_read", {}), { ok: true, records: [] });
  assert.deepEqual(applyOperation(runtime, "create_folder", { folderId: "fld-1", folderName: "Documents", ownerPersonId: "person-1" }), { ok: false, code: "consent-required" });
  const created = applyOperation(runtime, "create_folder", { folderId: "fld-1", folderName: "Documents", ownerPersonId: "person-1" }, { consent: true });
  assert.equal(created.ok, true);
  assert.equal(runtime.view.get("Folder", "fld-1")?.folderName, "Documents");
  const renamed = applyOperation(runtime, "rename_folder", { objectToModifyParameter: "fld-1", folderName: "Archive" }, { consent: true });
  assert.equal(renamed.ok, true);
  assert.equal(runtime.view.get("Folder", "fld-1")?.folderName, "Archive");
});
