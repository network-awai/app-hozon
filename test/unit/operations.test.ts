import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import catalog from "../../operations/catalog.json" with { type: "json" };
import {
  APP,
  a2UiMappings,
  agUiMappings,
  applyOperation,
  catalogSummary,
  contract,
  createLocalRuntime,
  operations,
  protocolEvidence,
  screens,
} from "../../operations/hozon.mts";

const root = resolve(import.meta.dirname, "../..");
describe("Hozon app-local operations module", () => {
  it("keeps the Hozon package identity, Android identity, screen id, and same-app-body contract", () => {
    const android = JSON.parse(readFileSync(resolve(root, "tauri/src-tauri/tauri.android.conf.json"), "utf8"));
    expect(APP.appId).toBe("network.awai.drive");
    expect(APP.androidAppId).toBe(android.identifier);
    expect(APP.androidAppId).toBe("network.awai.hozon");
    expect(APP.resourceUri).toBe("ui://network.awai.drive/app");
    expect(APP.screenId).toBe("app");
    expect(contract.schema).toBe("awai.app.operations.v1");
    expect(screens[0]).toMatchObject({ id: "app", resourceUri: APP.resourceUri, sameAsAppBody: true, source: "src/DriveScreen.tsx" });
    expect(existsSync(resolve(root, "src/DriveScreen.tsx"))).toBe(true);
    expect(existsSync(resolve(root, "src/App.tsx"))).toBe(true);
    expect(protocolEvidence().screens).toEqual([{ id: "app", resourceUri: APP.resourceUri, sameAsAppBody: true }]);
  });

  it("derives the catalog from the checked-in Hozon ontology", () => {
    const ir = JSON.parse(readFileSync(resolve(root, "osdk/ontology.json"), "utf8"));
    expect(catalogSummary.packageId).toBe(APP.appId);
    expect(catalogSummary.objects).toEqual([
      "File", "Folder", "SharedSpace", "Permission", "Revision", "Comment", "EncryptedFileRecord", "DeviceHost", "SyncSnapshot",
    ]);
    expect(catalogSummary.actions).toHaveLength(28);
    expect(catalogSummary.functions).toHaveLength(9);
    for (const object of catalog.objects) {
      expect(ir.ontology.objectTypes[object.apiName]).toBeTruthy();
      expect(object.primaryKey).toBe(ir.ontology.objectTypes[object.apiName].objectType.primaryKeys[0]);
    }
    for (const action of catalog.actions) expect(ir.ontology.actionTypes[action.apiName]).toBeTruthy();
    expect(operations).toHaveLength(48);
    expect(operations.filter((operation) => operation.readOnly)).toHaveLength(19);
    expect(operations.filter((operation) => !operation.readOnly)).toHaveLength(29);
    expect(operations.filter((operation) => !operation.readOnly).every((operation) => operation.screen === "app")).toBe(true);
    expect(operations.filter((operation) => !operation.readOnly).every((operation) => "consent" in operation && typeof operation.consent === "function")).toBe(true);
    expect(operations.filter((operation) => operation.visibility?.[0] === "app").map((operation) => operation.name)).toEqual(["get_state", "put_state"]);
  });

  it("implements AG-UI STATE_SNAPSHOT and ACTION_REQUEST mappings", () => {
    expect(agUiMappings.filter((mapping) => mapping.eventName === "STATE_SNAPSHOT")).toHaveLength(18);
    expect(agUiMappings.filter((mapping) => mapping.eventName === "ACTION_REQUEST")).toHaveLength(28);
    expect(agUiMappings.every((mapping) => mapping.mappingStatus === "implemented")).toBe(true);
    expect(agUiMappings.filter((mapping) => mapping.sourceKind === "function")).toHaveLength(9);
  });

  it("implements A2UI List, Button, and Text mappings", () => {
    expect(a2UiMappings.filter((mapping) => mapping.componentType === "List")).toHaveLength(9);
    expect(a2UiMappings.filter((mapping) => mapping.componentType === "Button")).toHaveLength(28);
    expect(a2UiMappings.filter((mapping) => mapping.componentType === "Text")).toHaveLength(9);
    expect(a2UiMappings.every((mapping) => mapping.mappingStatus === "implemented")).toBe(true);
  });

  it("serves object and Function reads through the shared on-device OSDK runtime", () => {
    const runtime = createLocalRuntime();
    expect(applyOperation(runtime, "file_read", {})).toEqual({ ok: true, records: [] });
    expect(applyOperation(runtime, "recent_files", {})).toEqual({ ok: true, records: [] });
    expect(applyOperation(runtime, "files_in_folder", { folderId: "fld-missing" })).toEqual({ ok: true, records: [] });
    expect(applyOperation(runtime, "file_read", { id: "missing" })).toEqual({ ok: true, records: [] });
  });

  it("refuses writes without operation-specific consent and executes with consent", () => {
    const runtime = createLocalRuntime();
    const denied = applyOperation(runtime, "create_folder", { folderId: "fld-denied", folderName: "Denied", ownerPersonId: "person-1" }, {});
    expect(denied).toEqual({ ok: false, code: "consent-required" });
    expect(runtime.view.list("Folder")).toEqual([]);

    const created = applyOperation(runtime, "create_folder", { folderId: "fld-1", folderName: "Documents", ownerPersonId: "person-1" }, { consent: true });
    expect(created.ok).toBe(true);
    expect(runtime.view.get("Folder", "fld-1")).toMatchObject({ folderName: "Documents", lifecycleState: "active" });

    const renamed = applyOperation(runtime, "rename_folder", { objectToModifyParameter: "fld-1", folderName: "Archive" }, { consent: true });
    expect(renamed.ok).toBe(true);
    expect(runtime.view.get("Folder", "fld-1")).toMatchObject({ folderName: "Archive" });
  });

  it("rejects malformed or unknown operations and preserves ontology validation", () => {
    const runtime = createLocalRuntime();
    expect(applyOperation(runtime, "does_not_exist", {})).toEqual({ ok: false, code: "unknown-operation" });
    const invalid = applyOperation(runtime, "create_folder", { folderId: "fld-1", folderName: "", ownerPersonId: "person-1" }, { consent: true });
    expect(invalid.ok).toBe(false);
  });

  it("emits complete bridge evidence without secrets", () => {
    const evidence = protocolEvidence();
    expect(evidence.packageId).toBe("network.awai.drive");
    expect(evidence.operationsModule).toBe("operations/hozon.mts");
    expect(evidence.descriptorPath).toBe("operations/descriptor.json");
    expect(evidence.mcpTools).toHaveLength(46);
    expect(evidence.mcpTools.filter((tool) => tool.readOnly)).toHaveLength(18);
    expect(evidence.mcpTools.filter((tool) => tool.consentRequired)).toHaveLength(28);
    expect(evidence.mcpTools.every((tool) => tool.resourceUri === "ui://network.awai.drive/app")).toBe(true);
    expect(evidence.mcpTools.some((tool) => tool.toolName === "hozon_share_file" && tool.openWorld)).toBe(true);
    expect(evidence.mcpTools.some((tool) => tool.toolName === "hozon_delete_file" && tool.destructive)).toBe(true);
    expect(JSON.stringify(evidence)).not.toMatch(/password|token|secret/i);
  });
});
