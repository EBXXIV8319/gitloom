use crate::{error::Result, process::Repo, repo::check, terminal::Commands, Request};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::Write,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};
use wait_timeout::ChildExt;

const HIDDEN: u32 = 0x08000000;
fn host(q: &Request) -> Result<&str> {
    let h = if q.host.is_empty() {
        "github.com"
    } else {
        q.host.as_str()
    };
    check(
        h.split('.').all(|s| {
            !s.is_empty()
                && !s.starts_with('-')
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        }),
        "请输入主机名，不含协议、端口或路径。",
    )?;
    Ok(h)
}
pub(crate) fn username(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('-')
        && s.len() <= 100
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}
fn secret(s: &str) -> bool {
    regex::Regex::new(r"(?i)(?:gh[pousr]_|github_pat_|glpat-|https?://[^/\s]*@|(?:access_token|password|authorization:|--pat|--token)[ =:])").unwrap().is_match(s)
}
pub fn reject_secrets(q: &Request) -> Result<()> {
    if (q.action == "manual" && secret(&q.text))
        || (q.action == "connection" && [&q.source, &q.text, &q.account].iter().any(|s| secret(s)))
    {
        return Err("请勿在地址或命令中填写凭据。请使用「账号与认证」。".into());
    }
    Ok(())
}

fn address(s: &str) -> Result<()> {
    check(
        !s.is_empty() && !s.starts_with('-') && !s.contains(['\r', '\n', '\0']) && !secret(s),
        "仓库地址无效，不能包含密码或令牌。",
    )?;
    if Path::new(s).is_absolute() || s.starts_with("../") || s.starts_with("./") {
        return Ok(());
    }
    if !s.contains("://")
        && s.split_once(':')
            .is_some_and(|(h, p)| h.contains('@') && !h.contains(' ') && !p.is_empty())
    {
        return Ok(());
    }
    let url = tauri::Url::parse(s).map_err(|_| "请输入有效的 HTTPS、SSH 或本地仓库地址。")?;
    check(
        matches!(url.scheme(), "https" | "http" | "ssh" | "git" | "file")
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && (url.scheme() == "ssh" || url.username().is_empty()),
        "不支持该协议或地址含凭据、查询参数。",
    )
}
fn safe_url(s: &str) -> String {
    if secret(s)
        || s.contains('?')
        || s.split_once("://").is_some_and(|(_, v)| {
            v.split('/')
                .next()
                .is_some_and(|auth| auth.contains(':') && auth.contains('@'))
        })
    {
        "[地址含敏感信息，已隐藏]".into()
    } else {
        s.into()
    }
}
fn cmd(args: &[&str]) -> Vec<String> {
    args.iter().map(|s| s.to_string()).collect()
}
fn sys(name: &str) -> Result<PathBuf> {
    Ok(
        PathBuf::from(env::var_os("WINDIR").ok_or("无法定位 Windows")?)
            .join("System32")
            .join(name),
    )
}
fn ssh_exe(repo: &Repo, name: &str) -> Result<PathBuf> {
    let system = sys(&format!("OpenSSH/{name}.exe"))?;
    let bundled = repo
        .exe
        .parent()
        .and_then(Path::parent)
        .map(|p| p.join(format!("usr/bin/{name}.exe")));
    Ok(bundled.filter(|p| p.is_file()).unwrap_or(system))
}

impl Repo {
    pub(crate) fn transport_label(&self, url: &str) -> String {
        if url.starts_with("https://") && safe_url(url) == url {
            let name = self
                .run(&["config", "--get-urlmatch", "credential.username", url])
                .unwrap_or_default();
            let name = name.trim();
            if username(name) && !secret(name) {
                return format!("HTTPS 指定账号：{name}");
            }
            return "HTTPS：使用系统凭据".into();
        }
        if url.starts_with("ssh://")
            || (!url.contains("://") && url.contains('@') && !Path::new(url).is_absolute())
        {
            return "SSH：使用系统密钥配置".into();
        }
        "使用 Git 默认传输配置".into()
    }

