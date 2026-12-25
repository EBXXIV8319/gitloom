use super::*;
use tempfile::TempDir;

#[test]
fn diff_pages_preserve_utf8_and_line_numbers() {
    let text = format!(
        "@@ -30,449 +20,451 @@\n{}+新增\n-删除\n tail",
        " 行\n".repeat(449)
    );
    let pages = runtime::Pages::new(text.clone(), 42);
    let first = pages.page(0).unwrap();
    let last = pages.page(1).unwrap();
    assert_eq!(last["old"], 479);
    assert_eq!(last["next"], 469);
    assert_eq!(last["ticket"], 42);
    assert_eq!(
        format!(
            "{}{}",
            first["text"].as_str().unwrap(),
            last["text"].as_str().unwrap()
        ),
        text
    );
    assert!(pages.page(2).is_err());
    let large = runtime::Pages::new("长".repeat(45000) + "\nnext", 43);
    assert_eq!(large.page(1).unwrap()["text"], "next");
}

#[test]
fn watch_subdirectories_then_rearm() {
    let dir = tempfile::tempdir().unwrap();
    let nested = dir.path().join("nested");
    fs::create_dir(&nested).unwrap();
    let watch = runtime::Watch::open(dir.path()).unwrap();
    assert!(!watch.changed());
    for name in ["a", "b"] {
        fs::write(nested.join(name), name).unwrap();
        assert!((0..100).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(10));
            watch.changed()
        }));
    }
}

