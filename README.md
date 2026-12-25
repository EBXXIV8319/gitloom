# GitLoom

GitLoom 是一款便携的 Windows Git 客户端，支持简体中文和英文。用图谱追踪分支，按行挑选要提交的改动，推送前看清目标仓库、分支和提交清单。

**[下载 Windows x64 便携版](https://github.com/EBXXIV8319/gitloom/releases/latest)** · [使用指南](docs/guide.md) · [English](README.en.md) · [安全说明](SECURITY.md)

![深色提交图谱中的分支、合并点、标签和 HEAD](docs/graph.png)

## 在图谱里找提交

打开「提交历史 → 图谱」，输入关键词、作者或提交哈希。匹配的节点会高亮，其余节点淡出。按 Enter 定位，用方向键切换，再按 Enter 查看这次改了哪些文件。

![搜索“搜索”时，图谱高亮匹配的提交](docs/search.png)

图谱搜索已加载的提交。要查更早的记录或提交正文，回到历史列表，输入关键词后选「搜索完整历史」。

## 从改代码到推送

| 按行选择改动 | 推送前核对去向 |
| --- | --- |
| [![左右对比代码改动](docs/diff.png)](docs/diff.png) | [![预览推送命令、目标分支和提交清单](docs/push.png)](docs/push.png) |
| 同一个文件改了两件事？左右对比后，只暂存这次要提交的行。 | 先抓取最新记录，再检查要发往哪个分支、包含哪些提交。 |

- **理解命令**　展开预览，查看 Git 参数以及操作对工作区、暂存区和分支的影响。
- **处理分支**　比较两边各自的提交，逐个文件解决冲突。重置或变基前可创建恢复点，留住原来的提交。
- **本机练习**　内置示例项目和本地远程仓库，可以直接练习提交、拉取和推送。

## 开始使用

准备 Windows 10 1809 或更高版本（x64）、[Git for Windows 2.28+](https://git-scm.com/install/windows) 和 [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)。解压到可写目录，运行 `GitLoom.exe`，打开自己的项目或选择「进入练习仓库」。升级前请备份程序旁的 `Data` 目录。

## 从源码构建

安装 VS 2022 C++ 桌面生成工具、Windows SDK 和 [Rust](https://rustup.rs/)（stable MSVC x64），在项目根目录用 PowerShell 运行 `.\build.ps1 -SideBySide`。产物位于 `dist`。

[贡献指南](https://github.com/EBXXIV8319/gitloom/blob/main/CONTRIBUTING.md) · [Apache License 2.0](LICENSE) · [版权声明](NOTICE)
