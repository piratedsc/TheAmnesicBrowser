#![windows_subsystem = "windows"]
//! Installer and uninstaller, for the current user only (no administrator rights).
//!
//! The installer is this program followed by the compressed browser folder, its size and a mark:
//!   Setup.exe --pack <browser folder> <installer to write>
//! Without anything after it, the same program is the uninstaller; the installer leaves that copy in the
//! installed folder. Both accept --silent.

#[allow(dead_code)]
mod registry;
#[allow(dead_code)]
mod session;

use lzma_rust2::{XzOptions, XzReader, XzWriter};
use std::{
    cell::Cell,
    error::Error,
    fs::{self, File, OpenOptions},
    io::{self, BufReader, BufWriter, Read, Seek, SeekFrom, Write},
    os::windows::{fs::OpenOptionsExt, process::CommandExt},
    path::{Component, Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
        Mutex,
    },
};
use windows::{
    core::{Interface, BOOL, GUID, HRESULT, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{HWND, LPARAM, S_FALSE, S_OK, WPARAM},
        Globalization::GetUserDefaultUILanguage,
        System::{
            Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED},
            LibraryLoader::GetModuleHandleW,
            Registry::{
                RegCloseKey, RegCreateKeyW, RegDeleteTreeW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, REG_DWORD, REG_SZ,
                REG_VALUE_TYPE,
            },
        },
        UI::{
            Controls::{
                TaskDialogIndirect, TASKDIALOGCONFIG, TASKDIALOG_BUTTON, TASKDIALOG_NOTIFICATIONS,
                TDCBF_CANCEL_BUTTON, TDCBF_CLOSE_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION, TDF_CALLBACK_TIMER, TDF_SHOW_PROGRESS_BAR,
                TDF_USE_HICON_MAIN, TDF_VERIFICATION_FLAG_CHECKED, TDM_CLICK_BUTTON, TDM_SET_PROGRESS_BAR_POS, TDN_BUTTON_CLICKED, TDN_TIMER,
                TD_ERROR_ICON,
            },
            Shell::{
                FOLDERID_Desktop, FOLDERID_Programs, FOLDERID_UserProgramFiles, IShellLinkW, SHGetKnownFolderPath, ShellLink,
                KF_FLAG_CREATE,
            },
            WindowsAndMessaging::{LoadIconW, SendMessageW, IDCANCEL},
        },
    },
};

type Result<T> = std::result::Result<T, Box<dyn Error + Send + Sync>>;

const NAME: &str = "The Amnesic Browser";
/// Apart from version 1, which has its own folder, shortcuts and uninstaller.
const FOLDER: &str = "TheAmnesicBrowser2";
const SHORTCUT: &str = "The Amnesic Browser 2.lnk";
const SHORTCUT_TOR: &str = "The Amnesic Browser 2 (Tor).lnk";
const UNINSTALL_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TheAmnesicBrowser2";
const LAUNCHER: &str = "TheAmnesicBrowser.exe";
const LAUNCHER_TOR: &str = "TheAmnesicBrowser-Tor.exe";
const UNINSTALLER: &str = "Uninstall.exe";
/// Everything that is ours in the installed folder: nothing else is ever deleted.
const INSTALLED: [&str; 5] = ["engine", LAUNCHER, LAUNCHER_TOR, "LISEZ-MOI.txt", UNINSTALLER];
const MARK: &[u8; 8] = b"AMNESIC2";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let silent = args.iter().any(|a| a == "--silent");
    let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let result = match args.as_slice() {
        [pack, folder, out] if pack == "--pack" => self::pack(Path::new(folder), Path::new(out)),
        _ => run(silent),
    };
    if let Err(e) = result {
        if !silent {
            let title = t("L'opération n'a pas pu se terminer.", "The operation could not be completed.");
            dialog(&Dialog { title, text: &e.to_string(), close: true, error: true, ..Default::default() }, None);
        }
        std::process::exit(1);
    }
}

