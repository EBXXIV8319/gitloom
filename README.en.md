# GitLoom

GitLoom is a portable Git client for Windows, available in English and Simplified Chinese. Trace branches on an interactive graph, stage individual lines and review the destination and commits before you push.

**[Download for Windows x64](https://github.com/EBXXIV8319/gitloom/releases/latest)** · [简体中文](README.md) · [User guide in Chinese](docs/guide.md) · [Security](SECURITY.md)

![Commit graph showing branches, merge commits, tags and HEAD](docs/graph.png)

## Find a commit on the graph

Open **Graph** in commit history and search by keyword, author or commit hash. Matches stand out as the other nodes fade. Press Enter to locate a match, use the arrow keys to move between results and press Enter again to inspect the changes.

![Matching commits highlighted on the graph](docs/search.png)

The graph searches loaded commits. To find older changes or search message bodies, enter a query in the history list and choose **Search full history**.

## Review and share changes

| Stage individual lines | Check what you will push |
| --- | --- |
| [![Side-by-side diff](docs/diff.png)](docs/diff.png) | [![Push preview with destination and outgoing commits](docs/push.png)](docs/push.png) |
| Two fixes in one file? Compare both sides and stage just the lines for the first fix. | Fetch the latest refs, then review the destination branch and outgoing commits. |

- **Understand commands.** Expand a preview to see what each Git option does and how it affects files, staging and branches.
- **Work across branches.** Compare commits unique to each side and resolve conflicts file by file. Create a recovery point before a reset or rebase to keep the original commit.
- **Practice locally.** Try committing, pulling and pushing with a sample project and a remote on your own computer.

## Get started

Use Windows 10 1809 or later (x64), [Git for Windows 2.28+](https://git-scm.com/install/windows) and [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/). Extract the ZIP to a writable folder, run `GitLoom.exe` and open your project or the practice repository. Back up the adjacent `Data` folder before upgrading.

## Build from source

Install VS 2022 Build Tools for C++ desktop development, the Windows SDK and [Rust](https://rustup.rs/) (stable MSVC x64). Run `.\build.ps1 -SideBySide` in PowerShell from the project root. The output is in `dist`.

[Contributing](https://github.com/EBXXIV8319/gitloom/blob/main/CONTRIBUTING.md) · [Apache License 2.0](LICENSE) · [Notice](NOTICE)
