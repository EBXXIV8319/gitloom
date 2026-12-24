use crate::{
    error::Result,
    process::Repo,
    repo::{check, valid_id},
    Request,
};
use serde_json::{json, Value};

impl Repo {
    pub fn check_tip(&self, reference: &str, id: &str) -> Result<()> {
        check(
            (reference.starts_with("refs/heads/") || reference.starts_with("refs/remotes/"))
                && self
                    .run(&["show-ref", "--verify", "--hash", reference])?
                    .trim()
                    == id,
            "目标分支已变化，请刷新后重新比较。",
        )
    }

    pub fn comparison(&self, q: &Request) -> Result<Value> {
        check(
            valid_id(&q.head) && valid_id(&q.id) && self.head()?.1 == q.head,
            "当前提交已变化或尚无提交。",
        )?;
        self.check_tip(&q.upstream, &q.id)?;
        let range = format!("{}...{}", q.head, q.id);
        let counts = self.run(&["rev-list", "--left-right", "--count", &range])?;
        let counts: Vec<_> = counts
            .split_whitespace()
            .filter_map(|s| s.parse::<usize>().ok())
            .collect();
        check(counts.len() == 2, "无法读取分支差异。")?;
        let limit = q.limit.unwrap_or(100).clamp(1, 5000);
        let history = |from: &str, to: &str| -> Result<Vec<Value>> {
            let raw = self.run(&[
                "log",
                "--no-show-signature",
                "--format=%H%x00%s",
                "-z",
                &format!("--max-count={limit}"),
                &format!("{from}..{to}"),
                "--",
            ])?;
            Ok(raw
                .split_terminator('\0')
                .collect::<Vec<_>>()
                .chunks_exact(2)
                .map(|v| json!({"id":v[0],"title":v[1]}))
                .collect())
        };
        let diff = self.run(&[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "-M",
            "--numstat",
            "-z",
            &q.head,
            &q.id,
            "--",
        ])?;
        let mut fields = diff.split_terminator('\0');
        let mut files = Vec::new();
        while let Some(stat) = fields.next() {
            let parts: Vec<_> = stat.splitn(3, '\t').collect();
            let [add, del, name] = parts[..] else {
                return Err("文件统计格式错误。".into());
            };
            // In -z mode a rename has an empty name, then two NUL-delimited paths.
            let path = if name.is_empty() {
                format!(
                    "{} → {}",
                    fields.next().ok_or("缺少原路径")?,
                    fields.next().ok_or("缺少目标路径")?
                )
            } else {
                name.to_owned()
            };
            files.push(json!({"path":path,"added":add.parse::<usize>().ok(),"removed":del.parse::<usize>().ok()}));
        }
        let bases = self
            .run(&["merge-base", "--all", &q.head, &q.id])
            .or_else(|e| {
                if e.code == 1 {
                    Ok(String::new())
                } else {
                    Err(e)
                }
            })?;
        Ok(
            json!({"bases":bases.lines().collect::<Vec<_>>(),"ahead":counts[0],"behind":counts[1],"files":files,
            "local":history(&q.id,&q.head)?,"incoming":history(&q.head,&q.id)?}),
        )
    }
}
