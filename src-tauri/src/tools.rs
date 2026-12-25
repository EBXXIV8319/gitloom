use crate::{
    error::Result,
    process::Repo,
    repo::{check, valid_id, valid_path},
    terminal::Commands,
    Request,
};
use serde_json::{json, Value};
use std::{env, fs, path::PathBuf, process::Command};

impl Repo {
    pub fn guard(&self, q: &Request) -> Result<Option<String>> {
        use sha2::{Digest, Sha256};
        let mut hash = Sha256::new();
        match q.tool.as_str() {
            "route" | "checkoutPr" | "subInit" | "subUpdate" | "lfsTrack" | "lfsUntrack"
            | "lfsInstall" => {
                hash.update(self.run(&["config", "--local", "-z", "--list"])?);
                for path in [".gitmodules", ".gitattributes"] {
                    let path = self.root.join(path);
                    if path.is_file() && !path.is_symlink() {
                        std::io::copy(&mut fs::File::open(path)?, &mut hash)?;
                    }
                    hash.update([0]);
                }
            }
            "editRemote" | "removeRemote" => {
                if q.remote.starts_with('-')
                    || !self.run(&["remote"])?.lines().any(|r| r == q.remote)
                {
                    return Err("远程仓库不存在。".into());
                }
                for field in ["url", "pushurl"] {
                    hash.update(
                        self.run(&[
                            "config",
                            "--local",
                            "--get-all",
                            &format!("remote.{}.{field}", q.remote),
                        ])
                        .unwrap_or_default(),
                    );
                    hash.update([0]);
                }
            }
            "deleteRemote" | "deleteRemoteTag" | "pushTag" => {
                hash.update(self.run(&["remote", "get-url", "--push", "--all", &q.remote])?)
            }
            "remove" | "discard" | "stashPath" | "reset" => {
                let path = if q.tool == "reset" { "." } else { &q.name };
                let changes = self.run(&[
                    "status",
                    "--porcelain=v1",
                    "--no-renames",
                    "-z",
                    "-uall",
                    "--",
                    path,
                ])?;
                hash.update(changes.as_bytes());
                for line in changes.split_terminator('\0') {
                    let file = self.root.join(line.get(3..).ok_or("文件状态无效")?);
                    if file.is_symlink() {
                        return Err("链接文件请在终端单独核对。".into());
                    }
                    if file.is_file() {
                        std::io::copy(&mut fs::File::open(file)?, &mut hash)?;
                    }
                }
            }
            _ => return Ok(None),
        }
        Ok(Some(format!("{:x}", hash.finalize())))
    }
    fn file_path(&self, name: &str) -> Result<PathBuf> {
        check(valid_path(name), "请选择仓库内的路径。")?;
        let path = dunce::canonicalize(self.root.join(name))?;
        check(
            path.starts_with(&self.root) && !path.starts_with(self.root.join(".git")),
            "无法打开仓库外的文件。",
        )?;
        Ok(path)
    }
    pub fn published(&self, id: &str) -> Result<Vec<String>> {
        check(valid_id(id), "提交哈希无效")?;
        let refs = self.run(&[
            "for-each-ref",
            "--contains",
            id,
            "--format=%(refname)",
            "refs/remotes/",
        ])?;
        let names = self.run(&["remote"])?;
        let mut found = Vec::new();
        for reference in refs.lines().filter_map(|r| r.strip_prefix("refs/remotes/")) {
            if let Some(name) = names
                .lines()
                .filter(|n| {
                    reference
                        .strip_prefix(n)
                        .is_some_and(|s| s.starts_with('/'))
                })
                .max_by_key(|s| s.len())
            {
                if !found.iter().any(|n| n == name) {
                    found.push(name.to_owned());
                }
            }
        }
        // Resolve each remote once, even when hundreds of branches contain this commit.
        found.retain(|name| self.remote_slug(name).is_ok());
        found.sort_by_key(|v| v != "origin");
        Ok(found)
    }
    pub fn inspect(&self, q: &Request) -> Result<Value> {
        let n = q.name.as_str();
        let id = &q.id;
        if !id.is_empty() {
            check(valid_id(id), "提交哈希无效")?;
        }
        match q.tool.as_str() {
            "reflog" => {
                let raw = self.run(&[
                    "reflog",
                    "show",
                    "-n",
                    "300",
                    "--format=%H%x09%gd%x09%gs",
                    "HEAD",
                ])?;
                Ok(json!(raw
                    .lines()
                    .filter_map(|line| {
                        let mut f = line.splitn(3, '\t');
                        let (id, label, msg) = (f.next()?, f.next()?, f.next()?);
                        Some(json!({"id":id,"label":label,"message":msg}))
                    })
                    .collect::<Vec<_>>()))
            }
            "message" => Ok(json!(self
                .run(&["log", "-1", "--format=%B", id])?
                .trim_end())),
            "published" => Ok(json!(!self
                .run(&[
                    "for-each-ref",
                    "--count=1",
                    "--contains",
                    id,
                    "refs/remotes"
                ])?
                .is_empty())),
            "ignore" => {
                let path = self.root.join(".gitignore");
                check(!path.is_symlink(), "不支持链接文件")?;
                Ok(json!(if path.try_exists()? {
                    fs::read_to_string(path)?
                } else {
                    String::new()
                }))
            }
            "savePath" => {
                let file = rfd::FileDialog::new().set_file_name(n).save_file();
                Ok(json!(file))
            }
            "githubRemotes" => Ok(json!(self.published(id)?)),
            "github" => {
                let remote = if q.remote.is_empty() {
                    "origin"
                } else {
                    &q.remote
                };
                let slug = self.remote_slug(remote)?;
                if let Some(commit) = q.text.strip_prefix("/commit/") {
                    check(
                        self.published(commit)?.iter().any(|n| n == remote),
                        "此提交不在该远程跟踪记录中，请先推送或抓取。",
                    )?;
                }
                check(
                    [
                        "/commit/",
                        "/tree/",
                        "/compare/",
                        "/pulls?",
                        "/releases/new?",
                    ]
                    .iter()
                    .any(|s| q.text.starts_with(s))
                        && !q.text.contains(['\r', '\n', '"', '\\']),
                    "无效的 GitHub 链接",
                )?;
                crate::open_web(&format!("https://github.com/{slug}{}", q.text))?;
                Ok(Value::Null)
            }
            "edit" | "code" | "reveal" => {
                let path = self.file_path(n)?;
                let sys = PathBuf::from(env::var_os("WINDIR").ok_or("未找到 Windows")?);
                if q.tool == "reveal" {
                    Command::new(sys.join("explorer.exe"))
                        .arg("/select,")
                        .arg(path)
                        .spawn()?;
                } else if q.tool == "code" {
                    let code = [
                        ("LOCALAPPDATA", "Programs/Microsoft VS Code/Code.exe"),
                        ("ProgramFiles", "Microsoft VS Code/Code.exe"),
                    ]
                    .iter()
                    .filter_map(|(var, p)| env::var_os(var).map(|root| PathBuf::from(root).join(p)))
                    .find(|p| p.is_file())
                    .ok_or("未在默认位置找到 VS Code。")?;
                    let mut cmd = Command::new(code);
                    if let Some(line) = q.slot {
                        cmd.arg("--goto").arg(format!("{}:{line}", path.display()));
                    } else {
                        cmd.arg(path);
                    }
                    cmd.spawn()?;
                } else if path.is_dir() {
                    crate::open_folder(path)?;
                } else {
                    Command::new(sys.join("System32/notepad.exe"))
                        .arg(path)
                        .spawn()?;
                }
                Ok(Value::Null)
            }
            _ => Err("未知的查看操作。".into()),
        }
    }

