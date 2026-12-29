import { describe, expect, it } from "vitest";
import { sha256Bytes, sha256Hex } from "../../osdk/sha256.mts";
import { CANNOT_NOTICE_ROLLBACK_TEXT, openWebVault, type EncryptedBlock } from "../../src/osdk/webVault";

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

describe("WebCrypto encrypted vault", () => {
  it("encrypts blocks with AES-256-GCM and random IVs, and decrypts back identically", async () => {
    const blocks = new Map<string, EncryptedBlock>();
    const vault = await openWebVault({ forceMemory: true, backingBlocks: blocks, now: () => "2026-12-29T07:00:00.000Z" });
    const plainA = new TextEncoder().encode("秘密のメモA");
    const shaA = hex(sha256Bytes(plainA));

    await vault.put(shaA, plainA);
    const storedA = blocks.get(shaA)!;
    expect(storedA.alg).toBe("AES-256-GCM");
    expect(storedA.ciphertext).not.toEqual(plainA);
    expect(new TextDecoder().decode(storedA.ciphertext)).not.toContain("秘密");
    expect(await vault.readBytes(shaA)).toEqual(plainA);
    expect(await vault.text(shaA)).toBe("秘密のメモA");

    // Re-sealing identical plaintext produces a fresh random IV and ciphertext.
    await vault.put(shaA, plainA);
    const storedA2 = blocks.get(shaA)!;
    expect(storedA2.ivBase64).not.toBe(storedA.ivBase64);
    expect(storedA2.ciphertextSha256).not.toBe(storedA.ciphertextSha256);

    // Dropping removes the block fail-closed.
    await vault.drop(shaA);
    await expect(vault.readBytes(shaA)).rejects.toThrow("content-missing");
  });

  it("rejects tampered ciphertext, tampered hash, and mismatched put digest fail-closed", async () => {
    const blocks = new Map<string, EncryptedBlock>();
    const vault = await openWebVault({ forceMemory: true, backingBlocks: blocks });
    const bytes = new TextEncoder().encode("verify me");
    const sha = hex(sha256Bytes(bytes));

    await expect(vault.put("0".repeat(64), bytes)).rejects.toThrow("integrity-mismatch");

    await vault.put(sha, bytes);
    const original = blocks.get(sha)!;

    // Tamper ciphertext byte without updating ciphertextSha256.
    const flipped = new Uint8Array(original.ciphertext);
    flipped[0] ^= 0xff;
    blocks.set(sha, { ...original, ciphertext: flipped });
    await expect(vault.readBytes(sha)).rejects.toThrow("integrity-mismatch");

    // Tamper ciphertext byte AND recompute ciphertextSha256 — AES-GCM auth tag still rejects.
    blocks.set(sha, { ...original, ciphertext: flipped, ciphertextSha256: hex(sha256Bytes(flipped)) });
    await expect(vault.readBytes(sha)).rejects.toThrow("integrity-mismatch");

    // Missing hash fails closed.
    await expect(vault.readBytes(sha256Hex("missing"))).rejects.toThrow("content-missing");
  });

  it("reports storage stats and honest local-only vs verified-remote connection state", async () => {
    const local = await openWebVault({ forceMemory: true });
    const bytes = new TextEncoder().encode("hello world");
    const sha = hex(sha256Bytes(bytes));
    await local.put(sha, bytes);

    const stats = await local.vaultStats();
    expect(stats.blockCount).toBe(1);
    expect(stats.plaintextBytes).toBe(bytes.byteLength);
    expect(stats.ciphertextBytes).toBeGreaterThan(bytes.byteLength);
    expect(stats.persistence).toBe("memory-session");
    expect(stats.quotaBytes === null || typeof stats.quotaBytes === "number").toBe(true);

    const localState = local.connectionState();
    expect(localState.mode).toBe("local-webcrypto");
    expect(localState.remoteSyncConnected).toBe(false);
    expect(localState.remoteOrigin).toBeNull();
    expect(localState.receiptVerified).toBe(false);
    expect(localState.cannotNoticeRollback).toBe(true);
    expect(localState.rollbackNotice).toBe(CANNOT_NOTICE_ROLLBACK_TEXT);

    // Invalid (non-HTTPS) remote proof fails closed to local-only.
    const badRemote = await openWebVault({
      forceMemory: true,
      remoteSync: { origin: "http://insecure.example", receiptCid: "bafy-test", verifiedAt: "2026-12-29T07:00:00.000Z" },
    });
    expect(badRemote.connectionState().mode).toBe("local-webcrypto");
    expect(badRemote.connectionState().remoteSyncConnected).toBe(false);

    // Valid HTTPS + receipt proof reports remote-synced honestly.
    const synced = await openWebVault({
      forceMemory: true,
      remoteSync: { origin: "https://yataverse.com", receiptCid: "bafyreitestcid", verifiedAt: "2026-12-29T07:00:00.000Z" },
    });
    const syncedState = synced.connectionState();
    expect(syncedState.mode).toBe("remote-synced");
    expect(syncedState.remoteSyncConnected).toBe(true);
    expect(syncedState.receiptVerified).toBe(true);
    expect(syncedState.cannotNoticeRollback).toBe(true);
    expect(syncedState.rollbackNotice).toBe(CANNOT_NOTICE_ROLLBACK_TEXT);
  });
});
