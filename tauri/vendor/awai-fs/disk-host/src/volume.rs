//! The hosted-file volume: the one module that opens the device directories (host/volume.mts).
use crate::canon::*;
use crate::durable::*;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::Sha256;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

const FORMAT: &str = "awai.disk.otehon-host.v0";
const LABEL: &str = "AWAI-DISK";
const MAX_PACK_BYTES: usize = 16 * 1024 * 1024;
const LEASE_MS: u64 = 60_000;
const ZERO: &str = "0000000000000000000000000000000000000000000000000000000000000000";
const MAGIC: &[u8; 4] = b"AWH0";
const HEAD: usize = 66;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    Ok,
    PackAbsent,
    Absent,
    ReadOnly,
    Stopped,
}
impl State {
    pub fn name(&self) -> &'static str {
        match self {
            State::Ok => "ok",
            State::PackAbsent => "degraded-pack-absent",
            State::Absent => "volume-absent",
            State::ReadOnly => "read-only",
            State::Stopped => "stopped",
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Commit {
    pub generation: u64,
    pub seq: u64,
}
pub struct Recovered {
    pub bind: String,
    pub commit: Commit,
}
#[derive(Debug, Clone)]
pub struct Closure {
    pub root: String,
    pub epoch: u64,
    set: String,
}
/// Where the host keeps what the medium itself cannot prove.
pub trait HighWater {
    fn read(&self, lineage: &str, instance: &str) -> Result<Option<(u64, u64)>>;
    fn raise(&self, lineage: &str, instance: &str, epoch: u64, opens: u64) -> Result<()>;
}
pub type Fault = Box<dyn Fn(&str) -> std::io::Result<()> + Send>;
pub struct VolumeOptions {
    pub meta: PathBuf,
    pub pack: PathBuf,
    pub host_id: String,
    pub boot_id: String,
    pub lease_key: Vec<u8>,
    pub now: Box<dyn Fn() -> u64 + Send>,
    /// Test seams.
    pub fs_type: Option<String>,
    pub fault: Option<Fault>,
}

#[derive(Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
struct FileId {
    seg: bool,
    id: String,
}
#[derive(Clone)]
struct Where {
    file: FileId,
    off: u64,
    len: u64,
}

struct Frame {
    seq: u64,
    generation: u64,
    prev: String,
    payload: Vec<u8>,
    digest: String,
    end: usize,
}
fn encode_frame(seq: u64, generation: u64, epoch: u64, prev: &str, payload: &[u8]) -> Vec<u8> {
    let mut out = MAGIC.to_vec();
    out.extend([0, 1]);
    out.extend((payload.len() as u32).to_be_bytes());
    for n in [seq, generation, epoch] {
        out.extend(n.to_be_bytes());
    }
    out.extend(unhex(prev).unwrap_or_default());
    out.extend(payload);
    let digest = sha256(&out);
    out.extend(digest);
    out
}
fn decode_frame(bytes: &[u8], at: usize) -> Option<Frame> {
    let head = bytes.get(at..at + HEAD)?;
    if &head[..4] != MAGIC || head[4] != 0 || head[5] != 1 {
        return None;
    }
    let number = |from: usize| u64::from_be_bytes(head[from..from + 8].try_into().unwrap_or_default());
    let end = at + HEAD + u32::from_be_bytes(head[6..10].try_into().ok()?) as usize;
    let digest = bytes.get(end..end + 32)?;
    if sha256(&bytes[at..end]) != digest {
        return None;
    }
    Some(Frame { seq: number(10), generation: number(18), prev: hex(&head[34..66]), payload: bytes[at + HEAD..end].to_vec(), digest: hex(digest), end: end + 32 })
}

fn varint(mut n: usize) -> Vec<u8> {
    let mut out = vec![];
    while n > 127 {
        out.push((n & 127) as u8 | 128);
        n >>= 7;
    }
    out.push(n as u8);
    out
}
type PackIndex = Vec<(String, u64, u64)>;
/// Indexless CARv2 around a CARv1 payload with no roots.
fn encode_pack(blocks: &[(String, Vec<u8>)]) -> (Vec<u8>, PackIndex) {
    const PRAGMA: [u8; 11] = [0x0a, 0xa1, 0x67, 0x76, 0x65, 0x72, 0x73, 0x69, 0x6f, 0x6e, 0x02];
    let mut data = unhex("11a265726f6f7473806776657273696f6e01").unwrap_or_default();
    let start = PRAGMA.len() + 40;
    let mut index = vec![];
    for (cid, bytes) in blocks {
        data.extend(varint(36 + bytes.len()));
        data.extend(unhex(cid).unwrap_or_default());
        index.push((cid.clone(), (start + data.len()) as u64, bytes.len() as u64));
        data.extend(bytes);
    }
    let mut out = PRAGMA.to_vec();
    out.extend([0; 16]);
    for n in [start as u64, data.len() as u64, 0] {
        out.extend(n.to_le_bytes());
    }
    out.extend(data);
    (out, index)
}

fn text(v: &Value, key: &str) -> Result<String> {
    v[key].as_str().map(str::to_owned).ok_or_else(|| Error { code: "stopped", reason: format!("a record lacks {key}") })
}
fn number(v: &Value, key: &str) -> Result<u64> {
    v[key].as_u64().ok_or_else(|| Error { code: "stopped", reason: format!("a record lacks {key}") })
}
fn strings(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect()).unwrap_or_default()
}

#[derive(Clone)]
struct Slot {
    at: u8,
    root: Value,
    digest: String,
}
/// Newest first, and whether a slot was damaged.
fn read_slots(meta: &Path) -> Result<(Vec<Slot>, bool)> {
    let (mut valid, mut damaged) = (vec![], false);
    for at in [0u8, 1] {
        let Some(bytes) = read_if_present(&meta.join(format!("root-{at}")))? else { continue };
        let slot = serde_json::from_slice::<Value>(&bytes).ok().and_then(|v| {
            let body = v["body"].as_str()?;
            let digest = v["digest"].as_str()?.to_owned();
            let root = serde_json::from_str::<Value>(body).ok()?;
            (sha256_hex(body.as_bytes()) == digest && root["generation"].is_u64()).then_some(Slot { at, root, digest })
        });
        match slot {
            Some(s) => valid.push(s),
            None => damaged = true,
        }
    }
    valid.sort_by_key(|s| std::cmp::Reverse(s.root["generation"].as_u64()));
    Ok((valid, damaged))
}
fn write_slot(meta: &Path, at: u8, root: &Value) -> Result<String> {
    let body = canonical(root);
    let digest = sha256_hex(body.as_bytes());
    replace_file(&meta.join(format!("root-{at}")), canonical(&json!({ "body": body, "digest": digest })).as_bytes())?;
    Ok(digest)
}
fn write_state(meta: &Path, value: &Value) -> Result<String> {
    let bytes = canonical(value).into_bytes();
    let digest = sha256_hex(&bytes);
    let file = meta.join("state").join(&digest);
    if !file.exists() {
        replace_file(&file, &bytes)?;
    }
    Ok(digest)
}
fn read_label(dir: &Path) -> Result<Option<Value>> {
    Ok(read_if_present(&dir.join(LABEL))?.and_then(|b| serde_json::from_slice(&b).ok()))
}
fn wal_name(first: u64) -> String {
    format!("seg-{first:016}.wal")
}
fn wal_segments(meta: &Path) -> Result<Vec<u64>> {
    let mut out: Vec<u64> = fs::read_dir(meta.join("wal"))?
        .filter_map(|e| e.ok()?.file_name().to_str()?.strip_prefix("seg-")?.strip_suffix(".wal")?.parse().ok())
        .collect();
    out.sort_unstable();
    Ok(out)
}

pub struct Volume {
    pub lineage: String,
    pub instance: String,
    o: VolumeOptions,
    _lock: ProcessLock,
    pack_device: String,
    grade: char,
    grade_reason: String,
    stop: Option<(&'static str, String)>,
    epoch: u64,
    opens: u64,
    generation: u64,
    slot: u8,
    root_digest: String,
    seq: u64,
    wal_prev: String,
    wal_file: Option<PathBuf>,
    blocks: BTreeMap<String, Where>,
    closures: BTreeMap<String, Closure>,
    sets: HashMap<String, BTreeSet<String>>,
    retired: BTreeSet<FileId>,
    seg: Option<(String, u64)>,
    pack_verified: bool,
}

impl Volume {
    pub fn create(meta: &Path, pack: &Path) -> Result<()> {
        for dir in [meta, pack] {
            if !dir.is_dir() {
                return err("volume-absent", "a device directory is missing");
            }
            if read_label(dir)?.is_some() {
                return err("busy", "the device is already labelled");
            }
        }
        let (lineage, instance, device) = (random_hex(16)?, random_hex(16)?, random_hex(16)?);
        for d in ["wal", "state", "closure", "orphan", "cache"] {
            make_dir(&meta.join(d))?;
        }
        for d in ["open", "packs"] {
            make_dir(&pack.join(d))?;
        }
        let label = |role: &str, device: &str| json!({ "format": FORMAT, "lineage": lineage, "deviceId": device, "role": role, "profile": "local-meta" });
        replace_file(&pack.join(LABEL), canonical(&label("pack", &device)).as_bytes())?;
        let checkpoint = write_state(meta, &json!({ "blocks": {}, "closures": {}, "retired": [] }))?;
        write_slot(meta, 0, &json!({ "format": FORMAT, "lineage": lineage, "instance": instance, "profile": "local-meta", "packDevice": device,
            "generation": 1, "epoch": 0, "prev": ZERO, "checkpoint": checkpoint, "walSeq": 1, "walPrev": ZERO }))?;
        // The metadata label comes last: without it the volume does not exist and can be created again.
        replace_file(&meta.join(LABEL), canonical(&label("meta", &random_hex(16)?)).as_bytes())?;
        Ok(())
    }
    pub fn exists(meta: &Path) -> bool {
        meta.join(LABEL).exists() || meta.join("root-0").exists()
    }