    fn read_setting(&self, scope: &str, key: &str) -> String {
        self.run(&["config", scope, "--get", key])
            .unwrap_or_default()
            .trim()
            .into()
    }
    pub(crate) fn gcm(&self) -> Command {
        let mut c = Command::new(&self.exe);
        c.arg("credential-manager")
            .current_dir(self.exe.parent().unwrap())
            .creation_flags(HIDDEN)
            .env("GCM_INTERACTIVE", "never")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GCM_CREDENTIAL_STORE", "wincredman");
        c
    }

    pub fn accounts(&self, q: &Request) -> Result<Value> {
        let h = host(q)?;
        let url = format!("https://{h}");
        let available = self
            .gcm()
            .args(["--version"])
            .output()
            .is_ok_and(|o| o.status.success());
        let list = self
            .gcm()
            .args(["github", "list", "--url", &url, "--no-ui"])
            .output()
            .ok()
            .filter(|o| o.status.success());
        let names: Vec<String> = list
            .as_ref()
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .map(str::trim)
                    .filter(|s| username(s))
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        let key = format!("credential.{url}.username");
        let helpers = self
            .run(&["config", "--get-all", "credential.helper"])
            .unwrap_or_default();
        let manager = helpers.lines().any(|l| l.contains("manager"));
        let dir = PathBuf::from(env::var_os("USERPROFILE").unwrap_or_default()).join(".ssh");
        let keys: Vec<_> = fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let path = e.path();
                if path.extension()?.to_str()? == "pub"
                    && path.file_name()?.to_str()?.starts_with("id_")
                {
                    Some(path.file_name()?.to_string_lossy().to_string())
                } else {
                    None
                }
            })
            .collect();
        let agent = Command::new(ssh_exe(self, "ssh-add")?)
            .creation_flags(HIDDEN)
            .arg("-l")
            .output()
            .ok();
        let agent = match agent {
            Some(o) if o.status.success() => format!(
                "已连接 · {} 个身份",
                String::from_utf8_lossy(&o.stdout).lines().count()
            ),
            Some(o) if o.status.code() == Some(1) => "已连接 · 无身份".into(),
            _ => "未连接".into(),
        };
        Ok(
            json!({"host":h,"gcm":available,"manager":manager,"accounts":names,"listOk":list.is_some(),
            "bound":self.read_setting("--local",&key),"globalAccount":self.read_setting("--global",&key),
            "globalName":self.read_setting("--global","user.name"),"globalEmail":self.read_setting("--global","user.email"),
            "localName":self.read_setting("--local","user.name"),"localEmail":self.read_setting("--local","user.email"),
            "keys":keys,"agent":agent,"ssh":ssh_exe(self,"ssh")?.is_file()}),
        )
    }
    pub fn remote_info(&self) -> Result<Value> {
        let mut list = Vec::new();
        for remote in self
            .run(&["remote"])?
            .lines()
            .filter(|s| !s.starts_with('-'))
        {
            let get = |key: &str| {
                self.run(&["config", "--get-all", &format!("remote.{remote}.{key}")])
                    .unwrap_or_default()
                    .lines()
                    .map(safe_url)
                    .collect::<Vec<_>>()
            };
            let url = get("url");
            let push = get("pushurl");
            list.push(json!({"name":remote,"url":url,"push":push}))
        }
        Ok(json!(list))
    }
    pub fn connection(&self, q: &Request) -> Result<Commands> {
        reject_secrets(q)?;
        let h = host(q)?;
        let web = format!("https://{h}");
        let key = format!("credential.{web}.username");
        let account = q.account.as_str();
        let remote = q.remote.as_str();
        let mut out = Vec::new();
        match q.tool.as_str() {
            "login" | "logout" => {
                let mut line = cmd(&["credential-manager", "github", &q.tool]);
                if q.tool == "logout" {
                    check(
                        username(account) && q.confirmation == account,
                        "请确认要注销的账号。",
                    )?;
                    line.push(account.into());
                } else {
                    line.push(
                        if q.mode == "device" {
                            "--device"
                        } else {
                            "--browser"
                        }
                        .into(),
                    );
                    if !account.is_empty() {
                        check(username(account), "账号名无效。")?;
                        line.extend(cmd(&["--username", account, "--force"]));
                    }
                }
                line.extend(cmd(&["--url", &web]));
                out.push(line)
            }
            "helper" => out.push(cmd(&["config", "--local", "credential.helper", "manager"])),
            "bind" => {
                let scope = if q.mode == "global" {
                    "--global"
                } else {
                    "--local"
                };
                if account.is_empty() {
                    out.push(cmd(&["config", scope, "--unset-all", &key]))
                } else {
                    check(username(account), "账号名无效。")?;
                    out.push(cmd(&["config", scope, &key, account]))
                }
            }
            "clone" => {
                address(&q.source)?;
                let path = Path::new(&q.name);
                check(
                    path.is_absolute()
                        && path.parent().is_some_and(Path::is_dir)
                        && path.file_name().is_some(),
                    "请输入新目录的完整路径，父目录必须存在。",
                )?;
                check(
                    !path.try_exists()?
                        || (path.is_dir()
                            && !path.is_symlink()
                            && fs::read_dir(path)?.next().is_none()),
                    "目标目录不为空。请选择新目录或空目录，已有文件不会被删除。",
                )?;
                let mut line = cmd(&["clone", "--progress"]);
                if !account.is_empty() {
                    check(
                        username(account) && q.source.starts_with(&(web.clone() + "/")),
                        "请选择与 HTTPS 仓库匹配的账号。",
                    )?;
                    line.extend(cmd(&["--config", &format!("{key}={account}")]));
                }
                line.extend(cmd(&["--", &q.source, &q.name]));
                out.push(line)
            }
            "test" => {
                address(&q.source)?;
                let mut line = Vec::new();
                if !account.is_empty() {
                    check(
                        username(account) && q.source.starts_with(&(web.clone() + "/")),
                        "账号与远程地址不匹配。",
                    )?;
                    line.extend(cmd(&["-c", &format!("{key}={account}")]));
                }
                line.extend(cmd(&["ls-remote", "--symref", "--", &q.source, "HEAD"]));
                out.push(line)
            }
            "addRemote" | "editRemote" | "removeRemote" => {
                check(
                    !remote.is_empty()
                        && !remote.starts_with('-')
                        && !remote.contains(['\r', '\n']),
                    "远程名称无效",
                )?;
                self.run(&["check-ref-format", &format!("refs/remotes/{remote}/test")])?;
                let exists = self.run(&["remote"])?.lines().any(|s| s == remote);
                if q.tool == "removeRemote" {
                    check(exists && q.confirmation == remote, "请核对要移除的远程。")?;
                    out.push(cmd(&["remote", "remove", remote]));
                } else {
                    address(&q.source)?;
                    if q.tool == "addRemote" {
                        check(!exists, "远程名称已存在。")?;
                        out.push(cmd(&["remote", "add", remote, &q.source]));
                    } else {
                        check(exists, "远程已不存在。")?;
                        let entry = self
                            .remote_info()?
                            .as_array()
                            .unwrap()
                            .iter()
                            .find(|v| v["name"] == remote)
                            .cloned()
                            .ok_or("未找到远程")?;
                        check(
                            entry["url"].as_array().unwrap().len() <= 1
                                && entry["push"].as_array().unwrap().len() <= 1,
                            "多地址远程请使用 Git 终端管理。",
                        )?;
                        out.push(cmd(&["remote", "set-url", remote, &q.source]));
                    }
                    if !q.text.is_empty() {
                        address(&q.text)?;
                        out.push(cmd(&["remote", "set-url", "--push", remote, &q.text]));
                    } else if exists
                        && !self
                            .read_setting("--local", &format!("remote.{remote}.pushurl"))
                            .is_empty()
                    {
                        out.push(cmd(&[
                            "config",
                            "--local",
                            "--unset-all",
                            &format!("remote.{remote}.pushurl"),
                        ]));
                    }
                }
            }
            _ => return Err("未知的连接操作。".into()),
        }
        Ok(out)
    }
    pub fn access(&self, q: &Request) -> Result<Value> {
        if q.mode == "ssh" {
            let h = host(q)?;
            let mut cmd = Command::new(ssh_exe(self, "ssh")?);
            cmd.creation_flags(HIDDEN).args([
                "-T",
                "-o",
                "BatchMode=yes",
                "-o",
                "StrictHostKeyChecking=yes",
                "-o",
                "ConnectTimeout=8",
                &format!("git@{h}"),
            ]);
            let result = cmd.output().map_err(|_| "找不到 SSH 客户端。")?;
            let msg = String::from_utf8_lossy(&result.stderr);
            if result.status.success() || msg.contains("successfully authenticated") {
                return Ok(json!("SSH 身份验证通过"));
            }
            if msg.contains("Host key verification") || msg.contains("IDENTIFICATION HAS CHANGED") {
                return Err("SSH 主机身份无法确认，请先核实指纹。".into());
            }
            return Err("SSH 连接失败，请检查网络、公钥及 Agent。".into());
        }
        check(
            !q.remote.starts_with('-') && self.run(&["remote"])?.lines().any(|s| s == q.remote),
            "请选择当前仓库的远程。",
        )?;
        self.with_env(
            &["ls-remote", "--symref", &q.remote, "HEAD"],
            &[
                ("GCM_INTERACTIVE", "never"),
                (
                    "GIT_SSH_COMMAND",
                    "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10",
                ),
            ],
        )?;
        Ok(json!("读取成功。写入权限与分支保护请通过 API 检查。"))
    }
}

