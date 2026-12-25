// The Hokan rules (cloud-itonami/itonami `ontology/applications/rules/apps/hokan.mts`, #513) against the
// file actions of this app, on synthetic fixtures (AWAI-3992). Every example the rules give is run here.
// `seen` is what the app does today. A row whose `seen` differs from `rule` is a known gap: the test
// fails when a gap opens AND when one closes, so the table in docs/hokan-rules.md cannot go stale.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { ACTION_BINDINGS, type ActionApiName } from "./constants.mts";
import { checkOf, exportProblem } from "./export-check.mts";
import { ALICE, BOB, FIXED_NOW, ME, seedFixture } from "./fixtures.mts";
import { createDomainOsdkRuntime, type DomainOsdkRuntime } from "./runtime.mts";

type Seen = "pass" | "refuse" | "absent";
interface Example { readonly clause: string; readonly example: string; readonly rule: "pass" | "refuse"; readonly seen: Seen; readonly run: (rt: DomainOsdkRuntime) => Seen }

const fresh = () => seedFixture(createDomainOsdkRuntime({ now: () => FIXED_NOW }));
const act = (rt: DomainOsdkRuntime, action: ActionApiName, params: Record<string, unknown>): Seen => (rt.submit(action, params).ok ? "pass" : "refuse");
const share = (more: Record<string, unknown>) => (rt: DomainOsdkRuntime) =>
  act(rt, "share-file", { permissionId: "perm-x", fileId: "fil-notes", granteeKind: "person", granteePersonId: ALICE, role: "reader", grantedAt: FIXED_NOW, expiresAt: "2026-12-31T00:00:00.000Z", containsPersonalData: false, consentReceiptId: "consent-synthetic-1", consentScope: "confirm", ...more });
const trash = (rt: DomainOsdkRuntime) => assert.equal(act(rt, "trash-file", { fileId: "fil-plan", lifecycleState: "trashed" }), "pass");
const remove = (more: Record<string, unknown> = {}) => (rt: DomainOsdkRuntime) => (trash(rt), act(rt, "delete-file", { fileId: "fil-plan", ...more }));
const snapshot = (more: Record<string, unknown>) => (rt: DomainOsdkRuntime) =>
  act(rt, "capture-sync-snapshot", { snapshotId: "snap-x", deviceHostId: "dev-phone", snapshotDigest: "9".repeat(64), capturedAt: FIXED_NOW, fileCount: 5, totalSizeBytes: 5, isComplete: true, ...more });
/** The app has no action of this meaning, so nothing refuses and nothing passes. */
const absent = (...words: string[]) => (): Seen => {
  const near = Object.keys(ACTION_BINDINGS).filter((a) => words.some((w) => a.includes(w)));
  assert.deepEqual(near, [], "an action of this meaning exists now: run the example against it");
  return "absent";
};
/** What still names a deleted file. */
const left = (rt: DomainOsdkRuntime) => ["File", "Permission", "Comment", "Revision"].flatMap((t) => rt.listObjects(t).filter((r) => r.fileId === "fil-plan"));

const EXAMPLES: readonly Example[] = [
  { clause: "HOKAN-1.1", example: "person, scope and until", rule: "pass", seen: "pass", run: share({}) },
  { clause: "HOKAN-1.1", example: "no person", rule: "refuse", seen: "refuse", run: share({ granteePersonId: "" }) },
  { clause: "HOKAN-1.1", example: "no until", rule: "refuse", seen: "refuse", run: share({ expiresAt: undefined }) },
  { clause: "HOKAN-1.2", example: "the person it is shared with", rule: "pass", seen: "refuse", run: (rt) => act(rt, "view-file", { fileId: "fil-plan", lastViewedAt: FIXED_NOW, viewerPersonId: BOB }) },
  { clause: "HOKAN-1.2", example: "somebody else (the action cannot name who opens)", rule: "refuse", seen: "pass", run: (rt) => act(rt, "view-file", { fileId: "fil-draft", lastViewedAt: FIXED_NOW }) },
  { clause: "HOKAN-1.2", example: "after until (the action cannot name who opens)", rule: "refuse", seen: "pass", run: (rt) => act(rt, "view-file", { fileId: "fil-plan", lastViewedAt: FIXED_NOW }) },
  { clause: "HOKAN-1.5", example: "an agent shares, with the person's receipt", rule: "pass", seen: "pass", run: share({ actor: "agent" }) },
  { clause: "HOKAN-1.5", example: "an agent shares, without a receipt", rule: "refuse", seen: "refuse", run: share({ actor: "agent", consentReceiptId: "" }) },
  { clause: "HOKAN-1.5", example: "an agent deletes, without an instruction", rule: "refuse", seen: "pass", run: remove({ actor: "agent" }) },
  { clause: "HOKAN-2.1", example: "asked for, term and warning shown", rule: "pass", seen: "refuse", run: remove({ reason: "person-asked", trashUntilShown: true, finalWarningShown: true }) },
  { clause: "HOKAN-2.1", example: "not in the trash first", rule: "refuse", seen: "refuse", run: (rt) => act(rt, "delete-file", { fileId: "fil-plan" }) },
  { clause: "HOKAN-2.1", example: "no reason, term or warning given", rule: "refuse", seen: "pass", run: remove() },
  { clause: "HOKAN-2.3", example: "nothing left after a delete", rule: "pass", seen: "refuse", run: (rt) => (remove()(rt), left(rt).length === 0 ? "pass" : "refuse") },
  { clause: "HOKAN-2.3", example: "freed bytes not measured", rule: "refuse", seen: "absent", run: absent("confirm", "gone", "freed") },
  { clause: "HOKAN-2.4", example: "all items exported", rule: "pass", seen: "pass", run: (rt) => (Object.values(rt.exportRecords()).flat().length === count(rt) ? "pass" : "refuse") },
  { clause: "HOKAN-2.4", example: "an export with an item missing is taken back in", rule: "refuse", seen: "refuse", run: (rt) => { const e = rt.exportRecords(), check = checkOf(e); e.File!.pop(); return again(e, check) } },
  { clause: "HOKAN-3.1", example: "what, where and hash", rule: "pass", seen: "pass", run: snapshot({}) },
  { clause: "HOKAN-3.1", example: "no hash", rule: "refuse", seen: "refuse", run: snapshot({ snapshotDigest: "" }) },
  { clause: "HOKAN-3.1", example: "no place", rule: "refuse", seen: "refuse", run: snapshot({ deviceHostId: "" }) },
  { clause: "HOKAN-3.1", example: "one generation only (the action has no generations)", rule: "refuse", seen: "pass", run: snapshot({}) },
  { clause: "HOKAN-3.2", example: "another hash", rule: "refuse", seen: "refuse", run: (rt) => { const e = rt.exportRecords(), check = checkOf(e); e.File![0]!.contentSha256 = "0".repeat(64); return again(e, check) } },
  { clause: "HOKAN-3.3", example: "into a new place, nothing missing", rule: "pass", seen: "pass", run: (rt) => again(rt.exportRecords()) },
  { clause: "HOKAN-3.3", example: "over the present place", rule: "refuse", seen: "pass", run: (rt) => act(rt, "restore-revision", { fileId: "fil-plan", currentRevisionId: "rev-plan-1" }) },
  { clause: "HOKAN-4.2", example: "a sign that does not open an incident", rule: "refuse", seen: "absent", run: absent("incident", "detect") },
  { clause: "HOKAN-4.3", example: "not stopped, or told a day late", rule: "refuse", seen: "absent", run: absent("incident", "respond", "report") },
  { clause: "HOKAN-4.4", example: "one part of four", rule: "refuse", seen: "absent", run: absent("tell", "notice") },
  { clause: "HOKAN-4.6", example: "closed without a test", rule: "refuse", seen: "absent", run: absent("incident", "close") },
];

