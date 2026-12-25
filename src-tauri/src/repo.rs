use crate::{error::Result, process::Repo, Request};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, io::Write};

pub struct StageScope {
    files: BTreeMap<String, (char, char, Vec<u8>)>,
    list: Option<tempfile::NamedTempFile>,
}

impl StageScope {
    pub fn names(&self) -> Vec<&str> {
        self.files.keys().map(String::as_str).collect()
    }

    pub fn bind(&mut self, args: &mut Vec<String>) -> Result<()> {
        args.truncate(args.iter().position(|x| x == "--").ok_or("暂存命令无效")?);
        // Keep a single Git index transaction even above the Windows argv limit.
        if self.files.keys().map(|p| p.len() + 4).sum::<usize>() > 24000 {
            let mut list = tempfile::NamedTempFile::new()?;
            for name in self.files.keys() {
                list.write_all(name.as_bytes())?;
                list.write_all(&[0])?;
            }
            list.flush()?;
            args.push(format!("--pathspec-from-file={}", list.path().display()));
            args.push("--pathspec-file-nul".into());
            self.list = Some(list);
        } else {
            args.push("--".into());
            args.extend(self.files.keys().cloned());
        }
        Ok(())
    }

    pub fn verify(&self, r: &Repo, q: &Request) -> Result<()> {
        let now = r.stage_files(q)?;
        if self.files != now {
            let removed = self.files.keys().filter(|k| !now.contains_key(*k));
            let added = now.keys().filter(|k| !self.files.contains_key(*k));
            let edited = now
                .keys()
                .filter(|k| self.files.contains_key(*k) && self.files[*k] != now[*k]);
            let sample = |items: Vec<&String>| {
                items
                    .into_iter()
                    .take(5)
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", ")
            };
            return Err(format!(
                "暂存范围已变化，请刷新后重新预览。\n+ {}\n- {}\n~ {}",
                sample(added.collect()),
                sample(removed.collect()),
                sample(edited.collect())
            )
            .as_str()
            .into());
        }
        if let Some(list) = &self.list {
            let expected = self
                .files
                .keys()
                .flat_map(|k| k.bytes().chain([0]))
                .collect::<Vec<_>>();
            check(
                fs::read(list.path())? == expected,
                "暂存清单已变化，请重新预览。",
            )?;
        }
        Ok(())
    }

    pub fn confirm(&self, r: &Repo, q: &Request) -> Result<()> {
        let remaining = r.stage_files(q)?;
        check(
            remaining.is_empty(),
            "执行后文件状态与预览不符，请核对暂存区。",
        )
    }
}

pub(crate) fn check(ok: bool, message: &str) -> Result<()> {
    if ok {
        Ok(())
    } else {
        Err(message.into())
    }
}
pub fn valid_id(id: &str) -> bool {
    matches!(id.len(), 40 | 64) && id.bytes().all(|b| b.is_ascii_hexdigit())
}
pub(crate) fn valid_path(s: &str) -> bool {
    !s.contains(['\\', ':', '\0']) && s.split('/').all(|c| !matches!(c, "" | "." | ".."))
}

#[derive(Serialize)]
struct File {
    name: String,
    x: char,
    y: char,
    conflict: bool,
}