// Never put tokens on a command line, in a terminal session or in diagnostic output.
fn pipe(mut cmd: Command, input: &str) -> Result<String> {
    let mut child = cmd
        .creation_flags(HIDDEN)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动认证组件。")?;
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .map_err(|_| "认证请求未完成。")?;
    let stream = child.stdout.take().unwrap();
    let reader = std::thread::spawn(move || std::io::read_to_string(stream));
    let status = child.wait_timeout(Duration::from_secs(25))?;
    if status.is_none() {
        let _ = child.kill();
        let _ = child.wait();
        return Err("认证超时，请重试。".into());
    }
    let data = reader.join().map_err(|_| "无法读取认证结果。")??;
    check(
        status.unwrap().success(),
        "授权不可用，请重新登录或检查网络。",
    )?;
    Ok(data)
}

fn api_request(h: &str, endpoint: &str, token: &str) -> Result<Value> {
    github_request(h, endpoint, Some(token), None)
}

pub(crate) fn github_request(
    h: &str,
    endpoint: &str,
    auth: Option<&str>,
    post: Option<&Value>,
) -> Result<Value> {
    let (status, body) = github_response(h, endpoint, auth, post)?;
    api_response(&status, &body)
}
pub(crate) fn github_response(
    h: &str,
    endpoint: &str,
    auth: Option<&str>,
    post: Option<&Value>,
) -> Result<(String, String)> {
    let token = auth.unwrap_or("");
    check(
        auth.is_none()
            || !token.is_empty()
                && token
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)),
        "令牌格式错误，请重新授权。",
    )?;
    let base = if h == "github.com" {
        "https://api.github.com".into()
    } else {
        format!("https://{h}/api/v3")
    };
    let mut curl = Command::new(sys("curl.exe")?);
    curl.args([
        "-q",
        "-sS",
        "--globoff",
        "--max-time",
        "18",
        "--proto",
        "=https",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        "User-Agent: GitLoom",
        "-w",
        "\n%{http_code}",
        "--config",
        "-",
        &format!("{base}/{endpoint}"),
    ]);
    let mut config = String::new();
    if auth.is_some() {
        config.push_str(&format!("header = \"Authorization: Bearer {token}\"\n"));
    }
    if let Some(body) = post {
        check(auth.is_some(), "创建 PR 请先登录 GitHub。")?;
        config.push_str(&format!(
            "header = \"Content-Type: application/json\"\ndata = {}\n",
            json!(body.to_string())
        ));
    }
    let output = pipe(curl, &config)?;
    let (body, status) = output.trim_end().rsplit_once('\n').ok_or("API 响应异常")?;
    Ok((status.to_owned(), body.to_owned()))
}
pub(crate) fn api_response(status: &str, body: &str) -> Result<Value> {
    match status {
        "200" | "201" => serde_json::from_str(body).map_err(|_| "GitHub API 响应无效。".into()),
        "422" => Err("请检查源分支是否已推送、是否有新提交，或是否已存在相同 PR。".into()),
        "401" => Err("认证失败，令牌无效或已经过期。".into()),
        "403" => Err("GitHub 拒绝访问，请检查授权范围、组织策略和请求额度。".into()),
        "404" => Err("仓库不存在、分支不存在或账号未获授权。".into()),
        _ => Err("GitHub API 不可用，请检查主机或网络。".into()),
    }
}

