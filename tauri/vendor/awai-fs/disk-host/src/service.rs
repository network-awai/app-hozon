//! Authorisation, one effect per request, quota and the signed closure in front of one volume
//! (host/service.mts). The caller's identity comes from the transport, never from the request.
use crate::canon::*;
use crate::control::{Client, Control, Outcome, Plan};
use crate::durable::{free_bytes, make_dir};
use crate::volume::{Commit, Fault, State, Volume, VolumeOptions};
use serde_json::json;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// Closure nodes one client may register. An app's tree of a few thousand files stays far below.
const MAX_CLOSURE_CIDS: usize = 100_000;

pub struct Options {
    pub meta: PathBuf,
    pub pack: PathBuf,
    /// Outside `meta` and `pack`.
    pub control: PathBuf,
    /// Free bytes that a write must leave on the device.
    pub floor: u64,
    pub now: fn() -> u64,
    /// Test seams.
    pub fs_type: Option<String>,
    pub free: Option<fn() -> u64>,
    pub fault: Option<Fault>,
}
impl Options {
    pub fn new(root: &Path, floor: u64) -> Self {
        fn now() -> u64 {
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
        }
        Options { meta: root.join("meta"), pack: root.join("pack"), control: root.join("control"), floor, now, fs_type: None, free: None, fault: None }
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClosureBody {
    pub root: String,
    pub epoch: u64,
    /// Digest of the sorted closure CIDs.
    pub digest: String,
    /// Digest of the sorted CIDs of this closure's content, which the host must hold.
    pub content: String,
    pub signer: String,
    pub signature: String,
}
/// The signature binds the app, so one app's closure is worth nothing in another namespace.
pub fn closure_signing_text(app: &str, root: &str, epoch: u64, digest: &str, content: &str) -> String {
    canonical(&json!({ "v": 1, "app": app, "root": root, "epoch": epoch, "digest": digest, "content": content }))
}
/// A closure with the lists it was signed over: what a copy needs to be accepted somewhere else.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Signed {
    pub body: ClosureBody,
    pub cids: BTreeSet<String>,
    pub content: BTreeSet<String>,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    pub root: String,
    pub epoch: u64,
    pub cids: BTreeSet<String>,
}

pub struct Service {
    volume: Volume,
    control: Control,
    o: Meta,
}
struct Meta {
    pack: PathBuf,
    floor: u64,
    now: fn() -> u64,
    free: Option<fn() -> u64>,
}

impl Service {
    /// Opens the volume below `options`, or creates it on the first start.
    pub fn open(options: Options) -> Result<Self> {
        let Options { meta, pack, control, floor, now, fs_type, free, fault } = options;
        make_dir(&meta)?;
        make_dir(&pack)?;
        let control = Control::open(&control, &[&meta, &pack])?;
        if !Volume::exists(&meta) {
            // A host that has already owned a volume must not replace a missing one with an empty one.
            if control.client_count()? > 0 {
                return err("volume-absent", "this device had a volume and it is gone");
            }
            Volume::create(&meta, &pack)?;
        }
        let volume = Volume::open(
            VolumeOptions {
                meta, pack: pack.clone(), host_id: sha256_hex(&control.secret("host-id")?)[..32].into(), boot_id: random_hex(16)?,
                lease_key: control.secret("lease")?, now: Box::new(now), fs_type, fault,
            },
            &control,
            &mut |found, _| control.settle(found),
        )?;
        Ok(Self { volume, control, o: Meta { pack, floor, now, free } })
    }
    pub fn register(&self, label: &str, identity: &str, quota: u64) -> Result<Client> {
        self.control.register(label, identity, quota)
    }
    pub fn status(&mut self) -> Result<(State, String)> {
        self.volume.status()
    }
    pub fn grade(&self) -> char {
        self.volume.grade()
    }
    /// What counts against the quota: content and closure nodes.
    pub fn used(&self, client: &str) -> Result<u64> {
        Ok(self.control.used(client)? + self.volume.closure_bytes(client)?)
    }
    pub fn close(self) -> Result<()> {
        self.volume.close()
    }

