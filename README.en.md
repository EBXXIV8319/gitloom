# GitLoom

Source v1.6.0 (internal candidate): full history search, expandable command explanations and sync previews. The download points to the latest published release; check its tag before upgrading.

[简体中文](README.md) · [Windows x64 portable download](https://github.com/EBXXIV8319/gitloom/releases/latest) · [Security](SECURITY.md)

A portable Windows Git client. Preview the files, branches and remotes affected before running a command. GitLoom uses your Git installation and the system WebView2 runtime. No bundled Git, Chromium or local server.

![Commit history](docs/history.png)

Search filters loaded commits first. Use **Search full history** for paged matches by author, hash and message across visible refs or the selected branch. Sync previews use local tracking refs and show up to 100 commits. The repository FETCH_HEAD timestamp does not guarantee that a specific remote is current.

## Start

1. Use Windows 10 1809 or newer (x64), [Git for Windows 2.28+](https://git-scm.com/install/windows) and [WebView2 Evergreen](https://developer.microsoft.com/microsoft-edge/webview2/). Compare the ZIP's SHA-256 with the release checksum. Extract to a writable folder and run GitLoom.exe.
2. Pick English or Simplified Chinese. Choose a trusted git.exe if detection fails. Choose an existing repository or enter practice. Only the second choice creates the practice repository. Explore freely in this local repository. Search the Git reference by feature, command or use case. Reading it never runs commands. Open your own project from the repository menu. GitLoom restores the last workspace next time.
3. Select files or folders to stage. Right-click branches for comparison, tracking, merge and deletion. Select a stash to apply, pop or drop it. Use the terminal for other Git commands. Review the path and arguments before execution. Stop interrupts a running command; it does not roll back completed steps.
4. Open Settings in the lower left and select Preferences to change language (reloads the window), automatic refresh, fetch interval and update checks. Anonymous startup checks query the latest stable GitHub release and never install anything. Offline or private releases may be unavailable.

## Workflows

Compare staged and later edits to the same file before committing. Use History to explore recovery choices. Inspect diagnostics before sharing. PR review lists commits and files from pushed branches and checks both tips again before creating a request. It does not push or merge.

Compare the selected branch with the current one before integrating changes.

![Compare branches](docs/branches.png)

Preview a new branch without setting an upstream. The impact summary is guidance, not a sandbox. Git aliases, hooks and external programs run with your permissions.

![Review the command](docs/preview.png)

Resolve text conflicts block by block. Edit the middle pane, then preview saving and staging. During rebase the current side is the new base. For binary conflicts choose a complete version.

![Resolve conflicts](docs/conflict.png)

Background fetch is opt-in per repository (1, 5, 15, 30 or 60 minutes) and skips pruning, tags and submodules. Use foreground Fetch for interactive authentication and pruning. Press F5 if a file notification is missed. Diff pages contain up to 450 lines; ordinary diff output and untracked files are limited to 64 MiB. Line staging is unavailable across pages.

Keep the Data directory private. It includes the WebView profile, practice repository and local history. Credentials remain with system tools. Review diagnostics before sharing. Recovery refs protect commits, not uncommitted files.

## Build from source

Install Visual Studio 2022 Build Tools with Desktop development with C++, Windows SDK and [Rustup](https://rustup.rs/) with the stable x86_64-pc-windows-msvc toolchain. Run PowerShell in the repository root:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --release --locked
.\build.ps1 -SideBySide
```

The first build downloads locked dependencies. Cargo generates the English UI and embeds both languages. No npm or Tauri CLI required. Find the executable in `dist\1.6.0\GitLoom` and the ZIP and SHA-256 file in `dist`. Use `-SkipZip` for just the folder. Node.js 22+ is optional for `node --test test/impact.mjs`.

GitLoom is [MIT licensed](LICENSE). See LICENSE.lucide, the xterm licenses in public/vendor and the packaged THIRD-PARTY.txt for dependencies.
