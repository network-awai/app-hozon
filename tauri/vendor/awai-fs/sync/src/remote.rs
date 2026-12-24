//! The server as the sync sees it. Every answer is checked here before anybody uses it.
use crate::account::{sha256_hex, unhex, AccountKey};
use crate::{err, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// One HTTPS request to the one server this build knows. `Err` means that no answer came.
pub trait Net {
    /// Asked right before every request. False ends the run: the person has withdrawn the consent.
    fn allowed(&mut self) -> bool;
    fn send(&mut self, method: &str, path: &str, auth: Option<&str>, body: &[u8]) -> std::result::Result<(u16, Vec<u8>), String>;
    /// Unix seconds.
    fn now(&mut self) -> u64;
    fn wait(&mut self, seconds: u64) {
        std::thread::sleep(std::time::Duration::from_secs(seconds));
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Commit {
    pub v: u64,
    pub volume: String,
    pub epoch: u64,
    pub base_epoch: u64,
    pub base: Option<String>,
    pub root: String,
    pub key: String,
    pub sig: String,
}
impl Commit {
    fn text(&self) -> String {
        ["awai-volume-commit/v1", &self.volume, &self.epoch.to_string(), &self.base_epoch.to_string(), self.base.as_deref().unwrap_or("-"), &self.root, &self.key].join("\n")
    }
    pub fn digest(&self) -> String {
        sha256_hex(self.text().as_bytes())
    }
    /// The commit after `base`. `manifest` is the SHA-256 of a manifest that the server already has.
    pub fn after(key: &AccountKey, base: Option<&Commit>, manifest: &str) -> Self {
        let base_epoch = base.map_or(0, |b| b.epoch);
        let mut c = Commit { v: 1, volume: key.volume(), epoch: base_epoch + 1, base_epoch, base: base.map(Commit::digest), root: cid_text(manifest), key: key.public(), sig: String::new() };
        c.sig = key.sign(&c.text());
        c
    }
    /// SHA-256 of the manifest, when `root` is a raw CIDv1.
    pub fn manifest(&self) -> Option<String> {
        let mut bits = 0u32;
        let (mut n, mut out) = (0, vec![]);
        for c in self.root.strip_prefix('b')?.bytes() {
            bits = bits << 5 | B32.iter().position(|b| *b == c)? as u32;
            n += 5;
            if n >= 8 {
                n -= 8;
                out.push((bits >> n) as u8);
                bits &= (1 << n) - 1;
            }
        }
        out.strip_prefix(&[1, 0x55, 0x12, 0x20]).filter(|d| d.len() == 32).map(crate::account::hex)
    }
}
const B32: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";
fn cid_text(sha256: &str) -> String {
    let bytes = [&[1, 0x55, 0x12, 0x20][..], &unhex(sha256).unwrap_or_default()].concat();
    let mut out = String::from("b");
    for five in bytes.chunks(5) {
        let n = (0..5).fold(0u64, |n, i| n << 8 | *five.get(i).unwrap_or(&0) as u64);
        for i in 0..(five.len() * 8).div_ceil(5) {
            out.push(B32[(n >> (35 - 5 * i) & 31) as usize] as char);
        }
    }
    out
}

/// The server's answer to a commit.
pub(crate) enum Sent {
    Done,
    /// Somebody else committed first. Nothing was written.
    Stale,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Usage {
    pub used: u64,
    pub limit: u64,
    pub plan: String,
}
pub(crate) struct Remote<'a> {
    pub net: &'a mut dyn Net,
    pub key: &'a AccountKey,
}
impl Remote<'_> {
    /// The server's zone takes ten requests in ten seconds from one address. A person with several apps
    /// needs more than that for one restore, so a refusal for this reason is waited out.
    fn ask(&mut self, method: &str, path: &str, signed: Option<&str>, body: &[u8]) -> Result<(u16, Vec<u8>)> {
        for _ in 0..5 {
            let answer = self.ask_once(method, path, signed, body)?;
            if answer.0 != 429 {
                return Ok(answer);
            }
            self.net.wait(11);
        }
        err("busy", "429 too many requests")
    }
    fn ask_once(&mut self, method: &str, path: &str, signed: Option<&str>, body: &[u8]) -> Result<(u16, Vec<u8>)> {
        if !self.net.allowed() {
            return err("no-consent", "withdrawn");
        }
        let volume = self.key.volume();
        let auth = signed.map(|what| {
            let at = self.net.now();
            format!("{}.{at}.{}", self.key.public(), self.key.sign(&["awai-volume-request/v1", method, &volume, what, &at.to_string()].join("\n")))
        });
        match self.net.send(method, &format!("/awai-drive/v1/volumes/{volume}/{path}"), auth.as_deref(), body) {
            Ok(answer) => Ok(answer),
            Err(e) => err("offline", e),
        }
    }
    fn failed<T>(&self, status: u16, body: &[u8]) -> Result<T> {
        let code = serde_json::from_slice::<Value>(body).ok().and_then(|v| v["error"].as_str().map(str::to_owned)).unwrap_or_default();
        let detail = format!("{status} {}", code.chars().take(80).collect::<String>());
        match (status, code.as_str()) {
            (_, "volume-not-served") => err("not-served", detail),
            (_, "limit-reached") => err("limit-reached", detail),
            (_, "base-epoch-unknown") => err("rolled-back", detail),
            (_, "base-mismatch") => err("history-split", detail),
            (_, "stored-object-does-not-hash-to-id" | "stored-commit-unreadable" | "stored-chain-broken") => err("content-changed", detail),
            (_, "object-not-found" | "hinted-commit-missing" | "objects-missing" | "manifest-missing") => err("content-missing", detail),
            (503, _) | (_, "commit-in-progress") => err("busy", detail),
            _ => err("unavailable", detail),
        }
    }
    fn commit_at(&mut self, which: &str) -> Result<Option<Commit>> {
        let (status, body) = self.ask("GET", &format!("commits/{which}"), None, &[])?;
        if status == 404 && serde_json::from_slice::<Value>(&body).is_ok_and(|v| v["error"] == "commit-not-found") {
            return Ok(None);
        }
        if status != 200 {
            return self.failed(status, &body);
        }
        let commit = serde_json::from_slice::<Value>(&body).ok().and_then(|v| serde_json::from_value::<Commit>(v["commit"].clone()).ok());
        // The server cannot make up a commit: only this account's key signs one.
        match commit {
            Some(c) if c.v == 1 && c.volume == self.key.volume() && c.key == self.key.public() && c.epoch == c.base_epoch + 1 && self.key.verifies(&c.text(), &c.sig) => Ok(Some(c)),
            _ => err("content-changed", "the commit is not one of this account"),
        }
    }
    /// The newest commit, once it is known to continue what this device has seen.
    pub fn head(&mut self, seen: Option<&(u64, String)>) -> Result<Option<Commit>> {
        let head = self.commit_at("head")?;
        let Some((epoch, digest)) = seen else { return Ok(head) };
        let Some(head) = head else { return err("rolled-back", format!("seen {epoch}, the server has none")) };
        if head.epoch < *epoch {
            return err("rolled-back", format!("seen {epoch}, the server shows {}", head.epoch));
        }
        let mut at = head.clone();
        while at.epoch > *epoch {
            if at.base_epoch == *epoch {
                return if at.base.as_ref() == Some(digest) { Ok(Some(head)) } else { err("history-split", format!("another commit {epoch}")) };
            }
            let before = self.commit_at(&at.base_epoch.to_string())?;
            match before {
                Some(b) if b.epoch == at.base_epoch && Some(b.digest()) == at.base => at = b,
                _ => return err("history-split", format!("commit {} does not follow", at.epoch)),
            }
        }
        if at.digest() == *digest { Ok(Some(head)) } else { err("history-split", format!("another commit {epoch}")) }
    }
    /// Whether this commit is part of the server's chain.
    pub fn is_at(&mut self, commit: &Commit) -> Result<bool> {
        Ok(self.commit_at(&commit.epoch.to_string())?.is_some_and(|c| c.digest() == commit.digest()))
    }
    pub fn get(&mut self, id: &str) -> Result<Vec<u8>> {
        let (status, body) = self.ask("GET", &format!("objects/{id}"), Some(id), &[])?;
        if status != 200 {
            return self.failed(status, &body);
        }
        if sha256_hex(&body) == id { Ok(body) } else { err("content-changed", "an object does not match its name") }
    }
    pub fn put(&mut self, bytes: &[u8]) -> Result<String> {
        let id = sha256_hex(bytes);
        let (status, body) = self.ask("PUT", &format!("objects/{id}"), Some(&id), bytes)?;
        if status == 200 { Ok(id) } else { self.failed(status, &body) }
    }
    pub fn commit(&mut self, commit: &Commit) -> Result<Sent> {
        let (status, body) = self.ask("POST", "commits", None, json!(commit).to_string().as_bytes())?;
        match status {
            200 | 201 => Ok(Sent::Done),
            409 if serde_json::from_slice::<Value>(&body).is_ok_and(|v| v["error"] == "base-epoch-stale") => Ok(Sent::Stale),
            _ => self.failed(status, &body),
        }
    }
    pub fn usage(&mut self) -> Result<Usage> {
        let (status, body) = self.ask("GET", "usage", Some("usage"), &[])?;
        if status != 200 {
            return self.failed(status, &body);
        }
        let v: Value = serde_json::from_slice(&body).unwrap_or_default();
        match (v["used"].as_u64(), v["limit"].as_u64(), v["plan"].as_str()) {
            (Some(used), Some(limit), Some(plan)) => Ok(Usage { used, limit, plan: plan.into() }),
            _ => err("unavailable", "the usage is not readable"),
        }
    }
}
