use crate::error::{Error, Result};
use serde::Serialize;
use std::{
    env, fs,
    io::{self, Read},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};
use wait_timeout::ChildExt;

const MAX: usize = 12 * 1024 * 1024;
const NO_WINDOW: u32 = 0x08000000;

#[derive(Clone, Serialize)]
pub struct Installation {
    pub file: PathBuf,
    pub version: String,
    pub supported: bool,
}

const DIFF_MAX: usize = 64 * 1024 * 1024;
fn read_pipe(pipe: impl Read, limit: usize) -> io::Result<Vec<u8>> {
    let mut buf = Vec::new();
    pipe.take((limit + 1) as u64).read_to_end(&mut buf)?;
    Ok(buf)
}

fn output(cmd: Command, verb: &str, timeout: u64) -> Result<String> {
    Ok(String::from_utf8_lossy(&output_bytes(cmd, verb, timeout)?).into_owned())
}

fn output_bytes(mut cmd: Command, verb: &str, timeout: u64) -> Result<Vec<u8>> {
    let mut child = cmd
        .creation_flags(NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    // Drain both streams while waiting, including for large diffs and remote hooks.
    let limit = if matches!(verb, "diff" | "diff-tree") {
        DIFF_MAX
    } else {
        MAX
    };
    let out = thread::spawn(move || read_pipe(stdout, limit));
    let err = thread::spawn(move || read_pipe(stderr, MAX));
    let Some(status) = child.wait_timeout(Duration::from_secs(timeout))? else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(Error::git(verb, "TIMEOUT", "Git 操作超时"));
    };
    let stdout = out.join().map_err(|_| "无法读取 Git 输出")??;
    let stderr = err.join().map_err(|_| "无法读取 Git 错误信息")??;
    if stdout.len() > limit || stderr.len() > MAX {
        return Err("内容超出预览上限，请使用其他编辑器查看。".into());
    }
    if !status.success() {
        let msg = String::from_utf8_lossy(&stderr);
        let msg = if msg.trim().is_empty() {
            "Git 未返回错误文本"
        } else {
            msg.trim()
        };
        return Err(Error::git(verb, status.code().unwrap_or(-1), msg));
    }
    Ok(stdout)
}

pub fn probe(file: PathBuf) -> Option<Installation> {
    if !file.is_absolute() || !file.file_name()?.eq_ignore_ascii_case("git.exe") || !file.is_file()
    {
        return None;
    }
    let mut cmd = Command::new(&file);
    cmd.arg("--version").current_dir(file.parent()?);
    let raw = output(cmd, "--version", 4).ok()?;
    let version = raw.trim().strip_prefix("git version ")?;
    let mut parts = version.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next()?.parse::<u32>().ok()?;
    parts.next()?;
    Some(Installation {
        file,
        version: version.to_owned(),
        supported: (major, minor) >= (2, 28),
    })
}

pub fn detect(preferred: &Path) -> Option<Installation> {
    let mut candidates = vec![preferred.to_owned()];
    candidates.extend(
        env::split_paths(&env::var_os("PATH").unwrap_or_default()).map(|d| d.join("git.exe")),
    );
    for key in [
        "ProgramFiles",
        "ProgramW6432",
        "ProgramFiles(x86)",
        "LOCALAPPDATA",
    ] {
        if let Some(dir) = env::var_os(key) {
            let mut dir = PathBuf::from(dir);
            if key == "LOCALAPPDATA" {
                dir.push("Programs");
            }
            candidates.push(dir.join("Git/cmd/git.exe"));
        }
    }
    let mut old = None;
    for file in candidates {
        if let Some(info) = probe(file) {
            if info.supported {
                return Some(info);
            }
            old = Some(info);
        }
    }
    old
}

#[derive(Clone)]
pub struct Repo {
    pub exe: PathBuf,
    pub root: PathBuf,
}

impl Repo {
    pub fn blob(&self, id: &str) -> Result<Vec<u8>> {
        let mut cmd = Command::new(&self.exe);
        cmd.current_dir(&self.root).args(["cat-file", "blob", id]);
        output_bytes(cmd, "cat-file", 30)
    }

    pub fn open(exe: &Path, path: &Path, init: bool) -> Result<Self> {
        if !path.is_absolute() || !path.is_dir() {
            return Err("请选择已存在的文件夹，或输入完整路径。".into());
        }
        let mut repo = Self {
            exe: exe.to_owned(),
            root: dunce::canonicalize(path)?,
        };
        if init {
            match repo.run(&["rev-parse", "--git-dir"]) {
                Ok(_) => return Err("该目录已经属于一个 Git 仓库，请直接打开。".into()),
                Err(e) if e.message.contains("not a git repository") => {}
                Err(e) => return Err(e),
            }
            repo.run(&["init", "-b", "main"])?;
        }
        let top = repo.run(&["rev-parse", "--show-toplevel"]).map_err(|e| {
            if e.message.contains("not a git repository") {
                "这里不是 Git 仓库。新项目请先初始化。".into()
            } else {
                e
            }
        })?;
        repo.root = dunce::canonicalize(top.trim_end())?;
        Ok(repo)
    }
    pub fn run(&self, args: &[&str]) -> Result<String> {
        self.with_env(args, &[])
    }
    pub fn with_env(&self, args: &[&str], envs: &[(&str, &str)]) -> Result<String> {
        let mut cmd = Command::new(&self.exe);
        cmd.current_dir(&self.root)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_PAGER", "cat")
            .env("LC_ALL", "C")
            .envs(envs.iter().copied());
        // Limit literal mode to explicit pathspecs: stash runs its own Git commands.
        if args.contains(&"--") && args.last() != Some(&"--") {
            cmd.arg("--literal-pathspecs");
        }
        cmd.args(["-c", "color.ui=false"]).args(args);
        output(cmd, args[0], 90)
    }
    pub fn new_file(&self, name: &str) -> Result<String> {
        let path = self.root.join(name);
        if dunce::canonicalize(&path)? != path || !path.is_file() {
            return Err("无法预览链接或子仓库".into());
        }
        if fs::metadata(&path)?.len() > DIFF_MAX as u64 {
            return Err("新文件过大，暂不预览".into());
        }
        let bytes = fs::read(path)?;
        if bytes.contains(&0) {
            return Ok("Binary files differ".into());
        }
        if bytes.is_empty() {
            return Ok(String::new());
        }
        let text = String::from_utf8_lossy(&bytes);
        Ok(format!(
            "@@ -0,0 +1 @@\n+{}",
            text.strip_suffix('\n')
                .unwrap_or(&text)
                .replace('\n', "\n+")
        ))
    }
}
