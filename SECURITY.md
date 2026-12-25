# 安全与凭据 / Security

请针对最新正式版本报告问题。不要在公开 Issue 提交漏洞细节。优先使用 [GitHub 私密漏洞报告](https://github.com/EBXXIV8319/gitloom/security/advisories/new)。若未启用，请通过维护者的私密联系方式协调，或只在 Issue 请求私密渠道，不附细节。

请提供版本、必要配置、最小复现、影响和脱敏后的证据。不要上传 Data、真实仓库、私钥、Cookie、认证头或完整日志。泄露令牌时先撤销并轮换，再清理副本。

- 本地署名用于标记提交作者。访问远程仓库时需单独认证。HTTPS 交给系统凭据助手，SSH 使用本机密钥及 Agent。GitHub API 授权与 Git 传输分开管理。请只授权所需权限，退出时检查系统凭据及 GitHub 已授权应用。
- 不要在命令行、URL、配置、截图或 Issue 中嵌入秘密。日志会遮盖部分凭据，仍可能有用户名、路径、仓库名和钩子输出。移动便携目录前关闭程序并核对 Data 内容。
- 只打开可信仓库。Git 配置、过滤器、钩子和外部工具可执行程序。确认后，Git 命令会直接在本机执行。停止命令后，已经完成的修改会保留。
- 启动版本检查使用匿名 GitHub API，可在设置中关闭。手动检查时，只有主动选择 GitHub 账号才会通过 Git Credential Manager 取用该账号的凭据，请求固定的 GitLoom 发布接口。后台抓取默认关闭，启用后会联系仓库配置的远程。下载后核对独立可信来源的 SHA-256，校验文件不能替代签名。

Report issues against the latest stable release privately using [GitHub security advisories](https://github.com/EBXXIV8319/gitloom/security/advisories/new). If unavailable, request a private contact without disclosing details. Include a minimal reproduction, impact, version and redacted evidence. Never share Data, secrets, unredacted logs or real repositories. Revoke exposed credentials immediately. Git, hooks and helpers run as your account. Use only trusted repositories and binaries.