impl Repo {
    pub(crate) fn github_token(&self, user: &str) -> Result<Option<String>> {
        if user.is_empty() {
            return Ok(None);
        }
        check(username(user), "GitHub 账号无效。")?;
        let mut cmd = self.gcm();
        cmd.arg("get");
        let output = pipe(
            cmd,
            &format!("protocol=https\nhost=github.com\nusername={user}\n\n"),
        )?;
        let token = output
            .lines()
            .find_map(|s| s.strip_prefix("password="))
            .ok_or("请重新登录 GitHub。")?;
        Ok(Some(token.to_owned()))
    }

    pub fn account_api(&self, q: &Request) -> Result<Value> {
        self.authorize(q, api_request, |verb, input| {
            let mut cmd = self.gcm();
            cmd.arg(verb);
            pipe(cmd, input)
        })
    }
    pub(crate) fn authorize(
        &self,
        q: &Request,
        request: impl Fn(&str, &str, &str) -> Result<Value>,
        credential: impl Fn(&str, &str) -> Result<String>,
    ) -> Result<Value> {
        let h = host(q)?;
        let mut input = format!("protocol=https\nhost={h}\n");
        let save = q.mode == "pat";
        let token = if save {
            q.text.trim().to_owned()
        } else {
            check(username(&q.account), "请选择已登录的账号。")?;
            input += &format!("username={}\n", q.account);
            let data = credential("get", &format!("{input}\n"))?;
            data.lines()
                .find_map(|s| s.strip_prefix("password="))
                .ok_or("未找到授权，请重新登录。")?
                .to_string()
        };
        let viewer = request(h, "user", &token)?;
        let login = viewer["login"]
            .as_str()
            .filter(|s| username(s))
            .ok_or("未获取 GitHub 用户名。")?;
        if save {
            credential(
                "store",
                &format!("{input}username={login}\npassword={token}\n\n"),
            )?;
        } else {
            check(
                login.eq_ignore_ascii_case(&q.account),
                "当前凭据与所选账号不匹配，请重新授权。",
            )?;
        }
        let mut value = json!({"login":login});
        if !q.remote.is_empty() {
            check(
                !q.remote.starts_with('-') && self.run(&["remote"])?.lines().any(|s| s == q.remote),
                "远程无效。",
            )?;
            let url = self.run(&["remote", "get-url", &q.remote])?;
            let slug = [
                format!("https://{h}/"),
                format!("git@{h}:"),
                format!("ssh://git@{h}/"),
            ]
            .iter()
            .find_map(|p| url.trim().strip_prefix(p))
            .ok_or("远程地址与所选 GitHub 主机不匹配。")?
            .trim_end_matches('/')
            .trim_end_matches(".git");
            check(
                slug.split('/').count() == 2
                    && slug.split('/').all(|s| {
                        !s.is_empty()
                            && s != "."
                            && s != ".."
                            && s.bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                    }),
                "无法识别 GitHub 仓库地址。",
            )?;
            let info = request(h, &format!("repos/{slug}"), &token)?;
            value["permissions"] = info["permissions"].clone();
            if !q.branch.is_empty() {
                let encoded = q
                    .branch
                    .as_bytes()
                    .iter()
                    .map(|b| format!("%{b:02X}"))
                    .collect::<String>();
                if let Ok(info) = request(h, &format!("repos/{slug}/branches/{encoded}"), &token) {
                    value["protected"] = info["protected"].clone();
                }
            }
        }
        Ok(value)
    }
}
