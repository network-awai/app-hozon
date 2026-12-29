import { describe, expect, it } from "vitest";
import metadata from "../../osdk/ontology-metadata.json";
import { LocalOntologyEngine, type OntologyMetadataJson } from "../../src/osdk/localOntologyEngine";
import { createVerifiedExport, restoreIntoFreshRuntime, verifyAgainstEngine, verifyRestorePayload } from "../../src/osdk/restoreBackup";
import { loadSample } from "../../src/osdk/sample";

async function seededEngine() {
  const engine = new LocalOntologyEngine({ metadata: metadata as unknown as OntologyMetadataJson });
  await engine.load();
  await loadSample(engine.createClient());
  return engine;
}

describe("restore backup count + SHA-256 verification", () => {
  it("exports records with count and SHA-256 and restores cleanly into a fresh runtime", async () => {
    const engine = await seededEngine();
    const exported = createVerifiedExport(engine, "2026-12-29T07:00:00.000Z");

    const verified = verifyRestorePayload(exported.json);
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.count).toBe(exported.payload.check.count);
      expect(verified.sha256).toBe(exported.payload.check.sha256);
    }

    const against = verifyAgainstEngine(exported.json, engine);
    expect(against.ok).toBe(true);
    expect(against.matchesLive).toBe(true);

    const restored = restoreIntoFreshRuntime(exported.json);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.count).toBe(exported.payload.check.count);
      expect(restored.runtime.listObjects("File")).toHaveLength(engine.list("File").length);
    }
  });

  it("rejects count mismatch, SHA-256 mismatch, missing check, invalid JSON, and leaves live engine untouched", async () => {
    const engine = await seededEngine();
    const beforeCount = engine.list("File").length;
    const exported = createVerifiedExport(engine, "2026-12-29T07:00:00.000Z");

    // Count mismatch.
    const dropped = JSON.parse(exported.json);
    dropped.records.File.pop();
    const rCount = verifyRestorePayload(JSON.stringify(dropped));
    expect(rCount.ok).toBe(false);
    if (!rCount.ok) expect(rCount.code).toBe("count-differs");
    expect(restoreIntoFreshRuntime(JSON.stringify(dropped))).toEqual({ ok: false, code: "count-differs" });

    // Hash mismatch.
    const altered = JSON.parse(exported.json);
    altered.records.File[0].fileName = "tampered.pdf";
    const rHash = verifyRestorePayload(JSON.stringify(altered));
    expect(rHash.ok).toBe(false);
    if (!rHash.ok) expect(rHash.code).toBe("hash-differs");

    // Missing check metadata.
    const noCheck = JSON.parse(exported.json);
    delete noCheck.check;
    expect(verifyRestorePayload(JSON.stringify(noCheck)).ok).toBe(false);
    const rNoCheck = verifyRestorePayload(JSON.stringify(noCheck));
    if (!rNoCheck.ok) expect(rNoCheck.code).toBe("no-check");

    // Invalid JSON and invalid schema.
    expect(verifyRestorePayload("{not-json")).toEqual({ ok: false, code: "invalid-json" });
    expect(verifyRestorePayload(JSON.stringify({ schema: "other", records: {} }))).toEqual({
      ok: false,
      code: "invalid-schema",
    });

    // Live engine was never mutated.
    expect(engine.list("File")).toHaveLength(beforeCount);
  });
});
