//! One run of the sync: look at the server, bring back what this device does not have, send what is new.
//!
//! A namespace that both this device and another one have changed is never merged and never sent. It is
//! reported, and only `load`, the person's choice, replaces what is on this device.
use crate::account::{hex, random, sha256_hex, unhex, AccountKey};
use crate::remote::{Commit, Net, Remote, Sent};
use crate::state::{File, Pack, Pending, Space, State};
use crate::{err, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

/// Reaches `handle_sync` of the storage host. `Err` means that no answer came.
pub use awai_app_store::Transport as Local;

/// Plain bytes that one pack may hold; the server takes objects of up to 12 MiB.
const PACK: usize = 8 << 20;
/// More packs than this in one namespace are written anew as one.
const MANY: usize = 8;
const CID: usize = 36;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemState {
    /// The server has what this device has.
    Synced,
    /// Saved on this device, not sent yet.
    Waiting,
    /// Another device has saved something newer. This device has not changed anything since.
    Newer,
    /// This device and another one have both saved something. Nothing of it was sent.
    Conflict,
    /// The server's copy could not be used; `problem` says why.
    Failed,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    pub app: String,
    pub state: ItemState,
    pub problem: Option<String>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub signed_in: bool,
    pub items: Vec<Item>,
    /// Why the whole run stopped, as a code of this crate.
    pub problem: Option<String>,
    pub synced_at: Option<u64>,
    pub used: Option<u64>,
    pub limit: Option<u64>,
}

/// What an app signed for its newest version, as the storage host keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Signed {
    body: Value,
    cids: BTreeSet<String>,
    content: BTreeSet<String>,
}
impl Signed {
    fn version(&self) -> (u64, String) {
        (self.body["epoch"].as_u64().unwrap_or(0), self.body["root"].as_str().unwrap_or_default().to_owned())
    }
    fn blocks(&self) -> BTreeSet<String> {
        self.cids.union(&self.content).cloned().collect()
    }
}
#[derive(Debug, Clone, Deserialize)]
struct Here {
    id: String,
    app: String,
    signed: Signed,
}
/// One namespace in the sealed part of a manifest. The last pack holds the signed record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Entry {
    app: String,
    epoch: u64,
    root: String,
    packs: Vec<(String, u64)>,
}
type Entries = BTreeMap<String, Entry>;
type Blocks = BTreeMap<String, Vec<u8>>;

fn version_of(s: &Space) -> (u64, String) {
    (s.epoch, s.root.clone())
}
fn pack(record: Option<&Signed>, blocks: &[(String, Vec<u8>)]) -> Result<Vec<u8>> {
    let record = record.map_or_else(|| Ok(vec![]), |r| serde_json::to_vec(r).or_else(|e| err("unavailable", e.to_string())))?;
    let mut out = (record.len() as u32).to_be_bytes().to_vec();
    out.extend(record);
    for (cid, bytes) in blocks {
        out.extend(unhex(cid).unwrap_or_default());
        out.extend((bytes.len() as u32).to_be_bytes());
        out.extend(bytes);
    }
    Ok(out)
}
fn unpack(plain: &[u8]) -> Option<(Option<Signed>, Blocks)> {
    let mut rest = plain;
    let mut take = |n: usize| {
        let (a, b) = rest.split_at_checked(n)?;
        rest = b;
        Some(a)
    };
    let n = u32::from_be_bytes(take(4)?.try_into().ok()?) as usize;
    let record = take(n)?;
    let record = if n == 0 { None } else { Some(serde_json::from_slice(record).ok()?) };
    let mut blocks = Blocks::new();
    while let Some(cid) = take(CID) {
        let n = u32::from_be_bytes(take(4)?.try_into().ok()?) as usize;
        let bytes = take(n)?;
        let cid = hex(cid);
        if cid[8..] != sha256_hex(bytes) {
            return None;
        }
        blocks.insert(cid, bytes.to_vec());
    }
    rest.is_empty().then_some((record, blocks))
}