fn run(silent: bool) -> Result<()> {
    let me = std::env::current_exe()?;
    if payload_size(&mut File::open(&me)?)?.is_some() {
        install(&me, silent)
    } else if me.file_name().is_some_and(|n| n.eq_ignore_ascii_case(UNINSTALLER)) {
        uninstall(&me, silent)
    } else {
        Err(t("Le fichier est incomplet. Télécharge-le à nouveau.", "The file is incomplete. Download it again.").into())
    }
}

// --- Install ---------------------------------------------------------------------------------------

fn install(me: &Path, silent: bool) -> Result<()> {
    let folder = known_folder(&FOLDERID_UserProgramFiles)?.join(FOLDER);
    let mut desktop = false;
    if !silent {
        let text = t(
            "Dossier : {0}\n\nInstallation pour ton compte Windows seulement, sans droits administrateur.",
            "Folder: {0}\n\nFor your Windows account only, without administrator rights.",
        );
        let answer = dialog(
            &Dialog {
                title: t("Installer The Amnesic Browser ?", "Install The Amnesic Browser?"),
                text: &text.replace("{0}", &folder.display().to_string()),
                action: Some(t("Installer", "Install")),
                check: Some(t("Ajouter une icône sur le bureau", "Add an icon on the desktop")),
                ..Default::default()
            },
            None,
        );
        if !answer.accepted {
            return Ok(());
        }
        desktop = answer.checked;
    }
    refuse_if_running(&folder)?;

    let work = Work::default();
    if silent {
        work.run(|| put_in_place(me, &folder, &work));
    } else {
        std::thread::scope(|scope| {
            scope.spawn(|| work.run(|| put_in_place(me, &folder, &work)));
            dialog(&Dialog { title: t("Installation en cours…", "Installing…"), ..Default::default() }, Some(&work));
        });
    }
    work.result.into_inner().unwrap().unwrap_or(Ok(()))?;
    if work.cancelled.load(Relaxed) {
        return Ok(());
    }

    let menu = known_folder(&FOLDERID_Programs)?;
    shortcut(&menu.join(SHORTCUT), &folder.join(LAUNCHER))?;
    shortcut(&menu.join(SHORTCUT_TOR), &folder.join(LAUNCHER_TOR))?;
    if desktop {
        shortcut(&known_folder(&FOLDERID_Desktop)?.join(SHORTCUT), &folder.join(LAUNCHER))?;
    }
    register(&folder, work.total.load(Relaxed))?;

    if !silent {
        let answer = dialog(
            &Dialog {
                title: t("The Amnesic Browser est installé.", "The Amnesic Browser is installed."),
                text: t(
                    "Tu le trouveras dans le menu Démarrer, avec un second raccourci qui démarre directement avec Tor.",
                    "You will find it in the Start menu, with a second shortcut that starts with Tor on.",
                ),
                action: Some(t("Lancer", "Start")),
                close: true,
                ..Default::default()
            },
            None,
        );
        if answer.accepted {
            Command::new(folder.join(LAUNCHER)).current_dir(&folder).spawn()?;
        }
    }
    Ok(())
}

/// Unpacks next to the final folder, then swaps: a failure or a cancel leaves the previous version working.
fn put_in_place(me: &Path, folder: &Path, work: &Work) -> Result<()> {
    let new = folder.with_extension("new");
    let old = folder.with_extension("old");
    for left in [&new, &old] {
        if left.exists() {
            fs::remove_dir_all(left)?;
        }
    }
    fs::create_dir_all(&new)?;
    let finished = unpack(me, &new, work).and_then(|()| {
        if !work.cancelled.load(Relaxed) {
            if folder.exists() {
                fs::rename(folder, &old)?;
            }
            if let Err(e) = fs::rename(&new, folder) {
                let _ = fs::rename(&old, folder);
                return Err(e.into());
            }
            remove_installed(&old);
        }
        Ok(())
    });
    if new.exists() {
        let _ = fs::remove_dir_all(&new);
    }
    finished
}

