//! Waits for every engine process, including those started by other engine processes.

use std::{mem::size_of, path::Path, thread::sleep, time::Duration};
use windows::{
    core::{Result, PCWSTR, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HANDLE},
        System::{
            JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JobObjectBasicProcessIdList, QueryInformationJobObject,
                JOBOBJECT_BASIC_PROCESS_ID_LIST,
            },
            Threading::{
                GetCurrentProcess, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
    },
};

const MAX_PROCESSES: usize = 1024;

#[repr(C)]
struct ProcessList {
    header: JOBOBJECT_BASIC_PROCESS_ID_LIST,
    rest: [usize; MAX_PROCESSES],
}

pub struct Job(HANDLE);

impl Job {
    /// Processes started from now on belong to the job, and so do their own children.
    pub fn containing_this_process() -> Result<Job> {
        unsafe {
            let job = CreateJobObjectW(None, PCWSTR::null())?;
            AssignProcessToJobObject(job, GetCurrentProcess())?;
            Ok(Job(job))
        }
    }

    /// Other programs opened from the browser (a PDF reader, say) are not waited for.
    /// `running` is called regularly with the processes that are.
    pub fn wait_for_programs_in(&self, dir: &Path, mut running: impl FnMut(&[u32])) -> Result<()> {
        let prefix = format!("{}\\", dir.display()).to_lowercase();
        loop {
            sleep(Duration::from_millis(100));
            let mut processes = self.processes()?;
            processes.retain(|pid| image(*pid).is_some_and(|p| p.to_lowercase().starts_with(&prefix)));
            if processes.is_empty() {
                return Ok(());
            }
            running(&processes);
        }
    }

    fn processes(&self) -> Result<Vec<u32>> {
        unsafe {
            let mut list: Box<ProcessList> = Box::new(std::mem::zeroed());
            let size = size_of::<ProcessList>() as u32;
            QueryInformationJobObject(Some(self.0), JobObjectBasicProcessIdList, &mut *list as *mut _ as _, size, None)?;
            let count = (list.header.NumberOfProcessIdsInList as usize).min(MAX_PROCESSES);
            let first = &raw const list.header.ProcessIdList as *const usize;
            Ok((0..count).map(|i| *first.add(i) as u32).collect())
        }
    }
}

fn image(pid: u32) -> Option<String> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let named = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
        let _ = CloseHandle(process);
        named.then(|| String::from_utf16_lossy(&buf[..len as usize]))
    }
}
