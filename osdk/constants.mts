import { GRANTEE_KINDS, PERMISSION_ROLES, PLATFORM_TYPES, SHARED_SPACE_ROLES } from "./enums.mts";
import type { ActionRule } from "./rules.mts";

export const REPO_FULL_NAME = "network-awai/app-hozon" as const;
export const ONTOLOGY_RID = "ri.ontology.main.ontology.network-awai-app-hozon-v1" as const;
export const ONTOLOGY_NAMESPACE = "network.awai.awaidriveencryptedfiledelivery" as const;
export const ONTOLOGY_API_NAME = "networkAwaiAppHozon" as const;
export const ONTOLOGY_DISPLAY_NAME = "Awai Drive Ontology" as const;
export const ONTOLOGY_SUMMARY = "User ontology for Awai Drive (Google Drive counterpart): files, folders, permissions shared with renrakusaki people or by link (consent-gated), revisions, comments, trash, shared spaces, and the encrypted records, device hosts and sync snapshots behind them, with folder, shared-with-me, recent, trash and search Functions." as const;
export const INTERFACE_API_NAME = "gov.DomainGovernedArtifact" as const;
export const CROSS_ONTOLOGY_MODE = true as const;
export const ONTOLOGY_VERIFICATION_STATE = "confirmed" as const;
export const CANONICAL_PARENT_OBJECT = "oac.SekaiShushuDomain" as const;
export const CANONICAL_PARENT_INTERFACE = "gov.DomainGovernedArtifact" as const;
export const IMPORTED_ONTOLOGY_REFS = ["west-manifest.governance-core (gov.DomainGovernedArtifact, gov.RepositoryAnchor)","itonami.oac.keisan.shushu (oac.SekaiShushuDomain)"] as const;
export const CROSS_ONTOLOGY_LINKS = [
  {
    "apiName": "awaiDriveEncryptedFileDeliveryToRepositoryAnchor",
    "fromObject": "File",
    "targetObject": "gov.RepositoryAnchor",
    "targetOntology": "west-manifest.governance-core",
    "foreignKey": "repositoryAnchorId"
  },
  {
    "apiName": "awaiDriveEncryptedFileDeliveryToCanonicalParent",
    "fromObject": "File",
    "targetObject": "oac.SekaiShushuDomain",
    "targetOntology": "itonami.oac.keisan.shushu",
    "foreignKey": "canonicalTargetId"
  },
  {
    "apiName": "permissionGrantee",
    "fromObject": "Permission",
    "targetObject": "renrakusaki.Person",
    "targetOntology": "network-awai/app-renrakusaki (ri.ontology.main.ontology.network-awai-app-renrakusaki-v1)",
    "foreignKey": "granteePersonId"
  }
] as const;
export const MD_DOCS_INDEXED = 30 as const;
export const SDK_PACKAGE_NAME = "@itonami/awai-drive-encrypted-file-delivery-osdk/1" as const;
export const GREEN_CROSS_ADR = "ADR-2608130100" as const;
export const CREDENTIAL_CARDS_ADR = "ADR-0093" as const;
export const RESERVED_YATAVERSE_PORT = 8788 as const;

/** Kotoba OaC companion settings for generate-oac.mts. */
export const KOTOBA_COMPANION = {
  ontologyId: "network.awai.awaidriveencryptedfiledelivery.ontology",
  prefix: "app-hozon",
  iriBase: "https://itonami.cloud/ns/awai-drive-encrypted-file-delivery#",
  verificationState: "hypothesis",
  imports: ["lang/ontology-as-code.kotoba", "west-manifest/docs/process-cycle/ontology/oac/governance-core.kotoba", "itonami/ontology/oac-keisan-shushu.kotoba"],
  externalOntologies: {
    "gov.RepositoryAnchor": "west-manifest.governance-core",
    "oac.SekaiShushuDomain": "itonami.oac.keisan.shushu",
    "renrakusaki.Person": "network-awai/app-renrakusaki",
  },
} as const;

/** Types this app publishes for sibling apps to reference by api name (never copy). */
export const PUBLISHED_OBJECT_TYPES = {
  "hozon.File": { localApiName: "File", primaryKey: "fileId", consumers: ["network-awai/app-fairu", "network-awai/app-shashin", "network-awai/app-renrakusaki", "network-awai/app-kensaku", "network-awai/app-burauza"] },
} as const;

