# 本地 HTTP API

服务默认监听 `http://127.0.0.1:3788`。除静态资源外所有接口位于 `/api/` 下，请求与响应均为 UTF-8 JSON（文件流接口除外）。错误响应统一为 `{ "ok": false, "error": "说明" }`，部分错误带 `message` 或 HTTP 状态码区分。

## 状态与元信息

### `GET /api/health`

健康检查。启动脚本用它判断服务是否已在运行。

```json
{ "ok": true, "cli": "/home/user/.local/share/doubao_cli/app/current/doubao", "port": 3788 }
```

### `GET /api/status`

返回登录态、CLI 版本与运行环境。前端首次加载与登录后刷新调用。

```json
{
  "ok": true,
  "status": {
    "platform": "doubao-cli",
    "profile": "default",
    "loggedIn": false,
    "loginRequired": true,
    "accountId": "",
    "accountLabel": ""
  },
  "cliVersion": "2.41.1",
  "cliPath": "/home/user/.local/share/doubao_cli/app/current/doubao",
  "nodeVersion": "v22.24.0",
  "home": "/home/user",
  "hostname": "host",
  "platform": "linux",
  "defaultWorkspace": "/home/user/Doubao"
}
```

`defaultWorkspace` 的探测顺序：`~/Doubao` → `~/doubao` → `~/Documents` → 用户主目录。

### `GET /api/models`

调用 `doubao model list --json`，结果缓存 30 秒。

```json
{
  "ok": true,
  "models": [
    {
      "id": "doubao-pro",
      "name": "Doubao Pro",
      "is_default": true,
      "efforts": ["low", "medium", "high", "max"],
      "default_effort": "medium",
      "available": true
    }
  ]
}
```

### `GET /api/usage` → 501

CLI 2.41 不提供用量查询。

### `GET /api/projects` → `{ "ok": true, "projects": [] }`；`POST /api/projects` → 501

CLI 2.41 不支持项目功能。

### `GET /api/model`

兼容旧前端接口，返回最近一次缓存的第一个模型对象。

## 登录

### `POST /api/login`

启动 `doubao login --qr=png` 子进程。若已有进行中的登录进程则复用。

```json
{ "ok": true, "state": "starting", "message": "正在请求登录二维码…" }
```

### `GET /api/login/state`

```json
{
  "ok": true,
  "state": "waiting",
  "qrUrl": "/api/login/qr?t=1798265358906",
  "message": "请使用豆包 App 扫描二维码"
}
```

`state` 取值：`starting` | `waiting` | `success` | `error` | `cancelled`。`qrUrl` 仅在二维码 PNG 文件存在时返回。

### `GET /api/login/qr`

返回二维码 PNG 图片流（`content-type: image/png`，`cache-control: no-store`）；无二维码时 404。

### `DELETE /api/login`

取消正在进行或已结束的登录流程，返回 `{ "ok": true }`。

### `POST /api/logout`

取消登录子进程后执行 `doubao logout`，成功返回 `{ "ok": true }`，失败返回 502。

## 会话

### `GET /api/sessions?archived=0|1&limit=60`

调用 `doubao --list --limit <min(limit,100)> --json`，合并本地 `sessions-meta.json`。返回：

```json
{
  "ok": true,
  "source": "cli",
  "sessions": [
    {
      "id": "1798265358906000",
      "title": "帮我把工作区整理一下，生成一份报告",
      "updatedAt": "2026-12-26T06:09:18.000Z",
      "cwd": "/home/user/Doubao",
      "pinned": false,
      "archived": false
    }
  ]
}
```

`archived=1` 时只返回本地标记为归档的会话；默认排除归档会话。

### `POST /api/sessions`

新建任务。请求体：

```json
{
  "message": "帮我把工作区整理一下，生成一份报告",
  "workspace": "/home/user/Doubao",
  "model": "doubao-pro",
  "effort": "medium",
  "permission": "FullAccess",
  "confirmFullAccess": true
}
```

- `message` 必填；`workspace` 必须是存在的绝对路径（缺省用 `defaultWorkspace`）。
- `permission` 缺省 `AskOnRisk`；为 `FullAccess` 时必须同时传 `confirmFullAccess: true`，否则返回 `409 { "ok": false, "error": "FULL_ACCESS_CONFIRMATION_REQUIRED", ... }`。
- 服务端执行 `doubao -C <workspace> -p <message> --model ... --effort ... --permission-mode ... --output-format stream-json`，等待 `system/init` 中的 `session_id`（最长 60 秒）后返回任务快照：

```json
{
  "ok": true,
  "result": {
    "platform": "doubao-cli",
    "conversationId": "1798265358906000",
    "runId": "1798265358906123",
    "status": "running",
    "progress": "正在启动豆包 CLI…",
    "streamText": "",
    "tasks": { "total": 0, "running": 0, "completed": 0, "failed": 0, "cancelled": 0, "unknown": 0 },
    "pending": [],
    "artifacts": [],
    "startedAt": 1798265358906,
    "reply": null,
    "mode": "work",
    "accepted": true
  }
}
```

