use crate::{
    error::{Error, Result},
    fetch::FetchSnapshot,
    process::Repo,
    Request,
};
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    sync::mpsc::{self, Receiver, Sender, SyncSender, TryRecvError},
    thread,
    time::Duration,
};

pub type Commands = Vec<Vec<String>>;

pub fn commands(q: &Request) -> Result<Commands> {
    let name = &q.name;
    let msg = q.message.trim();
    let local = if q.action == "push" && !name.is_empty() {
        name
    } else {
        &q.branch
    };
    let r = format!("refs/heads/{local}");
    let destination = if q.source.is_empty() { &r } else { &q.source };
    let dest = format!("{r}:{destination}");
    let branch = format!("refs/heads/{name}");
    let literal = "--literal-pathspecs";
    let args: Vec<Vec<&str>> = match q.action.as_str() {
        "manual" => {
            if q.text.contains(['\r', '\n', '\0']) {
                return Err("每次只能输入一条 Git 命令。".into());
            }
            let mut parts = shell_words::split(q.text.trim()).map_err(|_| "命令的引号未闭合。")?;
            if parts.first().is_none_or(|s| !s.eq_ignore_ascii_case("git")) {
                return Err("请以 git 开头，例如 git status。".into());
            }
            parts.remove(0);
            if parts.is_empty() {
                return Err("请填写 Git 子命令。".into());
            }
            return Ok(vec![parts]);
        }
        "refresh" => vec![vec!["status", "--short", "--branch"]],
        "removePoint" => vec![vec!["update-ref", "-d", name, &q.id]],
        "init" => vec![vec!["init", "-b", "main"]],
        "stage" => vec![vec![literal, "add", "--", name]],
        "stageGroup" => vec![vec![literal, "add", "-A", "--", name]],
        "unstage" if q.head.is_empty() => vec![vec![literal, "rm", "--cached", "--", name]],
        "unstageGroup" if q.head.is_empty() => {
            vec![vec![literal, "rm", "-r", "--cached", "--", name]]
        }
        "unstage" | "unstageGroup" => vec![vec![literal, "restore", "--staged", "--", name]],
        "commit" => vec![vec!["commit", "-m", msg]],
        "identity" if q.mode == "global" => vec![
            vec!["config", "--global", "user.name", name.trim()],
            vec!["config", "--global", "user.email", q.email.trim()],
        ],
        "identity" => vec![
            vec!["config", "--local", "user.name", name.trim()],
            vec!["config", "--local", "user.email", q.email.trim()],
        ],
        "create" => vec![vec!["switch", "-c", name]],
        "createFrom" => vec![vec![
            "switch",
            if q.track { "--track" } else { "--no-track" },
            "-c",
            name,
            &q.source,
        ]],
        "setUpstream" => vec![vec!["branch", "--set-upstream-to", &q.source, "--", name]],
        "unsetUpstream" => vec![vec!["branch", "--unset-upstream", "--", name]],
        "tracking" => vec![vec!["--no-pager", "branch", "-vv"]],
        "switch" => vec![vec!["switch", "--no-guess", name]],
        "merge" => vec![vec!["merge", "--ff-only", &branch]],
        "deleteBranch" => vec![vec!["branch", "-d", "--", name]],
        "forceDeleteBranch" => vec![vec!["branch", "-D", "--", name]],
        "stash" => {
            let mut line = vec!["stash", "push"];
            if !q.tracked_only {
                line.push("-u");
            }
            line.extend(["-m", if msg.is_empty() { "GitLoom" } else { msg }]);
            vec![line]
        }
        "apply" | "pop" | "dropStash" | "stashBranch" => {
            let slot = q.slot.ok_or("请选择贮藏。")?;
            let mut line = vec!["stash".to_string()];
            match q.action.as_str() {
                "dropStash" => line.push("drop".into()),
                "stashBranch" => line.extend(["branch".into(), name.clone()]),
                _ => {
                    line.push(q.action.clone());
                    if q.restore_index {
                        line.push("--index".into())
                    }
                }
            }
            line.push(format!("stash@{{{slot}}}"));
            return Ok(vec![line]);
        }
        "clearStashes" => vec![vec!["stash", "clear"]],
        "fetch" if q.prune => vec![vec![
            "fetch",
            "--prune",
            "--no-prune-tags",
            "--no-recurse-submodules",
            &q.remote,
        ]],
        "fetch" => vec![vec!["fetch", "--no-prune", &q.remote]],
        "push" if q.track => vec![vec!["push", "-u", &q.remote, &dest]],
        "push" => vec![vec!["push", &q.remote, &dest]],
        "resolve" => vec![vec![literal, "add", "-A", "--", name]],
        "resolution" => match q.mode.as_str() {
            "edit" => vec![vec![literal, "add", "--", name]],
            "ours" | "theirs" => vec![
                vec![
                    literal,
                    "checkout",
                    if q.mode == "ours" {
                        "--ours"
                    } else {
                        "--theirs"
                    },
                    "--",
                    name,
                ],
                vec![literal, "add", "--", name],
            ],
            "delete" => vec![vec![literal, "rm", "-f", "--", name]],
            "external" => vec![vec![literal, "mergetool", "--no-prompt", "--", name]],
            _ => return Err("未知的冲突处理方式。".into()),
        },
        "continueOp" | "abortOp" => {
            if !matches!(
                q.operation.as_str(),
                "merge" | "rebase" | "cherry-pick" | "revert"
            ) {
                return Err("当前没有可继续或中止的操作。".into());
            }
            if q.action == "abortOp" {
                vec![vec![&q.operation, "--abort"]]
            } else {
                vec![vec!["-c", "core.editor=true", &q.operation, "--continue"]]
            }
        }
        "pull" => vec![vec!["pull", "--ff-only", &q.remote, destination]],
        _ => return Err("未知操作".into()),
    };
    Ok(args
        .into_iter()
        .map(|line| line.into_iter().map(str::to_owned).collect())
        .collect())
}

