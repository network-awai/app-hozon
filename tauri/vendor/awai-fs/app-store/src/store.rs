//! Opening, saving and restoring one file through the storage host.
use crate::graph::{cid_of, hex, Context, Snapshot};
use crate::key::RecoveryKey;
use crate::{backup, err, Error, Result};
use ed25519_dalek::Signer;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

/// Old content blocks that may pile up before the host is asked to rewrite its files.
const KEEP_OLD_BLOCKS: usize = 16;
/// The same request is sent again when its answer was lost. The host runs it once.
const TRIES: usize = 3;

/// `code` is an error code of the host; `lost` marks an answer that never came.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostError {
    Refused { code: String, reason: String },
    Lost(String),
}
pub type HostResult<T> = std::result::Result<T, HostError>;
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    pub root: String,
    pub epoch: u64,
    pub closure: BTreeSet<String>,
}
pub type Content = BTreeSet<String>;
/// What the host needs to replace the closure of this app's namespace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Closure {
    pub root: String,
    pub epoch: u64,
    pub digest: String,
    pub content_digest: String,
    pub signer: String,
    pub signature: String,
    pub cids: BTreeSet<String>,
    pub content: Content,
}
/// The transport to the storage host: Binder on Awai OS, a direct call in tests.
pub trait Host {
    fn head(&mut self) -> HostResult<Option<Head>>;
    fn members(&mut self) -> HostResult<BTreeSet<String>>;
    fn get(&mut self, cid: &str) -> HostResult<Vec<u8>>;
    fn put(&mut self, request: &str, cid: &str, bytes: &[u8]) -> HostResult<()>;
    fn set_closure(&mut self, request: &str, closure: &Closure) -> HostResult<()>;
    fn forget(&mut self, request: &str, cids: &BTreeSet<String>) -> HostResult<()>;
}
impl From<HostError> for Error {
    fn from(e: HostError) -> Self {
        let (code, detail) = match e {
            HostError::Lost(d) => ("unavailable", d),
            HostError::Refused { code, reason } => (
                match code.as_str() {
                    "closure-stale" => "base-epoch-stale",
                    "closure-bad-signature" => "wrong-key",
                    "no-space" => "no-space",
                    "quota-exceeded" => "quota-exceeded",
                    "too-large" | "closure-too-large" => "too-large",
                    "stopped" | "read-only" | "volume-absent" => "storage-stopped",
                    // The host never hands out bytes that do not match.
                    "internal-error" if reason.contains("damaged") => "content-changed",
                    _ => "unavailable",
                },
                format!("{code}: {reason}"),
            ),
        };
        Error { code, detail }
    }
}

/// Whether the content could be compared with what this device saw before.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trust {
    /// It is what this device saw last, or newer.
    Continues,
    /// A new device or a new installation: nothing to compare with. Do not claim that it was checked.
    FirstUse,
}

/// The newest version this device has seen, in the app's own storage. It only moves forward.
struct Seen(PathBuf);
impl Seen {
    fn read(&self) -> Result<Option<(u64, String)>> {
        let bytes = match fs::read(&self.0) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return err("seen-unreadable", e.to_string()),
        };
        match serde_json::from_slice::<Value>(&bytes).ok().and_then(|v| Some((v["epoch"].as_u64()?, v["root"].as_str()?.to_owned()))) {
            Some(seen) => Ok(Some(seen)),
            None => err("seen-unreadable", "not a record"),
        }
    }
    fn raise(&self, epoch: u64, root: &str) -> std::io::Result<()> {
        let temp = self.0.with_extension("tmp");
        let mut f = fs::File::create(&temp)?;
        f.write_all(json!({ "epoch": epoch, "root": root }).to_string().as_bytes())?;
        f.sync_all()?;
        fs::rename(&temp, &self.0)?;
        fs::File::open(self.0.parent().unwrap_or(Path::new(".")))?.sync_all()
    }
}

