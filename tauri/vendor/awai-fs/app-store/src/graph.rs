//! The part of awai-graph-v1 that one file needs: chunks, lists, one leaf, commit and head.
//! `src/awai/graph` reads what this writes (test/graph-rust.cljs).
use crate::{err, Error, Result};
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const MAX_CHUNK: usize = 262_104;
const MAX_INLINE: usize = 512;
const LIST_REFS: usize = 4_000;
const REF: usize = 64;
const PREFIX: &str = "awai-graph-v1/";

fn hmac(key: &[u8], parts: &[&[u8]]) -> [u8; 32] {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).unwrap_or_else(|_| unreachable!("HMAC takes any key length"));
    for p in parts {
        mac.update(p);
    }
    mac.finalize().into_bytes().into()
}
pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn cid_of(bytes: &[u8]) -> String {
    format!("01551220{}", hex(&Sha256::digest(bytes)))
}
fn changed<T>(detail: &str) -> Result<T> {
    err("content-changed", detail)
}

/// The few CBOR items the format uses, in their shortest form.
#[derive(Debug, Clone, PartialEq)]
enum Item {
    Null,
    Int(u64),
    Bytes(Vec<u8>),
    Text(String),
    List(Vec<Item>),
}
impl Item {
    fn write(&self, out: &mut Vec<u8>) {
        let mut head = |kind: u8, n: u64| match n {
            0..=23 => out.push(kind << 5 | n as u8),
            24..=0xff => out.extend([kind << 5 | 24, n as u8]),
            0x100..=0xffff => { out.push(kind << 5 | 25); out.extend((n as u16).to_be_bytes()) }
            0x1_0000..=0xffff_ffff => { out.push(kind << 5 | 26); out.extend((n as u32).to_be_bytes()) }
            _ => { out.push(kind << 5 | 27); out.extend(n.to_be_bytes()) }
        };
        match self {
            Item::Null => out.push(0xf6),
            Item::Int(n) => head(0, *n),
            Item::Bytes(b) => { head(2, b.len() as u64); out.extend(b) }
            Item::Text(t) => { head(3, t.len() as u64); out.extend(t.as_bytes()) }
            Item::List(l) => { head(4, l.len() as u64); l.iter().for_each(|i| i.write(out)) }
        }
    }
    fn encode(&self) -> Vec<u8> {
        let mut out = vec![];
        self.write(&mut out);
        out
    }
    fn read(bytes: &[u8], at: &mut usize, depth: u8) -> Option<Item> {
        let first = *bytes.get(*at)?;
        *at += 1;
        if first == 0xf6 {
            return Some(Item::Null);
        }
        let wide = match first & 31 { 24 => 1, 25 => 2, 26 => 4, 27 => 8, n if n < 24 => 0, _ => return None };
        let n = if wide == 0 { (first & 31) as u64 } else { bytes.get(*at..*at + wide)?.iter().fold(0, |n, b| n << 8 | *b as u64) };
        *at += wide;
        let mut take = || { let part = bytes.get(*at..at.checked_add(usize::try_from(n).ok()?)?)?; *at += part.len(); Some(part.to_vec()) };
        match first >> 5 {
            0 => Some(Item::Int(n)),
            2 => take().map(Item::Bytes),
            3 => String::from_utf8(take()?).ok().map(Item::Text),
            4 if depth > 0 && n <= 4096 => (0..n).map(|_| Item::read(bytes, at, depth - 1)).collect::<Option<Vec<_>>>().map(Item::List),
            _ => None,
        }
    }
    fn decode(bytes: &[u8]) -> Result<Item> {
        let mut at = 0;
        match Item::read(bytes, &mut at, 8) {
            Some(item) if at == bytes.len() && item.encode() == bytes => Ok(item),
            _ => changed("not in canonical form"),
        }
    }
}
fn refs(list: &[Vec<u8>]) -> Item {
    Item::List(list.iter().cloned().map(Item::Bytes).collect())
}

pub struct Context {
    kinds: BTreeMap<&'static str, [u8; 32]>,
}
/// A sealed version of the file. `closure` is what is needed to find the content, `content` the content.
pub struct Snapshot {
    pub root: String,
    pub closure: BTreeMap<String, Vec<u8>>,
    pub content: BTreeMap<String, Vec<u8>>,
    pub commit: Vec<u8>,
}
pub struct Opened {
    pub data: Vec<u8>,
    pub commit: Vec<u8>,
}
pub type Fetch<'a> = &'a mut dyn FnMut(&str) -> Result<Vec<u8>>;

