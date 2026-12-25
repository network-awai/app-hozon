//! The recovery key: 32 random bytes that the person writes down.
use crate::{err, Result};
use ed25519_dalek::SigningKey;
use hkdf::Hkdf;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CHECK: usize = 3;
const KIND: &str = "awai-recovery-key/v1";

/// One key can serve every app of a person: each app gets its own secrets from it.
#[derive(Clone)]
pub struct RecoveryKey(Zeroizing<[u8; 32]>);
impl RecoveryKey {
    pub fn generate() -> Result<Self> {
        let mut key = Zeroizing::new([0u8; 32]);
        match getrandom::getrandom(&mut key[..]) {
            Ok(()) => Ok(Self(key)),
            Err(_) => err("unavailable", "no randomness"),
        }
    }
    pub fn from_bytes(bytes: &[u8]) -> Result<Self> {
        match <[u8; 32]>::try_from(bytes) {
            Ok(key) => Ok(Self(Zeroizing::new(key))),
            Err(_) => err("key-mistyped", "a recovery key has 32 bytes"),
        }
    }
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
    /// 14 groups of 4 characters without I, L, O and U. The last characters detect typing mistakes.
    pub fn to_text(&self) -> Zeroizing<String> {
        write_key(KIND, &self.0)
    }
    pub fn parse(text: &str) -> Result<Self> {
        read_key(KIND, text).map(Self)
    }
    fn derive(&self, purpose: &str, app: &str) -> Zeroizing<[u8; 32]> {
        let mut out = Zeroizing::new([0u8; 32]);
        let info = format!("awai-app-store/v1/{purpose}/{app}");
        if Hkdf::<Sha256>::new(None, &self.0[..]).expand(info.as_bytes(), &mut out[..]).is_err() {
            unreachable!("32 bytes are within the HKDF limit");
        }
        out
    }
    pub(crate) fn graph_secret(&self, app: &str) -> Zeroizing<[u8; 32]> {
        self.derive("graph", app)
    }
    pub(crate) fn signer(&self, app: &str) -> SigningKey {
        SigningKey::from_bytes(&self.derive("sign", app))
    }
}
fn check(kind: &str, key: &[u8]) -> [u8; CHECK] {
    let d = Sha256::new().chain_update(kind.as_bytes()).chain_update(key).finalize();
    [d[0], d[1], d[2]]
}
/// A 32-byte key as a person writes it down. `kind` goes into the check characters, so a key of
/// another kind in the wrong field is noticed like a typing mistake.
pub fn write_key(kind: &str, key: &[u8; 32]) -> Zeroizing<String> {
    let mut bytes = Zeroizing::new(key.to_vec());
    bytes.extend(check(kind, key));
    let mut out = Zeroizing::new(String::with_capacity(70));
    for (i, group) in bytes.chunks(5).flat_map(five_to_eight).enumerate() {
        if i > 0 && i % 4 == 0 {
            out.push('-');
        }
        out.push(ALPHABET[group as usize] as char);
    }
    out
}
pub fn read_key(kind: &str, text: &str) -> Result<Zeroizing<[u8; 32]>> {
    let mut digits = Zeroizing::new(vec![]);
    for c in text.chars().filter(|c| !c.is_whitespace() && !matches!(c, '-' | '‐' | 'ー' | '−')) {
        // Full-width letters come from a Japanese keyboard.
        let c = if ('！'..='～').contains(&c) { char::from_u32(c as u32 - 0xfee0).unwrap_or(c) } else { c };
        let c = match c.to_ascii_uppercase() {
            '-' => continue,
            'I' | 'L' => '1',
            'O' => '0',
            c => c,
        };
        match ALPHABET.iter().position(|a| *a as char == c) {
            Some(i) => digits.push(i as u8),
            None => return err("key-mistyped", "a character that no key has"),
        }
    }
    if digits.len() != 56 {
        return err("key-mistyped", "wrong length");
    }
    let bytes = Zeroizing::new(digits.chunks(8).flat_map(|c| {
        let n = c.iter().fold(0u64, |n, d| n << 5 | *d as u64);
        n.to_be_bytes()[3..].to_vec()
    }).collect::<Vec<u8>>());
    if bytes[32..] != check(kind, &bytes[..32]) {
        return err("key-mistyped", "the check characters do not match");
    }
    Ok(Zeroizing::new(std::array::from_fn(|i| bytes[i])))
}
fn five_to_eight(chunk: &[u8]) -> [u8; 8] {
    let n = chunk.iter().fold(0u64, |n, b| n << 8 | *b as u64);
    std::array::from_fn(|i| (n >> (35 - 5 * i) & 31) as u8)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn text_round_trip_and_typing_mistakes() {
        let key = RecoveryKey::from_bytes(&std::array::from_fn::<u8, 32, _>(|i| i as u8 * 7)).unwrap();
        let text = key.to_text();
        assert_eq!(text.len(), 69);
        assert_eq!(RecoveryKey::parse(&text).unwrap().as_bytes(), key.as_bytes());
        let sloppy = text.to_lowercase().replace('0', "o").replace('1', "l").replace('-', " ");
        assert_eq!(RecoveryKey::parse(&sloppy).unwrap().as_bytes(), key.as_bytes());
        let wide: String = text.chars().map(|c| char::from_u32(c as u32 + 0xfee0).unwrap()).collect();
        assert_eq!(RecoveryKey::parse(&wide).unwrap().as_bytes(), key.as_bytes());
        for i in (0..text.len()).filter(|i| text.as_bytes()[*i] != b'-') {
            let mut wrong = text.as_bytes().to_vec();
            wrong[i] = if wrong[i] == b'7' { b'8' } else { b'7' };
            assert!(RecoveryKey::parse(std::str::from_utf8(&wrong).unwrap()).is_err(), "position {i}");
        }
        assert!(RecoveryKey::parse(&text[..60]).is_err());
    }
    #[test]
    fn each_app_has_its_own_secrets() {
        let key = RecoveryKey::from_bytes(&[9; 32]).unwrap();
        assert_ne!(*key.graph_secret("network.awai.memo"), *key.graph_secret("network.awai.yotei"));
        assert_ne!(*key.graph_secret("network.awai.memo"), key.signer("network.awai.memo").to_bytes());
    }
}
