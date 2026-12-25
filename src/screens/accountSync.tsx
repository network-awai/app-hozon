// 同期: a copy of the content of the storage host on Yataverse (tauri/docs/drive-sync.md).
// Only the Android app with a server address has it; everywhere else the section is not there.
import { useCallback, useEffect, useState } from "react";
import { Button, Confirm, Dialog, Field, formatBytes, formatDateTime } from "../ui/kit";

interface Problem { readonly code: string; readonly ja: string }
interface Item { readonly id: string; readonly app: string; readonly state: "synced" | "waiting" | "newer" | "conflict" | "failed"; readonly problem: Problem | null }
export interface SyncAnswer {
  readonly available: boolean;
  readonly on?: boolean;
  readonly signedIn?: boolean;
  readonly running?: boolean;
  readonly items?: readonly Item[];
  readonly problem?: Problem | null;
  readonly syncedAt?: number | null;
  readonly used?: number | null;
  readonly limit?: number | null;
  readonly text?: string;
}
type Call = (request: Readonly<Record<string, string>>) => Promise<SyncAnswer>;

export const invokeDrive = async (request: Readonly<Record<string, string>>): Promise<SyncAnswer> => {
  const core = (window as { __TAURI__?: { core?: { invoke(command: string, args: unknown): Promise<unknown> } } }).__TAURI__?.core;
  if (!core) return { available: false };
  return (await core.invoke("drive_call", { request })) as SyncAnswer;
};

const APP_NAME: Readonly<Record<string, string>> = { "network.awai.memo": "Memo", "network.awai.manimani": "Manimani" };
const STATE_TEXT: Readonly<Record<Item["state"], string>> = {
  synced: "送信済み",
  waiting: "まだ送っていません",
  newer: "別の端末で新しく保存されています",
  conflict: "この端末と別の端末の両方で変更されています",
  failed: "取り込めませんでした",
};