    /// `busy` when a live process owns the volume; every other failure gives a stopped volume.
    pub fn open(o: VolumeOptions, high: &dyn HighWater, recovered: &mut dyn FnMut(&[Recovered], &Volume) -> Result<()>) -> Result<Volume> {
        let (slots, _) = read_slots(&o.meta)?;
        let Some(first) = slots.first() else { return err("volume-absent", "no readable volume in the metadata directory") };
        let (lineage, instance) = (text(&first.root, "lineage")?, text(&first.root, "instance")?);
        let Some(lock) = ProcessLock::try_acquire(&o.meta.join("lock"))? else { return err("busy", "another process has this volume open") };
        let mut v = Volume {
            lineage, instance, o, _lock: lock, pack_device: String::new(), grade: 'C', grade_reason: "not probed".into(), stop: None,
            epoch: 0, opens: 0, generation: 0, slot: 0, root_digest: ZERO.into(), seq: 0, wal_prev: ZERO.into(), wal_file: None,
            blocks: BTreeMap::new(), closures: BTreeMap::new(), sets: HashMap::new(), retired: BTreeSet::new(), seg: None, pack_verified: false,
        };
        if let Err(e) = v.start(high, recovered) {
            if e.code == "busy" {
                return Err(e);
            }
            v.halt("recovery", e.reason);
        }
        Ok(v)
    }
    fn halt(&mut self, kind: &'static str, reason: impl Into<String>) {
        if self.stop.is_none() {
            self.stop = Some((kind, reason.into()));
        }
    }
    fn meta(&self, a: &str) -> PathBuf {
        self.o.meta.join(a)
    }
    fn start(&mut self, high: &dyn HighWater, recovered: &mut dyn FnMut(&[Recovered], &Volume) -> Result<()>) -> Result<()> {
        let label = read_label(&self.o.meta)?;
        let (slots, damaged) = read_slots(&self.o.meta)?;
        let (Some(label), Some(newest)) = (label, slots.first().cloned()) else { return Ok(self.halt("recovery", "no valid label or root slot")) };
        let root = newest.root;
        if let Some(older) = slots.get(1) {
            if older.root["prev"] == root["prev"] {
                return Ok(self.halt("fork", "two root slots name the same previous root"));
            }
            if root["prev"] != json!(older.digest) {
                return Ok(self.halt("recovery", "root slots are not consecutive"));
            }
        } else if number(&root, "generation")? > 2 && !damaged {
            return Ok(self.halt("recovery", "a root slot is missing"));
        }
        if slots.iter().any(|s| s.root["format"] != json!(FORMAT)) {
            return Ok(self.halt("recovery", "a root slot has a format this program does not know"));
        }
        if root["lineage"] != label["lineage"] || root["profile"] != label["profile"] || label["format"] != json!(FORMAT) {
            return Ok(self.halt("device-set", "label and root disagree"));
        }
        self.pack_device = text(&root, "packDevice")?;

        // Lease and high-water before anything is written.
        let lease_bytes = read_if_present(&self.meta("lease"))?;
        let old = lease_bytes.as_deref().map(|b| self.read_lease(b));
        if matches!(old, Some(None)) {
            return Ok(self.halt("recovery", "lease MAC does not verify"));
        }
        let old = old.flatten();
        let field = |k: &str| old.as_ref().and_then(|l| l[k].as_u64()).unwrap_or(0);
        if let Some(l) = &old {
            if l["state"] == json!("held") && l["host"] != json!(self.o.host_id) && field("expiry") > (self.o.now)() {
                return err("busy", "another host holds a lease that has not expired");
            }
        }
        let (seen_epoch, seen_opens) = (number(&root, "epoch")?.max(field("epoch")), field("opens"));
        if let Some((epoch, opens)) = high.read(&self.lineage, &self.instance)? {
            if seen_epoch < epoch || seen_opens < opens {
                return Ok(self.halt("rollback", format!("this device has already seen epoch {epoch} and open {opens}; the medium shows {seen_epoch} and {seen_opens}")));
            }
        }
        if !self.probe_all()? {
            return Ok(());
        }

        self.generation = number(&root, "generation")?;
        self.slot = newest.at;
        self.root_digest = newest.digest;
        let snapshot = self.load_state(&text(&root, "checkpoint")?)?;
        for (cid, w) in snapshot["blocks"].as_object().into_iter().flatten() {
            let id = w[1].as_str().unwrap_or_default().to_owned();
            let (Some(off), Some(len)) = (w[2].as_u64(), w[3].as_u64()) else { return err("stopped", "a block record is damaged") };
            self.blocks.insert(cid.clone(), Where { file: FileId { seg: w[0] == json!("seg"), id }, off, len });
        }
        for (ns, c) in snapshot["closures"].as_object().into_iter().flatten() {
            self.set_closure_record(ns, Closure { root: text(c, "root")?, epoch: number(c, "epoch")?, set: text(c, "set")? })?;
        }
        for f in strings(&snapshot["retired"]) {
            if let Some((at, id)) = f.split_once(':') {
                self.retired.insert(FileId { seg: at == "seg", id: id.into() });
            }
        }
        let found = self.replay(&root)?;
        if self.stop.is_some() || self.grade == 'C' {
            return Ok(());
        }
        self.epoch = seen_epoch + 1;
        self.opens = seen_opens + 1;
        self.write_lease("held", lease_bytes.as_deref())?;
        high.raise(&self.lineage, &self.instance, self.epoch, self.opens)?;
        if self.pack_present()? {
            self.verify_pack()?;
        }
        if self.stop.is_some() {
            return Ok(());
        }
        recovered(&found, self)?; // results are durable before the groups are folded away
        self.checkpoint()
    }
    fn probe_all(&mut self) -> Result<bool> {
        let mut worst = ('A', String::new());
        for (is_meta, dir) in [(true, self.o.meta.clone()), (false, self.o.pack.clone())] {
            if !is_meta && !self.pack_present()? {
                continue;
            }
            let kind = match &self.o.fs_type {
                Some(t) => t.clone(),
                None => fs_type(&dir)?,
            };
            match probe(&dir, is_meta, &kind) {
                Ok((grade, reason)) => {
                    if grade >= worst.0 {
                        worst = (grade, reason);
                    }
                }
                Err(e) => {
                    self.halt("filesystem", e.reason);
                    return Ok(false);
                }
            }
        }
        (self.grade, self.grade_reason) = worst;
        Ok(true)
    }
    fn degrade(&mut self, reason: String) {
        self.grade = 'C';
        self.grade_reason = reason;
    }

