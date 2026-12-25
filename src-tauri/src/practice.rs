use crate::{error::Result, process::Repo};
use chrono::{Duration, Utc};
use std::{fs, path::Path};

pub fn open(data: &Path, exe: &Path) -> Result<Repo> {
    // TEMP may use an 8.3 alias on Windows. Match Repo::open on later visits
    // and keep the marker relative to that same directory.
    let data = dunce::canonicalize(data)?;
    let marker = data.join("practice.json");
    if let Ok(bytes) = fs::read(&marker) {
        if let Ok(folder) = serde_json::from_slice::<String>(&bytes) {
            if regex::Regex::new(r"^practice-[a-zA-Z0-9]+[\\/]aurora-web$")
                .unwrap()
                .is_match(&folder)
                && data.join(&folder).join(".git").is_dir()
            {
                return Repo::open(exe, &data.join(folder), false);
            }
        }
    }
    let temp = tempfile::Builder::new()
        .prefix("practice-")
        .tempdir_in(&data)?;
    let repo = Repo {
        exe: exe.to_owned(),
        root: temp.path().join("aurora-web"),
    };
    fs::create_dir(&repo.root)?;
    repo.run(&["init", "-b", "main"])?;
    repo.run(&["init", "--bare", "-b", "main", "../origin.git"])?;
    for (key, value) in [
        ("user.name", "Alex Chen"),
        ("user.email", "alex@example.com"),
        ("commit.gpgsign", "false"),
        ("core.autocrlf", "false"),
    ] {
        repo.run(&["config", key, value])?;
    }
    let write = |file: &str, text: &str| -> Result<()> {
        let path = repo.root.join(file);
        fs::create_dir_all(path.parent().unwrap())?;
        fs::write(path, format!("{text}\n"))?;
        Ok(())
    };
    let authors = ["Alex Chen", "Mia Lin", "Kevin Wu", "Luna Xu"];
    let now = Utc::now();
    let commit = |mins: i64, author: usize, title: &str, file: &str, text: &str| -> Result<()> {
        if !file.is_empty() {
            write(file, text)?
        }
        repo.run(&["add", "."])?;
        let when = (now - Duration::minutes(mins)).to_rfc3339();
        repo.with_env(
            &["commit", "-m", title],
            &[
                ("GIT_AUTHOR_NAME", authors[author]),
                ("GIT_AUTHOR_DATE", &when),
                ("GIT_COMMITTER_DATE", &when),
            ],
        )?;
        Ok(())
    };
    let navbar = r#"import { useState } from 'react'
import { Logo } from './Logo'

export function Navbar() {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <nav className="navbar">
      <Logo />
      <Menu open={isOpen} />
    </nav>
  )
}"#;
    let nav = "src/components/Navbar.tsx";
    let mobile=navbar.replace("import { Logo }","import { useMobile } from '../hooks/useMobile'\nimport { Logo }")
        .replace("  const [isOpen","  const isMobile = useMobile()\n  const [isOpen")
        .replace(r#"    <nav className="navbar">"#,"    <nav className={isMobile ? \"navbar mobile\" : \"navbar\"}>\n      {isMobile && <Toggle onClick={() => setIsOpen(!isOpen)} />}");
    write("src/styles/navbar.css", ".navbar { display: flex; }")?;
    write("README.md", "# Aurora Web")?;
    commit(8500, 0, "chore: 初始化 Aurora Web 项目", nav, navbar)?;
    commit(
        5400,
        1,
        "feat: 添加全局主题和基础布局",
        "src/theme.ts",
        "export const accent = \"#029579\"",
    )?;
    repo.run(&["tag", "v1.0.0"])?;
    repo.run(&["switch", "-c", "develop"])?;
    commit(
        4050,
        2,
        "refactor: 提取公共请求方法",
        "src/api.ts",
        "export const get = (url: string) => fetch(url)",
    )?;
    repo.run(&["switch", "-c", "feature/search"])?;
    commit(
        3100,
        3,
        "feat: 新增全局搜索组件",
        "src/Search.tsx",
        "export const Search = () => <input type=\"search\" />",
    )?;
    repo.run(&["switch", "develop"])?;
    commit(
        2090,
        1,
        "style: 调整侧边栏间距和图标大小",
        "src/styles/menu.css",
        ".menu { gap: 12px; }",
    )?;
    repo.run(&["switch", "main"])?;
    commit(
        1470,
        0,
        "docs: 更新本地开发指南",
        "README.md",
        "# Aurora Web\n\n## 本地开发\n\nnpm run dev",
    )?;
    repo.run(&["tag", "v1.1.0"])?;
    repo.run(&["switch", "feature/search"])?;
    commit(
        1280,
        3,
        "perf: 为搜索输入添加防抖处理",
        "src/search.ts",
        "export const delay = 250",
    )?;
    repo.run(&["switch", "develop"])?;
    repo.run(&["merge", "--no-ff", "--no-commit", "feature/search"])?;
    commit(930, 2, "Merge branch 'feature/search' into develop", "", "")?;
    repo.run(&["switch", "-c", "feature/auth"])?;
    commit(
        380,
        1,
        "feat: 支持邮箱验证码登录",
        "src/auth.ts",
        "export function verify(code: string) {\n  return code.length === 6\n}",
    )?;
    repo.run(&["switch", "main"])?;
    repo.run(&["merge", "--no-ff", "--no-commit", "develop"])?;
    commit(245, 0, "Merge branch 'develop' into main", "", "")?;
    repo.run(&["tag", "v1.2.0"])?;
    repo.run(&["switch", "develop"])?;
    commit(
        135,
        2,
        "fix: 修复请求超时后重复重试的问题",
        "src/api.ts",
        "export const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(5000) })",
    )?;
    repo.run(&["switch", "feature/auth"])?;
    commit(
        52,
        1,
        "feat: 添加登录状态与路由守卫",
        "src/guard.ts",
        "export const canVisit = (user: User) => !!user",
    )?;
    repo.run(&["switch", "main"])?;
    write("src/styles/navbar.css",".navbar { display: flex; gap: 16px; }\n@media (max-width: 768px) {\n  .navbar { gap: 8px; }\n}")?;
    write(
        "src/hooks/useMobile.ts",
        "export const useMobile = () => matchMedia(\"(max-width: 768px)\").matches",
    )?;
    commit(12, 0, "feat: 优化导航栏在移动端的交互体验", nav, &mobile)?;
    repo.run(&["remote", "add", "origin", "../origin.git"])?;
    repo.run(&["push", "-u", "origin", "main", "develop"])?;
    write("src/theme.ts", "export const accent = \"#00a885\"")?;
    write(
        "src/components/Footer.tsx",
        "export const Footer = () => <footer>Aurora Web</footer>",
    )?;
    write(
        "README.md",
        "# Aurora Web\n\n## 本地开发\n\nnpm run dev\n\n## 构建\n\nnpm run build",
    )?;
    fs::write(
        marker,
        serde_json::to_vec(repo.root.strip_prefix(&data).unwrap()).unwrap(),
    )?;
    let _ = temp.keep();
    Ok(repo)
}

