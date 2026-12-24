//! Where an app's file is, and what happens to it when the storage comes, goes or was replaced.
//!
//! An app kept its file on its own before there was a storage host. That copy stays the only one until
//! a recovery key exists on this device. From then on the host has the file, and the app never falls
//! back to its old copy: two diverging copies would be worse than a clear refusal.
use crate::store::{Host, Store, Trust};
use crate::wire::{Remote, Transport};
use crate::{err, Error, RecoveryKey, Result};
use std::path::PathBuf;

/// Keeps the recovery key on this device, sealed by the operating system.
pub trait KeyBox {
    fn load(&mut self) -> Result<Option<RecoveryKey>>;
    /// Returns only after the key is on the device's storage.
    fn keep(&mut self, key: &RecoveryKey) -> Result<()>;
}
/// Whether a storage host that this app may use is installed. Asked before every step.
pub trait Link: Transport {
    fn installed(&mut self) -> bool;
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    /// The app's own file is the newest copy.
    Own,
    Storage(Trust),
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Opened {
    /// The app reads its own file.
    Own,
    Storage(Vec<u8>, Trust),
}

pub struct Session<L: Link, K: KeyBox> {
    app: String,
    path: String,
    seen: PathBuf,
    pub link: L,
    pub keys: K,
    open: Option<(Store, Vec<u8>, Trust)>,
}
impl<L: Link, K: KeyBox> Session<L, K> {
    /// `path` is the file's name inside the encrypted drive; `seen` is a file in the app's own storage.
    pub fn new(app: &str, path: &str, seen: PathBuf, link: L, keys: K) -> Self {
        Session { app: app.into(), path: path.into(), seen, link, keys, open: None }
    }

    /// `own` says whether the app has a file of its own on this device.
    pub fn open(&mut self, own: bool) -> Result<Opened> {
        self.open = None;
        let Some(key) = self.keys.load()? else {
            // Without a key nothing here was ever moved to the storage. Content there is from before a
            // reinstallation, and only its recovery key opens it.
            return if own || !self.link.installed() {
                Ok(Opened::Own)
            } else if Store::has_content(&mut Remote(&mut self.link))? {
                err("needs-key", "the storage has content of this app")
            } else {
                Ok(Opened::Own)
            };
        };
        self.installed()?;
        let (store, data, trust) = Store::open(&mut Remote(&mut self.link), &self.app, &self.path, key, &self.seen)?;
        // A key without content: the first save never finished, so the app's own file is still the newest.
        let Some(data) = data else { return Ok(Opened::Own) };
        self.open = Some((store, data.clone(), trust));
        Ok(Opened::Storage(data, trust))
    }
    fn installed(&mut self) -> Result<()> {
        if self.link.installed() { Ok(()) } else { err("storage-missing", "no storage host is installed") }
    }

    /// Saves into the storage. `Place::Own` means that nothing was saved: the app writes its own file.
    /// `follows` compares the stored content with the new one and refuses one that would lose something.
    pub fn save(&mut self, own: bool, data: &[u8], time: u64, follows: impl Fn(&[u8]) -> bool) -> Result<Place> {
        if self.open.is_none() {
            self.open(own)?;
        }
        if let Some((_, old, _)) = &self.open {
            if !follows(old) {
                return err("history-split", "the new content does not continue the stored one");
            }
        } else {
            let key = match self.keys.load()? {
                Some(key) => key,
                None => {
                    // An unreachable storage or one with foreign content: no key exists, so the app's
                    // own file stays the only copy and may be used.
                    if !self.link.installed() || !matches!(Store::has_content(&mut Remote(&mut self.link)), Ok(false)) {
                        return Ok(Place::Own);
                    }
                    let key = RecoveryKey::generate()?;
                    self.keys.keep(&key)?;
                    key
                }
            };
            self.installed()?;
            let (store, _, trust) = Store::open(&mut Remote(&mut self.link), &self.app, &self.path, key, &self.seen)?;
            self.open = Some((store, vec![], trust));
        }
        let Some((mut store, _, trust)) = self.open.take() else { return err("unavailable", "not open") };
        // After a failure the next save opens again and sees what the storage really has.
        store.save(&mut Remote(&mut self.link), data, time)?;
        self.open = Some((store, data.to_vec(), trust));
        Ok(Place::Storage(trust))
    }
    /// Where the content is now. Call it after `open` or `save`.
    pub fn place(&self) -> Place {
        self.open.as_ref().map_or(Place::Own, |o| Place::Storage(o.2))
    }

    /// Opens content that an earlier installation left in the storage.
    pub fn unlock(&mut self, key: RecoveryKey) -> Result<Vec<u8>> {
        self.installed()?;
        let (store, data, trust) = Store::open(&mut Remote(&mut self.link), &self.app, &self.path, key.clone(), &self.seen)?;
        let Some(data) = data else { return err("nothing-saved", "") };
        self.keys.keep(&key)?;
        self.open = Some((store, data.clone(), trust));
        Ok(data)
    }
    /// After `rolled-back` or `history-split`: go on with what the storage holds now. The person has
    /// been told that this device's own version is not there any more.
    pub fn accept_stored(&mut self) -> Result<Vec<u8>> {
        self.installed()?;
        let Some(key) = self.keys.load()? else { return err("needs-key", "no recovery key on this device") };
        let (store, data) = Store::open_replaced(&mut Remote(&mut self.link), &self.app, &self.path, key, &self.seen)?;
        self.open = Some((store, data.clone(), Trust::FirstUse));
        Ok(data)
    }
    /// The encrypted backup file of what is saved now.
    pub fn backup(&mut self) -> Result<Vec<u8>> {
        match &self.open {
            Some((store, ..)) => store.backup(&mut Remote(&mut self.link)),
            None => err("nothing-saved", "the storage has nothing of this app"),
        }
    }
    /// Restores a backup into a storage that has nothing of this app. `accept_older` is the person's
    /// answer after `backup-older`: this device has seen something newer, and that is gone.
    /// An app that has a file of its own must bring what is only there into the restored content.
    pub fn restore(&mut self, key: RecoveryKey, file: &[u8], accept_older: bool) -> Result<Vec<u8>> {
        self.installed()?;
        let (store, data) = Store::restore(&mut Remote(&mut self.link), &self.app, &self.path, key.clone(), &self.seen, file, accept_older)?;
        self.keys.keep(&key)?;
        self.open = Some((store, data.clone(), Trust::FirstUse));
        Ok(data)
    }
    /// The key as the person writes it down.
    pub fn key_text(&mut self) -> Result<Option<zeroize::Zeroizing<String>>> {
        Ok(self.keys.load()?.map(|k| k.to_text()))
    }
    /// State, used bytes and quota for the screen.
    pub fn usage(&mut self) -> Result<(u64, u64)> {
        self.installed()?;
        Remote(&mut self.link).usage().map_err(Error::from)
    }
}
impl<L: Link, K: KeyBox> Session<L, K> {
    /// Whether the storage has anything of this app, without opening it.
    pub fn storage_has_content(&mut self) -> Result<bool> {
        self.installed()?;
        Ok(Remote(&mut self.link).head().map_err(Error::from)?.is_some())
    }
}