    // ---- lease
    fn mac(&self, body: &Value) -> Hmac<Sha256> {
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.o.lease_key).unwrap_or_else(|_| unreachable!("HMAC takes any key length"));
        mac.update(canonical(body).as_bytes());
        mac
    }
    fn read_lease(&self, bytes: &[u8]) -> Option<Value> {
        let mut lease = serde_json::from_slice::<Map<String, Value>>(bytes).ok()?;
        let mac = unhex(lease.remove("mac")?.as_str()?)?;
        let body = Value::Object(lease);
        self.mac(&body).verify_slice(&mac).ok()?;
        Some(body)
    }
    fn write_lease(&self, state: &str, expected: Option<&[u8]>) -> Result<()> {
        if read_if_present(&self.meta("lease"))?.as_deref() != expected {
            return err("busy", "lost the lease compare-and-swap");
        }
        let mut body = json!({ "host": self.o.host_id, "boot": self.o.boot_id, "epoch": self.epoch, "opens": self.opens, "expiry": (self.o.now)() + LEASE_MS, "state": state });
        body["mac"] = json!(hex(&self.mac(&body).finalize().into_bytes()));
        Ok(replace_file(&self.meta("lease"), canonical(&body).as_bytes())?)
    }
    /// Checked before every group commit.
    fn assert_writer(&mut self) -> Result<()> {
        let bytes = read_if_present(&self.meta("lease"))?;
        let lease = bytes.as_deref().and_then(|b| self.read_lease(b));
        let mine = lease.as_ref().is_some_and(|l| l["epoch"] == json!(self.epoch) && l["host"] == json!(self.o.host_id) && l["boot"] == json!(self.o.boot_id) && l["state"] == json!("held"));
        if !mine {
            self.halt("fenced", "the lease belongs to a newer writer");
            return err("stopped", "the lease belongs to a newer writer");
        }
        let expiry = lease.and_then(|l| l["expiry"].as_u64()).unwrap_or(0);
        if expiry < (self.o.now)() + LEASE_MS / 2 {
            self.write_lease("held", bytes.as_deref())?;
        }
        Ok(())
    }