export const EXECUTION_MODES = ["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const GOVERNANCE_STATUSES = ["admitted", "passed", "recorded", "blocked"] as const;
export type GovernanceStatus = (typeof GOVERNANCE_STATUSES)[number];

/** User-data object types (osdk/ontology.mts). */
export const OBJECT_TYPE_PRIMARY_KEYS = {
  "File": "fileId",
  "Folder": "folderId",
  "SharedSpace": "sharedSpaceId",
  "Permission": "permissionId",
  "Revision": "revisionId",
  "Comment": "commentId",
  "EncryptedFileRecord": "encryptedRecordId",
  "DeviceHost": "deviceHostId",
  "SyncSnapshot": "snapshotId"
} as const;

/** Repository-management object types (osdk/repo-meta.mts, namespace "repometa"). */
export const REPO_META_NAMESPACE = "repometa" as const;
export const REPO_META_OBJECT_TYPES = ["TrustReceipt", "DeliveryPipeline", "BotProfile"] as const;

/** Other apps' object types this ontology links to by reference. */
export const CROSS_APP_REFERENCES = [
  { "apiName": "renrakusaki.Person", "ownerRepo": "network-awai/app-renrakusaki", "ownerApiName": "Person", "primaryKey": "personId" }
] as const;

const ACTIVE = { lifecycleState: ["active"] } as const;
const ACTIVE_FILE = { fileId: { objectType: "File", state: ACTIVE } } as const;
/** Sharing sends file access outside the device; personal data comes from the caller (absent = yes). */
const SHARE_CONSENT = {
  audienceParam: "granteeKind",
  impact: { person: "named-recipients", link: "public" },
  reversible: true,
  personalData: "fromParam",
} as const;
const SHARE_OPTIONAL = ["granteePersonId", "containsPersonalData", "consentReceiptId", "consentScope", "actor"] as const;

export const ACTION_BINDINGS = {
  "upload-file": {
    objectType: "File", primaryKey: "fileId", kind: "create",
    required: ["fileName", "mimeType", "sizeBytes", "contentSha256", "folderId", "ownerPersonId", "encryptedRecordId", "modifiedAt"],
    optional: ["sharedSpaceId"],
    nonNegative: ["sizeBytes"],
    references: {
      folderId: { objectType: "Folder", state: ACTIVE },
      encryptedRecordId: { objectType: "EncryptedFileRecord", state: { sealState: ["sealed"] } },
    },
    defaults: { lifecycleState: "active", isStarred: false },
  },
  "rename-file": {
    objectType: "File", primaryKey: "fileId", kind: "modify",
    required: ["fileName"], requireState: ACTIVE,
  },
  "move-file": {
    objectType: "File", primaryKey: "fileId", kind: "modify",
    required: ["folderId"], requireState: ACTIVE,
    references: { folderId: { objectType: "Folder", state: ACTIVE } },
  },
  "star-file": {
    objectType: "File", primaryKey: "fileId", kind: "modify",
    required: ["isStarred"],
  },
  "view-file": {
    objectType: "File", primaryKey: "fileId", kind: "modify",
    required: ["lastViewedAt"], requireState: ACTIVE,
  },
  "trash-file": {
    objectType: "File", primaryKey: "fileId", kind: "modify",
    required: ["lifecycleState"], optional: ["trashedAt"],
    enums: { lifecycleState: ["trashed"] }, requireState: ACTIVE, stampNow: ["trashedAt"],
  },
  "restore-file": {
    objectType: "File", primaryKey: "fileId", kind: "modify",
    required: ["lifecycleState"],
    enums: { lifecycleState: ["active"] }, requireState: { lifecycleState: ["trashed"] },
    references: { folderId: { objectType: "Folder", state: ACTIVE } },
    clear: ["trashedAt"],
  },
  "delete-file": {
    objectType: "File", primaryKey: "fileId", kind: "delete",
    requireState: { lifecycleState: ["trashed"] },
  },
  "create-folder": {
    objectType: "Folder", primaryKey: "folderId", kind: "create",
    required: ["folderName", "ownerPersonId"], optional: ["parentFolderId", "sharedSpaceId"],
    references: {
      parentFolderId: { objectType: "Folder", state: ACTIVE },
      sharedSpaceId: { objectType: "SharedSpace", state: ACTIVE },
    },
    defaults: { lifecycleState: "active" },
  },
  "rename-folder": {
    objectType: "Folder", primaryKey: "folderId", kind: "modify",
    required: ["folderName"], requireState: ACTIVE,
  },
  "trash-folder": {
    objectType: "Folder", primaryKey: "folderId", kind: "modify",
    required: ["lifecycleState"], optional: ["trashedAt"],
    enums: { lifecycleState: ["trashed"] }, requireState: ACTIVE, stampNow: ["trashedAt"],
  },
  "restore-folder": {
    objectType: "Folder", primaryKey: "folderId", kind: "modify",
    required: ["lifecycleState"],
    enums: { lifecycleState: ["active"] }, requireState: { lifecycleState: ["trashed"] },
    references: { parentFolderId: { objectType: "Folder", state: ACTIVE } },
    clear: ["trashedAt"],
  },
  "create-shared-space": {
    objectType: "SharedSpace", primaryKey: "sharedSpaceId", kind: "create",
    required: ["spaceName"],
    defaults: { lifecycleState: "active" },
  },
  "share-file": {
    objectType: "Permission", primaryKey: "permissionId", kind: "create",
    required: ["fileId", "granteeKind", "role", "grantedAt", "expiresAt"], optional: SHARE_OPTIONAL,
    enums: { granteeKind: GRANTEE_KINDS, role: PERMISSION_ROLES },
    references: ACTIVE_FILE,
    defaults: { targetKind: "file", permissionState: "active" },
    consent: SHARE_CONSENT,
  },
  "share-folder": {
    objectType: "Permission", primaryKey: "permissionId", kind: "create",
    required: ["folderId", "granteeKind", "role", "grantedAt", "expiresAt"], optional: SHARE_OPTIONAL,
    enums: { granteeKind: GRANTEE_KINDS, role: PERMISSION_ROLES },
    references: { folderId: { objectType: "Folder", state: ACTIVE } },
    defaults: { targetKind: "folder", permissionState: "active" },
    consent: SHARE_CONSENT,
  },
  "add-shared-space-member": {
    objectType: "Permission", primaryKey: "permissionId", kind: "create",
    required: ["sharedSpaceId", "granteeKind", "granteePersonId", "role", "grantedAt"], optional: SHARE_OPTIONAL,
    enums: { granteeKind: ["person"], role: SHARED_SPACE_ROLES },
    references: { sharedSpaceId: { objectType: "SharedSpace", state: ACTIVE } },
    defaults: { targetKind: "sharedSpace", permissionState: "active" },
    consent: SHARE_CONSENT,
  },
  "change-permission-role": {
    objectType: "Permission", primaryKey: "permissionId", kind: "modify",
    required: ["role"],
    enums: { role: SHARED_SPACE_ROLES }, requireState: { permissionState: ["active"] },
  },
  "unshare": {
    objectType: "Permission", primaryKey: "permissionId", kind: "modify",
    required: ["permissionState"], optional: ["revokedAt"],
    enums: { permissionState: ["revoked"] }, requireState: { permissionState: ["active"] }, stampNow: ["revokedAt"],
  },
  "upload-revision": {
    objectType: "Revision", primaryKey: "revisionId", kind: "create",
    required: ["fileId", "revisionNumber", "sizeBytes", "contentSha256", "encryptedRecordId", "authorPersonId", "savedAt", "keepForever"],
    nonNegative: ["revisionNumber", "sizeBytes"],
    references: { ...ACTIVE_FILE, encryptedRecordId: { objectType: "EncryptedFileRecord", state: { sealState: ["sealed"] } } },
    alsoModify: {
      objectType: "File",
      keyField: "fileId",
      fields: { currentRevisionId: "revisionId", sizeBytes: "sizeBytes", contentSha256: "contentSha256", encryptedRecordId: "encryptedRecordId", modifiedAt: "savedAt" },
    },
  },
  "restore-revision": {
    objectType: "File", primaryKey: "fileId", kind: "modify",
    required: ["currentRevisionId"], requireState: ACTIVE,
    copyFrom: { param: "currentRevisionId", objectType: "Revision", fields: ["sizeBytes", "contentSha256", "encryptedRecordId"] },
  },
  "add-comment": {
    objectType: "Comment", primaryKey: "commentId", kind: "create",
    required: ["fileId", "authorPersonId", "body", "postedAt"], optional: ["anchorRevisionId"],
    references: { ...ACTIVE_FILE, anchorRevisionId: { objectType: "Revision" } },
    defaults: { commentState: "open" },
  },
  "resolve-comment": {
    objectType: "Comment", primaryKey: "commentId", kind: "modify",
    required: ["commentState"], optional: ["resolvedAt"],
    enums: { commentState: ["resolved"] }, requireState: { commentState: ["open"] }, stampNow: ["resolvedAt"],
  },
  "delete-comment": {
    objectType: "Comment", primaryKey: "commentId", kind: "delete",
  },
  "seal-encrypted-file": {
    objectType: "EncryptedFileRecord", primaryKey: "encryptedRecordId", kind: "create",
    required: ["ciphertextSizeBytes", "ciphertextSha256", "deviceHostId", "sealedAt"],
    nonNegative: ["ciphertextSizeBytes"],
    references: { deviceHostId: { objectType: "DeviceHost", state: { isOnline: [true] } } },
    defaults: { sealState: "sealed" },
  },
  "revoke-encrypted-file": {
    objectType: "EncryptedFileRecord", primaryKey: "encryptedRecordId", kind: "modify",
    required: ["sealState"], optional: ["revokedAt"],
    enums: { sealState: ["revoked"] }, requireState: { sealState: ["sealed"] }, stampNow: ["revokedAt"],
  },
  "register-device-host": {
    objectType: "DeviceHost", primaryKey: "deviceHostId", kind: "create",
    required: ["deviceName", "platformType", "registeredAt", "attestationScore"],
    enums: { platformType: PLATFORM_TYPES },
    nonNegative: ["attestationScore"],
    defaults: { isOnline: true },
  },
  "set-device-online": {
    objectType: "DeviceHost", primaryKey: "deviceHostId", kind: "modify",
    required: ["isOnline"],
  },
  "capture-sync-snapshot": {
    objectType: "SyncSnapshot", primaryKey: "snapshotId", kind: "create",
    required: ["deviceHostId", "snapshotDigest", "capturedAt", "fileCount", "totalSizeBytes", "isComplete"],
    nonNegative: ["fileCount", "totalSizeBytes"],
    references: { deviceHostId: { objectType: "DeviceHost", state: { isOnline: [true] } } },
  },
} as const satisfies Readonly<Record<string, ActionRule>>;
export type ActionApiName = keyof typeof ACTION_BINDINGS;
