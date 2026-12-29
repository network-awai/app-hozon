import { describe, expect, it } from "vitest";
import { sha256Bytes } from "../../osdk/sha256.mts";
import {
  createEncryptedShareLink,
  createShareLinkStore,
  inspectShareLink,
  openEncryptedShareLink,
  parseShareFragment,
} from "../../src/osdk/shareLink";

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const NOW = "2026-12-29T07:00:00.000Z";
const LATER = "2027-01-10T07:00:00.000Z";
const AFTER = "2027-01-10T07:00:01.000Z";

describe("encrypted expiring revocable share links", () => {
  it("creates and opens fragment-key share links without storing the key in the envelope", async () => {
    const bytes = new TextEncoder().encode("共有テスト本文");
    const sha = hex(sha256Bytes(bytes));
    const created = await createEncryptedShareLink({
      permissionId: "perm-frag-1",
      fileId: "fil-plan",
      fileName: "plan.txt",
      mimeType: "text/plain",
      bytes,
      contentSha256: sha,
      role: "reader",
      policy: "fragment-key",
      expiresAt: LATER,
      now: NOW,
      baseUrl: "https://drive.awai.network/",
    });

    expect(created.fragmentKeyPresent).toBe(true);
    const parsed = parseShareFragment(created.shareUrl);
    expect(parsed?.permissionId).toBe("perm-frag-1");
    expect(parsed?.fragmentKey).toBeTruthy();

    // Envelope must never contain the fragment key or plaintext.
    const serialized = JSON.stringify(created.envelope);
    expect(serialized).not.toContain(parsed!.fragmentKey!);
    expect(serialized).not.toContain("共有テスト本文");

    // Wrong key fails closed.
    const badKey = await openEncryptedShareLink(created.envelope, {
      now: NOW,
      fragmentKey: "A".repeat(43),
    });
    expect(badKey).toEqual({ ok: false, code: "invalid-key" });

    // Valid key opens identically.
    const opened = await openEncryptedShareLink(created.envelope, {
      now: NOW,
      fragmentKey: parsed!.fragmentKey,
    });
    expect(opened.ok).toBe(true);
    if (opened.ok) {
      expect(opened.fileName).toBe("plan.txt");
      expect(new TextDecoder().decode(opened.bytes)).toBe("共有テスト本文");
    }
  });

  it("supports passphrase-protected share links without storing the passphrase", async () => {
    const bytes = new TextEncoder().encode("password protected payload");
    const sha = hex(sha256Bytes(bytes));
    const secretPhrase = "synthetic-correct-horse-99";

    await expect(
      createEncryptedShareLink({
        permissionId: "perm-pw-short",
        fileId: "fil-plan",
        fileName: "p.txt",
        mimeType: "text/plain",
        bytes,
        contentSha256: sha,
        role: "reader",
        policy: "passphrase-protected",
        passphrase: "short",
        expiresAt: LATER,
        now: NOW,
      }),
    ).rejects.toThrow("invalid-passphrase");

    const created = await createEncryptedShareLink({
      permissionId: "perm-pw-1",
      fileId: "fil-plan",
      fileName: "secret.txt",
      mimeType: "text/plain",
      bytes,
      contentSha256: sha,
      role: "reader",
      policy: "passphrase-protected",
      passphrase: secretPhrase,
      expiresAt: LATER,
      now: NOW,
    });

    expect(created.fragmentKeyPresent).toBe(false);
    expect(JSON.stringify(created.envelope)).not.toContain(secretPhrase);
    expect(created.shareUrl).toBe("#hozon-share=perm-pw-1");

    expect(await openEncryptedShareLink(created.envelope, { now: NOW, passphrase: "wrong-passphrase-value" })).toEqual({
      ok: false,
      code: "invalid-passphrase",
    });

    const opened = await openEncryptedShareLink(created.envelope, { now: NOW, passphrase: secretPhrase });
    expect(opened.ok).toBe(true);
    if (opened.ok) expect(opened.bytes).toEqual(bytes);
  });

  it("fails closed on expiry, revocation, invalid terms, and tampered ciphertext", async () => {
    const bytes = new TextEncoder().encode("expiring");
    const sha = hex(sha256Bytes(bytes));

    // Past expiry and >365d expiry are rejected on creation.
    await expect(
      createEncryptedShareLink({
        permissionId: "perm-past",
        fileId: "fil-1",
        fileName: "a.txt",
        mimeType: "text/plain",
        bytes,
        contentSha256: sha,
        role: "reader",
        policy: "fragment-key",
        expiresAt: "2026-12-28T00:00:00.000Z",
        now: NOW,
      }),
    ).rejects.toThrow(/future/);

    await expect(
      createEncryptedShareLink({
        permissionId: "perm-long",
        fileId: "fil-1",
        fileName: "a.txt",
        mimeType: "text/plain",
        bytes,
        contentSha256: sha,
        role: "reader",
        policy: "fragment-key",
        expiresAt: "2028-12-29T00:00:00.000Z",
        now: NOW,
      }),
    ).rejects.toThrow(/365/);

    const created = await createEncryptedShareLink({
      permissionId: "perm-exp-1",
      fileId: "fil-1",
      fileName: "a.txt",
      mimeType: "text/plain",
      bytes,
      contentSha256: sha,
      role: "reader",
      policy: "fragment-key",
      expiresAt: LATER,
      now: NOW,
    });
    const parsed = parseShareFragment(created.shareUrl)!;

    // Expired link is rejected.
    expect(inspectShareLink(created.envelope, { now: AFTER })).toEqual({ ok: false, code: "share-expired" });
    expect(await openEncryptedShareLink(created.envelope, { now: AFTER, fragmentKey: parsed.fragmentKey })).toEqual({
      ok: false,
      code: "share-expired",
    });

    // Tampered ciphertext is rejected.
    const tampered = { ...created.envelope, ciphertextBase64: "AAAA" };
    expect(inspectShareLink(tampered, { now: NOW })).toEqual({ ok: false, code: "integrity-mismatch" });

    // Revocation via live permissionState OR envelope store wipes ciphertext and rejects fail-closed.
    expect(inspectShareLink(created.envelope, { now: NOW, permissionState: "revoked" })).toEqual({
      ok: false,
      code: "share-revoked",
    });
    const store = createShareLinkStore({ getItem: () => null, setItem: () => {} });
    store.save(created.envelope);
    const revoked = store.revoke("perm-exp-1", "2026-12-30T00:00:00.000Z")!;
    expect(revoked.ciphertextBase64).toBe("");
    expect(await openEncryptedShareLink(revoked, { now: NOW, fragmentKey: parsed.fragmentKey })).toEqual({
      ok: false,
      code: "share-revoked",
    });
  });
});
