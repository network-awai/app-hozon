//! JNI side of DriveHostService: one volume behind one lock, in the :host process.
use awai_disk_host::{handle, handle_sync, Caller, Error, Options, Service};
use jni::objects::{JByteArray, JClass, JString};
use jni::sys::jbyteArray;
use jni::JNIEnv;
use std::path::Path;
use std::sync::{Mutex, PoisonError};

/// What one app may keep here, and what always stays free on the device.
const QUOTA: u64 = 64 << 20;
const FLOOR: u64 = 128 << 20;
/// The operating system names the caller, so no other app can be this one.
const DRIVE: &str = "network.awai.hozon";
static HOST: Mutex<Option<Service>> = Mutex::new(None);

/// The state of the volume for the screen (drive-host-ipc.md §4.6). A volume that cannot be opened has a
/// state too, and it is the answer here instead of an error.
fn state(opened: Result<&mut Service, Error>) -> serde_json::Value {
    let (state, reason, grade) = match opened {
        Ok(s) => match s.status() {
            Ok((state, reason)) => (state.name(), reason, Some(s.grade())),
            Err(e) => (e.code, e.reason, None),
        },
        Err(e) => (e.code, e.reason, None),
    };
    // An error of another kind is not one of the states, and the screen says so.
    let known = ["ok", "degraded-pack-absent", "volume-absent", "read-only", "stopped", "busy", "no-space"];
    let state = if known.contains(&state) { state } else { "unknown" };
    serde_json::json!({ "v": awai_disk_host::VERSION, "state": state, "reason": reason, "grade": grade, "floor": FLOOR })
}

fn call(root: &str, app: &str, signer: &str, request: &str, bytes: &[u8]) -> (String, Vec<u8>) {
    let mut host = HOST.lock().unwrap_or_else(PoisonError::into_inner);
    let asks_state = app == DRIVE && serde_json::from_str::<serde_json::Value>(request).is_ok_and(|r| r["v"] == awai_disk_host::VERSION && r["op"] == "volume-state");
    if host.is_none() {
        match Service::open(Options::new(Path::new(root), FLOOR)) {
            Ok(service) => *host = Some(service),
            Err(e) if asks_state => return (state(Err(e)).to_string(), vec![]),
            Err(e) => return (serde_json::json!({ "v": awai_disk_host::VERSION, "code": e.code, "reason": e.reason }).to_string(), vec![]),
        }
    }
    match host.as_mut() {
        Some(service) if asks_state => (state(Ok(service)).to_string(), vec![]),
        // The Drive app itself keeps nothing here: it is the sync, and only it sees every namespace.
        Some(service) if app == DRIVE => handle_sync(service, QUOTA, request, bytes),
        Some(service) => handle(service, &Caller { app, signer, quota: QUOTA }, request, bytes),
        None => (String::new(), vec![]),
    }
}

#[no_mangle]
pub extern "system" fn Java_network_awai_hozon_DriveHostNative_call<'l>(
    mut env: JNIEnv<'l>, _class: JClass<'l>, root: JString<'l>, app: JString<'l>, signer: JString<'l>, request: JString<'l>, bytes: JByteArray<'l>,
) -> jbyteArray {
    let mut answer = || -> jni::errors::Result<jbyteArray> {
        let mut text = |s: &JString| -> jni::errors::Result<String> { Ok(env.get_string(s)?.into()) };
        let (root, app, signer, request) = (text(&root)?, text(&app)?, text(&signer)?, text(&request)?);
        let bytes = env.convert_byte_array(&bytes)?;
        let (json, out) = call(&root, &app, &signer, &request, &bytes);
        let framed = [&(json.len() as u32).to_be_bytes()[..], json.as_bytes(), &out].concat();
        Ok(env.byte_array_from_slice(&framed)?.into_raw())
    };
    // On an error a Java exception is pending, or null reaches the service, which refuses.
    answer().unwrap_or(std::ptr::null_mut())
}

#[no_mangle]
pub extern "system" fn Java_network_awai_hozon_DriveHostNative_close<'l>(_env: JNIEnv<'l>, _class: JClass<'l>) {
    close();
}
fn close() {
    if let Some(service) = HOST.lock().unwrap_or_else(PoisonError::into_inner).take() {
        let _ = service.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const ASK: &str = r#"{"v":1,"op":"volume-state"}"#;

    /// One test, because the host of this process is one.
    #[test]
    fn the_drive_app_and_no_other_app_reads_the_state_also_when_the_volume_does_not_open() {
        let root = std::env::temp_dir().join(format!("awai-hozon-state-{}", std::process::id()));
        let open = |meta: &str| Service::open(Options { fs_type: Some(meta.into()), ..Options::new(&root, 0) });
        let seen = |v: serde_json::Value| v["state"].as_str().unwrap_or_default().to_owned();
        assert_eq!(seen(state(open("ext4").as_mut().map_err(|_| unreachable!()))), "ok");
        assert_eq!(seen(state(open("vfat").as_mut().map_err(|_| unreachable!()))), "read-only");
        let (json, _) = call(root.to_str().unwrap(), "network.awai.memo", "s", ASK, &[]);
        assert!(json.contains("version-unsupported") && !json.contains("floor"), "{json}");
        close();
        std::fs::remove_dir_all(root.join("meta")).unwrap();
        let (json, _) = call(root.to_str().unwrap(), DRIVE, "s", ASK, &[]);
        assert_eq!(seen(serde_json::from_str(&json).unwrap()), "volume-absent", "{json}");
        for (code, want) in [("stopped", "stopped"), ("busy", "busy"), ("internal-error", "unknown")] {
            assert_eq!(seen(state(Err(Error { code, reason: "why".into() }))), want);
        }
        std::fs::remove_dir_all(&root).unwrap();
    }
}
