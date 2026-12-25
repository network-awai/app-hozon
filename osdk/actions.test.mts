// One accepted and one rejected case per action type, on synthetic fixtures.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ACTION_BINDINGS, REPO_FULL_NAME, type ActionApiName } from "./constants.mts";
import { ALICE, BOB, FIXED_NOW, ME, seedFixture } from "./fixtures.mts";
import { createDomainOsdkRuntime, type DomainOsdkRuntime } from "./runtime.mts";

type Params = Record<string, unknown>;
interface ActionCase {
  readonly setup?: (rt: DomainOsdkRuntime) => void;
  readonly ok: Params;
  readonly check: (rt: DomainOsdkRuntime) => void;
  readonly reject: Params;
  readonly rejectMatch: RegExp;
}

const fresh = () => seedFixture(createDomainOsdkRuntime({ now: () => FIXED_NOW }));
const must = (rt: DomainOsdkRuntime, action: ActionApiName, params: Params) => {
  const r = rt.submit(action, params);
  assert.equal(r.ok, true, r.reason);
};
const obj = (rt: DomainOsdkRuntime, type: string, pk: string) => rt.getObject(type, pk);

const CONFIRM = { containsPersonalData: false, consentReceiptId: "consent-synthetic-101", consentScope: "confirm" } as const;
const OWNER = { containsPersonalData: false, consentReceiptId: "consent-synthetic-102", consentScope: "owner", actor: "user" } as const;
const SEAL = { ciphertextSizeBytes: 10, ciphertextSha256: "7".repeat(64), deviceHostId: "dev-phone", sealedAt: FIXED_NOW } as const;

