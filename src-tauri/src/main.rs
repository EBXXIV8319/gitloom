#![windows_subsystem = "windows"]

mod accounts;
mod collaboration;
mod comparison;
mod conflict;
mod error;
mod fetch;
mod journal;
mod patch;
mod practice;
mod process;
mod pulls;
mod repo;
mod runtime;
mod terminal;
#[cfg(test)]
mod tests;
mod tools;

use error::Result;
use process::{Installation, Repo};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    env, fs,
    path::PathBuf,
    process::Command,
    sync::{Arc, Mutex},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Default, Deserialize, Clone)]
#[serde(default)]
struct Request {
    op: String,
    cwd: PathBuf,
    action: String,
    tool: String,
    lines: Vec<usize>,
    templates: Vec<String>,
    mode: String,
    name: String,
    id: String,
    head: String,
    branch: String,
    index: String,
    staged: bool,
    slot: Option<usize>,
    stash_ids: Vec<String>,
    restore_index: bool,
    tracked_only: bool,
    filter: String,
    limit: Option<u32>,
    message: String,
    email: String,
    remote: String,
    host: String,
    account: String,
    route: String,
    operation: String,
    file_state: String,
    source: String,
    track: bool,
    upstream: String,
    prune: bool,
    checkpoint: bool,
    confirmation: String,
    text: String,
    ticket: u64,
    restoring: bool,
    guided: bool,
    cols: u16,
    rows: u16,
}

#[derive(Default)]
struct Desktop {
    watch: Option<runtime::Watch>,
    pages: Option<runtime::Pages>,
    background: Option<runtime::Fetch>,
    data: PathBuf,
    candidate: Option<Installation>,
    git: Option<PathBuf>,
    current: Option<PathBuf>,
    serial: u64,
    pending: Option<terminal::Plan>,
    running: Option<terminal::Running>,
    entry: Option<journal::Entry>,
}

fn open_folder(path: impl AsRef<std::ffi::OsStr>) -> Result<()> {
    let explorer =
        PathBuf::from(env::var_os("WINDIR").ok_or("找不到 Windows 目录")?).join("explorer.exe");
    Command::new(explorer).arg(path).spawn()?;
    Ok(())
}

fn open_web(link: &str) -> Result<()> {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let url = tauri::Url::parse(link).map_err(|_| "网址无效。")?;
    repo::check(
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && matches!(
                url.host_str(),
                Some("github.com" | "git-scm.com" | "developer.microsoft.com")
            ),
        "不允许打开该网址。",
    )?;
    let wide: Vec<u16> = url.as_str().encode_utf16().chain([0]).collect();
    // Delegate HTTPS directly to the registered handler; Explorer interprets some URLs as paths.
    let null = std::ptr::null();
    let status = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            null,
            wide.as_ptr(),
            null,
            null,
            SW_SHOWNORMAL,
        )
    };
    repo::check(
        status as isize > 32,
        "无法打开链接，请检查 Windows 的 HTTPS 默认浏览器设置。",
    )
}

impl Desktop {
    fn session(&mut self, q: &Request) -> Result<Value> {
        let running = self
            .running
            .as_mut()
            .filter(|p| p.ticket == q.ticket)
            .ok_or("终端会话已结束")?;
        if q.op != "poll" {
            running.control(q)?;
            return Ok(Value::Null);
        }
        let (bytes, status) = running.poll();
        let Some(result) = status else {
            return Ok(json!({"bytes":bytes}));
        };
        let done = self.running.take().unwrap();
        let code = match result {
            Ok(code) => code,
            Err(e) => {
                if let Some(entry) = self.entry.take() {
                    entry.finish(&self.data, "failed", None, &Value::Null);
                }
                return Err(e);
            }
        };
        let diagnostic = if code != 0 && code != 130 && !done.manual {
            let context = Request {
                action: done.action.clone(),
                ..Default::default()
            };
            error::response(done.failure(code), &context, &self.data)["diagnostic"].clone()
        } else {
            Value::Null
        };
        let changes = done.fetch.map(|snapshot| snapshot.changes().ok());
        let status = match code {
            0 => "success",
            130 => "stopped",
            _ => "failed",
        };
        let saved = self
            .entry
            .take()
            .is_some_and(|e| e.finish(&self.data, status, Some(code), &diagnostic));
        Ok(
            json!({"bytes":bytes,"code":code,"diagnostic":diagnostic,"changes":changes,"saved":saved}),
        )
    }

