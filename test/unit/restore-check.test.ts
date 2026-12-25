// AWAI-3992: saved data comes back only when its count and hash are those that were saved.
import { expect, it } from "vitest";
import metadata from "../../osdk/ontology-metadata.json";
import { LocalOntologyEngine, type OntologyMetadataJson } from "../../src/osdk/localOntologyEngine";
import { loadSample } from "../../src/osdk/sample";

type Data = { records: Record<string, Record<string, unknown>[]>; check?: unknown };
async function saved(): Promise<Data> {
  let data: unknown = null, revision = 0;
  const engine = new LocalOntologyEngine({ metadata: metadata as unknown as OntologyMetadataJson, store: { read: async () => ({ revision, data }), write: async (w: { data: unknown }) => ((data = JSON.parse(JSON.stringify(w.data))), { revision: ++revision }) } as never });
  await loadSample(engine.createClient());
  return data as Data;
}
async function load(data: unknown) {
  const writes: unknown[] = [];
  const engine = new LocalOntologyEngine({ metadata: metadata as unknown as OntologyMetadataJson, store: { read: async () => ({ revision: 3, data }), write: async (w: unknown) => (writes.push(w), { revision: 4 }) } as never });
  await engine.load();
  return { engine, writes };
}
it("takes back what was saved, in any order of the fields", async () => {
  const data = await saved();
  const turned = { ...data, records: Object.fromEntries(Object.entries(data.records).reverse()) };
  const { engine } = await load(turned);
  expect(engine.status.loadError).toBeUndefined();
  expect(engine.list("File")).toHaveLength(data.records.File!.length);
});
it("refuses a missing and a changed record, shows nothing of it and does not write over it", async () => {
  for (const [harm, reason] of [
    [(d: Data) => d.records.File!.pop(), "count-differs"],
    [(d: Data) => { d.records.File![0]!.fileName = "x"; }, "hash-differs"],
    [(d: Data) => { d.check = {}; }, "no-check"],
  ] as const) {
    const data = await saved();
    harm(data);
    const { engine, writes } = await load(data);
    expect(engine.status.loadError).toBe(reason);
    expect(engine.isEmpty()).toBe(true);
    expect(await engine.submitAll(() => [])).toBe(false);
    expect(writes).toHaveLength(0);
  }
});
it("still opens data from before the check", async () => {
  const { check: _, ...old } = await saved();
  expect((await load(old)).engine.status.loadError).toBeUndefined();
});
