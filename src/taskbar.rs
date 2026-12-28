//! Makes Windows treat the engine's windows as The Amnesic Browser: own taskbar button, name and icon.
//! Pinning that button pins the launcher, never the bare engine (which would skip the session erasing).

use std::{collections::HashSet, path::Path};
use windows::{
    core::{Result, BOOL, GUID, HSTRING, PCWSTR},
    Win32::{
        Foundation::{HWND, LPARAM, PROPERTYKEY, WPARAM},
        System::{Com::StructuredStorage::PROPVARIANT, LibraryLoader::GetModuleHandleW},
        UI::{
            HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi},
            Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow},
            WindowsAndMessaging::{
                EnumWindows, GetClassNameW, GetWindowThreadProcessId, IsWindowVisible, LoadImageW, PostMessageW, ICON_BIG,
                ICON_SMALL, IMAGE_ICON, LR_SHARED, SM_CXICON, SM_CXSMICON, WM_SETICON,
            },
        },
    },
};

/// Same value as in gecko/amnesic/content/boot.sys.mjs.
const APP_ID: &str = "TheAmnesicBrowser";

const fn app_user_model(pid: u32) -> PROPERTYKEY {
    PROPERTYKEY { fmtid: GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3), pid }
}
const RELAUNCH_COMMAND: PROPERTYKEY = app_user_model(2);
const RELAUNCH_ICON: PROPERTYKEY = app_user_model(3);
const RELAUNCH_NAME: PROPERTYKEY = app_user_model(4);
const ID: PROPERTYKEY = app_user_model(5);

#[derive(Default)]
pub struct Taskbar(HashSet<isize>);

impl Taskbar {
    /// Names the browser windows of these processes that have not been named yet.
    pub fn name_windows(&mut self, launcher: &Path, processes: &[u32]) {
        for hwnd in browser_windows(processes) {
            if !self.0.contains(&(hwnd.0 as isize)) && name_window(hwnd, launcher).is_ok() {
                self.0.insert(hwnd.0 as isize);
            }
        }
    }
}

fn name_window(hwnd: HWND, launcher: &Path) -> Result<()> {
    set_icon(hwnd)?;
    let launcher = launcher.display();
    unsafe {
        let store: IPropertyStore = SHGetPropertyStoreForWindow(hwnd)?;
        let set = |key: &PROPERTYKEY, value: &str| store.SetValue(key, &PROPVARIANT::from(value));
        set(&RELAUNCH_COMMAND, &format!("\"{launcher}\""))?;
        set(&RELAUNCH_ICON, &format!("{launcher},0"))?;
        set(&RELAUNCH_NAME, "The Amnesic Browser")?;
        set(&ID, APP_ID)?;
        store.Commit()
    }
}

/// Icons can be shared between programs as long as their owner runs, and the launcher outlives the engine.
fn set_icon(hwnd: HWND) -> Result<()> {
    unsafe {
        let module = GetModuleHandleW(None)?;
        for (kind, metric) in [(ICON_BIG, SM_CXICON), (ICON_SMALL, SM_CXSMICON)] {
            let size = GetSystemMetricsForDpi(metric, GetDpiForWindow(hwnd));
            let icon = LoadImageW(Some(module.into()), PCWSTR(1 as _), IMAGE_ICON, size, size, LR_SHARED)?;
            PostMessageW(Some(hwnd), WM_SETICON, WPARAM(kind as usize), LPARAM(icon.0 as isize))?;
        }
    }
    Ok(())
}

fn browser_windows(processes: &[u32]) -> Vec<HWND> {
    unsafe extern "system" fn add(hwnd: HWND, found: LPARAM) -> BOOL {
        let found = &mut *(found.0 as *mut Vec<(HWND, u32)>);
        let mut class = [0u16; 32];
        let len = GetClassNameW(hwnd, &mut class) as usize;
        if IsWindowVisible(hwnd).as_bool() && HSTRING::from_wide(&class[..len]) == "MozillaWindowClass" {
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            found.push((hwnd, pid));
        }
        true.into()
    }
    let mut found: Vec<(HWND, u32)> = Vec::new();
    let _ = unsafe { EnumWindows(Some(add), LPARAM(&raw mut found as isize)) };
    found.into_iter().filter(|(_, pid)| processes.contains(pid)).map(|(hwnd, _)| hwnd).collect()
}