const ACTION_CASES: Record<ActionApiName, ActionCase> = {
  "upload-file": {
    setup: (rt) => must(rt, "seal-encrypted-file", { encryptedRecordId: "rec-new", ...SEAL }),
    ok: { fileId: "fil-new", fileName: "New.txt", mimeType: "text/plain", sizeBytes: 10, contentSha256: "7".repeat(64), folderId: "fld-docs", ownerPersonId: ME, encryptedRecordId: "rec-new", modifiedAt: FIXED_NOW },
    check: (rt) => assert.equal(obj(rt, "File", "fil-new")?.lifecycleState, "active"),
    reject: { fileId: "fil-dup", fileName: "Project plan.pdf", mimeType: "application/pdf", sizeBytes: 10, contentSha256: "7".repeat(64), folderId: "fld-docs", ownerPersonId: ME, encryptedRecordId: "rec-new", modifiedAt: FIXED_NOW },
    rejectMatch: /already exists/,
  },
  "rename-file": {
    ok: { fileId: "fil-notes", fileName: "Notes.txt" },
    check: (rt) => assert.equal(obj(rt, "File", "fil-notes")?.fileName, "Notes.txt"),
    reject: { fileId: "fil-notes", fileName: "Project plan.pdf" },
    rejectMatch: /already exists/,
  },
  "move-file": {
    ok: { fileId: "fil-photo", folderId: "fld-docs" },
    check: (rt) => assert.equal(obj(rt, "File", "fil-photo")?.folderId, "fld-docs"),
    reject: { fileId: "fil-photo", folderId: "fld-root" },
    rejectMatch: /already in that folder/,
  },
  "star-file": {
    ok: { fileId: "fil-photo", isStarred: true },
    check: (rt) => assert.equal(obj(rt, "File", "fil-photo")?.isStarred, true),
    reject: { fileId: "fil-missing", isStarred: true },
    rejectMatch: /No File/,
  },
  "view-file": {
    ok: { fileId: "fil-photo", lastViewedAt: FIXED_NOW },
    check: (rt) => assert.equal(obj(rt, "File", "fil-photo")?.lastViewedAt, FIXED_NOW),
    reject: { fileId: "fil-photo" },
    rejectMatch: /lastViewedAt/,
  },
  "trash-file": {
    ok: { fileId: "fil-photo", lifecycleState: "trashed" },
    check: (rt) => assert.equal(obj(rt, "File", "fil-photo")?.trashedAt, FIXED_NOW),
    reject: { fileId: "fil-photo", lifecycleState: "gone" },
    rejectMatch: /lifecycleState/,
  },
  "restore-file": {
    setup: (rt) => must(rt, "trash-file", { fileId: "fil-photo", lifecycleState: "trashed" }),
    ok: { fileId: "fil-photo", lifecycleState: "active" },
    check: (rt) => assert.equal(obj(rt, "File", "fil-photo")?.trashedAt, undefined),
    reject: { fileId: "fil-notes", lifecycleState: "active" },
    rejectMatch: /lifecycleState is active/,
  },
  "delete-file": {
    setup: (rt) => must(rt, "trash-file", { fileId: "fil-photo", lifecycleState: "trashed" }),
    ok: { fileId: "fil-photo" },
    check: (rt) => assert.equal(obj(rt, "File", "fil-photo"), undefined),
    reject: { fileId: "fil-notes" },
    rejectMatch: /needs trashed/,
  },
  "create-folder": {
    ok: { folderId: "fld-new", folderName: "Archive", parentFolderId: "fld-root", ownerPersonId: ME },
    check: (rt) => assert.equal(obj(rt, "Folder", "fld-new")?.lifecycleState, "active"),
    reject: { folderId: "fld-dup", folderName: "Documents", parentFolderId: "fld-root", ownerPersonId: ME },
    rejectMatch: /already exists/,
  },
  "rename-folder": {
    ok: { folderId: "fld-docs", folderName: "Docs" },
    check: (rt) => assert.equal(obj(rt, "Folder", "fld-docs")?.folderName, "Docs"),
    reject: { folderId: "fld-missing", folderName: "Docs" },
    rejectMatch: /No Folder/,
  },
  "trash-folder": {
    ok: { folderId: "fld-docs", lifecycleState: "trashed" },
    check: (rt) => assert.equal(obj(rt, "Folder", "fld-docs")?.lifecycleState, "trashed"),
    reject: { folderId: "fld-docs", lifecycleState: "active" },
    rejectMatch: /lifecycleState/,
  },
  "restore-folder": {
    setup: (rt) => must(rt, "trash-folder", { folderId: "fld-docs", lifecycleState: "trashed" }),
    ok: { folderId: "fld-docs", lifecycleState: "active" },
    check: (rt) => assert.equal(obj(rt, "Folder", "fld-docs")?.lifecycleState, "active"),
    reject: { folderId: "fld-root", lifecycleState: "active" },
    rejectMatch: /lifecycleState is active/,
  },
  "create-shared-space": {
    ok: { sharedSpaceId: "space-new", spaceName: "Family" },
    check: (rt) => assert.equal(obj(rt, "SharedSpace", "space-new")?.lifecycleState, "active"),
    reject: { sharedSpaceId: "space-team", spaceName: "Again" },
    rejectMatch: /Duplicate/,
  },
  "share-file": {
    ok: { permissionId: "perm-new", fileId: "fil-notes", granteeKind: "person", granteePersonId: ALICE, role: "writer", grantedAt: FIXED_NOW, expiresAt: "2027-01-10T00:00:00.000Z", ...CONFIRM },
    check: (rt) => {
      const permission = obj(rt, "Permission", "perm-new");
      assert.equal(permission?.targetKind, "file");
      assert.equal(permission?.permissionState, "active");
      assert.equal(permission?.consentReceiptId, undefined, "consent fields stay on the receipt");
      assert.equal(rt.getReceipts().at(-1)?.consentScope, "confirm");
    },
    reject: { permissionId: "perm-x", fileId: "fil-notes", granteeKind: "person", granteePersonId: ALICE, role: "writer", grantedAt: FIXED_NOW, expiresAt: "2027-01-10T00:00:00.000Z", containsPersonalData: false },
    rejectMatch: /Consent required/,
  },
  "share-folder": {
    ok: { permissionId: "perm-link", folderId: "fld-docs", granteeKind: "link", role: "reader", grantedAt: FIXED_NOW, expiresAt: "2027-01-10T00:00:00.000Z", ...OWNER },
    check: (rt) => assert.equal(rt.getReceipts().at(-1)?.requiresOwner, true),
    reject: { permissionId: "perm-link2", folderId: "fld-docs", granteeKind: "link", role: "reader", grantedAt: FIXED_NOW, expiresAt: "2027-01-10T00:00:00.000Z", ...OWNER, actor: "agent" },
    rejectMatch: /agent cannot substitute/,
  },
  "add-shared-space-member": {
    ok: { permissionId: "perm-space-a", sharedSpaceId: "space-team", granteeKind: "person", granteePersonId: ALICE, role: "manager", grantedAt: FIXED_NOW, ...CONFIRM },
    check: (rt) => assert.equal(obj(rt, "Permission", "perm-space-a")?.targetKind, "sharedSpace"),
    reject: { permissionId: "perm-space-b", sharedSpaceId: "space-team", granteeKind: "link", role: "reader", grantedAt: FIXED_NOW, ...CONFIRM },
    rejectMatch: /granteeKind|granteePersonId/,
  },
  "change-permission-role": {
    ok: { permissionId: "perm-plan-bob", role: "commenter" },
    check: (rt) => assert.equal(obj(rt, "Permission", "perm-plan-bob")?.role, "commenter"),
    reject: { permissionId: "perm-plan-bob", role: "manager" },
    rejectMatch: /managers/,
  },
  "unshare": {
    ok: { permissionId: "perm-plan-bob", permissionState: "revoked" },
    check: (rt) => assert.equal(obj(rt, "Permission", "perm-plan-bob")?.revokedAt, FIXED_NOW),
    reject: { permissionId: "perm-missing", permissionState: "revoked" },
    rejectMatch: /No Permission/,
  },
  "upload-revision": {
    setup: (rt) => must(rt, "seal-encrypted-file", { encryptedRecordId: "rec-plan-r3", ...SEAL }),
    ok: { revisionId: "rev-plan-3", fileId: "fil-plan", revisionNumber: 3, sizeBytes: 10, contentSha256: "7".repeat(64), encryptedRecordId: "rec-plan-r3", authorPersonId: ME, savedAt: FIXED_NOW, keepForever: true },
    check: (rt) => {
      const file = obj(rt, "File", "fil-plan");
      assert.equal(file?.currentRevisionId, "rev-plan-3");
      assert.equal(file?.encryptedRecordId, "rec-plan-r3");
      assert.equal(file?.modifiedAt, FIXED_NOW);
    },
    reject: { revisionId: "rev-plan-9", fileId: "fil-plan", revisionNumber: 9, sizeBytes: 10, contentSha256: "7".repeat(64), encryptedRecordId: "rec-fil-plan", authorPersonId: ME, savedAt: FIXED_NOW, keepForever: false },
    rejectMatch: /revisionNumber must be 3/,
  },
  "restore-revision": {
    ok: { fileId: "fil-plan", currentRevisionId: "rev-plan-1" },
    check: (rt) => {
      const file = obj(rt, "File", "fil-plan");
      assert.equal(file?.currentRevisionId, "rev-plan-1");
      assert.equal(file?.sizeBytes, 1_000_000);
      assert.equal(file?.encryptedRecordId, "rec-fil-plan");
    },
    reject: { fileId: "fil-notes", currentRevisionId: "rev-plan-1" },
    rejectMatch: /another file/,
  },
  "add-comment": {
    ok: { commentId: "com-new", fileId: "fil-notes", authorPersonId: ME, body: "Synthetic", postedAt: FIXED_NOW },
    check: (rt) => assert.equal(obj(rt, "Comment", "com-new")?.commentState, "open"),
    reject: { commentId: "com-bad", fileId: "fil-notes", authorPersonId: ME, body: "Synthetic", anchorRevisionId: "rev-plan-1", postedAt: FIXED_NOW },
    rejectMatch: /another file/,
  },
  "resolve-comment": {
    ok: { commentId: "com-plan-1", commentState: "resolved" },
    check: (rt) => assert.equal(obj(rt, "Comment", "com-plan-1")?.resolvedAt, FIXED_NOW),
    reject: { commentId: "com-plan-1", commentState: "open" },
    rejectMatch: /commentState/,
  },
  "delete-comment": {
    ok: { commentId: "com-plan-2" },
    check: (rt) => assert.equal(obj(rt, "Comment", "com-plan-2"), undefined),
    reject: { commentId: "com-missing" },
    rejectMatch: /No Comment/,
  },
  "seal-encrypted-file": {
    ok: { encryptedRecordId: "rec-x", ...SEAL },
    check: (rt) => assert.equal(obj(rt, "EncryptedFileRecord", "rec-x")?.sealState, "sealed"),
    reject: { encryptedRecordId: "rec-y", ...SEAL, deviceHostId: "dev-missing" },
    rejectMatch: /missing DeviceHost/,
  },
  "revoke-encrypted-file": {
    ok: { encryptedRecordId: "rec-fil-plan", sealState: "revoked" },
    check: (rt) => assert.equal(obj(rt, "EncryptedFileRecord", "rec-fil-plan")?.sealState, "revoked"),
    reject: { encryptedRecordId: "rec-fil-photo", sealState: "revoked" },
    rejectMatch: /still uses/,
  },
  "register-device-host": {
    ok: { deviceHostId: "dev-mac", deviceName: "Synthetic laptop", platformType: "macos", registeredAt: FIXED_NOW, attestationScore: 0.9 },
    check: (rt) => assert.equal(obj(rt, "DeviceHost", "dev-mac")?.isOnline, true),
    reject: { deviceHostId: "dev-bad", deviceName: "Toaster", platformType: "toaster", registeredAt: FIXED_NOW, attestationScore: 0.1 },
    rejectMatch: /platformType/,
  },
  "set-device-online": {
    ok: { deviceHostId: "dev-phone", isOnline: false },
    check: (rt) => assert.equal(obj(rt, "DeviceHost", "dev-phone")?.isOnline, false),
    reject: { deviceHostId: "dev-missing", isOnline: false },
    rejectMatch: /No DeviceHost/,
  },
  "capture-sync-snapshot": {
    ok: { snapshotId: "snap-2", deviceHostId: "dev-phone", snapshotDigest: "8".repeat(64), capturedAt: FIXED_NOW, fileCount: 6, totalSizeBytes: 6_000_000, isComplete: false },
    check: (rt) => assert.equal(obj(rt, "SyncSnapshot", "snap-2")?.fileCount, 6),
    reject: { snapshotId: "snap-3", deviceHostId: "dev-phone", snapshotDigest: "8".repeat(64), capturedAt: FIXED_NOW, fileCount: -1, totalSizeBytes: 0, isComplete: false },
    rejectMatch: /non-negative/,
  },
};

