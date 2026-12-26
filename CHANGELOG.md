# 更新日志

## [0.1.1] - 2026-12-26

### 新增

- 深色主题：界面颜色全部改为 CSS 变量，新增完整深色配色（背景、侧栏、卡片、弹层、输入区、Markdown、登录页、目录选择器等）
- 默认跟随系统深浅色（`prefers-color-scheme`），系统切换时界面实时更新
- 设置中新增「外观：跟随系统 / 浅色 / 深色」，可即时预览，取消自动还原，保存后记住选择
- `index.html` 内联脚本在加载样式前应用主题，避免深色系统下启动闪白

## [0.1.0] - 2026-12-26

首个公开版本。

### 新增

- 适配 `@bytedance/doubao-cli` 2.41.x 原生 CLI 的本地 Node 服务 `server.mjs`（无第三方依赖，仅监听 `127.0.0.1`）
- 仿豆包工作桌面端的前端界面：侧栏会话列表、欢迎页、输入区、实时任务卡片、Markdown/表格/代码块渲染与复制
- 扫码登录：`doubao login --qr=png` 二维码图片展示 + 登录状态轮询；复用已有 CLI 登录态；退出登录
- 任务执行：新建任务与 `--resume` 续聊，解析 `stream-json` NDJSON 事件，实时展示流式文本、工具调用进度、耗时与停止按钮
- 会话管理：列表、搜索、重命名（真实 CLI）、删除（真实 CLI）、置顶与归档（本地元数据）、历史消息导出（`--export`）
- 模型与推理强度：读取 `doubao model list --json`，按模型支持的 `efforts` 动态展示强度选项
- 工作目录选择器（浏览目录、新建目录）与权限三档映射（`ask_risky` / `ask_always` / `always_allow`），选择全部允许时提交前弹出确认框
- 启动脚本 `start.sh`（自动探测 WorkBuddy/nvm/系统 Node 与豆包 CLI，Chrome 系浏览器 `--app` 独立窗口，重复启动保护，`stop` 子命令）
- 安装脚本 `install.sh`（安装到 `~/.local/share/doubao-work-gui`，写入 `~/.local/bin/doubao-gui` 与桌面菜单项）
- 开发用模拟 CLI `tools/mock-cli/doubao`（实现 2.41 契约，支持延迟、失败、权限拒绝等模拟）
- Playwright 端到端冒烟脚本 `tests/e2e.mjs`

### 已知限制

- 不支持 CLI 2.41 本身没有的能力：云电脑、项目、附件对话、用量查询
- 非交互模式下 `ask_risky` / `ask_always` 会被 CLI 直接拒绝风险操作，连续执行任务需选择「全部允许」
- 实时任务状态保存在服务内存中，服务重启后不保留
- 主题仅内置浅色与深色两套，暂无跟随日出日落的自动切换

[0.1.1]: https://github.com/scpchen/doubao-work-gui/releases/tag/v0.1.1
[0.1.0]: https://github.com/scpchen/doubao-work-gui/releases/tag/v0.1.0