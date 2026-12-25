// AWAI-4697: folders and files that an earlier version saved are shown and can be opened after an update.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OsdkProvider } from "@osdk/react";
import { afterEach, describe, expect, it } from "vitest";
import metadata from "../../osdk/ontology-metadata.json";
import { sha256Bytes, sha256Hex } from "../../osdk/sha256.mts";
import { App } from "../../src/App";
import { carryOver, DriveKeepProvider, openDriveKeep, type DriveKeep } from "../../src/osdk/driveKeep";
import { LocalOntologyEngine, type OntologyMetadataJson } from "../../src/osdk/localOntologyEngine";
import { OWNER } from "../../src/screens/common";
import { AppProvider } from "../../src/ui/kit";

afterEach(cleanup);
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** The Android side (DriveStore.java), with the disk as plain maps that outlive the app. */
class Device {
  state = "";
  revision = 0;
  readonly content = new Map<string, Uint8Array>();
  readonly refs = new Map<string, string>();
  readonly opened: unknown[] = [];
  failWrites = 0;
  constructor(readonly old: Record<string, string | null>) {}
  invoke = async (_command: string, { request: q }: Record<string, unknown>): Promise<unknown> => {
    const r = q as Record<string, string> & { expectedRevision: number; first: boolean; last: boolean };
    const held = (sha: string) => this.content.get(sha) ?? (this.refs.has(sha) ? new TextEncoder().encode(this.old[this.refs.get(sha)!]!) : undefined);
    switch (r.op) {
      case "storeRead":
        return { revision: this.revision, state: this.state };
      case "storeWrite":
        if (this.failWrites-- > 0) throw "storage-full";
        if (r.expectedRevision !== this.revision) throw "state-conflict";
        this.state = r.state!;
        return { revision: ++this.revision };
      case "earlierFiles":
        return { entries: Object.entries(this.old).map(([path, text]) => ({ path, directory: text === null, bytes: text === null ? 0 : new TextEncoder().encode(text).length, modifiedAt: 1_766_000_000_000, mime: "text/plain" })) };
      case "contentRefer": {
        const text = this.old[r.path!];
        if (text === undefined || text === null || text === "unreadable") throw "content-missing";
        this.refs.set(sha256Hex(text), r.path!);
        return { sha256: sha256Hex(text), bytes: new TextEncoder().encode(text).length };
      }
      case "contentPut": {
        const part = Uint8Array.from(atob(r.part!), (c) => c.charCodeAt(0));
        this.content.set(r.sha256!, r.first ? part : new Uint8Array([...this.content.get(r.sha256!)!, ...part]));
        if (r.last && hex(sha256Bytes(this.content.get(r.sha256!)!)) !== r.sha256) throw "sha-mismatch";
        return {};
      }
      case "contentText": {
        const bytes = held(r.sha256!);
        if (!bytes) throw "content-missing";
        return { text: new TextDecoder().decode(bytes) };
      }
      case "contentOpen":
        this.opened.push(r.name);
        return {};
      default:
        throw "unsupported-operation";
    }
  };
}
const nothing = { read: async () => ({ revision: 0, data: null }) };
async function start(device: Device, before = nothing as Parameters<typeof openDriveKeep>[1]) {
  const keep = (await openDriveKeep(device.invoke, before))!;
  const engine = new LocalOntologyEngine({ metadata: metadata as unknown as OntologyMetadataJson, store: keep.store });
  await engine.load();
  return { keep, engine };
}
const names = (engine: LocalOntologyEngine) => [...engine.list("Folder").map((f) => f.folderName), ...engine.list("File").map((f) => f.fileName)].sort();
const carry = (x: { keep: DriveKeep; engine: LocalOntologyEngine }) => carryOver(x.keep, x.engine, OWNER, () => {});
function show({ keep, engine }: { keep: DriveKeep; engine: LocalOntologyEngine }) {
  render(
    <OsdkProvider client={engine.createClient()}>
      <AppProvider host={null}>
        <DriveKeepProvider value={keep}>
          <App engine={engine} initialOpen={null} />
        </DriveKeepProvider>
      </AppProvider>
    </OsdkProvider>,
  );
}
const OLD = { "Before update": null, "Before update/深い": null, "Before update/深い/note.txt": "前の版で書いた文", "loose.txt": "外側" };

