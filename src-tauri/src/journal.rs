use crate::{
    error::{redact, Result},
    process::Repo,
    repo::{check, valid_id},
    terminal::{Commands, Plan},
    Request,
};
use chrono::Utc;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

const PREFIX: &str = "refs/gitloom/recovery/";
const HISTORY: &str = "Logs/operations.json";

pub struct Point {
    pub reference: String,
    pub id: String,
    branch: Option<String>,
}

impl Point {
    pub fn command(&self) -> Vec<String> {
        vec![
            "update-ref".into(),
            self.reference.clone(),
            self.id.clone(),
            "0".repeat(self.id.len()),
        ]
    }
    pub fn verify(&self, repo: &Repo) -> Result<()> {
        if let Some(branch) = &self.branch {
            repo.check_tip(branch, &self.id)
        } else {
            check(repo.head()?.1 == self.id, "原提交已变化，请重新预览。")
        }
    }
}

pub fn point(repo: &Repo, q: &Request, commands: &Commands) -> Result<Option<Point>> {
    let mut branch = None;
    let id = match q.action.as_str() {
        "forceDeleteBranch" | "deleteBranch" => {
            branch = Some(format!("refs/heads/{}", q.name));
            q.id.clone()
        }
        "tool"
            if matches!(
                q.tool.as_str(),
                "reset" | "amend" | "rebase" | "squash" | "merge" | "cherry" | "revert"
            ) =>
        {
            q.head.clone()
        }
        "tool" if q.tool == "deleteRemote" => {
            branch = Some(format!("refs/remotes/{}/{}", q.remote, q.name));
            q.id.clone()
        }
        "manual" => {
            let args = &commands[0];
            let has = |s: &str| args.iter().any(|a| a == s);
            match args[0].as_str() {
                "branch"
                    if (has("-D") || has("--delete") || has("-d"))
                        && args.iter().skip(1).filter(|v| !v.starts_with('-')).count() == 1 =>
                {
                    let name = args.iter().skip(1).find(|a| !a.starts_with('-')).unwrap();
                    branch = Some(format!("refs/heads/{name}"));
                    repo.run(&[
                        "show-ref",
                        "--verify",
                        "--hash",
                        &format!("refs/heads/{name}"),
                    ])?
                    .trim()
                    .into()
                }
                "reset" | "rebase" | "merge" | "cherry-pick" | "revert"
                    if !has("--continue") && !has("--abort") && !has("--skip") =>
                {
                    q.head.clone()
                }
                "commit" if has("--amend") => q.head.clone(),
                _ => return Ok(None),
            }
        }
        _ => return Ok(None),
    };
    if !valid_id(&id) {
        return Ok(None);
    }
    let reference = format!("{PREFIX}{}", Utc::now().format("%Y%m%dT%H%M%S%fZ"));
    Ok(Some(Point {
        reference,
        id,
        branch,
    }))
}

impl Repo {
    pub fn points(&self) -> Result<Vec<Value>> {
        let raw = self.run(&[
            "for-each-ref",
            "--sort=-refname",
            "--format=%(refname)%09%(objectname)%09%(subject)",
            PREFIX,
        ])?;
        Ok(raw
            .lines()
            .filter_map(|line| {
                let mut fields = line.splitn(3, '\t');
                Some(json!({"reference":fields.next()?,"id":fields.next()?,"title":fields.next()?}))
            })
            .collect())
    }
    pub fn check_point(&self, q: &Request) -> Result<()> {
        check(
            valid_id(&q.id)
                && q.name.starts_with(PREFIX)
                && q.confirmation == q.name
                && self
                    .run(&["show-ref", "--verify", "--hash", &q.name])?
                    .trim()
                    == q.id,
            "恢复点已变化，请刷新后确认。",
        )
    }
}

pub fn key(repo: &Repo) -> String {
    path_key(&repo.root)
}
pub fn path_key(path: &std::path::Path) -> String {
    format!(
        "{:x}",
        Sha256::digest(path.to_string_lossy().to_lowercase())
    )
}
pub fn list(data: &Path) -> Vec<Value> {
    fs::read(data.join(HISTORY))
        .ok()
        .and_then(|raw| serde_json::from_slice(&raw).ok())
        .unwrap_or_default()
}

