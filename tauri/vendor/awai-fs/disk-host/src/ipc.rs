//! One request of an app, as JSON plus bytes. The transport (Binder on Awai OS) says who is calling;
//! nothing in the request can.
use crate::canon::{err, Error, Result};
use crate::control::Outcome;
use crate::service::{ClosureBody, Service, Signed};
use serde_json::{json, Value};
use std::collections::BTreeSet;

pub const VERSION: u64 = 1;

/// The caller as the operating system describes it.
pub struct Caller<'a> {
    /// Package name.
    pub app: &'a str,
    /// Digest of the certificate that signed it.
    pub signer: &'a str,
    pub quota: u64,
}

/// Never fails: every refusal is an answer with `code` and `reason`.
pub fn handle(service: &mut Service, caller: &Caller, request: &str, bytes: &[u8]) -> (String, Vec<u8>) {
    reply(run(service, caller, request, bytes))
}
/// The requests of the Drive app's own sync. It sees every namespace, as ciphertext, so the transport
/// must hand a request here only when the caller is the Drive app itself.
pub fn handle_sync(service: &mut Service, quota: u64, request: &str, bytes: &[u8]) -> (String, Vec<u8>) {
    reply(run_sync(service, quota, request, bytes))
}
fn reply(done: Result<(Value, Vec<u8>)>) -> (String, Vec<u8>) {
    let (mut answer, out) = match done {
        Ok(done) => done,
        Err(Error { code, reason }) => (json!({ "code": code, "reason": reason }), vec![]),
    };
    answer["v"] = json!(VERSION);
    (answer.to_string(), out)
}
fn cids(v: &Value) -> Result<BTreeSet<String>> {
    let list = v.as_array().and_then(|a| a.iter().map(|c| c.as_str().map(str::to_owned)).collect::<Option<Vec<_>>>());
    list.map(|l| l.into_iter().collect()).ok_or(Error { code: "unauthorized", reason: "malformed request".into() })
}
fn outcome(o: Outcome) -> Value {
    match o {
        Outcome::Committed(c) => json!({ "state": "committed", "generation": c.generation, "seq": c.seq }),
        Outcome::Failed { code, reason } => json!({ "code": code, "reason": reason }),
        Outcome::Unknown => json!({ "state": "unknown" }),
    }
}
fn run(s: &mut Service, caller: &Caller, request: &str, bytes: &[u8]) -> Result<(Value, Vec<u8>)> {
    let Ok(r) = serde_json::from_str::<Value>(request) else { return err("unauthorized", "malformed request") };
    if r["v"] != json!(VERSION) {
        return err("version-unsupported", format!("this host speaks version {VERSION}"));
    }
    let client = s.register(caller.app, &format!("{}\n{}", caller.app, caller.signer), caller.quota)?.id;
    let text = |k: &str| r[k].as_str().ok_or(Error { code: "unauthorized", reason: "malformed request".into() });
    Ok((
        match r["op"].as_str().unwrap_or_default() {
            "status" => {
                let (state, reason) = s.status()?;
                json!({ "state": state.name(), "reason": reason, "used": s.used(&client)?, "quota": caller.quota })
            }
            "head" => match s.head(&client)? {
                Some(h) => json!({ "head": { "root": h.root, "epoch": h.epoch, "closure": h.cids } }),
                None => json!({ "head": null }),
            },
            "members" => json!({ "cids": s.members(&client)? }),
            "get" => return Ok((json!({}), s.get(&client, text("cid")?)?)),
            "put" => outcome(s.put(&client, text("requestId")?, text("cid")?, bytes)?),
            "set-closure" => {
                let Ok(body) = serde_json::from_value::<ClosureBody>(r["body"].clone()) else { return err("unauthorized", "malformed request") };
                outcome(s.set_closure(&client, text("requestId")?, caller.app, &body, &cids(&r["cids"])?, &cids(&r["content"])?)?)
            }
            "forget" => outcome(s.forget(&client, text("requestId")?, &cids(&r["cids"])?)?),
            "commit-status" => outcome(s.commit_status(&client, text("requestId")?)?),
            _ => return err("version-unsupported", "unknown operation"),
        },
        vec![],
    ))
}
fn run_sync(s: &mut Service, quota: u64, request: &str, bytes: &[u8]) -> Result<(Value, Vec<u8>)> {
    let Ok(r) = serde_json::from_str::<Value>(request) else { return err("unauthorized", "malformed request") };
    if r["v"] != json!(VERSION) {
        return err("version-unsupported", format!("this host speaks version {VERSION}"));
    }
    let text = |k: &str| r[k].as_str().ok_or(Error { code: "unauthorized", reason: "malformed request".into() });
    Ok((
        match r["op"].as_str().unwrap_or_default() {
            "spaces" => json!({ "spaces": s.spaces()?.into_iter().map(|(id, app, signed)| json!({ "id": id, "app": app, "signed": signed })).collect::<Vec<_>>() }),
            "get" => return Ok((json!({}), s.get(text("space")?, text("cid")?)?)),
            "adopt-block" => outcome(s.adopt_block(text("space")?, text("app")?, quota, text("requestId")?, text("cid")?, bytes)?),
            "adopt" => {
                let Ok(signed) = serde_json::from_value::<Signed>(r["signed"].clone()) else { return err("unauthorized", "malformed request") };
                outcome(s.adopt(text("space")?, text("app")?, text("requestId")?, &signed, r["replace"] == json!(true))?)
            }
            _ => return err("version-unsupported", "unknown operation"),
        },
        vec![],
    ))
}
