// 同期 card: nothing is asked of the server before the person agrees, and what the person is told.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AccountSync, type SyncAnswer } from "../../src/screens/accountSync";

afterEach(cleanup);
const OFF: SyncAnswer = { available: true, on: false, signedIn: false };
const ON: SyncAnswer = { available: true, on: true, signedIn: true, items: [{ id: "a1", app: "network.awai.memo", state: "synced", problem: null }], problem: null, syncedAt: 1_798_000_000, used: 2048, limit: 1_048_576 };

function device(answers: Readonly<Record<string, SyncAnswer | (() => SyncAnswer)>>) {
  const asked: Array<Readonly<Record<string, string>>> = [];
  const call = async (request: Readonly<Record<string, string>>) => {
    asked.push(request);
    const answer = answers[request.op!];
    if (!answer) throw new Error("unsupported-operation");
    return typeof answer === "function" ? answer() : answer;
  };
  render(<AccountSync call={call} />);
  return asked;
}

describe("アプリのデータの同期", () => {
  it("is not there without the Android app or without a server", async () => {
    render(<AccountSync />);
    const asked = device({ syncStatus: { available: false } });
    device({});
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(screen.queryByRole("heading", { name: "アプリのデータの同期" })).toBeNull();
  });

  it("starts only after the person has read what is sent, and then shows the account key on request", async () => {
    const user = userEvent.setup();
    const asked = device({ syncStatus: OFF, syncStart: ON, syncKey: { available: true, text: "AWAI-SYNTHETIC-KEY" } });
    await user.click(await screen.findByRole("button", { name: "同期を始める" }));
    const dialog = screen.getByRole("dialog", { name: "同期を始めますか？" });
    for (const said of [/yataverse\.com に送ります/, /アプリの名前と内容は分かりません/, /モバイル通信/, /いつでも止められます/, /送ったデータを消す機能は、まだありません/, /復旧キーの両方/]) expect(within(dialog).getByText(said)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "キャンセル" }));
    expect(asked.map((a) => a.op)).toEqual(["syncStatus"]);
    await user.click(screen.getByRole("button", { name: "同期を始める" }));
    await user.click(screen.getByRole("button", { name: "同意して始める" }));
    expect(asked.at(-1)).toEqual({ op: "syncStart", key: "" });
    const keyDialog = await screen.findByRole("dialog", { name: "アカウントキー" });
    expect(within(keyDialog).queryByTestId("account-key")).toBeNull();
    await user.click(within(keyDialog).getByRole("button", { name: "キーを表示" }));
    expect(await within(keyDialog).findByText("AWAI-SYNTHETIC-KEY")).toBeInTheDocument();
    await user.click(within(keyDialog).getByRole("button", { name: "閉じる" }));
    expect(within(screen.getByRole("list", { name: "同期しているアプリ" })).getByText("送信済み")).toBeInTheDocument();
  });

  it("says why an account key was not taken, and stays off", async () => {
    const user = userEvent.setup();
    const asked = device({ syncStatus: OFF, syncStart: { ...OFF, problem: { code: "key-mistyped", ja: "アカウントキーに入力の間違いがあります。" } } });
    await user.click(await screen.findByRole("button", { name: "同期を始める" }));
    await user.click(screen.getByRole("radio", { name: /アカウントキーを入力する/ }));
    expect(screen.getByRole("button", { name: "同意して始める" })).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "アカウントキー" }), " WRONG ");
    await user.click(screen.getByRole("button", { name: "同意して始める" }));
    expect(asked.at(-1)).toEqual({ op: "syncStart", key: "WRONG" });
    expect(await within(screen.getByRole("dialog")).findByText(/入力の間違い/)).toBeInTheDocument();
  });

  it("warns before another device's version replaces changes that were not sent", async () => {
    const user = userEvent.setup();
    const split: SyncAnswer = { ...ON, items: [{ id: "a1", app: "network.awai.memo", state: "conflict", problem: null }] };
    const asked = device({ syncStatus: split, syncLoad: ON });
    await user.click(await screen.findByRole("button", { name: "新しい内容を取り込む" }));
    const dialog = screen.getByRole("dialog", { name: "新しい内容を取り込む" });
    expect(within(dialog).getByText("この端末だけにある変更は消えます。")).toBeInTheDocument();
    expect(asked).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: "取り込む" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(asked.at(-1)).toEqual({ op: "syncLoad", id: "a1" });
    expect(screen.queryByRole("button", { name: "新しい内容を取り込む" })).toBeNull();
  });

  it("stops on request, and shows a problem in plain words", async () => {
    const user = userEvent.setup();
    const asked = device({ syncStatus: { ...ON, problem: { code: "limit-reached", ja: "保存できる量の上限を超えるため、送れませんでした。" } }, syncStop: { ...OFF, signedIn: true } });
    expect(await screen.findByRole("alert")).toHaveTextContent("上限を超える");
    await user.click(screen.getByRole("button", { name: "同期を止める" }));
    await user.click(screen.getByRole("button", { name: "止める" }));
    expect(await screen.findByText(/今は何も送っていません/)).toBeInTheDocument();
    expect(asked.at(-1)).toEqual({ op: "syncStop" });
  });
});