失败场景：60 秒内没有拿到会话 ID 返回 `504`；进程在产出 `session_id` 之前失败返回 `502` 并带 CLI 错误说明。

### `POST /api/sessions/:id/send`

在已有会话续聊，请求体同新建（`workspace` 可省略，自动用元数据里的 `cwd` 或默认目录），后台命令带 `--resume <id>`。返回结构与新建相同。

### `GET /api/sessions/:id/status?run=<runId>`

查询任务快照。`run` 不存在时取该会话最近一次任务；完全找不到（例如服务重启）返回：

```json
{
  "ok": true,
  "platform": "doubao-cli",
  "conversationId": "1798265358906000",
  "status": "failed",
  "progress": "",
  "tasks": null,
  "pending": [],
  "artifacts": [],
  "reply": null,
  "message": "任务状态已失效（本地服务可能已重启），请重新发送消息。"
}
```

任务快照主要字段：

| 字段 | 含义 |
| --- | --- |
| `status` | `running` / `completed` / `failed` / `cancelled` |
| `progress` | 当前阶段提示（如“正在执行工具 read_file”） |
| `streamText` | 当前助手消息的流式文本累计 |
| `tasks` | 工具任务统计：`total/running/completed/failed/cancelled/unknown` |
| `reply` | 终态时才有：`{ "role": "assistant", "text": "最终回复" }` |
| `message` | 失败原因 |
| `permissionDenials` | 被 CLI 拒绝的工具调用列表（如有） |

### `GET /api/sessions/:id/messages`

调用 `doubao --export <id>`，还原为前端消息列表：

```json
{
  "ok": true,
  "conversationId": "1798265358906000",
  "messages": [
    { "role": "user", "text": "帮我把工作区整理一下，生成一份报告", "messageId": "u0" },
    { "role": "assistant", "text": "已完成任务：...", "messageId": "a0" }
  ]
}
```

CLI 提示会话不存在时返回空数组；其他失败返回 502。

### `POST /api/sessions/:id/stop`

请求体可带 `{ "runId": "..." }`。向任务子进程发 `SIGTERM`，2.5 秒后如仍存活发 `SIGKILL`，返回 `{ "ok": true, "status": "cancelled", "stopped": true, "runId": "..." }`。

### `POST /api/sessions/:id/rename`

请求体 `{ "title": "新标题" }`，标题非空且不超过 20 字符；调用 `doubao rename <id> <title>` 并写入本地元数据。返回 `{ "ok": true, "verified": true, "changed": true }`。

### `POST /api/sessions/:id/delete`

调用 `doubao delete <id> --yes`，成功后删除本地元数据。返回 `{ "ok": true, "verified": true, "changed": true }`。

### `POST /api/sessions/:id/{pin|unpin|archive|unarchive}`

仅修改本地元数据中的对应标记，返回 `{ "ok": true, "verified": true, "changed": true }`。

## 文件系统与上传

### `GET /api/fs?dir=<绝对路径>`

列出目录下的子目录（忽略隐藏目录），用于工作目录选择器。

```json
{
  "ok": true,
  "dir": "/home/user/Doubao",
  "parent": "/home/user",
  "home": "/home/user",
  "dirs": [ { "name": "chats", "path": "/home/user/Doubao/chats" } ]
}
```

`dir` 支持 `~` 开头；不存在或不是目录时回退到用户主目录。

### `POST /api/fs/mkdir`

请求体 `{ "path": "/绝对/路径" }`，递归创建目录，返回 `{ "ok": true, "path": "..." }`。

### `GET /api/local-file?path=<绝对路径>&download=0|1`

以内联或附件方式返回本机文件流，按扩展名设置 `content-type`。仅接受绝对路径；不存在返回 404，非文件返回 400。

### `POST /api/upload?name=<文件名>`

请求体为原始文件字节（上限 100MB），写入 `DOUBAO_GUI_DATA/uploads/<时间戳>-<随机>-<文件名>`，返回：

```json
{ "ok": true, "name": "示例.pdf", "path": "/home/user/.local/share/doubao-work-gui/uploads/1798265358906-a1b2c3-示例.pdf", "size": 12345 }
```

CLI 2.41 的任务参数没有附件字段，当前界面未使用该接口发送附件，保留用于后续扩展。

## 静态资源

其余 GET 请求从 `public/` 返回静态文件（`index.html`、`app.js`、`style.css`、`vendor/*`），未匹配的路径回退到 `index.html`（前端路由使用 URL hash，不依赖服务端路由）。未知 `/api/*` 路径返回 `404 { "ok": false, "error": "接口不存在" }`。