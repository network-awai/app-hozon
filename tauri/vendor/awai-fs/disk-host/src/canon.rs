//! Shared encodings; the same as host/canon.mts.
use ed25519_dalek::{Signature, VerifyingKey};
use serde_json::Value;
use sha2::{Digest, Sha256};

pub const MAX_BLOCK_BYTES: usize = 262_144;

/// `code` is one of the error codes of drive-host-ipc.md §4.5. `reason` never holds a secret.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub code: &'static str,
    pub reason: String,
}
pub type Result<T> = std::result::Result<T, Error>;
pub fn err<T>(code: &'static str, reason: impl Into<String>) -> Result<T> {
    Err(Error { code, reason: reason.into() })
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.reason)
    }
}
impl std::error::Error for Error {}
impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        match e.raw_os_error() {
            Some(libc::ENOSPC) | Some(libc::EDQUOT) => Error { code: "no-space", reason: "the device is full; nothing was confirmed".into() },
            _ => Error { code: "internal-error", reason: e.to_string() },
        }
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error { code: "internal-error", reason: format!("control record: {e}") }
    }
}
impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        Error { code: "internal-error", reason: format!("damaged record: {e}") }
    }
}

/// serde_json keeps object keys sorted and writes no whitespace, which is the canonical form.
pub fn canonical(value: &Value) -> String {
    value.to_string()
}
pub fn sha256(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}
pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn unhex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 || !text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}
pub fn sha256_hex(bytes: &[u8]) -> String {
    hex(&sha256(bytes))
}
pub fn random_hex(bytes: usize) -> Result<String> {
    let mut out = vec![0u8; bytes];
    getrandom::getrandom(&mut out).map_err(|e| Error { code: "internal-error", reason: e.to_string() })?;
    Ok(hex(&out))
}

/// Binary CIDv1, SHA-256, in lower-case hex; codecs raw and dag-cbor.
pub fn is_cid(cid: &str) -> bool {
    cid.len() == 72 && (cid.starts_with("01551220") || cid.starts_with("01711220")) && unhex(cid).is_some()
}
pub fn cid_of(bytes: &[u8]) -> String {
    format!("01551220{}", sha256_hex(bytes))
}
pub fn matches_cid(cid: &str, bytes: &[u8]) -> bool {
    is_cid(cid) && cid[8..] == sha256_hex(bytes)
}
pub fn cid_set_digest<'a>(cids: impl IntoIterator<Item = &'a String>) -> String {
    let set: std::collections::BTreeSet<&String> = cids.into_iter().collect();
    let mut all = Vec::with_capacity(set.len() * 36);
    for cid in set {
        all.extend(unhex(cid).unwrap_or_default());
    }
    sha256_hex(&all)
}

/// 16 to 32 bytes in hex, not all zero.
pub fn is_request_id(id: &str) -> bool {
    (32..=64).contains(&id.len()) && unhex(id).is_some() && id.bytes().any(|b| b != b'0')
}
/// What the WAL carries instead of the client id.
pub fn request_bind(client: &str, request: &str) -> String {
    let request = unhex(request).unwrap_or_default();
    let mut all = b"awai/v1/commit-request-bind\0".to_vec();
    for part in [client.as_bytes(), &request] {
        all.extend((part.len() as u32).to_be_bytes());
        all.extend(part);
    }
    sha256_hex(&all)
}
pub fn verify_ed25519(key: &str, message: &str, signature: &str) -> bool {
    let key = unhex(key).and_then(|k| <[u8; 32]>::try_from(k).ok()).and_then(|k| VerifyingKey::from_bytes(&k).ok());
    let signature = unhex(signature).and_then(|s| Signature::from_slice(&s).ok());
    matches!((key, signature), (Some(k), Some(s)) if k.verify_strict(message.as_bytes(), &s).is_ok())
}