enum Round {
    Done(Vec<Item>),
    /// Something moved in between: look again.
    Again,
}
/// `dir` is a folder of the Drive app that no backup copies.
pub struct Sync<L: Local, N: Net> {
    file: File,
    key: Option<AccountKey>,
    pub local: L,
    pub net: N,
}
impl<L: Local, N: Net> Sync<L, N> {
    pub fn new(dir: &Path, key: Option<AccountKey>, local: L, net: N) -> Self {
        Sync { file: File(dir.join("sync-state.v1.json")), key, local, net }
    }
    /// Binds this device to an account. Call it before the key is kept. Nothing is sent.
    pub fn sign_in(&mut self, key: AccountKey) -> Result<()> {
        let mut state = self.file.read()?;
        if state.volume.as_ref().is_some_and(|v| *v != key.volume()) {
            return err("other-account", "signed in as another account");
        }
        state.volume = Some(key.volume());
        self.file.write(&state)?;
        self.key = Some(key);
        Ok(())
    }
    /// What the screen shows without asking the server.
    pub fn status(&mut self) -> Result<Report> {
        let state = self.file.read()?;
        let mut items = state.last.clone();
        for h in self.here()? {
            let sent = state.spaces.get(&h.id).is_some_and(|s| version_of(s) == h.signed.version());
            match items.iter_mut().find(|i| i.id == h.id) {
                Some(i) if i.state == ItemState::Synced && !sent => i.state = ItemState::Waiting,
                Some(i) if i.state == ItemState::Newer && !sent => i.state = ItemState::Conflict,
                Some(_) => {}
                None => items.push(Item { id: h.id, app: h.app, state: ItemState::Waiting, problem: None }),
            }
        }
        Ok(self.report(&state, items))
    }
    fn report(&self, state: &State, items: Vec<Item>) -> Report {
        Report { signed_in: self.key.is_some(), items, problem: state.problem.clone(), synced_at: state.synced_at, used: state.usage.map(|u| u.0), limit: state.usage.map(|u| u.1) }
    }

