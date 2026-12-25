//! The account key: 32 random bytes that sign an account's commits and seal its packs.
use crate::{err, Error, Result};
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use ed25519_dalek::{Signer, SigningKey};
use hkdf::Hkdf;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

const KIND: &str = "awai-account-key/v1";
const NONCE: usize = 12;

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub(crate) fn unhex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 || !text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}
pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}
pub(crate) fn random<const N: usize>() -> Result<[u8; N]> {
    let mut out = [0u8; N];
    match getrandom::getrandom(&mut out) {
        Ok(()) => Ok(out),
        Err(_) => err("unavailable", "no randomness"),
    }
}

/// Whoever has it can read which apps sync and replace the copy on the server. It does not open the
/// content of an app; that takes the recovery key.
#[derive(Clone)]
pub struct AccountKey(Zeroizing<[u8; 32]>);
impl AccountKey {
    pub fn generate() -> Result<Self> {
        Ok(Self(Zeroizing::new(random()?)))
    }
    pub fn from_bytes(bytes: &[u8]) -> Result<Self> {
        match <[u8; 32]>::try_from(bytes) {
            Ok(key) => Ok(Self(Zeroizing::new(key))),
            Err(_) => err("key-mistyped", "an account key has 32 bytes"),
        }
    }
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
    /// Written like a recovery key, with other check characters.
    pub fn to_text(&self) -> Zeroizing<String> {
        awai_app_store::write_key(KIND, &self.0)
    }
    pub fn parse(text: &str) -> Result<Self> {
        awai_app_store::read_key(KIND, text).map(Self).map_err(|e| Error { code: "key-mistyped", detail: e.detail })
    }
    fn derive(&self, purpose: &str) -> Zeroizing<[u8; 32]> {
        let mut out = Zeroizing::new([0u8; 32]);
        if Hkdf::<Sha256>::new(None, &self.0[..]).expand(format!("awai-volume-sync/v1/{purpose}").as_bytes(), &mut out[..]).is_err() {
            unreachable!("32 bytes are within the HKDF limit");
        }
        out
    }
    fn signer(&self) -> SigningKey {
        SigningKey::from_bytes(&self.derive("sign"))
    }
    pub(crate) fn public(&self) -> String {
        hex(self.signer().verifying_key().as_bytes())
    }
    /// The name of the account's volume on the server: the SHA-256 of its public key.
    pub fn volume(&self) -> String {
        sha256_hex(self.signer().verifying_key().as_bytes())
    }
    pub(crate) fn sign(&self, text: &str) -> String {
        hex(&self.signer().sign(text.as_bytes()).to_bytes())
    }
    pub(crate) fn verifies(&self, text: &str, signature: &str) -> bool {
        let signature = unhex(signature).and_then(|s| ed25519_dalek::Signature::from_slice(&s).ok());
        signature.is_some_and(|s| self.signer().verifying_key().verify_strict(text.as_bytes(), &s).is_ok())
    }
    /// `what` keeps a pack from being taken for a manifest and the reverse.
    pub(crate) fn seal(&self, what: &str, data: &[u8]) -> Result<Vec<u8>> {
        let nonce: [u8; NONCE] = random()?;
        let (key, aad) = (self.derive("seal"), format!("awai-volume-{what}/v1\n{}", self.volume()));
        match Aes256Gcm::new((&*key).into()).encrypt(Nonce::from_slice(&nonce), Payload { msg: data, aad: aad.as_bytes() }) {
            Ok(sealed) => Ok([&nonce[..], &sealed].concat()),
            Err(_) => err("unavailable", "sealing failed"),
        }
    }
    pub(crate) fn open(&self, what: &str, sealed: &[u8]) -> Result<Vec<u8>> {
        let (key, aad) = (self.derive("seal"), format!("awai-volume-{what}/v1\n{}", self.volume()));
        let Some((nonce, body)) = sealed.split_at_checked(NONCE) else { return err("content-changed", "too short") };
        Aes256Gcm::new((&*key).into()).decrypt(Nonce::from_slice(nonce), Payload { msg: body, aad: aad.as_bytes() })
            .or_else(|_| err("content-changed", format!("this {what} does not open")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_recovery_key_is_not_an_account_key() {
        let bytes = [7u8; 32];
        let (account, recovery) = (AccountKey::from_bytes(&bytes).unwrap(), awai_app_store::RecoveryKey::from_bytes(&bytes).unwrap());
        assert_eq!(AccountKey::parse(&account.to_text()).unwrap().as_bytes(), &bytes);
        assert_eq!(AccountKey::parse(&recovery.to_text()).map(drop).unwrap_err().code, "key-mistyped");
        assert!(awai_app_store::RecoveryKey::parse(&account.to_text()).is_err());
    }
    #[test]
    fn a_pack_opens_only_as_a_pack_of_this_account() {
        let (a, b) = (AccountKey::from_bytes(&[1; 32]).unwrap(), AccountKey::from_bytes(&[2; 32]).unwrap());
        let sealed = a.seal("pack", b"content").unwrap();
        assert_eq!(a.open("pack", &sealed).unwrap(), b"content");
        assert_ne!(sealed, a.seal("pack", b"content").unwrap());
        for r in [a.open("manifest", &sealed), b.open("pack", &sealed), a.open("pack", &sealed[..20]), a.open("pack", &sealed[..5])] {
            assert_eq!(r.unwrap_err().code, "content-changed");
        }
    }
}