    // ---- state
    fn pack_present(&mut self) -> Result<bool> {
        let Some(label) = read_label(&self.o.pack)? else { return Ok(false) };
        if label["lineage"] != json!(self.lineage) || label["deviceId"] != json!(self.pack_device) {
            self.halt("device-set", "a different pack device is attached");
            return Ok(false);
        }
        Ok(true)
    }
    pub fn epoch(&self) -> u64 {
        self.epoch
    }
    pub fn grade(&self) -> char {
        self.grade
    }
    pub fn status(&mut self) -> Result<(State, String)> {
        let present = self.pack_present()?;
        if let Some((kind, reason)) = &self.stop {
            return Ok((State::Stopped, format!("{kind}: {reason}")));
        }
        if read_label(&self.o.meta)?.is_none() {
            return Ok((State::Absent, "metadata device missing".into()));
        }
        if !present {
            self.pack_verified = false;
            return Ok((State::PackAbsent, "the pack device is not attached".into()));
        }
        if !self.pack_verified && self.grade != 'C' {
            if self.probe_all()? && self.grade != 'C' {
                self.verify_pack()?;
            }
            return self.status();
        }
        Ok((if self.grade == 'C' { State::ReadOnly } else { State::Ok }, self.grade_reason.clone()))
    }
    pub fn assert_writable(&mut self) -> Result<()> {
        match self.status()? {
            (State::Ok, _) => Ok(()),
            (State::PackAbsent | State::Absent, reason) => err("volume-absent", reason),
            (State::ReadOnly, reason) => err("read-only", reason),
            (State::Stopped, reason) => err("stopped", reason),
        }
    }