    /// One run. What this device has is never changed by it, except that a namespace it does not have
    /// at all is brought back.
    pub fn run(&mut self) -> Result<Report> {
        let mut state = self.file.read()?;
        let done = self.rounds(&mut state);
        match &done {
            Ok(items) => {
                state.last = items.clone();
                state.problem = None;
                if items.iter().all(|i| i.state == ItemState::Synced) {
                    state.synced_at = Some(self.net.now());
                }
            }
            Err(e) => state.problem = Some(e.code.into()),
        }
        self.file.write(&state)?;
        done?;
        self.status()
    }
    fn rounds(&mut self, state: &mut State) -> Result<Vec<Item>> {
        for _ in 0..4 {
            if let Round::Done(items) = self.round(state)? {
                return Ok(items);
            }
        }
        err("busy", "the content kept changing")
    }
    fn account(&self, state: &State) -> Result<AccountKey> {
        match (&self.key, &state.volume) {
            (Some(k), Some(v)) if k.volume() == *v => Ok(k.clone()),
            (Some(_), Some(_)) => err("other-account", "the key belongs to another account"),
            _ => err("not-signed-in", "no account key"),
        }
    }
    fn round(&mut self, state: &mut State) -> Result<Round> {
        let key = self.account(state)?;
        let (mut head, mut there) = self.look(&key, state)?;
        if self.settle(&key, state, head.as_ref())? {
            (head, there) = self.look(&key, state)?;
        }
        let here: BTreeMap<String, Here> = self.here()?.into_iter().map(|h| (h.id.clone(), h)).collect();
        let (mut items, mut send) = (vec![], vec![]);
        for (id, e) in &there {
            let theirs = (e.epoch, e.root.clone());
            let common = state.spaces.get(id).map(version_of);
            let mut item = Item { id: id.clone(), app: e.app.clone(), state: ItemState::Synced, problem: None };
            match here.get(id) {
                None => {
                    match self.fetch(&key, e).and_then(|(signed, blocks, packs)| self.adopt(id, &e.app, &signed, &blocks, &BTreeSet::new(), false).map(|()| packs)) {
                        Ok(packs) => {
                            state.spaces.insert(id.clone(), Space { app: e.app.clone(), epoch: e.epoch, root: e.root.clone(), packs });
                            self.file.write(state)?;
                        }
                        Err(e) if matches!(e.code, "content-changed" | "content-missing" | "no-space") => (item.state, item.problem) = (ItemState::Failed, Some(e.code.into())),
                        Err(e) => return Err(e),
                    }
                }
                Some(h) if h.signed.version() == theirs => {
                    if common != Some(theirs) {
                        // The same version came here another way. Its packs are not known, so the next one is sent whole.
                        state.spaces.insert(id.clone(), Space { app: e.app.clone(), epoch: e.epoch, root: e.root.clone(), packs: vec![] });
                    }
                }
                Some(h) if common.as_ref() == Some(&theirs) => send.push(h),
                Some(h) => item.state = if common == Some(h.signed.version()) { ItemState::Newer } else { ItemState::Conflict },
            }
            items.push(item);
        }
        for (id, h) in here.iter().filter(|(id, _)| !there.contains_key(*id)) {
            items.push(Item { id: id.clone(), app: h.app.clone(), state: ItemState::Synced, problem: None });
            send.push(h);
        }
        if send.is_empty() {
            return Ok(Round::Done(items));
        }
        self.send(&key, state, head.as_ref(), there, &send).map(|sent| if sent { Round::Done(items) } else { Round::Again })
    }
    /// The newest commit and what it holds. From then on nothing older is accepted.
    fn look(&mut self, key: &AccountKey, state: &mut State) -> Result<(Option<Commit>, Entries)> {
        let mut remote = Remote { net: &mut self.net, key };
        let Some(head) = remote.head(state.seen.as_ref())? else { return Ok((None, Entries::new())) };
        let Some(id) = head.manifest() else { return err("content-changed", "the commit names no manifest") };
        let bytes = remote.get(&id)?;
        let manifest: Value = serde_json::from_slice(&bytes).unwrap_or_default();
        let Some(sealed) = manifest["sealed"].as_str().and_then(unhex) else { return err("content-changed", "not a manifest") };
        let Ok(there) = serde_json::from_slice::<Entries>(&key.open("manifest", &sealed)?) else { return err("content-changed", "not a manifest") };
        state.seen = Some((head.epoch, head.digest()));
        self.file.write(state)?;
        Ok((Some(head), there))
    }
    /// Finds out what became of a commit whose answer never came. True when the server has moved.
    fn settle(&mut self, key: &AccountKey, state: &mut State, head: Option<&Commit>) -> Result<bool> {
        let Some(p) = state.pending.clone() else { return Ok(false) };
        if p.commit.base == head.map(Commit::digest) {
            return self.commit(key, state, p).map(|_| true);
        }
        let mut remote = Remote { net: &mut self.net, key };
        let arrived = match head {
            Some(h) if h.epoch >= p.commit.epoch => h.digest() == p.commit.digest() || remote.is_at(&p.commit)?,
            _ => false,
        };
        if arrived {
            state.spaces = p.spaces;
        }
        state.pending = None;
        self.file.write(state)?;
        Ok(false)
    }
    /// Sends a commit that is already written down. False: another device was first.
    fn commit(&mut self, key: &AccountKey, state: &mut State, p: Pending) -> Result<bool> {
        let sent = Remote { net: &mut self.net, key }.commit(&p.commit);
        // Without a clear answer the commit stays pending, and the same one is sent again.
        if !matches!(&sent, Err(e) if matches!(e.code, "offline" | "busy" | "no-consent")) {
            state.pending = None;
        }
        if matches!(sent, Ok(Sent::Done)) {
            state.seen = Some((p.commit.epoch, p.commit.digest()));
            state.spaces = p.spaces;
        }
        self.file.write(state)?;
        Ok(matches!(sent?, Sent::Done))
    }
    fn send(&mut self, key: &AccountKey, state: &mut State, head: Option<&Commit>, mut next: Entries, send: &[&Here]) -> Result<bool> {
        let mut spaces = state.spaces.clone();
        let mut packs: Vec<Vec<u8>> = vec![];
        for h in send {
            let live = h.signed.blocks();
            let mut keep: Vec<Pack> = next.get(&h.id).and_then(|_| spaces.get(&h.id)).map(|s| s.packs.clone()).unwrap_or_default();
            keep.retain(|p| p.blocks.keys().any(|c| live.contains(c)));
            // In bytes: a small change replaces most of the tree's small blocks and hardly any content.
            let held = || keep.iter().flat_map(|p| &p.blocks);
            let (all, used) = (held().map(|b| b.1).sum::<u64>(), held().filter(|b| live.contains(b.0)).map(|b| b.1).sum::<u64>());
            if keep.len() >= MANY || used * 2 < all {
                keep.clear();
            }
            let have: BTreeSet<&String> = keep.iter().flat_map(|p| p.blocks.keys()).collect();
            let (mut batch, mut size) = (vec![], 0);
            let mut fresh = vec![];
            for cid in live.iter().filter(|c| !have.contains(c)) {
                let Some(bytes) = self.block(&h.id, cid)? else { return Ok(false) };
                if size + bytes.len() > PACK {
                    fresh.push(std::mem::take(&mut batch));
                    size = 0;
                }
                size += bytes.len();
                batch.push((cid.clone(), bytes));
            }
            fresh.push(batch);
            let last = fresh.len() - 1;
            for (i, blocks) in fresh.into_iter().enumerate() {
                let sealed = key.seal("pack", &pack((i == last).then_some(&h.signed), &blocks)?)?;
                keep.push(Pack { id: sha256_hex(&sealed), bytes: sealed.len() as u64, blocks: blocks.into_iter().map(|(c, b)| (c, b.len() as u64)).collect() });
                packs.push(sealed);
            }
            let (epoch, root) = h.signed.version();
            next.insert(h.id.clone(), Entry { app: h.app.clone(), epoch, root: root.clone(), packs: keep.iter().map(|p| (p.id.clone(), p.bytes)).collect() });
            spaces.insert(h.id.clone(), Space { app: h.app.clone(), epoch, root, packs: keep });
        }
        let list: Vec<&(String, u64)> = next.values().flat_map(|e| &e.packs).collect();
        let sealed = key.seal("manifest", &serde_json::to_vec(&next).or_else(|e| err("unavailable", e.to_string()))?)?;
        let manifest = json!({ "v": 1, "packs": list, "sealed": hex(&sealed) }).to_string().into_bytes();
        let needed = manifest.len() as u64 + list.iter().map(|p| p.1).sum::<u64>();

        let mut remote = Remote { net: &mut self.net, key };
        // Ask before anything is sent: a pack that no commit names would only take up space.
        let usage = remote.usage()?;
        state.usage = Some((usage.used, usage.limit));
        if needed > usage.limit && needed > usage.used {
            return err("limit-reached", format!("needs {needed} of {}", usage.limit));
        }
        for p in &packs {
            remote.put(p)?;
        }
        let id = remote.put(&manifest)?;
        let pending = Pending { commit: Commit::after(key, head, &id), spaces };
        state.pending = Some(pending.clone());
        self.file.write(state)?;
        let sent = self.commit(key, state, pending)?;
        if sent {
            state.usage = Some((needed, usage.limit));
        }
        Ok(sent)
    }

