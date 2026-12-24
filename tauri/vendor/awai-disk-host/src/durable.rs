//! Durable file steps, the process lock and the filesystem probe (host/durable.mts, host/fs-probe.mts).
use crate::canon::{err, random_hex, Result};
use rusqlite::Connection;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::Path;

pub fn sync_dir(dir: &Path) -> std::io::Result<()> {
    File::open(dir)?.sync_all()
}
pub fn make_dir(dir: &Path) -> std::io::Result<()> {
    fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)
}
/// temp, fsync, rename, directory fsync. `sync_all` is F_FULLFSYNC on Apple systems.
pub fn replace_file(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let temp = file.with_file_name(format!("{}.tmp", file.file_name().and_then(|n| n.to_str()).unwrap_or("x")));
    let mut out = OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&temp)?;
    out.write_all(bytes)?;
    out.sync_all()?;
    drop(out);
    fs::rename(&temp, file)?;
    sync_dir(file.parent().unwrap_or(Path::new(".")))
}
pub fn read_if_present(file: &Path) -> std::io::Result<Option<Vec<u8>>> {
    match fs::read(file) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// The kernel drops it when the process dies, so a lock that cannot be taken has a live owner.
/// The same kind of lock as the reference host, so the two exclude each other.
pub struct ProcessLock(#[allow(dead_code)] Connection);
impl ProcessLock {
    pub fn try_acquire(file: &Path) -> Result<Option<Self>> {
        let db = Connection::open(file)?;
        match db.execute_batch("PRAGMA busy_timeout=0; PRAGMA journal_mode=DELETE; BEGIN EXCLUSIVE") {
            Ok(()) => Ok(Some(Self(db))),
            Err(e) if matches!(e.sqlite_error_code(), Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)) => Ok(None),
            Err(e) => Err(e.into()),
        }
    }
}

#[cfg(target_os = "macos")]
pub fn fs_type(dir: &Path) -> std::io::Result<String> {
    let s = statfs(dir)?;
    Ok(s.f_fstypename.iter().take_while(|c| **c != 0).map(|c| *c as u8 as char).collect())
}
#[cfg(not(target_os = "macos"))]
pub fn fs_type(dir: &Path) -> std::io::Result<String> {
    Ok(match statfs(dir)?.f_type as u32 {
        0xef53 => "ext4", 0x5846_5342 => "xfs", 0x9123_683e => "btrfs", 0xf2f5_2010 => "f2fs", 0x0102_1994 => "tmpfs",
        0x2011_bab0 => "exfat", 0x4d44 => "vfat", 0x6969 => "nfs", 0xff53_4d42 => "cifs", 0xfe53_4d42 => "smb2",
        0x0102_1997 => "9p", 0x794c_7630 => "overlay", 0x6573_5546 => "fuse",
        _ => "unknown",
    }.into())
}
fn statfs(dir: &Path) -> std::io::Result<libc::statfs> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(dir.as_os_str().as_bytes())?;
    let mut out = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: `path` is NUL-terminated and `out` has room for one statfs record.
    if unsafe { libc::statfs(path.as_ptr(), out.as_mut_ptr()) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    // SAFETY: the call returned 0, so the kernel filled the record.
    Ok(unsafe { out.assume_init() })
}
pub fn free_bytes(dir: &Path) -> std::io::Result<u64> {
    let s = statfs(dir)?;
    Ok((s.f_bavail as u64).saturating_mul(s.f_bsize as u64))
}

/// Grade A: journaled and every check passes. B: not known to be journaled. C: read only.
/// A probe never proves that the medium keeps its flush promise; only a power cut can.
pub fn probe(dir: &Path, meta: bool, fs_type: &str) -> Result<(char, String)> {
    if matches!(fs_type, "smbfs" | "cifs" | "smb2" | "nfs" | "9p" | "virtiofs" | "afpfs" | "webdav") {
        return err("stopped", format!("network filesystem refused: {fs_type}"));
    }
    let journaled = matches!(fs_type, "apfs" | "hfs" | "ext4" | "xfs" | "btrfs" | "f2fs");
    let work = dir.join(format!(".awai-probe-{}", random_hex(6)?));
    let failed = check(&work).err();
    let _ = fs::remove_dir_all(&work);
    Ok(match failed {
        Some(e) => ('C', format!("check failed: {e}")),
        None if journaled => ('A', "strongest primitive, journaled, all checks pass".into()),
        None if meta => ('C', format!("metadata needs a journaled filesystem, found {fs_type}")),
        None => ('B', format!("not known to be journaled: {fs_type}")),
    })
}
fn check(work: &Path) -> std::io::Result<()> {
    let fail = |what: &str| Err(std::io::Error::other(what.to_string()));
    make_dir(work)?;
    let entry = work.join("entry");
    replace_file(&entry, b"one")?;
    replace_file(&entry, b"two")?;
    if fs::read(&entry)? != b"two" || work.join("entry.tmp").exists() {
        return fail("renameAtomic");
    }
    let at = 4 * 1024u64.pow(3) + 1; // sparse: one block is allocated
    let mut large = OpenOptions::new().read(true).write(true).create_new(true).open(work.join("large"))?;
    large.seek(SeekFrom::Start(at))?;
    large.write_all(b"end")?;
    large.sync_all()?;
    let mut back = [0u8; 3];
    large.seek(SeekFrom::Start(at))?;
    large.read_exact(&mut back)?;
    if &back != b"end" { fail("over4GiB") } else { Ok(()) }
}