/// Removes our own files, then the folder unless someone else put something in it.
fn remove_installed(folder: &Path) {
    for name in INSTALLED {
        let path = folder.join(name);
        let _ = if path.is_dir() { fs::remove_dir_all(&path) } else { fs::remove_file(&path) };
    }
    let _ = fs::remove_dir(folder);
}

fn refuse_if_running(folder: &Path) -> Result<()> {
    const SHARING_VIOLATION: i32 = 32;
    for program in [LAUNCHER, LAUNCHER_TOR, "engine\\firefox.exe"] {
        let opened = OpenOptions::new().write(true).share_mode(0).open(folder.join(program));
        if opened.is_err_and(|e| e.raw_os_error() == Some(SHARING_VIOLATION)) {
            return Err(t("The Amnesic Browser est ouvert. Ferme-le, puis recommence.", "The Amnesic Browser is open. Close it and try again.").into());
        }
    }
    Ok(())
}

// --- Uninstall -------------------------------------------------------------------------------------

fn uninstall(me: &Path, silent: bool) -> Result<()> {
    let folder = me.parent().ok_or("folder")?;
    if !silent {
        let answer = dialog(
            &Dialog {
                title: t("Désinstaller The Amnesic Browser ?", "Uninstall The Amnesic Browser?"),
                text: t("Le navigateur et ses raccourcis seront supprimés.", "The browser and its shortcuts will be removed."),
                action: Some(t("Désinstaller", "Uninstall")),
                ..Default::default()
            },
            None,
        );
        if !answer.accepted {
            return Ok(());
        }
    }
    refuse_if_running(folder)?;
    session::erase_leftovers();
    registry::forget_engine(&folder.join("engine"));
    for link in [
        known_folder(&FOLDERID_Programs)?.join(SHORTCUT),
        known_folder(&FOLDERID_Programs)?.join(SHORTCUT_TOR),
        known_folder(&FOLDERID_Desktop)?.join(SHORTCUT),
    ] {
        let _ = fs::remove_file(link);
    }
    let _ = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(UNINSTALL_KEY)) };
    remove_installed(folder);
    if !silent {
        dialog(&Dialog { title: t("The Amnesic Browser est désinstallé.", "The Amnesic Browser is uninstalled."), close: true, ..Default::default() }, None);
    }
    // A running program cannot delete itself: a hidden command does it just after.
    let system = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or("C:\\Windows".into())).join("System32");
    let (ping, me, folder) = (system.join("ping.exe"), me.display(), folder.display());
    Command::new(system.join("cmd.exe"))
        .raw_arg(format!("/d /c \"\"{}\" -n 3 127.0.0.1 >nul & del /f /q \"{me}\" & rmdir \"{folder}\"\"", ping.display()))
        .current_dir(&system)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()?;
    Ok(())
}

// --- Browser folder inside the installer -----------------------------------------------------------
// Compressed (xz): total size (u64), then for each file the length of its path (u32), its path (UTF-8, "/"),
// its size (u64) and its content; a path length of 0 ends the list. After it: compressed size (u64) and MARK.

fn payload_size(file: &mut File) -> io::Result<Option<u64>> {
    let end = file.metadata()?.len();
    if end < 16 {
        return Ok(None);
    }
    let mut tail = [0; 16];
    file.seek(SeekFrom::Start(end - 16))?;
    file.read_exact(&mut tail)?;
    let size = u64::from_le_bytes(tail[..8].try_into().unwrap());
    Ok((&tail[8..] == MARK && size <= end - 16).then_some(size))
}

