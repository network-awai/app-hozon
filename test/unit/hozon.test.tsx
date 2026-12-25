import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { ACTION_BINDINGS } from "../../osdk/constants.mts";
import { QUERIES } from "../../osdk/domain.mts";
import { App, HOZON_REASONS } from "../../src/App";
import { renderApp, usedApiNames, type Harness } from "./harness";

const reached = { actions: new Set<string>(), queries: new Set<string>() };
function track(h: Harness) {
  return () => {
    const u = usedApiNames(h.engine);
    u.actions.forEach((a) => reached.actions.add(a));
    u.queries.forEach((q) => reached.queries.add(q));
  };
}

async function start(options = {}) {
  const h = await renderApp(App, { reasons: HOZON_REASONS, ...options });
  return { h, user: userEvent.setup(), done: track(h) };
}

const dialog = () => screen.getByRole("dialog");
const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
const tab = (name: string) => within(screen.getByRole("navigation", { name: "Awai Drive" })).getByRole("link", { name: new RegExp(`${name}$`) });
const files = () => screen.getByRole("list", { name: "ファイル" });

afterEach(() => {
  cleanup();
  document.querySelectorAll(".kotoba-client-consent").forEach((node) => node.remove());
});

describe("ホーム", () => {
  it("lists recent files and searches by name and type", async () => {
    const { user, done } = await start();
    expect(await screen.findByRole("heading", { name: "最近使ったファイル" })).toBeInTheDocument();
    expect(await within(files()).findByText("Meeting notes.txt")).toBeInTheDocument();
    await user.type(screen.getByLabelText("ドライブで検索"), "notes");
    expect(await screen.findByRole("heading", { name: "検索結果" })).toBeInTheDocument();
    await waitFor(() => expect(within(files()).queryByText("Project plan.pdf")).not.toBeInTheDocument());
    expect(within(files()).getByText("Meeting notes.txt")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("ドライブで検索"));
    await user.click(screen.getByRole("button", { name: "画像" }));
    await waitFor(() => expect(within(files()).getAllByRole("button")).toHaveLength(1));
    expect(within(files()).getByText("Holiday.jpg")).toBeInTheDocument();
    done();
  });
});

