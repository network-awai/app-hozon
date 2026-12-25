//! The backup file: a CARv1 whose root block is the signed closure; the rest is ciphertext.
use crate::graph::cid_of;
use crate::key::RecoveryKey;
use crate::store::{closure_text, set_digest, Closure};
use crate::{err, Result};
use ed25519_dalek::Signature;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

const KIND: &str = "awai-app-backup/v1";
/// 0xa2 "roots" [tag 42 (0x00 || CID)] "version" 1
const HEAD: ([u8; 14], [u8; 9]) = (
    [0xa2, 0x65, b'r', b'o', b'o', b't', b's', 0x81, 0xd8, 0x2a, 0x58, 0x25, 0x00, 0x01],
    [0x67, b'v', b'e', b'r', b's', b'i', b'o', b'n', 0x01],
);

fn cid_bytes(cid: &str) -> Vec<u8> {
    (0..cid.len()).step_by(2).filter_map(|i| u8::from_str_radix(cid.get(i..i + 2)?, 16).ok()).collect()
}
fn section(out: &mut Vec<u8>, parts: &[&[u8]]) {
    let mut n = parts.iter().map(|p| p.len()).sum::<usize>();
    while n > 127 {
        out.push((n & 127) as u8 | 128);
        n >>= 7;
    }
    out.push(n as u8);
    parts.iter().for_each(|p| out.extend(*p));
}
fn next<'a>(file: &'a [u8], at: &mut usize) -> Option<&'a [u8]> {
    let mut n = 0usize;
    for shift in (0..28).step_by(7) {
        let b = *file.get(*at)?;
        *at += 1;
        n |= ((b & 127) as usize) << shift;
        if b < 128 {
            let part = file.get(*at..at.checked_add(n)?)?;
            *at += n;
            return Some(part);
        }
    }
    None
}

pub fn write(app: &str, c: &Closure, blocks: &BTreeMap<String, Vec<u8>>) -> Vec<u8> {
    let record = json!({ "kind": KIND, "app": app, "root": c.root, "epoch": c.epoch, "closure": c.cids, "content": c.content, "signer": c.signer, "signature": c.signature }).to_string();
    let root = cid_bytes(&cid_of(record.as_bytes()));
    let mut out = vec![];
    section(&mut out, &[&HEAD.0, &root[1..], &HEAD.1]);
    section(&mut out, &[&root, record.as_bytes()]);
    for (cid, bytes) in blocks {
        section(&mut out, &[&cid_bytes(cid), bytes]);
    }
    out
}

pub fn read(app: &str, key: &RecoveryKey, file: &[u8]) -> Result<(Closure, BTreeMap<String, Vec<u8>>)> {
    let changed = |detail: &str| err("backup-changed", detail);
    let mut at = 0;
    let Some(head) = next(file, &mut at) else { return changed("no header") };
    if head.len() != 58 || head[..14] != HEAD.0 || head[49..] != HEAD.1 {
        return changed("not a backup");
    }
    let root = head[13..49].to_vec();
    let (mut record, mut blocks) = (None, BTreeMap::new());
    while at < file.len() {
        let Some(part) = next(file, &mut at).filter(|p| p.len() > 36) else { return changed("the file is cut off") };
        let (cid, bytes) = part.split_at(36);
        let name = cid_of(bytes);
        if cid_bytes(&name) != cid {
            return changed("a block does not match its CID");
        }
        if record.is_none() {
            if cid != root {
                return changed("the first block is not the record");
            }
            record = serde_json::from_slice::<Value>(bytes).ok();
            if record.is_none() {
                return changed("the record is not readable");
            }
        } else if blocks.insert(name, bytes.to_vec()).is_some() {
            return changed("a block is there twice");
        }
    }
    let Some(r) = record.filter(|r| r["kind"] == json!(KIND)) else { return changed("unknown record") };
    if r["app"] != json!(app) {
        return err("backup-other-app", "");
    }
    let set = |k: &str| r[k].as_array().map(|a| a.iter().filter_map(|c| c.as_str().map(str::to_owned)).collect::<BTreeSet<String>>()).unwrap_or_default();
    let field = |k: &str| r[k].as_str().unwrap_or_default().to_owned();
    let c = Closure {
        root: field("root"), epoch: r["epoch"].as_u64().unwrap_or(0), digest: set_digest(&set("closure")), content_digest: set_digest(&set("content")),
        signer: field("signer"), signature: field("signature"), cids: set("closure"), content: set("content"),
    };
    let signer = key.signer(app).verifying_key();
    if cid_bytes(&c.signer) != signer.as_bytes() {
        return err("wrong-key", "the backup is signed with another key");
    }
    let text = closure_text(app, &c.root, c.epoch, &c.digest, &c.content_digest);
    let good = Signature::from_slice(&cid_bytes(&c.signature)).is_ok_and(|s| signer.verify_strict(text.as_bytes(), &s).is_ok());
    let all: BTreeSet<&String> = c.cids.union(&c.content).collect();
    if !good || c.epoch == 0 || !c.cids.contains(&c.root) || !c.cids.is_disjoint(&c.content) || !all.into_iter().eq(blocks.keys()) {
        return changed("the record does not describe these blocks");
    }
    Ok((c, blocks))
}
