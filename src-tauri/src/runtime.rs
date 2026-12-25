use crate::{error::Result, process::Repo, repo::check};
use serde_json::{json, Value};
use std::{
    os::windows::{ffi::OsStrExt, process::CommandExt},
    path::Path,
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0},
    Storage::FileSystem::*,
    System::Threading::WaitForSingleObject,
};

// A nonblocking change notification is polled only while the workspace is idle.
pub struct Watch(usize);
impl Watch {
    pub fn open(path: &Path) -> Option<Self> {
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
        let handle = unsafe {
            FindFirstChangeNotificationW(
                wide.as_ptr(),
                1,
                FILE_NOTIFY_CHANGE_FILE_NAME
                    | FILE_NOTIFY_CHANGE_DIR_NAME
                    | FILE_NOTIFY_CHANGE_LAST_WRITE,
            )
        };
        (handle != INVALID_HANDLE_VALUE).then_some(Self(handle as usize))
    }
    pub fn changed(&self) -> bool {
        let handle = self.0 as HANDLE;
        unsafe {
            if WaitForSingleObject(handle, 0) != WAIT_OBJECT_0 {
                return false;
            }
            FindNextChangeNotification(handle);
        }
        true
    }
}
impl Drop for Watch {
    fn drop(&mut self) {
        unsafe {
            FindCloseChangeNotification(self.0 as HANDLE);
        }
    }
}

pub struct Pages {
    text: String,
    offsets: Vec<(usize, usize, usize)>,
    pub ticket: u64,
}
impl Pages {
    pub fn new(text: String, ticket: u64) -> Self {
        let (mut bytes, mut lines, mut old, mut next) = (0, 0, 0usize, 0usize);
        let mut offsets = vec![(0, 0, 0)];
        for line in text.split_inclusive('\n') {
            if lines >= 450 || bytes - offsets.last().unwrap().0 >= 128 * 1024 {
                offsets.push((bytes, old, next));
                lines = 0;
            }
            if line.starts_with("@@") {
                let mut numbers = line.split_whitespace().skip(1).filter_map(|v| {
                    v.trim_start_matches(['+', '-'])
                        .split(',')
                        .next()?
                        .parse()
                        .ok()
                });
                old = numbers.next().unwrap_or(0);
                next = numbers.next().unwrap_or(0);
            } else if !line.starts_with('\\') {
                if !line.starts_with('+') {
                    old += 1;
                }
                if !line.starts_with('-') {
                    next += 1;
                }
            }
            bytes += line.len();
            lines += 1;
        }
        Self {
            text,
            offsets,
            ticket,
        }
    }
    pub fn page(&self, i: usize) -> Result<Value> {
        let &(start, old, next) = self.offsets.get(i).ok_or("差异页已失效")?;
        let end = self.offsets.get(i + 1).map_or(self.text.len(), |o| o.0);
        Ok(
            json!({"text":&self.text[start..end],"old":old,"next":next,"page":i,"pages":self.offsets.len(),"ticket":self.ticket}),
        )
    }
}

pub const FETCH: &[&str] = &[
    "fetch",
    "--all",
    "--no-prune",
    "--no-tags",
    "--no-recurse-submodules",
    "--no-write-fetch-head",
];
pub struct Fetch {
    child: Child,
    started: Instant,
}
impl Fetch {
    pub fn start(repo: &Repo) -> Result<Self> {
        check(repo.operation()?.is_empty(), "请先完成当前操作。")?;
        let child = Command::new(&repo.exe)
            .current_dir(&repo.root)
            .args(FETCH)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GCM_INTERACTIVE", "never")
            .env(
                "GIT_SSH_COMMAND",
                "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10",
            )
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        Ok(Self {
            child,
            started: Instant::now(),
        })
    }
    pub fn status(&mut self, cancel: bool) -> Result<&'static str> {
        if let Some(s) = self.child.try_wait()? {
            return Ok(if s.success() { "success" } else { "failed" });
        }
        if cancel || self.started.elapsed() > Duration::from_secs(180) {
            self.stop();
            return Ok("stopped");
        }
        Ok("running")
    }
    fn stop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            if let Some(root) = std::env::var_os("WINDIR") {
                let _ = Command::new(Path::new(&root).join("System32/taskkill.exe"))
                    .creation_flags(0x08000000)
                    .args(["/T", "/F", "/PID", &self.child.id().to_string()])
                    .output();
            }
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}
impl Drop for Fetch {
    fn drop(&mut self) {
        self.stop()
    }
}

#[tauri::command]
pub(crate) async fn latest_release(
    account: String,
    state: tauri::State<'_, crate::Session>,
) -> std::result::Result<Value, String> {
    let session = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Never consult stored credentials on startup. Only an explicit account selection opts in.
        let auth = if account.is_empty() {
            None
        } else {
            let repo = {
                let app = session.lock().unwrap_or_else(|e| e.into_inner());
                let Some(exe) = app.git.clone() else {
                    return json!({"problem":"auth"});
                };
                Repo {
                    exe,
                    root: app.data.clone(),
                }
            };
            match repo.github_token(&account) {
                Ok(Some(token)) => Some(token),
                _ => return json!({"problem":"auth"}),
            }
        };
        match crate::accounts::github_response(
            "github.com",
            "repos/EBXXIV8319/gitloom/releases/latest",
            auth.as_deref(),
            None,
        ) {
            Ok((status, body)) => release_status(&status, &body),
            Err(_) => json!({"problem":"network"}),
        }
    })
    .await
    .map_err(|_| "network".to_owned())
}

pub(crate) fn release_status(status: &str, body: &str) -> Value {
    let problem = match status {
        "404" => "missing",
        "401" => "auth",
        "403" | "429" => "denied",
        "200" => {
            if let Ok(data) = serde_json::from_str::<Value>(body) {
                if let Some(tag) = data["tag_name"].as_str() {
                    let version = tag.strip_prefix('v').unwrap_or(tag);
                    if version.split('.').count() == 3
                        && version.split('.').all(|n| {
                            n.bytes().all(|b| b.is_ascii_digit()) && n.parse::<u32>().is_ok()
                        })
                    {
                        return json!({"version":version});
                    }
                }
            }
            "invalid"
        }
        _ => "network",
    };
    json!({"problem":problem})
}
