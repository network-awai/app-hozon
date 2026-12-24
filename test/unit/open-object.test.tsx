import { trashFile, trashFolder } from "@app/osdk";
import { OsdkProvider } from "@osdk/react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import metadata from "../../osdk/ontology-metadata.json";
import { App, HOZON_REASONS } from "../../src/App";
import { DriveScreen } from "../../src/DriveScreen";
import { createAwaiHost, type ObjectRef } from "../../src/osdk/awaiHost";
import { LocalOntologyEngine, type OntologyMetadataJson } from "../../src/osdk/localOntologyEngine";
import { parsePendingOpenPayload, resolveOpenObject } from "../../src/osdk/openObject";
import { loadSample } from "../../src/osdk/sample";
import { startApp } from "../../src/osdk/startApp";
import { FolderScreen } from "../../src/screens/drive";
import { FileScreen } from "../../src/screens/file";
import { AppProvider } from "../../src/ui/kit";
import { memoryStore, renderApp } from "./harness";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  document.documentElement.className = "";
  window.history.replaceState(null, "", "/");
});

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, String(value));
    },
  };
}

async function seededEngine() {
  const store = memoryStore();
  const engine = new LocalOntologyEngine({ metadata: metadata as unknown as OntologyMetadataJson, store });
  await engine.load();
  const client = engine.createClient();
  await loadSample(client);
  return { engine, client, store };
}

