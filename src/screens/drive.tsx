// The Drive lists: ホーム (recent + search), マイドライブ (folders and shared
// drives), 共有アイテム, スター付き and ゴミ箱, plus one folder's contents.
import {
  addSharedSpaceMember,
  createFolder,
  createSharedSpace,
  File,
  Folder,
  Permission,
  filesInFolder,
  recentFiles,
  renameFolder,
  restoreFile,
  restoreFolder,
  searchFiles,
  SharedSpace,
  sharedWithMe,
  shareFolder,
  starredFiles,
  subfolders,
  trashedFiles,
  trashFolder,
  deleteFile,
  uploadFile,
} from "@app/osdk";
import { useObservableClient, useOsdkObject, useOsdkObjects } from "@osdk/react";
import { useState } from "react";
import { shareEnd } from "../../osdk/share-term.mts";
import { useDriveKeep } from "../osdk/driveKeep";
import type { LocalOntologyEngine } from "../osdk/localOntologyEngine";
import { isValidPrimaryKey, openObjectMessage } from "../osdk/openObject";
import { importOtegamiAttachment, type ImportHandoffResult } from "../osdk/otegamiHandoff";
import { openEncryptedShareLink, parseShareFragment, useShareLinkStore, type ShareLinkOpenResult } from "../osdk/shareLink";
import { useFunctionObjects } from "../osdk/useFunctionObjects";
import { AppBar, Button, Chip, Confirm, Dialog, Empty, Field, Loading, TextPrompt, formatBytes, formatDateTime, newId, nowIso, useAction, useApp } from "../ui/kit";
import { PermissionList } from "./permissions";
import { ContentDialog, FileList, FolderList, OWNER, ShareDialog, useSealContent, type FileObj, type FolderObj } from "./common";

export type Nav =
  | { kind: "file"; fileId: string }
  | { kind: "folder"; folderId: string }
  | { kind: "space"; sharedSpaceId: string };

const KINDS: ReadonlyArray<readonly [string, string]> = [
  ["", "すべて"],
  ["application/pdf", "PDF"],
  ["image/", "画像"],
  ["text/", "テキスト"],
  ["video/", "動画"],
];

export function HomeScreen({ go }: { go: (n: Nav) => void }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const searching = Boolean(q.trim() || kind);
  const recent = useFunctionObjects(recentFiles, File, { params: { limit: 20 }, dependsOn: [File] });
  const found = useFunctionObjects(searchFiles, File, {
    // Empty text means "any"; the engine leaves empty parameters out.
    params: { nameContains: q.trim(), mimeTypePrefix: kind },
    dependsOn: [File],
    enabled: searching,
  });
  const files = (searching ? found.data : recent.data) as FileObj[] | undefined;
  return (
    <>
      <AppBar title="Awai Drive" />
      <main className="app-main">
        <form role="search" className="toolbar" onSubmit={(e) => e.preventDefault()}>
          <Field label="ドライブで検索">{(id) => <input id={id} type="search" value={q} maxLength={160} onChange={(e) => setQ(e.target.value)} />}</Field>
        </form>
        <div className="chips" role="group" aria-label="種類">
          {KINDS.map(([v, label]) => (
            <Chip key={v} selected={kind === v} onClick={() => setKind(v)}>
              {label}
            </Chip>
          ))}
        </div>
        <h2 className="section-title">{searching ? "検索結果" : "最近使ったファイル"}</h2>
        {!files && (recent.isLoading || found.isLoading) ? <Loading what="ファイル" /> : null}
        <FileList
          files={files}
          onOpen={(f) => go({ kind: "file", fileId: f.fileId })}
          empty={searching ? "見つかりませんでした。" : "最近使ったファイルはありません。"}
          meta={searching ? undefined : (f) => `${formatDateTime(f.lastViewedAt ?? f.modifiedAt)} に使用`}
        />
      </main>
    </>
  );
}