    /// Replaces what this device has of one namespace with the server's version. What this device has
    /// not sent is gone afterwards, so the person is asked first.
    pub fn load(&mut self, id: &str) -> Result<Report> {
        let mut state = self.file.read()?;
        let key = self.account(&state)?;
        let (_, there) = self.look(&key, &mut state)?;
        let Some(e) = there.get(id) else { return err("content-missing", "the server has nothing of this app") };
        let (signed, blocks, packs) = self.fetch(&key, e)?;
        let held = self.here()?.into_iter().find(|h| h.id == id).map(|h| h.signed.blocks()).unwrap_or_default();
        self.adopt(id, &e.app, &signed, &blocks, &held, true)?;
        state.spaces.insert(id.into(), Space { app: e.app.clone(), epoch: e.epoch, root: e.root.clone(), packs });
        if let Some(i) = state.last.iter_mut().find(|i| i.id == id) {
            (i.state, i.problem) = (ItemState::Synced, None);
        }
        self.file.write(&state)?;
        self.status()
    }
    /// Everything of one namespace, checked, before any of it reaches the storage host.
    fn fetch(&mut self, key: &AccountKey, e: &Entry) -> Result<(Signed, Blocks, Vec<Pack>)> {
        let (mut record, mut all, mut packs) = (None, Blocks::new(), vec![]);
        for (id, bytes) in &e.packs {
            let sealed = Remote { net: &mut self.net, key }.get(id)?;
            let Some((signed, blocks)) = unpack(&key.open("pack", &sealed)?) else { return err("content-changed", "a pack is damaged") };
            packs.push(Pack { id: id.clone(), bytes: *bytes, blocks: blocks.iter().map(|(c, b)| (c.clone(), b.len() as u64)).collect() });
            all.extend(blocks);
            record = signed.or(record);
        }
        let Some(signed) = record.filter(|s| s.version() == (e.epoch, e.root.clone())) else { return err("content-changed", "the record is not of this version") };
        if signed.blocks().iter().any(|c| !all.contains_key(c)) {
            return err("content-missing", "a block is missing");
        }
        Ok((signed, all, packs))
    }

