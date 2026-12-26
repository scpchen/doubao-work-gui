# 架构说明

## 总览

本项目是一个单进程、零 npm 依赖的本地 Web 应用，由三层组成：

1. **浏览器端**（`public/`）：单页应用，负责所有界面交互，通过 `fetch` 调用本地 HTTP API 获取状态，并按 600ms 间隔轮询任务状态。
2. **本地服务**（`server.mjs`）：Node.js `http.createServer`，对外提供 `/api/*` 与静态文件；负责查找并启动豆包 CLI 子进程、解析输出、维护会话元数据和后台作业。
3. **豆包 CLI**（2.41.x 原生二进制）：真正执行任务的进程，支持 `auth status` / `login` / `model list` / `--list` / `--export` / `rename` / `delete` 以及 `-p ... --output-format stream-json`。

服务始终绑定 `127.0.0.1`，默认端口 `3788`，设计为单机个人工具，没有账号体系与远程访问能力。

## 目录与模块职责

### `server.mjs`

单文件约 1000 行，按逻辑大致分为：

| 区域 | 职责 |
| --- | --- |
| 配置区（顶部） | 读取 `DOUBAO_GUI_PORT`、`DOUBAO_GUI_DATA`、`DOUBAO_CLI_BIN`；定义 `PUBLIC_DIR`、`META_FILE`、上传目录、MIME 表、上传大小上限（100MB） |
| `findCli()` | 按 `DOUBAO_CLI_BIN` → XDG 数据目录原生运行时 → `~/.local/bin/doubao` → PATH 查找 CLI，只接受可执行文件 |
| `findNodePaths()` / `cliEnv()` | 收集 `~/.workbuddy/binaries/node/versions/*/bin`、`~/.nvm/.../bin`、`~/.local/bin` 拼入子进程 `PATH`，保证 npm 包装脚本能定位 Node；并设置 `NO_COLOR=1` |
| 输出处理工具 | `stripAnsi()` 去 ANSI 转义；`extractJson()` 从容错文本里提取 JSON 对象；`extractJsonArray()` 提取 `--export` 的 JSON 数组 |
| `runCli()` / `runCliSimple()` | 执行一次性 CLI 命令（带超时、收集 stdout/stderr，退出码 / `login_required` / `auth_unavailable` 归类） |
| `authStatus()` | 调用 `doubao auth status`，通过退出码和输出关键字判断登录态，并尝试从输出中提取邮箱或数字账号显示 |
| 会话相关 | `listSessions()` 调 `--list --limit 100 --json` 并合并本地元数据；`loadMeta()` / `setMeta()` / `removeMeta()` 读写 `sessions-meta.json` |
| 任务参数 | `mapPermission()` 把前端三档权限映射到 CLI 的 `ask_risky` / `ask_always` / `always_allow`；`buildTaskArgs()` 组装 `-p` / `--resume` / `-C` / `--model` / `--effort` / `--permission-mode` / `--output-format stream-json` |
| 作业管理 | `runs = new Map()` 保存所有进行中与已结束任务；`newJob()` / `startJob()` 负责 spawn 子进程；`handleStreamEvent()` 解析 `stream-json`；`jobSnapshot()` 输出前端轮询结构 |
| 登录流程 | `startLogin()` 执行 `doubao login --qr=png`，从 stdout 中正则识别临时二维码 PNG 路径；`/api/login/state` 返回状态与 `qrUrl`；`/api/login/qr` 流式返回 PNG；`/api/login` DELETE 取消 |
| 静态文件与 `handleApi()` | 解析 `/api/*` 路由；其余路径做静态文件服务（带路径穿越防护、缓存头） |
| 启动日志 | 打印 `Doubao Work GUI: http://127.0.0.1:<port>` 与探测到的 CLI 路径 |

### `public/index.html` + `style.css` + `app.js`

- 无框架、无构建步骤，直接由浏览器加载 `app.js`（约 1500 行）与 `vendor/marked.umd.js`、`vendor/purify.min.js`。
- 页面结构：左侧栏（品牌、新建任务、搜索、会话分类、账号与设置）、主区（顶栏、会话内容/欢迎页、输入区）、若干弹层（登录、确认框、模型、权限、目录、设置、重命名、会话菜单）。
- 关键状态：`state.sessions`、`state.current`、`state.messages`、`state.live`（当前任务运行状态）、`state.models`、`state.prefs`（保存在 `localStorage`）。
- 任务轮询：发送消息拿到 `runId` 后，`pollStatus()` 每 600ms 请求 `/api/sessions/:id/status?run=<runId>`，直到终态；期间刷新 `streamText`、`tasks`、耗时和进度提示。
- 会话切换：使用 URL hash（`#/s/<id>`，ID 允许 `[A-Za-z0-9_-]`），刷新页面自动恢复；历史消息由 `/api/sessions/:id/messages` 提供。
- 本地偏好：`runtime`、`permission`、`model`、`effort`、`workspace`、`theme` 等保存在 `localStorage`；默认 `permission=FullAccess`，每次发送前要求用户在确认弹窗里确认。