fn unpack(me: &Path, target: &Path, work: &Work) -> Result<()> {
    let mut file = File::open(me)?;
    let size = payload_size(&mut file)?.ok_or("payload")?;
    let program = file.metadata()?.len() - 16 - size;

    file.seek(SeekFrom::Start(program))?;
    let mut input = XzReader::new(BufReader::with_capacity(1 << 20, file.take(size)), false);
    work.total.store(read_u64(&mut input)?, Relaxed);
    loop {
        let mut length = [0; 4];
        input.read_exact(&mut length)?;
        let length = u32::from_le_bytes(length) as usize;
        if length == 0 {
            break;
        }
        if length > 4096 {
            return Err("path".into());
        }
        let mut path = vec![0; length];
        input.read_exact(&mut path)?;
        let path = target.join(inside(&String::from_utf8(path)?)?);
        fs::create_dir_all(path.parent().ok_or("path")?)?;
        let mut left = read_u64(&mut input)?;
        let mut out = File::create(path)?;
        let mut buffer = vec![0; 1 << 18];
        while left > 0 {
            if work.cancelled.load(Relaxed) {
                return Ok(());
            }
            let part = &mut buffer[..left.min(1 << 18) as usize];
            input.read_exact(part)?;
            out.write_all(part)?;
            left -= part.len() as u64;
            work.done.fetch_add(part.len() as u64, Relaxed);
        }
    }
    // Reading up to the end checks the integrity of the whole archive.
    if input.read(&mut [0])? != 0 {
        return Err("archive".into());
    }

    let mut uninstaller = File::create(target.join(UNINSTALLER))?;
    if io::copy(&mut File::open(me)?.take(program), &mut uninstaller)? != program {
        return Err("program".into());
    }
    Ok(())
}

/// Only plain relative paths: nothing may be written outside the folder.
fn inside(path: &str) -> Result<PathBuf> {
    let path = PathBuf::from(path);
    if path.components().all(|c| matches!(c, Component::Normal(_))) {
        Ok(path)
    } else {
        Err("path".into())
    }
}

fn read_u64(input: &mut impl Read) -> io::Result<u64> {
    let mut bytes = [0; 8];
    input.read_exact(&mut bytes)?;
    Ok(u64::from_le_bytes(bytes))
}

fn pack(folder: &Path, out: &Path) -> Result<()> {
    let mut files = Vec::new();
    list(folder, &mut files)?;
    files.sort_by_key(|path| (path.extension().map(|e| e.to_owned()), path.clone())); // similar files together
    let total: u64 = files.iter().map(|path| Ok(fs::metadata(path)?.len())).sum::<io::Result<u64>>()?;

    let mut file = File::create(out)?;
    let program = io::copy(&mut File::open(std::env::current_exe()?)?, &mut file)?;
    let mut options = XzOptions::with_preset(6);
    options.lzma_options.dict_size = 64 << 20;
    let mut archive = XzWriter::new(BufWriter::with_capacity(1 << 20, file), options)?;
    archive.write_all(&total.to_le_bytes())?;
    for path in files {
        let name = path.strip_prefix(folder)?.to_str().ok_or("path")?.replace('\\', "/");
        archive.write_all(&(name.len() as u32).to_le_bytes())?;
        archive.write_all(name.as_bytes())?;
        archive.write_all(&fs::metadata(&path)?.len().to_le_bytes())?;
        io::copy(&mut File::open(&path)?, &mut archive)?;
    }
    archive.write_all(&0u32.to_le_bytes())?;
    let mut file = archive.finish()?.into_inner().map_err(|e| e.into_error())?;
    let size = file.stream_position()? - program;
    file.write_all(&size.to_le_bytes())?;
    file.write_all(MARK)?;
    Ok(())
}

fn list(folder: &Path, files: &mut Vec<PathBuf>) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let path = entry?.path();
        if path.is_dir() {
            list(&path, files)?;
        } else {
            files.push(path);
        }
    }
    Ok(())
}

// --- Windows ---------------------------------------------------------------------------------------

