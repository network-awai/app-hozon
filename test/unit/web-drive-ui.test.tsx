import { OsdkProvider } from "@osdk/react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import metadata from "../../osdk/ontology-metadata.json";
import { sha256Bytes, sha256Hex } from "../../osdk/sha256.mts";
import { App, HOZON_REASONS } from "../../src/App";
import { DriveKeepProvider } from "../../src/osdk/driveKeep";
import { LocalOntologyEngine, type OntologyMetadataJson } from "../../src/osdk/localOntologyEngine";
import { OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA } from "../../src/osdk/otegamiHandoff";
import { createVerifiedExport } from "../../src/osdk/restoreBackup";
import { loadSample } from "../../src/osdk/sample";
import { createShareLinkStore, ShareLinkStoreProvider } from "../../src/osdk/shareLink";
import { openWebVault } from "../../src/osdk/webVault";
import { AppProvider } from "../../src/ui/kit";
import { memoryStore } from "./harness";

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

afterEach(() => {
  cleanup();
  document.querySelectorAll(".kotoba-client-consent").forEach((node) => node.remove());
  vi.restoreAllMocks();
});

async function renderWebDrive(initialOpen: { objectType: string; primaryKey: string } | null = null) {
  const vault = await openWebVault({ forceMemory: true });
  const shareStore = createShareLinkStore({ getItem: () => null, setItem: () => {} });
  const engine = new LocalOntologyEngine({ metadata: metadata as unknown as OntologyMetadataJson, store: memoryStore() });
  await engine.load();
  await loadSample(engine.createClient());
  render(
    <OsdkProvider client={engine.createClient()}>
      <AppProvider host={null} reasons={HOZON_REASONS}>
        <DriveKeepProvider value={vault}>
          <ShareLinkStoreProvider store={shareStore}>
            <App engine={engine} initialOpen={initialOpen} />
          </ShareLinkStoreProvider>
        </DriveKeepProvider>
      </AppProvider>
    </OsdkProvider>,
  );
  return { engine, vault, shareStore, user: userEvent.setup() };
}

const tab = (name: string) => within(screen.getByRole("navigation", { name: "Awai Drive" })).getByRole("link", { name: new RegExp(`${name}$`) });