impl Context {
    pub fn new(secret: &[u8; 32]) -> Self {
        Self { kinds: ["chunk", "list", "node", "commit", "head"].into_iter().map(|k| (k, hmac(secret, &[PREFIX.as_bytes(), k.as_bytes()]))).collect() }
    }
    fn crypt(key: &[u8], nonce: &[u8], aad: &str, msg: &[u8], seal: bool) -> Option<Vec<u8>> {
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
        let payload = Payload { msg, aad: aad.as_bytes() };
        if seal { cipher.encrypt(Nonce::from_slice(nonce), payload).ok() } else { cipher.decrypt(Nonce::from_slice(nonce), payload).ok() }
    }
    /// Every key encrypts one payload only, so the nonce can be fixed. Returns the 64-byte ref.
    fn put(&self, kind: &'static str, payload: &[u8], into: &mut BTreeMap<String, Vec<u8>>) -> Result<Vec<u8>> {
        let key = hmac(&self.kinds[kind], &[payload]);
        let Some(object) = Self::crypt(&key, &[0; 12], &format!("{PREFIX}{kind}"), payload, true) else { return err("too-large", "object bound") };
        let mut r = Sha256::digest(&object).to_vec();
        r.extend(key);
        into.insert(cid_of(&object), object);
        Ok(r)
    }
    fn get(&self, kind: &'static str, r: &[u8], fetch: Fetch) -> Result<Vec<u8>> {
        if r.len() != REF {
            return changed("a ref has the wrong length");
        }
        let cid = format!("01551220{}", hex(&r[..32]));
        let object = fetch(&cid)?;
        if cid_of(&object) != cid {
            return changed("a block does not match its CID");
        }
        Self::crypt(&r[32..], &[0; 12], &format!("{PREFIX}{kind}"), &object, false).ok_or(Error { code: "content-changed", detail: format!("a {kind} does not authenticate") })
    }
    fn head_aad(sequence: u64) -> String {
        format!("{PREFIX}head/head-{sequence:08}")
    }

    pub fn seal(&self, path: &str, data: &[u8], time: u64, sequence: u64, parent: Option<&[u8]>) -> Result<Snapshot> {
        let (mut closure, mut content) = (BTreeMap::new(), BTreeMap::new());
        let stored = if data.len() <= MAX_INLINE {
            Item::Bytes(data.to_vec())
        } else {
            let mut chunks = vec![];
            for chunk in data.chunks(MAX_CHUNK) {
                chunks.push(self.put("chunk", &[&[0], chunk].concat(), &mut content)?);
            }
            if chunks.len() <= 8 {
                Item::List(vec![Item::Int(0), refs(&chunks)])
            } else {
                let lists = chunks.chunks(LIST_REFS).map(|l| self.put("list", &l.concat(), &mut closure)).collect::<Result<Vec<_>>>()?;
                Item::List(vec![Item::Int(1), refs(&lists)])
            }
        };
        let entry = Item::List(vec![Item::Text(path.into()), Item::Int(data.len() as u64), Item::Int(time), Item::Int(0o600), stored]);
        let node = self.put("node", &Item::List(vec![Item::Int(0), Item::List(vec![entry])]).encode(), &mut closure)?;
        let parent = parent.map_or(Item::Null, |p| Item::Bytes(p.to_vec()));
        let commit = self.put("commit", &Item::List(vec![Item::Int(1), Item::Int(sequence), Item::Int(time), Item::Bytes(node), parent, Item::Int(1), Item::Null]).encode(), &mut closure)?;
        let mut head = vec![0u8; 12];
        if getrandom::getrandom(&mut head).is_err() {
            return err("unavailable", "no randomness");
        }
        let Some(sealed) = Self::crypt(&self.kinds["head"], &head, &Self::head_aad(sequence), &commit, true) else { return err("too-large", "head") };
        head.extend(sealed);
        let root = cid_of(&head);
        closure.insert(root.clone(), head);
        Ok(Snapshot { root, closure, content, commit })
    }

    pub fn open(&self, root: &str, sequence: u64, path: &str, fetch: Fetch) -> Result<Opened> {
        let head = fetch(root)?;
        if cid_of(&head) != root || head.len() < 28 {
            return changed("the head does not match its CID");
        }
        // These are the bytes that were saved, so a key that does not open them is another key.
        let Some(commit) = Self::crypt(&self.kinds["head"], &head[..12], &Self::head_aad(sequence), &head[12..], false) else { return err("wrong-key", "the head does not open") };
        let node = match Item::decode(&self.get("commit", &commit, fetch)?)? {
            Item::List(c) if c.len() == 7 && c[0] == Item::Int(1) && c[1] == Item::Int(sequence) => match &c[3] {
                Item::Bytes(root) => root.clone(),
                _ => return changed("the commit holds no file"),
            },
            _ => return changed("unknown commit"),
        };
        let Item::List(node) = Item::decode(&self.get("node", &node, fetch)?)? else { return changed("unknown node") };
        let [Item::Int(0), Item::List(entries)] = &node[..] else { return changed("a tree with more than one node") };
        let entry = entries.iter().find_map(|e| match e {
            Item::List(e) if e.len() == 5 && e[0] == Item::Text(path.into()) => Some(e),
            _ => None,
        });
        let Some([_, Item::Int(size), _, _, content]) = entry.map(|e| &e[..]) else { return changed("the file is not in this version") };
        let data = match content {
            Item::Bytes(b) => b.clone(),
            Item::List(l) => {
                let (indirect, top) = match &l[..] {
                    [Item::Int(n @ 0..=1), Item::List(r)] => (*n == 1, r),
                    _ => return changed("unknown content"),
                };
                let mut list = vec![];
                for r in top {
                    let Item::Bytes(r) = r else { return changed("unknown content") };
                    if indirect { list.extend(self.get("list", r, fetch)?.chunks(REF).map(<[u8]>::to_vec)) } else { list.push(r.clone()) }
                }
                let mut data = vec![];
                for r in list {
                    let chunk = self.get("chunk", &r, fetch)?;
                    match chunk.split_first() {
                        Some((0, part)) if part.len() <= MAX_CHUNK && data.len() + part.len() <= *size as usize => data.extend(part),
                        // Another writer may compress. This app never does.
                        _ => return changed("an unknown chunk"),
                    }
                }
                data
            }
            _ => return changed("unknown content"),
        };
        if data.len() as u64 == *size { Ok(Opened { data, commit }) } else { changed("the size does not match") }
    }
}