#[test]
fn release_access_and_version() {
    assert_eq!(
        runtime::release_status("200", r#"{"tag_name":"v1.6.0"}"#)["version"],
        "1.6.0"
    );
    for (code, problem) in [
        ("404", "missing"),
        ("403", "denied"),
        ("429", "denied"),
        ("401", "auth"),
        ("200", "invalid"),
        ("500", "network"),
    ] {
        assert_eq!(runtime::release_status(code, "{}")["problem"], problem)
    }
    for tag in ["v1.6", "v1.6.0-rc.1", "v1.+6.0"] {
        let body = format!(r#"{{"tag_name":"{tag}"}}"#);
        assert_eq!(runtime::release_status("200", &body)["problem"], "invalid");
    }
}

#[test]
fn github_commit_visibility() {
    let (_base, r) = setup();
    initial(&r);
    r.run(&["remote", "add", "origin", "../bare.git"]).unwrap();
    r.run(&["remote", "add", "fork", "git@github.com:demo/gitloom.git"])
        .unwrap();
    let id = r.head().unwrap().1;
    r.run(&["update-ref", "refs/remotes/origin/main", "HEAD"])
        .unwrap();
    assert!(r.published(&id).unwrap().is_empty());
    r.run(&["update-ref", "refs/remotes/fork/topic", "HEAD"])
        .unwrap();
    initial(&r);
    assert_eq!(r.published(&id).unwrap(), ["fork"]);
    assert!(r.published(&r.head().unwrap().1).unwrap().is_empty());
    r.run(&["update-ref", "-d", "refs/remotes/fork/topic"])
        .unwrap();
    assert!(r.published(&id).unwrap().is_empty());
    let stale = Request {
        tool: "github".into(),
        remote: "fork".into(),
        text: format!("/commit/{id}"),
        ..Default::default()
    };
    assert!(r.inspect(&stale).unwrap_err().message.contains("远程跟踪"));
}

#[test]
fn paged_search_beyond_three_thousand_commits() {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let (_base, r) = setup();
    let mut child = Command::new(&r.exe)
        .current_dir(&r.root)
        .args(["fast-import", "--quiet"])
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stream = child.stdin.take().unwrap();
    for i in 0..3010 {
        let body = if i == 0 { "root\n\nuniqueBody" } else { "more" };
        let author = if i == 0 { "FirstAuthor" } else { "Test" };
        writeln!(stream,"commit refs/heads/main\ncommitter {author} <a@example.org> {} +0000\ndata {}\n{body}\n",1700000000+i,body.len()).unwrap();
    }
    drop(stream);
    assert!(child.wait().unwrap().success());
    let mut q = Request {
        filter: "refs/heads/main".into(),
        text: "uniqueBody".into(),
        ..Default::default()
    };
    for offset in (0..3000).step_by(500) {
        q.offset = offset;
        let page = r.search_history(&q).unwrap();
        assert_eq!(page["more"], true);
        assert_eq!(page["rows"], json!([]));
    }
    q.offset = 3000;
    let page = r.search_history(&q).unwrap();
    assert_eq!(page["more"], false);
    assert_eq!(page["rows"][0]["title"], "root");
    q.text = page["rows"][0]["id"].as_str().unwrap()[..10].to_owned();
    assert_eq!(r.search_history(&q).unwrap(), page);
    q.text = "firstauthor".into();
    assert_eq!(r.search_history(&q).unwrap(), page);
}

#[test]
fn incremental_history_invalidates_on_ref_or_limit_change() {
    let (_dir, repo) = setup();
    initial(&repo);
    let mut request = Request::default();
    let initial = repo.snapshot(&request).unwrap();
    request.route = initial["revision"].as_str().unwrap().into();
    fs::write(repo.root.join("untracked"), b"new").unwrap();
    let updated = repo.snapshot(&request).unwrap();
    assert!(updated["history"].as_array().unwrap().is_empty());
    assert_eq!(updated["files"][0]["name"], "untracked");
    request.limit = Some(300);
    assert_eq!(
        repo.snapshot(&request).unwrap()["history"],
        initial["history"]
    );
    request.limit = None;
    repo.run(&["branch", "other"]).unwrap();
    assert_ne!(
        repo.snapshot(&request).unwrap()["revision"],
        initial["revision"]
    );
}

#[test]
fn web_handler_rejects_local_paths_and_untrusted_hosts() {
    for wrong in [
        "file:///C:/Users/",
        "https://github.com.example.org/a/b",
        "https://bad@github.com/a/b",
        "C:/Users/Documents",
    ] {
        assert!(open_web(wrong).is_err());
    }
}

fn run_collab(r: &Repo, q: &Request) {
    for line in r.collab_commands(q).unwrap() {
        let args = line.iter().map(String::as_str).collect::<Vec<_>>();
        r.with_env(&args, &[("GIT_ALLOW_PROTOCOL", "file")])
            .unwrap();
    }
}

#[test]
fn fork_pr_metadata_and_checkout() {
    let (base, r) = setup();
    initial(&r);
    let remote = base.path().join("upstream.git");
    let path = remote.to_str().unwrap();
    r.run(&["clone", "--bare", ".", path]).unwrap();
    r.run(&["commit", "--allow-empty", "-m", "contribution"])
        .unwrap();
    let id = r.head().unwrap().1;
    r.run(&["push", path, "HEAD:refs/pull/7/head"]).unwrap();
    r.run(&["switch", "-c", "release", "HEAD~1"]).unwrap();
    r.run(&["remote", "add", "origin", "git@github.com:team/product.git"])
        .unwrap();
    assert_eq!(r.remote_slug("origin").unwrap(), "team/product");
    assert!(pulls::slug("https://github.com.example.com/team/product").is_none());
    let mut q = action(&r, "collab", "pr/7");
    q.source = "feature/review".into();
    q.upstream = "main".into();
    assert_eq!(
        pulls::create_body(&q, "me/app", "team/product").unwrap()["head"],
        "me:feature/review"
    );
    assert_eq!(
        pulls::create_body(&q, "team/product", "team/product").unwrap()["head"],
        "feature/review"
    );
    q.tool = "checkoutPr".into();
    q.route = "team/product".into();
    q.slot = Some(7);
    q.id = id.clone();
    let commands = r.collab_commands(&q).unwrap();
    r.run(&["remote", "set-url", "origin", path]).unwrap();
    assert!(r.collab_commands(&q).is_err());
    for line in commands {
        r.with_env(
            &line.iter().map(String::as_str).collect::<Vec<_>>(),
            &[("GIT_ALLOW_PROTOCOL", "file")],
        )
        .unwrap();
    }
    assert_eq!(r.head().unwrap(), ("pr/7".into(), id));
    assert!(r.run(&["config", "--get", "branch.pr/7.remote"]).is_err());
}

#[test]
fn recursive_submodules_are_pinned() {
    let (base, r) = setup();
    initial(&r);
    for name in ["leaf", "middle"] {
        let path = format!("../{name}");
        r.run(&["clone", ".", &path]).unwrap();
    }
    r.run(&[
        "-C",
        "../middle",
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        base.path().join("leaf").to_str().unwrap(),
        "nested",
    ])
    .unwrap();
    r.run(&[
        "-C",
        "../middle",
        "-c",
        "user.name=Tester",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-am",
        "leaf",
    ])
    .unwrap();
    r.run(&[
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        base.path().join("middle").to_str().unwrap(),
        "child",
    ])
    .unwrap();
    r.run(&["commit", "-am", "parent"]).unwrap();
    r.run(&["submodule", "deinit", "--", "child"]).unwrap();
    let mut q = action(&r, "collab", "");
    q.tool = "modules".into();
    assert!(r
        .collaboration(&q)
        .unwrap()
        .as_str()
        .unwrap()
        .starts_with('-'));
    for tool in ["subInit", "subUpdate"] {
        q.tool = tool.into();
        run_collab(&r, &q);
    }
    q.tool = "modules".into();
    let status = r.collaboration(&q).unwrap();
    let lines = status.as_str().unwrap();
    assert!(lines.contains("child/nested") && lines.lines().all(|s| s.starts_with(' ')));
}

#[test]
fn worktree_preserves_untracked_files() {
    let (base, r) = setup();
    initial(&r);
    let path = base.path().join("dev");
    let mut q = action(&r, "collab", path.to_str().unwrap());
    q.tool = "addTree".into();
    q.upstream = "refs/heads/main".into();
    q.source = "dev".into();
    q.id = q.head.clone();
    run_collab(&r, &q);
    fs::write(path.join("unsaved.txt"), "user data").unwrap();
    q.tool = "removeTree".into();
    q.name = q.name.replace('\\', "/");
    q.confirmation = q.name.clone();
    assert!(r.collab_commands(&q).is_err());
    assert_eq!(
        fs::read_to_string(path.join("unsaved.txt")).unwrap(),
        "user data"
    );
}

fn setup() -> (TempDir, Repo) {
    let base = tempfile::tempdir().unwrap();
    let dir = base.path().join("测试 git");
    fs::create_dir(&dir).unwrap();
    let exe = process::detect(&PathBuf::new()).unwrap().file;
    let repo = Repo::open(&exe, &dir, true).unwrap();
    for (key, value) in [
        ("commit.gpgsign", "false"),
        ("user.name", "Test"),
        ("user.email", "test@example.com"),
    ] {
        repo.run(&["config", key, value]).unwrap();
    }
    (base, repo)
}

fn action(r: &Repo, a: &str, name: &str) -> Request {
    let state = r.snapshot(&Request::default()).unwrap();
    let mut req: Request = serde_json::from_value(state).unwrap();
    req.action = a.into();
    req.name = name.into();
    req.message = "test".into();
    req.remote = "origin".into();
    req.track = a == "push";
    if matches!(a, "push" | "pull") && !name.is_empty() {
        req.route = r.sync_info(&req).unwrap()["routes"]["origin"]["token"]
            .as_str()
            .unwrap()
            .into();
    }
    req
}
fn change(r: &Repo, a: &str, n: &str) {
    r.change(&action(r, a, n)).unwrap();
}
fn initial(r: &Repo) {
    r.run(&["commit", "--allow-empty", "-m", "first"]).unwrap();
}

#[test]
fn new_repository_mit_template_uses_the_requested_holder() {
    let (_dir, repo) = setup();
    let req = Request {
        action: "init".into(),
        templates: vec!["mit".into()],
        message: "Sample Team".into(),
        ..Default::default()
    };
    let patch = repo.prepare_patch(&req).unwrap();
    assert!(patch.body.contains("+MIT License"));
    assert!(patch.body.contains(&format!(
        "+Copyright (c) {} Sample Team",
        chrono::Local::now().format("%Y")
    )));
    assert!(patch.body.contains("+Permission is hereby granted"));
}

#[test]
fn connections_reject_embedded_secrets_and_unsafe_targets() {
    let (base, r) = setup();
    let mut q = action(&r, "connection", "");
    q.tool = "clone".into();
    q.name = base.path().join("my clone").to_string_lossy().into();
    for s in [
        "https://person:private@github.com/a/b",
        "https://example.org/a?token=private",
        "ext::helper",
        "--config",
        "file:///tmp/a\nb",
    ] {
        q.source = s.into();
        assert!(r.connection(&q).is_err(), "accepted {s}");
    }
    q.source = "https://github.com/org/project.git".into();
    q.account = "developer".into();
    let args = &r.connection(&q).unwrap()[0];
    assert!(
        args.contains(&"--progress".into())
            && args.contains(&"credential.https://github.com.username=developer".into())
    );
    q.source = "git@github.com:org/project.git".into();
    assert!(r.connection(&q).is_err());
    q.account.clear();
    assert!(r.connection(&q).is_ok());
    q.name = r.root.to_string_lossy().into();
    assert!(r.connection(&q).is_err());
    q.action = "manual".into();
    q.text = "git credential-manager github login --pat private".into();
    assert!(accounts::reject_secrets(&q).is_err());
    r.run(&[
        "remote",
        "add",
        "hidden",
        "https://user:private@example.org/org/project",
    ])
    .unwrap();
    assert!(!r.remote_info().unwrap().to_string().contains("private"));
}

#[test]
fn remote_management_and_account_scope() {
    let (base, r) = setup();
    initial(&r);
    let global = base.path().join("test.gitconfig");
    let apply = |q: &Request| {
        for args in r.connection(q).unwrap() {
            r.with_env(
                &args.iter().map(String::as_str).collect::<Vec<_>>(),
                &[("GIT_CONFIG_GLOBAL", global.to_str().unwrap())],
            )
            .unwrap();
        }
    };
    let mut q = action(&r, "connection", "");
    q.tool = "bind".into();
    q.account = "first".into();
    q.mode = "global".into();
    apply(&q);
    let key = "credential.https://github.com.username";
    assert_eq!(
        r.run(&["config", "--file", global.to_str().unwrap(), key])
            .unwrap()
            .trim(),
        "first"
    );
    q.mode = "local".into();
    q.account = "second".into();
    apply(&q);
    assert_eq!(r.run(&["config", "--local", key]).unwrap().trim(), "second");
    assert_eq!(
        r.transport_label("https://github.com/org/test.git"),
        "HTTPS 指定账号：second"
    );
    assert!(r
        .transport_label("git@github.com:org/test.git")
        .starts_with("SSH"));
    q.account.clear();
    apply(&q);
    assert!(r.run(&["config", "--local", key]).is_err());
    q.tool = "addRemote".into();
    q.source = "../test.git".into();
    q.text = "git@mygit.example:owner/repo".into();
    r.run(&["init", "--bare", "../test.git"]).unwrap();
    apply(&q);
    assert_eq!(r.remote_info().unwrap()[0]["push"][0], q.text);
    assert!(r.access(&q).is_ok());
    q.tool = "editRemote".into();
    q.text.clear();
    let original = r.guard(&q).unwrap();
    apply(&q);
    assert_ne!(r.guard(&q).unwrap(), original);
    assert_eq!(
        r.run(&["remote", "get-url", "--push", "origin"])
            .unwrap()
            .trim(),
        q.source
    );
    q.tool = "removeRemote".into();
    assert!(r.connection(&q).is_err());
    q.confirmation = "origin".into();
    apply(&q);
    assert!(r.remote_info().unwrap().as_array().unwrap().is_empty());
    assert!(base.path().join("test.git").exists());
}

#[test]
fn auth_verification_without_persistent_credentials() {
    let (_base, r) = setup();
    let mut q = action(&r, "connection", "");
    q.host = "git.example.org".into();
    q.tool = "login".into();
    q.mode = "device".into();
    let args = &r.connection(&q).unwrap()[0];
    assert!(args.contains(&"--device".into()) && args.contains(&"https://git.example.org".into()));
    q.mode = "browser".into();
    q.account = "developer".into();
    let args = &r.connection(&q).unwrap()[0];
    assert!(args.contains(&"--browser".into()) && args.contains(&"--force".into()));
    q.tool = "logout".into();
    assert!(r.connection(&q).is_err());
    q.confirmation = q.account.clone();
    assert!(r.connection(&q).is_ok());
    q.remote.clear();
    q.mode = "pat".into();
    q.text = "TESTVALUE".into();
    let written = std::cell::Cell::new(false);
    let save = |verb: &str, input: &str| -> Result<String> {
        assert_eq!(verb, "store");
        assert!(input.contains("username=developer\npassword=TESTVALUE\n"));
        written.set(true);
        Ok(String::new())
    };
    for code in ["401", "403", "404"] {
        let err = r
            .authorize(
                &q,
                |_, _, _| accounts::api_response(code, "TESTVALUE"),
                save,
            )
            .unwrap_err();
        assert!(!err.message.contains("TESTVALUE"));
        assert!(!written.get());
    }
    let result = r
        .authorize(&q, |_, _, _| Ok(json!({"login":"developer"})), save)
        .unwrap();
    assert!(written.get());
    assert!(!result.to_string().contains("TESTVALUE"));
    q.mode = "check".into();
    q.remote = "origin".into();
    q.branch = "main".into();
    r.run(&[
        "remote",
        "add",
        "origin",
        "https://git.example.org/org/project.git",
    ])
    .unwrap();
    let get = |verb: &str, _: &str| -> Result<String> {
        assert_eq!(verb, "get");
        Ok("password=TESTVALUE\n".into())
    };
    assert!(r
        .authorize(&q, |_, _, _| Ok(json!({"login":"wrong"})), get)
        .is_err());
    let checked = r
        .authorize(
            &q,
            |h, endpoint, token| {
                assert_eq!(h, "git.example.org");
                assert_eq!(token, "TESTVALUE");
                Ok(match endpoint {
                    "user" => json!({"login":"developer"}),
                    "repos/org/project" => json!({"permissions":{"pull":true,"push":false}}),
                    _ => json!({"protected":true}),
                })
            },
            get,
        )
        .unwrap();
    assert_eq!(checked["protected"], true);
    assert_eq!(checked["permissions"]["push"], false);
}

#[test]
fn manual_git_args() {
    let mut q = Request {
        action: "manual".into(),
        ..Default::default()
    };
    for bad in ["cmd /c dir", "git", "git status\ngit add .", "git log '"] {
        q.text = bad.into();
        assert!(terminal::commands(&q).is_err());
    }
    q.text = "git -C 'D:/中文 目录' worktree list".into();
    assert_eq!(
        terminal::commands(&q).unwrap()[0],
        ["-C", "D:/中文 目录", "worktree", "list"]
    );
}

#[test]
fn checkpoint_protects_deleted_tip_and_rejects_stale_or_wrong_refs() {
    let (_base, r) = setup();
    initial(&r);
    r.run(&["branch", "topic"]).unwrap();
    r.run(&["commit", "--allow-empty", "-m", "new"]).unwrap();
    let mut q = action(&r, "forceDeleteBranch", "topic");
    q.id = r.run(&["rev-parse", "topic"]).unwrap().trim().into();
    let p = journal::point(&r, &q, &terminal::commands(&q).unwrap())
        .unwrap()
        .unwrap();
    assert_ne!(p.id, q.head);
    assert_eq!(p.id, q.id);
    assert!(r.points().unwrap().is_empty());
    p.verify(&r).unwrap();
    let cmd = p.command();
    let args = cmd.iter().map(String::as_str).collect::<Vec<_>>();
    r.run(&args).unwrap();
    assert!(r.run(&args).is_err());
    r.run(&["branch", "-f", "topic", "main"]).unwrap();
    assert!(p.verify(&r).is_err());
    assert_eq!(r.points().unwrap()[0]["id"], q.id);
    let mut remove = action(&r, "removePoint", "refs/heads/topic");
    remove.id = q.head;
    remove.confirmation = remove.name.clone();
    assert!(r.validate(&remove).is_err());
    remove.name = p.reference.clone();
    remove.confirmation = remove.name.clone();
    assert!(r.validate(&remove).is_err());
    remove.id = p.id;
    r.change(&remove).unwrap();
    assert!(r.points().unwrap().is_empty());
}

#[test]
fn history_never_saves_free_form_secrets() {
    for line in [
        "commit -m sensitive-value",
        "config --local user.email sensitive-value",
        "credential-manager github login --username sensitive-value",
        "clone -- https://user:sensitive-value@host/repo folder",
        "apply --cached sensitive-value",
    ] {
        let args = shell_words::split(line).unwrap();
        for manual in [true, false] {
            assert!(!journal::safe_command(&args, manual).contains("sensitive-value"));
        }
    }
}

#[test]
fn checkpoint_collision_stops_execution_and_records_failure() {
    let (base, r) = setup();
    initial(&r);
    r.run(&["commit", "--allow-empty", "-m", "latest"]).unwrap();
    let mut d = Desktop {
        git: Some(r.exe.clone()),
        current: Some(r.root.clone()),
        data: base.path().into(),
        ..Default::default()
    };
    let mut q = action(&r, "manual", "");
    q.text = "git reset --soft HEAD~1".into();
    q.op = "prepare".into();
    q.ticket = d.handle(&q).unwrap()["ticket"].as_u64().unwrap();
    let point = d.pending.as_ref().unwrap().point.as_ref().unwrap();
    r.run(&["update-ref", &point.reference, &q.head]).unwrap();
    q.op = "execute".into();
    q.checkpoint = true;
    d.handle(&q).unwrap();
    q.op = "poll".into();
    let start = std::time::Instant::now();
    let mut bytes = Vec::new();
    loop {
        let result = d.handle(&q).unwrap();
        bytes.extend(serde_json::from_value::<Vec<u8>>(result["bytes"].clone()).unwrap());
        if bytes.windows(4).any(|w| w == b"\x1b[6n") {
            bytes.clear();
            d.handle(&Request {
                op: "input".into(),
                text: "\x1b[1;1R".into(),
                ticket: q.ticket,
                ..Default::default()
            })
            .unwrap();
        }
        if !result["code"].is_null() {
            assert_ne!(result["code"], 0);
            break;
        }
        assert!(start.elapsed().as_secs() < 15);
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let rows = journal::list(base.path());
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["status"], "failed");
    assert_eq!(rows[0]["before"]["id"], q.head);
    assert_eq!(rows[0]["after"]["id"], q.head);
}

#[test]
fn terminal_only_executes_confirmed_plan_once() {
    let (base, r) = setup();
    initial(&r);
    let mut d = Desktop {
        git: Some(r.exe.clone()),
        current: Some(r.root.clone()),
        data: base.path().into(),
        ..Default::default()
    };
    fs::write(r.root.join("a b.txt"), "test").unwrap();
    fs::write(r.root.join("other"), "test").unwrap();
    let mut q = action(&r, "stage", "a b.txt");
    q.op = "prepare".into();
    let plan = d.handle(&q).unwrap();
    assert_eq!(plan["lines"][0], "git --literal-pathspecs add -- 'a b.txt'");
    assert!(r.run(&["ls-files"]).unwrap().is_empty());
    q.ticket = plan["ticket"].as_u64().unwrap();
    q.op = "cancel".into();
    d.handle(&q).unwrap();
    q.op = "execute".into();
    assert!(d.handle(&q).is_err());
    assert!(r.run(&["ls-files"]).unwrap().is_empty());
    q.op = "prepare".into();
    q.ticket = d.handle(&q).unwrap()["ticket"].as_u64().unwrap();
    q.op = "execute".into();
    q.name = "other".into();
    d.handle(&q).unwrap();
    assert!(d.handle(&q).is_err());
    q.op = "poll".into();
    let start = std::time::Instant::now();
    let mut output = Vec::new();
    loop {
        let result = d.handle(&q).unwrap();
        // ConPTY requests the cursor position on startup. Emulate xterm's reply.
        output.extend(serde_json::from_value::<Vec<u8>>(result["bytes"].clone()).unwrap());
        if output.windows(4).any(|w| w == b"\x1b[6n") {
            output.clear();
            d.handle(&Request {
                op: "input".into(),
                text: "\x1b[1;1R".into(),
                ticket: q.ticket,
                ..Default::default()
            })
            .unwrap();
        }
        if !result["code"].is_null() {
            assert_eq!(result["code"], 0);
            break;
        }
        assert!(start.elapsed().as_secs() < 10);
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(r.run(&["ls-files"]).unwrap().trim(), "a b.txt");
    let rows = journal::list(base.path());
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["status"], "success");
    assert_eq!(rows[0]["key"], journal::key(&r));
    assert_eq!(rows[0]["before"], rows[0]["after"]);
    q.op = "execute".into();
    assert!(d.handle(&q).is_err());
}

#[test]
fn resume_last_successful_root() {
    let (base, r) = setup();
    let desktop = || Desktop {
        git: Some(r.exe.clone()),
        data: base.path().into(),
        ..Default::default()
    };
    let resume = Request {
        op: "resume".into(),
        ..Default::default()
    };
    let mut d = desktop();
    assert!(d.handle(&resume).unwrap().is_null());
    let mut q = Request {
        op: "open".into(),
        cwd: r.root.clone(),
        ..Default::default()
    };
    d.handle(&q).unwrap();
    q.cwd.push("child");
    fs::create_dir(&q.cwd).unwrap();
    q.restoring = true;
    assert!(desktop().handle(&q).is_err());
    q.cwd.push("missing");
    q.restoring = false;
    assert!(d.handle(&q).is_err());
    assert_eq!(desktop().handle(&resume).unwrap(), json!(r.root));
}

#[test]
fn initial_commit_literal_and_stale_index() {
    let (_base, r) = setup();
    let name = "文件 [1].txt";
    fs::write(r.root.join(name), "first").unwrap();
    fs::write(r.root.join("文件 1.txt"), "other").unwrap();
    let mut q = action(&r, "stage", name);
    assert!(r.diff(&q).unwrap().contains("+first"));
    r.change(&q).unwrap();
    assert_eq!(
        r.run(&["diff", "--cached", "--name-only", "-z"]).unwrap(),
        format!("{name}\0")
    );
    change(&r, "unstage", name);
    change(&r, "stage", name);
    let stale = action(&r, "commit", "");
    fs::write(r.root.join(name), "next").unwrap();
    q.staged = true;
    assert!(r.diff(&q).unwrap().contains("+first"));
    q.staged = false;
    assert!(r.diff(&q).unwrap().contains("+next"));
    r.run(&["add", "--", name]).unwrap();
    assert!(r.change(&stale).unwrap_err().message.contains("暂存区"));
    change(&r, "commit", "");
    q.id = r.run(&["rev-parse", "HEAD"]).unwrap().trim().into();
    assert_eq!(r.files(&q.id).unwrap()[0]["name"], name);
    assert!(r.diff(&q).unwrap().contains("+next"));
    assert!(r.change(&action(&r, "stage", "../file")).is_err());
}

#[test]
fn groups_preserve_ignored_and_siblings() {
    let (_base, r) = setup();
    fs::create_dir_all(r.root.join("src [1]/sub")).unwrap();
    for file in [
        "src [1]/sub/foo",
        "src [1]/bar",
        "src [1]/skip.tmp",
        "other",
    ] {
        fs::write(r.root.join(file), "abc").unwrap();
    }
    fs::write(r.root.join(".gitignore"), "*.tmp\n").unwrap();
    let cached = || {
        r.run(&["diff", "--cached", "--name-only"])
            .unwrap()
            .lines()
            .count()
    };
    change(&r, "stageGroup", "src [1]");
    assert_eq!(cached(), 2);
    change(&r, "unstageGroup", "src [1]");
    assert_eq!(cached(), 0);
    change(&r, "stageGroup", ".");
    change(&r, "commit", "");
    fs::remove_file(r.root.join("src [1]/sub/foo")).unwrap();
    fs::write(r.root.join("other"), "changed").unwrap();
    change(&r, "stageGroup", ".");
    assert_eq!(cached(), 2);
    change(&r, "unstageGroup", "src [1]");
    assert_eq!(cached(), 1);
    change(&r, "unstageGroup", ".");
    assert_eq!(cached(), 0);
    assert_eq!(fs::read_to_string(r.root.join("other")).unwrap(), "changed");
}

#[test]
fn stash_selection_and_cleanup() {
    let (_base, r) = setup();
    initial(&r);
    let list = || {
        r.run(&["stash", "list", "--format=%H"])
            .unwrap()
            .lines()
            .map(String::from)
            .collect::<Vec<_>>()
    };
    let entry = |operation, slot: usize| {
        let mut q = action(&r, operation, "");
        q.slot = Some(slot);
        q.id = list()[slot].clone();
        q
    };
    fs::write(r.root.join("first"), "one").unwrap();
    r.run(&["add", "first"]).unwrap();
    change(&r, "stash", "");
    let old = entry("dropStash", 0);
    fs::write(r.root.join("second"), "two").unwrap();
    change(&r, "stash", "");
    assert!(r.change(&old).is_err());
    let mut clear = action(&r, "clearStashes", "");
    clear.stash_ids = list();
    assert!(r.change(&clear).is_err());
    clear.confirmation = "清空".into();
    let mut pop = entry("pop", 1);
    pop.restore_index = true;
    r.change(&pop).unwrap();
    assert_eq!(
        r.run(&["diff", "--name-only", "--cached"]).unwrap().trim(),
        "first"
    );
    assert_eq!(list().len(), 1);
    assert!(r.change(&clear).is_err());
    assert!(r.change(&entry("pop", 0)).is_err());
    change(&r, "stash", "");
    let mut branch = entry("stashBranch", 1);
    branch.name = "rescue".into();
    r.change(&branch).unwrap();
    assert_eq!(
        r.run(&["branch", "--show-current"]).unwrap().trim(),
        "rescue"
    );
    assert!(r.root.join("second").exists());
    assert_eq!(list().len(), 1);
    r.change(&entry("dropStash", 0)).unwrap();
    assert!(list().is_empty());
    assert!(r.root.join("second").exists());
    change(&r, "stash", "");
    clear = action(&r, "clearStashes", "");
    clear.confirmation = "清空".into();
    clear.stash_ids = list();
    r.change(&clear).unwrap();
    assert!(list().is_empty());
}

#[test]
fn branches_stash_and_fast_forward() {
    let (_base, r) = setup();
    initial(&r);
    change(&r, "create", "topic/a");
    fs::write(r.root.join("new.txt"), "new").unwrap();
    assert!(r.change(&action(&r, "switch", "main")).is_err());
    change(&r, "stash", "");
    let state = r.snapshot(&Request::default()).unwrap();
    assert_eq!(state["files"], json!([]));
    let stash = &state["stashes"][0];
    assert_eq!(
        r.files(stash["extra"].as_str().unwrap()).unwrap()[0]["name"],
        "new.txt"
    );
    let mut q = action(&r, "apply", "");
    q.slot = Some(0);
    q.id = stash["id"].as_str().unwrap().into();
    r.change(&q).unwrap();
    change(&r, "stageGroup", ".");
    change(&r, "commit", "");
    change(&r, "switch", "main");
    change(&r, "merge", "topic/a");
    assert_eq!(r.run(&["log", "-1", "--format=%s"]).unwrap().trim(), "test");
}

#[test]
fn safe_delete_protects_unmerged_and_current() {
    let (_base, r) = setup();
    initial(&r);
    let name = "topic/b";
    change(&r, "create", name);
    initial(&r);
    let mut q = action(&r, "deleteBranch", name);
    q.id = q.head.clone();
    assert!(r.change(&q).unwrap_err().message.contains("当前分支"));
    change(&r, "switch", "main");
    let mut request = action(&r, "deleteBranch", name);
    request.id = q.id.clone();
    assert!(r.change(&request).unwrap_err().message.contains("无法确认"));
    change(&r, "merge", name);
    request.head = q.id;
    r.change(&request).unwrap();
    assert!(r
        .run(&["show-ref", "--verify", "refs/heads/topic/b"])
        .is_err());
}

#[test]
fn force_delete_checks_hash_worktrees_and_remote() {
    let (base, r) = setup();
    initial(&r);
    let name = "backup/test";
    change(&r, "create", name);
    initial(&r);
    r.run(&["init", "--bare", "../remote.git"]).unwrap();
    r.run(&["remote", "add", "origin", "../remote.git"])
        .unwrap();
    change(&r, "push", "");
    let old = action(&r, "state", "").head;
    change(&r, "switch", "main");
    let mut q = action(&r, "previewDelete", name);
    q.id = old.clone();
    assert_eq!(r.change(&q).unwrap(), 1);
    q.action = "forceDeleteBranch".into();
    assert!(r.change(&q).unwrap_err().message.contains("哈希"));
    q.confirmation = q.id[..7].into();
    let other = base.path().join("linked");
    r.run(&["worktree", "add", other.to_str().unwrap(), name])
        .unwrap();
    assert!(r.change(&q).is_err());
    let linked = Repo::open(&r.exe, &other, false).unwrap();
    initial(&linked);
    linked.run(&["switch", "--detach"]).unwrap();
    assert!(r.change(&q).unwrap_err().message.contains("目标分支"));
    q.id = action(&linked, "state", "").head;
    q.confirmation = q.id[..7].into();
    r.change(&q).unwrap();
    assert_eq!(
        r.run(&["rev-parse", "origin/backup/test"]).unwrap().trim(),
        old
    );
}

#[test]
fn fork_routes_and_unchanged_upstream() {
    let (_base, r) = setup();
    initial(&r);
    for remote in ["origin", "upstream"] {
        let url = format!("../{remote}.git");
        r.run(&["init", "--bare", "-b", "main", &url]).unwrap();
        r.run(&["remote", "add", remote, &url]).unwrap();
    }
    r.run(&["push", "upstream", "main:refs/heads/indoor_dev"])
        .unwrap();
    r.run(&[
        "switch",
        "-c",
        "feature_a",
        "--track",
        "upstream/indoor_dev",
    ])
    .unwrap();
    r.run(&["config", "remote.pushDefault", "upstream"])
        .unwrap();
    let mut q = action(&r, "push", "feature_a");
    assert_eq!(r.sync_info(&q).unwrap()["pushRemote"], "upstream");
    r.run(&["config", "branch.feature_a.pushRemote", "origin"])
        .unwrap();
    q.track = false;
    q.id = q.head.clone();
    q.upstream = "refs/remotes/upstream/indoor_dev".into();
    assert!(r.change(&q).is_err());
    let info = r.sync_info(&q).unwrap();
    assert_eq!(info["pushRemote"], "origin");
    q.route = info["routes"]["origin"]["token"].as_str().unwrap().into();
    r.change(&q).unwrap();
    assert_eq!(
        r.run(&["rev-parse", "--abbrev-ref", "@{u}"])
            .unwrap()
            .trim(),
        "upstream/indoor_dev"
    );
    assert_eq!(
        r.run(&["rev-parse", "origin/feature_a"]).unwrap().trim(),
        q.id
    );
    assert!(r
        .run(&["ls-remote", "upstream", "refs/heads/feature_a"])
        .unwrap()
        .is_empty());
    r.run(&["remote", "set-url", "--push", "origin", "../upstream.git"])
        .unwrap();
    assert!(r.change(&q).is_err());
}

#[test]
fn conflicts_require_saved_content_and_support_continue_or_abort() {
    for op in ["merge", "rebase", "cherry-pick", "stash"] {
        let (_base, r) = setup();
        let path = r.root.join("conflict.txt");
        let commit = |value: &str| {
            fs::write(&path, value).unwrap();
            r.run(&["add", "conflict.txt"]).unwrap();
            r.run(&["commit", "-m", value]).unwrap();
        };
        commit("base");
        r.run(&["switch", "-c", "other"]).unwrap();
        if op == "stash" {
            fs::write(&path, "saved").unwrap();
            r.run(&["stash", "push"]).unwrap();
        } else {
            commit("other");
        }
        r.run(&["switch", "main"]).unwrap();
        commit("main");
        let start = || {
            assert!(r
                .run(&[op, if op == "stash" { "apply" } else { "other" }])
                .is_err())
        };
        start();
        let expected = if op == "stash" { "" } else { op };
        assert_eq!(r.operation().unwrap(), expected);
        let mut q = action(&r, "resolve", "conflict.txt");
        assert!(r.change(&q).is_err());
        assert!(r.change(&action(&r, "continueOp", "")).is_err());
        if op != "stash" {
            change(&r, "abortOp", "");
            assert_eq!(r.operation().unwrap(), "");
            start();
        } else {
            assert!(r.change(&action(&r, "abortOp", "")).is_err());
        }
        fs::write(&path, "resolved").unwrap();
        q.file_state = r.inspect_conflict(&q).unwrap()["state"]
            .as_str()
            .unwrap()
            .into();
        fs::write(&path, "changed").unwrap();
        assert!(r.change(&q).is_err());
        fs::write(&path, "resolved").unwrap();
        r.change(&q).unwrap();
        if op != "stash" {
            change(&r, "continueOp", "");
        } else {
            assert!(!r.run(&["stash", "list"]).unwrap().is_empty());
        }
        assert_eq!(r.operation().unwrap(), "");
        assert!(r.run(&["ls-files", "--unmerged"]).unwrap().is_empty());
    }
}

fn diverge(r: &Repo, kind: &str) {
    r.run(&["config", "core.autocrlf", "false"]).unwrap();
    let file = r.root.join("a [1].txt");
    for side in ["base", "other", "main"] {
        if side == "other" {
            r.run(&["switch", "-c", "other"]).unwrap();
        }
        if side == "main" {
            r.run(&["switch", "main"]).unwrap();
        }
        match kind {
            "delete" if side == "other" => fs::remove_file(&file).unwrap(),
            "rename" if side != "base" => fs::rename(&file, r.root.join(side)).unwrap(),
            "binary" => fs::write(&file, [0, 255, side.as_bytes()[0]]).unwrap(),
            _ => fs::write(&file, format!("{side}\n")).unwrap(),
        }
        r.run(&["add", "."]).unwrap();
        r.run(&["commit", "-m", side]).unwrap();
    }
}

fn resolution(r: &Repo, name: &str, mode: &str) -> Request {
    let mut q = action(r, "resolution", name);
    q.mode = mode.into();
    q.file_state = r.inspect_conflict(&q).unwrap()["state"]
        .as_str()
        .unwrap()
        .into();
    q
}

#[test]
fn compare_and_verify_diverged_tips() {
    let (_base, r) = setup();
    diverge(&r, "text");
    let mut q = action(&r, "tool", "");
    q.id = r.run(&["rev-parse", "other"]).unwrap().trim().into();
    q.upstream = "refs/heads/other".into();
    q.tool = "merge".into();
    let info = r.comparison(&q).unwrap();
    assert_eq!(info["ahead"], 1);
    assert_eq!(info["behind"], 1);
    assert_eq!(info["local"][0]["title"], "main");
    assert_eq!(info["incoming"][0]["title"], "other");
    assert_eq!(
        info["files"][0],
        json!({"path":"a [1].txt","added":1,"removed":1})
    );
    assert!(r.tool(&q).is_ok());
    r.run(&["branch", "-f", "other", "main"]).unwrap();
    assert!(r.comparison(&q).is_err());
    assert!(r.tool(&q).is_err());
}

#[test]
fn conflict_editor_preserves_bytes_and_rejects_stale_work() {
    let (_base, r) = setup();
    diverge(&r, "text");
    assert!(r.run(&["merge", "other"]).is_err());
    let mut q = resolution(&r, "a [1].txt", "edit");
    let v = r.conflict_view(&q).unwrap();
    assert_eq!(v["stages"]["1"]["text"], "base\n");
    assert_eq!(v["stages"]["2"]["text"], "main\n");
    assert_eq!(v["stages"]["3"]["text"], "other\n");
    q.text = v["work"].as_str().unwrap().into();
    assert!(r.validate(&q).is_err());
    q.text = "合并\r\n无尾换行".into();
    r.validate(&q).unwrap();
    let path = r.root.join(&q.name);
    fs::write(&path, "external").unwrap();
    assert!(r.validate(&q).is_err());
    assert!(r.write_resolution(&q).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "external");
    q.file_state = r.inspect_conflict(&q).unwrap()["state"]
        .as_str()
        .unwrap()
        .into();
    r.validate(&q).unwrap();
    r.write_resolution(&q).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), q.text);
}

