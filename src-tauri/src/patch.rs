use crate::{
    error::Result,
    process::Repo,
    repo::{check, valid_path},
    terminal::Commands,
    Request,
};
use std::{collections::HashSet, fs, io::Write};
use tempfile::NamedTempFile;

pub struct Patch {
    file: NamedTempFile,
    pub body: String,
}

impl Patch {
    pub fn commands(&self, q: &Request) -> Commands {
        let mut args = vec!["apply", "--recount", "--whitespace=nowarn"];
        if matches!(q.tool.as_str(), "stageLines" | "unstageLines") {
            args.push("--cached")
        }
        if matches!(q.tool.as_str(), "unstageLines" | "discardLines") {
            args.push("--reverse")
        }
        let mut line: Vec<String> = args.into_iter().map(String::from).collect();
        line.push(self.file.path().to_string_lossy().into_owned());
        vec![line]
    }
    pub fn verify(&self, r: &Repo, q: &Request) -> Result<()> {
        check(
            r.patch_body(q)? == self.body && fs::read_to_string(self.file.path())? == self.body,
            "补丁或文件已变化，请重新选择。",
        )
    }
}

fn text_patch(name: &str, old: Option<&str>, new: &str) -> String {
    let before = old.unwrap_or("");
    let mut s = if old.is_none() {
        format!("diff --git a/{name} b/{name}\nnew file mode 100644\n--- /dev/null\n+++ b/{name}\n")
    } else {
        format!("--- a/{name}\t\n+++ b/{name}\t\n")
    };
    s += &format!(
        "@@ -{},{} +{},{} @@\n",
        usize::from(!before.is_empty()),
        before.lines().count(),
        usize::from(!new.is_empty()),
        new.lines().count()
    );
    for (sign, text) in [('-', before), ('+', new)] {
        for line in text.split_inclusive('\n') {
            s.push(sign);
            s.push_str(line);
            if !line.ends_with('\n') {
                s += "\n\\ No newline at end of file\n";
            }
        }
    }
    s
}

// Keep unselected deletions as context for staging; the inverse applies to -R.
fn pick(raw: &str, selected: &[usize], reverse: bool) -> Result<String> {
    let (header, body) = raw.split_once("\n@@ ").ok_or("没有可用的文本差异。")?;
    let body = format!("@@ {body}");
    let indices: HashSet<_> = selected.iter().copied().collect();
    let mut out = format!("{header}\n");
    let mut hunk = String::new();
    let mut changed = 0;
    let mut used = 0;
    let mut kept = false;
    for (i, line) in body.split_inclusive('\n').enumerate() {
        if line.starts_with("@@ ") {
            if changed > 0 {
                out += &hunk;
            }
            changed = 0;
            hunk = line.into();
            kept = false;
            continue;
        }
        let sign = line.as_bytes()[0];
        match sign {
            b'+' | b'-' if indices.contains(&i) => {
                used += 1;
                changed += 1;
                kept = true;
                hunk += line;
            }
            b'+' | b'-' => {
                kept = if reverse { sign == b'+' } else { sign == b'-' };
                if kept {
                    hunk.push(' ');
                    hunk += &line[1..];
                }
            }
            b'\\' => {
                if kept {
                    hunk += line
                }
            }
            _ => {
                kept = true;
                hunk += line;
            }
        }
    }
    if changed > 0 {
        out += &hunk;
    }
    check(used > 0 && used == indices.len(), "请选择有效的增删行。")?;
    Ok(out)
}