pub struct Plan {
    pub sync: Value,
    pub stage: Option<crate::repo::StageScope>,
    pub point: Option<crate::journal::Point>,
    pub guard: Option<String>,
    pub patch: Option<crate::patch::Patch>,
    pub stale: Vec<String>,
    pub request: Request,
    pub commands: Commands,
    pub repo: Repo,
    pub ticket: u64,
}

impl Plan {
    pub fn preview(&self) -> Value {
        let lines: Vec<_> = self
            .commands
            .iter()
            .map(|args| format!("git {}", shell_words::join(args)))
            .collect();
        let point = self
            .point
            .as_ref()
            .map(|p| json!({"id":p.id,"command":format!("git {}",shell_words::join(p.command()))}));
        json!({"ticket":self.ticket,"lines":lines,"args":self.commands,"point":point,"cwd":self.repo.root,"stale":self.stale,"patch":self.patch.as_ref().map(|p| &p.body),"paths":self.stage.as_ref().map(|s|s.names()),"sync":self.sync})
    }
    pub fn start(mut self, size: PtySize) -> Result<Running> {
        if self.guard != self.repo.guard(&self.request)? {
            return Err("文件内容或远程地址已变化，请重新预览。".into());
        }
        if let Some(patch) = &self.patch {
            patch.verify(&self.repo, &self.request)?;
        }
        if self.request.action == "init" {
            match self.repo.run(&["rev-parse", "--git-dir"]) {
                Ok(_) => return Err("该目录已属于一个 Git 仓库，请直接打开。".into()),
                Err(e) if e.message.contains("not a git repository") => {}
                Err(e) => return Err(e),
            }
        } else {
            if let Some(scope) = &self.stage {
                scope.verify(&self.repo, &self.request)?;
            }
            self.repo.validate(&self.request)?;
            if self.sync != self.repo.sync_preview(&self.request)? {
                return Err("同步目标或跟踪记录已变化，请重新预览。".into());
            }
            if self.request.action == "collab"
                && self.repo.collab_commands(&self.request)? != self.commands
            {
                return Err("目标已改变，请重新预览。".into());
            }
            if self.request.action == "connection"
                && self.repo.connection(&self.request)? != self.commands
            {
                return Err("连接设置已变化，请重新确认。".into());
            }
            if self.request.action == "tool" && self.repo.tool(&self.request)? != self.commands {
                return Err("操作目标发生变化，请重新预览。".into());
            }
        }
        if let Some(point) = &self.point {
            point.verify(&self.repo)?;
            self.commands.insert(0, point.command());
        }
        let fetch = if self.request.action == "fetch" {
            let remote = &self.request.remote;
            if self.request.prune && self.repo.preview_prune(remote)? != self.stale {
                return Err("待清理的远程分支已变化，请重新预览抓取。".into());
            }
            Some(FetchSnapshot::capture(&self.repo, remote)?)
        } else {
            None
        };
        let (input, control) = mpsc::channel();
        if self.request.action == "resolution" && self.request.mode == "edit" {
            self.repo.write_resolution(&self.request)?;
        }
        let (output, events) = mpsc::sync_channel(64);
        let manual = self.request.action == "manual"
            || (self.request.action == "connection"
                && matches!(self.request.tool.as_str(), "login" | "logout"));
        let verb = self
            .commands
            .first()
            .and_then(|a| a.iter().find(|s| !s.starts_with('-')))
            .cloned()
            .unwrap_or_else(|| "git".into());
        let context = Request {
            action: self.request.action.clone(),
            cwd: self.repo.root.clone(),
            name: self.request.name.clone(),
            remote: self.request.remote.clone(),
            branch: self.request.branch.clone(),
            source: self.request.source.clone(),
            ..Default::default()
        };
        thread::spawn(move || {
            let _patch = self.patch;
            let result =
                execute(&self.repo, self.commands, size, &control, &output).and_then(|code| {
                    if let (0, Some(scope)) = (code, self.stage) {
                        scope.confirm(&self.repo, &self.request)?;
                    }
                    Ok(code)
                });
            let _ = output.send(Event::Exit(result));
        });
        Ok(Running {
            fetch,
            input,
            events,
            context,
            manual,
            verb,
            ticket: self.ticket,
            tail: Vec::new(),
        })
    }
}