impl Repo {
    // Each IPC call scans one bounded page. Closing or changing the search stops further reads.
    pub fn search_history(&self, q: &Request) -> Result<Value> {
        let needle = q.text.trim().to_lowercase();
        check(
            !needle.is_empty() && needle.len() <= 4096,
            "请输入搜索内容。",
        )?;
        let skip = format!("--skip={}", q.offset);
        let mut args = vec![
            "log",
            "--date-order",
            "--no-show-signature",
            "-z",
            "-n",
            "501",
            &skip,
            "--format=%H%x00%P%x00%ct%x00%an%x00%s%x00%B",
        ];
        if q.filter.is_empty() {
            if !self.head()?.1.is_empty() {
                args.push("HEAD");
            }
            args.extend(["--branches", "--tags", "--remotes"]);
        } else {
            check(q.filter.starts_with("refs/"), "分支无效")?;
            self.run(&["check-ref-format", &q.filter])?;
            self.run(&["show-ref", "--verify", "--quiet", &q.filter])?;
            args.push(&q.filter);
        }
        args.push("--");
        let raw = self.run(&args)?;
        let fields: Vec<_> = raw.split_terminator('\0').collect();
        let rows=fields.chunks_exact(6).take(500).filter_map(|f|{
            if ![f[0],f[3],f[5]].iter().any(|v|v.to_lowercase().contains(&needle)){return None}
            Some(json!({"id":f[0],"parents":f[1].split_whitespace().collect::<Vec<_>>(),"time":f[2].parse::<i64>().ok()?,"author":f[3],"title":f[4]}))
        }).collect::<Vec<_>>();
        Ok(json!({"rows":rows,"next":q.offset.saturating_add(500),"more":fields.len()>3000}))
    }
    fn status(&self) -> Result<Vec<File>> {
        let raw = self.with_env(
            &["status", "--porcelain=v1", "-z", "--no-renames", "-uall"],
            &[("GIT_OPTIONAL_LOCKS", "0")],
        )?;
        Ok(raw
            .split_terminator('\0')
            .filter_map(|r| {
                let name = r.get(3..)?.to_owned();
                let x = r.as_bytes()[0] as char;
                let y = r.as_bytes()[1] as char;
                Some(File {
                    name,
                    x,
                    y,
                    conflict: matches!(&r[..2], "DD" | "AU" | "UD" | "UA" | "DU" | "AA" | "UU"),
                })
            })
            .collect())
    }
    pub(crate) fn index(&self) -> Result<String> {
        Ok(format!(
            "{:x}",
            Sha256::digest(self.run(&["ls-files", "--stage", "-z"])?)
        ))
    }
    pub(crate) fn head(&self) -> Result<(String, String)> {
        let branch = self.run(&["symbolic-ref", "-q", "HEAD"]).or_else(|e| {
            if e.code == 1 {
                Ok(String::new())
            } else {
                Err(e)
            }
        })?;
        let id = self
            .run(&["rev-parse", "--verify", "-q", "HEAD"])
            .or_else(|e| {
                if e.code == 1 {
                    Ok(String::new())
                } else {
                    Err(e)
                }
            })?;
        Ok((
            branch.trim().trim_start_matches("refs/heads/").into(),
            id.trim().into(),
        ))
    }
    pub fn sync_info(&self, q: &Request) -> Result<Value> {
        let push = q.action == "push";
        check(push || q.action == "pull", "同步操作无效")?;
        self.run(&["check-ref-format", &format!("refs/heads/{}", q.name)])?;
        let read = |key: &str| -> Result<Option<String>> {
            match self.run(&["config", "--get", key]) {
                Ok(value) => Ok(Some(value.trim_end().to_owned())),
                Err(e) if e.code == 1 => Ok(None),
                Err(e) => Err(e),
            }
        };
        let branch_remote = read(&format!("branch.{}.pushRemote", q.name))?;
        let default_remote = read("remote.pushDefault")?;
        let mut routes = serde_json::Map::new();
        for remote in self
            .run(&["remote"])?
            .lines()
            .filter(|r| !r.starts_with('-'))
        {
            let mut args = vec!["remote", "get-url"];
            if push {
                args.push("--push");
            }
            args.extend(["--all", remote]);
            let addresses = self.run(&args)?;
            let transport = self.transport_label(addresses.lines().next().unwrap_or_default());
            // Bind a preview to the actual URL(s) without returning credentials to the UI.
            let token = format!(
                "{:x}",
                Sha256::digest(format!(
                    "{branch_remote:?}:{default_remote:?}:{addresses}:{transport}"
                ))
            );
            routes.insert(
                remote.into(),
                json!({"token":token,"count":addresses.lines().count(),"transport":transport}),
            );
        }
        Ok(json!({"pushRemote":branch_remote.or(default_remote),"routes":routes}))
    }

