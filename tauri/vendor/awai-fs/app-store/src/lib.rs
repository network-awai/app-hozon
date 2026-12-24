//! Keeps one file of one app encrypted in the storage host of the Drive app (AWAI-4117, AWAI-4119).
//!
//! The content is sealed here, inside the app, as `awai-graph-v1` objects (docs/awai-graph-v1.md), so
//! the host only sees ciphertext and sizes. The recovery key is the only way back to it.
mod backup;
mod graph;
mod key;
mod session;
mod store;
mod wire;

pub use key::{read_key, write_key, RecoveryKey};
pub use session::{KeyBox, Link, Opened, Place, Session};
pub use store::{Closure, Content, Head, Host, HostError, Store, Trust};
pub use wire::{Remote, Transport};

/// `code` goes to the program, `text` to the person.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub code: &'static str,
    pub detail: String,
}
pub type Result<T> = std::result::Result<T, Error>;
pub(crate) fn err<T>(code: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(Error { code, detail: detail.into() })
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.detail)
    }
}
impl std::error::Error for Error {}

const TEXTS: &[(&str, &str, &str)] = &[
    ("base-epoch-stale", "この変更より新しい内容が保存されています。アプリを開き直してから、もう一度保存してください。", "Newer content is already saved. Reopen the app, then save again."),
    ("rolled-back", "保存先の内容が、この端末で前に見た内容より古くなっています。上書きを防ぐため、保存を止めました。", "The stored content is older than what this device has already seen. Saving has stopped so that nothing is overwritten."),
    ("history-split", "保存先の内容が、この端末で前に見た内容とつながりません。上書きを防ぐため、保存を止めました。", "The stored content does not continue what this device has seen. Saving has stopped so that nothing is overwritten."),
    ("seen-unreadable", "前に見た内容の記録が壊れています。上書きを防ぐため、保存を止めました。", "The record of what this device has seen is damaged. Saving has stopped so that nothing is overwritten."),
    ("wrong-key", "復旧キーが違います。このデータを保存したときの復旧キーを入力してください。", "This is not the right recovery key. Enter the key that belongs to this data."),
    ("key-mistyped", "復旧キーに入力の間違いがあります。もう一度確かめてください。", "The recovery key has a typing mistake. Check it again."),
    ("content-changed", "保存した内容が壊れているか、書き換えられています。この内容は使いません。", "The stored content is damaged or was changed. It is not used."),
    ("backup-changed", "バックアップが壊れているか、書き換えられています。何も戻していません。", "The backup is damaged or was changed. Nothing was restored."),
    ("backup-older", "このバックアップは、この端末で前に見た内容より古いものです。まだ何も戻していません。", "This backup is older than what this device has already seen. Nothing was restored yet."),
    ("backup-other-app", "これは別のアプリのバックアップです。何も戻していません。", "This backup belongs to another app. Nothing was restored."),
    ("not-empty", "この端末にはすでに内容があります。混ざるのを防ぐため、何も戻していません。", "This device already has content. Nothing was restored, so that the two are not mixed."),
    ("nothing-saved", "まだ何も保存されていません。", "Nothing has been saved yet."),
    ("no-space", "端末の空き容量が足りないため、保存できませんでした。", "The device does not have enough free space. This was not saved."),
    ("quota-exceeded", "このアプリに割り当てた容量がいっぱいのため、保存できませんでした。", "This app has used all of its storage. This was not saved."),
    ("too-large", "内容が大きすぎるため、保存できませんでした。", "The content is too large. This was not saved."),
    ("storage-stopped", "保存先で問題が見つかったため、保存を止めています。Awai Drive を開いて確かめてください。", "The storage found a problem and has stopped saving. Open Awai Drive to check it."),
    ("needs-key", "この端末には、前に保存した内容があります。復旧キーを入力すると開けます。", "This device has content that was saved before. Enter the recovery key to open it."),
    ("key-unreadable", "この端末にある復旧キーを読めません。控えてある復旧キーを入力してください。", "The recovery key on this device cannot be read. Enter the key that you wrote down."),
    ("storage-missing", "Awai Drive が見つかりません。内容は Awai Drive に保存されています。入れ直してから、もう一度開いてください。", "Awai Drive is not installed. Your content is kept there. Install it again, then reopen this app."),
    ("unavailable", "保存先につながりません。まだ保存されていません。少し待って、もう一度保存してください。", "The storage cannot be reached. This is not saved yet. Wait a moment, then save again."),
];
impl Error {
    /// One sentence for the person. The screen shows this, not the code.
    pub fn text(&self, japanese: bool) -> &'static str {
        let row = TEXTS.iter().find(|t| t.0 == self.code).unwrap_or(&TEXTS[TEXTS.len() - 1]);
        if japanese { row.1 } else { row.2 }
    }
}
#[cfg(test)]
mod tests {
    #[test]
    fn every_code_has_its_own_sentence() {
        let source = [include_str!("backup.rs"), include_str!("graph.rs"), include_str!("key.rs"), include_str!("session.rs"), include_str!("store.rs")].concat();
        for part in source.split("err(\"").skip(1) {
            let code = part.split('"').next().unwrap();
            assert!(super::TEXTS.iter().any(|t| t.0 == code), "no sentence for {code}");
        }
    }
}
