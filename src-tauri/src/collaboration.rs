use crate::{
    error::Result,
    process::Repo,
    repo::{check, valid_id},
    terminal::Commands,
    Request,
};
use serde_json::{json, Value};
use std::path::Path;

fn args(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

impl Repo {
    fn trees(&self) -> Result<Vec<Value>> {
        let raw = self.run(&["worktree", "list", "--porcelain", "-z"])?;
        let mut rows = Vec::new();
        for entry in raw.split("\0\0").filter(|s| !s.is_empty()) {
            let mut tree = json!({"main":rows.is_empty()});
            for part in entry.split_terminator('\0') {
                let (k, v) = part.split_once(' ').unwrap_or((part, ""));
                match k {
                    "worktree" => {
                        tree["path"] = json!(v);
                        tree["current"] =
                            json!(dunce::canonicalize(v).is_ok_and(|p| p == self.root));
                    }
                    "HEAD" => tree["id"] = json!(v),
                    "branch" => tree["branch"] = json!(v.trim_start_matches("refs/heads/")),
                    "locked" | "prunable" | "bare" => tree[k] = json!(true),
                    _ => {}
                }
            }
            rows.push(tree)
        }
        Ok(rows)
    }

    pub fn collaboration(&self, q: &Request) -> Result<Value> {
        match q.tool.as_str() {
            "trees" => Ok(json!(self.trees()?)),
            "lfs" => {
                let Ok(version) = self.run(&["lfs", "version"]) else {
                    return Ok(Value::Null);
                };
                let rules = self.run(&["lfs", "track"])?;
                let enabled = self
                    .run(&["config", "--local", "--get", "filter.lfs.process"])
                    .is_ok();
                Ok(json!({"version":version.trim(),"rules":rules.trim(),"enabled":enabled}))
            }
            "modules" => Ok(json!(self.run(&[
                "-c",
                "core.quotePath=false",
                "submodule",
                "status",
                "--recursive"
            ])?)),
            "routes" => {
                let mut data = Vec::new();
                for r in self.run(&["remote"])?.lines() {
                    let url = self.run(&["remote", "get-url", r])?;
                    let push = self.run(&["remote", "get-url", "--push", r])?;
                    let head = self
                        .run(&["symbolic-ref", "--short", &format!("refs/remotes/{r}/HEAD")])
                        .unwrap_or_default();
                    data.push(json!({"name":r,"slug":crate::pulls::slug(&url),"push":crate::pulls::slug(&push),"default":head.trim().strip_prefix(&format!("{r}/"))}));
                }
                let get = |k: &str| {
                    self.run(&["config", "--get", k])
                        .unwrap_or_default()
                        .trim()
                        .to_owned()
                };
                let branch = if q.name.is_empty() {
                    self.head()?.0
                } else {
                    self.run(&["check-ref-format", &format!("refs/heads/{}", q.name)])?;
                    q.name.clone()
                };
                let mut push = get(&format!("branch.{branch}.pushRemote"));
                if push.is_empty() {
                    push = get("remote.pushDefault")
                }
                Ok(json!({"remotes":data,"push":push}))
            }
            _ => Err("未知协作视图。".into()),
        }
    }

    pub fn collab_commands(&self, q: &Request) -> Result<Commands> {
        let name = q.name.as_str();
        let branch = q.branch.as_str();
        let remote = q.remote.as_str();
        let new_name = |s: &str| -> Result<()> {
            check(
                !s.starts_with('-')
                    && !s.starts_with('@')
                    && self.run(&["check-ref-format", "--branch", s]).is_ok()
                    && self
                        .run(&["show-ref", "--verify", &format!("refs/heads/{s}")])
                        .is_err(),
                "请填写尚未使用的有效分支名。",
            )
        };
        match q.tool.as_str() {
            "route" => {
                check(
                    !branch.is_empty()
                        && !remote.starts_with('-')
                        && self.run(&["remote"])?.lines().any(|s| s == remote),
                    "请确认当前分支和推送远程。",
                )?;
                check(
                    q.upstream.starts_with("refs/remotes/"),
                    "请先抓取拉取来源。",
                )?;
                self.check_tip(&q.upstream, &q.id)?;
                Ok(vec![
                    args(&[
                        "branch",
                        &format!("--set-upstream-to={}", q.upstream),
                        "--",
                        branch,
                    ]),
                    args(&[
                        "config",
                        "--local",
                        &format!("branch.{branch}.pushRemote"),
                        remote,
                    ]),
                ])
            }
            "checkoutPr" => {
                let n = q.slot.unwrap_or_default();
                check(
                    n > 0 && valid_id(&q.id) && self.remote_slug(remote)? == q.route,
                    "PR 或目标仓库已变化。",
                )?;
                check(
                    self.operation()?.is_empty()
                        && self.run(&["status", "--porcelain"])?.is_empty(),
                    "请先完成当前操作并提交或贮藏改动。",
                )?;
                new_name(name)?;
                // Pin the reviewed commit. Never switch to a moving FETCH_HEAD or overwrite an existing branch.
                Ok(vec![
                    args(&[
                        "fetch",
                        "--no-tags",
                        "--no-recurse-submodules",
                        remote,
                        &format!("refs/pull/{n}/head"),
                    ]),
                    args(&["switch", "--no-track", "-c", name, &q.id]),
                ])
            }
            "addTree" => {
                let path = Path::new(name);
                check(
                    path.is_absolute()
                        && path.parent().is_some_and(Path::is_dir)
                        && !path.try_exists()?,
                    "请填写新工作树的绝对路径，父目录必须存在。",
                )?;
                self.check_tip(&q.upstream, &q.id)?;
                if q.source.is_empty() {
                    let local = q
                        .upstream
                        .strip_prefix("refs/heads/")
                        .ok_or("远程分支需要新建本地分支。")?;
                    check(
                        !self.trees()?.iter().any(|v| v["branch"] == local),
                        "该分支已在其他工作树使用。",
                    )?;
                    Ok(vec![args(&["worktree", "add", "--", name, local])])
                } else {
                    new_name(&q.source)?;
                    Ok(vec![args(&[
                        "worktree", "add", "-b", &q.source, "--", name, &q.id,
                    ])])
                }
            }
            "lock" | "unlock" | "removeTree" => {
                let tree = self
                    .trees()?
                    .into_iter()
                    .find(|t| {
                        t["path"] == name
                            && t["main"] == false
                            && t["current"] == false
                            && t["id"] == q.id
                    })
                    .ok_or("工作树状态已变化。")?;
                let verb = if q.tool == "removeTree" {
                    check(
                        tree["locked"] != true && q.confirmation == name,
                        "请先解锁，并确认移除路径。",
                    )?;
                    check(
                        self.run(&["-C", name, "status", "--porcelain", "--ignored", "-uall"])?
                            .is_empty(),
                        "工作树有改动或未跟踪、忽略文件，不移除。",
                    )?;
                    "remove"
                } else {
                    &q.tool
                };
                Ok(vec![args(&["worktree", verb, "--", name])])
            }
            "lfsInstall" => Ok(vec![args(&["lfs", "install", "--local"])]),
            "lfsTrack" | "lfsUntrack" => {
                check(
                    !name.is_empty()
                        && !name.starts_with(['-', '!', '/'])
                        && !name.contains(['\n', '\r', '\\', ':', '\0'])
                        && !name.split('/').any(|s| s == ".."),
                    "请填写有效的仓库相对路径或通配规则。",
                )?;
                check(
                    !self.root.join(".gitattributes").is_symlink(),
                    "不支持链接形式的属性文件。",
                )?;
                Ok(vec![args(&[
                    "lfs",
                    if q.tool == "lfsTrack" {
                        "track"
                    } else {
                        "untrack"
                    },
                    name,
                ])])
            }
            "subInit" => Ok(vec![args(&["submodule", "init"])]),
            "subUpdate" => Ok(vec![args(&[
                "submodule",
                "update",
                "--init",
                "--recursive",
                "--checkout",
            ])]),
            _ => Err("未知协作操作。".into()),
        }
    }
}
