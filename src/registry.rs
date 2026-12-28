//! Gecko notes in the Windows registry when each copy of itself last ran. Removes the notes about ours;
//! those of an installed Firefox, which carry another path, are left alone.

use std::path::Path;
use windows::{
    core::{HSTRING, PWSTR},
    Win32::System::Registry::{
        RegCloseKey, RegDeleteKeyW, RegDeleteValueW, RegEnumKeyExW, RegEnumValueW, RegOpenKeyExW, RegQueryInfoKeyW, HKEY,
        HKEY_CURRENT_USER, KEY_READ, KEY_WRITE,
    },
};

const ROOT: &str = "Software\\Mozilla\\Firefox";

pub fn forget_engine(engine: &Path) {
    let prefix = engine.display().to_string().to_lowercase();
    for name in with_key(ROOT, subkeys).unwrap_or_default() {
        let path = format!("{ROOT}\\{name}");
        let emptied = with_key(&path, |key| unsafe {
            let ours: Vec<String> = values(key).into_iter().filter(|v| v.to_lowercase().starts_with(&prefix)).collect();
            for value in &ours {
                let _ = RegDeleteValueW(key, &HSTRING::from(value.as_str()));
            }
            !ours.is_empty() && is_empty(key)
        });
        if emptied == Some(true) {
            let _ = unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, &HSTRING::from(path)) };
        }
    }
}

fn with_key<T>(path: &str, action: impl FnOnce(HKEY) -> T) -> Option<T> {
    unsafe {
        let mut key = HKEY::default();
        RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(path), None, KEY_READ | KEY_WRITE, &mut key).ok().ok()?;
        let result = action(key);
        let _ = RegCloseKey(key);
        Some(result)
    }
}

fn subkeys(key: HKEY) -> Vec<String> {
    names(|index, name, len| unsafe { RegEnumKeyExW(key, index, Some(name), len, None, None, None, None).is_ok() })
}

fn values(key: HKEY) -> Vec<String> {
    names(|index, name, len| unsafe { RegEnumValueW(key, index, Some(name), len, None, None, None, None).is_ok() })
}

/// Names are read completely before anything is deleted, because deleting shifts the indexes.
fn names(read: impl Fn(u32, PWSTR, &mut u32) -> bool) -> Vec<String> {
    let mut buffer = vec![0u16; 16384]; // longest value name that Windows allows
    (0..)
        .map_while(|index| {
            let mut len = buffer.len() as u32;
            read(index, PWSTR(buffer.as_mut_ptr()), &mut len).then(|| String::from_utf16_lossy(&buffer[..len as usize]))
        })
        .collect()
}

fn is_empty(key: HKEY) -> bool {
    let (mut keys, mut values) = (1, 1);
    let read =
        unsafe { RegQueryInfoKeyW(key, None, None, None, Some(&mut keys), None, None, Some(&mut values), None, None, None, None) };
    read.is_ok() && keys == 0 && values == 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::System::Registry::{RegCreateKeyW, RegSetValueExW, REG_SZ};

    #[test]
    fn forgets_our_engine_and_nothing_else() {
        let path = format!("{ROOT}\\AmnesicTest{}", std::process::id());
        let write = |name: &str| unsafe {
            let mut key = HKEY::default();
            RegCreateKeyW(HKEY_CURRENT_USER, &HSTRING::from(path.as_str()), &mut key).ok().unwrap();
            RegSetValueExW(key, &HSTRING::from(name), None, REG_SZ, Some(&[0, 0])).ok().unwrap();
            let _ = RegCloseKey(key);
        };
        let engine = Path::new("Q:\\amnesic test\\engine");
        write("Q:\\Amnesic Test\\engine|LastRun");
        write("Q:\\other\\firefox.exe|LastRun");
        forget_engine(engine);
        assert_eq!(with_key(&path, values).unwrap(), ["Q:\\other\\firefox.exe|LastRun"]);

        with_key(&path, |key| unsafe { RegDeleteValueW(key, &HSTRING::from("Q:\\other\\firefox.exe|LastRun")).ok().unwrap() });
        write("Q:\\amnesic test\\engine\\firefox.exe|LastRun");
        forget_engine(engine);
        assert!(with_key(&path, values).is_none(), "an emptied key must disappear");
    }
}
