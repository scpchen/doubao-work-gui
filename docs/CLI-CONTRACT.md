# 豆包 CLI 2.41.x 契约（本项目依赖部分）

以下内容来自本机安装的 `@bytedance/doubao-cli@2.41.1` 实测（`--help`、`resources/js_app/cli-help.txt`、命令输出与 `stream-json` 事件），是本项目适配的唯一依据。

> 注意：2.41.x **没有** `headless` 子命令，也没有 `sessions create/status/list/read` 这类 JSON 子命令。0.23.x 的契约已不适用。

## 可执行文件位置

- npm 全局包：`~/.local/bin/doubao` 是指向 `../lib/node_modules/@bytedance/doubao-cli/scripts/run.cjs` 的 Node 包装脚本
- 原生运行时：`~/.local/share/doubao_cli/app/current/doubao`（x64 ELF，约 86MB，由 postinstall 安装）
- 业务 JS：`~/.local/share/doubao_cli/app/current/resources/js_app/{entry-cli-router,entry-cli-chat,entry-moa}/main.js`
- 帮助文本：`~/.local/share/doubao_cli/app/current/resources/js_app/cli-help.txt`

本项目优先直接调用原生二进制（不依赖 Node 包装脚本），也兼容指向包装脚本的 `DOUBAO_CLI_BIN`。

## 命令总览

| 命令 | 作用 | 输出 / 退出码 |
| --- | --- | --- |
| `doubao --version` | 版本 | stdout：`doubao 2.41.1` |
| `doubao auth status [--verify]` | 登录态检查 | 已登录：stdout 含账号标识，退出码 0；未登录：stderr `login_required: ...`，退出码 4；**不支持 `--json`** |
| `doubao login [--qr=small\|full\|png]` | 扫码登录 | `--qr=png` 时 stdout 输出临时二维码 PNG 路径；登录成功退出码 0；无法获取二维码时 stderr `auth_unavailable: ...`，退出码 3 |
| `doubao logout` | 退出登录 | 退出码 0 |
| `doubao model list --json` | 模型列表 | 见下方“模型列表 JSON” |
| `doubao --list [--limit N\|--all] [--cursor C] --json` | 会话列表 | 见下方“会话列表 JSON” |
| `doubao --export <session_id>` | 导出历史消息 | JSON 数组：`[{ "query": "...", "response": "..." }, ...]` |
| `doubao rename <session_id> <新标题>` | 重命名 | 标题长度 ≤ 20 个字符 |
| `doubao delete <session_id> --yes` | 删除会话 | 必须带 `--yes` |
| `doubao -p <prompt> ...` | 执行任务（非交互） | 见下方“任务参数”与 `stream-json` 事件 |

### 任务参数

```bash
doubao \
  [-C <工作目录>] \
  -p <提示词> \
  [--model <模型 id>] \
  [--effort none|minimal|low|medium|high|xhigh|max] \
  --permission-mode <ask_always|ask_risky|always_allow> \
  --output-format text|json|stream-json \
  [--resume <session_id>]
```

- `--permission-mode` 与 `--dangerously-bypass-approvals-and-sandbox` 互斥；本项目使用前者，三档对应：
  - 前端 `AskOnRisk` → `ask_risky`
  - 前端 `AlwaysAsk` → `ask_always`
  - 前端 `FullAccess` → `always_allow`
- 续聊：`doubao --resume <session_id> -C <dir> -p <新消息> ...`
- CLI 始终在本机执行，没有远端工作区或云电脑模式；`-C` 决定其工作目录。
- CLI 没有 `--mode`、`--runtime`、附件、项目、用量等参数或命令。

## 模型列表 JSON

```json
{
  "ok": true,
  "result": {
    "type": "model_list",
    "models": [
      {
        "id": "doubao-pro",
        "name": "Doubao Pro",
        "is_default": true,
        "efforts": ["low", "medium", "high", "max"],
        "default_effort": "medium"
      }
    ]
  }
}
```

`efforts` 中每个元素可能是字符串，也可能是对象 `{ "level": "..." }`（本项目解析时做了兼容）。

## 会话列表 JSON

```json
{
  "ok": true,
  "result": {
    "type": "session_list",
    "count": 1,
    "sessions": [
      {
        "session_id": "1798265358906000",
        "title": "帮我把工作区整理一下，生成一份报告",
        "updated_at": "2026-12-26T06:09:18.000Z",
        "cwd": "/home/user/Doubao"
      }
    ],
    "next_cursor": null,
    "has_more": false
  }
}
```

## 历史导出 JSON

`doubao --export <session_id>` 输出纯 JSON 数组：

```json
[
  { "query": "帮我把工作区整理一下，生成一份报告", "response": "已完成任务：..." },
  { "query": "继续补充第二部分", "response": "已完成任务：..." }
]
```