    fn handle(&mut self, q: &Request) -> Result<Value> {
        let saved = self.data.join("git-path.txt");
        if matches!(q.op.as_str(), "input" | "resize" | "stop" | "poll") {
            return self.session(q);
        }
        if self.running.is_some() {
            return Err("请先结束当前命令。".into());
        }
        match q.op.as_str() {
            "detectGit" => {
                let preferred = PathBuf::from(fs::read_to_string(saved).unwrap_or_default().trim());
                self.candidate = process::detect(&preferred);
                let remembered = self
                    .candidate
                    .as_ref()
                    .is_some_and(|i| i.supported && i.file == preferred);
                return Ok(json!({"info":self.candidate,"remembered":remembered}));
            }
            "chooseGit" => {
                let Some(file) = rfd::FileDialog::new()
                    .set_title("选择可信的 git.exe")
                    .add_filter("Git", &["exe"])
                    .pick_file()
                else {
                    return Ok(Value::Null);
                };
                let info =
                    process::probe(file).ok_or("所选文件不是可用的 git.exe，请检查文件和版本。")?;
                self.candidate = Some(info);
                return Ok(json!(self.candidate));
            }
            "installGit" => {
                open_web("https://git-scm.com/install/windows")?;
                return Ok(json!(true));
            }
            "useGit" => {
                let git = self
                    .candidate
                    .as_ref()
                    .filter(|i| i.supported)
                    .ok_or("请先检测 Git。")?;
                fs::write(saved, git.file.to_string_lossy().as_bytes())?;
                self.git = Some(git.file.clone());
                return Ok(json!(true));
            }
            "browse" => {
                return Ok(json!(rfd::FileDialog::new()
                    .set_title("选择本地项目")
                    .pick_folder()
                    .unwrap_or_default()))
            }
            "releasePage" => {
                open_web("https://github.com/EBXXIV8319/gitloom/releases")?;
                return Ok(Value::Null);
            }
            "backgroundStatus" => {
                let Some(fetch) = self.background.as_mut() else {
                    return Ok(json!("idle"));
                };
                let status = fetch.status(q.mode == "stop")?;
                if status != "running" {
                    self.background = None;
                }
                return Ok(json!(status));
            }
            "logs" => return Ok(json!(error::list(&self.data))),
            "logFolder" => {
                open_folder(self.data.join("Logs"))?;
                return Ok(json!(true));
            }
            "copyLog" | "copy" => {
                let text = if q.op == "copyLog" {
                    q.text.chars().take(12000).collect::<String>()
                } else if repo::valid_id(&q.id) {
                    q.id.clone()
                } else {
                    return Err("提交哈希无效".into());
                };
                clipboard_win::set_clipboard_string(&text).map_err(|_| "无法访问剪贴板")?;
                return Ok(json!(true));
            }
            _ => {}
        }
        let exe = self.git.as_ref().ok_or("请先选择可用的 Git。")?;
        let last = self.data.join("last-repo.json");
        if q.op == "resume" {
            let value = fs::read(last)
                .ok()
                .and_then(|s| serde_json::from_slice::<String>(&s).ok());
            return Ok(json!(value));
        }
        if matches!(q.op.as_str(), "open" | "demo") {
            let repo = if q.op == "demo" {
                practice::open(&self.data, exe, &q.mode)?
            } else {
                Repo::open(exe, &q.cwd, false)?
            };
            if q.restoring && q.op == "open" && repo.root != q.cwd {
                return Err("上次打开的目录已不再是独立仓库。".into());
            }
            let result = repo.snapshot(q)?;
            let path = if q.op == "demo" {
                String::new()
            } else {
                repo.root.to_string_lossy().into_owned()
            };
            if !q.restoring {
                fs::write(last, serde_json::to_vec(&path).unwrap())?;
            }
            self.pending = None;
            self.watch = runtime::Watch::open(&repo.root);
            self.background = None;
            self.pages = None;
            self.current = Some(repo.root);
            return Ok(result);
        }
        // No implicit practice repository: allow only the project chooser before opening a workspace.
        let root = match &self.current {
            Some(path) if path == &q.cwd => path.clone(),
            None if q.cwd.as_os_str().is_empty()
                && (matches!(q.op.as_str(), "cancel" | "execute" | "accounts")
                    || q.op == "prepare"
                        && (q.action == "init"
                            || q.action == "connection"
                                && matches!(q.tool.as_str(), "clone" | "test"))) =>
            {
                self.data.clone()
            }
            _ => return Err("请重新打开仓库".into()),
        };
        let repo = Repo {
            exe: exe.clone(),
            root,
        };
        match q.op.as_str() {
            "lesson" => Ok(json!(
                practice::progress(&self.data, &repo).unwrap_or("unsafe")
            )),
            "journal" => Ok(
                json!({"key":journal::key(&repo),"rows":journal::list(&self.data),"points":repo.points()?,"logs":error::list(&self.data)}),
            ),
            "accounts" => repo.accounts(q),
            "collaboration" => repo.collaboration(q),
            "pulls" => repo.pulls(q),
            "remotes" => repo.remote_info(),
            "access" => repo.access(q),
            "accountApi" => repo.account_api(q),
            "prepare" => {
                self.pending = None;
                if q.guided {
                    practice::verify(&self.data, &repo)?;
                }
                accounts::reject_secrets(q)?;
                let mut repo = repo;
                if q.action == "init" {
                    let directory = PathBuf::from(&q.name);
                    if !directory.is_absolute() || !directory.is_dir() {
                        return Err("请选择已存在的文件夹。".into());
                    }
                    repo.root = dunce::canonicalize(directory)?;
                }
                let stale = if q.action == "fetch" && q.prune {
                    repo.validate(q)?;
                    repo.preview_prune(&q.remote)?
                } else {
                    Vec::new()
                };
                self.serial += 1;
                let patch =
                    if q.action == "patch" || (q.action == "init" && !q.templates.is_empty()) {
                        Some(repo.prepare_patch(q)?)
                    } else {
                        None
                    };
                let commands = if let Some(p) = &patch {
                    let mut commands = p.commands(q);
                    if q.action == "init" {
                        commands.insert(0, terminal::commands(q)?.remove(0));
                    }
                    commands
                } else if q.action == "collab" {
                    repo.collab_commands(q)?
                } else if q.action == "connection" {
                    repo.connection(q)?
                } else if q.action == "tool" {
                    repo.tool(q)?
                } else {
                    terminal::commands(q)?
                };
                let plan = terminal::Plan {
                    point: journal::point(&repo, q, &commands)?,
                    guard: repo.guard(q)?,
                    patch,
                    stale,
                    commands,
                    request: q.clone(),
                    repo,
                    ticket: self.serial,
                };
                let preview = plan.preview();
                self.pending = Some(plan);
                Ok(preview)
            }
            "cancel" => {
                if self.pending.as_ref().is_some_and(|p| p.ticket == q.ticket) {
                    self.pending = None
                }
                Ok(Value::Null)
            }
            "execute" => {
                let mut plan = self
                    .pending
                    .take()
                    .filter(|p| p.ticket == q.ticket && p.repo.exe == *exe)
                    .ok_or("预览已过期，请重新确认命令。")?;
                if plan.request.guided {
                    practice::verify(&self.data, &plan.repo)?;
                }
                if !q.checkpoint {
                    plan.point = None;
                }
                let entry = journal::Entry::start(&plan);
                let _ = entry.save(&self.data);
                match plan.start(terminal::size(q)) {
                    Ok(running) => {
                        self.running = Some(running);
                        self.entry = Some(entry);
                    }
                    Err(e) => {
                        entry.finish(&self.data, "blocked", None, &Value::Null);
                        return Err(e);
                    }
                }
                Ok(Value::Null)
            }
            "catalog" => {
                let list = repo.run(&["--list-cmds=main,others,alias"])?;
                Ok(json!(list.lines().collect::<Vec<_>>()))
            }
            "changed" => Ok(json!(self
                .watch
                .as_ref()
                .is_some_and(runtime::Watch::changed))),
            "backgroundFetch" => {
                repo::check(
                    self.background.is_none() && self.pending.is_none(),
                    "操作尚未完成。",
                )?;
                self.background = Some(runtime::Fetch::start(&repo)?);
                Ok(json!("running"))
            }
            "state" => repo.snapshot(q),
            "syncInfo" => repo.sync_info(q),
            "inspect" => repo.inspect(q),
            "editConflict" => repo.edit_conflict(q),
            "inspectConflict" => repo.inspect_conflict(q),
            "conflictView" => repo.conflict_view(q),
            "comparison" => repo.comparison(q),
            "files" => repo.files(&q.id),
            "diff" => {
                self.pages = None;
                self.serial += 1;
                let pages = runtime::Pages::new(repo.diff(q)?, self.serial);
                let result = pages.page(0)?;
                if result["pages"] != 1 {
                    self.pages = Some(pages)
                }
                Ok(result)
            }
            "diffPage" => self
                .pages
                .as_ref()
                .filter(|p| p.ticket == q.ticket)
                .ok_or("差异页已失效")?
                .page(q.slot.unwrap_or_default()),
            "change" if q.action == "previewDelete" => repo.validate(q),
            _ => Err("未知操作".into()),
        }
    }
}

