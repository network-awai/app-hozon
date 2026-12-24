# アプリのデータの同期（AWAI-4117）

Drive の storage host に入っているアプリのデータを、暗号化したまま Yataverse に写し、別の端末で戻す。
Android だけで動く。仕組みと限界の正本は awai-fs の
[account-sync.md](https://github.com/network-awai/awai-fs/blob/main/docs/account-sync.md)、
サーバ側は app-itonami-yataverse の `docs/volume-commits.md`。

**今は、配布する build では出ない。** build のときに `AWAI_DRIVE_VOLUME_ORIGIN`（https の origin）を渡した
APK だけが「端末と同期」の画面に同期を出す。サーバも、許可した volume にしか応答しない。

## 部品

| 部品 | 役目 |
|---|---|
| `src/screens/accountSync.tsx` | 同意、状態、アカウントキー、取り込みの確認 |
| `DriveSync.java` | 同意と鍵の保管、通信、storage host への接続 |
| `DriveSyncJob.java` | 保存から約 3 秒後に、通信できるときだけ動く。端末を再起動しても予定は残る |
| `src-tauri/src/sync.rs`、`vendor/awai-fs/sync` | 何を送り、何を戻すかの判断と暗号化 |
| `DriveHostService`（`:host`） | 通信はしない。同期用の操作は、Drive 自身の package からの呼び出しだけに答える |

## 同意

- 同意は `no_backup/drive-sync-v1/consent` という 1 つの file。送るたびに、その直前に確かめる。
- 「同期を止める」を押すと file が消える。動いている同期も、次の要求の前に止まる。
- 端末の backup には入らない。別の端末では、もう一度同意する。
- 設計（[drive-host-ipc.md](drive-host-ipc.md) §2.7）は、同意を canonical broker に集めるとしている。Android にその broker は
  まだないので、Drive の画面で聞く。

## アカウントキー

- 32 byte の乱数。Android Keystore の鍵で封をして端末に置く。画面では、求めたときだけ文字で見せる。
- Awai のアカウント（passkey）とはまだつながっていない。つながるまでの代わりである。
- 端末をなくしたときは、アカウントキーで暗号化データを戻し、各アプリの復旧キーで中身を開く。両方が要る。

## まだできないこと

- 送ったデータの削除、アカウントの切り替え、知られてしまったキーの交換。
- 2 台での変更の統合。片方を選ぶと、もう片方だけにあった変更は消える。画面はその前に確認する。
- 新しい端末は、サーバが最初に見せた内容を信じるしかない。古い内容でも、その端末だけでは分からない。

## 試験用の設定

debug build だけは、`settings put global awai_drive_volume_origin http://127.0.0.1:<port>` で送り先を変えられる。
release build はこの設定を読まない。