describe("OPEN_OBJECT validation and resolution", () => {
  it("parses empty, valid, native-error, and malformed payloads fail-closed", () => {
    expect(parsePendingOpenPayload(null)).toEqual({ status: "none" });
    expect(parsePendingOpenPayload(undefined)).toEqual({ status: "none" });
    expect(parsePendingOpenPayload({})).toEqual({ status: "none" });

    expect(parsePendingOpenPayload({ objectType: "File", primaryKey: "fil-plan" })).toEqual({
      status: "ref",
      ref: { objectType: "File", primaryKey: "fil-plan" },
    });
    expect(parsePendingOpenPayload({ objectType: "Folder", primaryKey: "fld-docs" })).toEqual({
      status: "ref",
      ref: { objectType: "Folder", primaryKey: "fld-docs" },
    });

    expect(parsePendingOpenPayload({ error: "malformed-file-id", objectType: "File" })).toMatchObject({
      status: "error",
      error: { code: "malformed-file-id", objectType: "File" },
    });
    expect(parsePendingOpenPayload({ error: "unexpected-native-code", objectType: "../bad" })).toMatchObject({
      status: "error",
      error: { code: "malformed-object-ref" },
    });
    expect(parsePendingOpenPayload({ error: "unexpected-native-code", objectType: "../bad" })).not.toHaveProperty(
      "error.objectType",
    );

    for (const bad of ["", "   ", "../etc/passwd", "a/b", "fil\n1", "-bad", "a".repeat(121)]) {
      const parsedFile = parsePendingOpenPayload({ objectType: "File", primaryKey: bad });
      expect(parsedFile).toMatchObject({ status: "error", error: { code: "malformed-file-id", objectType: "File" } });
      if (parsedFile.status === "error" && bad.trim()) {
        expect(parsedFile.error.message).not.toContain(bad);
      }
      expect(parsePendingOpenPayload({ objectType: "Folder", primaryKey: bad })).toMatchObject({
        status: "error",
        error: { code: "malformed-folder-id", objectType: "Folder" },
      });
    }

    for (const badType of ["", "123", "../File", "File/1", "a".repeat(65)]) {
      expect(parsePendingOpenPayload({ objectType: badType, primaryKey: "fil-plan" })).toMatchObject({
        status: "error",
        error: { code: "malformed-object-ref" },
      });
    }

    expect(parsePendingOpenPayload(["File", "fil-plan"])).toMatchObject({
      status: "error",
      error: { code: "malformed-object-ref" },
    });
    expect(parsePendingOpenPayload("fil-plan")).toMatchObject({
      status: "error",
      error: { code: "malformed-object-ref" },
    });
    expect(parsePendingOpenPayload({ extra: "unexpected" })).toMatchObject({
      status: "error",
      error: { code: "malformed-object-ref" },
    });
  });

  it("preserves typed errors in createAwaiHost.pendingOpenResult while keeping pendingOpen compatible", async () => {
    const validHost = createAwaiHost("network.awai.hozon", {
      storage: memoryStorage(),
      native: {
        invoke: async (cmd) => (cmd === "awai_pending_open" ? { objectType: "File", primaryKey: "fil-plan" } : {}),
      },
    });
    expect(await validHost.pendingOpenResult?.()).toEqual({
      status: "ref",
      ref: { objectType: "File", primaryKey: "fil-plan" },
    });
    expect(await validHost.pendingOpen()).toEqual({ objectType: "File", primaryKey: "fil-plan" });

    const emptyHost = createAwaiHost("network.awai.hozon", {
      storage: memoryStorage(),
      native: { invoke: async () => ({}) },
    });
    expect(await emptyHost.pendingOpenResult?.()).toEqual({ status: "none" });
    expect(await emptyHost.pendingOpen()).toBeNull();

    const nativeErrHost = createAwaiHost("network.awai.hozon", {
      storage: memoryStorage(),
      native: { invoke: async () => ({ error: "malformed-file-id", objectType: "File" }) },
    });
    expect(await nativeErrHost.pendingOpenResult?.()).toMatchObject({
      status: "error",
      error: { code: "malformed-file-id", objectType: "File" },
    });
    expect(await nativeErrHost.pendingOpen()).toBeNull();

    const rawInvalidHost = createAwaiHost("network.awai.hozon", {
      storage: memoryStorage(),
      native: { invoke: async () => ({ objectType: "File", primaryKey: "" }) },
    });
    expect(await rawInvalidHost.pendingOpenResult?.()).toMatchObject({
      status: "error",
      error: { code: "malformed-file-id", objectType: "File" },
    });

    const failingHost = createAwaiHost("network.awai.hozon", {
      storage: memoryStorage(),
      native: {
        invoke: async () => {
          throw new Error("pending-failed");
        },
      },
    });
    expect(await failingHost.pendingOpenResult?.()).toMatchObject({
      status: "error",
      error: { code: "pending-open-failed" },
    });
    expect(await failingHost.pendingOpen()).toBeNull();
  });

  it("resolves active, unknown, trashed, malformed, and unsupported object references", async () => {
    const { engine, client } = await seededEngine();
    await client(trashFile).applyAction({
      objectToModifyParameter: "fil-photo",
      lifecycleState: "trashed",
      trashedAt: "2026-12-20T00:00:00.000Z",
    });
    await client(trashFolder).applyAction({
      objectToModifyParameter: "fld-docs",
      lifecycleState: "trashed",
      trashedAt: "2026-12-20T00:00:00.000Z",
    });

    expect(resolveOpenObject(engine, null)).toEqual({ status: "none" });
    expect(resolveOpenObject(engine, { objectType: "File", primaryKey: "fil-plan" })).toEqual({
      status: "ok",
      target: { kind: "file", fileId: "fil-plan" },
    });
    expect(resolveOpenObject(engine, { objectType: "Folder", primaryKey: "fld-root" })).toEqual({
      status: "ok",
      target: { kind: "folder", folderId: "fld-root" },
    });
    expect(resolveOpenObject(engine, { objectType: "File", primaryKey: "fil-missing" })).toMatchObject({
      status: "error",
      error: { code: "file-not-found" },
    });
    expect(resolveOpenObject(engine, { objectType: "Folder", primaryKey: "fld-missing" })).toMatchObject({
      status: "error",
      error: { code: "folder-not-found" },
    });
    expect(resolveOpenObject(engine, { objectType: "File", primaryKey: "fil-photo" })).toMatchObject({
      status: "error",
      error: { code: "file-trashed" },
    });
    expect(resolveOpenObject(engine, { objectType: "Folder", primaryKey: "fld-docs" })).toMatchObject({
      status: "error",
      error: { code: "folder-trashed" },
    });
    expect(resolveOpenObject(engine, { objectType: "Person", primaryKey: "person-synthetic-a" })).toMatchObject({
      status: "error",
      error: { code: "unsupported-object-type", objectType: "Person" },
    });
    expect(resolveOpenObject(engine, { objectType: "SharedSpace", primaryKey: "space-team" })).toMatchObject({
      status: "error",
      error: { code: "unsupported-object-type", objectType: "SharedSpace" },
    });
    expect(resolveOpenObject(engine, {} as ObjectRef)).toMatchObject({
      status: "error",
      error: { code: "malformed-object-ref" },
    });
  });
});

