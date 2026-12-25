# Awai Drive の規則を Hozon の操作にかけた結果（AWAI-3992）

規則は [cloud-itonami/itonami#513](https://github.com/cloud-itonami/itonami/pull/513) の `ontology/applications/rules/apps/hokan.mts`（commit `73dcc3a6`）です。規則に付いている例を、Hozon の `osdk/` の操作に架空のデータでかけました。

**27 例のうち、規則どおりは 13、規則と違うものは 9、操作そのものが無いものは 5 です。** 直す前は 9、13、5 でした。

- `rule` は規則が求める答え、`app` は今の Hozon の答えです。`absent` は、その意味の操作がまだ無いことを表します。
- 対象は端末の中の操作（OSDK の Action）だけです。画面、暗号化、通信、ファイルの中身は、この表では確かめていません。画面が確認を出していても、操作が受け取らなければ「違う」と数えます。
- 差が増えても減っても `osdk/hokan-rules.test.mts` が落ちます。直したら、試験とこの表を一緒に直します。

| 条項 | 例 | rule | app |
| -- | -- | -- | -- |
| HOKAN-1.1 | person, scope and until | pass | pass |
| HOKAN-1.1 | no person | refuse | refuse |
| HOKAN-1.1 | no until | refuse | refuse |
| HOKAN-1.2 | the person it is shared with | pass | refuse |
| HOKAN-1.2 | somebody else (the action cannot name who opens) | refuse | pass |
| HOKAN-1.2 | after until (the action cannot name who opens) | refuse | pass |
| HOKAN-1.5 | an agent shares, with the person's receipt | pass | pass |
| HOKAN-1.5 | an agent shares, without a receipt | refuse | refuse |
| HOKAN-1.5 | an agent deletes, without an instruction | refuse | pass |
| HOKAN-2.1 | asked for, term and warning shown | pass | refuse |
| HOKAN-2.1 | not in the trash first | refuse | refuse |
| HOKAN-2.1 | no reason, term or warning given | refuse | pass |
| HOKAN-2.3 | nothing left after a delete | pass | refuse |
| HOKAN-2.3 | freed bytes not measured | refuse | absent |
| HOKAN-2.4 | all items exported | pass | pass |
| HOKAN-2.4 | an export with an item missing is taken back in | refuse | refuse |
| HOKAN-3.1 | what, where and hash | pass | pass |
| HOKAN-3.1 | no hash | refuse | refuse |
| HOKAN-3.1 | no place | refuse | refuse |
| HOKAN-3.1 | one generation only (the action has no generations) | refuse | pass |
| HOKAN-3.2 | another hash | refuse | refuse |
| HOKAN-3.3 | into a new place, nothing missing | pass | pass |
| HOKAN-3.3 | over the present place | refuse | pass |
| HOKAN-4.2 | a sign that does not open an incident | refuse | absent |
| HOKAN-4.3 | not stopped, or told a day late | refuse | absent |
| HOKAN-4.4 | one part of four | refuse | absent |
| HOKAN-4.6 | closed without a test | refuse | absent |

## 足りないもの

1. 開く操作が「だれが開くか」を受け取らないので、権限の無い人や期限の切れた人を操作の段で断れません（1.2）。期限の切れた共有は、相手の一覧からは消えます。
2. 削除はごみ箱を通りますが、理由、期限の表示、最後の警告を受け取りません。bot が指示の記録なしで消しても断りません（1.5、2.1）。
3. 削除の後に、共有、コメント、版の記録が残ります。空いた容量を確かめる操作もありません（2.3）。
4. 版を戻す操作は、今の場所を書き換えます。写しの世代数もありません（3.1、3.3）。
5. 事故を開く、止める、伝える、閉じる操作がありません（4.2 から 4.6）。

直したもの: 共有には期限が要ります（1.1、[決めた理由](decisions/awai-3992-share-term.md)）。戻すときは件数と SHA-256 を比べ、違えば断って元のデータを残します（2.4、3.2）。この照合は事故による欠けや変化を見つけるもので、書き換えられる人からは守りません。

## 持ち出しと復元の実測

10,000 ファイル分の記録（全 10,018 件、6,986,254 bytes）を書き出し、空の新しい場所へ戻しました。件数と SHA-256 は一致しました。2026-12-25 に Mac で1回測り、ハッシュの計算と照合を含めて、書き出しは 184.8 ms、復元は 191.4 ms でした。照合の無い前の版は 12.7 ms と 21.2 ms です。これは記録だけの値で、ファイルの中身は含みません。端末2台での復元でもありません。