function count(rt: DomainOsdkRuntime): number { return Object.keys(rt.exportRecords()).reduce((n, t) => n + rt.listObjects(t).length, 0); }
function again(e: ReturnType<DomainOsdkRuntime["exportRecords"]>, check = checkOf(e)): Seen {
  const back = JSON.parse(JSON.stringify(e));
  if (exportProblem(back, check)) return "refuse";
  const rt = createDomainOsdkRuntime({ initialRecords: back });
  return count(rt) === Object.values(e).flat().length ? "pass" : "refuse";
}

for (const x of EXAMPLES) it(`${x.clause} ${x.example}: rule ${x.rule}, app ${x.seen}`, () => assert.equal(x.run(fresh()), x.seen));

it("a share ends: at its date it leaves the list of the person, and it can be given again", () => {
  let now = FIXED_NOW;
  const rt = seedFixture(createDomainOsdkRuntime({ now: () => now }));
  const listed = () => rt.query("sharedWithMe", { personId: ALICE }).value!.some((f) => f.fileId === "fil-notes");
  assert.equal(share({})(rt), "pass");
  assert.equal(listed(), true);
  assert.equal(share({ permissionId: "perm-y" })(rt), "refuse");
  now = "2026-12-31T00:00:00.000Z";
  assert.equal(listed(), false);
  assert.equal(share({ permissionId: "perm-y", expiresAt: "2027-01-31T00:00:00.000Z" })(rt), "pass");
  assert.equal(share({ fileId: "fil-photo", permissionId: "perm-z", expiresAt: "2028-01-31T00:00:00.000Z" })(rt), "refuse");
  assert.equal(share({ fileId: "fil-photo", permissionId: "perm-z", expiresAt: "2026-12-30T00:00:00.000Z" })(rt), "refuse");
});

it("docs/hokan-rules.md has one row per example, in this order", () => {
  const doc = readFileSync(new URL("../docs/hokan-rules.md", import.meta.url), "utf8");
  const rows = [...doc.matchAll(/^\| (HOKAN-[\d.]+) \| (.+?) \| (pass|refuse) \| (pass|refuse|absent) \|/gm)].map((m) => m.slice(1, 5).join("|"));
  assert.deepEqual(rows, EXAMPLES.map((x) => [x.clause, x.example, x.rule, x.seen].join("|")));
});

it("restore drill: 10,000 files come back with the same digest into a new place", (t) => {
  const rt = fresh();
  const base = rt.exportRecords();
  const file = base.File![0]!;
  base.File = Array.from({ length: 10_000 }, (_, i) => ({ ...file, fileId: `fil-${i}`, fileName: `File ${i}.txt` }));
  const from = createDomainOsdkRuntime({ initialRecords: base });
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  const t0 = performance.now();
  const text = JSON.stringify(from.exportRecords()), check = checkOf(from.exportRecords());
  const t1 = performance.now();
  assert.equal(exportProblem(JSON.parse(text), check), undefined);
  const to = createDomainOsdkRuntime({ initialRecords: JSON.parse(text) });
  const back = JSON.stringify(to.exportRecords());
  const t2 = performance.now();
  assert.equal(count(to), count(from));
  assert.equal(sha(back), sha(text));
  t.diagnostic(`records ${count(to)}, bytes ${text.length}, export ${(t1 - t0).toFixed(1)} ms, restore ${(t2 - t1).toFixed(1)} ms`);
});
