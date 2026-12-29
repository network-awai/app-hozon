// One file: details, star, rename, move, share, versions and comments.
import {
  addComment,
  Comment,
  deleteComment,
  fileRevisions,
  File,
  moveFile,
  openComments,
  renameFile,
  resolveComment,
  restoreRevision,
  Revision,
  shareFile,
  starFile,
  trashFile,
  uploadRevision,
  viewFile,
} from "@app/osdk";
import { useOsdkObject, useOsdkObjects } from "@osdk/react";
import { useEffect, useRef, useState } from "react";
import { shareEnd } from "../../osdk/share-term.mts";
import { isValidPrimaryKey, openObjectMessage } from "../osdk/openObject";
import { useFunctionObjects } from "../osdk/useFunctionObjects";
import { useDriveKeep } from "../osdk/driveKeep";
import { createEncryptedShareLink, inspectShareLink, useShareLinkStore, type ShareLinkCreateResult } from "../osdk/shareLink";
import { AppBar, Button, Chip, Confirm, Empty, Field, Loading, TextPrompt, formatBytes, formatDateTime, newId, nowIso, useAction, useApp, useOpenInApp } from "../ui/kit";
import { ContentDialog, FolderPicker, OWNER, ShareDialog, fileIcon, useSealContent, type FileObj } from "./common";
import { PermissionList } from "./permissions";

type Dialogs = "rename" | "move" | "share" | "trash" | "version" | null;

