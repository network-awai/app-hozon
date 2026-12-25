// アプリのデータの保存先: the state of the storage host's volume (tauri/docs/drive-host-ipc.md §4.6).
// Only the Android app has it, and only once an app keeps something there.
import { useEffect, useState } from "react";
import { Button, Dialog } from "../ui/kit";
import { invokeDrive } from "./accountSync";

export interface HostState { readonly state?: string; readonly reason?: string; readonly grade?: string | null }
interface Shown { readonly name: string; readonly text: string; readonly alert: boolean; readonly inspect?: boolean }

/** The five states, a full device, and a host that does not answer. Each has its own words. */
export const STORAGE_STATES: Readonly<Record<string, Shown>> = {
  ok: { name: "使えます", text: "アプリの内容を、この端末に保存しています。", alert: false },
  "degraded-pack-absent": { name: "一部だけ読めます", text: "保存先の一部（取り外せる媒体）が見つかりません。端末に残っている内容だけを読めます。新しい保存はできません。媒体をつなぐと元に戻ります。", alert: true },
  "volume-absent": { name: "保存先がありません", text: "保存先が見つからないため、読むことも保存することもできません。何も消していません。空の保存先を新しく作ることもしません。", alert: true },
  "read-only": { name: "読み取り専用です", text: "保存した内容は読めます。確実に書き込めることを確かめられないため、新しい保存を止めています。", alert: true },
  stopped: { name: "止めています", text: "保存先に問題が見つかったため、読み書きを止めました。内容は変えていません。アプリを消したり、アプリのデータを消去したりしないでください。", alert: true, inspect: true },
  "no-space": { name: "空き容量が足りません", text: "保存した内容は読めます。端末の空き容量が足りないため、新しい保存はできません。空きを増やすと、また保存できます。", alert: true },
  busy: { name: "待機中です", text: "別の処理が保存先を使っています。終わるまで、読み書きはできません。", alert: true },
};
const UNKNOWN: Shown = { name: "確かめられません", text: "保存先の状態を読めませんでした。問題がないとは言えません。", alert: true };

export function StorageState({ call = invokeDrive as (request: Readonly<Record<string, string>>) => Promise<HostState> }: { call?: (request: Readonly<Record<string, string>>) => Promise<HostState> }) {
  const [now, setNow] = useState<HostState | null>(null);
  const [inspect, setInspect] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    // Where there is no storage host the request itself is refused, and there is nothing to show.
    call({ op: "syncHost" }).then(setNow, () => setNow(null));
  }, [call, round]);

  if (!now?.state || now.state === "none") return null;
  const shown = STORAGE_STATES[now.state] ?? UNKNOWN;
  return (
    <section aria-labelledby="h-storage-state" className="banner">
      <h2 id="h-storage-state" className="section-title">アプリのデータの保存先</h2>
      <div role={shown.alert ? "alert" : "status"}>
        <p><strong>{shown.name}</strong></p>
        <p>{shown.text}</p>
      </div>
      <p className="awai-caption">端末や保存先の全体を前の状態に戻すと、内容も古くなります。その巻き戻しは、この端末だけでは検出できません。</p>
      <div className="row__actions">
        {shown.inspect ? <Button kind="tonal" onClick={() => setInspect(true)}>変えずに調べる</Button> : null}
        {shown.alert ? <Button kind="text" onClick={() => setRound(round + 1)}>状態をもう一度見る</Button> : null}
      </div>
      {inspect ? (
        <Dialog title="変えずに調べる" onClose={() => setInspect(false)} footer={<Button kind="primary" onClick={() => setInspect(false)}>閉じる</Button>}>
          <p>原因が分かるまで、保存先を開き直しません。次の記録は、調べる人に伝えるためのものです。アプリの内容、名前、鍵は入っていません。</p>
          <p><code>inspect: {now.state} / {now.reason || "理由の記録なし"}</code></p>
          <p>別の端末で同期していれば、そちらの内容はそのまま使えます。</p>
        </Dialog>
      ) : null}
    </section>
  );
}
