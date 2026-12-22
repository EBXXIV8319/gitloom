use crate::{error::Result, process::Repo, repo::valid_path, Request};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{env, fs, path::PathBuf, process::Command};

impl Repo {
    pub fn operation(&self) -> Result<&'static str> {
        // Use the worktree's own Git directory, including in linked worktrees.
        let dir = PathBuf::from(self.run(&["rev-parse", "--absolute-git-dir"])?.trim_end());
        for (marker, op) in [
            ("rebase-merge", "rebase"),
            ("rebase-apply/rebasing", "rebase"),
            ("CHERRY_PICK_HEAD", "cherry-pick"),
            ("REVERT_HEAD", "revert"),
            ("MERGE_HEAD", "merge"),
        ] {
            if dir.join(marker).exists() {
                return Ok(op);
            }
        }
        Ok("")
    }

    fn conflict_path(&self, q: &Request) -> Result<PathBuf> {
        if !valid_path(&q.name)
            || self
                .run(&["ls-files", "--unmerged", "-z", "--", &q.name])?
                .is_empty()
        {
            return Err("该文件已不处于冲突状态，请刷新。".into());
        }
        let path = self.root.join(&q.name);
        if path.try_exists()?
            && (!path.is_file()
                || path.is_symlink()
                || !dunce::canonicalize(&path)?.starts_with(&self.root))
        {
            return Err("仅支持仓库内的普通文件，请使用 Git 终端处理该冲突。".into());
        }
        Ok(path)
    }

    pub fn inspect_conflict(&self, q: &Request) -> Result<Value> {
        let path = self.conflict_path(q)?;
        if !path.try_exists()? {
            return Ok(json!({"state":"deleted","markers":false,"deleted":true}));
        }
        let data = fs::read(path)?;
        let markers = !data.contains(&0)
            && data
                .split(|b| *b == b'\n')
                .any(|line| line.starts_with(b"<<<<<<< ") || line.starts_with(b">>>>>>> "));
        Ok(json!({"state":format!("{:x}",Sha256::digest(&data)),"markers":markers,"deleted":false}))
    }

    pub fn edit_conflict(&self, q: &Request) -> Result<Value> {
        let path = self.conflict_path(q)?;
        if !path.is_file() {
            return Err("文件已删除，若要保留删除结果，请直接标记已解决。".into());
        }
        let editor = PathBuf::from(env::var_os("WINDIR").ok_or("找不到 Windows 目录")?)
            .join("System32/notepad.exe");
        Command::new(editor).arg(path).spawn()?;
        Ok(Value::Null)
    }
}