describe(`${REPO_FULL_NAME} action types`, () => {
  it("has a test case for every action type", () => {
    assert.deepEqual(Object.keys(ACTION_CASES).sort(), Object.keys(ACTION_BINDINGS).sort());
  });

  for (const [action, c] of Object.entries(ACTION_CASES) as Array<[ActionApiName, ActionCase]>) {
    it(`${action}: validates, executes and rejects invalid input`, () => {
      const rt = fresh();
      c.setup?.(rt);
      const before = rt.getReceipts().length;
      const result = rt.submit(action, c.ok);
      assert.equal(result.ok, true, result.reason);
      assert.equal(result.receipt?.executionMode, "VALIDATE_AND_EXECUTE");
      assert.equal(result.receipt?.egressPermitted, false);
      assert.equal(rt.getReceipts().length, before + 1);
      c.check(rt);

      const rejected = fresh();
      c.setup?.(rejected);
      const bad = rejected.submit(action, c.reject);
      assert.equal(bad.ok, false);
      assert.match(bad.reason ?? "", c.rejectMatch);
    });
  }

  it("VALIDATE_ONLY never writes", () => {
    const rt = fresh();
    const dry = rt.executeAction("trash-file", "VALIDATE_ONLY", { fileId: "fil-photo", lifecycleState: "trashed", egressPermitted: false });
    assert.equal(dry.ok, true);
    assert.equal(rt.getObject("File", "fil-photo")?.lifecycleState, "active");
  });

  it("computes the share consent scope from audience and personal data (KOTOBA-164)", () => {
    const rt = fresh();
    const base = { permissionId: "perm-z", fileId: "fil-notes", granteeKind: "person", granteePersonId: BOB, role: "reader", grantedAt: FIXED_NOW, expiresAt: "2027-01-10T00:00:00.000Z" };
    // Personal data unspecified counts as personal data: owner scope, not confirm.
    assert.match(rt.submit("share-file", { ...base, consentReceiptId: "consent-synthetic-103", consentScope: "confirm" }).reason ?? "", /scope mismatch/);
    assert.match(rt.submit("share-file", { ...base, ...CONFIRM, granteePersonId: ME }).reason ?? "", /owner already has access/);
    assert.match(rt.submit("share-file", { ...base, ...CONFIRM, fileId: "fil-plan" }).reason ?? "", /already exists/);
    assert.equal(rt.submit("share-file", { ...base, ...OWNER, containsPersonalData: true }).ok, true);
  });
});