### 主题（深浅色）

- 偏好保存在 `localStorage` 的 `dwg.prefs.theme`，取值 `system`（默认）| `light` | `dark`。
- `index.html` 在加载 `style.css` 之前有一段内联脚本，读取该偏好并结合 `prefers-color-scheme` 提前设置 `data-theme` 与 `color-scheme`，避免深色系统下首屏闪白。
- `style.css` 顶部 `:root` 定义浅色 CSS 变量；`:root[data-theme="dark"]` 提供深色覆盖；`@media (prefers-color-scheme: dark) { :root[data-theme="system"] { ... } }` 负责跟随系统。除二维码白底、Logo 渐变、代码块等少量固定色外，界面颜色都来自变量。
- `app.js` 的 `applyTheme()` 根据偏好与 `window.matchMedia('(prefers-color-scheme: dark)')` 计算实际主题，写入 `data-theme`、`data-resolved-theme` 与 `color-scheme`；监听系统主题变化事件，在「跟随系统」模式下自动更新。
- 设置弹层「外观」的三个按钮会即时预览：取消或关闭弹层时还原，保存后写入偏好并在下次打开时生效。

### 脚本与工具

| 文件 | 作用 |
| --- | --- |
| `start.sh` | 停止/启动管理；探测 Node（WorkBuddy 自带优先）、启动 `server.mjs`、等待 `/api/health` 就绪；用 Chromium 系浏览器 `--app=URL --class=DoubaoWork` 打开独立窗口，回退 `xdg-open` |
| `install.sh` | 把运行文件复制到 `~/.local/share/doubao-work-gui`，写 `~/.local/bin/doubao-gui` 与 `~/.local/share/applications/doubao-work-gui.desktop` |
| `tools/mock-cli/doubao` | 模拟 CLI 2.41 全部契约；状态文件默认位于系统临时目录，可用 `DOUBAO_MOCK_STATE` 指定 |
| `tests/e2e.mjs` | Playwright 冒烟：登录 → 任务 → 确认 → 流式 → 完成 → 弹层 → 续聊 → 菜单 |

## 任务执行流程

```
用户点击发送
  │
  ├─ 前端校验：非空、非运行中；若 permission=FullAccess 弹出授权确认框
  │
  ├─ POST /api/sessions        （新会话）
  │  POST /api/sessions/:id/send（已有会话续聊）
  │     │
  │     ├─ 校验 message / workspace 存在 / FullAccess 必须带 confirmFullAccess=true
  │     ├─ startJob(buildTaskArgs(...))：spawn CLI，stdin ignore，stdout/stderr pipe
  │     ├─ 解析 stdout 每行 NDJSON：
  │     │    system(init)       → job.sessionId = session_id（新会话在此刻才有 ID）
  │     │    stream_event(delta)→ 按 message_id 重置/追加 streamText
  │     │    assistant(tool_use)→ 累加任务统计，记录进度提示
  │     │    user(tool_result)  → 更新任务完成/失败计数，记录进度提示
  │     │    result             → 终态：finalText = result.content，失败时 error = errors[0]
  │     ├─ waitForStart(job, 60s)：等到 sessionId 出现或进程结束
  │     └─ 返回 { ok:true, result: { conversationId, runId, status, progress, streamText, tasks, ... } }
  │
  ├─ 前端每 600ms GET /api/sessions/:id/status?run=<runId>
  │     └─ 服务端返回 jobSnapshot：state、streamText、tasks 统计、reply（终态才有）、permissionDenials、message
  │
  └─ 终态：completed / failed / cancelled
        前端移除 live 卡片，写入（或替换为）助手消息，刷新会话列表；
        完成后调用 /messages（--export）对齐最终历史
```

### 作业状态机

- `running` → `completed`：收到 `result` 且 `is_error=false`（或子进程退出码 0 且有结果）
- `running` → `failed`：收到 `result` 且 `is_error=true`，或子进程非零退出/无输出异常
- `running` → `cancelled`：用户点击停止，服务发送 `SIGTERM`，2.5 秒后 `SIGKILL`；或服务收到终止信号前被清理
- 服务重启后 `runs` 清空，前端轮询找不到 run 时返回 `status:"failed"` 与「任务状态已失效（本地服务可能已重启）」提示，不影响重新发送

### 输出解析注意事项

- CLI 的 stdout 可能混有非 JSON 提示行，解析时逐行 `JSON.parse`，失败则忽略该行。
- 错误结果有两种：`{type:"result", is_error:true, errors:[...]}` 与 `{ok:false, errors:[...], code}`；前者走流式任务通道，后者在同步命令（如 `model list`）失败时出现。
- `stream_event` 的 `message_id` 可能在任务中途变化（例如模型先输出一段过程文本再输出正式回复），此时清空 `streamText` 避免两段拼接；最终回复始终以 `result.content` 为准。
- `permission_denials` 原样带到快照中，前端在失败提示里展示被拒绝的工具名与提示。
- 新会话的 `conversationId` 取自 `system/init` 事件；如果 CLI 在 60 秒内没有吐出 init 且进程失败，接口返回 502 并带上 CLI 的 stderr。

