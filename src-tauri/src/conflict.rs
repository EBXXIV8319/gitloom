use crate::repo::check;
use crate::{error::Result, process::Repo, repo::valid_path, Request};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{Read, Write},
    path::PathBuf,
    process::Command,
};

const LIMIT: usize = 2 * 1024 * 1024;
fn markers(data: &[u8]) -> bool {
    !data.contains(&0)
        && data.split(|b| *b == b'\n').any(|line| {
            let Some(&first) = line.first() else {
                return false;
            };
            if !matches!(first, b'<' | b'>' | b'|') {
                return false;
            }
            let n = line.iter().take_while(|&&b| b == first).count();
            n >= 7 && (n == line.len() || line[n].is_ascii_whitespace())
        })
}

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
        if path.is_symlink()
            || !dunce::canonicalize(path.parent().unwrap())?.starts_with(&self.root)
        {
            return Err("不允许通过链接写入冲突文件。".into());
        }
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
        // Do not allocate an entire binary asset just to detect an external edit.
        let mut input = fs::File::open(path)?;
        let mut hash = Sha256::new();
        let mut buffer = vec![0; 65536];
        let mut prefix = Vec::new();
        let (mut binary, mut found) = (false, false);
        loop {
            let count = input.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            let chunk = &buffer[..count];
            hash.update(chunk);
            binary |= chunk.contains(&0);
            if !binary && !found {
                for line in chunk.split_inclusive(|&b| b == b'\n') {
                    let n = (64 - prefix.len()).min(line.len());
                    prefix.extend_from_slice(&line[..n]);
                    if line.ends_with(b"\n") {
                        found |= markers(&prefix);
                        prefix.clear();
                    }
                }
            }
        }
        let has_markers = !binary && (found || markers(&prefix));
        Ok(json!({"state":format!("{:x}",hash.finalize()),"markers":has_markers,"deleted":false}))
    }

    pub fn conflict_view(&self, q: &Request) -> Result<Value> {
        let path = self.conflict_path(q)?;
        let mut result = self.inspect_conflict(q)?;
        let mut binary = false;
        let read = |data: Vec<u8>, binary: &mut bool| {
            if data.len() > LIMIT || data.contains(&0) || std::str::from_utf8(&data).is_err() {
                *binary = true;
                Value::Null
            } else {
                json!(std::str::from_utf8(&data).unwrap())
            }
        };
        if path.is_file() && path.metadata()?.len() > LIMIT as u64 {
            binary = true;
        } else if path.is_file() {
            let data = fs::read(&path)?;
            check(
                result["state"] == format!("{:x}", Sha256::digest(&data)),
                "文件已改变，请重试。",
            )?;
            result["work"] = read(data, &mut binary);
        }
        let mut stages = json!({});
        for record in self
            .run(&["ls-files", "--unmerged", "-z", "--", &q.name])?
            .split_terminator('\0')
        {
            let fields: Vec<_> = record
                .split_once('\t')
                .ok_or("无效的冲突记录")?
                .0
                .split_whitespace()
                .collect();
            let [mode, id, stage] = fields[..] else {
                return Err("无效的索引记录".into());
            };
            check(
                matches!(mode, "100644" | "100755"),
                "链接与子模块冲突请使用 Git 终端处理。",
            )?;
            let size = self
                .run(&["cat-file", "-s", id])?
                .trim()
                .parse::<usize>()
                .map_err(|_| "无法确定文件大小")?;
            let content = if size > LIMIT {
                binary = true;
                Value::Null
            } else {
                read(self.blob(id)?, &mut binary)
            };
            stages[stage] = json!({"id":id,"size":size,"text":content});
        }
        result["stages"] = stages;
        result["binary"] = json!(binary);
        result["index"] = json!(self.index()?);
        if q.op == "conflictView" {
            let incoming = match q.operation.as_str() {
                "merge" => "MERGE_HEAD",
                "rebase" => "REBASE_HEAD",
                "cherry-pick" => "CHERRY_PICK_HEAD",
                _ => "",
            };
            if !incoming.is_empty() {
                if let Ok(id) = self.run(&["rev-parse", "--verify", incoming]) {
                    let id = id.trim();
                    let name = self
                        .run(&[
                            "for-each-ref",
                            "--points-at",
                            id,
                            "--format=%(refname:short)",
                            "refs/heads",
                            "refs/remotes",
                        ])
                        .unwrap_or_default();
                    result["incoming"] = json!(format!(
                        "{} {}",
                        name.lines().next().unwrap_or(incoming),
                        &id[..8]
                    ));
                }
            }
            result["renames"] = json!(self.conflict_renames(q));
        }
        Ok(result)
    }

    // Git may expose one rename/rename conflict as three independent index paths.
    fn conflict_renames(&self, q: &Request) -> Vec<String> {
        let other = match q.operation.as_str() {
            "merge" => "MERGE_HEAD",
            "rebase" => "REBASE_HEAD",
            "cherry-pick" => "CHERRY_PICK_HEAD",
            _ => return Vec::new(),
        };
        let base = if other == "MERGE_HEAD" {
            self.run(&["merge-base", "HEAD", other])
        } else {
            self.run(&["rev-parse", &format!("{other}^")])
        };
        let Ok(base) = base else { return Vec::new() };
        let mut pairs = Vec::new();
        for side in ["HEAD", other] {
            let Ok(raw) = self.run(&[
                "diff",
                "-M",
                "--diff-filter=R",
                "--name-status",
                "-z",
                base.trim(),
                side,
                "--",
            ]) else {
                continue;
            };
            for pair in raw
                .split_terminator('\0')
                .collect::<Vec<_>>()
                .chunks_exact(3)
            {
                pairs.push((pair[1].to_owned(), pair[2].to_owned()));
            }
        }
        pairs
            .iter()
            .filter(|(src, dst)| {
                src == &q.name
                    || dst == &q.name
                    || pairs.iter().any(|(a, b)| a == src && b == &q.name)
            })
            .map(|(a, b)| format!("{a} → {b}"))
            .collect()
    }

    pub fn check_resolution(&self, q: &Request) -> Result<()> {
        let view = self.conflict_view(q)?;
        check(
            view["state"] == q.file_state,
            "文件已在外部修改，请重新打开合并编辑器。",
        )?;
        let stages = &view["stages"];
        match q.mode.as_str() {
            "edit" => check(
                view["binary"] == false
                    && view["deleted"] == false
                    && q.text.len() <= LIMIT
                    && !q.text.contains('\0')
                    && !markers(q.text.as_bytes()),
                "无法保存：请检查残留冲突标记、文件格式或大小。",
            ),
            "ours" | "theirs" => check(
                !stages[if q.mode == "ours" { "2" } else { "3" }].is_null(),
                "所选版本不存在。",
            ),
            "delete" => check(
                stages["2"].is_null() || stages["3"].is_null(),
                "当前不是删除或重命名冲突。",
            ),
            "external" => Ok(()),
            _ => Err("未知的冲突处理方式。".into()),
        }
    }

    pub fn write_resolution(&self, q: &Request) -> Result<()> {
        let path = self.conflict_path(q)?;
        let mut file = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
        file.write_all(q.text.as_bytes())?;
        file.flush()?;
        check(
            self.inspect_conflict(q)?["state"] == q.file_state,
            "文件已变化，未覆盖。",
        )?;
        file.persist(path)
            .map_err(|_| "写入合并结果失败，文件可能被占用。")?;
        Ok(())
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
