//! JNI side of DriveHostService: one volume behind one lock, in the :host process.
use awai_disk_host::{handle, handle_sync, Caller, Options, Service};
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

fn call(root: &str, app: &str, signer: &str, request: &str, bytes: &[u8]) -> (String, Vec<u8>) {
    let mut host = HOST.lock().unwrap_or_else(PoisonError::into_inner);
    if host.is_none() {
        match Service::open(Options::new(Path::new(root), FLOOR)) {
            Ok(service) => *host = Some(service),
            Err(e) => return (serde_json::json!({ "v": awai_disk_host::VERSION, "code": e.code, "reason": e.reason }).to_string(), vec![]),
        }
    }
    match host.as_mut() {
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
    if let Some(service) = HOST.lock().unwrap_or_else(PoisonError::into_inner).take() {
        let _ = service.close();
    }
}
