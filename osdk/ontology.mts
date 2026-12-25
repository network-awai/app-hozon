// User ontology for network-awai/app-hozon (Awai Drive, the Google Drive counterpart).
// Describes user data only: files, folders, permissions (shares), revisions,
// comments, trash, shared spaces, and the encrypted storage, device hosts and
// sync snapshots behind them. Repository-management types live in repo-meta.mts.
import { defineObject } from "@osdk/maker";
import {
  extCanonicalParent,
  extRepositoryAnchor,
  governedProperties,
  importAppObject,
  interfaceMapping,
} from "./governance.mts";
import {
  bool,
  createAction,
  deleteAction,
  dbl,
  fkLink,
  int,
  long,
  modifyAction,
  optChoice,
  optStr,
  optTs,
  reqBool,
  reqChoice,
  reqDbl,
  reqInt,
  reqLong,
  reqStr,
  reqTs,
  str,
  ts,
  type ObjectType,
} from "./maker-helpers.mts";
import { ACTORS, CONSENT_SCOPES } from "./consent.mts";
import { GRANTEE_KINDS, PERMISSION_ROLES, PLATFORM_TYPES, SHARED_SPACE_ROLES } from "./enums.mts";

// Cross-app reference: network-awai/app-renrakusaki owns Person (PK personId).
export const extRenrakusakiPerson = importAppObject({
  apiName: "renrakusaki.Person",
  displayName: "Renrakusaki Person",
  pluralDisplayName: "Renrakusaki People",
  primaryKey: "personId",
});

const userObject = <P extends Record<string, unknown>>(spec: {
  apiName: string;
  displayName: string;
  pluralDisplayName: string;
  description: string;
  primaryKey: string;
  title: string;
  properties: P;
}) =>
  defineObject({
    apiName: spec.apiName,
    displayName: spec.displayName,
    pluralDisplayName: spec.pluralDisplayName,
    description: spec.description,
    primaryKeyPropertyApiName: spec.primaryKey,
    titlePropertyApiName: spec.title,
    implementsInterfaces: interfaceMapping,
    properties: { ...spec.properties, ...governedProperties(), createdAt: ts(), updatedAt: ts() } as never,
  });

