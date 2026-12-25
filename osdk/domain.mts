// Domain guards and Functions (query types) for the Awai Drive user ontology.
import { isExpired, shareTermProblem } from "./share-term.mts";
import type { ActionApiName } from "./constants.mts";
import { byString, byTimeDesc, qInt, qObjects, qStr, type QueryDefinition } from "./query-types.mts";
import type { ActionGuard, GuardContext, StoredRecord } from "./rules.mts";

const SHA256_HEX = /^[0-9a-f]{64}$/;
const isActive = (r: StoredRecord | undefined) => r?.lifecycleState === "active";
const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "");

function fileNameTaken(ctx: GuardContext): boolean {
  const m = ctx.merged;
  return ctx.list("File").some((f) => isActive(f) && f.folderId === m.folderId && f.fileName === m.fileName && f.fileId !== m.fileId);
}

const filePlacement: ActionGuard = (ctx) =>
  fileNameTaken(ctx) ? `A file named "${String(ctx.merged.fileName)}" already exists in that folder` : undefined;

const folderPlacement: ActionGuard = (ctx) => {
  const m = ctx.merged;
  const parent = typeof m.parentFolderId === "string" && m.parentFolderId ? ctx.get("Folder", m.parentFolderId) : undefined;
  if (parent && !same(parent.sharedSpaceId, m.sharedSpaceId)) return "A folder lives in the same shared space as its parent";
  const taken = ctx
    .list("Folder")
    .some((f) => isActive(f) && same(f.parentFolderId, m.parentFolderId) && same(f.sharedSpaceId, m.sharedSpaceId) && f.folderName === m.folderName && f.folderId !== m.folderId);
  return taken ? `A folder named "${String(m.folderName)}" already exists there` : undefined;
};

/** Person shares name a renrakusaki Person; link shares do not; no duplicate active access. */
function shareGuard(targetField: "fileId" | "folderId" | "sharedSpaceId"): ActionGuard {
  return (ctx) => {
    const p = ctx.params;
    if (p.granteeKind === "person" && (typeof p.granteePersonId !== "string" || !p.granteePersonId)) {
      return "A share with a person needs granteePersonId";
    }
    if (p.granteeKind === "link" && p.granteePersonId !== undefined) return "A link share has no granteePersonId";
    if (targetField !== "sharedSpaceId") {
      const term = shareTermProblem(p.expiresAt, ctx.now);
      if (term) return term;
      const target = ctx.get(targetField === "fileId" ? "File" : "Folder", String(p[targetField]));
      if (target && p.granteePersonId !== undefined && target.ownerPersonId === p.granteePersonId) return "The owner already has access";
    }
    const duplicate = ctx
      .list("Permission")
      .some((x) => x.permissionState === "active" && !isExpired(x, ctx.now) && x[targetField] === p[targetField] && x.granteeKind === p.granteeKind && same(x.granteePersonId, p.granteePersonId));
    return duplicate ? "That access already exists" : undefined;
  };
}

export const ACTION_GUARDS: Partial<Record<ActionApiName, ActionGuard>> = {
  "upload-file": (ctx) => {
    if (!SHA256_HEX.test(String(ctx.params.contentSha256))) return "contentSha256 must be 64 lowercase hex characters";
    const folder = ctx.get("Folder", String(ctx.params.folderId));
    if (folder && !same(folder.sharedSpaceId, ctx.params.sharedSpaceId)) return "sharedSpaceId must match the folder's shared space";
    return filePlacement(ctx);
  },
  "rename-file": filePlacement,
  "move-file": (ctx) => {
    if (ctx.existing?.folderId === ctx.params.folderId) return "The file is already in that folder";
    const folder = ctx.get("Folder", String(ctx.params.folderId));
    if (folder && !same(folder.sharedSpaceId, ctx.existing?.sharedSpaceId)) return "Moving between shared spaces is not supported";
    return filePlacement(ctx);
  },
  "restore-file": filePlacement,
  "create-folder": folderPlacement,
  "rename-folder": folderPlacement,
  "restore-folder": folderPlacement,
  "share-file": shareGuard("fileId"),
  "share-folder": shareGuard("folderId"),
  "add-shared-space-member": shareGuard("sharedSpaceId"),
  "change-permission-role": (ctx) =>
    ctx.existing?.targetKind !== "sharedSpace" && ctx.params.role === "manager"
      ? "Only shared space members can be managers"
      : undefined,
  "upload-revision": (ctx) => {
    if (!SHA256_HEX.test(String(ctx.params.contentSha256))) return "contentSha256 must be 64 lowercase hex characters";
    const latest = Math.max(0, ...ctx.list("Revision").filter((r) => r.fileId === ctx.params.fileId).map((r) => Number(r.revisionNumber)));
    return ctx.params.revisionNumber === latest + 1 ? undefined : `revisionNumber must be ${latest + 1}`;
  },
  "restore-revision": (ctx) => {
    const revision = ctx.get("Revision", String(ctx.params.currentRevisionId));
    if (revision?.fileId !== ctx.params.fileId) return "That revision belongs to another file";
    if (ctx.existing?.currentRevisionId === ctx.params.currentRevisionId) return "That revision is already current";
    return undefined;
  },
  "add-comment": (ctx) => {
    const anchor = ctx.params.anchorRevisionId;
    if (typeof anchor === "string" && ctx.get("Revision", anchor)?.fileId !== ctx.params.fileId) return "The anchor revision belongs to another file";
    return undefined;
  },
  "revoke-encrypted-file": (ctx) =>
    ctx.list("File").some((f) => isActive(f) && f.encryptedRecordId === ctx.params.encryptedRecordId)
      ? "An active file still uses this record"
      : undefined,
};

