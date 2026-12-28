#![windows_subsystem = "windows"]
//! The Amnesic Browser: starts the Gecko engine on a throw-away session and erases it afterwards.
//!
//! Browsing data (history, cookies, cache...) stays in memory: that is configured in gecko/amnesic.cfg.
//! Gecko still needs a profile folder for its own settings and the ad blocker; it lives in the session
//! folder (see session.rs) and is overwritten and deleted as soon as the last window closes.

mod job;
mod registry;
#[allow(dead_code)]
mod session;
mod taskbar;

use session::Session;
use std::{
    error::Error,
    fs,
    path::{Path, PathBuf},
    process::Command,
};
use windows::{
    core::HSTRING,
    Win32::{
        System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED},
        UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK},
    },
};

fn main() {
    if let Err(e) = run() {
        let text = format!("Impossible de démarrer le navigateur.\n\n{e}");
        unsafe { MessageBoxW(None, &HSTRING::from(text), &HSTRING::from("The Amnesic Browser"), MB_OK | MB_ICONERROR) };
    }
}

fn run() -> Result<(), Box<dyn Error>> {
    let launcher = std::env::current_exe()?;
    let engine = launcher.parent().ok_or("dossier introuvable")?.join("engine");
    let program = engine.join("firefox.exe");
    if !program.is_file() {
        return Err(format!("Moteur Gecko introuvable : {}", program.display()).into());
    }

    let session = Session::create()?;
    add_ad_blocker(&engine, &session.profile())?;
    unpack(&engine.join("amnesic").join("adblock.bin"), &session.profile())?;

    // Gecko restarts itself through several processes, so the whole family is tracked with a job.
    let job = job::Job::containing_this_process()?;
    let mut command = Command::new(&program);
    // The same program under the name TheAmnesicBrowser-Tor.exe starts with Tor on (gecko/amnesic/content/tor.sys.mjs).
    if launcher.file_stem().is_some_and(|name| name.to_string_lossy().to_lowercase().ends_with("-tor")) {
        command.env("AMNESIC_TOR", "1");
    }
    command
        .arg("-no-remote")
        .arg("-profile")
        .arg(session.profile())
        .args(std::env::args_os().skip(1))
        .env("TEMP", session.temp())
        .env("TMP", session.temp())
        .env("MOZ_CRASHREPORTER_DISABLE", "1")
        .env("MOZ_LEGACY_PROFILES", "1")
        .spawn()?;
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()? };
    let mut taskbar = taskbar::Taskbar::default();
    job.wait_for_programs_in(&engine, |processes| taskbar.name_windows(&launcher, processes))?;
    session.erase();
    registry::forget_engine(&engine);
    Ok(())
}

/// Unpacks the ad blocker's filter lists, prepared once by assembler.ps1. Without them it would compile
/// the lists again at every start, and the first page would wait for it.
/// Format, repeated for each file: length and text of the path (UTF-8), length and bytes of the content.
fn unpack(package: &Path, profile: &Path) -> std::io::Result<()> {
    let Ok(data) = fs::read(package) else { return Ok(()) };
    let mut rest = &data[..];
    let mut take = || {
        let (size, after) = rest.split_first_chunk::<4>()?;
        let (part, after) = after.split_at_checked(u32::from_le_bytes(*size) as usize)?;
        rest = after;
        Some(part)
    };
    while let (Some(path), Some(content)) = (take(), take()) {
        let target = profile.join(String::from_utf8_lossy(path).as_ref());
        if let Some(folder) = target.parent() {
            fs::create_dir_all(folder)?;
        }
        fs::write(target, content)?;
    }
    Ok(())
}

/// Present in the profile when Gecko starts, the ad blocker is active from the first page.
fn add_ad_blocker(engine: &Path, profile: &Path) -> std::io::Result<()> {
    let target = profile.join("extensions");
    fs::create_dir_all(&target)?;
    for entry in fs::read_dir(engine.join("amnesic").join("adblock"))? {
        let file: PathBuf = entry?.path();
        if let Some(name) = file.file_name() {
            fs::copy(&file, target.join(name))?;
        }
    }
    Ok(())
}