`response` 通常是 Markdown 字符串；若是对象，本项目会优先取 `content` / `text` 字段，否则序列化。

## `stream-json` 事件

任务使用 `--output-format stream-json` 时，stdout 是逐行 JSON（NDJSON）。实测事件如下。

### 1. 初始化

```json
{ "type": "system", "subtype": "init", "session_id": "1798265358906000" }
```

新会话的 `session_id` 从这里获得；续聊时与传入的 `--resume` 一致。

### 2. 流式文本增量

```json
{
  "type": "stream_event",
  "session_id": "1798265358906000",
  "message_id": "m-1798265358906",
  "event": {
    "type": "content_block_delta",
    "delta": { "type": "text_delta", "text": "正" }
  }
}
```

同一 `message_id` 的 `text` 依次拼接为当前可见正文；若 `message_id` 变化，前端应视为新消息（本项目重置 `streamText`）。最终回复仍以 `result` 的 `content` 为准。

### 3. 助手工具调用

```json
{
  "type": "assistant",
  "session_id": "1798265358906000",
  "message": {
    "id": "m1",
    "role": "assistant",
    "content": [
      { "type": "tool_use", "id": "t1", "name": "read_file", "input": { "path": "/home/user/Doubao" }, "input_status": "..." }
    ]
  }
}
```

普通文本回复也可能以 `assistant` 事件出现：

```json
{
  "type": "assistant",
  "session_id": "1798265358906000",
  "message": { "id": "m2", "role": "assistant", "content": [{ "type": "text", "text": "..." }] }
}
```

工具用 assistant 消息的 `message.id` 形如 `${msgId}:tool_use:${toolId}`，同一 `tool_use_id` 在后续 `tool_result` 中对应。

### 4. 工具结果

```json
{
  "type": "user",
  "session_id": "1798265358906000",
  "message": {
    "id": "m1:tool_result:t1",
    "role": "user",
    "content": [
      { "type": "tool_result", "tool_use_id": "t1", "is_error": false, "content": "ok", "content_status": "..." }
    ]
  }
}
```

### 5. 终态结果

成功：

```json
{
  "type": "result",
  "subtype": "success",
  "is_error": false,
  "session_id": "1798265358906000",
  "result": { "type": "text", "content": "最终 Markdown 回复" },
  "log_id": "...",
  "message_id": "...",
  "tool_calls": []
}
```

失败：

```json
{
  "type": "result",
  "subtype": "error_during_execution",
  "is_error": true,
  "session_id": "1798265358906000",
  "errors": ["错误描述"],
  "error": { "code": "internal_error", "message": "..." }
}
```

带权限拒绝时：

```json
{
  "type": "result",
  "subtype": "success",
  "is_error": false,
  "session_id": "...",
  "result": { "type": "text", "content": "..." },
  "permission_denials": [
    { "tool_name": "bash", "tool_use_id": "t9", "prompt": "command: rm -rf /tmp/x" }
  ]
}
```

### 同步命令的错误 JSON

当同步命令（如 `model list --json`）失败且输出 JSON 时，格式为：

```json
{ "ok": false, "errors": ["..."], "code": "..." }
```

或 stderr 单行 `<code>: <message>`（例如 `login_required: ...`、`auth_unavailable: ...`、`invalid_arguments: ...`）。

## 本项目解析策略对照

| 事件 / 输出 | `server.mjs` 处理 |
| --- | --- |
| `system/init` | 记录 `job.sessionId`，新会话以此返回 `conversationId` |
| `stream_event` + `text_delta` | 按 `message_id` 重置/追加 `job.streamText` |
| `assistant` 的 `tool_use` | 累加 `job.tasks.total/running`，记录进行中的工具名与输入摘要（`progressNotes`） |
| `user` 的 `tool_result` | 根据 `is_error` 更新 `completed/failed`，记录完成提示 |
| `result` 成功 | `finalText = result.content`，状态 `completed` |
| `result` 失败 | `error = errors[0] || error.message`，状态 `failed`，保留 `permission_denials` |
| 子进程异常退出 / 无输出 | 归类失败，`error` 取 stderr 中去除 `code:` 前缀的说明文本 |
| `--list --json` | `extractJson()` 提取对象，合并本地元数据 |
| `--export` | `extractJsonArray()` 提取数组并转成 user/assistant 消息列表 |
| `auth status` | 退出码 4 或输出含 `login_required|未登录|not logged in` 判为未登录；成功时提取邮箱或 8–24 位数字账号 |
| `login --qr=png` | stdout 正则匹配 `.png` 结尾的临时文件路径，交给 `/api/login/qr` 返回图片 |