export function MyDriveScreen({ go, engine }: { go: (n: Nav) => void; engine?: LocalOntologyEngine }) {
  const { data: folders, isLoading } = useOsdkObjects(Folder, { where: { lifecycleState: "active", ownerPersonId: OWNER }, orderBy: { folderName: "asc" } });
  const { data: spaces } = useOsdkObjects(SharedSpace, { where: { lifecycleState: "active" }, orderBy: { spaceName: "asc" } });
  const top = (folders ?? []).filter((f) => !f.parentFolderId && !f.sharedSpaceId) as FolderObj[];
  const [adding, setAdding] = useState<"folder" | "space" | "otegami" | null>(null);
  const addFolder = useAction(createFolder);
  const addSpace = useAction(createSharedSpace);
  return (
    <>
      <AppBar
        title="マイドライブ"
        actions={
          <button type="button" className="icon-button" aria-label="フォルダを作成" onClick={() => setAdding("folder")}>
            ＋
          </button>
        }
      />
      <main className="app-main">
        {engine ? (
          <div className="toolbar">
            <Button kind="text" onClick={() => setAdding("otegami")}>おてがみ添付を取り込む</Button>
          </div>
        ) : null}
        {isLoading && !folders ? <Loading what="フォルダ" /> : null}
        {folders && top.length === 0 ? <Empty>フォルダはまだありません。右上の＋で作れます。</Empty> : null}
        <FolderList folders={top} onOpen={(f) => go({ kind: "folder", folderId: f.folderId })} />
        <div className="section-head">
          <h2 className="section-title">共有ドライブ</h2>
          <Button kind="text" onClick={() => setAdding("space")}>共有ドライブを作成</Button>
        </div>
        {spaces && spaces.length === 0 ? <Empty>共有ドライブはありません。</Empty> : null}
        <ul className="row-list" aria-label="共有ドライブ">
          {(spaces ?? []).map((s) => (
            <li className="row" key={s.sharedSpaceId}>
              <span className="row__icon" aria-hidden="true">👥</span>
              <button type="button" className="row__main" onClick={() => go({ kind: "space", sharedSpaceId: s.sharedSpaceId })}>
                <span className="row__title">{s.spaceName}</span>
                <span className="row__meta">共有ドライブ</span>
              </button>
            </li>
          ))}
        </ul>
      </main>
      {adding === "folder" ? (
        <TextPrompt title="新しいフォルダ" label="フォルダ名" submitLabel="作成" onClose={() => setAdding(null)} onSubmit={(name) => addFolder.run({ folderId: newId("fld"), folderName: name, ownerPersonId: OWNER }, "フォルダを作成しました")} />
      ) : null}
      {adding === "space" ? (
        <TextPrompt title="新しい共有ドライブ" label="共有ドライブ名" submitLabel="作成" onClose={() => setAdding(null)} onSubmit={(name) => addSpace.run({ sharedSpaceId: newId("space"), spaceName: name }, "共有ドライブを作成しました")} />
      ) : null}
      {adding === "otegami" && engine ? <OtegamiImportDialog engine={engine} onClose={() => setAdding(null)} /> : null}
    </>
  );
}