describe("マイドライブ", () => {
  it("opens folders, creates a folder, uploads into it, renames, shares by link with consent and trashes it", async () => {
    const { h, user, done } = await start();
    await user.click(tab("マイドライブ"));
    await user.click(await screen.findByRole("button", { name: /My Drive/ }));
    await user.click(await screen.findByRole("button", { name: /Documents/ }));
    expect(await screen.findByText("Project plan.pdf")).toBeInTheDocument();
    history.back();
    expect(await screen.findByRole("heading", { name: "My Drive" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "新しいフォルダ" }));
    await user.type(within(dialog()).getByLabelText("フォルダ名"), "旅行");
    await user.click(within(dialog()).getByRole("button", { name: "作成" }));
    await user.click(await screen.findByRole("button", { name: /旅行/ }));
    expect(await screen.findByText("このフォルダは空です。")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "アップロード" }));
    await user.type(within(dialog()).getByLabelText("ファイル名"), "しおり");
    await user.type(within(dialog()).getByLabelText("内容"), "1日目 集合 9時");
    const before = h.engine.receipts().length;
    await user.click(within(dialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("しおり.txt")).toBeInTheDocument();
    // Sealing the content record comes first, then the file itself.
    expect(h.engine.receipts().slice(before).map((r) => r.actionApiName)).toEqual(["seal-encrypted-file", "upload-file"]);

    await user.click(screen.getByRole("button", { name: "名前を変更" }));
    const input = within(dialog()).getByLabelText("フォルダ名");
    await user.clear(input);
    await user.type(input, "旅行2026");
    await user.click(within(dialog()).getByRole("button", { name: "変更" }));
    expect(await screen.findByRole("heading", { name: "旅行2026" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "共有" }));
    await user.click(within(dialog()).getByLabelText("リンクを知っている人"));
    // A share ends after 30 days unless the person chooses otherwise (AWAI-3992).
    expect(within(dialog()).getByLabelText("期限")).toHaveValue("30");
    await user.selectOptions(within(dialog()).getByLabelText("期限"), "7");
    await user.click(within(dialog()).getByRole("button", { name: "共有する" }));
    const consent = await screen.findByRole("dialog", { name: "外部への送信の確認" });
    expect(within(consent).getByText(/共有するファイルまたはフォルダの権限/)).toBeInTheDocument();
    const agree = within(consent).getByRole("button", { name: "許可する" });
    await waitFor(() => expect(agree).not.toBeDisabled(), { timeout: 2000 });
    agree.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, composed: true }));
    agree.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    await screen.findByText("共有しました");
    await closed();

    await user.click(screen.getByRole("button", { name: "ゴミ箱に移動" }));
    await user.click(within(dialog()).getByRole("button", { name: "ゴミ箱に移動" }));
    await screen.findAllByText("ゴミ箱に移動しました");
    await user.click(tab("ゴミ箱"));
    const trashedFolders = await screen.findByRole("list", { name: "ゴミ箱のフォルダ" });
    await user.click(within(trashedFolders).getByRole("button", { name: "元に戻す" }));
    await screen.findByText("元に戻しました");
    done();
  });

  it("creates a shared drive, adds a folder and a manager with consent, and changes the role", async () => {
    const { user, done } = await start();
    await user.click(tab("マイドライブ"));
    await user.click(await screen.findByRole("button", { name: "共有ドライブを作成" }));
    await user.type(within(dialog()).getByLabelText("共有ドライブ名"), "家族");
    await user.click(within(dialog()).getByRole("button", { name: "作成" }));
    await user.click(await screen.findByRole("button", { name: /家族/ }));
    await user.click(await screen.findByRole("button", { name: "新しいフォルダ" }));
    await user.type(within(dialog()).getByLabelText("フォルダ名"), "アルバム");
    await user.click(within(dialog()).getByRole("button", { name: "作成" }));
    expect(await screen.findByRole("button", { name: /アルバム/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "メンバーを追加" }));
    expect(within(dialog()).queryByLabelText("リンクを知っている人")).not.toBeInTheDocument();
    await user.type(within(dialog()).getByLabelText("連絡先の ID"), "person-synthetic-a");
    await user.selectOptions(within(dialog()).getByLabelText("権限"), "manager");
    await user.click(within(dialog()).getByRole("button", { name: "共有する" }));
    const consent = await screen.findByRole("dialog", { name: "外部への送信の確認" });
    const agree = within(consent).getByRole("button", { name: "許可する" });
    await waitFor(() => expect(agree).not.toBeDisabled(), { timeout: 2000 });
    agree.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, composed: true }));
    agree.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    await screen.findByText("メンバーを追加しました");
    const members = await screen.findByRole("list", { name: "共有している相手" });
    expect(within(members).getByText("person-synthetic-a")).toBeInTheDocument();
    await user.selectOptions(within(members).getByLabelText("person-synthetic-aの権限"), "writer");
    await screen.findByText("権限を変更しました");
    done();
  });
});

