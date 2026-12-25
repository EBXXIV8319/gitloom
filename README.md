# GitLoom

便携的 Windows Git 客户端。用图谱追踪提交，并排查看代码改动，推送前核对目标分支和提交清单。

**[下载 Windows x64 便携版](https://github.com/EBXXIV8319/gitloom/releases/latest)** · [使用指南](docs/guide.md) · [English](README.en.md) · [安全说明](SECURITY.md)

![深色提交图谱，展示分支、合并点、标签和 HEAD 的关系](docs/graph.png)

## 快速上手

1. 准备 Windows 10 1809 或更高版本（x64）、[Git for Windows 2.28+](https://git-scm.com/install/windows) 和 [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)。
2. 解压到可写目录，运行 `GitLoom.exe`。第一次可以选「进入练习仓库」，连远端也在本机。
3. 打开「提交历史 → 图谱」，输入关键词。按 Enter 定位，方向键切换，再按 Enter 查看差异。

![搜索“搜索”时，图谱中的 7 条匹配提交高亮，其余节点淡出](docs/search.png)

图谱搜索当前已加载的提交。要查更早的记录或提交正文，在历史列表里选「搜索完整历史」。

## 从改动到推送

| 按行查看差异、选择要暂存的改动 | 推送前检查命令、目标分支和提交清单 |
| --- | --- |
| [![左右对比](docs/diff.png)](docs/diff.png) | [![推送预览](docs/push.png)](docs/push.png) |

推送预览依据本地跟踪记录。远端可能有变化时，请先抓取。升级前请备份程序旁的 `Data` 目录。

## 从源码构建

安装 VS 2022 C++ 桌面生成工具、Windows SDK 和 [Rust](https://rustup.rs/)（stable MSVC x64），在项目根目录运行 PowerShell。

```powershell
.\build.ps1 -SideBySide
```

产物在 `dist`。更多信息见 [贡献指南](https://github.com/EBXXIV8319/gitloom/blob/main/CONTRIBUTING.md) 和 [MIT 许可](LICENSE)。