export function AccountSync({ call = invokeDrive }: { call?: Call }) {
  const [now, setNow] = useState<SyncAnswer | null>(null);
  const [open, setOpen] = useState<"start" | "stop" | "key" | null>(null);
  const [load, setLoad] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const ask = useCallback(
    async (request: Readonly<Record<string, string>>): Promise<SyncAnswer | null> => {
      setBusy(true);
      setFailed(false);
      try {
        const answer = await call(request);
        if (request.op !== "syncKey") setNow(answer);
        return answer;
      } catch {
        setFailed(true);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [call],
  );
  useEffect(() => {
    // A build or a browser without the sync answers with an error, and then there is nothing to show.
    call({ op: "syncStatus" }).then(setNow, () => setNow({ available: false }));
  }, [call]);
  useEffect(() => {
    if (!now?.running) return;
    const timer = setTimeout(() => void ask({ op: "syncStatus" }), 2_000);
    return () => clearTimeout(timer);
  }, [now, ask]);

  if (!now?.available) return null;
  const items = now.items ?? [];
  return (
    <section aria-labelledby="h-account-sync" className="banner">
      <h2 id="h-account-sync" className="section-title">アプリのデータの同期</h2>
      <p className="awai-caption">
        {now.on
          ? "アプリが保存した内容を、この端末で暗号化して yataverse.com に送っています。"
          : "端末をなくしても戻せるように、アプリのデータを暗号化して yataverse.com に置けます。今は何も送っていません。"}
      </p>
      <p role="status" className="awai-caption">
        {busy || now.running ? "同期しています…" : now.on && now.syncedAt ? `最後の同期 ${formatDateTime(new Date(now.syncedAt * 1000).toISOString())}` : ""}
        {!busy && now.on && now.limit != null ? `　使用量 ${formatBytes(now.used ?? 0)} / ${formatBytes(now.limit)}` : ""}
      </p>
      {now.problem ? <p role="alert">{now.problem.ja}</p> : null}
      {failed ? <p role="alert">同期の処理ができませんでした。この端末の内容はそのままです。</p> : null}
      {now.on && items.length > 0 ? (
        <ul className="row-list" aria-label="同期しているアプリ">
          {items.map((i) => (
            <li className="row" key={i.id}>
              <span className="row__main">
                <span className="row__title">{APP_NAME[i.app] ?? i.app}</span>
                <span className="row__meta">{i.problem?.ja ?? STATE_TEXT[i.state]}</span>
              </span>
              {i.state === "newer" || i.state === "conflict" ? (
                <span className="row__actions">
                  <button type="button" className="small-button" disabled={busy} onClick={() => setLoad(i)}>新しい内容を取り込む</button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="row__actions">
        {now.on ? (
          <>
            <Button kind="tonal" disabled={busy} onClick={() => void ask({ op: "syncRun" })}>今すぐ同期</Button>
            <Button kind="text" onClick={() => setOpen("key")}>アカウントキー</Button>
            <Button kind="text" onClick={() => setOpen("stop")}>同期を止める</Button>
          </>
        ) : (
          <Button kind="tonal" disabled={busy} onClick={() => setOpen("start")}>同期を始める</Button>
        )}
      </div>
      {open === "start" ? (
        <StartDialog
          known={now.signedIn === true}
          onClose={() => setOpen(null)}
          onStart={async (key) => {
            const answer = await ask({ op: "syncStart", key });
            if (answer?.on) setOpen(key === "" && !now.signedIn ? "key" : null);
            return answer?.on ? null : (answer?.problem?.ja ?? "同期を始められませんでした。何も送っていません。");
          }}
        />
      ) : null}
      {open === "stop" ? (
        <Confirm
          title="同期を止める"
          confirmLabel="止める"
          body={<>これから先は何も送りません。すでに送った暗号化データは yataverse.com に残ります。それを消す機能は、まだありません。この端末の内容はそのままです。</>}
          onConfirm={async () => (await ask({ op: "syncStop" })) !== null}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open === "key" ? <KeyDialog read={() => call({ op: "syncKey" })} onClose={() => setOpen(null)} /> : null}
      {load ? (
        <Confirm
          title="新しい内容を取り込む"
          confirmLabel="取り込む"
          destructive
          body={
            load.state === "conflict" ? (
              <>この端末の {APP_NAME[load.app] ?? load.app} の内容を、別の端末で保存された内容に置き換えます。<strong>この端末だけにある変更は消えます。</strong>残したい変更は、先に書き写してください。</>
            ) : (
              <>この端末の {APP_NAME[load.app] ?? load.app} の内容を、別の端末で保存された新しい内容に置き換えます。</>
            )
          }
          onConfirm={async () => (await ask({ op: "syncLoad", id: load.id })) !== null}
          onClose={() => setLoad(null)}
        />
      ) : null}
    </section>
  );
}

/** What is sent, to whom and when, before anything leaves the device. */
function StartDialog({ known, onStart, onClose }: { known: boolean; onStart: (key: string) => Promise<string | null>; onClose: () => void }) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const typed = !known && mode === "existing";
  return (
    <Dialog
      title="同期を始めますか？"
      onClose={onClose}
      footer={
        <>
          <Button kind="text" onClick={onClose}>キャンセル</Button>
          <Button
            kind="primary"
            disabled={busy || (typed && !key.trim())}
            aria-busy={busy}
            onClick={async () => {
              setBusy(true);
              const why = await onStart(typed ? key.trim() : "");
              setBusy(false);
              setProblem(why);
            }}
          >
            同意して始める
          </Button>
        </>
      }
    >
      <ul>
        <li>アプリがこの Drive に保存した内容を、この端末で暗号化して yataverse.com に送ります。</li>
        <li>サーバに分かるのは、暗号化データの大きさと数、送った時刻、IP アドレスです。アプリの名前と内容は分かりません。</li>
        <li>保存するたびに自動で送ります。モバイル通信も使います。</li>
        <li>いつでも止められます。止めた後は何も送りません。送ったデータを消す機能は、まだありません。</li>
        <li>別の端末で戻すには、アカウントキーと、各アプリの復旧キーの両方が要ります。</li>
      </ul>
      {known ? null : (
        <fieldset>
          <legend>アカウント</legend>
          <label><input type="radio" name="account" checked={mode === "new"} onChange={() => setMode("new")} /> 新しく作る</label>
          <label><input type="radio" name="account" checked={mode === "existing"} onChange={() => setMode("existing")} /> 別の端末のアカウントキーを入力する</label>
        </fieldset>
      )}
      {typed ? (
        <Field label="アカウントキー">
          {(id) => <input id={id} className="awai-input" value={key} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(e) => setKey(e.target.value)} />}
        </Field>
      ) : null}
      {problem ? <p role="alert">{problem}</p> : null}
    </Dialog>
  );
}

function KeyDialog({ read, onClose }: { read: () => Promise<SyncAnswer>; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <Dialog title="アカウントキー" onClose={onClose} footer={<Button kind="primary" onClick={onClose}>閉じる</Button>}>
      <p>別の端末で同期を始めるときに入力します。紙に書くなどして、この端末とは別の場所に置いてください。なくすと、送ったデータは誰にも戻せません。</p>
      <p>このキーを知っている人は、この同期に書き込めます。アプリの内容を読むには、各アプリの復旧キーも要ります。</p>
      {text ? <p><code data-testid="account-key">{text}</code></p> : (
        <Button kind="tonal" onClick={() => read().then((a) => (a.text ? setText(a.text) : setFailed(true)), () => setFailed(true))}>キーを表示</Button>
      )}
      {failed ? <p role="alert">キーを読めませんでした。</p> : null}
    </Dialog>
  );
}
