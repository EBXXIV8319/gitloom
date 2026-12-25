# GitLoom

A portable Git client for Windows. Follow branches on an interactive graph, compare changes side by side and review outgoing commits before you push.

**[Download for Windows x64](https://github.com/EBXXIV8319/gitloom/releases/latest)** · [简体中文](README.md) · [User guide in Chinese](docs/guide.md) · [Security](SECURITY.md)

![Commit graph showing branches, merge commits, tags and HEAD](docs/graph.png)

## Quick start

1. Use Windows 10 1809 or later (x64), [Git for Windows 2.28+](https://git-scm.com/install/windows) and [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/).
2. Extract the ZIP to a writable folder and run `GitLoom.exe`. Choose English or Simplified Chinese. Try the practice repository with its local remote.
3. Open **Graph** in commit history and type a search term. Press Enter to locate a match, use the arrow keys to move between results and press Enter again to see the diff.

![Seven matching commits highlighted on the graph](docs/search.png)

The graph searches loaded commits. Choose **Search full history** in the list to find older commits or search message bodies.

## Review changes

| Compare files and stage selected lines | Check the command, destination and outgoing commits |
| --- | --- |
| [![Side-by-side diff](docs/diff.png)](docs/diff.png) | [![Push preview](docs/push.png)](docs/push.png) |

Push previews use local tracking refs. Fetch first if the remote may have changed. Back up the `Data` folder next to the executable before upgrading.

## Build from source

Install VS 2022 Build Tools for C++ desktop development, the Windows SDK and [Rust](https://rustup.rs/) (stable MSVC x64). Run PowerShell in the repository root.

```powershell
.\build.ps1 -SideBySide
```

Find the build in `dist`. See [Contributing](https://github.com/EBXXIV8319/gitloom/blob/main/CONTRIBUTING.md) and the [MIT license](LICENSE).