#[test]
fn binary_and_modify_delete_conflicts() {
    for kind in ["binary", "delete"] {
        let (_base, r) = setup();
        diverge(&r, kind);
        assert!(r.run(&["merge", "other"]).is_err());
        let mut q = resolution(&r, "a [1].txt", "theirs");
        if kind == "binary" {
            assert_eq!(r.conflict_view(&q).unwrap()["binary"], true);
            q.mode = "edit".into();
            assert!(r.validate(&q).is_err());
            q.mode = "theirs".into();
            r.change(&q).unwrap();
            assert_eq!(fs::read(r.root.join(&q.name)).unwrap(), [0, 255, b'o']);
        } else {
            assert!(r.validate(&q).is_err());
            q.mode = "delete".into();
            r.change(&q).unwrap();
            assert!(!r.root.join(&q.name).exists());
        }
        assert!(r.run(&["ls-files", "-u"]).unwrap().is_empty());
    }
}

#[test]
fn rename_conflict_only_changes_selected_path() {
    let (_base, r) = setup();
    diverge(&r, "rename");
    assert!(r.run(&["merge", "other"]).is_err());
    let mut q = resolution(&r, "main", "ours");
    q.op = "conflictView".into();
    assert_eq!(
        r.conflict_view(&q).unwrap()["renames"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    r.change(&q).unwrap();
    assert!(r.root.join("other").is_file());
    for path in ["a [1].txt", "other"] {
        r.change(&resolution(&r, path, "delete")).unwrap();
    }
    assert_eq!(fs::read_to_string(r.root.join("main")).unwrap(), "base\n");
    assert!(r.run(&["ls-files", "-u"]).unwrap().is_empty());
}

#[test]
fn configured_external_merge_tool() {
    let (_base, r) = setup();
    diverge(&r, "text");
    assert!(r.run(&["merge", "other"]).is_err());
    for (key, value) in [
        ("merge.tool", "testtool"),
        ("mergetool.testtool.cmd", "cat \"$REMOTE\" > \"$MERGED\""),
        ("mergetool.testtool.trustExitCode", "true"),
    ] {
        r.run(&["config", key, value]).unwrap();
    }
    let q = resolution(&r, "a [1].txt", "external");
    r.change(&q).unwrap();
    assert_eq!(fs::read_to_string(r.root.join(&q.name)).unwrap(), "other\n");
    assert!(r.run(&["ls-files", "-u"]).unwrap().is_empty());
}

#[test]
fn line_patch_roundtrip() {
    let (_base, r) = setup();
    r.run(&["config", "core.autocrlf", "false"]).unwrap();
    let file = "代码 [1].txt";
    let path = r.root.join(file);
    fs::write(&path, "A\nB\nC\n").unwrap();
    r.run(&["add", "."]).unwrap();
    r.run(&["commit", "-m", "base"]).unwrap();
    fs::write(&path, "A\nfirst\nB\nsecond\nC\n").unwrap();
    let select = |tool: &str, line: &str| {
        let mut q = action(&r, "patch", file);
        q.tool = tool.into();
        q.staged = tool == "unstageLines";
        q.text = r.diff(&q).unwrap();
        q.lines
            .push(q.text.lines().position(|s| s == line).unwrap());
        q
    };
    let apply = |q: &Request| {
        let p = r.prepare_patch(q).unwrap();
        p.verify(&r, q).unwrap();
        let args = p.commands(q);
        r.run(&args[0].iter().map(String::as_str).collect::<Vec<_>>())
            .unwrap();
    };
    apply(&select("stageLines", "+first"));
    assert_eq!(
        r.run(&["show", &format!(":{file}")]).unwrap(),
        "A\nfirst\nB\nC\n"
    );
    apply(&select("unstageLines", "+first"));
    assert_eq!(r.run(&["show", &format!(":{file}")]).unwrap(), "A\nB\nC\n");
    apply(&select("discardLines", "+second"));
    assert_eq!(fs::read_to_string(&path).unwrap(), "A\nfirst\nB\nC\n");
    let q = select("stageLines", "+first");
    let patch = r.prepare_patch(&q).unwrap();
    fs::write(&path, "changed").unwrap();
    assert!(patch.verify(&r, &q).is_err());
}

#[test]
fn amend_reset_and_reflog_recovery() {
    let (_base, r) = setup();
    let tool = |q: &Request| {
        r.validate(q).unwrap();
        for args in r.tool(q).unwrap() {
            r.run(&args.iter().map(String::as_str).collect::<Vec<_>>())
                .unwrap();
        }
    };
    initial(&r);
    let first = r.run(&["rev-parse", "HEAD"]).unwrap().trim().to_string();
    fs::write(r.root.join("note"), "note").unwrap();
    r.run(&["add", "."]).unwrap();
    initial(&r);
    let mut q = action(&r, "tool", "");
    q.tool = "amend".into();
    q.message = "amended".into();
    tool(&q);
    assert_eq!(
        r.run(&["log", "-1", "--format=%s"]).unwrap().trim(),
        "amended"
    );
    let mut q = action(&r, "tool", "");
    q.tool = "reset".into();
    q.mode = "soft".into();
    q.id = first;
    let old = q.head.clone();
    tool(&q);
    assert_eq!(
        r.run(&["diff", "--cached", "--name-only"]).unwrap().trim(),
        "note"
    );
    let mut q = action(&r, "tool", "recovered");
    q.tool = "reflog".into();
    assert!(r
        .inspect(&q)
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["id"] == old));
    q.tool = "recover".into();
    q.id = old.clone();
    tool(&q);
    assert_eq!(r.run(&["rev-parse", "recovered"]).unwrap().trim(), old);
    q.tool = "reset".into();
    q.mode = "hard".into();
    assert!(r.tool(&q).is_err());
}

#[test]
fn independent_and_tracking_branches() {
    let (_base, r) = setup();
    initial(&r);
    r.run(&["init", "--bare", "-b", "main", "../remote.git"])
        .unwrap();
    r.run(&["remote", "add", "origin", "../remote.git"])
        .unwrap();
    r.run(&["push", "origin", "main:refs/heads/indoor_dev"])
        .unwrap();
    r.run(&["config", "branch.autoSetupMerge", "always"])
        .unwrap();
    let mut q = action(&r, "createFrom", "feature_a");
    q.source = "refs/remotes/origin/indoor_dev".into();
    q.id = q.head.clone();
    r.change(&q).unwrap();
    let state = || r.snapshot(&Request::default()).unwrap();
    assert_eq!(state()["tracking"], "");
    assert_eq!(state()["head"], q.id);
    let mut publish = action(&r, "push", "feature_a");
    publish.id = q.id.clone();
    r.change(&publish).unwrap();
    assert_eq!(state()["tracking"], "origin/feature_a");
    assert!(r.change(&publish).is_err());
    let mut un = action(&r, "unsetUpstream", "feature_a");
    un.upstream = "refs/remotes/origin/feature_a".into();
    r.change(&un).unwrap();
    assert_eq!(state()["tracking"], "");
    let mut set = action(&r, "setUpstream", "feature_a");
    set.source = q.source.clone();
    set.id = q.id.clone();
    r.change(&set).unwrap();
    assert_eq!(state()["tracking"], "origin/indoor_dev");
    let mut tracked = action(&r, "createFrom", "review");
    tracked.source = q.source;
    tracked.track = true;
    tracked.id = "0".repeat(40);
    assert!(r.change(&tracked).is_err());
    tracked.id = q.id;
    r.run(&["config", "branch.autoSetupMerge", "false"])
        .unwrap();
    r.change(&tracked).unwrap();
    assert_eq!(state()["tracking"], "origin/indoor_dev");
    let mut pull = action(&r, "pull", "");
    pull.source = "refs/heads/other".into();
    assert!(r.change(&pull).is_err());
    pull.source = "refs/heads/indoor_dev".into();
    r.change(&pull).unwrap();
    change(&r, "tracking", "");
}

#[test]
fn prune_preview_and_fetch_summary() {
    let (base, r) = setup();
    initial(&r);
    r.run(&["init", "--bare", "-b", "main", "../remote.git"])
        .unwrap();
    r.run(&["remote", "add", "origin", "../remote.git"])
        .unwrap();
    change(&r, "push", "");
    r.run(&["branch", "local-only"]).unwrap();
    r.run(&["branch", "--track", "kept", "origin/main"])
        .unwrap();
    r.run(&["tag", "local-tag"]).unwrap();
    r.run(&["config", "fetch.prune", "true"]).unwrap();
    r.run(&["config", "fetch.pruneTags", "true"]).unwrap();
    r.run(&["update-ref", "refs/remotes/elsewhere/old", "HEAD"])
        .unwrap();
    r.run(&["update-ref", "refs/remotes/origin/old/测试", "HEAD"])
        .unwrap();
    r.run(&["branch", "--track", "alias", "origin/old/测试"])
        .unwrap();
    r.run(&["remote", "set-head", "origin", "main"]).unwrap();
    change(&r, "fetch", "");
    assert_eq!(r.preview_prune("origin").unwrap(), ["origin/old/测试"]);
    let mut q = action(&r, "fetch", "");
    q.prune = true;
    let plan = terminal::Plan {
        sync: Value::Null,
        stage: None,
        point: None,
        guard: None,
        patch: None,
        ticket: 1,
        repo: r.clone(),
        request: q.clone(),
        commands: terminal::commands(&q).unwrap(),
        stale: r.preview_prune("origin").unwrap(),
    };
    assert_eq!(plan.preview()["stale"], json!(["origin/old/测试"]));
    r.run(&["update-ref", "refs/remotes/origin/extra", "HEAD"])
        .unwrap();
    assert!(plan.start(terminal::size(&q)).is_err());
    assert_eq!(r.preview_prune("origin").unwrap().len(), 2);
    r.run(&["clone", "../remote.git", "../publisher"]).unwrap();
    let other = Repo::open(&r.exe, &base.path().join("publisher"), false).unwrap();
    other
        .run(&[
            "-c",
            "user.name=Author",
            "-c",
            "user.email=test@example.com",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-m",
            "next",
        ])
        .unwrap();
    other
        .run(&["push", "origin", "main", "main:refs/heads/added"])
        .unwrap();
    q = action(&r, "fetch", "");
    q.prune = true;
    let before = fetch::FetchSnapshot::capture(&r, "origin").unwrap();
    r.change(&q).unwrap();
    assert_eq!(
        before.changes().unwrap(),
        json!({"added":1,"updated":1,"removed":2})
    );
    assert!(r.preview_prune("origin").unwrap().is_empty());
    let state = r.snapshot(&Request::default()).unwrap();
    let refs = state["refs"].as_array().unwrap();
    let gone: Vec<_> = refs
        .iter()
        .filter(|r| r["gone"] == true)
        .map(|r| r["name"].clone())
        .collect();
    assert_eq!(gone, [json!("alias")]);
    for name in ["local-tag", "elsewhere/old", "kept", "local-only"] {
        assert!(refs.iter().any(|r| r["name"] == name));
    }
    r.run(&[
        "config",
        "--add",
        "remote.origin.fetch",
        "+refs/tags/*:refs/tags/*",
    ])
    .unwrap();
    assert!(r.preview_prune("origin").is_err());
}

#[test]
fn remote_sync_with_local_bare() {
    let (base, r) = setup();
    initial(&r);
    r.run(&["init", "--bare", "-b", "main", "../remote.git"])
        .unwrap();
    r.run(&["remote", "add", "origin", "../remote.git"])
        .unwrap();
    change(&r, "push", "");
    r.run(&["clone", "../remote.git", "../other"]).unwrap();
    let other = Repo::open(&r.exe, &base.path().join("other"), false).unwrap();
    other
        .run(&[
            "-c",
            "commit.gpgsign=false",
            "-c",
            "user.name=A",
            "-c",
            "user.email=a@example.com",
            "commit",
            "--allow-empty",
            "-m",
            "remote",
        ])
        .unwrap();
    other.run(&["push", "origin", "main"]).unwrap();
    change(&r, "fetch", "");
    let mut preview = action(&r, "pull", "main");
    let info = r.sync_preview(&preview).unwrap();
    assert_eq!(info["count"], "1");
    assert!(info["rows"][0].as_str().unwrap().contains("remote"));
    assert!(info["fetched"].is_number());
    preview.source = "refs/heads/missing".into();
    assert!(r.sync_preview(&preview).unwrap()["count"].is_null());
    assert_eq!(
        r.snapshot(&Request::default()).unwrap()["counts"],
        json!([0, 1])
    );
    change(&r, "pull", "");
    assert_eq!(
        r.run(&["log", "-1", "--format=%s"]).unwrap().trim(),
        "remote"
    );
}

#[test]
fn error_guidance() {
    let base = tempfile::tempdir().unwrap();
    for (verb, text, title) in [
        ("add", "error: open('file'): Permission denied", "本地"),
        ("push", "permission denied (publickey)", "SSH"),
        ("fetch", "Authentication failed", "登录"),
        (
            "fetch",
            "cannot open .git/FETCH_HEAD: permission denied",
            "本地",
        ),
        ("push", "remote: GH006: Protected branch", "受保护"),
        ("pull", "permission denied", "拒绝访问"),
        (
            "merge",
            "Local changes would be overwritten by merge",
            "本地修改",
        ),
        (
            "push",
            "fatal: Could not resolve host: example.test",
            "远程主机名",
        ),
        ("branch", "error: The branch is not fully merged", "未合并"),
        (
            "status",
            "progress\nfatal: bad revision HEAD",
            "bad revision",
        ),
        ("push", "[rejected] non-fast-forward", "快进"),
    ] {
        let result = error::response(
            error::Error::git(verb, 128, text),
            &Request::default(),
            base.path(),
        );
        assert!(
            result["error"].as_str().unwrap().contains(title),
            "{result}"
        );
    }
}

#[test]
fn locked_index() {
    let (base, r) = setup();
    fs::write(r.root.join(".git/index.lock"), "").unwrap();
    let e = r.run(&["add", "--", "secret-argument"]).unwrap_err();
    let result = error::response(e, &Request::default(), base.path());
    assert!(result["error"].as_str().unwrap().contains("锁定"));
    assert!(!result.to_string().contains("secret-argument"));
}

#[test]
fn redacted_bounded_history() {
    assert_eq!(
        error::redact("\x1b[6n\x1b[?9001h\x1b]0;private-path\x07\x1b[?25hfatal: test".into()),
        "fatal: test"
    );
    let base = tempfile::tempdir().unwrap();
    let folder = base.path().join("Logs");
    fs::create_dir(&folder).unwrap();
    let path = folder.join("git-errors.json");
    fs::write(&path, serde_json::to_vec(&vec![json!({}); 50]).unwrap()).unwrap();
    let text="Authentication failed for https://name:SECRET@example.org/a?key=SECRET\nAuthorization: Bearer SECRET\ntoken=SECRET";
    error::response(
        error::Error::git("push", 128, text),
        &Request {
            cwd: base.path().join("private-folder"),
            branch: "main".into(),
            action: "push".into(),
            remote: "origin".into(),
            source: "refs/heads/topic".into(),
            ..Default::default()
        },
        base.path(),
    );
    let logs = error::list(base.path());
    assert_eq!(logs.len(), 50);
    assert_eq!(logs[0]["code"], 128);
    assert_eq!(logs[0]["ref"], "refs/remotes/origin/topic");
    assert_eq!(
        logs[0]["repoKey"],
        journal::path_key(&base.path().join("private-folder"))
    );
    assert_ne!(
        logs[0]["repoKey"],
        journal::path_key(&base.path().join("other"))
    );
    assert!(!logs[0].to_string().contains("private-folder"));
    assert!(!fs::read_to_string(path).unwrap().contains("SECRET"));
}
#[test]
fn staging_scope_binds_content_and_paths() {
    let (_base, r) = setup();
    let dir = r.root.join("src [1]");
    fs::create_dir(&dir).unwrap();
    let file = dir.join("中文.txt");
    fs::write(&file, "A").unwrap();
    let q = action(&r, "stageGroup", "src [1]");
    let batch = r.stage_scope(&q).unwrap().unwrap();
    fs::write(r.root.join("outside"), "unrelated").unwrap();
    batch.verify(&r, &q).unwrap();
    fs::write(&file, "B").unwrap();
    assert!(batch
        .verify(&r, &q)
        .unwrap_err()
        .message
        .contains("中文.txt"));
    fs::rename(file, dir.join("new")).unwrap();
    let err = batch.verify(&r, &q).unwrap_err();
    assert!(err.message.contains("new") && err.message.contains("中文.txt"));
    assert!(r.run(&["ls-files"]).unwrap().is_empty());
}

#[test]
fn practice_created_through_an_alias_has_a_stable_root() {
    let (base, r) = setup();
    let alias = r.root.join("..");
    let created = practice::open(&alias, &r.exe).unwrap();
    let reopened = practice::open(base.path(), &r.exe).unwrap();
    assert_eq!(created.root, dunce::canonicalize(&created.root).unwrap());
    assert_eq!(created.root, reopened.root);
    practice::verify(&alias, &reopened).unwrap();
}

#[test]
fn practice_reopens_existing_work_without_resetting_it() {
    let (base, r) = setup();
    let p = practice::open(base.path(), &r.exe).unwrap();
    practice::verify(base.path(), &p).unwrap();
    practice::verify(&r.root.join(".."), &p).unwrap();
    fs::write(p.root.join("README.md"), "custom content").unwrap();
    p.run(&["add", "README.md"]).unwrap();
    let state = p.index().unwrap();
    let resumed = practice::open(base.path(), &r.exe).unwrap();
    assert_eq!(resumed.root, p.root);
    assert_eq!(resumed.index().unwrap(), state);
    assert_eq!(
        fs::read_to_string(resumed.root.join("README.md")).unwrap(),
        "custom content"
    );
    p.run(&["remote", "set-url", "--push", "origin", "../other.git"])
        .unwrap();
    assert!(practice::verify(base.path(), &p).is_err());
}

#[test]
fn pr_review_reports_remote_changes_and_rejects_empty() {
    let diff = json!({"total_commits":1,"commits":[{"sha":"123","commit":{"message":"doc\n\nbody"}}],"files":[{"filename":"README.md","status":"modified"}]});
    let preview = pulls::review(&diff, "base", "feature").unwrap();
    assert_eq!(preview["id"], "feature");
    assert_eq!(preview["head"], "base");
    assert_eq!(preview["commits"][0]["title"], "doc");
    assert_eq!(preview["files"][0]["path"], "README.md");
    assert!(pulls::review(&json!({"commits":[],"files":[]}), "a", "b").is_err());
}