    /// Runs one changing operation once per (client, request id).
    fn once(&mut self, client: &str, request: &str, op: &str, payload: String, work: impl FnOnce(&mut Self, &str) -> Result<(Commit, Plan)>) -> Result<Outcome> {
        self.control.client(client)?;
        if !is_request_id(request) {
            return err("unauthorized", "a request id is 16 to 32 random bytes");
        }
        if let Some(known) = self.control.accept(client, request, op, &sha256_hex(payload.as_bytes()), (self.o.now)())? {
            return Ok(known);
        }
        let done = self.volume.assert_writable().and_then(|_| work(self, &request_bind(client, request)));
        match done {
            Ok((commit, plan)) => self.control.tx(|| {
                self.control.apply(client, &plan)?;
                self.control.committed(client, request, commit)?;
                Ok(Outcome::Committed(commit))
            }),
            Err(e) if e.code == "commit-unknown" => Ok(Outcome::Unknown),
            // It may have failed after the WAL write. The acceptance stays, and the next open settles it.
            Err(e) if e.code == "internal-error" => Err(e),
            Err(e) => {
                self.control.failed(client, request, &e)?;
                Ok(Outcome::Failed { code: e.code.into(), reason: e.reason })
            }
        }
    }

    pub fn put(&mut self, client: &str, request: &str, cid: &str, bytes: &[u8]) -> Result<Outcome> {
        self.put_within(client, request, cid, bytes, true)
    }
    fn put_within(&mut self, client: &str, request: &str, cid: &str, bytes: &[u8], count: bool) -> Result<Outcome> {
        if !is_cid(cid) {
            return err("cid-mismatch", "malformed put");
        }
        let payload = canonical(&json!([cid, sha256_hex(bytes)]));
        self.once(client, request, "put", payload, |s, bind| {
            if bytes.len() > MAX_BLOCK_BYTES {
                return err("too-large", "block exceeds 262,144 bytes");
            }
            if !matches_cid(cid, bytes) {
                return err("cid-mismatch", "the bytes do not hash to the declared CID");
            }
            let owner = s.control.owner(cid)?;
            if s.volume.in_closure(cid) || owner.as_deref().is_some_and(|o| o != client) {
                return err("closure-conflict", "the CID belongs to a closure or to another client");
            }
            if owner.is_none() {
                let (need, quota) = (s.used(client)? + bytes.len() as u64, s.control.client(client)?.quota);
                if count && need > quota {
                    return err("quota-exceeded", format!("needs {need} of {quota} bytes"));
                }
                s.assert_floor(bytes.len() as u64)?;
            }
            let plan = Plan { add: vec![(cid.into(), bytes.len() as u64)], ..Plan::default() };
            s.control.plan(client, request, &plan)?;
            Ok((s.volume.put(cid, bytes, bind)?, plan))
        })
    }
    /// Nothing is deleted to make room.
    fn assert_floor(&self, bytes: u64) -> Result<()> {
        let free = match self.o.free {
            Some(f) => f(),
            None => free_bytes(&self.o.pack)?,
        };
        if free < self.o.floor.saturating_add(bytes) { err("no-space", "the device is at its floor") } else { Ok(()) }
    }
    /// Only the caller's own content or closure nodes.
    pub fn get(&mut self, client: &str, cid: &str) -> Result<Vec<u8>> {
        self.control.client(client)?;
        let own = is_cid(cid) && (self.control.owner(cid)?.as_deref() == Some(client) || self.volume.closure_cids(client).contains(cid));
        if !own {
            return err("unauthorized", "the CID is outside this client's namespace");
        }
        self.volume.read(cid)
    }
    /// `None` means that this namespace has no closure. A volume that cannot be read says so instead:
    /// an app would take an empty answer for "nothing was ever saved here".
    pub fn head(&mut self, client: &str) -> Result<Option<Head>> {
        self.control.client(client)?;
        match self.volume.status()? {
            (State::Stopped, reason) => return err("stopped", reason),
            (State::Absent, reason) => return err("volume-absent", reason),
            _ => {}
        }
        Ok(self.volume.closure(client).map(|c| Head { root: c.root.clone(), epoch: c.epoch, cids: self.volume.closure_cids(client) }))
    }
    pub fn members(&self, client: &str) -> Result<Vec<String>> {
        self.control.client(client)?;
        self.control.members(client)
    }
    pub fn commit_status(&self, client: &str, request: &str) -> Result<Outcome> {
        self.control.client(client)?;
        self.control.outcome(client, request)
    }

