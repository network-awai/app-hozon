// Awai Drive (Google Drive counterpart) on the Drive Ontology SDK: home with
// recent files and search, My Drive and shared drives, shared with me,
// starred, trash, file details with versions and comments, and devices.
import { useObservableClient, useOsdkClient } from "@osdk/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { resolveOpenObject, type OpenObjectError } from "./osdk/openObject";
import { importOtegamiAttachment, isAllowedOtegamiOrigin, OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA } from "./osdk/otegamiHandoff";
import { loadSample } from "./osdk/sample";
import { ShareLinkStoreProvider } from "./osdk/shareLink";
import { carryOver, useDriveKeep } from "./osdk/driveKeep";
import type { RootProps } from "./osdk/startApp";
import { DevicesScreen } from "./screens/devices";
import { FolderScreen, HomeScreen, MyDriveScreen, SharedScreen, SpaceScreen, StarredScreen, TrashScreen, type Nav } from "./screens/drive";
import { FileScreen } from "./screens/file";
import { OWNER } from "./screens/common";
import { BottomNav, Confirm, useApp, type Tab } from "./ui/kit";
import { useStack } from "./ui/useStack";

type TabKey = "home" | "drive" | "shared" | "starred" | "trash" | "devices";
const TABS: readonly Tab<TabKey>[] = [
  { key: "home", label: "ホーム", icon: "⌂" },
  { key: "drive", label: "マイドライブ", icon: "📁" },
  { key: "shared", label: "共有", icon: "👥" },
  { key: "starred", label: "スター", icon: "★" },
  { key: "trash", label: "ゴミ箱", icon: "🗑" },
  { key: "devices", label: "端末", icon: "⚙" },
];

export const HOZON_REASONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/same shared space as its parent|Moving between shared spaces/, "共有ドライブをまたいで移動することはできません。"],
  [/sharedSpaceId must match/, "フォルダと同じ共有ドライブに保存してください。"],
  [/Only shared space members can be managers/, "管理者にできるのは共有ドライブのメンバーだけです。"],
  [/needs granteePersonId|link share has no/, "共有する相手を確認してください。"],
  [/active file still uses this record/, "使用中のファイルのデータは破棄できません。"],
  [/anchor revision belongs to another file|revision belongs to another file/, "別のファイルの版は選べません。"],
  [/revisionNumber must be/, "ほかの版が先に保存されました。もう一度お試しください。"],
  [/contentSha256 must be/, "ファイルの内容を確認できませんでした。"],
];

export function App({ engine, initialOpen, initialOpenError }: RootProps) {
  const [tab, setTab] = useState<TabKey>("home");
  const [initialResolution] = useState(() => resolveOpenObject(engine, initialOpen, initialOpenError));
  const stack = useStack<Nav>(initialResolution.status === "ok" ? [initialResolution.target] : []);
  const [openError, setOpenError] = useState<OpenObjectError | null>(
    initialResolution.status === "error" ? initialResolution.error : null,
  );
  const go = useCallback(
    (nav: Nav) => {
      setOpenError(null);
      stack.push(nav);
    },
    [stack.push],
  );
  const [empty, setEmpty] = useState(engine.isEmpty());
  const [pendingHandoff, setPendingHandoff] = useState<unknown | null>(null);
  const client = useOsdkClient();
  const observable = useObservableClient();
  const { notify } = useApp();
  useEffect(() => {
    if (engine.status.loadError) notify("保存データを読み込めませんでした。データは消さずに残しています。", "error");
  }, [engine, notify]);
  // Accept inbound Otegami -> Hozon attachment handoff only from allowlisted awai.network origins, with user confirmation.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onMessage = (event: MessageEvent) => {
      if (!isAllowedOtegamiOrigin(event.origin, window.location.origin)) return;
      const payload = event.data as { schema?: unknown } | null;
      if (payload?.schema === OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA) {
        setPendingHandoff(event.data);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  // Files that an earlier version saved, or that another app shared, appear here (AWAI-4697).
  const keep = useDriveKeep();
  const carrying = useRef(false);
  useEffect(() => {
    if (!keep || engine.status.loadError || carrying.current) return;
    carrying.current = true;
    const left = "以前のファイルの一部をまだ表示できません。元のファイルは残っています。次に開いたときに、もう一度試します。";
    carryOver(keep, engine, OWNER, () => {
      void observable.invalidateAll?.();
      setEmpty(engine.isEmpty());
    }).then((r) => r.left > 0 && notify(left, "error"), () => notify(left, "error"));
  }, [engine, keep, notify, observable]);

  const sample = async () => {
    await loadSample(client);
    await observable.invalidateAll?.();
    setEmpty(engine.isEmpty());
    notify("サンプルを入れました");
  };

  const top = stack.top;
  let screen;
  if (top?.kind === "file") screen = <FileScreen key={top.fileId} fileId={top.fileId} onBack={stack.pop} />;
  else if (top?.kind === "folder") screen = <FolderScreen key={top.folderId} folderId={top.folderId} go={go} onBack={stack.pop} />;
  else if (top?.kind === "space") screen = <SpaceScreen key={top.sharedSpaceId} sharedSpaceId={top.sharedSpaceId} go={go} onBack={stack.pop} />;
  else if (tab === "drive") screen = <MyDriveScreen go={go} engine={engine} />;
  else if (tab === "shared") screen = <SharedScreen go={go} />;
  else if (tab === "starred") screen = <StarredScreen go={go} />;
  else if (tab === "trash") screen = <TrashScreen />;
  else if (tab === "devices") screen = <DevicesScreen onLoadSample={sample} empty={empty} engine={engine} />;
  else screen = <HomeScreen go={go} />;

  return (
    <ShareLinkStoreProvider>
      <div className="app">
        {openError ? (
          <div role="alert" className="banner banner--error open-object-error" data-open-object-error={openError.code}>
            <span>{openError.message}</span>
            <button type="button" className="small-button" onClick={() => setOpenError(null)}>閉じる</button>
          </div>
        ) : null}
        {screen}
        {pendingHandoff ? (
          <Confirm
            title="おてがみ添付を取り込みますか？"
            confirmLabel="取り込む"
            body="Otegami から届いた添付ファイルを検証して、暗号化ドライブへ保存します。"
            onClose={() => setPendingHandoff(null)}
            onConfirm={async () => {
              const out = await importOtegamiAttachment({ handoff: pendingHandoff, engine, keep, ownerPersonId: OWNER });
              if (out.ok) {
                await observable.invalidateAll?.();
                setEmpty(engine.isEmpty());
                notify("おてがみ添付ファイルを取り込みました");
                return true;
              }
              notify(`取り込みを拒否しました（${out.code}）`, "error");
              return true;
            }}
          />
        ) : null}
        <BottomNav
          label="Awai Drive"
          tabs={TABS}
          current={tab}
          onSelect={(k) => {
            setOpenError(null);
            stack.reset();
            setTab(k);
          }}
        />
      </div>
    </ShareLinkStoreProvider>
  );
}