    // ---- the storage host

    fn ask(&mut self, mut request: Value, bytes: &[u8]) -> Result<(Value, Vec<u8>)> {
        request["v"] = json!(1);
        let Ok((answer, out)) = self.local.call(&request.to_string(), bytes) else { return err("unavailable", "the storage host did not answer") };
        let answer: Value = serde_json::from_str(&answer).unwrap_or_default();
        let detail = format!("{} {}", answer["code"], answer["reason"]);
        match answer["code"].as_str() {
            None if answer["v"] == json!(1) && answer["state"] != "unknown" => Ok((answer, out)),
            Some("no-space" | "quota-exceeded") => err("no-space", detail),
            Some("stopped" | "read-only" | "volume-absent") => err("storage-stopped", detail),
            Some("closure-bad-signature" | "closure-digest-mismatch" | "cid-mismatch") => err("content-changed", detail),
            _ => err("unavailable", detail),
        }
    }
    fn here(&mut self) -> Result<Vec<Here>> {
        let mut answer = self.ask(json!({ "op": "spaces" }), &[])?.0;
        serde_json::from_value(answer["spaces"].take()).or_else(|e| err("unavailable", e.to_string()))
    }
    /// None when the app has saved again and given the block up.
    fn block(&mut self, space: &str, cid: &str) -> Result<Option<Vec<u8>>> {
        match self.ask(json!({ "op": "get", "space": space, "cid": cid }), &[]) {
            Ok((_, bytes)) => Ok(Some(bytes)),
            Err(e) if e.detail.starts_with("\"unauthorized\"") => Ok(None),
            Err(e) => Err(e),
        }
    }
    fn adopt(&mut self, id: &str, app: &str, signed: &Signed, blocks: &Blocks, held: &BTreeSet<String>, replace: bool) -> Result<()> {
        for cid in signed.blocks().difference(held) {
            let request = hex(&random::<32>()?);
            self.ask(json!({ "op": "adopt-block", "space": id, "app": app, "requestId": request, "cid": cid }), &blocks[cid])?;
        }
        let request = hex(&random::<32>()?);
        self.ask(json!({ "op": "adopt", "space": id, "app": app, "requestId": request, "signed": signed, "replace": replace }), &[]).map(drop)
    }
}