    // ---- checkpoint and recovery
    fn load_state(&self, digest: &str) -> Result<Value> {
        match read_if_present(&self.meta("state").join(digest))? {
            Some(bytes) if sha256_hex(&bytes) == digest => Ok(serde_json::from_slice(&bytes)?),
            _ => err("stopped", format!("state record {} is missing or damaged", &digest[..digest.len().min(12)])),
        }
    }
    fn set_closure_record(&mut self, ns: &str, c: Closure) -> Result<()> {
        let set = strings(&self.load_state(&c.set)?).into_iter().collect();
        self.sets.insert(ns.into(), set);
        self.closures.insert(ns.into(), c);
        Ok(())
    }
    pub fn checkpoint(&mut self) -> Result<()> {
        self.assert_writer()?;
        let at = |f: &FileId| if f.seg { "seg" } else { "pack" };
        let blocks: Map<String, Value> = self.blocks.iter().map(|(cid, w)| (cid.clone(), json!([at(&w.file), w.file.id, w.off, w.len]))).collect();
        let closures: Map<String, Value> = self.closures.iter().map(|(ns, c)| (ns.clone(), json!({ "root": c.root, "epoch": c.epoch, "set": c.set }))).collect();
        let retired: Vec<String> = self.retired.iter().map(|f| format!("{}:{}", at(f), f.id)).collect();
        let checkpoint = write_state(&self.o.meta, &json!({ "blocks": blocks, "closures": closures, "retired": retired }))?;
        let root = json!({ "format": FORMAT, "lineage": self.lineage, "instance": self.instance, "profile": "local-meta", "packDevice": self.pack_device,
            "generation": self.generation + 1, "epoch": self.epoch, "prev": self.root_digest, "checkpoint": checkpoint, "walSeq": self.seq + 1, "walPrev": self.wal_prev });
        let slot = 1 - self.slot;
        self.root_digest = write_slot(&self.o.meta, slot, &root)?;
        self.slot = slot;
        self.generation += 1;
        self.wal_file = None;
        self.collect()
    }
    /// Reclaims what neither root slot can still reach.
    fn collect(&mut self) -> Result<()> {
        let (valid, _) = read_slots(&self.o.meta)?;
        if valid.len() < 2 {
            return Ok(());
        }
        let oldest = valid.iter().filter_map(|s| s.root["walSeq"].as_u64()).min().unwrap_or(0);
        let segments = wal_segments(&self.o.meta)?;
        for pair in segments.windows(2) {
            if pair[1] <= oldest {
                fs::remove_file(self.meta("wal").join(wal_name(pair[0])))?;
            }
        }
        let mut states: BTreeSet<String> = self.closures.values().map(|c| c.set.clone()).collect();
        let mut files: BTreeSet<FileId> = self.blocks.values().map(|w| w.file.clone()).collect();
        for s in &valid {
            let digest = text(&s.root, "checkpoint")?;
            let snapshot = self.load_state(&digest)?;
            states.insert(digest);
            states.extend(snapshot["closures"].as_object().into_iter().flatten().filter_map(|(_, c)| c["set"].as_str().map(str::to_owned)));
            files.extend(snapshot["blocks"].as_object().into_iter().flatten().map(|(_, w)| FileId { seg: w[0] == json!("seg"), id: w[1].as_str().unwrap_or_default().into() }));
        }
        for entry in fs::read_dir(self.meta("state"))? {
            let entry = entry?;
            if entry.file_name().to_str().is_some_and(|n| !states.contains(n)) {
                fs::remove_file(entry.path())?;
            }
        }
        if !self.pack_present()? {
            return Ok(());
        }
        for f in self.retired.clone() {
            if !files.contains(&f) {
                match fs::remove_file(self.file(&f)) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                    _ => self.retired.remove(&f),
                };
            }
        }
        Ok(())
    }
    fn replay(&mut self, root: &Value) -> Result<Vec<Recovered>> {
        let start = number(root, "walSeq")?;
        self.seq = start - 1;
        self.wal_prev = text(root, "walPrev")?;
        let mut out = vec![];
        let segments = wal_segments(&self.o.meta)?;
        for first in &segments {
            let file = self.meta("wal").join(wal_name(*first));
            let bytes = fs::read(&file)?;
            let mut at = 0;
            while at < bytes.len() {
                let Some(frame) = decode_frame(&bytes, at) else {
                    let later = (at + 1..bytes.len()).any(|i| bytes[i..].starts_with(MAGIC) && decode_frame(&bytes, i).is_some_and(|f| f.seq > self.seq));
                    if later || segments.iter().any(|s| s > first) {
                        self.halt("recovery", format!("WAL frame {} is damaged but later groups exist", self.seq + 1));
                        return Ok(vec![]);
                    }
                    // An unfinished last group was never confirmed. Keep it as evidence and cut it off.
                    if self.grade != 'C' {
                        fs::write(self.meta("orphan").join(format!("wal-{}-{}", self.seq + 1, (self.o.now)())), &bytes[at..])?;
                        let f = OpenOptions::new().write(true).open(&file)?;
                        f.set_len(at as u64)?;
                        f.sync_all()?;
                    }
                    break;
                };
                at = frame.end;
                if frame.seq < start {
                    continue;
                }
                if frame.seq != self.seq + 1 || frame.prev != self.wal_prev {
                    self.halt("recovery", format!("WAL chain breaks at {}", frame.seq));
                    return Ok(vec![]);
                }
                let group: Value = serde_json::from_slice(&frame.payload)?;
                for op in group["ops"].as_array().into_iter().flatten() {
                    self.apply(op)?;
                }
                self.seq = frame.seq;
                self.wal_prev = frame.digest;
                out.extend(strings(&group["reqs"]).into_iter().map(|bind| Recovered { bind, commit: Commit { generation: frame.generation, seq: frame.seq } }));
            }
        }
        Ok(out)
    }
    /// Every block that the WAL and the catalog name must be there.
    fn verify_pack(&mut self) -> Result<()> {
        if self.grade == 'C' {
            return Ok(());
        }
        let mut sizes: HashMap<FileId, u64> = HashMap::new();
        for (cid, w) in self.blocks.clone() {
            let size = *sizes.entry(w.file.clone()).or_insert_with(|| fs::metadata(self.file(&w.file)).map(|m| m.len()).unwrap_or(0));
            if w.off + w.len > size {
                return Ok(self.halt("recovery", format!("acknowledged block {} is missing from the pack device", &cid[8..20])));
            }
            if w.file.seg && !matches_cid(&cid, &self.slice(&w)?) {
                return Ok(self.halt("recovery", format!("acknowledged block {} is damaged", &cid[8..20])));
            }
        }
        self.pack_verified = true;
        Ok(())
    }