describe("after an update from the version with the earlier screens", () => {
  it("shows the folder in マイドライブ, and the text file opens", async () => {
    const device = new Device(OLD);
    show(await start(device));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: /マイドライブ$/ }));
    await user.click(await screen.findByRole("button", { name: /Before update/ }));
    await user.click(await screen.findByRole("button", { name: /深い/ }));
    await user.click(await screen.findByRole("button", { name: /note\.txt/ }));
    expect(await screen.findByText("前の版で書いた文")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "ほかのアプリで開く" }));
    expect(device.opened).toEqual(["note.txt"]);
  });

  it("does it once: nothing twice, and what the person deleted stays deleted", async () => {
    const device = new Device(OLD);
    const first = await start(device);
    expect(await carry(first)).toEqual({ added: 4, left: 0 });
    expect(names(first.engine)).toEqual(["Before update", "loose.txt", "note.txt", "この端末のファイル", "深い"]);
    const file = first.engine.list("File").find((f) => f.fileName === "loose.txt")!;
    expect(await first.engine.submitAll((submit) => (submit("trash-file", { fileId: file.fileId, lifecycleState: "trashed", trashedAt: "2026-12-25T00:00:00Z" }), submit("delete-file", { fileId: file.fileId }), []))).toBe(true);
    const second = await start(device);
    expect(await carry(second)).toEqual({ added: 0, left: 0 });
    expect(names(second.engine)).toEqual(["Before update", "note.txt", "この端末のファイル", "深い"]);
  });

  it("goes on after an interruption, and tells what it could not show yet", async () => {
    const device = new Device({ ...OLD, "bad.txt": "unreadable" });
    device.failWrites = 1; // the folders are not saved
    const first = await start(device);
    expect((await carry(first)).left).toBeGreaterThan(0);
    const second = await start(device);
    expect((await carry(second)).left).toBe(1);
    expect(names(second.engine)).toContain("Before update");
    device.old["bad.txt"] = "readable again";
    const third = await start(device);
    expect(await carry(third)).toEqual({ added: 1, left: 0 });
  });

  it("keeps an earlier entry whose name is taken or not allowed", async () => {
    const device = new Device({ 旅行: null, "旅行/AKIAIOSFODNN7EXAMPLE.txt": "x" });
    const x = await start(device);
    await x.engine.submitAll((submit) => (submit("create-folder", { folderId: "fld-1", folderName: "旅行", ownerPersonId: OWNER }), []));
    expect(await carry(x)).toEqual({ added: 2, left: 0 });
    expect(names(x.engine)).toContain("旅行（以前のもの）");
  });
});

describe("what the new screens save", () => {
  it("keeps the content, and finds it with the next start", async () => {
    const device = new Device({ 旅行: null });
    show(await start(device));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: /マイドライブ$/ }));
    await user.click(await screen.findByRole("button", { name: /旅行/ }));
    await user.click(screen.getByRole("button", { name: "アップロード" }));
    await user.type(screen.getByLabelText("ファイル名"), "しおり");
    await user.type(screen.getByLabelText("内容"), "9時に集合");
    await user.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("しおり.txt")).toBeInTheDocument();
    cleanup();
    const again = await start(device);
    const file = again.engine.list("File").find((f) => f.fileName === "しおり.txt")!;
    expect(await again.keep.text(String(file.contentSha256))).toBe("9時に集合");
  });

  it("takes over the records of a build that kept them in the WebView", async () => {
    const x = await start(new Device({}));
    await x.engine.submitAll((submit) => (submit("create-folder", { folderId: "fld-1", folderName: "WebView", ownerPersonId: OWNER }), []));
    const data = (await x.keep.store.read()).data;
    const device = new Device({});
    const y = await start(device, { read: async () => ({ revision: 7, data }) });
    expect(names(y.engine)).toEqual(["WebView"]);
    expect(device.revision).toBe(1);
  });

  it("carries a content in parts below the limit of one call", async () => {
    const device = new Device({});
    const { keep } = await start(device);
    for (const size of [0, 60_000, 150_001]) {
      const bytes = new Uint8Array(size).map((_, i) => i * 7);
      await keep.put(hex(sha256Bytes(bytes)), bytes);
      expect(device.content.get(hex(sha256Bytes(bytes)))).toEqual(bytes);
    }
  });

  it("two saves at once do not refuse each other", async () => {
    const { engine } = await start(new Device({}));
    const add = (n: number) => engine.submitAll((submit) => (submit("create-folder", { folderId: `fld-${n}`, folderName: `F${n}`, ownerPersonId: OWNER }), []));
    expect(await Promise.all([add(1), add(2), add(3)])).toEqual([true, true, true]);
    await waitFor(() => expect(engine.status.revision).toBe(3));
  });
});