describe("Web Drive UI integration", () => {
  it("uploads into WebCrypto vault, shows decrypted download, creates & revokes share link, and rejects revoked link", async () => {
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:synthetic-hozon");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const { user, shareStore } = await renderWebDrive();

    // Navigate to My Drive -> Documents and upload an encrypted file.
    await user.click(tab("マイドライブ"));
    await user.click(await screen.findByRole("button", { name: /My Drive/ }));
    await user.click(await screen.findByRole("button", { name: /Documents/ }));
    await user.click(screen.getByRole("button", { name: "アップロード" }));
    const upDialog = screen.getByRole("dialog");
    expect(within(upDialog).getByText(/AES-256-GCM/)).toBeInTheDocument();
    await user.type(within(upDialog).getByLabelText("ファイル名"), "web-secret");
    await user.type(within(upDialog).getByLabelText("内容"), "ブラウザ内暗号化テキスト");
    await user.click(within(upDialog).getByRole("button", { name: "保存" }));

    // Open uploaded file, verify plaintext preview and download trigger.
    await user.click(await screen.findByRole("button", { name: /web-secret\.txt/ }));
    expect(await screen.findByText("ブラウザ内暗号化テキスト")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "復号してダウンロード" }));
    await waitFor(() => expect(createUrl).toHaveBeenCalledTimes(1));
    expect(revokeUrl).toHaveBeenCalledWith("blob:synthetic-hozon");

    // Create encrypted fragment-key share link with consent.
    await user.click(screen.getByRole("button", { name: "共有" }));
    const shareDialog = screen.getByRole("dialog");
    await user.click(within(shareDialog).getByLabelText("リンクを知っている人"));
    expect(within(shareDialog).getByLabelText(/URL フラグメント鍵/)).toBeChecked();
    await user.click(within(shareDialog).getByRole("button", { name: "共有する" }));
    const consent = await screen.findByRole("dialog", { name: "外部への送信の確認" });
    const allow = within(consent).getByRole("button", { name: "許可する" });
    await waitFor(() => expect(allow).not.toBeDisabled(), { timeout: 2000 });
    allow.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, composed: true }));
    allow.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));

    const urlField = await screen.findByLabelText("共有 URL");
    const shareUrl = (urlField as HTMLInputElement).value;
    expect(shareUrl).toContain("#hozon-share=");

    // Verify link succeeds before revocation.
    await user.click(screen.getByRole("button", { name: "リンクを検証" }));
    expect(await screen.findByText(/有効（期限内・改ざんなし）/)).toBeInTheDocument();

    // Revoke link share and confirm SharedScreen rejects it fail-closed.
    const access = screen.getByRole("list", { name: "共有している相手" });
    await user.click(within(access).getByRole("button", { name: "共有をやめる" }));
    const unshareConsent = await screen.findByRole("dialog", { name: "外部への送信の確認" });
    const allowRevoke = within(unshareConsent).getByRole("button", { name: "許可する" });
    await waitFor(() => expect(allowRevoke).not.toBeDisabled(), { timeout: 2000 });
    allowRevoke.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, composed: true }));
    allowRevoke.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    await waitFor(() => expect(shareStore.list().every((e) => Boolean(e.revokedAt))).toBe(true));

    await user.click(tab("共有"));
    await user.click(screen.getByRole("button", { name: "共有リンクを検証・開く" }));
    const verifyDialog = screen.getByRole("dialog");
    await user.type(within(verifyDialog).getByLabelText("共有 URL またはフラグメント"), shareUrl);
    await user.click(within(verifyDialog).getByRole("button", { name: "検証して開く" }));
    expect(await within(verifyDialog).findByRole("alert")).toHaveAttribute("data-share-verify", "share-revoked");
  });

  it("shows honest local-only vault status, rollback notice, and verifies backup export count/hash", async () => {
    const { engine, user } = await renderWebDrive();
    await user.click(tab("端末"));
    const statusRegion = await screen.findByRole("region", { name: "保存と同期の状態" });
    expect(statusRegion).toHaveAttribute("data-connection-mode", "local-webcrypto");
    expect(within(statusRegion).getByText(/リモート AwaiFS \/ B2 未接続/)).toBeInTheDocument();
    expect(within(statusRegion).getByText(/巻き戻しは、この端末だけでは検出できません/)).toBeInTheDocument();

    const backupRegion = screen.getByRole("region", { name: "バックアップと復元検証" });
    await user.click(within(backupRegion).getByRole("button", { name: "復元データを検証" }));
    const verifyDialog = screen.getByRole("dialog");
    const valid = createVerifiedExport(engine, "2026-12-29T07:00:00.000Z");
    const tampered = JSON.parse(valid.json);
    tampered.records.File[0].fileName = "tampered.pdf";

    const textarea = within(verifyDialog).getByLabelText("バックアップ JSON");
    await user.click(textarea);
    await user.paste(JSON.stringify(tampered));
    await user.click(within(verifyDialog).getByRole("button", { name: "件数とハッシュを検証" }));
    expect(await within(verifyDialog).findByRole("alert")).toHaveAttribute("data-restore-verify", "hash-differs");

    await user.clear(textarea);
    await user.click(textarea);
    await user.paste(valid.json);
    await user.click(within(verifyDialog).getByRole("button", { name: "件数とハッシュを検証" }));
    expect(await within(verifyDialog).findByRole("status")).toHaveAttribute("data-restore-verify", "ok");
  });

  it("imports an Otegami attachment handoff JSON from My Drive and rejects plaintext mail fields", async () => {
    const { user } = await renderWebDrive();
    await user.click(tab("マイドライブ"));
    await user.click(screen.getByRole("button", { name: "おてがみ添付を取り込む" }));
    const dialog = screen.getByRole("dialog");
    const textarea = within(dialog).getByLabelText("添付連携 JSON");
    const msgDigest = sha256Hex("msg-ui-1");
    const good = {
      schema: OTEGAMI_ATTACHMENT_HANDOFF_SCHEMA,
      filename: "receipt.pdf",
      mimeType: "application/pdf",
      byteSize: 2048,
      sha256: hex(sha256Bytes(new TextEncoder().encode("placeholder"))),
      sourceMessageIdDigest: msgDigest,
    };

    await user.click(textarea);
    await user.paste(JSON.stringify({ ...good, subject: "must fail" }));
    await user.click(within(dialog).getByRole("button", { name: "取り込む" }));
    expect(await within(dialog).findByRole("alert")).toHaveAttribute("data-otegami-import", "forbidden-field");

    await user.clear(textarea);
    await user.click(textarea);
    await user.paste(JSON.stringify(good));
    await user.click(within(dialog).getByRole("button", { name: "取り込む" }));
    expect(await within(dialog).findByRole("status")).toHaveAttribute("data-otegami-import", "ok");
  });
});