type Session = Arc<Mutex<Desktop>>;

// Run blocking Git and native dialogs outside WebView2's UI thread. Serialize index writes.
#[tauri::command]
async fn repository(
    payload: Request,
    state: tauri::State<'_, Session>,
) -> std::result::Result<Value, String> {
    let session = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut app = session.lock().unwrap_or_else(|e| e.into_inner());
        match app.handle(&payload) {
            Ok(value) => json!({"data":value}),
            Err(e)
                if matches!(
                    payload.op.as_str(),
                    "accountApi" | "accounts" | "remotes" | "pulls"
                ) || payload.action == "connection"
                    || accounts::reject_secrets(&payload).is_err() =>
            {
                json!({"error":e.message})
            }
            Err(e) => error::response(e, &payload, &app.data),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

fn start() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let data = env::current_exe()?
        .parent()
        .ok_or("找不到程序目录")?
        .join("Data");
    fs::create_dir_all(data.join("Logs"))?;
    let profile = data.join("WebView2");
    fs::create_dir_all(&profile)?;
    let session: Session = Arc::new(Mutex::new(Desktop {
        data,
        ..Default::default()
    }));
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }))
        .manage(session)
        .invoke_handler(tauri::generate_handler![
            repository,
            runtime::latest_release
        ])
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("GitLoom")
                .inner_size(1360., 860.)
                .min_inner_size(850., 580.)
                .center()
                .data_directory(profile)
                .on_navigation(|url| {
                    matches!(url.scheme(), "http" | "https")
                        && url.host_str() == Some("tauri.localhost")
                })
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .on_document_title_changed(|window, title| {
                    let _ = window.set_title(&title);
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())?;
    Ok(())
}

fn main() {
    if tauri::webview_version().is_err() {
        let choice=rfd::MessageDialog::new().set_title("GitLoom")
            .set_description("未检测到 Microsoft Edge WebView2 运行时。是否打开微软官方下载页面？安装完成后请重新启动 GitLoom。")
            .set_buttons(rfd::MessageButtons::YesNo).show();
        if choice == rfd::MessageDialogResult::Yes {
            let _ = open_web("https://developer.microsoft.com/microsoft-edge/webview2/");
        }
        return;
    }
    if let Err(e) = start() {
        rfd::MessageDialog::new()
            .set_title("GitLoom")
            .set_level(rfd::MessageLevel::Error)
            .set_description(format!("启动失败，请检查程序所在目录是否可写。\n{e}"))
            .show();
    }
}
