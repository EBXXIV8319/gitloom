use crate::{error::Result, process::Repo};
use serde_json::{json, Value};
use std::collections::HashMap;

type Heads = HashMap<String, String>;

impl Repo {
    pub fn preview_prune(&self, remote: &str) -> Result<Vec<String>> {
        // Pruning follows refspecs, including explicit tag or mirror mappings.
        let dest = format!("refs/remotes/{remote}/");
        let specs = self.run(&["config", "--get-all", &format!("remote.{remote}.fetch")])?;
        for spec in specs.lines().filter(|s| !s.starts_with('^')) {
            if !spec
                .split_once(':')
                .is_some_and(|(_, target)| target.starts_with(&dest))
            {
                return Err(
                    "此远程的抓取规则超出对应的远程分支目录。请取消勾选清理，并检查抓取规则。"
                        .into(),
                );
            }
        }
        // Let Git resolve negative refspecs and stale refs. Repo::run sets LC_ALL=C.
        let output = self.run(&[
            "-c",
            "fetch.pruneTags=false",
            "-c",
            &format!("remote.{remote}.pruneTags=false"),
            "remote",
            "prune",
            "--dry-run",
            remote,
        ])?;
        let mut names = Vec::new();
        for line in output
            .lines()
            .map(str::trim_start)
            .filter(|s| s.starts_with('*'))
        {
            let name = line
                .strip_prefix("* [would prune] ")
                .filter(|s| s.starts_with(&format!("{remote}/")))
                .ok_or("无法核对待清理分支，请取消勾选清理并检查远程配置。")?;
            names.push(name.to_owned());
        }
        names.sort();
        Ok(names)
    }

    fn remote_heads(&self, remote: &str) -> Result<Heads> {
        let raw = self.run(&[
            "for-each-ref",
            "--format=%(refname)%09%(objectname)%09%(symref)",
            &format!("refs/remotes/{remote}/"),
        ])?;
        Ok(raw
            .lines()
            .filter_map(|line| {
                let (name, id) = line.strip_suffix('\t')?.split_once('\t')?;
                Some((name.to_owned(), id.to_owned()))
            })
            .collect())
    }
}

pub struct FetchSnapshot {
    repo: Repo,
    remote: String,
    before: Heads,
}

impl FetchSnapshot {
    pub fn capture(repo: &Repo, remote: &str) -> Result<Self> {
        Ok(Self {
            repo: repo.clone(),
            remote: remote.to_owned(),
            before: repo.remote_heads(remote)?,
        })
    }
    pub fn changes(self) -> Result<Value> {
        let after = self.repo.remote_heads(&self.remote)?;
        let mut added = 0;
        let mut updated = 0;
        for (name, id) in &after {
            match self.before.get(name) {
                None => added += 1,
                Some(previous) if previous != id => updated += 1,
                _ => {}
            }
        }
        let removed = self
            .before
            .keys()
            .filter(|name| !after.contains_key(*name))
            .count();
        Ok(json!({"added":added,"updated":updated,"removed":removed}))
    }
}