    // ---- group commit
    fn fault(&self, point: &str) -> std::io::Result<()> {
        self.o.fault.as_ref().map_or(Ok(()), |f| f(point))
    }
    fn commit(&mut self, ops: Vec<Value>, bind: Option<&str>) -> Result<Commit> {
        self.assert_writer()?;
        let seq = self.seq + 1;
        let payload = canonical(&json!({ "ops": ops, "reqs": bind.into_iter().collect::<Vec<_>>() }));
        let frame = encode_frame(seq, self.generation, self.epoch, &self.wal_prev, payload.as_bytes());
        let fresh = self.wal_file.is_none();
        let path = self.wal_file.clone().unwrap_or_else(|| self.meta("wal").join(wal_name(seq)));
        let mut file = OpenOptions::new().append(true).create(true).mode(0o600).open(&path)?;
        let before = file.metadata()?.len();
        if let Err(e) = file.write_all(&frame) {
            file.set_len(before)?;
            return Err(e.into());
        }
        self.wal_file = Some(path);
        let synced = self.fault("wal-before-sync").and_then(|_| file.sync_all()).and_then(|_| if fresh { sync_dir(&self.meta("wal")) } else { Ok(()) });
        if let Err(e) = synced {
            // The frame may or may not be on the medium. Nobody can tell, so nothing is confirmed.
            self.degrade(format!("sync failed: {e}"));
            return err("commit-unknown", "sync failed; writing has stopped");
        }
        self.fault("wal-after-sync")?;
        for op in &ops {
            self.apply(op)?;
        }
        self.seq = seq;
        self.wal_prev = hex(&frame[frame.len() - 32..]);
        Ok(Commit { generation: self.generation, seq })
    }
    fn apply(&mut self, op: &Value) -> Result<()> {
        let seg = |b: &Value| -> Result<(String, Where)> { Ok((text(b, "cid")?, Where { file: FileId { seg: true, id: text(b, "seg")? }, off: number(b, "off")?, len: number(b, "len")? })) };
        match op["op"].as_str().unwrap_or_default() {
            "put" => {
                let (cid, w) = seg(op)?;
                self.blocks.insert(cid, w);
            }
            "seal" => {
                let old: BTreeSet<FileId> = self.blocks.values().map(|w| w.file.clone()).collect();
                for cid in strings(&op["dropped"]) {
                    self.blocks.remove(&cid);
                }
                for p in op["packs"].as_array().into_iter().flatten() {
                    let id = text(p, "id")?;
                    for b in p["blocks"].as_array().into_iter().flatten() {
                        let (Some(cid), Some(off), Some(len)) = (b[0].as_str(), b[1].as_u64(), b[2].as_u64()) else { return err("stopped", "a pack record is damaged") };
                        self.blocks.insert(cid.into(), Where { file: FileId { seg: false, id: id.clone() }, off, len });
                    }
                }
                let live: BTreeSet<FileId> = self.blocks.values().map(|w| w.file.clone()).collect();
                self.retired.extend(old.difference(&live).cloned());
            }
            "closure" => {
                for cid in strings(&op["moved"]) {
                    self.blocks.remove(&cid);
                }
                for b in op["back"].as_array().into_iter().flatten() {
                    let (cid, w) = seg(b)?;
                    self.blocks.insert(cid, w);
                }
                self.set_closure_record(&text(op, "ns")?, Closure { root: text(op, "root")?, epoch: number(op, "epoch")?, set: text(op, "set")? })?;
            }
            "replace-pack" => {
                self.pack_device = text(op, "device")?;
                self.blocks.clear();
                self.retired.clear();
                self.seg = None;
            }
            "note" => {}
            other => return err("stopped", format!("unknown operation in the WAL: {other}")),
        }
        Ok(())
    }