describe("OPEN_OBJECT App and Screen routing", () => {
  it("routes a valid fileId and supports Back to Home", async () => {
    const user = userEvent.setup();
    const { engine } = await renderApp(App, {
      reasons: HOZON_REASONS,
      initialOpen: { objectType: "File", primaryKey: "fil-plan" },
    });

    expect(await screen.findByRole("heading", { name: "Project plan.pdf" })).toBeInTheDocument();
    await waitFor(() => expect(engine.receipts().some((r) => r.actionApiName === "view-file")).toBe(true));

    await user.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByRole("heading", { name: "最近使ったファイル" })).toBeInTheDocument();
  });

  it("routes a valid folderId, allows nested navigation, and pops Back to Home", async () => {
    const user = userEvent.setup();
    await renderApp(App, {
      reasons: HOZON_REASONS,
      initialOpen: { objectType: "Folder", primaryKey: "fld-root" },
    });

    expect(await screen.findByRole("heading", { name: "My Drive" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /Documents/ }));
    expect(await screen.findByRole("heading", { name: "Documents" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /Project plan\.pdf/ }));
    expect(await screen.findByRole("heading", { name: "Project plan.pdf" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByRole("heading", { name: "Documents" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByRole("heading", { name: "My Drive" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "戻る" }));
    expect(await screen.findByRole("heading", { name: "最近使ったファイル" })).toBeInTheDocument();
  });

  it("fails closed with typed alert on unknown fileId and folderId and allows dismissing", async () => {
    const user = userEvent.setup();
    const { engine } = await renderApp(App, {
      reasons: HOZON_REASONS,
      initialOpen: { objectType: "File", primaryKey: "fil-does-not-exist" },
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-open-object-error", "file-not-found");
    expect(screen.getByRole("heading", { name: "最近使ったファイル" })).toBeInTheDocument();
    expect(engine.events.some((e) => e.actionApiName === "view-file")).toBe(false);

    await user.click(screen.getByRole("button", { name: "閉じる" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    cleanup();

    await renderApp(App, {
      reasons: HOZON_REASONS,
      initialOpen: { objectType: "Folder", primaryKey: "fld-does-not-exist" },
    });
    const folderAlert = await screen.findByRole("alert");
    expect(folderAlert).toHaveAttribute("data-open-object-error", "folder-not-found");
    expect(screen.getByRole("heading", { name: "最近使ったファイル" })).toBeInTheDocument();
  });

  it("rejects trashed fileId and trashed folderId without exposing details or recording view-file", async () => {
    const { engine } = await renderApp(App, {
      reasons: HOZON_REASONS,
      initialOpen: { objectType: "File", primaryKey: "fil-photo" },
      setup: async (client) => {
        await client(trashFile).applyAction({
          objectToModifyParameter: "fil-photo",
          lifecycleState: "trashed",
          trashedAt: "2026-12-20T00:00:00.000Z",
        });
      },
    });

    const fileAlert = await screen.findByRole("alert");
    expect(fileAlert).toHaveAttribute("data-open-object-error", "file-trashed");
    expect(screen.queryByRole("heading", { name: "Holiday.jpg" })).not.toBeInTheDocument();
    expect(screen.queryByText("版の履歴")).not.toBeInTheDocument();
    expect(engine.events.some((e) => e.actionApiName === "view-file")).toBe(false);
    expect(screen.getByRole("heading", { name: "最近使ったファイル" })).toBeInTheDocument();

    cleanup();

    await renderApp(App, {
      reasons: HOZON_REASONS,
      initialOpen: { objectType: "Folder", primaryKey: "fld-docs" },
      setup: async (client) => {
        await client(trashFolder).applyAction({
          objectToModifyParameter: "fld-docs",
          lifecycleState: "trashed",
          trashedAt: "2026-12-20T00:00:00.000Z",
        });
      },
    });

    const folderAlert = await screen.findByRole("alert");
    expect(folderAlert).toHaveAttribute("data-open-object-error", "folder-trashed");
    expect(screen.queryByRole("heading", { name: "Documents" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "アップロード" })).not.toBeInTheDocument();
  });

  it("rejects malformed/empty fileId and does not echo untrusted payload", async () => {
    await renderApp(App, {
      reasons: HOZON_REASONS,
      initialOpen: { objectType: "File", primaryKey: "../secret/path" },
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-open-object-error", "malformed-file-id");
    expect(alert.textContent).not.toContain("../secret/path");
    expect(screen.getByRole("heading", { name: "最近使ったファイル" })).toBeInTheDocument();

    cleanup();

    await renderApp(App, {
      reasons: HOZON_REASONS,
      initialOpen: { objectType: "File", primaryKey: "" },
    });
    expect(await screen.findByRole("alert")).toHaveAttribute("data-open-object-error", "malformed-file-id");
  });

  it("fails closed inside FileScreen and FolderScreen directly", async () => {
    const { engine, client } = await seededEngine();
    await client(trashFile).applyAction({
      objectToModifyParameter: "fil-photo",
      lifecycleState: "trashed",
      trashedAt: "2026-12-20T00:00:00.000Z",
    });
    await client(trashFolder).applyAction({
      objectToModifyParameter: "fld-docs",
      lifecycleState: "trashed",
      trashedAt: "2026-12-20T00:00:00.000Z",
    });

    const wrap = (node: React.ReactNode) => (
      <OsdkProvider client={client}>
        <AppProvider host={null} reasons={HOZON_REASONS}>
          {node}
        </AppProvider>
      </OsdkProvider>
    );

    render(wrap(<FileScreen fileId="fil-photo" onBack={() => {}} />));
    expect(await screen.findByRole("alert")).toHaveAttribute("data-open-object-error", "file-trashed");
    expect(screen.queryByRole("heading", { name: "Holiday.jpg" })).not.toBeInTheDocument();
    cleanup();

    render(wrap(<FileScreen fileId="../evil" onBack={() => {}} />));
    expect(await screen.findByRole("alert")).toHaveAttribute("data-open-object-error", "malformed-file-id");
    cleanup();

    render(wrap(<FolderScreen folderId="fld-missing" go={() => {}} onBack={() => {}} />));
    expect(await screen.findByRole("alert")).toHaveAttribute("data-open-object-error", "folder-not-found");
    cleanup();

    render(wrap(<FolderScreen folderId="fld-docs" go={() => {}} onBack={() => {}} />));
    expect(await screen.findByRole("alert")).toHaveAttribute("data-open-object-error", "folder-trashed");
    expect(screen.queryByRole("button", { name: "アップロード" })).not.toBeInTheDocument();
    cleanup();

    render(wrap(<FolderScreen folderId="" go={() => {}} onBack={() => {}} />));
    expect(await screen.findByRole("alert")).toHaveAttribute("data-open-object-error", "malformed-folder-id");
    cleanup();

    expect(engine.getObject("File", "fil-photo")?.lifecycleState).toBe("trashed");
  });

  it("wires startApp through createAwaiHost.pendingOpenResult end-to-end", async () => {
    const seed = await seededEngine();
    await seed.client(trashFile).applyAction({
      objectToModifyParameter: "fil-photo",
      lifecycleState: "trashed",
      trashedAt: "2026-12-20T00:00:00.000Z",
    });
    const persisted = await seed.store.read();

    const runCase = async (pendingResponse: unknown) => {
      document.body.innerHTML = '<div id="root"></div>';
      const storage = memoryStorage({
        "awai.shell.host.v1:network.awai.hozon": JSON.stringify({
          schema: "awai.shell.host.v1",
          revision: persisted.revision,
          data: persisted.data,
        }),
      });
      const host = createAwaiHost("network.awai.hozon", {
        storage,
        native: {
          invoke: async (cmd) => {
            if (cmd === "awai_host_info") return { schema: "awai.shell.host.v1", agendaProjection: false };
            if (cmd === "awai_pending_open") return pendingResponse;
            return {};
          },
        },
      });
      await startApp("network.awai.hozon", DriveScreen, HOZON_REASONS, { host });
    };

    await runCase({ objectType: "File", primaryKey: "fil-plan" });
    expect(await screen.findByRole("heading", { name: "Project plan.pdf" })).toBeInTheDocument();

    await runCase({ error: "malformed-file-id", objectType: "File" });
    expect(await screen.findByRole("alert")).toHaveAttribute("data-open-object-error", "malformed-file-id");

    await runCase({ objectType: "File", primaryKey: "fil-missing" });
    expect(await screen.findByRole("alert")).toHaveAttribute("data-open-object-error", "file-not-found");

    await runCase({ objectType: "File", primaryKey: "fil-photo" });
    expect(await screen.findByRole("alert")).toHaveAttribute("data-open-object-error", "file-trashed");
  });
});