fn known_folder(id: &GUID) -> Result<PathBuf> {
    unsafe {
        let path: PWSTR = SHGetKnownFolderPath(id, KF_FLAG_CREATE, None)?;
        let text = path.to_string();
        CoTaskMemFree(Some(path.0 as _));
        Ok(text?.into())
    }
}

fn shortcut(link: &Path, program: &Path) -> Result<()> {
    unsafe {
        let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        shell.SetPath(&HSTRING::from(program))?;
        shell.SetWorkingDirectory(&HSTRING::from(program.parent().ok_or("folder")?))?;
        shell.cast::<IPersistFile>()?.Save(&HSTRING::from(link), true)?;
    }
    Ok(())
}

/// The entry in Windows' list of installed programs.
fn register(folder: &Path, size: u64) -> Result<()> {
    let text = |s: String| s.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect::<Vec<u8>>();
    let number = |n: u32| n.to_le_bytes().to_vec();
    let uninstaller = folder.join(UNINSTALLER);
    let values: [(&str, REG_VALUE_TYPE, Vec<u8>); 10] = [
        ("DisplayName", REG_SZ, text(format!("{NAME} 2"))),
        ("DisplayVersion", REG_SZ, text(env!("CARGO_PKG_VERSION").into())),
        ("Publisher", REG_SZ, text(NAME.into())),
        ("DisplayIcon", REG_SZ, text(folder.join(LAUNCHER).display().to_string())),
        ("InstallLocation", REG_SZ, text(folder.display().to_string())),
        ("UninstallString", REG_SZ, text(format!("\"{}\"", uninstaller.display()))),
        ("QuietUninstallString", REG_SZ, text(format!("\"{}\" --silent", uninstaller.display()))),
        ("EstimatedSize", REG_DWORD, number((size / 1024) as u32)),
        ("NoModify", REG_DWORD, number(1)),
        ("NoRepair", REG_DWORD, number(1)),
    ];
    unsafe {
        let mut key = HKEY::default();
        RegCreateKeyW(HKEY_CURRENT_USER, &HSTRING::from(UNINSTALL_KEY), &mut key).ok()?;
        let written = values.iter().try_for_each(|(name, kind, data)| RegSetValueExW(key, &HSTRING::from(*name), None, *kind, Some(data)).ok());
        let _ = RegCloseKey(key);
        Ok(written?)
    }
}

/// French on a French Windows, English elsewhere.
fn t(french: &'static str, english: &'static str) -> &'static str {
    const FRENCH: u16 = 0x0c;
    if unsafe { GetUserDefaultUILanguage() } & 0x3ff == FRENCH { french } else { english }
}

/// Shared between the working thread and the progress window.
#[derive(Default)]
struct Work {
    total: AtomicU64,
    done: AtomicU64,
    cancelled: AtomicBool,
    result: Mutex<Option<Result<()>>>,
}

impl Work {
    fn run(&self, action: impl FnOnce() -> Result<()>) {
        let result = action();
        *self.result.lock().unwrap() = Some(result);
    }

    fn finished(&self) -> bool {
        self.result.lock().unwrap().is_some()
    }
}

#[derive(Default)]
struct Dialog<'a> {
    title: &'a str,
    text: &'a str,
    /// Text of the main button
    action: Option<&'a str>,
    /// Text of the check box, checked at first
    check: Option<&'a str>,
    /// "Close" instead of "Cancel"
    close: bool,
    error: bool,
}

struct Answer {
    accepted: bool,
    checked: bool,
}