    // ---- blocks
    fn file(&self, f: &FileId) -> PathBuf {
        if f.seg { self.o.pack.join("open").join(format!("seg-{}.seg", f.id)) } else { self.o.pack.join("packs").join(format!("pack-{}.car", f.id)) }
    }
    fn slice(&self, w: &Where) -> Result<Vec<u8>> {
        let mut out = vec![];
        let mut f = File::open(self.file(&w.file))?;
        f.seek(SeekFrom::Start(w.off))?;
        f.take(w.len).read_to_end(&mut out)?;
        Ok(out)
    }
    fn append(&mut self, cid: &str, bytes: &[u8]) -> Result<Value> {
        let (id, size) = match self.seg.take() {
            Some(s) => s,
            None => (random_hex(8)?, 0),
        };
        let mut record = unhex(cid).unwrap_or_default();
        record.extend((bytes.len() as u32).to_be_bytes());
        record.extend(bytes);
        let path = self.file(&FileId { seg: true, id: id.clone() });
        let mut f = OpenOptions::new().append(true).create(true).mode(0o600).open(&path)?;
        self.seg = Some((id.clone(), size));
        if let Err(e) = self.fault("segment").and_then(|_| f.write_all(&record)) {
            f.set_len(size)?;
            return Err(e.into());
        }
        if let Err(e) = f.sync_all().and_then(|_| if size == 0 { sync_dir(&self.o.pack.join("open")) } else { Ok(()) }) {
            self.degrade(format!("sync failed: {e}"));
            return err("read-only", "sync failed; writing has stopped");
        }
        self.seg = Some((id.clone(), size + record.len() as u64));
        Ok(json!({ "cid": cid, "seg": id, "off": size + 40, "len": bytes.len() }))
    }
    pub fn put(&mut self, cid: &str, bytes: &[u8], bind: &str) -> Result<Commit> {
        self.assert_writable()?;
        if bytes.len() > MAX_BLOCK_BYTES {
            return err("too-large", "block exceeds 262,144 bytes");
        }
        if !matches_cid(cid, bytes) {
            return err("cid-mismatch", "the bytes do not hash to the declared CID");
        }
        let op = if self.blocks.contains_key(cid) || self.in_closure(cid) {
            json!({ "op": "note" })
        } else {
            let mut op = self.append(cid, bytes)?;
            op["op"] = json!("put");
            op
        };
        self.commit(vec![op], Some(bind))
    }
    /// Verified bytes, or a refusal. Never a substitute, never zeros.
    pub fn read(&mut self, cid: &str) -> Result<Vec<u8>> {
        let (state, reason) = self.status()?;
        if matches!(state, State::Stopped | State::Absent) {
            return err(if state == State::Stopped { "stopped" } else { "volume-absent" }, reason);
        }
        let bytes = if self.in_closure(cid) {
            read_if_present(&self.meta("closure").join(cid))?.unwrap_or_default()
        } else {
            let Some(w) = self.blocks.get(cid).cloned() else { return err("internal-error", "the block is not on this device") };
            if state == State::PackAbsent {
                return err("volume-absent", reason);
            }
            self.slice(&w)?
        };
        if matches_cid(cid, &bytes) { Ok(bytes) } else { err("internal-error", "the stored block is damaged") }
    }

