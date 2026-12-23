# 参与 GitLoom

先搜索现有 Issue。错误请附最小复现和脱敏后的输出；安全问题走 [私密报告渠道](SECURITY.md)。功能建议请举一个真实 Git 工作流，写明执行前后的分支、暂存区和远端应当怎样变化。

1. 按 [构建说明](README.md#从源码构建) 准备 Windows x64 开发环境，从 main 创建短期分支。不要用真实工作仓库测试删除、重置、同步等操作。
2. 变更命令时同时检查预览、执行前重验、取消路径和日志脱敏。自动化测试用临时仓库和本地裸远程。勿提交 Data、dist、密钥或本机配置。
3. 界面源码在 public，静态简体中文片段的英文映射在 src-tauri/en.json。Cargo 构建生成 public/en 和 public/messages.js，不要手改或提交。保留用户提交、文件名和原始 Git 输出。
4. 在 PowerShell 运行下列命令，并从新目录启动便携包。界面修改请检查两种语言及缩小窗口后的布局。

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml --check
node --test test/impact.mjs
cargo test --manifest-path src-tauri/Cargo.toml --release --locked
.\build.ps1 -SideBySide
git diff --check
```

PR 请说明复现步骤、预期结果、兼容性和测试范围。引入依赖时说明必要性、许可及体积变化。发布前按 [发布检查](docs/release.md) 复核。