export const objFile = userObject({
  apiName: "File",
  displayName: "File",
  pluralDisplayName: "Files",
  description: "A file in Awai Drive. Its bytes are sealed in an EncryptedFileRecord; the current revision, owner, folder and trash state live here. Other apps link to it as hozon.File.",
  primaryKey: "fileId",
  title: "fileName",
  properties: {
    fileId: str(),
    fileName: str(),
    mimeType: str(),
    sizeBytes: long(),
    contentSha256: str(),
    folderId: str(),
    sharedSpaceId: str(),
    ownerPersonId: str(),
    currentRevisionId: str(),
    encryptedRecordId: str(),
    isStarred: bool(),
    modifiedAt: ts(),
    lastViewedAt: ts(),
    lifecycleState: str(),
    trashedAt: ts(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
  },
});

export const objFolder = userObject({
  apiName: "Folder",
  displayName: "Folder",
  pluralDisplayName: "Folders",
  description: "A folder in My Drive or in a shared space. A folder without a parent is a root.",
  primaryKey: "folderId",
  title: "folderName",
  properties: {
    folderId: str(),
    folderName: str(),
    parentFolderId: str(),
    sharedSpaceId: str(),
    ownerPersonId: str(),
    lifecycleState: str(),
    trashedAt: ts(),
  },
});

export const objSharedSpace = userObject({
  apiName: "SharedSpace",
  displayName: "Shared Space",
  pluralDisplayName: "Shared Spaces",
  description: "A space whose files belong to its members together rather than to one owner (the shared drive counterpart).",
  primaryKey: "sharedSpaceId",
  title: "spaceName",
  properties: {
    sharedSpaceId: str(),
    spaceName: str(),
    lifecycleState: str(),
  },
});

export const objPermission = userObject({
  apiName: "Permission",
  displayName: "Permission",
  pluralDisplayName: "Permissions",
  description: "Access to a file, folder or shared space for a renrakusaki Person or anyone with the link. Granting one is an external transmission gated by the KOTOBA-164 consent rule.",
  primaryKey: "permissionId",
  title: "permissionId",
  properties: {
    permissionId: str(),
    targetKind: str(),
    fileId: str(),
    folderId: str(),
    sharedSpaceId: str(),
    granteeKind: str(),
    granteePersonId: str(),
    role: str(),
    permissionState: str(),
    grantedAt: ts(),
    expiresAt: ts(),
    revokedAt: ts(),
  },
});

export const objRevision = userObject({
  apiName: "Revision",
  displayName: "Revision",
  pluralDisplayName: "Revisions",
  description: "A saved version of a file's content.",
  primaryKey: "revisionId",
  title: "revisionId",
  properties: {
    revisionId: str(),
    fileId: str(),
    revisionNumber: int(),
    sizeBytes: long(),
    contentSha256: str(),
    encryptedRecordId: str(),
    authorPersonId: str(),
    savedAt: ts(),
    keepForever: bool(),
  },
});

export const objComment = userObject({
  apiName: "Comment",
  displayName: "Comment",
  pluralDisplayName: "Comments",
  description: "A comment on a file, optionally anchored to a revision, open or resolved.",
  primaryKey: "commentId",
  title: "commentId",
  properties: {
    commentId: str(),
    fileId: str(),
    authorPersonId: str(),
    body: str(),
    anchorRevisionId: str(),
    commentState: str(),
    postedAt: ts(),
    resolvedAt: ts(),
  },
});

export const objEncryptedFileRecord = userObject({
  apiName: "EncryptedFileRecord",
  displayName: "Encrypted File Record",
  pluralDisplayName: "Encrypted File Records",
  description: "The sealed ciphertext of a file or revision in the WNFS store, sealed on one device host.",
  primaryKey: "encryptedRecordId",
  title: "encryptedRecordId",
  properties: {
    encryptedRecordId: str(),
    ciphertextSizeBytes: long(),
    ciphertextSha256: str(),
    deviceHostId: str(),
    sealState: str(),
    sealedAt: ts(),
    revokedAt: ts(),
  },
});

export const objDeviceHost = userObject({
  apiName: "DeviceHost",
  displayName: "Device Host",
  pluralDisplayName: "Device Hosts",
  description: "One of the user's devices that holds and syncs the drive, identified by platform and attestation.",
  primaryKey: "deviceHostId",
  title: "deviceName",
  properties: {
    deviceHostId: str(),
    deviceName: str(),
    platformType: str(),
    registeredAt: ts(),
    isOnline: bool(),
    attestationScore: dbl(),
  },
});

export const objSyncSnapshot = userObject({
  apiName: "SyncSnapshot",
  displayName: "Sync Snapshot",
  pluralDisplayName: "Sync Snapshots",
  description: "A point-in-time capture of a device's WNFS file tree used for delta sync.",
  primaryKey: "snapshotId",
  title: "snapshotId",
  properties: {
    snapshotId: str(),
    deviceHostId: str(),
    snapshotDigest: str(),
    capturedAt: ts(),
    fileCount: int(),
    totalSizeBytes: long(),
    isComplete: bool(),
  },
});

// ---- Links ---------------------------------------------------------------

const links: Array<[string, unknown, string, unknown, string, string]> = [
  // [apiName, one, oneSideName, many, manySideName, foreignKey]
  ["fileInFolder", objFolder, "files", objFile, "folder", "folderId"],
  ["folderInParent", objFolder, "subfolders", objFolder, "parentFolder", "parentFolderId"],
  ["fileInSharedSpace", objSharedSpace, "files", objFile, "sharedSpace", "sharedSpaceId"],
  ["folderInSharedSpace", objSharedSpace, "folders", objFolder, "sharedSpace", "sharedSpaceId"],
  ["fileOwnedBy", extRenrakusakiPerson, "hozonOwnedFiles", objFile, "owner", "ownerPersonId"],
  ["folderOwnedBy", extRenrakusakiPerson, "hozonOwnedFolders", objFolder, "owner", "ownerPersonId"],
  ["permissionOnFile", objFile, "permissions", objPermission, "file", "fileId"],
  ["permissionOnFolder", objFolder, "permissions", objPermission, "folder", "folderId"],
  ["permissionOnSharedSpace", objSharedSpace, "members", objPermission, "sharedSpace", "sharedSpaceId"],
  ["permissionGrantee", extRenrakusakiPerson, "hozonPermissions", objPermission, "grantee", "granteePersonId"],
  ["revisionOfFile", objFile, "revisions", objRevision, "file", "fileId"],
  ["fileCurrentRevision", objRevision, "currentOfFiles", objFile, "currentRevision", "currentRevisionId"],
  ["revisionAuthor", extRenrakusakiPerson, "hozonRevisions", objRevision, "author", "authorPersonId"],
  ["commentOnFile", objFile, "comments", objComment, "file", "fileId"],
  ["commentAuthor", extRenrakusakiPerson, "hozonComments", objComment, "author", "authorPersonId"],
  ["commentAnchor", objRevision, "comments", objComment, "anchorRevision", "anchorRevisionId"],
  ["fileSealedAs", objEncryptedFileRecord, "files", objFile, "encryptedRecord", "encryptedRecordId"],
  ["revisionSealedAs", objEncryptedFileRecord, "revisions", objRevision, "encryptedRecord", "encryptedRecordId"],
  ["recordSealedOn", objDeviceHost, "encryptedRecords", objEncryptedFileRecord, "deviceHost", "deviceHostId"],
  ["snapshotOfDevice", objDeviceHost, "syncSnapshots", objSyncSnapshot, "deviceHost", "deviceHostId"],
  ["awaiDriveEncryptedFileDeliveryToRepositoryAnchor", extRepositoryAnchor, "awaiDriveEncryptedFileDeliveryGovernedRecords", objFile, "repositoryAnchor", "repositoryAnchorId"],
  ["awaiDriveEncryptedFileDeliveryToCanonicalParent", extCanonicalParent, "awaiDriveEncryptedFileDeliveryDomainItems", objFile, "canonicalDomain", "canonicalTargetId"],
];
export const LINKS = links.map(([apiName, one, oneSideName, many, manySideName, foreignKey]) =>
  fkLink({ apiName, one: one as ObjectType, oneSideName, many: many as ObjectType, manySideName, foreignKey }),
);

// ---- Actions ---------------------------------------------------------------

const consentParams = {
  containsPersonalData: reqBool(),
  consentReceiptId: optStr(),
  consentScope: optChoice(CONSENT_SCOPES),
  actor: optChoice(ACTORS),
};

export const ACTIONS = [
  createAction(objFile, {
    apiName: "upload-file",
    displayName: "Upload File",
    description: "Adds a file to an active folder. The bytes must already be sealed in an EncryptedFileRecord.",
    parameters: {
      fileId: reqStr(), fileName: reqStr(), mimeType: reqStr(), sizeBytes: reqLong(), contentSha256: reqStr(),
      folderId: reqStr(), sharedSpaceId: optStr(), ownerPersonId: reqStr(), encryptedRecordId: reqStr(), modifiedAt: reqTs(),
    },
  }),
  modifyAction(objFile, {
    apiName: "rename-file",
    displayName: "Rename File",
    description: "Renames an active file; the name must not be taken in its folder.",
    parameters: { fileName: reqStr() },
  }),
  modifyAction(objFile, {
    apiName: "move-file",
    displayName: "Move File",
    description: "Moves an active file into another active folder.",
    parameters: { folderId: reqStr() },
  }),
  modifyAction(objFile, {
    apiName: "star-file",
    displayName: "Star or Unstar File",
    description: "Stars or unstars a file.",
    parameters: { isStarred: reqBool() },
  }),
  modifyAction(objFile, {
    apiName: "view-file",
    displayName: "Open File",
    description: "Records that the user opened a file (feeds Recent).",
    parameters: { lastViewedAt: reqTs() },
  }),
  modifyAction(objFile, {
    apiName: "trash-file",
    displayName: "Move File to Trash",
    description: "Moves an active file to the trash.",
    parameters: { lifecycleState: reqChoice(["trashed"]), trashedAt: optTs() },
  }),
  modifyAction(objFile, {
    apiName: "restore-file",
    displayName: "Restore File",
    description: "Restores a trashed file into its folder, which must be active.",
    parameters: { lifecycleState: reqChoice(["active"]) },
  }),
  deleteAction(objFile, {
    apiName: "delete-file",
    displayName: "Delete File Forever",
    description: "Permanently deletes a file that is already in the trash.",
  }),
  createAction(objFolder, {
    apiName: "create-folder",
    displayName: "Create Folder",
    description: "Creates a folder under an active parent, or a root folder.",
    parameters: { folderId: reqStr(), folderName: reqStr(), parentFolderId: optStr(), sharedSpaceId: optStr(), ownerPersonId: reqStr() },
  }),
  modifyAction(objFolder, {
    apiName: "rename-folder",
    displayName: "Rename Folder",
    description: "Renames an active folder.",
    parameters: { folderName: reqStr() },
  }),
  modifyAction(objFolder, {
    apiName: "trash-folder",
    displayName: "Move Folder to Trash",
    description: "Moves an active folder to the trash.",
    parameters: { lifecycleState: reqChoice(["trashed"]), trashedAt: optTs() },
  }),
  modifyAction(objFolder, {
    apiName: "restore-folder",
    displayName: "Restore Folder",
    description: "Restores a trashed folder.",
    parameters: { lifecycleState: reqChoice(["active"]) },
  }),
  createAction(objSharedSpace, {
    apiName: "create-shared-space",
    displayName: "Create Shared Space",
    description: "Creates a shared space.",
    parameters: { sharedSpaceId: reqStr(), spaceName: reqStr() },
  }),
  createAction(objPermission, {
    apiName: "share-file",
    displayName: "Share File",
    description: "Gives a renrakusaki Person, or anyone with the link, access to an active file until a date, at most a year away. Requires a consent receipt (KOTOBA-164).",
    parameters: {
      permissionId: reqStr(), fileId: reqStr(), granteeKind: reqChoice(GRANTEE_KINDS), granteePersonId: optStr(),
      role: reqChoice(PERMISSION_ROLES), grantedAt: reqTs(), expiresAt: reqTs(), ...consentParams,
    },
  }),
  createAction(objPermission, {
    apiName: "share-folder",
    displayName: "Share Folder",
    description: "Gives a renrakusaki Person, or anyone with the link, access to an active folder until a date, at most a year away. Requires a consent receipt (KOTOBA-164).",
    parameters: {
      permissionId: reqStr(), folderId: reqStr(), granteeKind: reqChoice(GRANTEE_KINDS), granteePersonId: optStr(),
      role: reqChoice(PERMISSION_ROLES), grantedAt: reqTs(), expiresAt: reqTs(), ...consentParams,
    },
  }),
  createAction(objPermission, {
    apiName: "add-shared-space-member",
    displayName: "Add Shared Space Member",
    description: "Adds a renrakusaki Person to a shared space. Requires a consent receipt (KOTOBA-164).",
    parameters: {
      permissionId: reqStr(), sharedSpaceId: reqStr(), granteeKind: reqChoice(["person"]), granteePersonId: reqStr(),
      role: reqChoice(SHARED_SPACE_ROLES), grantedAt: reqTs(), ...consentParams,
    },
  }),
  modifyAction(objPermission, {
    apiName: "change-permission-role",
    displayName: "Change Access",
    description: "Changes the role of an active permission.",
    parameters: { role: reqChoice(SHARED_SPACE_ROLES) },
  }),
  modifyAction(objPermission, {
    apiName: "unshare",
    displayName: "Remove Access",
    description: "Revokes an active permission.",
    parameters: { permissionState: reqChoice(["revoked"]), revokedAt: optTs() },
  }),
  createAction(objRevision, {
    apiName: "upload-revision",
    displayName: "Upload New Version",
    description: "Saves a new version of an active file and makes it current (size, hash, sealed record and modified time follow it). Revision numbers increase by one.",
    parameters: {
      revisionId: reqStr(), fileId: reqStr(), revisionNumber: reqInt(), sizeBytes: reqLong(), contentSha256: reqStr(),
      encryptedRecordId: reqStr(), authorPersonId: reqStr(), savedAt: reqTs(), keepForever: reqBool(),
    },
  }),
  modifyAction(objFile, {
    apiName: "restore-revision",
    displayName: "Restore Version",
    description: "Makes an earlier revision of the file current; size, hash and sealed record follow the revision.",
    parameters: { currentRevisionId: reqStr() },
  }),
  createAction(objComment, {
    apiName: "add-comment",
    displayName: "Add Comment",
    description: "Adds a comment to an active file.",
    parameters: { commentId: reqStr(), fileId: reqStr(), authorPersonId: reqStr(), body: reqStr(), anchorRevisionId: optStr(), postedAt: reqTs() },
  }),
  modifyAction(objComment, {
    apiName: "resolve-comment",
    displayName: "Resolve Comment",
    description: "Marks an open comment resolved.",
    parameters: { commentState: reqChoice(["resolved"]), resolvedAt: optTs() },
  }),
  deleteAction(objComment, {
    apiName: "delete-comment",
    displayName: "Delete Comment",
    description: "Deletes a comment.",
  }),
  createAction(objEncryptedFileRecord, {
    apiName: "seal-encrypted-file",
    displayName: "Seal Encrypted File",
    description: "Records ciphertext sealed on an online device host.",
    parameters: { encryptedRecordId: reqStr(), ciphertextSizeBytes: reqLong(), ciphertextSha256: reqStr(), deviceHostId: reqStr(), sealedAt: reqTs() },
  }),
  modifyAction(objEncryptedFileRecord, {
    apiName: "revoke-encrypted-file",
    displayName: "Revoke Encrypted File",
    description: "Revokes a sealed record that no active file still uses.",
    parameters: { sealState: reqChoice(["revoked"]), revokedAt: optTs() },
  }),
  createAction(objDeviceHost, {
    apiName: "register-device-host",
    displayName: "Register Device",
    description: "Registers one of the user's devices.",
    parameters: { deviceHostId: reqStr(), deviceName: reqStr(), platformType: reqChoice(PLATFORM_TYPES), registeredAt: reqTs(), attestationScore: reqDbl() },
  }),
  modifyAction(objDeviceHost, {
    apiName: "set-device-online",
    displayName: "Set Device Online State",
    description: "Records whether a device is online.",
    parameters: { isOnline: reqBool() },
  }),
  createAction(objSyncSnapshot, {
    apiName: "capture-sync-snapshot",
    displayName: "Capture Sync Snapshot",
    description: "Records a snapshot of an online device's file tree.",
    parameters: {
      snapshotId: reqStr(), deviceHostId: reqStr(), snapshotDigest: reqStr(), capturedAt: reqTs(),
      fileCount: reqInt(), totalSizeBytes: reqLong(), isComplete: reqBool(),
    },
  }),
];