    pub fn tool(&self, q: &Request) -> Result<Commands> {
        let (id, n, other, t) = (
            q.id.as_str(),
            q.name.as_str(),
            q.source.as_str(),
            q.tool.as_str(),
        );
        let target = format!("refs/tags/{n}");
        let r = &q.remote;
        let local = format!("refs/heads/{n}");
        let msg = q.message.trim();
        let literal = "--literal-pathspecs";
        let branch = |s: &str| -> Result<()> {
            check(
                !s.is_empty() && !s.starts_with('-') && !s.contains("@{"),
                "分支名称无效。",
            )?;
            self.run(&["check-ref-format", "--branch", s])?;
            Ok(())
        };
        if matches!(
            t,
            "details"
                | "compare"
                | "branchAt"
                | "tag"
                | "detach"
                | "cherry"
                | "revert"
                | "reset"
                | "export"
                | "archive"
                | "merge"
                | "squash"
                | "rebase"
                | "recover"
                | "worktree"
        ) {
            check(valid_id(id), "请选择有效的提交。")?;
            self.run(&["cat-file", "-e", &format!("{id}^{{commit}}")])?;
        }
        if matches!(t, "merge" | "rebase" | "squash") && !q.upstream.is_empty() {
            self.check_tip(&q.upstream, id)?;
        }
        if matches!(
            t,
            "cherry" | "revert" | "merge" | "squash" | "rebase" | "detach" | "branchAt"
        ) {
            check(
                self.run(&["status", "--porcelain", "-uall"])?.is_empty(),
                "请先提交或贮藏工作区改动。",
            )?;
        }
        if matches!(
            t,
            "reset"
                | "cherry"
                | "revert"
                | "amend"
                | "detach"
                | "merge"
                | "squash"
                | "rebase"
                | "branchAt"
                | "discard"
                | "remove"
                | "untrack"
        ) {
            check(
                self.operation()?.is_empty() && self.run(&["ls-files", "-u"])?.is_empty(),
                "请先完成当前操作或解决冲突。",
            )?;
        }
        if matches!(
            t,
            "fileLog" | "blame" | "fileDiff" | "discard" | "untrack" | "remove" | "stashPath"
        ) {
            check(
                valid_path(n) && !n.contains(['\r', '\n']) && n != ".",
                "路径无效。",
            )?;
        }
        if matches!(t, "tag" | "deleteTag" | "pushTag" | "deleteRemoteTag") {
            check(!n.starts_with('-'), "标签名无效。")?;
            self.run(&["check-ref-format", &target])?;
            if t != "tag" {
                check(
                    self.run(&["rev-parse", "--verify", &format!("{target}^{{}}")])?
                        .trim()
                        == id,
                    "标签已变化。",
                )?;
            }
        }
        if matches!(t, "deleteRemote" | "deleteRemoteTag" | "pushTag") {
            check(
                !r.starts_with('-') && self.run(&["remote"])?.lines().any(|s| s == r),
                "远程仓库无效。",
            )?;
            check(
                self.run(&["remote", "get-url", "--push", "--all", r])?
                    .lines()
                    .count()
                    == 1,
                "请检查远程推送地址。",
            )?;
        }
        if matches!(
            t,
            "deleteRemoteTag" | "deleteRemote" | "remove" | "deleteTag" | "untrack" | "discard"
        ) {
            check(!n.is_empty() && q.confirmation == n, "请核对目标名称。")?;
        }
        let line: Vec<&str> = match t {
            "details" => vec!["--no-pager", "show", "--stat", "--format=fuller", id],
            "compare" => {
                check(valid_id(other), "请选择要比较的提交。")?;
                vec![
                    "--no-pager",
                    "diff",
                    "--stat",
                    "--patch",
                    "--no-ext-diff",
                    "--no-textconv",
                    other,
                    id,
                    "--",
                ]
            }
            "recover" | "branchAt" => {
                branch(n)?;
                if t == "recover" {
                    vec!["branch", "--no-track", n, id]
                } else {
                    vec!["switch", "--no-track", "-c", n, id]
                }
            }
            "rename" => {
                branch(n)?;
                branch(other)?;
                check(
                    self.run(&["rev-parse", "--verify", &local])?.trim() == id,
                    "分支已变化。",
                )?;
                vec!["branch", "-m", n, other]
            }
            "detach" => vec!["switch", "--detach", id],
            "merge" => vec!["merge", "--no-edit", id],
            "squash" => vec!["merge", "--squash", id],
            "rebase" => vec!["rebase", id],
            "cherry" | "revert" => {
                let mut args = if t == "cherry" {
                    vec!["cherry-pick"]
                } else {
                    vec!["revert", "--no-edit"]
                };
                if self
                    .run(&["rev-list", "--parents", "-1", id])?
                    .split_whitespace()
                    .count()
                    > 2
                {
                    args.extend(["-m", "1"]);
                }
                args.push(id);
                args
            }
            "amend" => {
                check(
                    !q.head.is_empty() && !msg.is_empty(),
                    "需要已有提交和提交说明。",
                )?;
                vec!["commit", "--amend", "-m", msg]
            }
            "reset" => {
                let flag = match q.mode.as_str() {
                    "soft" => "--soft",
                    "mixed" => "--mixed",
                    "hard" if q.confirmation == &id[..7] => "--hard",
                    _ => return Err("重置方式或确认哈希无效。".into()),
                };
                vec!["reset", flag, id, "--"]
            }
            "tag" => {
                if msg.is_empty() {
                    vec!["tag", n, id]
                } else {
                    vec!["tag", "-a", n, "-m", msg, id]
                }
            }
            "deleteTag" => vec!["tag", "-d", n],
            "pushTag" => vec!["push", r, &target],
            "deleteRemote" | "deleteRemoteTag" => {
                let (reference, oid) = if t == "deleteRemote" {
                    branch(n)?;
                    check(
                        valid_id(id)
                            && self
                                .run(&["rev-parse", "--verify", &format!("refs/remotes/{r}/{n}")])?
                                .trim()
                                == id,
                        "跟踪记录已变化。",
                    )?;
                    (local, id.to_owned())
                } else {
                    (
                        target.clone(),
                        self.run(&["rev-parse", "--verify", &target])?
                            .trim()
                            .to_owned(),
                    )
                };
                return Ok(vec![vec![
                    "push".into(),
                    format!("--force-with-lease={reference}:{oid}"),
                    r.clone(),
                    format!(":{reference}"),
                ]]);
            }
            "export" | "archive" | "worktree" => {
                let path = PathBuf::from(n);
                check(
                    path.is_absolute() && !path.try_exists()?,
                    "请选择不存在的绝对路径。",
                )?;
                if t == "archive" {
                    vec!["archive", "--format=zip", "-o", n, id]
                } else if t == "worktree" {
                    vec!["worktree", "add", "--detach", n, id]
                } else {
                    vec!["format-patch", "-1", "--output", n, id]
                }
            }
            "fileLog" => vec![literal, "--no-pager", "log", "-100", "--oneline", "--", n],
            "blame" => vec![literal, "--no-pager", "blame", "--", n],
            "fileDiff" => vec![
                literal,
                "--no-pager",
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "HEAD",
                "--",
                n,
            ],
            "stashPath" => vec![literal, "stash", "push", "-u", "--", n],
            "untrack" => vec![literal, "rm", "-r", "--cached", "--", n],
            "remove" | "discard" => {
                let mut commands = Vec::new();
                if !self.run(&["ls-files", "-z", "--", n])?.is_empty() {
                    let mut args = if t == "remove" {
                        vec![literal, "rm", "-r", "--force"]
                    } else {
                        vec![literal, "restore", "--worktree"]
                    };
                    args.extend(["--", n]);
                    commands.push(args.into_iter().map(str::to_string).collect());
                }
                if !self
                    .run(&["ls-files", "--others", "--exclude-standard", "-z", "--", n])?
                    .is_empty()
                {
                    commands.push(vec![
                        literal.into(),
                        "clean".into(),
                        "-f".into(),
                        "-d".into(),
                        "--".into(),
                        n.into(),
                    ]);
                }
                check(!commands.is_empty(), "未发现可处理的文件。")?;
                return Ok(commands);
            }
            _ => return Err("未知的 Git 操作。".into()),
        };
        Ok(vec![line.into_iter().map(str::to_owned).collect()])
    }
}
