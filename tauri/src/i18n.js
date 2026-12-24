export const messages={
  "ja": {
    "account.intro": "Passkey でこの端末を Awai アカウントに接続します。",
    "nav.files": "ファイル",
    "nav.devices": "端末",
    "nav.settings": "設定",
    "nav.drive": "ドライブ",
    "search.byName": "ファイル名で検索",
    "search.allChip": "すべて",
    "search.more": "その他",
    "search.allDevices": "全端末",
    "search.retry": "再試行",
    "search.local": "この端末を検索",
    "search.clearKind": "種類フィルタを外す",
    "search.verified": "署名を確認済み · {count} 台",
    "search.snapshotVerified": "クラウドの保存内容を確認しました",
    "search.checkedAt": "最新確認 {time}",
    "search.unavailable": "最新保存を確認できません",
    "error.account-head-policy-unavailable": "端末の認可・失効状態を確認できませんでした。",
    "error.invalid-account-heads": "最新保存の署名、期限、アカウントを確認できませんでした。",
    "error.storage-receipt-invalid:receipt-missing": "保存先から、確認に必要な受領証が届きませんでした。同期済みにしていません。元のファイルを保持しています。",
    "account.title": "Awai アカウント",
    "account.start": "既存の Passkey で端末を認可",
    "account.instructions": "Passkey を登録したブラウザでこの URL を開き、確認コードの一致を確認してください。",
    "account.url": "承認ページの URL",
    "account.code": "確認コード {code}",
    "account.receive": "承認を受け取る",
    "account.unlinked": "この端末は未認可です。",
    "account.linked": "端末認可済み · {did}",
    "account.waiting": "ブラウザでの承認を待っています。",
    "account.cancelled": "端末認可を取り消しました。",
    "account.mismatch": "この端末を認可した Awai アカウントの Passkey を使ってください。",
    "account.failed": "端末認可を確認できませんでした。承認ページと確認コードを再確認してください。",
    "sync.dirty":"この端末 · 未同期","sync.action":"暗号化して同期","sync.restore":"クラウドから復旧","sync.restoreLegacy":"以前の形式から復旧","sync.restoredCopy":"元のファイルを保持し、新しいフォルダに復元しました。","sync.evict":"空き容量を増やす","sync.busy":"暗号化・同期中…","sync.restoring":"暗号文を取得・検証しています…","sync.ready":"暗号化同期済み · オフライン利用可","sync.success":"暗号化して同期しました。","sync.restored":"復旧しました。","sync.evicted":"端末内コピーなし · 再取得には接続が必要","sync.confirm":"同期済みの端末内コピーを削除しますか？","sync.confirm-body":"未同期の変更がある場合は削除しません。再取得には接続が必要です。","error.unsynced-data":"未同期の変更があります。端末のデータを保持しました。","error.sync-size-limit":"この同期方式で扱える容量を超えています。元のファイルを保持しています。","error.recovery-required":"暗号鍵または復旧情報が必要です。既存データを保持しています。","error.storage-receipt-invalid":"保存先の受領証を確認できませんでした。同期済みにしていません。元のファイルを保持しています。",

    "app.title": "Awai Drive",
    "app.skip": "ファイル一覧へ",
    "storage.state": "この端末 · AwaiFS 未接続",
    "storage.root": "この端末",
    "storage.about": "保存先について",
    "storage.warning": "ファイルはこのアプリ内に保存します。暗号化同期は設定された保存先へ、操作ごとの同意後に行います。アプリの削除・Live OS の再起動では失われる場合があります。",
    "status.loading": "読み込んでいます…",
    "status.empty": "ファイルはまだありません。",
    "status.importing": "ファイルを選んで保存します…",
    "status.saved": "この端末に保存しました。",
    "search.label": "ファイル名",
    "search.scope": "検索範囲",
    "search.cloud": "クラウド",
    "search.kind": "種類",
    "search.all": "すべての種類",
    "search.image": "画像",
    "search.video": "動画",
    "search.audio": "音声",
    "search.document": "文書",
    "search.results": "検索結果",
    "search.cloud.running": "クラウドの保存内容を取得・検証しています…",
    "search.cloud.help": "保存済みスナップショットの結果です。ファイルを開くにはクラウドから復旧してください。",
    "search.cloud.folder": "フォルダ · クラウドに保存済み",
    "search.cloud.file": "ファイル · クラウドに保存済み",
    "search.source-device": "保存元の端末 {device}",
    "error.invalid-account-snapshot-grant": "このアカウントから検索できる端末情報を確認できませんでした。",
    "error.snapshot-basis-mismatch": "保存先のスナップショットを確認できませんでした。",
    "error.cloud-snapshot-unavailable": "この端末から検索できるクラウド保存データがありません。",
    "error.operation-denied": "クラウドへのアクセスをキャンセルしました。",
    "search.submit": "検索",
    "search.clear": "クリア",
    "search.heading": "「{query}」の検索結果",
    "search.running": "端末内を検索しています…",
    "search.empty": "一致するファイルやフォルダはありません。",
    "search.count": "{count} 件",
    "search.limited": "{count} 件を表示中。検索上限に達しました。名前を絞るか、フォルダから探してください。",
    "folder.up": "上のフォルダへ",
    "folder.create": "フォルダを作成",
    "file.import": "ファイルを追加",
    "file.note": "テキストを保存",
    "file.caption": "{size} · この端末に保存済み",
    "folder.caption": "フォルダ",
    "actions.label": "ファイル操作",
    "folder.nav": "フォルダ",
    "action.refresh": "更新",
    "action.save": "保存",
    "action.cancel": "キャンセル",
    "field.name": "名前",
    "field.content": "内容",
    "error.file-busy": "別の保存処理が進行中です。少し待って再試行してください。",
    "error.invalid-name": "使用できない名前です。",
    "error.file-exists": "同じ名前が既にあります。",
    "error.invalid-path": "保存先を開けません。",
    "error.storage-full": "空き容量が不足しています。",
    "error.file-too-large": "この版は1 GiBまで取り込めます。",
    "error.import-cancelled": "取り込みをキャンセルしました。",
    "error.local-provider-required": "この端末のファイルを選んでください。",
    "error.import-unavailable": "この版の macOS では取り込みに対応していません。",
    "error.unknown": "操作を完了できませんでした。元のファイルは変更していません。",
    "language.title": "表示言語",
    "language.label": "アプリの言語",
    "language.ja": "日本語",
    "language.en": "English",
    "share.heading": "スナップショットの共有",
    "share.input": "受信者情報または共有情報",
    "share.output": "共有の出力",
    "share.recipients": "共有先",
    "share.advice": "相手のアカウント DID と鍵の指紋を本人と照合してください。同期すると新しい共有情報が表示されます。失効は今後のスナップショットに適用されます。",
    "share.senderPlaceholder": "共有元から確認したアカウント DID",
    "share.showKey": "受信者情報を表示",
    "share.showKeyDone": "受信者情報を表示しました。",
    "share.addRecipient": "受信者を追加",
    "share.addRecipientDone": "次の同期の受信者を追加しました。",
    "share.revoke": "次回以降の共有を失効",
    "share.revokeDone": "今後のスナップショットから受信者を除外しました。",
    "share.restore": "共有スナップショットを復元",
    "share.restoredFolder": "復元した共有フォルダ {folder}",
    "share.renewProof": "受信者情報の更新が必要です {recipients}",
    "share.approvalIncomplete": "共有の承認を完了できませんでした {recipients}"
  },
  "en": {
    "account.intro": "Use your Passkey to connect this device to your Awai account.",
    "nav.files": "Files",
    "nav.devices": "Devices",
    "nav.settings": "Settings",
    "nav.drive": "Drive",
    "search.byName": "Search file names",
    "search.allChip": "All",
    "search.more": "More",
    "search.allDevices": "All devices",
    "search.retry": "Try again",
    "search.local": "Search this device",
    "search.clearKind": "Clear type filter",
    "search.verified": "Signature verified · {count} {count:device|devices}",
    "search.snapshotVerified": "Cloud snapshot verified",
    "search.checkedAt": "Last checked {time}",
    "search.unavailable": "Could not verify the latest snapshot",
    "error.account-head-policy-unavailable": "Could not verify device authorization or revocation.",
    "error.invalid-account-heads": "Could not verify the signature, expiry, or account for the latest snapshot.",
    "error.storage-receipt-invalid:receipt-missing": "The storage service did not return the receipt needed to confirm this upload. Nothing was marked as synced; original files have been kept.",
    "account.title": "Awai account",
    "account.start": "Authorize this device with an existing Passkey",
    "account.instructions": "Open this URL in the browser where your Passkey was set up and compare the code.",
    "account.url": "Approval URL",
    "account.code": "Confirmation code {code}",
    "account.receive": "Receive approval",
    "account.unlinked": "This device is awaiting authorization.",
    "account.linked": "Device authorized · {did}",
    "account.waiting": "Waiting for browser approval.",
    "account.cancelled": "Device authorization cancelled.",
    "account.mismatch": "Use the Awai Passkey that previously authorized this device.",
    "account.failed": "Authorization could not be verified. Check the approval page and code.",
    "sync.dirty":"This device · Unsynced","sync.action":"Encrypt and sync","sync.restore":"Restore from storage","sync.restoreLegacy":"Restore legacy snapshot","sync.restoredCopy":"Restored to a new folder. Original files were kept.","sync.evict":"Free up space","sync.busy":"Encrypting and syncing…","sync.restoring":"Fetching and verifying encrypted files…","sync.ready":"Encrypted sync complete · Available offline","sync.success":"Encrypted files synced.","sync.restored":"Files restored.","sync.evicted":"No device copy · Connect to retrieve files","sync.confirm":"Remove synced device copies?","sync.confirm-body":"Unsynced changes will be kept. A connection is required to retrieve files again.","error.unsynced-data":"Unsynced changes exist. Device data has been kept.","error.sync-size-limit":"This snapshot exceeds the sync profile’s capacity. Original files have been kept.","error.recovery-required":"Key or recovery information is required. Existing data has been kept.","error.storage-receipt-invalid":"The storage receipt could not be verified. Nothing was marked as synced; original files have been kept.",

    "app.title": "Awai Drive",
    "app.skip": "Skip to files",
    "storage.state": "This device · AwaiFS not connected",
    "storage.root": "This device",
    "storage.about": "About storage",
    "storage.warning": "Files are stored inside this app. Encrypted sync uses the configured storage endpoint after approval for each operation. Uninstalling the app or restarting a Live OS may lose these files.",
    "status.loading": "Loading files…",
    "status.empty": "No files yet.",
    "status.importing": "Choose a file to save…",
    "status.saved": "Saved on this device.",
    "search.label": "File name",
    "search.scope": "Search in",
    "search.cloud": "Cloud",
    "search.kind": "File type",
    "search.all": "All types",
    "search.image": "Images",
    "search.video": "Videos",
    "search.audio": "Audio",
    "search.document": "Documents",
    "search.results": "Search results",
    "search.cloud.running": "Fetching and verifying the cloud snapshot…",
    "search.cloud.help": "Results are from the saved snapshot. Restore from storage to open a file.",
    "search.cloud.folder": "Folder · Saved in cloud",
    "search.cloud.file": "File · Saved in cloud",
    "search.source-device": "Source device {device}",
    "error.invalid-account-snapshot-grant": "The account's authorized devices could not be verified.",
    "error.snapshot-basis-mismatch": "The stored snapshot could not be verified.",
    "error.cloud-snapshot-unavailable": "There is no cloud snapshot this device can search.",
    "error.operation-denied": "Cloud access was cancelled.",
    "search.submit": "Search",
    "search.clear": "Clear",
    "search.heading": "Search results for “{query}”",
    "search.running": "Searching this device…",
    "search.empty": "No matching files or folders.",
    "search.count": "{count} {count:result|results}",
    "search.limited": "Showing {count} {count:result|results}. Search reached its limit. Refine the name or browse folders.",
    "folder.up": "Parent folder",
    "folder.create": "Create folder",
    "file.import": "Add file",
    "file.note": "Save text",
    "file.caption": "{size} · Saved on this device",
    "folder.caption": "Folder",
    "actions.label": "File actions",
    "folder.nav": "Folders",
    "action.refresh": "Refresh",
    "action.save": "Save",
    "action.cancel": "Cancel",
    "field.name": "Name",
    "field.content": "Content",
    "error.file-busy": "Another save is in progress. Please try again shortly.",
    "error.invalid-name": "This name cannot be used.",
    "error.file-exists": "A file with this name already exists.",
    "error.invalid-path": "This location cannot be opened.",
    "error.storage-full": "There is not enough free space.",
    "error.file-too-large": "This version imports files up to 1 GiB.",
    "error.import-cancelled": "Import cancelled.",
    "error.local-provider-required": "Choose a file stored on this device.",
    "error.import-unavailable": "Import is not available in this macOS version.",
    "error.unknown": "The operation could not be completed. The original file has not been changed.",
    "language.title": "Language",
    "language.label": "App language",
    "language.ja": "日本語",
    "language.en": "English",
    "share.heading": "Snapshot sharing",
    "share.input": "Recipient or snapshot grant",
    "share.output": "Sharing output",
    "share.recipients": "Shared with",
    "share.advice": "Confirm the account DID and key fingerprint with the other person. Sync to issue new grants. Removing a recipient affects future snapshots.",
    "share.senderPlaceholder": "Expected sender account DID",
    "share.showKey": "Show my public key",
    "share.showKeyDone": "Recipient information is ready.",
    "share.addRecipient": "Add recipient",
    "share.addRecipientDone": "Recipient added for the next sync.",
    "share.revoke": "Revoke for future snapshots",
    "share.revokeDone": "Recipient removed for future snapshots.",
    "share.restore": "Restore shared snapshot",
    "share.restoredFolder": "Shared folder: {folder}",
    "share.renewProof": "Renew recipient information for {recipients}",
    "share.approvalIncomplete": "Share approval did not complete for {recipients}"
  }
};
export const LANGUAGE_STORAGE_KEY='awai.hozon.language';
export const SUPPORTED_LANGUAGES=Object.freeze(['ja','en']);
function defaultStorage(){try{return globalThis.localStorage??null;}catch{return null;}}
export function normalizeLanguagePreference(value){
  if(typeof value!=='string')return null;
  const normalized=value.trim().toLowerCase();
  if(/^ja(?:-[a-z0-9]+)*$/.test(normalized))return 'ja';
  if(/^en(?:-[a-z0-9]+)*$/.test(normalized))return 'en';
  return null;
}
export function readLanguagePreference(storage=defaultStorage()){
  try{return normalizeLanguagePreference(storage?.getItem?.(LANGUAGE_STORAGE_KEY));}catch{return null;}
}
export function writeLanguagePreference(value,storage=defaultStorage()){
  if(value===null||value===undefined||value===''||value==='auto'){
    try{storage?.removeItem?.(LANGUAGE_STORAGE_KEY);}catch{}
    return null;
  }
  const normalized=normalizeLanguagePreference(value);
  if(normalized===null)throw Error('invalid-language');
  try{storage?.setItem?.(LANGUAGE_STORAGE_KEY,normalized);}catch{}
  return normalized;
}
export function resolveAppLanguage({storage=defaultStorage(),deviceLocale=globalThis.navigator?.language}={}){
  const persisted=readLanguagePreference(storage);
  if(persisted!==null)return persisted;
  const normalized=typeof deviceLocale==='string'?deviceLocale.trim().toLowerCase():'';
  return normalized.startsWith('ja')?'ja':'en';
}
const BYTE_UNITS=['byte','kilobyte','megabyte','gigabyte','terabyte'];
// Decimal units with one fraction digit (5,242,880 -> "5.2 MB"); below 1,000 the exact count, with its plural ("1 byte", "35 bytes").
function formatBytes(lang,n){
  let value=n,unit=0;
  while(Math.round(value*10)/10>=1000&&unit<BYTE_UNITS.length-1){value/=1000;unit++;}
  return new Intl.NumberFormat(lang,{style:'unit',unit:BYTE_UNITS[unit],unitDisplay:unit?'short':'long',maximumFractionDigits:1}).format(value);
}
// {name} inserts a value; {name:one|other} picks a word by whether that value is 1.
export function translator(locale='ja'){
  const normalized=typeof locale==='string'?locale.trim().toLowerCase():'';
  const lang=normalized.startsWith('ja')?'ja':'en';
  return {lang,t:(key,values={})=>{const template=messages[lang][key];if(template===undefined)throw Error('unknown-message');return template.replace(/\{([a-z]+)(?::([^|{}]*)\|([^{}]*))?\}/g,(_,name,one,other)=>one===undefined?String(values[name]??''):String(values[name])==='1'?one:other);},bytes:n=>formatBytes(lang,n)};
}
export function createAppTranslator(options={}){return translator(resolveAppLanguage(options));}
export function applyTranslations(doc,{lang,t}){
  doc.documentElement.lang=lang;
  doc.querySelectorAll('[data-i18n]').forEach(n=>{n.textContent=t(n.dataset.i18n);});
  doc.querySelectorAll('[data-i18n-aria]').forEach(n=>{n.setAttribute('aria-label',t(n.dataset.i18nAria));});
  doc.querySelectorAll('[data-i18n-placeholder]').forEach(n=>{n.setAttribute('placeholder',t(n.dataset.i18nPlaceholder));});
  return {lang};
}