function OtegamiImportDialog({ engine, onClose }: { engine: LocalOntologyEngine; onClose: () => void }) {
  const keep = useDriveKeep();
  const observable = useObservableClient();
  const { notify } = useApp();
  const [raw, setRaw] = useState("");
  const [result, setResult] = useState<ImportHandoffResult | null>(null);
  const [busy, setBusy] = useState(false);

  const runImport = async () => {
    setBusy(true);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      setResult({
        ok: false,
        code: "invalid-schema",
        audit: {
          schema: "awai.handoff.otegami-to-hozon.attachment.v1",
          status: "rejected",
          code: "invalid-schema",
          mimeType: "unknown",
          byteSize: -1,
          sha256Prefix: "invalid",
          sourceMessageIdDigest: "invalid",
          contentKind: "metadata-only",
        },
      });
      setBusy(false);
      return;
    }
    const outcome = await importOtegamiAttachment({ handoff: parsed, engine, keep, ownerPersonId: OWNER });
    setResult(outcome);
    if (outcome.ok) {
      await observable.invalidateAll?.();
      notify("おてがみ添付ファイルを取り込みました");
    }
    setBusy(false);
  };

  return (
    <Dialog
      title="おてがみ添付を取り込む"
      onClose={onClose}
      footer={
        <>
          <Button kind="text" onClick={onClose}>閉じる</Button>
          <Button kind="primary" disabled={!raw.trim() || busy} aria-busy={busy} onClick={() => void runImport()}>取り込む</Button>
        </>
      }
    >
      <p className="awai-caption">Otegami からの添付連携 JSON（awai.handoff.otegami-to-hozon.attachment.v1）を検証して保存します。本文や件名などの平文メール情報は拒否されます。</p>
      <Field label="添付連携 JSON">{(id) => <textarea id={id} rows={7} value={raw} onChange={(e) => { setRaw(e.target.value); setResult(null); }} />}</Field>
      {result ? (
        result.ok ? (
          <div role="status" className="banner" data-otegami-import="ok">
            <p><strong>取り込みました</strong></p>
            <p className="awai-caption">保存先: {result.folderId} · {result.audit.mimeType} · {formatBytes(result.audit.byteSize)} · SHA-256 {result.audit.sha256Prefix}…</p>
          </div>
        ) : (
          <div role="alert" className="banner banner--error" data-otegami-import={result.code}>
            <p><strong>取り込みを拒否しました（{result.code}）</strong></p>
          </div>
        )
      ) : null}
    </Dialog>
  );
}

/** Upload into a folder: seal a record of the content, then add the file. */
function UploadDialog({ folder, onClose }: { folder: FolderObj; onClose: () => void }) {
  const seal = useSealContent();
  const upload = useAction(uploadFile);
  return (
    <ContentDialog
      title={`「${folder.folderName}」にアップロード`}
      askName
      onClose={onClose}
      onContent={async (name, bytes, mimeType) => {
        const sealed = await seal(bytes, mimeType);
        if (!sealed) return false;
        return upload.run(
          {
            fileId: newId("fil"),
            fileName: name,
            mimeType,
            sizeBytes: sealed.sizeBytes,
            contentSha256: sealed.contentSha256,
            folderId: folder.folderId,
            ...(folder.sharedSpaceId ? { sharedSpaceId: folder.sharedSpaceId } : {}),
            ownerPersonId: OWNER,
            encryptedRecordId: sealed.encryptedRecordId,
            modifiedAt: nowIso(),
          },
          "アップロードしました",
        );
      }}
    />
  );
}