describe("ファイルの詳細", () => {
  it("records the view, stars, restores and uploads versions, and handles comments", async () => {
    const { h, user, done } = await start({ initialOpen: { objectType: "File", primaryKey: "fil-plan" } });
    expect(await screen.findByRole("heading", { name: "Project plan.pdf" })).toBeInTheDocument();
    await waitFor(() => expect(h.engine.receipts().some((r) => r.actionApiName === "view-file")).toBe(true));

    await user.click(screen.getByRole("button", { name: "スターを付ける" }));
    expect(await screen.findByRole("button", { name: "スターを外す" })).toHaveAttribute("aria-pressed", "true");

    const versions = screen.getByRole("list", { name: "版" });
    expect(await within(versions).findByText("第2版（現在）")).toBeInTheDocument();
    await user.click(within(versions).getByRole("button", { name: "この版に戻す" }));
    expect(await within(versions).findByText("第1版（現在）")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "新しい版をアップロード" }));
    await user.type(within(dialog()).getByLabelText("内容"), "改訂版");
    await user.click(within(dialog()).getByLabelText("この版をずっと残す"));
    await user.click(within(dialog()).getByRole("button", { name: "保存" }));
    expect(await within(versions).findByText("第3版（現在）")).toBeInTheDocument();

    const comments = screen.getByRole("list", { name: "コメント" });
    expect(await within(comments).findByText("Synthetic comment one")).toBeInTheDocument();
    await user.type(screen.getByLabelText("コメントを追加"), "確認しました");
    await user.click(screen.getByRole("button", { name: "投稿" }));
    expect(await within(comments).findByText("確認しました")).toBeInTheDocument();
    const first = within(comments).getByText("Synthetic comment one").closest("li")!;
    await user.click(within(first as HTMLElement).getByRole("button", { name: "解決" }));
    await waitFor(() => expect(within(comments).queryByText("Synthetic comment one")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "解決済みも表示" }));
    const resolved = (await within(comments).findByText("Synthetic comment one")).closest("li")!;
    expect(within(resolved as HTMLElement).getByText(/解決済み/)).toBeInTheDocument();
    expect(within(resolved as HTMLElement).queryByRole("button", { name: "解決" })).not.toBeInTheDocument();
    const mine = within(comments).getByText("Synthetic comment two").closest("li")!;
    await user.click(within(mine as HTMLElement).getByRole("button", { name: "コメントを削除" }));
    await waitFor(() => expect(within(comments).queryByText("Synthetic comment two")).not.toBeInTheDocument());
    done();
  });

  it("shares with a contact after consent, changes the role, stops sharing and opens the contact", async () => {
    const { h, user, done } = await start({ initialOpen: { objectType: "File", primaryKey: "fil-plan" } });
    const access = await screen.findByRole("list", { name: "共有している相手" });
    expect(within(access).getByText("person-synthetic-b")).toBeInTheDocument();
    await user.click(within(access).getByRole("button", { name: /person-synthetic-b を連絡先で開く/ }));
    expect(h.opened).toEqual([{ app: "renrakusaki", ref: { objectType: "Person", primaryKey: "person-synthetic-b" } }]);
    await user.selectOptions(within(access).getByLabelText("person-synthetic-bの権限"), "writer");
    await screen.findByText("権限を変更しました");

    await user.click(screen.getByRole("button", { name: "共有" }));
    await user.type(within(dialog()).getByLabelText("連絡先の ID"), "person-synthetic-a");
    await user.click(within(dialog()).getByLabelText("個人に関わる情報を含む"));
    await user.click(within(dialog()).getByRole("button", { name: "共有する" }));
    const consent = await screen.findByRole("dialog", { name: "外部への送信の確認" });
    expect(within(consent).getByText(/共有するファイルまたはフォルダの権限/)).toBeInTheDocument();
    const agree = within(consent).getByRole("button", { name: "許可する" });
    await waitFor(() => expect(agree).not.toBeDisabled(), { timeout: 2000 });
    agree.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, composed: true }));
    agree.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    await screen.findByText("共有しました");
    const receipt = h.engine.receipts().find((r) => r.actionApiName === "share-file");
    expect(receipt).toBeDefined();
    await waitFor(() => expect(within(access).getByText("person-synthetic-a")).toBeInTheDocument());

    // A second share with the same person is refused in everyday words.
    await user.click(screen.getByRole("button", { name: "共有" }));
    await user.type(within(dialog()).getByLabelText("連絡先の ID"), "person-synthetic-a");
    await user.click(within(dialog()).getByRole("button", { name: "共有する" }));
    const secondConsent = await screen.findByRole("dialog", { name: "外部への送信の確認" });
    const secondAgree = within(secondConsent).getByRole("button", { name: "許可する" });
    await waitFor(() => expect(secondAgree).not.toBeDisabled(), { timeout: 2000 });
    secondAgree.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, composed: true }));
    secondAgree.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    expect(await screen.findByText("その相手にはすでに共有しています。")).toBeInTheDocument();
    await user.click(within(dialog()).getByRole("button", { name: "キャンセル" }));

    const bob = within(access).getByText("person-synthetic-b").closest("li")!;
    await user.click(within(bob as HTMLElement).getByRole("button", { name: "共有をやめる" }));
    const unshareConsent = await screen.findByRole("dialog", { name: "外部への送信の確認" });
    const allowUnshare = within(unshareConsent).getByRole("button", { name: "許可する" });
    await waitFor(() => expect(allowUnshare).not.toBeDisabled(), { timeout: 2000 });
    allowUnshare.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, composed: true }));
    allowUnshare.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    await waitFor(() => expect(within(access).queryByText("person-synthetic-b")).not.toBeInTheDocument());
    done();
  });

  it("renames, moves, opens a photo in 写真 and the app hand-off in ファイル", async () => {
    const { h, user, done } = await start({ initialOpen: { objectType: "File", primaryKey: "fil-photo" } });
    expect(await screen.findByRole("heading", { name: "Holiday.jpg" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "名前を変更" }));
    const input = within(dialog()).getByLabelText("ファイル名");
    await user.clear(input);
    await user.type(input, "夏休み.jpg");
    await user.click(within(dialog()).getByRole("button", { name: "変更" }));
    expect(await screen.findByRole("heading", { name: "夏休み.jpg" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "移動" }));
    await user.click(within(dialog()).getByRole("button", { name: "Documents" }));
    await screen.findByText("「Documents」に移動しました");
    await user.click(screen.getByRole("button", { name: "写真で開く" }));
    await user.click(screen.getByRole("button", { name: "ファイルで開く" }));
    expect(h.opened).toEqual([
      { app: "shashin", ref: { objectType: "File", primaryKey: "fil-photo" } },
      { app: "fairu", ref: { objectType: "File", primaryKey: "fil-photo" } },
    ]);
    done();
  });
});