struct Base {
    epoch: u64,
    commit: Vec<u8>,
}
/// One app's file. `path` is its name inside the encrypted drive.
pub struct Store {
    app: String,
    path: String,
    key: RecoveryKey,
    graph: Context,
    seen: Seen,
    base: Option<Base>,
    live: Content,
}
fn request() -> Result<String> {
    let mut id = [0u8; 32];
    match getrandom::getrandom(&mut id) {
        Ok(()) => Ok(hex(&id)),
        Err(_) => err("unavailable", "no randomness"),
    }
}
fn again<T>(mut call: impl FnMut() -> HostResult<T>) -> Result<T> {
    let mut last = call();
    for _ in 1..TRIES {
        if !matches!(last, Err(HostError::Lost(_))) {
            break;
        }
        last = call();
    }
    Ok(last?)
}
pub(crate) fn set_digest(cids: &BTreeSet<String>) -> String {
    let mut d = Sha256::new();
    for cid in cids {
        d.update((0..cid.len()).step_by(2).filter_map(|i| u8::from_str_radix(cid.get(i..i + 2)?, 16).ok()).collect::<Vec<u8>>());
    }
    hex(&d.finalize())
}
pub(crate) fn closure_text(app: &str, root: &str, epoch: u64, digest: &str, content: &str) -> String {
    json!({ "v": 1, "app": app, "root": root, "epoch": epoch, "digest": digest, "content": content }).to_string()
}
pub(crate) fn sign(key: &RecoveryKey, app: &str, root: &str, epoch: u64, cids: BTreeSet<String>, content: Content) -> Closure {
    let (digest, content_digest) = (set_digest(&cids), set_digest(&content));
    let signer = key.signer(app);
    let signature = hex(&signer.sign(closure_text(app, root, epoch, &digest, &content_digest).as_bytes()).to_bytes());
    Closure { root: root.into(), epoch, digest, content_digest, signer: hex(signer.verifying_key().as_bytes()), signature, cids, content }
}

impl Store {
    /// Whether this app has saved anything here, for an app that has no key yet.
    pub fn has_content(host: &mut dyn Host) -> Result<bool> {
        Ok(again(|| host.head())?.is_some())
    }
    fn new(app: &str, path: &str, key: RecoveryKey, seen: &Path) -> Self {
        let graph = Context::new(&key.graph_secret(app));
        Store { app: app.into(), path: path.into(), key, graph, seen: Seen(seen.into()), base: None, live: BTreeSet::new() }
    }

    /// Reads the newest content and compares it with what this device has seen. `seen` is a file in
    /// the app's own storage, away from the host.
    pub fn open(host: &mut dyn Host, app: &str, path: &str, key: RecoveryKey, seen: &Path) -> Result<(Self, Option<Vec<u8>>, Trust)> {
        let mut store = Self::new(app, path, key, seen);
        let pin = store.seen.read()?;
        let Some(head) = again(|| host.head())? else {
            return match pin {
                Some((epoch, _)) => err("rolled-back", format!("seen {epoch}, the host has none")),
                None => Ok((store, None, Trust::FirstUse)),
            };
        };
        if let Some((epoch, root)) = &pin {
            if head.epoch < *epoch {
                return err("rolled-back", format!("seen {epoch}, the host shows {}", head.epoch));
            }
            if head.epoch == *epoch && head.root != *root {
                return err("history-split", format!("another version {epoch}"));
            }
        }
        let mut read = BTreeSet::new();
        let opened = store.graph.open(&head.root, head.epoch, path, &mut |cid| {
            read.insert(cid.to_owned());
            again(|| host.get(cid))
        })?;
        store.live = read.difference(&head.closure).cloned().collect();
        store.base = Some(Base { epoch: head.epoch, commit: opened.commit });
        store.raise(head.epoch, &head.root)?;
        Ok((store, Some(opened.data), if pin.is_some() { Trust::Continues } else { Trust::FirstUse }))
    }
    /// Opens what the storage holds although this device has seen something else: the person has loaded
    /// another device's version in Drive, and says here that this app should go on with it.
    pub fn open_replaced(host: &mut dyn Host, app: &str, path: &str, key: RecoveryKey, seen: &Path) -> Result<(Self, Vec<u8>)> {
        let mut store = Self::new(app, path, key, seen);
        let Some(head) = again(|| host.head())? else { return err("nothing-saved", "") };
        let mut read = BTreeSet::new();
        // Only after it has opened with this key does it become what this device has seen.
        let opened = store.graph.open(&head.root, head.epoch, path, &mut |cid| {
            read.insert(cid.to_owned());
            again(|| host.get(cid))
        })?;
        store.live = read.difference(&head.closure).cloned().collect();
        store.base = Some(Base { epoch: head.epoch, commit: opened.commit });
        store.raise(head.epoch, &head.root)?;
        Ok((store, opened.data))
    }
    fn raise(&self, epoch: u64, root: &str) -> Result<()> {
        // Without this record an older copy could not be noticed later, so it is part of the save.
        self.seen.raise(epoch, root).or_else(|e| err(if e.raw_os_error() == Some(28) { "no-space" } else { "unavailable" }, e.to_string()))
    }
    pub fn epoch(&self) -> u64 {
        self.base.as_ref().map_or(0, |b| b.epoch)
    }
    pub fn key(&self) -> &RecoveryKey {
        &self.key
    }
    /// The root secret in the terms of docs/awai-graph-v1.md, for the check against the other implementation.
    #[doc(hidden)]
    pub fn graph_secret_for_parity(&self) -> String {
        hex(&self.key.graph_secret(&self.app)[..])
    }