    // ---- namespace closure: on the metadata device
    pub fn closure(&self, ns: &str) -> Option<&Closure> {
        self.closures.get(ns)
    }
    pub fn closure_cids(&self, ns: &str) -> BTreeSet<String> {
        self.sets.get(ns).cloned().unwrap_or_default()
    }
    pub fn closure_bytes(&self, ns: &str) -> Result<u64> {
        let mut n = 0;
        for cid in self.sets.get(ns).into_iter().flatten() {
            n += fs::metadata(self.meta("closure").join(cid))?.len();
        }
        Ok(n)
    }
    pub fn in_closure(&self, cid: &str) -> bool {
        self.sets.values().any(|s| s.contains(cid))
    }
    pub fn set_closure(&mut self, ns: &str, root: &str, epoch: u64, cids: &BTreeSet<String>, bind: &str) -> Result<Commit> {
        self.assert_writable()?;
        let old = self.closure_cids(ns);
        let mut moved = vec![];
        for cid in cids.difference(&old) {
            let bytes = self.read(cid)?;
            let file = self.meta("closure").join(cid);
            if !file.exists() {
                replace_file(&file, &bytes)?;
            }
            if self.blocks.contains_key(cid) {
                moved.push(cid.clone());
            }
        }
        // Nodes that leave the closure become ordinary content again. Nothing is deleted here.
        let mut back = vec![];
        for cid in old.difference(cids) {
            let bytes = self.read(cid)?;
            back.push(self.append(cid, &bytes)?);
        }
        let set = write_state(&self.o.meta, &json!(cids))?;
        let done = self.commit(vec![json!({ "op": "closure", "ns": ns, "root": root, "epoch": epoch, "set": set, "moved": moved, "back": back })], Some(bind))?;
        for cid in old.difference(cids) {
            if !self.in_closure(cid) {
                let _ = fs::remove_file(self.meta("closure").join(cid));
            }
        }
        Ok(done)
    }

    /// Seals the open segments and leaves out `drop`. Files that hold nothing else are reclaimed.
    pub fn repack(&mut self, drop: &BTreeSet<String>, bind: Option<&str>) -> Result<Commit> {
        self.assert_writable()?;
        let touched: BTreeSet<FileId> = self.blocks.iter().filter(|(cid, _)| drop.contains(*cid)).map(|(_, w)| w.file.clone()).collect();
        let live: Vec<(String, Where)> = self.blocks.iter().filter(|(cid, w)| (w.file.seg || touched.contains(&w.file)) && !drop.contains(*cid)).map(|(c, w)| (c.clone(), w.clone())).collect();
        let (mut packs, mut batch, mut size) = (vec![], vec![], 0);
        for (cid, w) in live {
            let bytes = self.slice(&w)?;
            if !matches_cid(&cid, &bytes) {
                return err("internal-error", "a live block is damaged; nothing was rewritten");
            }
            if size + bytes.len() > MAX_PACK_BYTES {
                packs.push(self.write_pack(&std::mem::take(&mut batch))?);
                size = 0;
            }
            size += bytes.len() + 40;
            batch.push((cid, bytes));
        }
        if !batch.is_empty() {
            packs.push(self.write_pack(&batch)?);
        }
        self.fault("seal-before-wal")?;
        let done = self.commit(vec![json!({ "op": "seal", "packs": packs, "dropped": drop })], bind)?;
        self.seg = None;
        self.checkpoint()?;
        self.checkpoint()?; // both slots must name the new packs before the old files go
        Ok(done)
    }
    fn write_pack(&self, blocks: &[(String, Vec<u8>)]) -> Result<Value> {
        let (bytes, index) = encode_pack(blocks);
        let id = sha256_hex(&bytes);
        let file = self.file(&FileId { seg: false, id: id.clone() });
        replace_file(&file, &bytes)?;
        let back = fs::read(&file)?;
        if sha256_hex(&back) != id || index.iter().any(|(cid, off, len)| !matches_cid(cid, &back[*off as usize..(*off + *len) as usize])) {
            return err("internal-error", "the new pack does not verify");
        }
        Ok(json!({ "id": id, "blocks": index }))
    }
    /// Ends in order and releases the lease, so another host does not have to wait for it.
    pub fn close(mut self) -> Result<()> {
        if self.stop.is_none() && self.epoch > 0 && self.grade != 'C' {
            self.assert_writer()?;
            let lease = read_if_present(&self.meta("lease"))?;
            self.write_lease("released", lease.as_deref())?;
        }
        Ok(())
    }
}
