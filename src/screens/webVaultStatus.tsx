// Local WebCrypto vault status, honest sync/rollback disclosure (#62),
// and count + SHA-256 export/restore verification (#65) for the Web Drive UI.
import { useEffect, useState } from "react";
import { checkOf } from "../../osdk/export-check.mts";
import { useDriveKeep, type WebVaultStats } from "../osdk/driveKeep";
import type { LocalOntologyEngine } from "../osdk/localOntologyEngine";
import { collectEngineRecords, createVerifiedExport, verifyRestorePayload, type RestoreVerifyResult } from "../osdk/restoreBackup";
import { CANNOT_NOTICE_ROLLBACK_TEXT } from "../osdk/webVault";
import { Button, Dialog, Field, formatBytes, formatDateTime, useApp } from "../ui/kit";

const VERIFY_ERROR_JA: Readonly<Record<Exclude<RestoreVerifyResult, { ok: true }>["code"], string>> = {
  "invalid-json": "JSON として読み取れませんでした。",
  "invalid-schema": "Hozon のバックアップ形式ではありません。",
  "no-check": "件数と SHA-256 の照合情報がありません。復元を受け付けません。",
  "count-differs": "件数が一致しません。欠落または追加の可能性があるため、復元を拒否しました。",
  "hash-differs": "SHA-256 ハッシュが一致しません。内容が変わっているため、復元を拒否しました。",
};

export function WebVaultStatus({ activeFileCount, activeFileBytes }: { activeFileCount: number; activeFileBytes: number }) {
  const keep = useDriveKeep();
  const [stats, setStats] = useState<WebVaultStats | null>(null);
  const connection = keep?.connectionState?.() ?? {
    mode: "local-webcrypto" as const,
    encryptionLabel: keep?.mode === "android-drive-store" ? "端末内ストレージ（Android DriveStore）" : "ブラウザ内レコード保管（暗号化コンテンツ未接続）",
    remoteSyncConnected: false,
    remoteOrigin: null,
    receiptVerified: false,
    receiptCid: null,
    verifiedAt: null,
    cannotNoticeRollback: true as const,
    rollbackNotice: CANNOT_NOTICE_ROLLBACK_TEXT,
  };

  useEffect(() => {
    let alive = true;
    if (keep?.vaultStats) {
      void keep.vaultStats().then((s) => {
        if (alive) setStats(s);
      }, () => undefined);
    }
    return () => {
      alive = false;
    };
  }, [keep, activeFileCount, activeFileBytes]);

  return (
    <section aria-labelledby="h-web-vault" className="banner" data-connection-mode={connection.mode}>
      <h2 id="h-web-vault" className="section-title">保存と同期の状態</h2>
      <p role="status">
        <strong>
          {connection.remoteSyncConnected && connection.receiptVerified
            ? "リモート AwaiFS / B2 同期済み（受領証検証済み）"
            : "ローカルのみ・リモート AwaiFS / B2 未接続"}
        </strong>
      </p>
      <dl className="facts vault-facts">
        <dt>暗号化</dt>
        <dd>{connection.encryptionLabel}</dd>
        <dt>ファイル</dt>
        <dd>{activeFileCount} 件 · {formatBytes(activeFileBytes)}</dd>
        {stats ? (
          <>
            <dt>暗号化ブロック</dt>
            <dd>{stats.blockCount} 件（暗号文 {formatBytes(stats.ciphertextBytes)}）</dd>
            <dt>保管領域</dt>
            <dd>{stats.persistence === "indexeddb" ? "IndexedDB（ブラウザ内）" : "セッションメモリ（再読み込みで消去）"}</dd>
            <dt>容量目安</dt>
            <dd>{stats.quotaBytes !== null ? `${formatBytes(stats.usageBytes ?? 0)} / ${formatBytes(stats.quotaBytes)}` : "未計測"}</dd>
          </>
        ) : null}
        {connection.remoteOrigin ? (
          <>
            <dt>同期先</dt>
            <dd>{connection.remoteOrigin}</dd>
          </>
        ) : null}
        {connection.receiptCid ? (
          <>
            <dt>受領証</dt>
            <dd className="mono-break">{connection.receiptCid}</dd>
          </>
        ) : null}
        {connection.verifiedAt ? (
          <>
            <dt>最終確認</dt>
            <dd>{formatDateTime(connection.verifiedAt)}</dd>
          </>
        ) : null}
      </dl>
      <p className="awai-caption">{connection.rollbackNotice}</p>
    </section>
  );
}