    /// When this returns, the content is on the device's storage, in the host's process. A version that
    /// somebody else saved in between is never overwritten.
    pub fn save(&mut self, host: &mut dyn Host, data: &[u8], time: u64) -> Result<()> {
        let epoch = self.epoch() + 1;
        let Snapshot { root, closure, content, commit } = self.graph.seal(&self.path, data, time, epoch, self.base.as_ref().map(|b| &b.commit[..]))?;
        self.store(host, &root, epoch, closure, content, commit)
    }
    fn store(&mut self, host: &mut dyn Host, root: &str, epoch: u64, closure: BTreeMap<String, Vec<u8>>, content: BTreeMap<String, Vec<u8>>, commit: Vec<u8>) -> Result<()> {
        let held = again(|| host.members())?;
        for (cid, bytes) in content.iter().chain(&closure).filter(|(cid, _)| !held.contains(*cid)) {
            let id = request()?;
            again(|| host.put(&id, cid, bytes))?;
        }
        let signed = sign(&self.key, &self.app, root, epoch, closure.into_keys().collect(), content.into_keys().collect());
        let id = request()?;
        again(|| host.set_closure(&id, &signed))?;
        self.live = signed.content;
        self.base = Some(Base { epoch, commit });
        self.raise(epoch, root)?;
        // The save is done. Reclaiming old versions may fail without any harm and is tried next time.
        let _ = self.forget_old(host);
        Ok(())
    }
    fn forget_old(&self, host: &mut dyn Host) -> Result<()> {
        let old: BTreeSet<String> = again(|| host.members())?.difference(&self.live).cloned().collect();
        if old.len() > KEEP_OLD_BLOCKS {
            let id = request()?;
            again(|| host.forget(&id, &old))?;
        }
        Ok(())
    }

    /// The newest version as one encrypted file. Without the recovery key it is useless.
    pub fn backup(&self, host: &mut dyn Host) -> Result<Vec<u8>> {
        let Some(head) = again(|| host.head())? else { return err("nothing-saved", "") };
        let mut blocks = BTreeMap::new();
        for cid in head.closure.iter().chain(&self.live) {
            let bytes = again(|| host.get(cid))?;
            if cid_of(&bytes) != *cid {
                return err("content-changed", "a block does not match its CID");
            }
            blocks.insert(cid.clone(), bytes);
        }
        let closure = sign(&self.key, &self.app, &head.root, head.epoch, head.closure, self.live.clone());
        Ok(backup::write(&self.app, &closure, &blocks))
    }

    /// Restores a backup into an empty namespace. Everything is checked before anything is written.
    /// `accept_older` restores a version older than the one this device has seen, when that one is gone.
    pub fn restore(host: &mut dyn Host, app: &str, path: &str, key: RecoveryKey, seen: &Path, file: &[u8], accept_older: bool) -> Result<(Self, Vec<u8>)> {
        let (closure, blocks) = backup::read(app, &key, file)?;
        let mut store = Self::new(app, path, key, seen);
        if let Some(head) = again(|| host.head())? {
            return err("not-empty", format!("the storage has version {}", head.epoch));
        }
        if !accept_older {
            let seen = store.seen.read()?.map_or(0, |(epoch, _)| epoch);
            if closure.epoch < seen {
                return err("backup-older", format!("backup {}, seen {seen}", closure.epoch));
            }
        }
        let opened = store.graph.open(&closure.root, closure.epoch, path, &mut |cid| blocks.get(cid).cloned().map_or_else(|| err("backup-changed", "a block is missing"), Ok))
            .map_err(|e| if e.code == "content-changed" { Error { code: "backup-changed", detail: e.detail } } else { e })?;
        let (closure_blocks, content) = blocks.into_iter().partition(|(cid, _)| closure.cids.contains(cid));
        store.store(host, &closure.root, closure.epoch, closure_blocks, content, opened.commit)?;
        Ok((store, opened.data))
    }
}
