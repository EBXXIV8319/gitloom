use crate::Request;
use chrono::Utc;
use regex::Regex;
use serde_json::{json, Value};
use std::{fs, io, path::Path};

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug)]
pub struct Error {
    pub message: String,
    pub command: String,
    pub code: Value,
}
impl Error {
    pub fn git(command: &str, code: impl Into<Value>, message: &str) -> Self {
        Self {
            message: message.into(),
            command: command.into(),
            code: code.into(),
        }
    }
}
impl From<&str> for Error {
    fn from(message: &str) -> Self {
        Self::git("", Value::Null, message)
    }
}
impl From<io::Error> for Error {
    fn from(e: io::Error) -> Self {
        Self::git(
            "",
            if e.kind() == io::ErrorKind::PermissionDenied {
                "EACCES"
            } else {
                "IO"
            },
            &e.to_string(),
        )
    }
}

fn operation(op: &str) -> &'static str {
    match op {
        "forceDeleteBranch" => "强制删除本地分支",
        "previewDelete" => "检查未合入提交",
        "stage" => "暂存文件",
        "stageGroup" => "批量暂存",
        "unstage" => "取消暂存",
        "unstageGroup" => "批量取消暂存",
        "commit" => "提交",
        "push" => "推送",
        "pull" => "拉取",
        "fetch" => "抓取",
        "switch" => "切换分支",
        "create" => "创建分支",
        "deleteBranch" => "删除分支",
        "merge" => "合并",
        "stash" => "贮藏",
        "apply" => "恢复贮藏",
        "resolve" => "标记冲突已解决",
        "continueOp" => "继续 Git 操作",
        "abortOp" => "中止 Git 操作",
        "pop" => "恢复并移除贮藏",
        "dropStash" => "删除贮藏",
        "stashBranch" => "从贮藏创建分支",
        "clearStashes" => "清空贮藏",
        "identity" => "设置身份",
        "open" => "打开仓库",
        "init" => "初始化仓库",
        "connection" => "远程仓库与认证",
        "demo" => "打开练习仓库",
        "state" => "刷新仓库",
        "files" => "查看文件",
        "diff" => "查看差异",
        _ => "Git 操作",
    }
}

