// The storage card: each state of drive-host-ipc.md §4.6 has its own words, and none promises too much.
import { readFileSync } from "node:fs";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { STORAGE_STATES, StorageState, type HostState } from "../../src/screens/storageState";

afterEach(cleanup);
const show = (...answers: HostState[]) => {
  const asked: string[] = [];
  render(<StorageState call={async (r) => { asked.push(r.op!); return answers[Math.min(asked.length, answers.length) - 1]!; }} />);
  return asked;
};
const card = () => screen.findByRole("region", { name: "アプリのデータの保存先" });

describe("アプリのデータの保存先", () => {
  it("has words of its own for each of the five states and for a full device", () => {
    const table = readFileSync("tauri/docs/drive-host-ipc.md", "utf8").split("### 4.6")[1]!.split("| 遷移 |")[0]!;
    const states = [...table.matchAll(/^\| `([a-z-]+)` \|/gm)].map((m) => m[1]!);
    expect(states).toEqual(["ok", "degraded-pack-absent", "volume-absent", "read-only", "stopped"]);
    const shown = [...states, "no-space"].map((s) => STORAGE_STATES[s]!);
    expect(new Set(shown.map((s) => s.name)).size).toBe(6);
    expect(new Set(shown.map((s) => s.text)).size).toBe(6);
  });

  it("says in every state that a rollback of the whole device cannot be noticed", async () => {
    for (const state of [...Object.keys(STORAGE_STATES), "something-new"]) {
      show({ state });
      expect(within(await card()).getByText(/巻き戻しは、この端末だけでは検出できません/)).toBeInTheDocument();
      if (state !== "ok") expect(within(await card()).getByRole("alert")).toBeInTheDocument();
      cleanup();
    }
  });

  it("offers an inspection when the storage has stopped, and does not offer to read", async () => {
    show({ state: "stopped", reason: "fork: two histories" });
    const c = await card();
    expect(within(c).getByText(/読み書きを止めました/)).toBeInTheDocument();
    expect(within(c).queryByText(/読めます/)).toBeNull();
    await userEvent.setup().click(within(c).getByRole("button", { name: "変えずに調べる" }));
    expect(screen.getByRole("dialog", { name: "変えずに調べる" })).toHaveTextContent("inspect: stopped / fork: two histories");
  });

  it("offers the inspection only then, and looks again on request", async () => {
    const asked = show({ state: "no-space" }, { state: "ok" });
    const c = await card();
    expect(within(c).getByText("空き容量が足りません")).toBeInTheDocument();
    expect(within(c).queryByRole("button", { name: "変えずに調べる" })).toBeNull();
    await userEvent.setup().click(within(c).getByRole("button", { name: "状態をもう一度見る" }));
    expect(await screen.findByText("使えます")).toBeInTheDocument();
    expect(asked).toEqual(["syncHost", "syncHost"]);
  });

  it("does not take an unknown state for a good one", async () => {
    show({ state: "unknown", reason: "the storage host is not there" });
    expect(within(await card()).getByText(/問題がないとは言えません/)).toBeInTheDocument();
  });

  it("is not there where no app keeps anything, or without the Android app", async () => {
    const asked = show({ state: "none" });
    render(<StorageState />);
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(screen.queryByRole("heading", { name: "アプリのデータの保存先" })).toBeNull();
  });
});
