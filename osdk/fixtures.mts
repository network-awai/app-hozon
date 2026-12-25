// Synthetic fixture data (no real people, files or devices) for tests and `cli.mts validate`.
import type { ActionApiName } from "./constants.mts";
import type { DomainOsdkRuntime } from "./runtime.mts";

export const FIXED_NOW = "2026-12-16T09:00:00.000Z";

/** Synthetic renrakusaki Person keys: the device owner and two contacts. */
export const ME = "person-synthetic-me";
export const ALICE = "person-synthetic-a";
export const BOB = "person-synthetic-b";

const hex = (c: string) => c.repeat(64);
const seal = (id: string, sha: string) =>
  ["seal-encrypted-file", { encryptedRecordId: id, ciphertextSizeBytes: 1_048_576, ciphertextSha256: hex(sha), deviceHostId: "dev-phone", sealedAt: "2026-12-01T00:00:00.000Z" }] as const;
const upload = (fileId: string, fileName: string, mimeType: string, folderId: string, owner: string, sha: string, modifiedAt: string) =>
  ["upload-file", { fileId, fileName, mimeType, sizeBytes: 1_000_000, contentSha256: hex(sha), folderId, ownerPersonId: owner, encryptedRecordId: `rec-${fileId}`, modifiedAt }] as const;

export const FIXTURE_STEPS: ReadonlyArray<readonly [ActionApiName, Record<string, unknown>]> = [
  ["register-device-host", { deviceHostId: "dev-phone", deviceName: "Synthetic phone", platformType: "android", registeredAt: "2026-12-01T00:00:00.000Z", attestationScore: 0.98 }],
  ["create-folder", { folderId: "fld-root", folderName: "My Drive", ownerPersonId: ME }],
  ["create-folder", { folderId: "fld-docs", folderName: "Documents", parentFolderId: "fld-root", ownerPersonId: ME }],
  ["create-folder", { folderId: "fld-alice", folderName: "Alice's project", ownerPersonId: ALICE }],
  seal("rec-fil-plan", "1"),
  seal("rec-fil-photo", "2"),
  seal("rec-fil-notes", "3"),
  seal("rec-fil-budget", "4"),
  seal("rec-fil-draft", "5"),
  upload("fil-plan", "Project plan.pdf", "application/pdf", "fld-docs", ME, "a", "2026-12-10T10:00:00.000Z"),
  upload("fil-photo", "Holiday.jpg", "image/jpeg", "fld-root", ME, "b", "2026-12-05T10:00:00.000Z"),
  upload("fil-notes", "Meeting notes.txt", "text/plain", "fld-docs", ME, "c", "2026-12-12T10:00:00.000Z"),
  upload("fil-budget", "Budget.xlsx", "application/vnd.ms-excel", "fld-alice", ALICE, "d", "2026-12-08T10:00:00.000Z"),
  upload("fil-draft", "Draft.txt", "text/plain", "fld-alice", ALICE, "e", "2026-12-09T10:00:00.000Z"),
  ["share-folder", { permissionId: "perm-alice-folder-me", folderId: "fld-alice", granteeKind: "person", granteePersonId: ME, role: "commenter", grantedAt: "2026-12-11T00:00:00.000Z", expiresAt: "2027-01-10T00:00:00.000Z", containsPersonalData: false, consentReceiptId: "consent-synthetic-001", consentScope: "confirm" }],
  ["share-file", { permissionId: "perm-plan-bob", fileId: "fil-plan", granteeKind: "person", granteePersonId: BOB, role: "reader", grantedAt: "2026-12-11T00:00:00.000Z", expiresAt: "2027-01-10T00:00:00.000Z", containsPersonalData: false, consentReceiptId: "consent-synthetic-002", consentScope: "confirm" }],
  ["seal-encrypted-file", { encryptedRecordId: "rec-fil-plan-r1", ciphertextSizeBytes: 1_048_576, ciphertextSha256: hex("6"), deviceHostId: "dev-phone", sealedAt: "2026-12-10T10:00:00.000Z" }],
  ["upload-revision", { revisionId: "rev-plan-1", fileId: "fil-plan", revisionNumber: 1, sizeBytes: 1_000_000, contentSha256: hex("a"), encryptedRecordId: "rec-fil-plan", authorPersonId: ME, savedAt: "2026-12-10T10:00:00.000Z", keepForever: false }],
  ["upload-revision", { revisionId: "rev-plan-2", fileId: "fil-plan", revisionNumber: 2, sizeBytes: 1_200_000, contentSha256: hex("f"), encryptedRecordId: "rec-fil-plan-r1", authorPersonId: ME, savedAt: "2026-12-13T10:00:00.000Z", keepForever: false }],
  ["add-comment", { commentId: "com-plan-1", fileId: "fil-plan", authorPersonId: BOB, body: "Synthetic comment one", anchorRevisionId: "rev-plan-2", postedAt: "2026-12-13T11:00:00.000Z" }],
  ["add-comment", { commentId: "com-plan-2", fileId: "fil-plan", authorPersonId: ME, body: "Synthetic comment two", postedAt: "2026-12-13T12:00:00.000Z" }],
  ["create-shared-space", { sharedSpaceId: "space-team", spaceName: "Team space" }],
  ["capture-sync-snapshot", { snapshotId: "snap-1", deviceHostId: "dev-phone", snapshotDigest: hex("9"), capturedAt: "2026-12-14T00:00:00.000Z", fileCount: 5, totalSizeBytes: 5_200_000, isComplete: true }],
];

/** Runs every fixture step through VALIDATE_ONLY -> VALIDATE_AND_EXECUTE; throws on the first failure. */
export function seedFixture(runtime: DomainOsdkRuntime): DomainOsdkRuntime {
  for (const [action, params] of FIXTURE_STEPS) {
    const result = runtime.submit(action, params);
    if (!result.ok) throw new Error(`Fixture step ${action} failed: ${result.reason}`);
  }
  return runtime;
}
