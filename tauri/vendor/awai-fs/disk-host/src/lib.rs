//! The storage host in Rust (AWAI-4118, AWAI-4119).
//!
//! `host/*.mts` in this repository is the reference. This crate writes the same volume bytes
//! (`awai.disk.otehon-host.v0`), and `host/rust-parity.test.mts` opens each other's volumes. It holds
//! what an app on Awai OS needs: put, get, the signed closure, forgetting, quota and recovery.
//! The cache, eviction with a verifier and the removable device stay in the reference.
mod canon;
mod control;
mod durable;
mod ipc;
mod service;
mod volume;

pub use canon::{cid_of, cid_set_digest, is_cid, matches_cid, sha256_hex, Error, Result, MAX_BLOCK_BYTES};
pub use control::{Client, Outcome};
pub use ipc::{handle, handle_sync, Caller, VERSION};
pub use service::{closure_signing_text, ClosureBody, Head, Options, Service, Signed};
pub use volume::{Commit, State, Volume};
