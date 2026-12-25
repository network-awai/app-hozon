//! Keeps a copy of the storage host's content on Yataverse, and restores it (AWAI-4117, AWAI-4130).
//!
//! The Drive app runs this outside the process of the storage host. Every app has already sealed its
//! content under its own recovery key; this crate packs those blocks and seals them once more under a
//! key of the account. Outside go sealed packs, their sizes and a numbered chain of signed commits:
//! no app name, no file count, no key. The server's half is `docs/volume-commits.md` in
//! network-awai/app-itonami-yataverse.
mod account;
mod engine;
mod remote;
mod state;

pub use account::AccountKey;
pub use engine::{Item, ItemState, Local, Report, Sync};
pub use remote::Net;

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

/// The first four sentences are those of `host/commit-chain.mts` and of the app store.
const TEXTS: &[(&str, &str, &str)] = &[
    ("base-epoch-stale", "別の端末で、より新しい内容が保存されています。この端末の変更は送っていません。", "Another device has saved newer content. The changes on this device were not sent."),
    ("rolled-back", "サーバの内容が、この端末で前に見た内容より古くなっています。上書きを防ぐため、同期を止めました。", "The server shows content that is older than what this device has already seen. Sync has stopped so that nothing is overwritten."),
    ("history-split", "サーバの内容が、この端末で前に見た内容とつながりません。上書きを防ぐため、同期を止めました。", "The content on the server does not continue what this device has seen. Sync has stopped so that nothing is overwritten."),
    ("content-changed", "サーバにある内容が壊れているか、書き換えられています。この内容は使いません。", "The content on the server is damaged or was changed. It is not used."),
    ("content-missing", "サーバにあるはずの内容が見つかりません。この端末の内容はそのままです。", "Content that should be on the server is missing. The content on this device is unchanged."),
    ("limit-reached", "保存できる量の上限を超えるため、送れませんでした。この端末には保存されています。すでに送った内容は読めます。", "This would exceed your storage limit, so it was not sent. It is saved on this device. Everything sent before can still be read."),
    ("offline", "つながらないため、まだ送っていません。この端末には保存されています。", "There is no connection, so this was not sent yet. It is saved on this device."),
    ("not-served", "このアカウントでは、まだ同期を使えません。何も送っていません。", "Sync is not available for this account yet. Nothing was sent."),
    ("no-consent", "同期は止まっています。何も送りません。", "Sync is off. Nothing is sent."),
    ("not-signed-in", "同期のアカウントがこの端末にありません。", "There is no sync account on this device."),
    ("key-mistyped", "アカウントキーに入力の間違いがあります。もう一度確かめてください。", "The account key has a typing mistake. Check it again."),
    ("other-account", "この端末は別のアカウントで同期しています。今は、別のアカウントに切り替えられません。", "This device syncs with another account. Switching accounts is not possible yet."),
    ("no-space", "端末の空き容量が足りないため、サーバの内容を取り込めませんでした。", "The device does not have enough free space for the content on the server."),
    ("storage-stopped", "この端末の保存先で問題が見つかったため、同期を止めています。", "The storage on this device found a problem, so sync has stopped."),
    ("state-unreadable", "同期の記録が壊れています。上書きを防ぐため、同期を止めました。", "The record of the sync is damaged. Sync has stopped so that nothing is overwritten."),
    ("busy", "サーバが混み合っています。あとでもう一度送ります。", "The server is busy. This will be sent again later."),
    ("unavailable", "同期できませんでした。この端末の内容はそのままです。", "Sync did not work. The content on this device is unchanged."),
];
impl Error {
    /// One sentence for the person. The screen shows this, not the code.
    pub fn text(&self, japanese: bool) -> &'static str {
        text(self.code, japanese)
    }
}
pub fn text(code: &str, japanese: bool) -> &'static str {
    let row = TEXTS.iter().find(|t| t.0 == code).unwrap_or(&TEXTS[TEXTS.len() - 1]);
    if japanese { row.1 } else { row.2 }
}
#[cfg(test)]
mod tests {
    #[test]
    fn every_code_has_its_own_sentence() {
        let source = [include_str!("account.rs"), include_str!("engine.rs"), include_str!("remote.rs"), include_str!("state.rs")].concat();
        for part in source.split("err(\"").skip(1) {
            let code = part.split('"').next().unwrap();
            assert!(super::TEXTS.iter().any(|t| t.0 == code), "no sentence for {code}");
        }
    }
}