describe("共有・スター・ゴミ箱", () => {
  it("lists files shared with me and opens the owner in 連絡先", async () => {
    const { h, user, done } = await start();
    await user.click(tab("共有"));
    expect(await screen.findByText("Budget.xlsx")).toBeInTheDocument();
    expect(screen.getByText("Draft.txt")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Budget.xlsx/ }));
    expect(screen.queryByRole("button", { name: "共有" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /person-synthetic-a（連絡先で開く）/ }));
    expect(h.opened).toEqual([{ app: "renrakusaki", ref: { objectType: "Person", primaryKey: "person-synthetic-a" } }]);
    done();
  });

  it("shows starred files, trashes, restores and deletes forever", async () => {
    const { user, done } = await start();
    await user.click(tab("スター"));
    expect(await screen.findByText(/スター付きのファイルはありません/)).toBeInTheDocument();
    await user.click(tab("ホーム"));
    await user.click(await screen.findByRole("button", { name: /Holiday.jpg/ }));
    await user.click(await screen.findByRole("button", { name: "スターを付ける" }));
    await screen.findAllByText("スターを付けました");
    await user.click(screen.getByRole("button", { name: "ゴミ箱に移動" }));
    await user.click(within(dialog()).getByRole("button", { name: "ゴミ箱に移動" }));
    await screen.findAllByText("ゴミ箱に移動しました");
    await user.click(tab("スター"));
    expect(await screen.findByText(/スター付きのファイルはありません/)).toBeInTheDocument();

    await user.click(tab("ゴミ箱"));
    expect(await within(files()).findByText("Holiday.jpg")).toBeInTheDocument();
    await user.click(within(files()).getByRole("button", { name: "元に戻す" }));
    await screen.findByText("ゴミ箱は空です。");
    await user.click(tab("スター"));
    expect(await screen.findByText("Holiday.jpg")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Holiday.jpg/ }));
    await user.click(await screen.findByRole("button", { name: "ゴミ箱に移動" }));
    await user.click(within(dialog()).getByRole("button", { name: "ゴミ箱に移動" }));
    await screen.findAllByText("ゴミ箱に移動しました");
    await user.click(tab("ゴミ箱"));
    await user.click(await within(files()).findByRole("button", { name: "完全に削除" }));
    await user.click(within(dialog()).getByRole("button", { name: "完全に削除" }));
    await screen.findByText("ゴミ箱は空です。");
    done();
  });
});

