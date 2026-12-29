// 端末: the devices that hold this Drive, their sync snapshots, the sealed
// content records, and the way to the existing sync / vault screen.
import { captureSyncSnapshot, DeviceHost, EncryptedFileRecord, File, registerDeviceHost, revokeEncryptedFile, setDeviceOnline, SyncSnapshot } from "@app/osdk";
import { useOsdkObjects } from "@osdk/react";
import { useState } from "react";
import { sha256Hex } from "../../osdk/sha256.mts";
import { useDriveKeep } from "../osdk/driveKeep";
import type { LocalOntologyEngine } from "../osdk/localOntologyEngine";
import { AppBar, Button, Confirm, Empty, Loading, TextPrompt, formatBytes, formatDateTime, newId, nowIso, useAction } from "../ui/kit";
import { AccountSync } from "./accountSync";
import { StorageState } from "./storageState";
import { RestoreVerificationSection, WebVaultStatus } from "./webVaultStatus";

const PLATFORM_LABEL: Readonly<Record<string, string>> = { android: "Android", macos: "Mac", ios: "iPhone", web: "ブラウザ" };

export function DevicesScreen({ onLoadSample, empty, engine }: { onLoadSample: () => Promise<void>; empty: boolean; engine?: LocalOntologyEngine }) {
  const { data: devices, isLoading } = useOsdkObjects(DeviceHost, { orderBy: { registeredAt: "asc" } });
  const { data: snaps } = useOsdkObjects(SyncSnapshot, { orderBy: { capturedAt: "desc" } });
  const { data: files } = useOsdkObjects(File, { where: { lifecycleState: "active" } });
  const register = useAction(registerDeviceHost);
  const online = useAction(setDeviceOnline);
  const capture = useAction(captureSyncSnapshot);
  const [adding, setAdding] = useState(false);
  const [loading, setLoading] = useState(false);

  const activeFiles = files ?? [];
  const activeBytes = activeFiles.reduce((n, f) => n + Number(f.sizeBytes ?? 0), 0);

  const snapshot = (deviceHostId: string) => {
    const list = files ?? [];
    const digest = sha256Hex(list.map((f) => `${f.fileId}:${f.contentSha256}`).sort().join("\n"));
    return capture.run(
      { snapshotId: newId("snap"), deviceHostId, snapshotDigest: digest, capturedAt: nowIso(), fileCount: list.length, totalSizeBytes: list.reduce((n, f) => n + Number(f.sizeBytes ?? 0), 0), isComplete: true },
      "同期の記録を作りました",
    );
  };

  return (
    <>
      <AppBar title="端末と同期" />
      <main className="app-main section-stack">
        <WebVaultStatus activeFileCount={activeFiles.length} activeFileBytes={activeBytes} />
        <StorageState />
        <AccountSync />
        {engine ? <RestoreVerificationSection engine={engine} /> : null}
        <section aria-labelledby="h-sync" className="banner">
          <h2 id="h-sync" className="section-title">同期と保管庫</h2>
          <p className="awai-caption">端末どうしの同期、クラウドへの暗号化バックアップ、復旧はこちらで行います。</p>
          <a className="awai-button awai-button--tonal" href="index.html">同期と保管庫を開く</a>
        </section>
        <section aria-labelledby="h-devices">
          <div className="section-head">
            <h2 id="h-devices" className="section-title">この Drive を持つ端末</h2>
            <Button kind="text" onClick={() => setAdding(true)}>端末を登録</Button>
          </div>
          {isLoading && !devices ? <Loading what="端末" /> : null}
          {devices && devices.length === 0 ? <Empty>端末はまだ登録されていません。アップロードすると、この端末が自動で登録されます。</Empty> : null}
          <ul className="row-list" aria-label="端末">
            {(devices ?? []).map((d) => {
              const last = (snaps ?? []).find((s) => s.deviceHostId === d.deviceHostId);
              return (
                <li className="row" key={d.deviceHostId}>
                  <span className="row__icon" aria-hidden="true">{d.isOnline ? "●" : "○"}</span>
                  <span className="row__main">
                    <span className="row__title">{d.deviceName}</span>
                    <span className="row__meta">
                      {PLATFORM_LABEL[String(d.platformType)] ?? d.platformType} · {d.isOnline ? "使用中" : "停止中"}
                      {last ? ` · 最後の記録 ${formatDateTime(last.capturedAt)}（${last.fileCount} 件、${formatBytes(last.totalSizeBytes)}）` : " · 同期の記録なし"}
                    </span>
                  </span>
                  <span className="row__actions">
                    {d.isOnline ? (
                      <button type="button" className="small-button" onClick={() => snapshot(d.deviceHostId)}>
                        同期を記録
                      </button>
                    ) : null}
                    <button type="button" className="small-button" onClick={() => online.run({ objectToModifyParameter: d.deviceHostId, isOnline: !d.isOnline }, d.isOnline ? "端末を停止しました" : "端末を使用中にしました")}>
                      {d.isOnline ? "停止" : "使用中にする"}
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
        <SealedRecords />
        <section aria-labelledby="h-sample">
          <h2 id="h-sample" className="section-title">お試し用のデータ</h2>
          <p className="awai-caption">架空のファイルとフォルダを入れて、画面を試せます。外部には送りません。</p>
          <Button
            kind="tonal"
            disabled={!empty || loading}
            aria-busy={loading}
            onClick={async () => {
              setLoading(true);
              await onLoadSample();
              setLoading(false);
            }}
          >
            {empty ? "サンプルを入れる" : "サンプルは入っています"}
          </Button>
        </section>
      </main>
      {adding ? (
        <TextPrompt
          title="端末を登録"
          label="端末の名前"
          submitLabel="登録"
          onClose={() => setAdding(false)}
          onSubmit={(name) => register.run({ deviceHostId: newId("dev"), deviceName: name, platformType: /Android/i.test(navigator.userAgent) ? "android" : "web", registeredAt: nowIso(), attestationScore: 1 }, "端末を登録しました")}
        />
      ) : null}
    </>
  );
}

/** Sealed content records no file uses any more can be revoked (the key is discarded). */
function SealedRecords() {
  const { data: records } = useOsdkObjects(EncryptedFileRecord, { where: { sealState: "sealed" }, orderBy: { sealedAt: "desc" } });
  const { data: files } = useOsdkObjects(File, { where: { lifecycleState: "active" } });
  const revoke = useAction(revokeEncryptedFile);
  const keep = useDriveKeep();
  const [target, setTarget] = useState<string | null>(null);
  if (!records || !files) return null;
  const used = new Set(files.map((f) => f.encryptedRecordId));
  const unused = records.filter((r) => !used.has(r.encryptedRecordId));
  return (
    <section aria-labelledby="h-records">
      <h2 id="h-records" className="section-title">使われていない保存データ</h2>
      <p className="awai-caption">ゴミ箱から完全に削除したファイルや古い版の保存データです。破棄すると読めなくなります。</p>
      {unused.length === 0 ? <Empty>ありません。</Empty> : null}
      <ul className="row-list" aria-label="使われていない保存データ">
        {unused.map((r) => (
          <li className="row" key={r.encryptedRecordId}>
            <span className="row__icon" aria-hidden="true">🔒</span>
            <span className="row__main">
              <span className="row__title">{formatBytes(r.ciphertextSizeBytes)}</span>
              <span className="row__meta">{formatDateTime(r.sealedAt)} に保存</span>
            </span>
            <span className="row__actions">
              <button type="button" className="small-button small-button--danger" onClick={() => setTarget(r.encryptedRecordId)}>
                破棄
              </button>
            </span>
          </li>
        ))}
      </ul>
      {target ? (
        <Confirm
          title="保存データを破棄"
          confirmLabel="破棄"
          destructive
          body={<>このデータは二度と読めなくなります。版の履歴に残っている場合、その版も開けなくなります。</>}
          onClose={() => setTarget(null)}
          onConfirm={async () => {
            const sha256 = records.find((r) => r.encryptedRecordId === target)?.ciphertextSha256;
            const ok = await revoke.run({ objectToModifyParameter: target, sealState: "revoked", revokedAt: nowIso() }, "破棄しました");
            // The same content may belong to another file.
            if (ok && sha256 && !records.some((r) => r.encryptedRecordId !== target && r.ciphertextSha256 === sha256)) await keep?.drop(sha256).catch(() => undefined);
            return ok;
          }}
        />
      ) : null}
    </section>
  );
}