// Check the marker, canonical locations and effective fetch/push URLs before labeling the remote as local.
pub fn verify(data: &Path, repo: &Repo) -> Result<()> {
    let folder: String = serde_json::from_slice(&fs::read(data.join("practice.json"))?)
        .map_err(|_| "练习目录无效")?;
    let data = dunce::canonicalize(data)?;
    let path = data.join(&folder);
    let remote = path.parent().ok_or("练习目录无效")?.join("origin.git");
    let git = path.join(".git");
    crate::repo::check(
        regex::Regex::new(r"^practice-[a-zA-Z0-9]+[\\/]aurora-web$")
            .unwrap()
            .is_match(&folder),
        "练习目录无效",
    )?;
    for (item, reason) in [
        (&path, "练习工作区路径无效"),
        (&git, "练习 Git 目录无效"),
        (&remote, "练习远端路径无效"),
    ] {
        crate::repo::check(item.is_dir() && dunce::canonicalize(item)? == *item, reason)?;
    }
    crate::repo::check(
        dunce::canonicalize(&repo.root)? == path,
        "练习仓库目标不匹配",
    )?;
    crate::repo::check(
        repo.run(&["remote"])?.trim() == "origin",
        "练习远端列表已改变",
    )?;
    for args in [
        vec!["remote", "get-url", "--all", "origin"],
        vec!["remote", "get-url", "--push", "--all", "origin"],
    ] {
        crate::repo::check(
            repo.run(&args)?.trim_end() == "../origin.git",
            "练习远端已变更",
        )?;
    }
    Ok(())
}
