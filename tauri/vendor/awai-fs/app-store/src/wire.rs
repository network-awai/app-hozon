//! The client side of `rust/disk-host/src/ipc.rs`. An app only supplies the transport.
use crate::store::{Closure, Head, Host, HostError, HostResult};
use serde_json::{json, Value};
use std::collections::BTreeSet;

const VERSION: u64 = 1;

/// Sends one request to the host and returns its answer. An error means that no answer came, so the
/// request may or may not have been carried out.
pub trait Transport {
    fn call(&mut self, request: &str, bytes: &[u8]) -> std::result::Result<(String, Vec<u8>), String>;
}
impl<T: Transport + ?Sized> Transport for &mut T {
    fn call(&mut self, request: &str, bytes: &[u8]) -> std::result::Result<(String, Vec<u8>), String> {
        (**self).call(request, bytes)
    }
}
pub struct Remote<T: Transport>(pub T);
impl<T: Transport> Remote<T> {
    fn ask(&mut self, mut request: Value, bytes: &[u8]) -> HostResult<(Value, Vec<u8>)> {
        request["v"] = json!(VERSION);
        let (answer, out) = self.0.call(&request.to_string(), bytes).map_err(HostError::Lost)?;
        let answer: Value = serde_json::from_str(&answer).map_err(|_| HostError::Lost("the answer is not readable".into()))?;
        let refused = |code: &str, reason: &str| Err(HostError::Refused { code: code.into(), reason: reason.into() });
        if let Some(code) = answer["code"].as_str() {
            return refused(code, answer["reason"].as_str().unwrap_or_default());
        }
        if answer["v"] != json!(VERSION) {
            return refused("version-unsupported", "the host speaks another version");
        }
        Ok((answer, out))
    }
    /// Bytes this app uses and may use.
    pub fn usage(&mut self) -> HostResult<(u64, u64)> {
        let s = self.ask(json!({ "op": "status" }), &[])?.0;
        match (s["used"].as_u64(), s["quota"].as_u64()) {
            (Some(used), Some(quota)) => Ok((used, quota)),
            _ => Err(HostError::Lost("the answer is not readable".into())),
        }
    }
    fn change(&mut self, request: Value, bytes: &[u8]) -> HostResult<()> {
        match self.ask(request, bytes)?.0["state"].as_str() {
            Some("committed") => Ok(()),
            _ => Err(HostError::Lost("the host does not know the outcome".into())),
        }
    }
}
fn cids(v: &Value) -> BTreeSet<String> {
    v.as_array().into_iter().flatten().filter_map(|c| c.as_str().map(str::to_owned)).collect()
}
impl<T: Transport> Host for Remote<T> {
    fn head(&mut self) -> HostResult<Option<Head>> {
        let h = self.ask(json!({ "op": "head" }), &[])?.0["head"].take();
        match (h["root"].as_str(), h["epoch"].as_u64()) {
            (Some(root), Some(epoch)) => Ok(Some(Head { root: root.into(), epoch, closure: cids(&h["closure"]) })),
            _ if h.is_null() => Ok(None),
            _ => Err(HostError::Lost("the answer is not readable".into())),
        }
    }
    fn members(&mut self) -> HostResult<BTreeSet<String>> {
        Ok(cids(&self.ask(json!({ "op": "members" }), &[])?.0["cids"]))
    }
    fn get(&mut self, cid: &str) -> HostResult<Vec<u8>> {
        Ok(self.ask(json!({ "op": "get", "cid": cid }), &[])?.1)
    }
    fn put(&mut self, request: &str, cid: &str, bytes: &[u8]) -> HostResult<()> {
        self.change(json!({ "op": "put", "requestId": request, "cid": cid }), bytes)
    }
    fn set_closure(&mut self, request: &str, c: &Closure) -> HostResult<()> {
        let body = json!({ "root": c.root, "epoch": c.epoch, "digest": c.digest, "content": c.content_digest, "signer": c.signer, "signature": c.signature });
        self.change(json!({ "op": "set-closure", "requestId": request, "body": body, "cids": c.cids, "content": c.content }), &[])
    }
    fn forget(&mut self, request: &str, cids: &BTreeSet<String>) -> HostResult<()> {
        self.change(json!({ "op": "forget", "requestId": request, "cids": cids }), &[])
    }
}