## 会话与元数据

- CLI 侧会话列表来自 `doubao --list --limit 100 --json`，字段：`session_id`、`title`、`updated_at`（ISO 时间）、`cwd`。
- 本地 `sessions-meta.json` 结构（按会话 ID 索引）：

```json
{
  "<session_id>": {
    "title": "自定义标题",
    "cwd": "/home/user/Doubao",
    "updatedAt": 1798265358,
    "pinned": true,
    "archived": false,
    "archivedAt": 1798265999000,
    "model": "doubao-pro"
  }
}
```

- 合并策略：CLI 返回的会话为主体；`title` 本地覆盖（重命名后同时调用 CLI 和写本地）；`pinned` / `archived` 只存在本地；删除会话后同时 `removeMeta()`。
- 归档会话从默认列表隐藏，通过 `GET /api/sessions?archived=1` 查询。

## 登录流程

```
POST /api/login
  └─ startLogin()：spawn `doubao login --qr=png`
        ├─ 从 stdout 提取 PNG 文件路径（正则匹配以 .png 结尾的临时文件路径）
        ├─ loginJob.state = waiting，qrPath 保存
        └─ 子进程退出码 0 → state=success，随后 GET /api/status 刷新为已登录
GET /api/login/state → { state, qrUrl, message }；qrUrl 为 /api/login/qr?t=<ts>
GET /api/login/qr    → 读取 qrPath 指向的 PNG 流式返回（不存在则 404）
DELETE /api/login    → 终止 login 子进程，state=cancelled
```

- 登录子进程的 stdout 被持续解析以捕获二维码路径；`--qr=png` 生成的 PNG 由 CLI 在流程结束时自行清理。
- 如果当前环境无法获取二维码（例如云服务器无外网/被风控，CLI 返回 `auth_unavailable` 退出码 3），界面显示失败信息并用通用提示兜底。
- 已登录时点击登录不会重复起子进程；退出登录先取消未完成的 loginJob，再执行 `doubao logout`。

## 安全模型

- **网络面**：`HOST` 硬编码为 `127.0.0.1`；不提供 CORS 头部，浏览器同源访问；静态文件服务对路径做规范化防止目录穿越。
- **权限确认**：前端默认「全部允许」，每次发送都弹确认框；服务端强制要求新建/续聊请求带 `confirmFullAccess: true`，否则 409。
- **非交互审批限制**：CLI 的 `ask_risky` / `ask_always` 在非 TTY 下不能向用户提问，需要审批的操作会直接被拒；这不是本项目的缺陷，而是 CLI 无头模式的行为，因此 README 明确建议连续执行任务用「全部允许」。
- **文件访问**：工作目录通过 `-C` 传给 CLI；目录选择和 `/api/fs` 只列出目录，`/api/local-file` 可按绝对路径读取本机文件（用于消息中产物链接预览），暴露面与本地用户本身相同。
- **子进程环境**：不透传额外密钥；只扩充 PATH 并设置 `NO_COLOR=1`；stdout/stderr 仅写入内存与日志（日志不记录完整 prompt）。
- **上传目录**：`/api/upload` 将文件写入 `DOUBAO_GUI_DATA/uploads/`，文件名做 basename 与随机前缀处理，上限 100MB；界面未对 CLI 启用附件发送。

## 关键设计取舍

1. **为什么用本地 HTTP 服务而不是 Electron？**
   Linux 上 Electron 依赖体积大、打包复杂；本地 Node 服务 + 浏览器应用窗口零依赖、跨桌面环境（Cinnamon / XFCE / GNOME / KDE）、开发调试快。
2. **为什么不用 `node-pty` 直接驱动交互式终端？**
   CLI 2.41 提供 `stream-json` 结构化输出，能区分工具调用与文本、获取准确终态与错误码，比解析 TUI 转义序列可靠得多。
3. **为什么前端无框架？**
   界面规模约 1500 行，原生 JS 足够；避免构建工具链，用户 clone 下来即可运行。
4. **为什么实时状态用轮询而不是 SSE/WebSocket？**
   任务状态数据量很小，600ms 轮询实现简单、断线重连天然幂等；未来如需更低延迟可在不改前端数据结构的前提下替换为 SSE。
5. **为什么用 `--export` 而不是自己持久化消息？**
   让 CLI 成为会话内容的唯一真实来源，GUI 只保存界面元数据，避免双写不一致。
6. **为什么需要 `start.sh` 显式探测 Node？**
   桌面菜单启动时环境变量不含 `~/.local/bin` 与 WorkBuddy 自带 Node 路径，直接 `node` 会找不到；脚本按固定顺序探测并补进 PATH。

## 兼容性说明

- 仅针对 `@bytedance/doubao-cli` 2.41.x 验证；0.23.x 等旧版使用 `doubao headless ...` 子命令，接口不同，不兼容。
- 依赖 CLI 的 `--output-format stream-json`、`model list --json`、`--list --json`、`--export`、`login --qr=png` 等命令；若后续版本改字段，需要同步调整 `server.mjs` 中的解析逻辑。