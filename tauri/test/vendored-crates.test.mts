// The storage host and its sync are developed and tested in network-awai/awai-fs. The copy here must stay the
// recorded revision, so that a change goes through those tests first.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

test("the storage host and the sync are the recorded copy", () => {
  const dir = join(import.meta.dirname, "../vendor/awai-fs");
  const { files, revision } = JSON.parse(readFileSync(join(dir, "provenance.json"), "utf8")) as { files: Record<string, string>; revision: string };
  assert.match(revision, /^[0-9a-f]{40}$/);
  const here = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f !== "provenance.json" && statSync(join(dir, f)).isFile()).sort();
  assert.deepEqual(here, Object.keys(files).sort());
  for (const [file, digest] of Object.entries(files)) assert.equal(createHash("sha256").update(readFileSync(join(dir, file))).digest("hex"), digest, file);
});
