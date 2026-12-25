//! JNI side of DriveSync: one run of the sync, with the storage host and the network behind Java calls.
use awai_app_store::Transport;
use awai_volume_sync::{text, AccountKey, Error, Net, Report, Result, Sync};
use jni::objects::{JByteArray, JClass, JObject, JString, JValue};
use jni::sys::jstring;
use jni::JNIEnv;
use serde_json::{json, Value};
use std::path::Path;

/// `DriveSync.Bridge`. An exception there becomes "no answer".
struct Bridge<'a, 'l> {
    env: JNIEnv<'a>,
    object: &'l JObject<'l>,
}
impl Bridge<'_, '_> {
    fn bytes(&mut self, name: &str, signature: &str, texts: &[Option<&str>], body: &[u8]) -> std::result::Result<Vec<u8>, String> {
        let object = self.object;
        let answer = self.env.with_local_frame(16, |env| -> jni::errors::Result<Option<Vec<u8>>> {
            let mut args = vec![];
            for t in texts {
                args.push(match t { Some(t) => JObject::from(env.new_string(t)?), None => JObject::null() });
            }
            args.push(JObject::from(env.byte_array_from_slice(body)?));
            let args: Vec<JValue> = args.iter().map(JValue::Object).collect();
            let out = env.call_method(object, name, signature, &args)?.l()?;
            if out.is_null() { Ok(None) } else { env.convert_byte_array(JByteArray::from(out)).map(Some) }
        });
        if answer.is_err() {
            let _ = self.env.exception_clear();
        }
        answer.map_err(|e| e.to_string())?.ok_or_else(|| "no answer".into())
    }
    fn copy(&self) -> Self {
        // SAFETY: the same thread, for as long as the native call lasts.
        Bridge { env: unsafe { self.env.unsafe_clone() }, object: self.object }
    }
}
struct Host<'a, 'l>(Bridge<'a, 'l>);
impl Transport for Host<'_, '_> {
    fn call(&mut self, request: &str, bytes: &[u8]) -> std::result::Result<(String, Vec<u8>), String> {
        let framed = self.0.bytes("host", "(Ljava/lang/String;[B)[B", &[Some(request)], bytes)?;
        let (n, rest) = framed.split_first_chunk::<4>().ok_or("the answer is not readable")?;
        let (json, out) = rest.split_at_checked(u32::from_be_bytes(*n) as usize).ok_or("the answer is not readable")?;
        Ok((String::from_utf8_lossy(json).into_owned(), out.to_vec()))
    }
}
struct Http<'a, 'l>(Bridge<'a, 'l>);
impl Net for Http<'_, '_> {
    fn allowed(&mut self) -> bool {
        let object = self.0.object;
        let answer = self.0.env.call_method(object, "allowed", "()Z", &[]).and_then(|v| v.z());
        if answer.is_err() {
            let _ = self.0.env.exception_clear();
        }
        answer.unwrap_or(false)
    }
    fn send(&mut self, method: &str, path: &str, auth: Option<&str>, body: &[u8]) -> std::result::Result<(u16, Vec<u8>), String> {
        let framed = self.0.bytes("http", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;[B)[B", &[Some(method), Some(path), auth], body)?;
        let (status, out) = framed.split_first_chunk::<4>().ok_or("the answer is not readable")?;
        Ok((u32::from_be_bytes(*status) as u16, out.to_vec()))
    }
    fn now(&mut self) -> u64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
    }
}
fn problem(code: &str) -> Value {
    json!({ "code": code, "ja": text(code, true), "en": text(code, false) })
}
fn shown(r: Report) -> Value {
    let items: Vec<Value> = r.items.iter().map(|i| json!({ "id": i.id, "app": i.app, "state": i.state, "problem": i.problem.as_deref().map(problem) })).collect();
    json!({ "items": items, "problem": r.problem.as_deref().map(problem), "syncedAt": r.synced_at, "used": r.used, "limit": r.limit })
}

/// Operations: `newKey`, `readKey` (text to bytes), `keyText`, `signIn`, `status`, `run`, `load`.
/// Answers JSON: the result, or `{"problem": {code, ja, en}}`.
#[no_mangle]
pub extern "system" fn Java_network_awai_hozon_DriveSyncNative_call<'l>(
    mut env: JNIEnv<'l>, _class: JClass<'l>, dir: JString<'l>, key: JByteArray<'l>, op: JString<'l>, arg: JString<'l>, bridge: JObject<'l>,
) -> jstring {
    let mut read = || -> jni::errors::Result<_> {
        let key = if key.is_null() { None } else { Some(zeroize::Zeroizing::new(env.convert_byte_array(&key)?)) };
        Ok((String::from(env.get_string(&dir)?), key, String::from(env.get_string(&op)?), zeroize::Zeroizing::new(String::from(env.get_string(&arg)?))))
    };
    let Ok((dir, key, op, arg)) = read() else { return std::ptr::null_mut() };
    // SAFETY: the same thread, for as long as this call lasts.
    let bridge = Bridge { env: unsafe { env.unsafe_clone() }, object: &bridge };
    let work = || -> Result<Value> {
        let hex = |k: &AccountKey| k.as_bytes().iter().map(|b| format!("{b:02x}")).collect::<String>();
        let key = key.map(|k| AccountKey::from_bytes(&k)).transpose()?;
        let mut sync = Sync::new(Path::new(&dir), key.clone(), Host(bridge.copy()), Http(bridge.copy()));
        let need = || key.clone().ok_or(Error { code: "not-signed-in", detail: String::new() });
        match op.as_str() {
            "newKey" => Ok(json!({ "key": hex(&AccountKey::generate()?) })),
            "readKey" => Ok(json!({ "key": hex(&AccountKey::parse(&arg)?) })),
            "keyText" => Ok(json!({ "text": *need()?.to_text() })),
            "signIn" => sync.sign_in(need()?).map(|()| json!({})),
            "status" => sync.status().map(shown),
            "run" => sync.run().map(shown),
            "load" => sync.load(&arg).map(shown),
            _ => Err(Error { code: "unavailable", detail: "unknown operation".into() }),
        }
    };
    let answer = work().unwrap_or_else(|e| json!({ "problem": problem(e.code), "detail": e.detail }));
    env.new_string(answer.to_string()).map_or(std::ptr::null_mut(), |s| s.into_raw())
}