export function FolderScreen({ folderId, go, onBack }: { folderId: string; go: (n: Nav) => void; onBack: () => void }) {
  const validKey = isValidPrimaryKey(folderId);
  const { object: folder, isLoading } = useOsdkObject(Folder, folderId);
  const files = useFunctionObjects(filesInFolder, File, { params: { folderId }, dependsOn: [File] });
  const subs = useFunctionObjects(subfolders, Folder, { params: { folderId }, dependsOn: [Folder] });
  const [dialog, setDialog] = useState<"upload" | "folder" | "rename" | "share" | "trash" | null>(null);
  const add = useAction(createFolder);
  const rename = useAction(renameFolder);
  const trash = useAction(trashFolder);
  const share = useAction(shareFolder);
  if (!validKey) {
    return (
      <>
        <AppBar title="フォルダ" onBack={onBack} />
        <main className="app-main">
          <div role="alert" className="banner banner--error" data-open-object-error="malformed-folder-id">
            {openObjectMessage("malformed-folder-id")}
          </div>
        </main>
      </>
    );
  }
  if (!folder) {
    return (
      <>
        <AppBar title="フォルダ" onBack={onBack} />
        <main className="app-main">
          {isLoading ? (
            <Loading what="フォルダ" />
          ) : (
            <div role="alert" className="banner banner--error" data-open-object-error="folder-not-found">
              {openObjectMessage("folder-not-found")}
            </div>
          )}
        </main>
      </>
    );
  }
  if (folder.lifecycleState !== "active") {
    const code = folder.lifecycleState === "trashed" ? "folder-trashed" : "folder-not-found";
    return (
      <>
        <AppBar title="フォルダ" onBack={onBack} />
        <main className="app-main">
          <div role="alert" className="banner banner--error" data-open-object-error={code}>
            {openObjectMessage(code)}
          </div>
        </main>
      </>
    );
  }
  const f = folder as FolderObj;
  const mine = f.ownerPersonId === OWNER;
  return (
    <>
      <AppBar
        title={f.folderName ?? "フォルダ"}
        onBack={onBack}
        actions={
          <button type="button" className="icon-button" aria-label="アップロード" onClick={() => setDialog("upload")}>
            ⇪
          </button>
        }
      />
      <main className="app-main">
        <div className="toolbar">
          <Button kind="text" onClick={() => setDialog("folder")}>新しいフォルダ</Button>
          <Button kind="text" onClick={() => setDialog("rename")}>名前を変更</Button>
          {mine ? <Button kind="text" onClick={() => setDialog("share")}>共有</Button> : null}
          {mine ? <Button kind="text" onClick={() => setDialog("trash")}>ゴミ箱に移動</Button> : null}
        </div>
        {files.isLoading && !files.data ? <Loading what="ファイル" /> : null}
        <FolderList folders={subs.data as FolderObj[] | undefined} onOpen={(s) => go({ kind: "folder", folderId: s.folderId })} />
        <FileList files={files.data as FileObj[] | undefined} onOpen={(x) => go({ kind: "file", fileId: x.fileId })} empty={subs.data?.length ? "このフォルダにファイルはありません。" : "このフォルダは空です。"} />
      </main>
      {dialog === "upload" ? <UploadDialog folder={f} onClose={() => setDialog(null)} /> : null}
      {dialog === "folder" ? (
        <TextPrompt
          title="新しいフォルダ"
          label="フォルダ名"
          submitLabel="作成"
          onClose={() => setDialog(null)}
          onSubmit={(name) => add.run({ folderId: newId("fld"), folderName: name, parentFolderId: f.folderId, ...(f.sharedSpaceId ? { sharedSpaceId: f.sharedSpaceId } : {}), ownerPersonId: OWNER }, "フォルダを作成しました")}
        />
      ) : null}
      {dialog === "rename" ? (
        <TextPrompt title="フォルダ名を変更" label="フォルダ名" initial={f.folderName} submitLabel="変更" onClose={() => setDialog(null)} onSubmit={(name) => rename.run({ objectToModifyParameter: f.folderId, folderName: name }, "名前を変更しました")} />
      ) : null}
      {dialog === "share" ? (
        <ShareDialog
          title="フォルダを共有"
          actionApiName="share-folder"
          what={`フォルダ「${f.folderName}」`}
          roles={["reader", "commenter", "writer"]}
          onClose={() => setDialog(null)}
          onShare={(c, receipt, days) => share.run({ permissionId: newId("perm"), folderId: f.folderId, grantedAt: nowIso(), ...c, expiresAt: shareEnd(nowIso(), days), ...receipt }, "共有しました")}
        />
      ) : null}
      {dialog === "trash" ? (
        <Confirm
          title="フォルダをゴミ箱に移動"
          confirmLabel="ゴミ箱に移動"
          destructive
          body={<>「{f.folderName}」をゴミ箱に移動します。あとで元に戻せます。</>}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const ok = await trash.run({ objectToModifyParameter: f.folderId, lifecycleState: "trashed", trashedAt: nowIso() }, "ゴミ箱に移動しました");
            if (ok) onBack();
            return ok;
          }}
        />
      ) : null}
    </>
  );
}

export function SharedScreen({ go }: { go: (n: Nav) => void }) {
  const shared = useFunctionObjects(sharedWithMe, File, { params: { personId: OWNER }, dependsOn: [File] });
  const [verifyOpen, setVerifyOpen] = useState(false);
  return (
    <>
      <AppBar title="共有アイテム" />
      <main className="app-main">
        <div className="toolbar">
          <Button kind="text" onClick={() => setVerifyOpen(true)}>共有リンクを検証・開く</Button>
        </div>
        {shared.isLoading && !shared.data ? <Loading what="ファイル" /> : null}
        <FileList files={shared.data as FileObj[] | undefined} onOpen={(f) => go({ kind: "file", fileId: f.fileId })} empty="共有されたファイルはありません。" />
      </main>
      {verifyOpen ? <VerifyShareLinkDialog onClose={() => setVerifyOpen(false)} /> : null}
    </>
  );
}

