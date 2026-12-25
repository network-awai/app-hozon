//! What the sync remembers on this device, in one file that is replaced as a whole.
use crate::engine::Item;
use crate::remote::Commit;
use crate::{err, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

/// One pack on the server, and the blocks in it with their sizes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Pack {
    pub id: String,
    pub bytes: u64,
    pub blocks: BTreeMap<String, u64>,
}
/// The version of one namespace that this device and the server last had in common.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Space {
    pub app: String,
    pub epoch: u64,
    pub root: String,
    pub packs: Vec<Pack>,
}
/// A commit that may or may not have arrived, and what holds when it has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Pending {
    pub commit: Commit,
    pub spaces: BTreeMap<String, Space>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub(crate) struct State {
    pub v: u64,
    pub volume: Option<String>,
    /// The newest commit this device has seen: its epoch and digest.
    pub seen: Option<(u64, String)>,
    pub spaces: BTreeMap<String, Space>,
    pub pending: Option<Pending>,
    /// Unix seconds of the last run that ended with everything sent.
    pub synced_at: Option<u64>,
    /// What the last run found, for the screen.
    pub last: Vec<Item>,
    pub problem: Option<String>,
    pub usage: Option<(u64, u64)>,
}

pub(crate) struct File(pub PathBuf);
impl File {
    pub fn read(&self) -> Result<State> {
        match std::fs::read(&self.0) {
            Ok(bytes) => serde_json::from_slice::<State>(&bytes).ok().filter(|s| s.v == 1).map_or_else(|| err("state-unreadable", "not a record"), Ok),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(State { v: 1, ..State::default() }),
            Err(e) => err("state-unreadable", e.to_string()),
        }
    }
    pub fn write(&self, state: &State) -> Result<()> {
        let done = (|| {
            let temp = self.0.with_extension("tmp");
            let mut f = std::fs::File::create(&temp)?;
            f.write_all(&serde_json::to_vec(state)?)?;
            f.sync_all()?;
            std::fs::rename(&temp, &self.0)?;
            std::fs::File::open(self.0.parent().unwrap_or(Path::new(".")))?.sync_all()
        })();
        done.or_else(|e: std::io::Error| err(if e.raw_os_error() == Some(28) { "no-space" } else { "unavailable" }, e.to_string()))
    }
}