    /// Makes `cids` the closure of the caller's namespace. An epoch that is not newer is refused.
    pub fn set_closure(&mut self, client: &str, request: &str, app: &str, body: &ClosureBody, cids: &BTreeSet<String>, content: &BTreeSet<String>) -> Result<Outcome> {
        self.set_closure_over(client, request, app, body, cids, content, false)
    }
    #[allow(clippy::too_many_arguments)]
    fn set_closure_over(&mut self, client: &str, request: &str, app: &str, body: &ClosureBody, cids: &BTreeSet<String>, content: &BTreeSet<String>, replace: bool) -> Result<Outcome> {
        let payload = serde_json::to_string(body)?;
        self.once(client, request, "set-closure", payload, |s, bind| {
            if cids.len() + content.len() > MAX_CLOSURE_CIDS {
                return err("closure-too-large", "too many closure nodes");
            }
            let signer = s.control.client(client)?.signer;
            let signed = closure_signing_text(app, &body.root, body.epoch, &body.digest, &body.content);
            if signer.is_some_and(|k| k != body.signer) || !verify_ed25519(&body.signer, &signed, &body.signature) {
                return err("closure-bad-signature", "the closure is not signed with this namespace's key");
            }
            if !cids.iter().chain(content).all(|c| is_cid(c)) || cid_set_digest(cids) != body.digest || cid_set_digest(content) != body.content || !cids.contains(&body.root) || !cids.is_disjoint(content) {
                return err("closure-digest-mismatch", "the closure list does not match its digest or lacks the root");
            }
            let current = s.volume.closure(client).map_or(0, |c| c.epoch);
            if body.epoch <= current && !replace {
                return err("closure-stale", format!("the current epoch is {current}"));
            }
            let old = s.volume.closure_cids(client);
            let signed = Signed { body: body.clone(), cids: cids.clone(), content: content.clone() };
            let mut plan = Plan { signed: Some(serde_json::to_string(&signed)?), ..Plan::default() };
            for cid in cids.difference(&old) {
                match s.control.owner(cid)? {
                    Some(o) if o == client => plan.remove.push(cid.clone()),
                    Some(_) => return err("closure-conflict", "the CID belongs to another client"),
                    None => return err("closure-unknown", "a closure node was never stored"),
                }
            }
            for cid in content {
                if s.control.owner(cid)?.as_deref() != Some(client) {
                    return err("closure-unknown", "a content block of this closure was never stored");
                }
            }
            for cid in old.difference(cids) {
                plan.add.push((cid.clone(), s.volume.read(cid)?.len() as u64));
            }
            s.control.pin_signer(client, &body.signer)?;
            s.control.plan(client, request, &plan)?;
            Ok((s.volume.set_closure(client, &body.root, body.epoch, cids, bind)?, plan))
        })
    }
    /// Gives up the caller's own content blocks that its closure no longer uses. The closure is never touched.
    pub fn forget(&mut self, client: &str, request: &str, cids: &BTreeSet<String>) -> Result<Outcome> {
        self.once(client, request, "forget", cid_set_digest(cids), |s, bind| {
            for cid in cids {
                if s.volume.in_closure(cid) || s.control.owner(cid)?.as_deref() != Some(client) {
                    return err("closure-unknown", "only the caller's own content can be forgotten");
                }
            }
            let plan = Plan { remove: cids.iter().cloned().collect(), ..Plan::default() };
            s.control.plan(client, request, &plan)?;
            Ok((s.volume.repack(cids, Some(bind))?, plan))
        })
    }

    // ---- for the sync of the Drive app itself, never for another app (ipc::handle_sync)

    /// Every namespace that has content: its id, its app and its newest signed closure. Content that
    /// was saved before the host kept signed closures is left out until its app saves again.
    pub fn spaces(&mut self) -> Result<Vec<(String, String, Signed)>> {
        let mut out = vec![];
        for (id, label) in self.control.clients()? {
            let Some(head) = self.head(&id)? else { continue };
            let Some(record) = self.control.signed(&id)? else { continue };
            let signed: Signed = serde_json::from_str(&record)?;
            if signed.body.epoch == head.epoch && signed.body.root == head.root {
                out.push((id, label, signed));
            }
        }
        Ok(out)
    }
    /// One block of a namespace that is about to be adopted. The host checks the bytes, as always.
    pub fn adopt_block(&mut self, client: &str, app: &str, quota: u64, request: &str, cid: &str, bytes: &[u8]) -> Result<Outcome> {
        self.control.expect(client, app, quota)?;
        // The old and the new version lie here side by side for a moment, so the quota does not count.
        self.put_within(client, request, cid, bytes, false)
    }
    /// Makes a closure from another device the content of its namespace. Its app has signed it, so the
    /// sync cannot make one up. `replace` drops what this device has, and only the person may say so.
    pub fn adopt(&mut self, client: &str, app: &str, request: &str, signed: &Signed, replace: bool) -> Result<Outcome> {
        if !replace && self.head(client)?.is_some() {
            return err("closure-conflict", "this namespace already has content");
        }
        self.set_closure_over(client, request, app, &signed.body, &signed.cids, &signed.content, replace)
    }
}
