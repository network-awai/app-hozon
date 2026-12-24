# 利用者のデータについて、誰が何を決めるか

調査日: 2026-12-25（AWAI-3993）。この文書は分担を記録するもので、実装は変えない。

**一行で: 利用者のデータを残すか消すかは Drive が決め、bytes を運んで保つのは Yataverse、ホストのディスクを空けるのは Tanaoroshi。**

## 分担

| 担当 | 決めること | 決めないこと | 実物 |
| --- | --- | --- | --- |
| Awai Drive（この repo） | 保存、同期の対象、端末からの退避、削除、復元。操作ごとに利用者の同意を取る | bytes の置き場所、保存先の料金、ホストの空き容量 | [`tauri/README.md`](../README.md)、[`encrypted-sync.md`](encrypted-sync.md) |
| Yataverse | 受け取った暗号文の検証、保管、受領証の発行、読み出し | 中身の意味、利用者のデータの削除時期 | [`app-itonami-yataverse` の保持の設計](https://github.com/network-awai/app-itonami-yataverse/blob/main/docs/retention-design.md) |
| Tanaoroshi | Mac と gad の worktree、build の成果物、空き容量 | Drive の volume や cache の退避と削除 | [`SOUL.md`](https://github.com/network-awai/awai-os/blob/main/apps/tanaoroshi/bot/SOUL.md) |
| kotobase-storage-d1 | なし（退役） | — | [README](https://github.com/network-awai/app-itonami-kotobase-storage-d1#kotobase-storage-d1) |

Diskkeeper の役割は Tanaoroshi に統合された。kotobase-storage-d1 は 2026-08-14 に容量の上限へ達して退役し、
いまは互換の proxy だけが残る。D1 には新しいデータを書かない。

## 通信と保存の実際

- Drive の既定の build には保存先がなく、通信しない。保存先を指定した build だけが、同意のあとで暗号文を PUT / GET する。
- 端末の平文は app の private 領域にあり、OS の cloud backup には入らない（AWAI-3844）。
- WNFS の profile では端末からの退避を止めている。直後に読み戻せても、長く残る証明にはならないためである。

## 重なりやすい判断

| 場面 | 決める側 | もう一方がすること |
| --- | --- | --- |
| 端末の空きが足りない | Drive が、確認済みの写しがある block だけを退避する | Tanaoroshi は Drive の領域に触らず、不足を知らせる |
| 保存先が保持期限を過ぎる | Drive が、延長するか別の保存先へ写すかを決める | Yataverse は期限と受領証の状態を答える |
| 利用者が削除する | Drive が同意を取り、対象を確定する | Yataverse は指示された参照を外す。共有中の block は残す |

この表は分担の取り決めである。保持期限の自動延長と、削除時に参照を外す処理は、まだ実装されていない。

## 関連する issue の状態（調査日時点）

| Issue | 状態 | 終わったこと | 残り |
| --- | --- | --- | --- |
| AWAI-3557 | 進行中 | macOS の鍵の保管は PR #21 にあり、main にはない | #21 の競合と、鍵の保管についての指摘 |
| AWAI-3599 | 進行中 | 同じ合成データを macOS と Linux の host で復元した | 製品の app での復元 |
| AWAI-3791 | 完了 | Developer ID で署名した `.app` と `.dmg` を作れる | notarize は AWAI-3792 |