describe("端末", () => {
  it("registers a device, records a sync snapshot, stops a device and discards unused sealed data", async () => {
    const { user, done } = await start();
    await user.click(tab("端末"));
    expect(await screen.findByRole("link", { name: "同期と保管庫を開く" })).toHaveAttribute("href", "index.html");
    const devices = await screen.findByRole("list", { name: "端末" });
    expect(within(devices).getByText("Synthetic phone")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "端末を登録" }));
    await user.type(within(dialog()).getByLabelText("端末の名前"), "タブレット");
    await user.click(within(dialog()).getByRole("button", { name: "登録" }));
    expect(await within(devices).findByText("タブレット")).toBeInTheDocument();
    const phone = within(devices).getByText("Synthetic phone").closest("li")!;
    await user.click(within(phone as HTMLElement).getByRole("button", { name: "同期を記録" }));
    await screen.findByText("同期の記録を作りました");
    await user.click(within(phone as HTMLElement).getByRole("button", { name: "停止" }));
    expect(await within(phone as HTMLElement).findByText(/停止中/)).toBeInTheDocument();

    const unused = screen.getByRole("list", { name: "使われていない保存データ" });
    const before = within(unused).getAllByRole("button", { name: "破棄" }).length;
    await user.click(within(unused).getAllByRole("button", { name: "破棄" })[0]);
    await user.click(within(dialog()).getByRole("button", { name: "破棄" }));
    await screen.findByText("破棄しました");
    await waitFor(() => expect(within(unused).queryAllByRole("button", { name: "破棄" })).toHaveLength(before - 1));
    done();
  });

  it("starts empty, registers this device on the first upload, and loads the sample on request", async () => {
    const { h, user, done } = await start({ sample: false });
    await user.click(tab("マイドライブ"));
    await user.click(await screen.findByRole("button", { name: "フォルダを作成" }));
    await user.type(within(dialog()).getByLabelText("フォルダ名"), "マイドライブ");
    await user.click(within(dialog()).getByRole("button", { name: "作成" }));
    await user.click(await screen.findByRole("button", { name: /マイドライブ フォルダ/ }));
    await user.click(await screen.findByRole("button", { name: "アップロード" }));
    await user.type(within(dialog()).getByLabelText("ファイル名"), "はじめて");
    await user.type(within(dialog()).getByLabelText("内容"), "こんにちは");
    await user.click(within(dialog()).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("はじめて.txt")).toBeInTheDocument();
    expect(h.engine.receipts().map((r) => r.actionApiName)).toEqual(expect.arrayContaining(["register-device-host", "seal-encrypted-file", "upload-file"]));
    await user.click(tab("端末"));
    await user.click(await screen.findByRole("button", { name: "サンプルを入れる" }));
    await screen.findByText("サンプルを入れました");
    done();
  });

  it("opens a folder sent by another app", async () => {
    const { done } = await start({ initialOpen: { objectType: "Folder", primaryKey: "fld-docs" } });
    expect(await screen.findByRole("heading", { name: "Documents" })).toBeInTheDocument();
    expect(await screen.findByText("Meeting notes.txt")).toBeInTheDocument();
    done();
  });
});

describe("coverage", () => {
  it("reaches every ontology action and Function from a screen", () => {
    expect([...reached.queries].sort()).toEqual(QUERIES.map((q) => q.apiName).sort());
    expect([...reached.actions].sort()).toEqual(Object.keys(ACTION_BINDINGS).sort());
  });
});