fn dialog(content: &Dialog, work: Option<&Work>) -> Answer {
    const ACTION: i32 = 100;
    thread_local!(static WORK: Cell<*const Work> = const { Cell::new(std::ptr::null()) });

    /// Moves the progress bar, and keeps the window open until the working thread has stopped.
    unsafe extern "system" fn follow(hwnd: HWND, message: TASKDIALOG_NOTIFICATIONS, _: WPARAM, _: LPARAM, _: isize) -> HRESULT {
        let Some(work) = WORK.get().as_ref() else { return S_OK };
        if message == TDN_TIMER {
            let percent = work.done.load(Relaxed) * 100 / work.total.load(Relaxed).max(1);
            SendMessageW(hwnd, TDM_SET_PROGRESS_BAR_POS.0 as u32, Some(WPARAM(percent as usize)), None);
            if work.finished() {
                SendMessageW(hwnd, TDM_CLICK_BUTTON.0 as u32, Some(WPARAM(IDCANCEL.0 as usize)), None);
            }
        } else if message == TDN_BUTTON_CLICKED && !work.finished() {
            work.cancelled.store(true, Relaxed);
            return S_FALSE;
        }
        S_OK
    }

    let wide = |s: &str| HSTRING::from(s);
    let (name, title, text) = (wide(NAME), wide(content.title), wide(content.text));
    let (action, check) = (wide(content.action.unwrap_or("")), wide(content.check.unwrap_or("")));
    let button = [TASKDIALOG_BUTTON { nButtonID: ACTION, pszButtonText: PCWSTR(action.as_ptr()) }];
    let mut flags = TDF_ALLOW_DIALOG_CANCELLATION | TDF_VERIFICATION_FLAG_CHECKED;
    let mut config = TASKDIALOGCONFIG {
        cbSize: size_of::<TASKDIALOGCONFIG>() as u32,
        dwCommonButtons: if content.close { TDCBF_CLOSE_BUTTON } else { TDCBF_CANCEL_BUTTON },
        pszWindowTitle: PCWSTR(name.as_ptr()),
        pszMainInstruction: PCWSTR(title.as_ptr()),
        pszContent: PCWSTR(text.as_ptr()),
        ..Default::default()
    };
    if content.error {
        config.Anonymous1.pszMainIcon = TD_ERROR_ICON;
    } else if let Ok(icon) = unsafe { GetModuleHandleW(None).and_then(|module| LoadIconW(Some(module.into()), PCWSTR(1 as _))) } {
        flags |= TDF_USE_HICON_MAIN;
        config.Anonymous1.hMainIcon = icon;
    }
    if content.action.is_some() {
        config.cButtons = 1;
        config.pButtons = button.as_ptr();
        config.nDefaultButton = ACTION;
    }
    if content.check.is_some() {
        config.pszVerificationText = PCWSTR(check.as_ptr());
    }
    if let Some(work) = work {
        WORK.set(work);
        flags |= TDF_SHOW_PROGRESS_BAR | TDF_CALLBACK_TIMER;
        config.pfCallback = Some(follow);
    }
    config.dwFlags = flags;
    let (mut pressed, mut checked) = (0, BOOL(0));
    let shown = unsafe { TaskDialogIndirect(&config, Some(&mut pressed), None, Some(&mut checked)) };
    WORK.set(std::ptr::null());
    Answer { accepted: shown.is_ok() && pressed == ACTION, checked: checked.as_bool() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_paths_outside() {
        assert!(inside("engine/tor/tor.exe").is_ok());
        for bad in ["../a", "a/../../b", "/a", "C:/a", "C:a", "//server/a"] {
            assert!(inside(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn removes_only_our_files() {
        let dir = std::env::temp_dir().join(format!("amnesic-setup-test-{}", std::process::id()));
        fs::create_dir_all(dir.join("engine")).unwrap();
        fs::write(dir.join(LAUNCHER), "").unwrap();
        fs::write(dir.join("mine.txt"), "").unwrap();
        remove_installed(&dir);
        assert_eq!(fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect::<Vec<_>>(), ["mine.txt"]);
        fs::remove_file(dir.join("mine.txt")).unwrap();
        remove_installed(&dir);
        assert!(!dir.exists());
    }
}
