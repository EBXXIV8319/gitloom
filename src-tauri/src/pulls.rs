use crate::{
    accounts::github_request,
    error::Result,
    process::Repo,
    repo::{check, valid_id},
    Request,
};
use serde_json::{json, Value};

pub fn slug(url: &str) -> Option<&str> {
    let path = [
        "https://github.com/",
        "git@github.com:",
        "ssh://git@github.com/",
    ]
    .iter()
    .find_map(|p| url.trim().strip_prefix(p))?
    .trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    (path.split('/').count() == 2
        && path.split('/').all(|s| {
            !matches!(s, "" | "." | "..")
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        }))
    .then_some(path)
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn summary(pr: &Value) -> Value {
    json!({"number":pr["number"],"title":pr["title"],"author":pr["user"]["login"],
        "state":if pr["merged_at"].is_string(){"merged"}else if pr["draft"]==true{"draft"}else{pr["state"].as_str().unwrap_or("")},
        "from":pr["head"]["label"],"to":pr["base"]["ref"],"sha":pr["head"]["sha"]})
}

pub(crate) fn review(diff: &Value, base: &str, head: &str) -> Result<Value> {
    let rows = diff["commits"].as_array().ok_or("无法核对远程提交。")?;
    let paths = diff["files"].as_array().ok_or("无法核对远程文件。")?;
    check(!rows.is_empty(), "没有新提交可供合并。")?;
    let commits:Vec<_>=rows.iter().map(|c|json!({"id":c["sha"],"title":c["commit"]["message"].as_str().unwrap_or_default().lines().next()})).collect();
    let files: Vec<_> = paths
        .iter()
        .map(|f| json!({"path":f["filename"],"status":f["status"]}))
        .collect();
    Ok(json!({"head":base,"id":head,"commits":commits,"files":files,"total":diff["total_commits"]}))
}

pub fn create_body(q: &Request, from: &str, to: &str) -> Result<Value> {
    check(
        !q.name.trim().is_empty()
            && !q.source.is_empty()
            && !q.upstream.is_empty()
            && (from != to || q.source != q.upstream),
        "请检查标题和源、目标分支。",
    )?;
    let mut data =
        json!({"title":q.name.trim(),"body":q.message,"base":q.upstream,"head":q.source});
    if from != to {
        let (owner, repo) = from.split_once('/').ok_or("源仓库无效")?;
        data["head"] = json!(format!("{owner}:{}", q.source));
        if to.split('/').next() == Some(owner) {
            data["head_repo"] = json!(repo)
        }
    }
    Ok(data)
}

impl Repo {
    pub fn remote_slug(&self, name: &str) -> Result<String> {
        check(
            !name.starts_with('-') && self.run(&["remote"])?.lines().any(|r| r == name),
            "未关联远程仓库。",
        )?;
        let url = self.run(&["remote", "get-url", name])?;
        Ok(slug(&url).ok_or("请选择 GitHub.com 远程仓库。")?.to_owned())
    }

    pub fn pulls(&self, q: &Request) -> Result<Value> {
        let repo = self.remote_slug(&q.remote)?;
        check(repo == q.route, "远程仓库已变化，请重新打开协作面板。")?;
        let number = q.slot.unwrap_or_default();
        let mut url = format!("https://github.com/{repo}/pulls");
        let mut query = String::from("state=open");
        if !q.source.is_empty() {
            self.run(&["check-ref-format", &format!("refs/heads/{}", q.source)])?;
            let from = self.remote_slug(&q.filter)?;
            check(from == q.file_state, "源仓库已变化。")?;
            let owner = from.split('/').next().unwrap();
            query = format!(
                "state=all&head={}",
                encode(&format!("{owner}:{}", q.source))
            );
            let mut web = tauri::Url::parse(&url).map_err(|_| "无效链接")?;
            web.query_pairs_mut()
                .append_pair("q", &format!("is:pr head:{}", q.source));
            url = web.into();
        }
        if q.tool == "web" {
            if number > 0 {
                url = format!("https://github.com/{repo}/pull/{number}");
            }
            crate::open_web(&url)?;
            return Ok(Value::Null);
        }
        let token = self.github_token(&q.account)?;
        let call = |endpoint: &str, data: Option<&Value>| {
            github_request(
                "github.com",
                &format!("repos/{repo}/{endpoint}"),
                token.as_deref(),
                data,
            )
        };
        match q.tool.as_str() {
            "list" => {
                let page = q.limit.unwrap_or(1).max(1);
                let list = call(&format!("pulls?{query}&per_page=30&page={page}"), None)?;
                Ok(Value::Array(
                    list.as_array()
                        .ok_or("PR 列表不可用。")?
                        .iter()
                        .map(summary)
                        .collect(),
                ))
            }
            "review" | "create" => {
                check(
                    q.confirmation == repo && !q.account.is_empty(),
                    "请确认目标仓库并选择账号。",
                )?;
                self.run(&["check-ref-format", &format!("refs/heads/{}", q.upstream)])?;
                let from = self.remote_slug(&q.filter)?;
                let body = create_body(q, &from, &repo)?;
                let viewer = github_request("github.com", "user", token.as_deref(), None)?;
                check(
                    viewer["login"]
                        .as_str()
                        .is_some_and(|s| s.eq_ignore_ascii_case(&q.account)),
                    "授权账号不匹配。",
                )?;
                let tip = |slug: &str, branch: &str| -> Result<String> {
                    let data = github_request(
                        "github.com",
                        &format!(
                            "repos/{slug}/git/ref/heads/{}",
                            branch.split('/').map(encode).collect::<Vec<_>>().join("/")
                        ),
                        token.as_deref(),
                        None,
                    )?;
                    let id = data["object"]["sha"].as_str().unwrap_or_default();
                    check(crate::repo::valid_id(id), "无法核对远程提交。")?;
                    Ok(id.to_owned())
                };
                let base = tip(&repo, &q.upstream)?;
                let head = tip(&from, &q.source)?;
                if q.tool == "review" {
                    let diff = call(&format!("compare/{base}...{head}"), None)?;
                    return review(&diff, &base, &head);
                }
                check(
                    base == q.head && head == q.id,
                    "远程分支已变化，请重新核对。",
                )?;
                Ok(summary(&call("pulls", Some(&body))?))
            }
            "detail" if number > 0 => {
                let pr = call(&format!("pulls/{number}"), None)?;
                let mut out = summary(&pr);
                out["body"] = pr["body"].clone();
                Ok(out)
            }
            "ci" if valid_id(&q.id) => {
                let checks = call(&format!("commits/{}/check-runs?per_page=100", q.id), None);
                let statuses = call(&format!("commits/{}/status?per_page=100", q.id), None);
                check(
                    checks.is_ok() || statuses.is_ok(),
                    "当前账号不能读取 CI 状态。",
                )?;
                Ok(
                    json!({"checks":checks.ok().map(|v|v["check_runs"].clone()),"statuses":statuses.ok().map(|v|v["statuses"].clone())}),
                )
            }
            "reviews" | "comments" | "inline" if number > 0 => {
                let endpoint = match q.tool.as_str() {
                    "reviews" => format!("pulls/{number}/reviews"),
                    "inline" => format!("pulls/{number}/comments"),
                    _ => format!("issues/{number}/comments"),
                };
                let page = q.limit.unwrap_or(1).max(1);
                call(&format!("{endpoint}?per_page=30&page={page}"), None)
            }
            _ => Err("未知的 PR 操作。".into()),
        }
    }
}
