import { describe, expect, it } from "vitest";
import metadata from "../../osdk/ontology-metadata.json";
import { sha256Bytes, sha256Hex } from "../../osdk/sha256.mts";
import { LocalOntologyEngine, type OntologyMetadataJson } from "../../src/osdk/localOntologyEngine";
import {
  importOtegamiAttachment,
  isAllowedOtegamiOrigin,
  MAX_HANDOFF_BYTES,
  OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA,
  OTEGAMI_DEFAULT_FOLDER_ID,
  parseOtegamiAttachmentHandoff,
  redactHandoffAuditRecord,
} from "../../src/osdk/otegamiHandoff";
import { openWebVault } from "../../src/osdk/webVault";
import { OWNER } from "../../src/screens/common";

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const MSG_DIGEST = sha256Hex("synthetic-message-id-001");

async function newEngine() {
  const engine = new LocalOntologyEngine({ metadata: metadata as unknown as OntologyMetadataJson });
  await engine.load();
  return engine;
}

describe("Otegami -> Hozon encrypted attachment handoff", () => {
  it("imports plaintext-bytes into WebVault + OSDK, deduplicates names, and redacts audit records", async () => {
    const engine = await newEngine();
    const keep = await openWebVault({ forceMemory: true });
    const bytes = new TextEncoder().encode("請求書サンプル本文");
    const sha = hex(sha256Bytes(bytes));

    const first = await importOtegamiAttachment({
      handoff: {
        schema: OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA,
        filename: "invoice-2026-12.txt",
        mimeType: "text/plain",
        byteSize: bytes.byteLength,
        sha256: sha,
        sourceMessageIdDigest: MSG_DIGEST,
        content: { kind: "plaintext-bytes", bytes },
      },
      engine,
      keep,
      ownerPersonId: OWNER,
      now: "2026-12-29T07:00:00.000Z",
    });

    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.folderId).toBe(OTEGAMI_DEFAULT_FOLDER_ID);
    expect(first.fileName).toBe("invoice-2026-12.txt");
    expect(await keep.text(sha)).toBe("請求書サンプル本文");

    // Audit record must omit filename, plaintext, and secrets.
    const auditJson = JSON.stringify(first.audit);
    expect(auditJson).not.toContain("invoice-2026-12.txt");
    expect(auditJson).not.toContain("請求書サンプル本文");
    expect(first.audit.sourceMessageIdDigest).toBe(MSG_DIGEST);

    // Duplicate filename in same folder is deduplicated safely.
    const second = await importOtegamiAttachment({
      handoff: {
        schema: OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA,
        filename: "invoice-2026-12.txt",
        mimeType: "text/plain",
        byteSize: bytes.byteLength,
        sha256: sha,
        sourceMessageIdDigest: sha256Hex("synthetic-message-id-002"),
        content: { kind: "plaintext-bytes", bytes },
      },
      engine,
      keep,
      ownerPersonId: OWNER,
      now: "2026-12-29T07:01:00.000Z",
    });
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.fileName).toBe("invoice-2026-12 (1).txt");
  });

  it("accepts encrypted-blob and SSRF-safe awaifs-ref attachments", async () => {
    const engine = await newEngine();
    const cipherBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const ivBytes = new Uint8Array(12).fill(9);
    const encResult = await importOtegamiAttachment({
      handoff: {
        schema: OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA,
        filename: "contract.pdf",
        mimeType: "application/pdf",
        byteSize: 1200,
        sha256: "a".repeat(64),
        sourceMessageIdDigest: MSG_DIGEST,
        content: {
          kind: "encrypted-blob",
          alg: "AES-256-GCM",
          ivBase64: btoa(String.fromCharCode(...ivBytes)),
          ciphertextBase64: btoa(String.fromCharCode(...cipherBytes)),
          ciphertextSha256: hex(sha256Bytes(cipherBytes)),
          wrappedKeyRef: "kagitaba-key-01",
        },
      },
      engine,
      ownerPersonId: OWNER,
      now: "2026-12-29T07:02:00.000Z",
    });
    expect(encResult.ok).toBe(true);

    const refResult = await importOtegamiAttachment({
      handoff: {
        schema: OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA,
        filename: "archive.bin",
        mimeType: "application/octet-stream",
        byteSize: 4096,
        sha256: "b".repeat(64),
        sourceMessageIdDigest: MSG_DIGEST,
        content: {
          kind: "awaifs-ref",
          cid: "bafyreig3usjfxpveg5p6knmvg6m7sug2ulmxp4b2vf2rf5dwqwtbm2tkee",
          origin: "https://yataverse.com",
          ciphertextSha256: "c".repeat(64),
          ciphertextBytes: 4124,
        },
      },
      engine,
      ownerPersonId: OWNER,
      now: "2026-12-29T07:03:00.000Z",
    });
    expect(refResult.ok).toBe(true);
  });

  it("rejects raw mail metadata, secrets, traversal names, bad MIME, oversize, hash mismatch, and SSRF origins", () => {
    const base = {
      schema: OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA,
      filename: "safe.txt",
      mimeType: "text/plain",
      byteSize: 3,
      sha256: hex(sha256Bytes(new TextEncoder().encode("abc"))),
      sourceMessageIdDigest: MSG_DIGEST,
    };

    expect(parseOtegamiAttachmentHandoff({ ...base, subject: "Private subject" })).toEqual({
      ok: false,
      code: "forbidden-field",
    });
    expect(parseOtegamiAttachmentHandoff({ ...base, messageId: "<raw@example.com>" })).toEqual({
      ok: false,
      code: "forbidden-field",
    });
    expect(parseOtegamiAttachmentHandoff({ ...base, token: "synthetic-token-value" })).toEqual({
      ok: false,
      code: "secret-detected",
    });
    expect(
      parseOtegamiAttachmentHandoff({
        ...base,
        filename: ["ghp", "syntheticTest00000000000000000"].join("_"),
      }),
    ).toEqual({ ok: false, code: "secret-detected" });
    expect(parseOtegamiAttachmentHandoff({ ...base, filename: "../evil.txt" })).toEqual({
      ok: false,
      code: "invalid-filename",
    });
    expect(parseOtegamiAttachmentHandoff({ ...base, mimeType: "not-a-mime" })).toEqual({
      ok: false,
      code: "invalid-mime",
    });
    expect(parseOtegamiAttachmentHandoff({ ...base, byteSize: MAX_HANDOFF_BYTES + 1 })).toEqual({
      ok: false,
      code: "invalid-size",
    });
    expect(parseOtegamiAttachmentHandoff({ ...base, sourceMessageIdDigest: "not-hex" })).toEqual({
      ok: false,
      code: "invalid-message-digest",
    });
    expect(
      parseOtegamiAttachmentHandoff({
        ...base,
        content: { kind: "plaintext-bytes", bytes: new TextEncoder().encode("xyz") },
      }),
    ).toEqual({ ok: false, code: "blob-hash-mismatch" });

    for (const unsafe of [
      "http://yataverse.com",
      "https://localhost",
      "https://127.0.0.1",
      "https://169.254.169.254",
      "https://10.0.0.1",
      "https://192.168.1.1",
      "https://[::1]",
      "https://user:pass@yataverse.com",
    ]) {
      expect(
        parseOtegamiAttachmentHandoff({
          ...base,
          content: {
            kind: "awaifs-ref",
            cid: "bafyreig3usjfxpveg5p6knmvg6m7sug2ulmxp4b2vf2rf5dwqwtbm2tkee",
            origin: unsafe,
            ciphertextSha256: "d".repeat(64),
            ciphertextBytes: 32,
          },
        }),
      ).toEqual({ ok: false, code: "unsafe-origin" });
    }

    expect(isAllowedOtegamiOrigin("https://mail.awai.network")).toBe(true);
    expect(isAllowedOtegamiOrigin("https://evil.example")).toBe(false);
    expect(isAllowedOtegamiOrigin("null")).toBe(false);

    const redacted = redactHandoffAuditRecord({
      status: "rejected",
      code: "forbidden-field",
      mimeType: "text/plain",
      byteSize: 3,
      sha256: base.sha256,
      sourceMessageIdDigest: MSG_DIGEST,
    });
    expect(redacted.sha256Prefix).toHaveLength(12);
    expect(redacted).not.toHaveProperty("filename");
  });
});