function VerifyShareLinkDialog({ onClose }: { onClose: () => void }) {
  const store = useShareLinkStore();
  const { data: permissions } = useOsdkObjects(Permission, {});
  const [urlInput, setUrlInput] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [result, setResult] = useState<ShareLinkOpenResult | null>(null);

  const runCheck = async () => {
    const parsed = parseShareFragment(urlInput);
    if (!parsed) {
      setResult({ ok: false, code: "malformed-envelope" });
      return;
    }
    const envelope = store.get(parsed.permissionId);
    const livePermission = permissions?.find((p) => p.permissionId === parsed.permissionId);
    const outcome = await openEncryptedShareLink(envelope, {
      now: nowIso(),
      permissionState: livePermission ? String(livePermission.permissionState) : undefined,
      fragmentKey: parsed.fragmentKey,
      passphrase,
    });
    setResult(outcome);
  };

  return (
    <Dialog
      title="共有リンクを検証・開く"
      onClose={onClose}
      footer={
        <>
          <Button kind="text" onClick={onClose}>閉じる</Button>
          <Button kind="primary" disabled={!urlInput.trim()} onClick={() => void runCheck()}>検証して開く</Button>
        </>
      }
    >
      <Field label="共有 URL またはフラグメント">{(id) => <input id={id} value={urlInput} onChange={(e) => { setUrlInput(e.target.value); setResult(null); }} />}</Field>
      <Field label="パスフレーズ（必要な場合）">{(id) => <input id={id} type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />}</Field>
      {result ? (
        result.ok ? (
          <div role="status" className="banner" data-share-verify="ok">
            <p><strong>{result.fileName}</strong></p>
            <p className="awai-caption">{result.mimeType} · {formatBytes(result.sizeBytes)} · SHA-256 {result.contentSha256.slice(0, 16)}…</p>
          </div>
        ) : (
          <div role="alert" className="banner banner--error" data-share-verify={result.code}>
            <p><strong>共有リンクを開けませんでした（{result.code}）</strong></p>
          </div>
        )
      ) : null}
    </Dialog>
  );
}

export function StarredScreen({ go }: { go: (n: Nav) => void }) {
  const starred = useFunctionObjects(starredFiles, File, { params: undefined, dependsOn: [File] });
  return (
    <>
      <AppBar title="スター付き" />
      <main className="app-main">
        {starred.isLoading && !starred.data ? <Loading what="ファイル" /> : null}
        <FileList files={starred.data as FileObj[] | undefined} onOpen={(f) => go({ kind: "file", fileId: f.fileId })} empty="スター付きのファイルはありません。ファイルを開いて☆を押すと、ここに表示されます。" />
      </main>
    </>
  );
}