pub fn size(q: &Request) -> PtySize {
    PtySize {
        rows: q.rows.clamp(5, 200),
        cols: q.cols.clamp(30, 400),
        pixel_width: 0,
        pixel_height: 0,
    }
}
enum Control {
    Input(String),
    Resize(PtySize),
    Stop,
}
enum Event {
    Bytes(Vec<u8>),
    Exit(Result<u32>),
}
pub struct Running {
    pub fetch: Option<FetchSnapshot>,
    input: Sender<Control>,
    events: Receiver<Event>,
    pub context: Request,
    pub manual: bool,
    verb: String,
    pub ticket: u64,
    tail: Vec<u8>,
}

impl Running {
    pub fn control(&self, q: &Request) -> Result<()> {
        let event = match q.op.as_str() {
            "input" => Control::Input(q.text.clone()),
            "resize" => Control::Resize(size(q)),
            "stop" => Control::Stop,
            _ => return Err("不支持的终端操作".into()),
        };
        let _ = self.input.send(event);
        Ok(())
    }

    pub fn poll(&mut self) -> (Vec<u8>, Option<Result<u32>>) {
        let mut data = Vec::new();
        let mut exit = None;
        while data.len() < 65536 {
            match self.events.try_recv() {
                Ok(Event::Bytes(chunk)) => data.extend(chunk),
                Ok(Event::Exit(status)) => {
                    exit = Some(status);
                    break;
                }
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => {
                    exit = Some(Err("终端已断开。".into()));
                    break;
                }
            }
        }
        if !self.manual {
            self.tail.extend(&data);
            self.tail.drain(..self.tail.len().saturating_sub(16000));
        }
        (data, exit)
    }
    pub fn failure(&self, code: u32) -> Error {
        Error::git(&self.verb, code, &String::from_utf8_lossy(&self.tail))
    }
}

fn terminal_error(e: impl std::fmt::Display) -> Error {
    Error::git("git", "PTY", &e.to_string())
}

fn execute(
    repo: &Repo,
    commands: Commands,
    mut size: PtySize,
    control: &Receiver<Control>,
    output: &SyncSender<Event>,
) -> Result<u32> {
    for args in commands {
        let pair = native_pty_system().openpty(size).map_err(terminal_error)?;
        let mut cmd = CommandBuilder::new(&repo.exe);
        cmd.cwd(&repo.root);
        cmd.args(args);
        cmd.env("TERM", "xterm-256color");
        let mut reader = pair.master.try_clone_reader().map_err(terminal_error)?;
        let mut writer = pair.master.take_writer().map_err(terminal_error)?;
        let mut child = pair.slave.spawn_command(cmd).map_err(terminal_error)?;
        drop(pair.slave);
        // ConPTY must be drained concurrently, including while its console closes.
        let tx = output.clone();
        let reader_thread = thread::spawn(move || {
            let mut buf = [0; 8192];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 || tx.send(Event::Bytes(buf[..n].to_vec())).is_err() {
                    break;
                }
            }
        });
        let code = loop {
            if let Some(status) = child.try_wait()? {
                break status.exit_code();
            }
            match control.recv_timeout(Duration::from_millis(20)) {
                Ok(Control::Input(s)) => {
                    let _ = writer.write_all(s.as_bytes());
                    let _ = writer.flush();
                }
                Ok(Control::Resize(new)) => {
                    size = new;
                    let _ = pair.master.resize(new);
                }
                Ok(Control::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break 130;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        };
        drop(writer);
        drop(pair.master);
        let _ = reader_thread.join();
        if code != 0 {
            return Ok(code);
        }
    }
    Ok(0)
}