export function RestoreVerificationSection({ engine }: { engine: LocalOntologyEngine }) {
  const { notify } = useApp();
  const [exported, setExported] = useState<string | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [rawInput, setRawInput] = useState("");
  const [result, setResult] = useState<RestoreVerifyResult | null>(null);

  const live = checkOf(collectEngineRecords(engine));

  const runExport = () => {
    const out = createVerifiedExport(engine);
    setExported(out.json);
    notify("検証用エクスポートを作成しました");
  };

  const downloadExport = () => {
    if (!exported || typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;
    const blob = new Blob([exported], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement("a");
      a.href = url;
      a.download = "hozon-backup-verified.json";
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const runVerify = () => {
    setResult(verifyRestorePayload(rawInput));
  };

  return (
    <section aria-labelledby="h-restore-check" className="banner">
      <h2 id="h-restore-check" className="section-title">バックアップと復元検証</h2>
      <p className="awai-caption">
        現在の記録: {live.count} 件 · SHA-256 <code data-testid="live-backup-sha256">{live.sha256.slice(0, 16)}…</code>
      </p>
      <p className="awai-caption">復元検証は現在のデータを上書きせず、件数と SHA-256 の両方が一致した場合のみ有効と判定します。</p>
      <div className="row__actions">
        <Button kind="tonal" onClick={runExport}>検証用エクスポート</Button>
        <Button kind="text" onClick={() => { setResult(null); setRawInput(""); setVerifyOpen(true); }}>復元データを検証</Button>
      </div>
      {exported ? (
        <Dialog
          title="検証用エクスポート"
          onClose={() => setExported(null)}
          footer={
            <>
              <Button kind="text" onClick={() => setExported(null)}>閉じる</Button>
              <Button kind="primary" onClick={downloadExport}>JSON をダウンロード</Button>
            </>
          }
        >
          <p className="awai-caption">件数と SHA-256 照合情報を含む記録バックアップです（暗号鍵やパスフレーズは含みません）。</p>
          <Field label="エクスポート JSON">{(id) => <textarea id={id} readOnly rows={8} value={exported} />}</Field>
        </Dialog>
      ) : null}
      {verifyOpen ? (
        <Dialog
          title="復元データを検証"
          onClose={() => setVerifyOpen(false)}
          footer={
            <>
              <Button kind="text" onClick={() => setVerifyOpen(false)}>閉じる</Button>
              <Button kind="primary" disabled={!rawInput.trim()} onClick={runVerify}>件数とハッシュを検証</Button>
            </>
          }
        >
          <Field label="バックアップ JSON">{(id) => <textarea id={id} rows={8} value={rawInput} onChange={(e) => { setRawInput(e.target.value); setResult(null); }} />}</Field>
          {result ? (
            result.ok ? (
              <div role="status" className="banner" data-restore-verify="ok">
                <p><strong>一致を確認しました</strong></p>
                <p className="mono-break">件数: {result.count} 件 · SHA-256: {result.sha256}</p>
              </div>
            ) : (
              <div role="alert" className="banner banner--error" data-restore-verify={result.code}>
                <p><strong>検証に失敗しました（{result.code}）</strong></p>
                <p>{VERIFY_ERROR_JA[result.code]}</p>
                {result.expectedCount !== undefined && result.actualCount !== undefined ? (
                  <p className="awai-caption">期待件数: {result.expectedCount} / 実測件数: {result.actualCount}</p>
                ) : null}
                {result.expectedSha256 && result.actualSha256 ? (
                  <p className="awai-caption mono-break">期待 SHA-256: {result.expectedSha256.slice(0, 16)}… / 実測: {result.actualSha256.slice(0, 16)}…</p>
                ) : null}
              </div>
            )
          ) : null}
        </Dialog>
      ) : null}
    </section>
  );
}