export function TrashScreen() {
  const trashed = useFunctionObjects(trashedFiles, File, { params: undefined, dependsOn: [File] });
  const { data: folders } = useOsdkObjects(Folder, { where: { lifecycleState: "trashed" }, orderBy: { folderName: "asc" } });
  const restore = useAction(restoreFile);
  const restoreF = useAction(restoreFolder);
  const remove = useAction(deleteFile);
  const [deleting, setDeleting] = useState<FileObj | null>(null);
  return (
    <>
      <AppBar title="ゴミ箱" />
      <main className="app-main">
        <p className="awai-muted awai-caption">ゴミ箱のファイルは元に戻せます。完全に削除すると戻せません。</p>
        {trashed.isLoading && !trashed.data ? <Loading what="ファイル" /> : null}
        <FileList
          files={trashed.data as FileObj[] | undefined}
          empty="ゴミ箱は空です。"
          meta={(f) => `${formatDateTime(f.trashedAt)} に削除`}
          actions={(f) => (
            <>
              <button type="button" className="small-button" onClick={() => restore.run({ objectToModifyParameter: f.fileId, lifecycleState: "active" }, "元に戻しました")}>
                元に戻す
              </button>
              <button type="button" className="small-button small-button--danger" onClick={() => setDeleting(f)}>
                完全に削除
              </button>
            </>
          )}
        />
        {folders && folders.length > 0 ? (
          <>
            <h2 className="section-title">フォルダ</h2>
            <ul className="row-list" aria-label="ゴミ箱のフォルダ">
              {folders.map((f) => (
                <li className="row" key={f.folderId}>
                  <span className="row__icon" aria-hidden="true">📁</span>
                  <span className="row__main">
                    <span className="row__title">{f.folderName}</span>
                    <span className="row__meta">{formatDateTime(f.trashedAt)} に削除</span>
                  </span>
                  <span className="row__actions">
                    <button type="button" className="small-button" onClick={() => restoreF.run({ objectToModifyParameter: f.folderId, lifecycleState: "active" }, "元に戻しました")}>
                      元に戻す
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </main>
      {deleting ? (
        <Confirm title="完全に削除" confirmLabel="完全に削除" destructive body={<>「{deleting.fileName}」を完全に削除します。元に戻せません。</>} onClose={() => setDeleting(null)} onConfirm={() => remove.run({ objectToDeleteParameter: deleting.fileId }, "完全に削除しました")} />
      ) : null}
    </>
  );
}

export function SpaceScreen({ sharedSpaceId, go, onBack }: { sharedSpaceId: string; go: (n: Nav) => void; onBack: () => void }) {
  const { object: space } = useOsdkObject(SharedSpace, sharedSpaceId);
  const { data: folders } = useOsdkObjects(Folder, { where: { lifecycleState: "active", sharedSpaceId }, orderBy: { folderName: "asc" } });
  const [dialog, setDialog] = useState<"folder" | "member" | null>(null);
  const add = useAction(createFolder);
  const top = (folders ?? []).filter((f) => !f.parentFolderId) as FolderObj[];
  return (
    <>
      <AppBar title={space?.spaceName ?? "共有ドライブ"} onBack={onBack} />
      <main className="app-main">
        <div className="toolbar">
          <Button kind="text" onClick={() => setDialog("folder")}>新しいフォルダ</Button>
          <Button kind="text" onClick={() => setDialog("member")}>メンバーを追加</Button>
        </div>
        {folders && top.length === 0 ? <Empty>この共有ドライブにフォルダはありません。</Empty> : null}
        <FolderList folders={top} onOpen={(f) => go({ kind: "folder", folderId: f.folderId })} />
        <h2 className="section-title">メンバー</h2>
        <MemberList sharedSpaceId={sharedSpaceId} />
      </main>
      {dialog === "folder" ? (
        <TextPrompt title="新しいフォルダ" label="フォルダ名" submitLabel="作成" onClose={() => setDialog(null)} onSubmit={(name) => add.run({ folderId: newId("fld"), folderName: name, sharedSpaceId, ownerPersonId: OWNER }, "フォルダを作成しました")} />
      ) : null}
      {dialog === "member" ? <AddMemberDialog sharedSpaceId={sharedSpaceId} name={space?.spaceName ?? ""} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function MemberList({ sharedSpaceId }: { sharedSpaceId: string }) {
  return <PermissionList where={{ sharedSpaceId }} roles={["reader", "commenter", "writer", "manager"]} empty="メンバーはまだいません。" />;
}

function AddMemberDialog({ sharedSpaceId, name, onClose }: { sharedSpaceId: string; name: string; onClose: () => void }) {
  const add = useAction(addSharedSpaceMember);
  return (
    <ShareDialog
      title="メンバーを追加"
      actionApiName="add-shared-space-member"
      what={`共有ドライブ「${name}」`}
      roles={["reader", "commenter", "writer", "manager"]}
      allowLink={false}
      onClose={onClose}
      onShare={(c, receipt) => add.run({ permissionId: newId("perm"), sharedSpaceId, grantedAt: nowIso(), ...c, granteePersonId: c.granteePersonId ?? "", ...receipt }, "メンバーを追加しました")}
    />
  );
}