fn snapshot(repo: &Repo) -> Value {
    match repo.head() {
        Ok((branch, id)) => json!({"branch":redact(branch),"id":id}),
        Err(_) => Value::Null,
    }
}

// Preserve the command shape, not arbitrary data, credentials, editor text or temporary patch paths.
pub fn safe_command(args: &[String], manual: bool) -> String {
    let mut masked = Vec::new();
    let mut hide = false;
    for (i, arg) in args.iter().enumerate() {
        let flag = arg.starts_with('-') && !arg.contains(['=', ' ', '\n']);
        let keep = if manual {
            (i == 0 && arg.bytes().all(|b| b.is_ascii_alphabetic() || b == b'-'))
                || matches!(
                    arg.as_str(),
                    "--hard"
                        | "--soft"
                        | "--mixed"
                        | "--no-track"
                        | "--track"
                        | "--amend"
                        | "--abort"
                        | "--continue"
                        | "-c"
                        | "-d"
                        | "-D"
                        | "-m"
                        | "--force"
                        | "-u"
                        | "--prune"
                        | "--staged"
                        | "--cached"
                        | "--"
                )
        } else {
            !hide
                && (flag
                    || !args.iter().any(|s| {
                        matches!(
                            s.as_str(),
                            "config"
                                | "credential-manager"
                                | "apply"
                                | "clone"
                                | "remote"
                                | "ls-remote"
                        )
                    })
                    || i == 0)
        };
        masked.push(if keep { arg.clone() } else { "***".into() });
        hide = matches!(arg.as_str(), "-m" | "--message" | "-o" | "--output");
    }
    redact(format!("git {}", shell_words::join(masked)))
        .chars()
        .take(1000)
        .collect()
}

pub struct Entry {
    repo: Repo,
    row: Value,
}
impl Entry {
    pub fn start(plan: &Plan) -> Self {
        let q = &plan.request;
        let now = Utc::now();
        let repo = plan.repo.clone();
        let before = if q.action == "init" {
            Value::Null
        } else {
            snapshot(&repo)
        };
        let commands: Vec<_> = plan
            .commands
            .iter()
            .map(|a| safe_command(a, q.action == "manual"))
            .collect();
        let point = plan
            .point
            .as_ref()
            .map(|p| json!({"reference":p.reference,"id":p.id}));
        let target = if matches!(q.action.as_str(), "deleteBranch" | "forceDeleteBranch")
            || q.tool == "deleteRemote"
        {
            Some(q.id.as_str())
        } else {
            None
        };
        let row = json!({"id":now.timestamp_nanos_opt().unwrap_or_default().to_string(),"time":now.to_rfc3339(),
            "key":key(&repo),"repo":redact(repo.root.display().to_string()),"action":q.action,"tool":q.tool,
            "commands":commands,"before":before,"point":point,"target":target,"status":"unknown"});
        Self { repo, row }
    }
    pub fn finish(
        mut self,
        data: &Path,
        status: &str,
        code: Option<u32>,
        diagnostic: &Value,
    ) -> bool {
        self.row["after"] = snapshot(&self.repo);
        self.row["status"] = json!(status);
        self.row["code"] = json!(code);
        self.row["diagnostic"] = diagnostic["id"].clone();
        self.row["finished"] = json!(Utc::now().to_rfc3339());
        self.save(data).is_ok()
    }
    pub fn save(&self, data: &Path) -> Result<()> {
        let mut rows = list(data);
        rows.retain(|v| v["id"] != self.row["id"]);
        rows.truncate(299);
        rows.insert(0, self.row.clone());
        let dir = data.join("Logs");
        fs::create_dir_all(&dir)?;
        let mut temp = tempfile::NamedTempFile::new_in(dir)?;
        serde_json::to_writer(temp.as_file_mut(), &rows).map_err(|_| "不能写入操作历史。")?;
        temp.persist(data.join(HISTORY))
            .map_err(|_| "不能保存历史。")?;
        Ok(())
    }
}