pub(crate) fn redact(mut text: String) -> String {
    for (pattern, replace) in [
        // Strip ConPTY window titles and cursor/status controls before matching Git errors.
        (r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)", ""),
        (r"\x1b\[[0-?]*[ -/]*[@-~]", ""),
        (
            r"(?i)(?:proxy-)?authorization\s*:[^\r\n]*",
            "Authorization: ***",
        ),
        (r#"(?i)([a-z][\w+.-]*://)[^/\s'"]*@"#, "$1***@"),
        (r#"(?i)(https?://[^\s?'"]+)\?[^'"\s]*"#, "$1?***"),
        (
            r"(?i)\b(?:gh[pousr]_|github_pat_|glpat-|gitea_)[\w-]+",
            "***",
        ),
        (
            r"(?i)\b(password|passwd|token|access_token|api[_-]?key|secret)\s*[:=]\s*\S+",
            "$1=***",
        ),
        (r"(?i)([a-z]:[\\/]Users[\\/])[^\\/\r\n]+", "$1***"),
    ] {
        text = Regex::new(pattern)
            .unwrap()
            .replace_all(&text, replace)
            .into_owned();
    }
    text
}
fn matches(pattern: &str, s: &str) -> bool {
    Regex::new(pattern).unwrap().is_match(s)
}
fn advice(s: &str, cmd: &str, code: &Value) -> [&'static str; 3] {
    let remote = matches!(cmd, "fetch" | "push" | "pull" | "clone");
    if matches(r"(?i)not a git repository", s) {
        return [
            "该路径不是仓库",
            "检查选择的目录是否包含项目的版本记录。",
            "已有项目请选择正确的仓库目录；新项目可先初始化。",
        ];
    }
    if matches(r"(?i)would be overwritten by (checkout|merge|switch)", s) {
        return [
            "本地修改会被覆盖",
            "按下方文件列表核对未提交的内容。",
            "先提交或贮藏要保留的改动，再重新预览。",
        ];
    }
    if matches(r"(?i)not fully merged|is not merged", s) {
        return [
            "分支仍有未合并的提交",
            "先比较目标分支与当前分支的独有提交。",
            "保留需要的提交，合并后再尝试普通删除。",
        ];
    }
    if matches(r"(?i)could not resolve host|could not resolve hostname", s) {
        return [
            "无法解析远程主机名",
            "核对远程地址中的主机名。",
            "确认网络和代理能访问该主机，再重新连接。",
        ];
    }
    if matches(
        r"(?i)index\.lock.*(?:file exists|已存在)|another git process",
        s,
    ) {
        return ["暂存区被锁定","等待其他 Git 操作结束，关闭正在提交的编辑器窗口。","刷新后重试。如果仍然失败，先确认没有 Git 进程在操作这个仓库，再检查残留的 .git/index.lock。"];
    }
    if matches(
        r"(?i)permission denied\s*\([^)]*(?:publickey|keyboard-interactive)|no supported authentication methods",
        s,
    ) {
        return [
            "SSH 身份验证失败",
            "确认使用的是托管平台账号对应的 SSH 密钥，并检查密钥是否已加载。",
            "在平台的 SSH 密钥设置中核对公钥，再检查该账号是否有仓库权限。",
        ];
    }
    if matches(
        r"(?i)host key verification failed|remote host identification has changed",
        s,
    ) {
        return [
            "SSH 主机身份无法确认",
            "先向托管平台或管理员核对主机地址和指纹。",
            "确认无误后再更新本机的主机记录，不要跳过身份校验。",
        ];
    }
    if matches(
        r"(?i)authentication failed|terminal prompts disabled|could not read (?:username|password)|invalid username or (?:password|token)|\b401\b|身份验证失败",
        s,
    ) {
        return [
            "远程登录未通过",
            "在浏览器中用预期账号打开远程仓库，确认能访问该项目。",
            "用 Git 凭据管理器重新登录对应站点；若平台要求令牌，请核对有效期和仓库权限。",
        ];
    }
    if matches(r"(?i)protected branch|GH006|GH013|分支保护", s) {
        return [
            "远程分支受保护",
            "新建一个本地分支并推送到同名远程分支。",
            "在托管平台创建合并请求，按仓库规则完成审核。",
        ];
    }
    if matches(
        r"(?i)403\b|write access to repository not granted|permission to .+ denied to|remote:.*(?:permission denied|not allowed to push)",
        s,
    ) {
        return [
            "远程拒绝访问",
            "核对远程仓库地址，以及 Git 当前使用的账号。",
            "请仓库管理员确认该账号的读写权限；推送时还需检查分支保护规则。",
        ];
    }
    if matches(
        r"(?i)repository .*not found|does not appear to be a git repository|couldn.t find remote ref",
        s,
    ) {
        return [
            "找不到远程仓库或分支",
            "核对远程地址、分支名称及仓库是否仍然存在。",
            "私有仓库也可能对未授权账号显示不存在，请确认当前账号有读取权限。",
        ];
    }
    if matches(
        r"(?i)non-fast-forward|fetch first|not possible to fast-forward|diverg|无法快进",
        s,
    ) {
        return [
            "分支无法直接快进",
            "先抓取并查看本地和远程的提交历史。",
            "仅远程领先时可拉取；双方都有新提交时需先合并或变基，避免强制推送。",
        ];
    }
    if matches(r"(?i)dubious ownership", s) {
        return [
            "仓库所有者与当前用户不一致",
            "核对仓库来源、文件夹所有者和当前 Windows 账号。",
            "仅在确认可信后处理这个目录的所有权或信任设置。",
        ];
    }
    if matches(r"(?i)already exists", s) {
        return [
            "名称或文件已存在",
            "查看日志中的冲突名称，确认是否已经创建。",
            "已有分支可直接切换，否则换用新名称。",
        ];
    }
    if matches(
        r"(?i)author identity unknown|unable to auto-detect email",
        s,
    ) {
        return [
            "未设置提交身份",
            "打开「仓库设置」，填写提交者姓名和邮箱。",
            "保存后重新提交。",
        ];
    }
    if matches(
        r"(?i)could not resolve|failed to connect|connection (?:refused|reset|timed out)|network is unreachable",
        s,
    ) || code == "TIMEOUT"
    {
        return [
            "连接或操作超时、未完成",
            if remote {
                "检查网络、远程地址、代理及公司 VPN。"
            } else {
                "检查 Git 是否仍在运行，或有提交钩子在等待输入。"
            },
            "先刷新并确认操作是否已生效，再决定是否重试。",
        ];
    }
    if matches(
        r"(?i)permission denied|access is denied|unable to unlink|sharing violation|拒绝访问|权限不够",
        s,
    ) || code == "EACCES"
    {
        if remote
            && !matches(
                r"(?i)unable to (?:open|create|unlink)|could not open|\.git[\\/]|error: open|cannot open",
                s,
            )
        {
            return [
                "读取或写入时被拒绝访问",
                "展开日志，确认是远程服务拒绝登录，还是本机路径无法读写。",
                "远程错误请核对账号和仓库权限；本地错误请关闭占用文件的程序并检查目录权限。",
            ];
        }
        return [
            "本地文件访问被拒绝",
            "查看下方报错中的路径，关闭可能独占文件的编辑器、构建或同步进程。",
            if cmd == "add" {
                "确认文件可读、.git 目录可写。可先单独暂存其他文件；若是无需提交的临时文件，再考虑加入 .gitignore。"
            } else {
                "检查当前账号对该文件和 .git 目录的读写权限，再刷新仓库。"
            },
        ];
    }
    [
        "命令执行失败",
        "核对下方报错中的路径、分支和命令参数。",
        "刷新仓库确认哪些改动已经生效，修正后再预览。",
    ]
}
pub fn list(data: &Path) -> Vec<Value> {
    fs::read(data.join("Logs/git-errors.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

pub fn response(error: Error, q: &Request, data: &Path) -> Value {
    if error.code.is_null() {
        return json!({"error":error.message});
    }
    let mut detail = redact(error.message);
    let [title, step1, step2] = advice(&detail, &error.command, &error.code);
    let remedy = match title {
        "暂存区被锁定" => "refresh",
        "分支无法直接快进" | "分支仍有未合并的提交" => "compare",
        "未设置提交身份" => "identity",
        "SSH 身份验证失败"
        | "远程登录未通过"
        | "远程拒绝访问"
        | "远程分支受保护"
        | "找不到远程仓库或分支" => "transport",
        _ => "",
    };
    let summary = if title == "命令执行失败" {
        let lines = || detail.lines().map(str::trim).filter(|s| !s.is_empty());
        lines()
            .find(|s| s.starts_with("fatal:") || s.starts_with("error:"))
            .or_else(|| lines().next())
            .unwrap_or(title)
            .chars()
            .take(180)
            .collect::<String>()
    } else {
        title.into()
    };
    let count = detail.chars().count();
    if count > 8000 {
        detail = format!(
            "{}\n… 中间内容已截断 …\n{}",
            detail.chars().take(4000).collect::<String>(),
            detail.chars().skip(count - 4000).collect::<String>()
        )
    }
    let now = Utc::now();
    let op = if q.action.is_empty() {
        &q.op
    } else {
        &q.action
    };
    let mut entry = json!({"id":now.timestamp_nanos_opt().unwrap_or_default().to_string(),"time":now.to_rfc3339(),
        "remedy":remedy,"operation":operation(op),"command":error.command,"code":error.code,"title":summary,"steps":[step1,step2],"detail":detail});
    if !q.cwd.as_os_str().is_empty() {
        entry["repoKey"] = json!(crate::journal::path_key(&q.cwd));
        entry["branch"] = json!(q.branch);
        let target = match q.action.as_str() {
            "deleteBranch" => format!("refs/heads/{}", q.name),
            "push" | "pull" if !q.remote.is_empty() => {
                let name = q
                    .source
                    .strip_prefix("refs/heads/")
                    .unwrap_or(if q.name.is_empty() {
                        &q.branch
                    } else {
                        &q.name
                    });
                format!("refs/remotes/{}/{name}", q.remote)
            }
            _ => String::new(),
        };
        if !target.is_empty()
            && crate::repo::valid_path(&target)
            && redact(target.clone()) == target
        {
            entry["ref"] = json!(target);
        }
    }
    let mut records = list(data);
    records.truncate(49);
    records.insert(0, entry.clone());
    if fs::write(
        data.join("Logs/git-errors.json"),
        serde_json::to_vec_pretty(&records).unwrap(),
    )
    .is_err()
    {
        entry["unsaved"] = json!(true);
    }
    json!({"error":summary,"diagnostic":entry})
}