export function FileScreen({ fileId, onBack }: { fileId: string; onBack: () => void }) {
  const validKey = isValidPrimaryKey(fileId);
  const { object, isLoading } = useOsdkObject(File, fileId);
  const view = useAction(viewFile);
  const star = useAction(starFile);
  const rename = useAction(renameFile);
  const move = useAction(moveFile);
  const share = useAction(shareFile);
  const trash = useAction(trashFile);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [latestShareLink, setLatestShareLink] = useState<ShareLinkCreateResult | null>(null);
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const viewed = useRef(false);
  const openInApp = useOpenInApp();
  const keep = useDriveKeep();
  const shareStore = useShareLinkStore();
  const { notify } = useApp();

  // Opening a file is a view: it moves the file up in ホーム's recent list.
  useEffect(() => {
    if (!validKey || !object || viewed.current || object.lifecycleState !== "active") return;
    viewed.current = true;
    void view.run({ objectToModifyParameter: fileId, lastViewedAt: nowIso() });
  }, [validKey, object, fileId, view]);

  if (!validKey) {
    return (
      <>
        <AppBar title="ファイル" onBack={onBack} />
        <main className="app-main">
          <div role="alert" className="banner banner--error" data-open-object-error="malformed-file-id">
            {openObjectMessage("malformed-file-id")}
          </div>
        </main>
      </>
    );
  }
  if (!object) {
    return (
      <>
        <AppBar title="ファイル" onBack={onBack} />
        <main className="app-main">
          {isLoading ? (
            <Loading what="ファイル" />
          ) : (
            <div role="alert" className="banner banner--error" data-open-object-error="file-not-found">
              {openObjectMessage("file-not-found")}
            </div>
          )}
        </main>
      </>
    );
  }
  if (object.lifecycleState !== "active") {
    const code = object.lifecycleState === "trashed" ? "file-trashed" : "file-not-found";
    return (
      <>
        <AppBar title="ファイル" onBack={onBack} />
        <main className="app-main">
          <div role="alert" className="banner banner--error" data-open-object-error={code}>
            {openObjectMessage(code)}
          </div>
        </main>
      </>
    );
  }
  const f = object as FileObj;
  const mine = f.ownerPersonId === OWNER;
  const active = f.lifecycleState === "active";
  return (
    <>
      <AppBar
        title={f.fileName ?? "ファイル"}
        onBack={onBack}
        actions={
          active ? (
            <button
              type="button"
              className="icon-button"
              aria-pressed={Boolean(f.isStarred)}
              aria-label={f.isStarred ? "スターを外す" : "スターを付ける"}
              onClick={() => star.run({ objectToModifyParameter: fileId, isStarred: !f.isStarred }, f.isStarred ? "スターを外しました" : "スターを付けました")}
            >
              {f.isStarred ? "★" : "☆"}
            </button>
          ) : null
        }
      />
      <main className="app-main section-stack">
        <section aria-label="詳細" className="detail">
          <span className="detail__icon" aria-hidden="true">{fileIcon(f.mimeType)}</span>
          <dl className="facts">
            <dt>種類</dt>
            <dd>{f.mimeType}</dd>
            <dt>サイズ</dt>
            <dd>{formatBytes(f.sizeBytes)}</dd>
            <dt>更新</dt>
            <dd>{formatDateTime(f.modifiedAt)}</dd>
            <dt>持ち主</dt>
            <dd>
              {mine ? (
                "自分"
              ) : (
                <button type="button" className="link-button" onClick={() => openInApp("renrakusaki", { objectType: "Person", primaryKey: String(f.ownerPersonId) })}>
                  {f.ownerPersonId}（連絡先で開く）
                </button>
              )}
            </dd>
            <dt>状態</dt>
            <dd>{active ? "この端末に保存" : "ゴミ箱"}</dd>
            <dt>暗号化</dt>
            <dd>{keep?.mode === "web-crypto-vault" ? "AES-256-GCM（ブラウザ暗号化保管庫）" : keep?.mode === "android-drive-store" ? "Android DriveStore" : "レコードのみ（ローカル）"}</dd>
            {f.contentSha256 ? (
              <>
                <dt>SHA-256</dt>
                <dd className="mono-break">{String(f.contentSha256).slice(0, 16)}…</dd>
              </>
            ) : null}
          </dl>
        </section>
        {active ? (
          <div className="toolbar">
            <Button kind="text" onClick={() => setDialog("rename")}>名前を変更</Button>
            <Button kind="text" onClick={() => setDialog("move")}>移動</Button>
            {mine ? <Button kind="text" onClick={() => setDialog("share")}>共有</Button> : null}
            {f.mimeType?.startsWith("image/") ? (
              <Button kind="text" onClick={() => openInApp("shashin", { objectType: "File", primaryKey: f.fileId })}>写真で開く</Button>
            ) : null}
            <Button kind="text" onClick={() => openInApp("fairu", { objectType: "File", primaryKey: f.fileId })}>ファイルで開く</Button>
            {mine ? <Button kind="text" onClick={() => setDialog("trash")}>ゴミ箱に移動</Button> : null}
          </div>
        ) : null}
        {active ? <Content file={f} /> : null}
        {mine ? (
          <section aria-labelledby="h-access">
            <h2 id="h-access" className="section-title">アクセスできる人</h2>
            <PermissionList
              where={{ fileId }}
              roles={["reader", "commenter", "writer"]}
              empty="まだ誰とも共有していません。"
              onRevoked={(pid) => {
                shareStore.revoke(pid, nowIso());
                if (latestShareLink?.envelope.permissionId === pid) {
                  setLatestShareLink(null);
                  setVerifyMessage(null);
                }
              }}
            />
            {latestShareLink ? (
              <div className="banner share-link-card" role="status" data-share-policy={latestShareLink.envelope.policy}>
                <p><strong>暗号化共有リンクを作成しました</strong></p>
                <p className="awai-caption">
                  保護方式: {latestShareLink.envelope.policy === "fragment-key" ? "URL フラグメント鍵（サーバ非送信）" : "パスフレーズ保護"}
                  {" · "}期限: {formatDateTime(latestShareLink.envelope.expiresAt)}
                  {latestShareLink.envelope.metadataOnly ? " · メタデータのみ" : ""}
                </p>
                <Field label="共有 URL">{(id) => <input id={id} readOnly value={latestShareLink.shareUrl} />}</Field>
                <p className="awai-caption mono-break">暗号文 SHA-256: {latestShareLink.envelope.ciphertextSha256.slice(0, 16)}…</p>
                <div className="row__actions">
                  <Button
                    kind="text"
                    onClick={() => {
                      void navigator.clipboard?.writeText(latestShareLink.shareUrl).then(() => notify("共有 URL をコピーしました"), () => notify("コピーできませんでした", "error"));
                    }}
                  >
                    リンクをコピー
                  </Button>
                  <Button
                    kind="text"
                    onClick={() => {
                      const stored = shareStore.get(latestShareLink.envelope.permissionId);
                      const checked = inspectShareLink(stored, { now: nowIso() });
                      setVerifyMessage(checked.ok ? "有効（期限内・改ざんなし）" : `無効（${checked.code}）`);
                    }}
                  >
                    リンクを検証
                  </Button>
                </div>
                {verifyMessage ? <p className="awai-caption">{verifyMessage}</p> : null}
              </div>
            ) : null}
          </section>
        ) : null}
        <Versions file={f} onNew={() => setDialog("version")} />
        <Comments file={f} />
      </main>
      {dialog === "rename" ? (
        <TextPrompt title="名前を変更" label="ファイル名" initial={f.fileName} submitLabel="変更" onClose={() => setDialog(null)} onSubmit={(name) => rename.run({ objectToModifyParameter: fileId, fileName: name }, "名前を変更しました")} />
      ) : null}
      {dialog === "move" ? (
        <FolderPicker sharedSpaceId={f.sharedSpaceId} exclude={f.folderId} onClose={() => setDialog(null)} onPick={(dest) => move.run({ objectToModifyParameter: fileId, folderId: dest.folderId }, `「${dest.folderName}」に移動しました`)} />
      ) : null}
      {dialog === "share" ? (
        <ShareDialog
          title="ファイルを共有"
          actionApiName="share-file"
          what={`「${f.fileName}」`}
          roles={["reader", "commenter", "writer"]}
          onClose={() => setDialog(null)}
          onShare={async (c, receipt, days, linkPolicy) => {
            const permissionId = newId("perm");
            const grantedAt = nowIso();
            const expiresAt = shareEnd(grantedAt, days);
            const ok = await share.run({ permissionId, fileId, grantedAt, ...c, expiresAt, ...receipt }, "共有しました");
            if (ok && c.granteeKind === "link") {
              try {
                const sha = String(f.contentSha256 ?? "");
                let bytes: Uint8Array | undefined;
                let metadataOnly = false;
                if (keep?.readBytes && sha) {
                  try {
                    bytes = await keep.readBytes(sha);
                  } catch {
                    metadataOnly = true;
                  }
                } else {
                  metadataOnly = true;
                }
                if (!bytes) {
                  bytes = new TextEncoder().encode(JSON.stringify({ fileId, fileName: f.fileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes, contentSha256: sha }));
                }
                const created = await createEncryptedShareLink({
                  permissionId,
                  fileId,
                  fileName: String(f.fileName ?? "file"),
                  mimeType: String(f.mimeType ?? "application/octet-stream"),
                  bytes,
                  contentSha256: sha,
                  role: c.role,
                  policy: linkPolicy?.mode ?? "fragment-key",
                  ...(linkPolicy?.passphrase ? { passphrase: linkPolicy.passphrase } : {}),
                  expiresAt,
                  now: grantedAt,
                  baseUrl: typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}` : "",
                  metadataOnly,
                });
                shareStore.save(created.envelope);
                setLatestShareLink(created);
                setVerifyMessage(null);
              } catch {
                notify("共有リンクの暗号化封筒を作成できませんでした", "error");
              }
            }
            return ok;
          }}
        />
      ) : null}
      {dialog === "trash" ? (
        <Confirm
          title="ゴミ箱に移動"
          confirmLabel="ゴミ箱に移動"
          destructive
          body={<>「{f.fileName}」をゴミ箱に移動します。あとで元に戻せます。</>}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const ok = await trash.run({ objectToModifyParameter: fileId, lifecycleState: "trashed", trashedAt: nowIso() }, "ゴミ箱に移動しました");
            if (ok) onBack();
            return ok;
          }}
        />
      ) : null}
      {dialog === "version" ? <NewVersionDialog file={f} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

/** The content itself: a short text is shown here, everything opens in another app. */
function Content({ file }: { file: FileObj }) {
  const keep = useDriveKeep();
  const { notify } = useApp();
  const [text, setText] = useState<string | null>(null);
  const sha256 = String(file.contentSha256 ?? "");
  const short = file.mimeType?.startsWith("text/") && Number(file.sizeBytes) <= 65536;
  useEffect(() => {
    let current = true;
    setText(null);
    if (keep && short) keep.text(sha256).then((t) => current && setText(t), () => undefined);
    return () => {
      current = false;
    };
  }, [keep, short, sha256]);
  if (!keep) return null;
  const open = () =>
    keep.open(sha256, String(file.fileName)).catch((error: unknown) => notify(/content-missing/.test(String(error)) ? "このファイルの内容は、この端末にありません。" : /integrity-mismatch/.test(String(error)) ? "暗号化データの整合性を確認できませんでした。" : "このファイルを開けませんでした。開けるアプリがあるか確かめてください。", "error"));
  const download = () =>
    keep.download?.(sha256, String(file.fileName), String(file.mimeType ?? "")).catch((error: unknown) => notify(/content-missing/.test(String(error)) ? "このファイルの内容は、このブラウザにありません。" : /integrity-mismatch/.test(String(error)) ? "暗号化データの整合性を確認できませんでした。" : "ダウンロードできませんでした。", "error"));
  return (
    <section aria-labelledby="h-content">
      <div className="section-head">
        <h2 id="h-content" className="section-title">内容</h2>
        {keep.download ? (
          <Button kind="text" onClick={() => void download()}>復号してダウンロード</Button>
        ) : (
          <Button kind="text" onClick={() => void open()}>ほかのアプリで開く</Button>
        )}
      </div>
      {text !== null ? <pre className="file-text">{text}</pre> : null}
    </section>
  );
}

function Versions({ file, onNew }: { file: FileObj; onNew: () => void }) {
  const revs = useFunctionObjects(fileRevisions, Revision, { params: { fileId: file.fileId }, dependsOn: [Revision] });
  const restore = useAction(restoreRevision);
  const list = revs.data ?? [];
  return (
    <section aria-labelledby="h-versions">
      <div className="section-head">
        <h2 id="h-versions" className="section-title">版の履歴</h2>
        {file.lifecycleState === "active" ? <Button kind="text" onClick={onNew}>新しい版をアップロード</Button> : null}
      </div>
      {revs.data && list.length === 0 ? <Empty>まだ版の記録はありません。</Empty> : null}
      <ul className="row-list" aria-label="版">
        {list.map((r) => {
          const current = r.revisionId === file.currentRevisionId;
          return (
            <li className="row" key={r.revisionId}>
              <span className="row__icon" aria-hidden="true">{current ? "●" : "○"}</span>
              <span className="row__main">
                <span className="row__title">
                  第{r.revisionNumber}版{current ? "（現在）" : ""}
                </span>
                <span className="row__meta">
                  {formatDateTime(r.savedAt)} · {formatBytes(r.sizeBytes)}
                </span>
              </span>
              {!current && file.lifecycleState === "active" ? (
                <span className="row__actions">
                  <button type="button" className="small-button" onClick={() => restore.run({ objectToModifyParameter: file.fileId, currentRevisionId: r.revisionId }, `第${r.revisionNumber}版に戻しました`)}>
                    この版に戻す
                  </button>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function NewVersionDialog({ file, onClose }: { file: FileObj; onClose: () => void }) {
  const seal = useSealContent();
  const upload = useAction(uploadRevision);
  const { data: revs } = useOsdkObjects(Revision, { where: { fileId: file.fileId } });
  const [keep, setKeep] = useState(false);
  const next = Math.max(0, ...(revs ?? []).map((r) => Number(r.revisionNumber))) + 1;
  return (
    <ContentDialog
      title={`「${file.fileName}」の新しい版`}
      askName={false}
      onClose={onClose}
      onContent={async (_name, bytes, mimeType) => {
        const sealed = await seal(bytes, mimeType);
        if (!sealed) return false;
        return upload.run(
          {
            revisionId: newId("rev"),
            fileId: file.fileId,
            revisionNumber: next,
            sizeBytes: sealed.sizeBytes,
            contentSha256: sealed.contentSha256,
            encryptedRecordId: sealed.encryptedRecordId,
            authorPersonId: OWNER,
            savedAt: nowIso(),
            keepForever: keep,
          },
          `第${next}版を保存しました`,
        );
      }}
    >
      <label className="consent-check">
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
        <span>この版をずっと残す</span>
      </label>
    </ContentDialog>
  );
}

function Comments({ file }: { file: FileObj }) {
  const [showResolved, setShowResolved] = useState(false);
  const open = useFunctionObjects(openComments, Comment, { params: { fileId: file.fileId }, dependsOn: [Comment] });
  const all = useOsdkObjects(Comment, { where: { fileId: file.fileId }, orderBy: { postedAt: "asc" } });
  const add = useAction(addComment);
  const resolve = useAction(resolveComment);
  const remove = useAction(deleteComment);
  const [body, setBody] = useState("");
  const [anchor, setAnchor] = useState(true);
  const openInApp = useOpenInApp();
  const list = showResolved ? all.data : open.data;
  const post = async () => {
    const ok = await add.run(
      { commentId: newId("com"), fileId: file.fileId, authorPersonId: OWNER, body: body.trim(), postedAt: nowIso(), ...(anchor && file.currentRevisionId ? { anchorRevisionId: file.currentRevisionId } : {}) },
      "コメントしました",
    );
    if (ok) setBody("");
  };
  return (
    <section aria-labelledby="h-comments">
      <div className="section-head">
        <h2 id="h-comments" className="section-title">コメント</h2>
        <Chip selected={showResolved} onClick={() => setShowResolved((v) => !v)}>解決済みも表示</Chip>
      </div>
      {list && list.length === 0 ? <Empty>{showResolved ? "コメントはありません。" : "未解決のコメントはありません。"}</Empty> : null}
      <ul className="row-list" aria-label="コメント">
        {(list ?? []).map((c) => (
          <li className="row comment" key={c.commentId}>
            <span className="row__main">
              <span className="row__meta">
                {c.authorPersonId === OWNER ? (
                  "自分"
                ) : (
                  <button type="button" className="link-button" onClick={() => openInApp("renrakusaki", { objectType: "Person", primaryKey: String(c.authorPersonId) })}>
                    {c.authorPersonId}
                  </button>
                )}{" "}
                · {formatDateTime(c.postedAt)}
                {c.commentState === "resolved" ? " · 解決済み" : ""}
              </span>
              <span className="row__title comment__body">{c.body}</span>
            </span>
            <span className="row__actions">
              {c.commentState === "open" ? (
                <button type="button" className="small-button" onClick={() => resolve.run({ objectToModifyParameter: c.commentId, commentState: "resolved", resolvedAt: nowIso() }, "解決済みにしました")}>
                  解決
                </button>
              ) : null}
              {c.authorPersonId === OWNER ? (
                <button type="button" className="small-button small-button--danger" aria-label="コメントを削除" onClick={() => remove.run({ objectToDeleteParameter: c.commentId }, "コメントを削除しました")}>
                  削除
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {file.lifecycleState === "active" ? (
        <form
          className="comment-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (body.trim()) void post();
          }}
        >
          <Field label="コメントを追加">{(id) => <textarea id={id} rows={2} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
          {file.currentRevisionId ? (
            <label className="consent-check">
              <input type="checkbox" checked={anchor} onChange={(e) => setAnchor(e.target.checked)} />
              <span>今の版へのコメントにする</span>
            </label>
          ) : null}
          <Button kind="primary" type="submit" disabled={!body.trim() || add.pending}>
            投稿
          </Button>
        </form>
      ) : null}
    </section>
  );
}