    pub fn sync_preview(&self, q: &Request) -> Result<Value> {
        if !matches!(q.action.as_str(), "push" | "pull") {
            return Ok(Value::Null);
        }
        let name = if q.name.is_empty() {
            &q.branch
        } else {
            &q.name
        };
        let local = format!("refs/heads/{name}");
        let dest = q.source.strip_prefix("refs/heads/").unwrap_or(name);
        let target = format!("refs/remotes/{}/{dest}", q.remote);
        for reference in [&local, &target] {
            self.run(&["check-ref-format", reference])?;
        }
        let fetch = self.run(&["rev-parse", "--git-path", "FETCH_HEAD"])?;
        let fetched = fs::metadata(self.root.join(fetch.trim_end()))
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs());
        let mut info = json!({"fetched":fetched,"target":target});
        if q.action == "push"
            && self.run(&["remote", "get-url", "--push", &q.remote])?
                != self.run(&["remote", "get-url", &q.remote])?
        {
            return Ok(info);
        }
        let Ok(remote) = self.run(&["show-ref", "--verify", "--hash", &target]) else {
            return Ok(info);
        };
        let tip = self.run(&["show-ref", "--verify", "--hash", &local])?;
        let (left, right) = if q.action == "push" {
            (tip.trim(), remote.trim())
        } else {
            (remote.trim(), tip.trim())
        };
        info["from"] = json!(left);
        info["to"] = json!(right);
        let range = format!("{left}...{right}");
        let counts = self.run(&["rev-list", "--left-right", "--count", &range])?;
        let mut counts = counts.split_whitespace();
        info["count"] = json!(counts.next());
        info["other"] = json!(counts.next());
        let rows = self.run(&[
            "log",
            "--no-show-signature",
            "-n",
            "100",
            "--format=%h %s",
            &format!("{right}..{left}"),
            "--",
        ])?;
        info["rows"] = json!(rows.lines().collect::<Vec<_>>());
        Ok(info)
    }

    pub fn snapshot(&self, q: &Request) -> Result<Value> {
        let ((branch, head), index, files) = std::thread::scope(|s| -> Result<_> {
            let head = s.spawn(|| self.head());
            let index = s.spawn(|| self.index());
            let files = self.status()?;
            Ok((
                head.join().map_err(|_| "读取分支失败")??,
                index.join().map_err(|_| "读取暂存区失败")??,
                files,
            ))
        })?;
        let raw = self.run(&[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname)%09%(objectname)%09%(*objectname)%09%(upstream:short)%09%(symref)%09%(upstream)%09%(upstream:remotename)%09%(upstream:remoteref)",
            "refs/heads",
            "refs/remotes",
            "refs/tags",
        ])?;
        let mut tracking = "";
        let known: std::collections::HashSet<_> = raw
            .lines()
            .filter_map(|s| s.split_once('\t').map(|(name, _)| name))
            .collect();
        let revision = format!(
            "{:x}",
            Sha256::digest(format!(
                "{head}:{branch}:{}:{:?}:{raw}",
                q.filter,
                q.limit.unwrap_or(150)
            ))
        );
        let mut refs = Vec::new();
        for line in raw.lines() {
            let fields: Vec<_> = line.split('\t').collect();
            if fields.len() != 8 || !fields[4].is_empty() {
                continue;
            }
            let r = fields[0];
            let Some((kind, name)) = r.trim_start_matches("refs/").split_once('/') else {
                continue;
            };
            if kind == "heads" && name == branch {
                tracking = fields[3]
            }
            let gone = kind == "heads"
                && fields[5].starts_with("refs/remotes/")
                && !known.contains(fields[5]);
            refs.push(
                json!({"ref":r,"name":name,"kind":kind,"upstream":fields[3],"gone":gone,
                "upstreamRef":fields[5],"upstreamRemote":fields[6],"upstreamBranch":fields[7],
                "id":if fields[2].is_empty(){fields[1]}else{fields[2]}}),
            );
        }
        let counts = if tracking.is_empty() {
            Vec::new()
        } else {
            self.run(&["rev-list", "--left-right", "--count", "HEAD...@{u}"])
                .unwrap_or_default()
                .split_whitespace()
                .filter_map(|n| n.parse::<u64>().ok())
                .collect()
        };
        let limit = q.limit.unwrap_or(150);
        check((1..=3000).contains(&limit), "提交数量超出范围")?;
        let limit = limit.to_string();
        let mut args = vec![
            "log",
            "--date-order",
            "-n",
            &limit,
            "--format=%H%x09%P%x09%ct%x09%an%x09%s",
        ];
        if q.filter.is_empty() {
            if !head.is_empty() {
                args.push("HEAD")
            }
            args.extend(["--branches", "--tags", "--remotes"]);
        } else {
            check(
                refs.iter().any(|r| r["ref"] == q.filter),
                "这个引用已不存在，请重新打开仓库",
            )?;
            args.push(&q.filter)
        }
        args.push("--");
        let history: Vec<_> = if revision == q.route {
            Vec::new()
        } else {
            self.run(&args)?.lines().filter_map(|s|{
            let mut f=s.splitn(5,'\t');
            let (id,parents,t,author,title)=(f.next()?,f.next()?,f.next()?,f.next()?,f.next()?);
            Some(json!({"id":id,"parents":parents.split_whitespace().collect::<Vec<_>>(),"time":t.parse::<i64>().ok()?,"author":author,"title":title}))
        }).collect()
        };
        let stashes:Vec<_>=self.run(&["stash","list","--no-show-signature","--format=%H%x09%ct%x09%P%x09%gs"])?.lines().enumerate().filter_map(|(slot,s)|{
            let mut f=s.splitn(4,'\t');
            let (id,t,parents,title)=(f.next()?,f.next()?,f.next()?,f.next()?);
            Some(json!({"slot":slot,"id":id,"time":t.parse::<i64>().ok()?,"extra":parents.split_whitespace().nth(2),"title":title}))
        }).collect();
        let remote = self.run(&["remote"])?;
        let remotes: Vec<_> = remote.lines().collect();
        let config = |key| {
            self.run(&["config", key])
                .unwrap_or_default()
                .trim()
                .to_owned()
        };
        Ok(
            json!({"cwd":self.root,"repoKey":crate::journal::key(self),"name":self.root.file_name().unwrap_or_default().to_string_lossy(),
            "revision":revision,"index":index,"files":files,"branch":branch,"tracking":tracking,"counts":counts,
            "user":config("user.name"),"email":config("user.email"),"refs":refs,"history":history,
            "head":head,"remotes":remotes,"stashes":stashes,"windows":true,"operation":self.operation()?}),
        )
    }

    // Compare merges and stashes to their first parent. Root commits have no parent.
    fn base(&self, id: &str) -> Result<String> {
        check(valid_id(id), "提交哈希无效")?;
        let parents = self.run(&["show", "-s", "--format=%P", id])?;
        Ok(parents
            .split_whitespace()
            .next()
            .unwrap_or("--root")
            .to_owned())
    }
    pub fn files(&self, id: &str) -> Result<Value> {
        let raw = self.run(&[
            "diff-tree",
            "--no-commit-id",
            "-r",
            "--no-renames",
            "-z",
            "--name-status",
            &self.base(id)?,
            id,
            "--",
        ])?;
        let fields: Vec<_> = raw.split_terminator('\0').collect();
        Ok(Value::Array(
            fields
                .chunks_exact(2)
                .map(|f| json!({"x":f[0],"name":f[1]}))
                .collect(),
        ))
    }
    pub fn diff(&self, q: &Request) -> Result<String> {
        check(valid_path(&q.name), "文件路径无效")?;
        let base;
        let mut args = if q.id.is_empty() {
            let f = self
                .status()?
                .into_iter()
                .find(|f| f.name == q.name)
                .ok_or("文件状态已改变，请刷新")?;
            if f.x == '?' {
                return self.new_file(&q.name);
            }
            if q.staged {
                vec!["diff", "--cached"]
            } else {
                vec!["diff"]
            }
        } else {
            base = self.base(&q.id)?;
            vec!["diff-tree", "-p", "-r", &base, &q.id]
        };
        args.extend([
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "-U4",
            "--",
            &q.name,
        ]);
        let raw = self.run(&args)?;
        if let Some((_, diff)) = raw.split_once("\n@@") {
            return Ok(format!("@@{}", diff));
        }
        Ok(if raw.contains("Binary files") {
            "Binary files differ"
        } else {
            ""
        }
        .into())
    }
}