const activeFiles = (list: (t: string) => readonly StoredRecord[]) => list("File").filter(isActive);
const lastTouched = (f: StoredRecord) => Math.max(Date.parse(String(f.modifiedAt ?? 0)) || 0, Date.parse(String(f.lastViewedAt ?? 0)) || 0);

export const QUERIES: readonly QueryDefinition[] = [
  {
    apiName: "filesInFolder",
    displayName: "Files in Folder",
    description: "Active files directly in a folder, sorted by name.",
    parameters: { folderId: { dataType: qStr(), required: true, description: "Folder to list" } },
    output: qObjects("File"),
    run: (ctx, p) => activeFiles(ctx.list).filter((f) => f.folderId === p.folderId).sort(byString("fileName")),
  },
  {
    apiName: "subfolders",
    displayName: "Subfolders",
    description: "Active folders directly in a folder, sorted by name.",
    parameters: { folderId: { dataType: qStr(), required: true, description: "Parent folder" } },
    output: qObjects("Folder"),
    run: (ctx, p) => ctx.list("Folder").filter((f) => isActive(f) && f.parentFolderId === p.folderId).sort(byString("folderName")),
  },
  {
    apiName: "sharedWithMe",
    displayName: "Shared with Me",
    description: "Active files someone else owns that a person can open: shared with them directly or through a shared folder. Most recently modified first.",
    parameters: { personId: { dataType: qStr(), required: true, description: "renrakusaki Person primary key of the viewer" } },
    output: qObjects("File"),
    run: (ctx, p) => {
      const mine = ctx.list("Permission").filter((x) => x.permissionState === "active" && !isExpired(x, ctx.now) && x.granteePersonId === p.personId);
      const fileIds = new Set(mine.map((x) => x.fileId).filter(Boolean));
      const folderIds = new Set(mine.map((x) => x.folderId).filter(Boolean));
      return activeFiles(ctx.list)
        .filter((f) => f.ownerPersonId !== p.personId && (fileIds.has(f.fileId) || folderIds.has(f.folderId)))
        .sort((a, b) => byTimeDesc("modifiedAt")(a, b) || byString("fileId")(a, b));
    },
  },
  {
    apiName: "recentFiles",
    displayName: "Recent",
    description: "Active files by the latest of modified and last opened time, newest first.",
    parameters: { limit: { dataType: qInt(), required: false, description: "Maximum number of files" } },
    output: qObjects("File"),
    run: (ctx, p) => {
      const rows = activeFiles(ctx.list).sort((a, b) => lastTouched(b) - lastTouched(a) || byString("fileId")(a, b));
      return typeof p.limit === "number" ? rows.slice(0, p.limit) : rows;
    },
  },
  {
    apiName: "starredFiles",
    displayName: "Starred",
    description: "Active starred files, sorted by name.",
    parameters: {},
    output: qObjects("File"),
    run: (ctx) => activeFiles(ctx.list).filter((f) => f.isStarred === true).sort(byString("fileName")),
  },
  {
    apiName: "trashedFiles",
    displayName: "Trash",
    description: "Files in the trash, most recently trashed first.",
    parameters: {},
    output: qObjects("File"),
    run: (ctx) => ctx.list("File").filter((f) => f.lifecycleState === "trashed").sort((a, b) => byTimeDesc("trashedAt")(a, b) || byString("fileId")(a, b)),
  },
  {
    apiName: "searchFiles",
    displayName: "Search",
    description: "Active files whose name contains the text (case-insensitive) and whose MIME type starts with the prefix (e.g. image/). Both are optional.",
    parameters: {
      nameContains: { dataType: qStr(), required: false, description: "Text the name contains" },
      mimeTypePrefix: { dataType: qStr(), required: false, description: "MIME type prefix" },
    },
    output: qObjects("File"),
    run: (ctx, p) => {
      const needle = typeof p.nameContains === "string" ? p.nameContains.toLowerCase() : "";
      const prefix = typeof p.mimeTypePrefix === "string" ? p.mimeTypePrefix : "";
      return activeFiles(ctx.list)
        .filter((f) => String(f.fileName).toLowerCase().includes(needle) && String(f.mimeType).startsWith(prefix))
        .sort(byString("fileName"));
    },
  },
  {
    apiName: "fileRevisions",
    displayName: "Version History",
    description: "Revisions of a file, newest first.",
    parameters: { fileId: { dataType: qStr(), required: true, description: "File" } },
    output: qObjects("Revision"),
    run: (ctx, p) => ctx.list("Revision").filter((r) => r.fileId === p.fileId).sort((a, b) => Number(b.revisionNumber) - Number(a.revisionNumber)),
  },
  {
    apiName: "openComments",
    displayName: "Open Comments",
    description: "Open comments on a file, oldest first.",
    parameters: { fileId: { dataType: qStr(), required: true, description: "File" } },
    output: qObjects("Comment"),
    run: (ctx, p) =>
      ctx
        .list("Comment")
        .filter((c) => c.fileId === p.fileId && c.commentState === "open")
        .sort((a, b) => Date.parse(String(a.postedAt)) - Date.parse(String(b.postedAt)) || byString("commentId")(a, b)),
  },
];