impl Repo {
    pub fn prepare_patch(&self, q: &Request) -> Result<Patch> {
        let body = self.patch_body(q)?;
        let mut file = tempfile::Builder::new()
            .prefix("GitLoom-")
            .suffix(".patch")
            .tempfile()?;
        file.write_all(body.as_bytes())?;
        file.flush()?;
        Ok(Patch { file, body })
    }
    fn patch_body(&self, q: &Request) -> Result<String> {
        if q.action == "init" {
            let mut body = String::new();
            for file in &q.templates {
                let (name, text) = match file.as_str() {
                    "readme" => (
                        "README.md",
                        format!(
                            "# {}\n",
                            self.root.file_name().unwrap_or_default().to_string_lossy()
                        ),
                    ),
                    "mit" => (
                        "LICENSE",
                        include_str!("../templates/mit.txt")
                            .replace("\r\n", "\n")
                            .replace(
                                "{year and holder}",
                                &format!(
                                    "{} {}",
                                    chrono::Local::now().format("%Y"),
                                    q.message.trim()
                                ),
                            ),
                    ),
                    "node" => (".gitignore", "node_modules/\ndist/\n.env\n*.log\n".into()),
                    "rust" => (".gitignore", "target/\n.env\n*.log\n".into()),
                    "python" => (".gitignore", "__pycache__/\n.venv/\n*.pyc\n.env\n".into()),
                    _ => return Err("未知模板".into()),
                };
                check(
                    !self.root.join(name).try_exists()?,
                    "模板文件已存在，请取消对应选项。",
                )?;
                body += &text_patch(name, None, &text);
            }
            return Ok(body);
        }
        let name = &q.name;
        check(
            valid_path(name) && !name.contains(['\n', '\r', '\t']),
            "无效的文件名。",
        )?;
        if q.tool == "ignore" {
            check(
                name == ".gitignore" && !q.message.contains('\0'),
                "忽略规则无效。",
            )?;
            let path = self.root.join(name);
            check(!path.is_symlink(), "不支持修改链接文件。")?;
            let old = if path.try_exists()? {
                Some(fs::read_to_string(path)?)
            } else {
                None
            };
            check(
                old.as_deref().unwrap_or("") == q.text,
                "忽略文件已更新，请重新打开。",
            )?;
            check(q.text != q.message, "忽略规则没有改变。")?;
            return Ok(text_patch(name, old.as_deref(), &q.message));
        }
        check(
            matches!(
                q.tool.as_str(),
                "stageLines" | "unstageLines" | "discardLines"
            ) && q.staged == (q.tool == "unstageLines"),
            "无效的补丁操作。",
        )?;
        check(
            q.id.is_empty() && !q.text.contains('\u{fffd}') && self.diff(q)? == q.text,
            "文件内容已变化，请刷新后重新选择。",
        )?;
        let mut args = vec![
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "--no-color",
            "-U4",
        ];
        if q.staged {
            args.push("--cached")
        }
        args.extend(["--", name]);
        let mut raw = self.run(&args)?;
        if raw.is_empty() && !q.staged {
            check(q.tool == "stageLines", "未跟踪文件请直接删除或暂存。")?;
            let new = fs::read_to_string(self.root.join(name))?.replace("\r\n", "\n");
            let lines: Vec<_> = new
                .split_inclusive('\n')
                .enumerate()
                .filter(|(i, _)| q.lines.contains(&(i + 1)))
                .map(|(_, s)| s)
                .collect();
            check(!lines.is_empty(), "请选择新增行。")?;
            return Ok(text_patch(name, None, &lines.concat()));
        }
        check(
            !raw.contains('\u{fffd}') && !raw.contains("Subproject commit "),
            "该文件不支持部分操作。",
        )?;
        let (_, body) = raw.split_once("\n@@ ").ok_or("无法读取文本差异。")?;
        check(
            q.text == format!("@@ {body}"),
            "差异过长或文件已更新，请重新选择。",
        )?;
        // A partial reverse of an added file edits the index entry instead of deleting it.
        let partial = q.lines.len()
            != body
                .lines()
                .skip(1)
                .filter(|s| s.starts_with(['+', '-']))
                .count();
        if partial
            && ((q.staged && raw.contains("\nnew file mode "))
                || (!q.staged && raw.contains("\ndeleted file mode ")))
        {
            raw = format!("--- a/{name}\t\n+++ b/{name}\t\n@@ {body}");
        }
        pick(&raw, &q.lines, q.tool != "stageLines")
    }
}