impl Repo {
    fn stage_files(&self, q: &Request) -> Result<BTreeMap<String, (char, char, Vec<u8>)>> {
        let mut files = BTreeMap::new();
        let group = q.action.ends_with("Group");
        let prefix = format!("{}/", q.name);
        for f in self.status()? {
            let selected = if group {
                q.name == "." || f.name.starts_with(&prefix)
            } else {
                f.name == q.name
            };
            if !selected
                || (if q.action.starts_with("stage") {
                    f.y == ' '
                } else {
                    matches!(f.x, ' ' | '?')
                })
            {
                continue;
            }
            check(
                valid_path(&f.name) && !f.conflict,
                "所选路径无效或包含冲突。",
            )?;
            let p = self.root.join(&f.name);
            let mut digest = Sha256::new();
            match fs::symlink_metadata(&p) {
                Ok(meta) if meta.is_symlink() => {
                    digest.update(b"link");
                    digest.update(fs::read_link(p)?.as_os_str().as_encoded_bytes());
                }
                Ok(meta) if meta.is_file() => {
                    digest.update(b"file");
                    std::io::copy(&mut fs::File::open(p)?, &mut digest)?;
                }
                Ok(_) => {
                    digest.update(self.run(&["-C", &f.name, "rev-parse", "HEAD"])?);
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => digest.update(b"deleted"),
                Err(e) => return Err(e.into()),
            }
            files.insert(f.name, (f.x, f.y, digest.finalize().to_vec()));
        }
        Ok(files)
    }
    pub fn stage_scope(&self, q: &Request) -> Result<Option<StageScope>> {
        if !matches!(
            q.action.as_str(),
            "stage" | "unstage" | "stageGroup" | "unstageGroup"
        ) {
            return Ok(None);
        }
        self.validate(q)?;
        let files = self.stage_files(q)?;
        check(!files.is_empty(), "文件状态已变化，请刷新后重试。")?;
        Ok(Some(StageScope { files, list: None }))
    }
    fn check_stage(&self, q: &Request) -> Result<()> {
        let group = q.action.ends_with("Group");
        let add = q.action.starts_with("stage");
        let all = group && q.name == ".";
        check(all || valid_path(&q.name), "文件路径无效")?;
        let prefix = format!("{}/", q.name);
        let files = self.status()?;
        let mut selected = files.iter().filter(|f| {
            all || if group {
                f.name.starts_with(&prefix)
            } else {
                f.name == q.name
            }
        });
        check(
            !selected.clone().any(|f| f.conflict),
            "所选范围包含冲突，请先解决冲突，或单独暂存其他文件。",
        )?;
        check(
            selected.any(|f| {
                if add {
                    f.y != ' '
                } else {
                    !matches!(f.x, ' ' | '?')
                }
            }),
            "文件状态已变化，请刷新后重试。",
        )?;
        check(q.index == self.index()?, "暂存区已变化，请刷新后重试。")?;
        Ok(())
    }

    fn delete_branch(&self, q: &Request, reference: &str) -> Result<Value> {
        check(
            !q.branch.is_empty() && !q.head.is_empty(),
            "请先切换到要保留的本地分支。",
        )?;
        check(q.name != q.branch, "不能删除当前分支，请先切换分支。")?;
        check(valid_id(&q.id), "目标分支提交无效。")?;
        let oid = self
            .run(&["show-ref", "--hash", "--verify", reference])
            .unwrap_or_default();
        check(
            oid.trim() == q.id,
            "目标分支已变化或不存在，请刷新后重新确认。",
        )?;
        if q.action == "previewDelete" {
            let count = self.run(&[
                "rev-list",
                "--count",
                &format!("{}..{}", q.head, q.id),
                "--",
            ])?;
            return Ok(json!(count
                .trim()
                .parse::<u64>()
                .map_err(|_| "无法读取提交数")?));
        }
        let force = q.action == "forceDeleteBranch";
        if force {
            check(
                q.confirmation == q.id[..7],
                "请输入目标分支的 7 位提交哈希。",
            )?;
        } else {
            // branch -d can compare the upstream instead of HEAD.
            check(
                self.run(&["merge-base", "--is-ancestor", &q.id, &q.head])
                    .is_ok(),
                &format!(
                    "无法确认该分支已合入 {}，未删除。请先检查提交历史。",
                    q.branch
                ),
            )?;
        }
        check(
            !self
                .run(&["worktree", "list", "--porcelain", "-z"])?
                .split('\0')
                .any(|line| line.strip_prefix("branch ") == Some(reference)),
            "该分支正被其他工作区使用，无法删除。",
        )?;
        Ok(json!(true))
    }

    fn verify_remote_start(&self, q: &Request) -> Result<()> {
        check(
            q.source.starts_with("refs/remotes/") && valid_id(&q.id),
            "请选择远程分支。",
        )?;
        self.run(&["check-ref-format", &q.source])?;
        let current = self.run(&["show-ref", "--hash", "--verify", &q.source])?;
        check(
            current.trim() == q.id,
            "远程分支已移动，请刷新后重新确认起点。",
        )
    }

    fn verify_local(&self, q: &Request) -> Result<()> {
        check(
            !q.name.is_empty() && !q.name.starts_with('-'),
            "请输入有效的本地分支名。",
        )?;
        let local = format!("refs/heads/{}", q.name);
        self.run(&["check-ref-format", &local])?;
        let info = self.run(&[
            "for-each-ref",
            "--format=%(objectname)%09%(upstream)",
            &local,
        ])?;
        let (id, upstream) = info
            .trim_end_matches(['\r', '\n'])
            .split_once('\t')
            .ok_or("本地分支已不存在。")?;
        check(upstream == q.upstream, "上游已变化，请刷新后重新确认。")?;
        if q.action == "push" {
            check(id == q.id, "待推送的本地分支已变化，请重新确认。")?;
        }
        Ok(())
    }

    pub fn validate(&self, q: &Request) -> Result<Value> {
        if matches!(q.action.as_str(), "refresh" | "tracking")
            || (q.cwd.as_os_str().is_empty()
                && q.action == "connection"
                && matches!(q.tool.as_str(), "clone" | "test"))
        {
            return Ok(json!(true));
        }
        let (branch, head) = self.head()?;
        check(
            q.head == head && branch == q.branch,
            "当前分支已变化，请刷新后重试",
        )?;
        let action = q.action.as_str();
        let name = q.name.as_str();
        let msg = q.message.trim();
        match action {
            "removePoint" => self.check_point(q)?,
            "resolution" | "resolve" | "continueOp" | "abortOp" => {
                check(
                    q.operation == self.operation()? && q.index == self.index()?,
                    "操作或暂存区已变化，请刷新后重新确认。",
                )?;
                if action == "resolution" {
                    self.check_resolution(q)?;
                } else if action == "resolve" {
                    let state = self.inspect_conflict(q)?;
                    check(
                        state["markers"] == false,
                        "仍有冲突标记，请编辑并保存后再试。",
                    )?;
                    check(
                        state["state"] == q.file_state,
                        "文件内容已变化，请重新检查后再标记。",
                    )?;
                } else {
                    check(
                        matches!(
                            q.operation.as_str(),
                            "merge" | "rebase" | "cherry-pick" | "revert"
                        ),
                        "没有可继续或中止的操作。",
                    )?;
                    if action == "continueOp" {
                        check(
                            !self.status()?.iter().any(|f| f.conflict),
                            "请先解决全部冲突。",
                        )?;
                    }
                }
            }
            "stage" | "unstage" | "stageGroup" | "unstageGroup" => self.check_stage(q)?,
            "commit" => {
                check(
                    !branch.is_empty(),
                    "当前正在查看历史版本。请先新建分支，再提交改动。",
                )?;
                check(!msg.is_empty(), "请填写提交说明")?;
                check(!self.status()?.iter().any(|f| f.conflict), "请先解决冲突")?;
                check(
                    q.index == self.index()?,
                    "暂存区已变化，请刷新后重新确认本次提交。",
                )?;
            }
            "identity" => {
                check(
                    !name.trim().is_empty() && q.email.contains('@'),
                    "请输入姓名和邮箱",
                )?;
            }
            "setUpstream" | "unsetUpstream" => {
                self.verify_local(q)?;
                if action == "setUpstream" {
                    self.verify_remote_start(q)?;
                } else {
                    check(!q.upstream.is_empty(), "该分支未设置上游。")?;
                }
            }
            "createFrom" | "create" | "switch" | "merge" | "deleteBranch" | "forceDeleteBranch"
            | "previewDelete" => {
                check(
                    !name.is_empty() && !name.starts_with('-') && !name.contains("@{"),
                    "分支名称无效",
                )?;
                let r = format!("refs/heads/{name}");
                self.run(&["check-ref-format", &r])?;
                match action {
                    "create" => {}
                    "createFrom" => {
                        self.verify_remote_start(q)?;
                        check(
                            self.status()?.is_empty(),
                            "请先提交或贮藏工作区改动，再从远程分支创建。",
                        )?;
                    }
                    "switch" | "merge" => {
                        self.run(&["show-ref", "--verify", &r])?;
                        check(
                            self.status()?.is_empty(),
                            "请先提交或贮藏工作区改动，再切换或合并分支。",
                        )?;
                    }
                    _ => return self.delete_branch(q, &r),
                }
            }
            "stash" => {
                check(
                    self.status()?.iter().any(|f| !q.tracked_only || f.x != '?'),
                    "没有符合条件的改动可贮藏。",
                )?;
                check(q.index == self.index()?, "暂存区已变化，请刷新后重试。")?;
            }
            "apply" | "pop" | "dropStash" | "stashBranch" | "clearStashes" => {
                // Stash selectors shift whenever another client adds or drops an entry.
                let raw = self.run(&["stash", "list", "--no-show-signature", "--format=%H"])?;
                let ids: Vec<_> = raw.lines().collect();
                let stale = "贮藏列表已变化，请刷新后重新选择。";
                if action == "clearStashes" {
                    check(!ids.is_empty() && ids == q.stash_ids, stale)?;
                    check(
                        matches!(q.confirmation.as_str(), "清空" | "CLEAR"),
                        "请先输入「清空」确认。",
                    )?;
                } else {
                    check(
                        valid_id(&q.id)
                            && q.slot.and_then(|i| ids.get(i).copied()) == Some(q.id.as_str()),
                        stale,
                    )?;
                    if action != "dropStash" {
                        check(
                            self.status()?.is_empty(),
                            "请先提交或贮藏当前改动，再恢复贮藏。",
                        )?;
                    }
                    if action == "stashBranch" {
                        check(
                            !name.is_empty() && !name.starts_with('-') && !name.contains("@{"),
                            "请填写有效的新分支名称。",
                        )?;
                        self.run(&["check-ref-format", "--branch", name])?;
                    }
                }
            }
            "fetch" | "pull" | "push" => {
                let remote = &q.remote;
                check(
                    !remote.starts_with('-') && self.run(&["remote"])?.lines().any(|r| r == remote),
                    "请先配置远程仓库",
                )?;
                if action != "fetch" {
                    if action == "push" && !name.is_empty() {
                        self.verify_local(q)?;
                    } else {
                        check(
                            !branch.is_empty() && !head.is_empty(),
                            "请先在本地分支创建提交",
                        )?;
                    }
                    if !name.is_empty() {
                        let info = self.sync_info(q)?;
                        check(
                            info["routes"][remote]["token"] == q.route,
                            "远程地址或推送配置已变化，请重新预览。",
                        )?;
                        if action == "push" {
                            check(
                                info["routes"][remote]["count"] == 1,
                                "此远程配置了多个推送地址。请先核对配置，再通过终端执行。",
                            )?;
                        }
                    }
                    if !q.source.is_empty() {
                        check(q.source.starts_with("refs/heads/"), "目标不是远程分支。")?;
                        self.run(&["check-ref-format", &q.source])?;
                    }
                    if action == "pull" && !q.source.is_empty() {
                        let selected = if action == "push" && !name.is_empty() {
                            name
                        } else {
                            &branch
                        };
                        let mapping = self.run(&[
                            "for-each-ref",
                            "--format=%(upstream:remotename)%09%(upstream:remoteref)",
                            &format!("refs/heads/{selected}"),
                        ])?;
                        check(
                            mapping.trim_end() == format!("{}\t{}", remote, q.source),
                            "上游已变化，请刷新后重新选择。",
                        )?;
                    }
                    if action == "pull" {
                        check(self.status()?.is_empty(), "请先提交或贮藏工作区改动。")?;
                    }
                }
            }
            "tool" | "patch" | "collab" => {
                check(q.index == self.index()?, "暂存区已变化，请刷新后重新选择。")?;
            }
            "manual" | "connection" => {}
            _ => return Err("未知操作".into()),
        }
        Ok(json!(true))
    }

    #[cfg(test)]
    pub fn change(&self, q: &Request) -> Result<Value> {
        let result = self.validate(q)?;
        if q.action != "previewDelete" {
            for args in crate::terminal::commands(q)? {
                self.run(&args.iter().map(String::as_str).collect::<Vec<_>>())?;
            }
        }
        Ok(result)
    }
}
