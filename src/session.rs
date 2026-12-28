//! Throw-away session folder: %TEMP%\TheAmnesicBrowser\session-<guid>\{profile,temp}.

use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    os::windows::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    thread::sleep,
    time::{Duration, Instant},
};
use windows::Win32::System::Com::CoCreateGuid;

pub struct Session {
    dir: PathBuf,
    /// Held open without sharing: tells other instances that this session is alive.
    lock: File,
}

impl Session {
    pub fn create() -> io::Result<Session> {
        let base = base();
        erase_orphans(&base);
        let guid = unsafe { CoCreateGuid() }?.to_u128();
        let dir = base.join(format!("session-{guid:032x}"));
        fs::create_dir_all(dir.join("temp"))?;
        let lock = OpenOptions::new().write(true).create(true).truncate(false).share_mode(0).open(dir.join("lock"))?;
        fs::create_dir_all(dir.join("profile"))?;
        Ok(Session { dir, lock })
    }

    pub fn profile(&self) -> PathBuf {
        self.dir.join("profile")
    }

    pub fn temp(&self) -> PathBuf {
        self.dir.join("temp")
    }

    pub fn erase(self) {
        drop(self.lock);
        erase(&self.dir);
        // Only succeeds when no other session is left.
        if let Some(base) = self.dir.parent() {
            let _ = fs::remove_dir(base);
        }
    }
}

fn base() -> PathBuf {
    std::env::temp_dir().join("TheAmnesicBrowser")
}

/// For the uninstaller, since no later start will do it.
pub fn erase_leftovers() {
    erase_orphans(&base());
    let _ = fs::remove_dir(base());
}

/// Erases sessions left by a crash or a power cut, but never one that is still in use.
fn erase_orphans(base: &Path) {
    for entry in fs::read_dir(base).into_iter().flatten().flatten() {
        let dir = entry.path();
        if entry.file_name().to_string_lossy().starts_with("session-") && !in_use(&dir) {
            erase(&dir);
        }
    }
}

/// `lock` is held by our process and `parent.lock` by Gecko, which may outlive us.
fn in_use(dir: &Path) -> bool {
    const SHARING_VIOLATION: i32 = 32;
    ["lock", "profile\\parent.lock"].iter().any(|name| {
        let result = OpenOptions::new().write(true).share_mode(0).open(dir.join(name));
        result.is_err_and(|e| e.raw_os_error() == Some(SHARING_VIOLATION))
    })
}

fn erase(dir: &Path) {
    overwrite(dir);
    // A closing process or an antivirus scan can hold a file for a moment.
    let deadline = Instant::now() + Duration::from_secs(10);
    while dir.exists() && fs::remove_dir_all(dir).is_err() && Instant::now() < deadline {
        sleep(Duration::from_millis(50));
    }
}

/// Replaces file contents with zeros so that undeleting the files brings nothing back.
fn overwrite(path: &Path) {
    let Ok(info) = fs::symlink_metadata(path) else { return };
    if info.is_dir() {
        for entry in fs::read_dir(path).into_iter().flatten().flatten() {
            overwrite(&entry.path());
        }
    } else if info.is_file() && path.extension().is_none_or(|e| e != "xpi") {
        // Extension packages are public files, identical for everyone.
        let _ = write_zeros(path, info.len());
    }
}

fn write_zeros(path: &Path, mut len: u64) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).open(path)?;
    let zeros = [0u8; 64 * 1024];
    while len > 0 {
        let n = len.min(zeros.len() as u64);
        file.write_all(&zeros[..n as usize])?;
        len -= n;
    }
    file.sync_data()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overwrite_keeps_nothing_and_lock_protects() {
        let dir = std::env::temp_dir().join(format!("amnesic-test-{}", std::process::id()));
        fs::create_dir_all(dir.join("profile")).unwrap();
        fs::write(dir.join("profile\\a.txt"), "secret").unwrap();
        fs::write(dir.join("lock"), "").unwrap();
        assert!(!in_use(&dir));
        let held = OpenOptions::new().write(true).share_mode(0).open(dir.join("lock")).unwrap();
        assert!(in_use(&dir));
        drop(held);
        overwrite(&dir);
        assert_eq!(fs::read(dir.join("profile\\a.txt")).unwrap(), [0; 6]);
        erase(&dir);
        assert!(!dir.exists());
    }
}
