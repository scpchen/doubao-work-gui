# 豆包工作 · Linux 图形界面（doubao-work-gui）

![platform](https://img.shields.io/badge/platform-Linux%20x64-2ea44f)
![node](https://img.shields.io/badge/Node.js-%E2%89%A518-339933)
![cli](https://img.shields.io/badge/doubao--cli-2.41.x-4f6ef7)
![license](https://img.shields.io/badge/license-MIT-blue)

豆包官方目前没有面向 Linux 的桌面客户端，Linux 上能用的只有 `@bytedance/doubao-cli` 终端版。本项目为这个 CLI 做了一个**本地浏览器图形界面**，界面仿照豆包工作桌面端：左侧是会话列表，右侧是欢迎页、对话流、实时任务卡片和输入区。

它不修改、不代理、不破解豆包 CLI，只是在本机起一个只监听 `127.0.0.1` 的 Node 服务，把 CLI 的命令行能力（任务执行、流式输出、会话管理、模型列表、扫码登录）翻译成可视化界面。

![欢迎页](docs/screenshots/03-welcome.png)

## 界面预览

| 输入任务并确认授权 | 执行中：流式文本 + 工具进度 |
| --- | --- |
| ![输入任务](docs/screenshots/04-confirm.png) | ![执行中](docs/screenshots/05-live.png) |

| 任务完成：Markdown / 表格 / 代码块 | 模型与推理强度 |
| --- | --- |
| ![完成](docs/screenshots/06-done.png) | ![模型](docs/screenshots/07-model.png) |

| 会话操作菜单 | 扫码登录 |
| --- | --- |
| ![菜单](docs/screenshots/11-menu.png) | ![登录](docs/screenshots/01-login.png) |

### 深色模式

| 欢迎页（深色） | 任务完成（深色） |
| --- | --- |
| ![深色欢迎页](docs/screenshots/dark-welcome.png) | ![深色完成](docs/screenshots/dark-done.png) |

| 设置 · 外观选项 | 登录页（深色） |
| --- | --- |
| ![深色设置](docs/screenshots/dark-settings.png) | ![深色登录](docs/screenshots/dark-login.png) |

> 以上截图由内置模拟 CLI 在开发环境中拍摄，只用于展示界面布局；真实豆包 CLI 的界面结构完全一致，只有回复内容不同。

## 为什么需要它

- 豆包 macOS / Windows 桌面端无法直接在 Linux 上原生运行；用 Wine 跑 Windows 版时，本地文件、终端、命令执行等“本地电脑”能力大多不可用。
- `@bytedance/doubao-cli` 2.41 是原生二进制，能在 Linux 本机读写文件、执行命令、跑长任务，但没有交互式界面，参数和 `stream-json` 事件也不适合日常使用。
- 本项目把两者接起来：**CLI 负责在本机干活，界面负责展示、管理和确认**。

## 功能一览

| 功能 | 实现方式 | 说明 |
| --- | --- | --- |
| 扫码登录 | `doubao login --qr=png` | 界面显示二维码 PNG，自动轮询登录结果；已有 CLI 登录态会直接复用 |
| 退出登录 | `doubao logout` | 左下角账号菜单 |
| 新建任务 | `doubao -C <工作目录> -p <消息> --model ... --effort ... --permission-mode ... --output-format stream-json` | 后台子进程运行，先等 `system/init` 拿到 `session_id` 再返回 |
| 续聊 | `doubao --resume <会话ID> -p <消息> ...` | 在同一 CLI 会话里继续追问 |
| 实时输出 | 解析 `stream-json` NDJSON | 逐字流式文本、工具调用/结果统计、进度提示、耗时计时、停止按钮 |
| 历史消息 | `doubao --export <会话ID>` | 把 `[{query, response}]` 还原成用户/助手气泡 |
| 会话列表 | `doubao --list --limit 100 --json` | 合并本地元数据（置顶、归档、标题、工作目录） |
| 重命名 / 删除 | `doubao rename <id> <标题>` / `doubao delete <id> --yes` | 真正修改 CLI 侧会话 |
| 置顶 / 归档 | 本地 `sessions-meta.json` | CLI 2.41 没有对应命令，属于界面层增强 |
| 模型选择 | `doubao model list --json` | 展示模型 id、默认模型标记，以及每个模型支持的推理强度 |
| 推理强度 | `--effort none/minimal/low/medium/high/xhigh/max` | 根据模型返回的 `efforts` 动态生成按钮 |
| 权限策略 | `--permission-mode ask_risky/ask_always/always_allow` | 界面三档：按需确认 / 始终询问 / 全部允许 |
| 工作目录 | `-C <dir>` | 目录选择器浏览本机文件夹，可新建目录；默认 `~/Doubao` |
| 停止任务 | 向 CLI 子进程发送 `SIGTERM`，2.5 秒后 `SIGKILL` | 状态标记为已取消 |
| 富文本渲染 | 本地内置 `marked` + `DOMPurify` | 标题、列表、表格、引用、行内代码、代码块与一键复制 |
| 独立应用窗口 | Chrome/Chromium/Edge `--app=URL` | 自动探测浏览器，只有 Firefox 时回退默认浏览器 |
| 深浅色主题 | CSS 变量 + `prefers-color-scheme` | 默认「跟随系统」，系统切换时实时更新；设置中可手动选跟随系统 / 浅色 / 深色 |

### 与桌面端的差异

豆包 CLI 2.41 没有提供以下接口，界面上已隐藏对应入口或返回明确提示：

- 云电脑模式（CLI 只在执行命令的本机运行）
- 项目（`/api/projects` 返回空列表，创建返回 501）
- 用量查询（`/api/usage` 返回 501）
- 附件上传进对话（上传接口仍在，但 CLI 没有附件参数，界面未启用入口）
- 交互式审批弹窗：CLI 在非交互模式下不会逐项等待用户点“允许”，`ask_risky` / `ask_always` 遇到需要确认的操作会直接拒绝并在结果中返回 `permissionDenials`；需要连续执行任务请选择“全部允许”（每次提交前界面仍会弹出确认框）

## 环境要求

- Linux x64（已在 Linux Mint 上部署使用）
- 豆包 CLI `@bytedance/doubao-cli` **2.41.x**，默认查找顺序：
  1. 环境变量 `DOUBAO_CLI_BIN`
  2. `$XDG_DATA_HOME/doubao_cli/app/current/doubao`（npm 版 `postinstall` 安装的原生运行时，通常在 `~/.local/share/doubao_cli/app/current/doubao`）
  3. `~/.local/share/doubao_cli/app/current/doubao`
  4. `~/.local/bin/doubao`（npm 全局 bin，会调用 Node 包装脚本）
  5. `PATH` 中的 `doubao`
- Node.js 18+（脚本会优先寻找 `~/.workbuddy/binaries/node/versions/*/bin/node`，其次 `~/.nvm`，再找系统 `node`）
- 浏览器：Chrome / Chromium / Edge / Brave（用于 `--app` 独立窗口）；只有 Firefox 时用 `xdg-open` 打开默认浏览器

> 本项目只适配 CLI 2.41.x 的命令契约（没有早期 `doubao headless ...` 子命令），不兼容 0.23.x 等旧版。

## 安装

### 1. 准备豆包 CLI

如果还没有安装：

```bash
# 以官方当前版本为准，项目按 2.41.1 开发验证
npm install -g @bytedance/doubao-cli@2.41.1
doubao --version   # 期望输出 doubao 2.41.1
```

如果 `doubao` 命令找不到，但 `~/.local/share/doubao_cli/app/current/doubao` 存在，本项目可以直接调用原生二进制，不依赖全局 `PATH`。

### 2. 获取本项目

```bash
git clone https://github.com/scpchen/doubao-work-gui.git
cd doubao-work-gui
```

或从 Releases 下载 `doubao-work-gui-0.1.0.tar.gz` 解压后进入目录。

### 3. 安装启动脚本（推荐）

```bash
bash install.sh
```

`install.sh` 会做这些事：

- 把 `server.mjs`、`public/`、`start.sh`、`README.md` 复制到 `~/.local/share/doubao-work-gui/`
- 生成 `~/.local/bin/doubao-gui` 启动器（`bash ~/.local/bin/doubao-gui`）
- 生成应用菜单项 `~/.local/share/applications/doubao-work-gui.desktop`（名称「豆包工作」）
- 刷新桌面数据库（存在 `update-desktop-database` 时）

也可以不安装，直接运行仓库目录里的 `bash start.sh`，数据与日志仍然写到 `~/.local/share/doubao-work-gui/`。

## 启动与停止

```bash
# 启动（应用菜单点「豆包工作」等效）
bash ~/.local/share/doubao-work-gui/start.sh

# 只起服务，用默认浏览器打开
bash ~/.local/share/doubao-work-gui/start.sh --browser

# 停止服务
bash ~/.local/share/doubao-work-gui/start.sh stop
```

- 服务地址：`http://127.0.0.1:3788`（可用 `DOUBAO_GUI_PORT` 修改端口）
- 启动脚本会先检查服务是否已在运行，避免重复启动；崩溃或重启后再执行一次即可
- 独立窗口使用 `~/.local/share/doubao-work-gui/browser-profile` 作为浏览器用户目录，不会和日常浏览器配置冲突
- 日志：`~/.local/share/doubao-work-gui/server.log`
- 本地元数据：`~/.local/share/doubao-work-gui/sessions-meta.json`
- 服务进程号：`~/.local/share/doubao-work-gui/server.pid`

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DOUBAO_GUI_PORT` | `3788` | 本地服务端口（始终只绑定 `127.0.0.1`） |
| `DOUBAO_GUI_DATA` | `~/.local/share/doubao-work-gui` | 日志、元数据、上传目录、浏览器配置目录 |
| `DOUBAO_CLI_BIN` | 自动探测 | 指定豆包 CLI 可执行文件，联调/开发时可指向模拟 CLI |
| `DOUBAO_MOCK_STATE` | 系统临时目录 | 仅模拟 CLI 使用：模拟会话与登录状态文件路径 |

## 使用说明

1. 首次打开：如果 CLI 已登录，界面右上角显示「已连接 · CLI 2.41.x」，左下角显示账号；如果未登录，会进入登录页，点击「获取二维码」后用豆包 App 扫码，或终端执行 `doubao login`。
2. 选择工作目录：输入区左下角「Doubao」按钮可以浏览并选择本机目录，`-C` 会作为 CLI 的工作目录；该目录就是模型能读写和执行的根目录。
3. 选择权限：默认「全部允许」，每次提交会弹出确认框；选择其他两档时，需要审批的操作会被 CLI 拒绝，适合只想让模型读文件、不希望它改文件的场景。
4. 选择模型与推理强度：模型列表来自 `doubao model list --json`；推理强度按模型支持的 `efforts` 动态显示，「默认」表示不传 `--effort`。
5. 发送任务：输入框回车或点击右侧按钮。执行期间会出现任务卡片，显示流式文本、工具调用数量、进度和耗时；可点击右下角停止按钮取消。
6. 任务完成后：右侧渲染最终 Markdown 回复；回复内容来自 CLI 的 `result` 事件，复制按钮使用系统剪贴板。
7. 继续对话：直接在同一会话继续发消息，后台使用 `--resume <会话ID>`。
8. 会话菜单：侧栏每个会话右侧的「…」支持重命名、置顶、归档、删除；删除会真正调用 `doubao delete <id> --yes`。
9. 外观：默认跟随系统深浅色，Linux 桌面切换深浅色主题时界面会自动跟着切换；也可以在「设置 → 外观」里固定为浅色或深色。

## 工作原理

```
┌────────────────────────────── 浏览器（127.0.0.1:3788）──────────────────────────────┐
│  public/index.html + style.css + app.js                                              │
│  ├─ 状态/登录：GET /api/status，POST /api/login，GET /api/login/state，GET /api/login/qr  │
│  ├─ 会话：GET/POST /api/sessions，GET .../messages，POST .../rename /delete /pin ...    │
│  ├─ 任务：POST /api/sessions（新建） / POST /api/sessions/:id/send（续聊）               │
│  └─ 轮询：GET /api/sessions/:id/status?run=<runId>（600ms 间隔）                        │
└───────────────────────────────────────┬─────────────────────────────────────────────┘
                                        │ HTTP（仅回环）
┌───────────────────────────────────────▼─────────────────────────────────────────────┐
│  server.mjs（Node.js，无第三方依赖）                                                  │
│  ├─ 查找并 spawn 豆包 CLI 原生二进制 / 包装脚本                                         │
│  ├─ 后台作业 runs Map：解析 stream-json → 流式文本、工具任务、终态结果                   │
│  ├─ 会话元数据 sessions-meta.json（置顶/归档/标题/cwd 缓存）                            │
│  └─ 静态文件服务 + 目录浏览 + 本机文件读取                                               │
└───────────────────────────────────────┬─────────────────────────────────────────────┘
                                        │ child_process.spawn
┌───────────────────────────────────────▼─────────────────────────────────────────────┐
│  doubao CLI 2.41.x（原生二进制，本机执行）                                             │
│  ├─ doubao auth status / login --qr=png / logout                                    │
│  ├─ doubao model list --json / --list --json / --export <id> / rename / delete       │
│  └─ doubao [-C dir] [-p msg] [--resume id] [--model] [--effort]                      │
│            [--permission-mode ...] --output-format stream-json                       │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

更多细节：

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)：模块划分、作业状态机、事件解析、深浅色主题、安全模型、设计取舍
- [docs/CLI-CONTRACT.md](docs/CLI-CONTRACT.md)：实测的豆包 CLI 2.41.1 命令、输出 JSON 与 `stream-json` 事件契约
- [docs/API.md](docs/API.md)：本地 HTTP API 一览与示例

## 目录结构

```
doubao-work-gui/
├── server.mjs              # 本地 HTTP 服务 + 豆包 CLI 适配层（单文件，无 npm 依赖）
├── start.sh                # 启动/停止脚本：探测 Node 与 CLI，起服务并用应用窗口打开
├── install.sh              # 安装到 ~/.local/share/doubao-work-gui 并写菜单项/启动器
├── public/
│   ├── index.html          # 页面骨架
│   ├── style.css           # 样式（浅色主题，仿豆包工作）
│   ├── app.js              # 前端逻辑（无框架，原生 JS）
│   └── vendor/
│       ├── marked.umd.js   # Markdown 解析（本地内置，离线可用）
│       └── purify.min.js   # HTML 消毒（DOMPurify）
├── docs/
│   ├── ARCHITECTURE.md
│   ├── CLI-CONTRACT.md
│   ├── API.md
│   └── screenshots/        # 界面截图
├── tools/mock-cli/doubao   # 开发用模拟 CLI（完整实现 2.41 契约，便于无账号测试）
├── tests/e2e.mjs           # Playwright 端到端冒烟脚本（可选）
├── CHANGELOG.md
├── LICENSE
└── README.md
```

## 开发与测试

项目运行时**没有任何 npm 依赖**，前端库已内置于 `public/vendor/`。需要 Node.js 18+ 和本机已安装的豆包 CLI 2.41.x。

### 用模拟 CLI 联调

仓库自带 `tools/mock-cli/doubao`，实现了 `--version`、`auth status`、`login --qr=png`、`logout`、`model list`、`--list`、`--export`、`rename`、`delete`、`-p` / `--resume` 与 `stream-json` 事件，并支持：

- 消息包含「详细」或「慢」：延长每步延时，方便观察流式状态
- 消息包含「失败」：返回 `error_during_execution` 结果
- 消息包含「权限」：返回带 `permissionDenials` 的结果
- 消息包含「错误工具」：把工具结果标记为失败

```bash
rm -f /tmp/doubao-mock-state.json
DOUBAO_CLI_BIN="$PWD/tools/mock-cli/doubao" \
DOUBAO_GUI_DATA="/tmp/doubao-dev-data" \
DOUBAO_GUI_PORT=3791 \
node server.mjs
```

另开终端验证接口：

```bash
curl http://127.0.0.1:3791/api/health
curl http://127.0.0.1:3791/api/status
curl http://127.0.0.1:3791/api/models
curl -X POST http://127.0.0.1:3791/api/login -H 'content-type: application/json' -d '{}'
```

### 端到端冒烟

需要 `playwright-core` 和 Chromium：

```bash
npm install --no-save playwright-core
CHROMIUM=/usr/bin/chromium BASE_URL=http://127.0.0.1:3791 SHOT_DIR=/tmp/doubao-shots node tests/e2e.mjs
```

脚本依次覆盖：登录页 → 扫码登录 → 欢迎页 → 发送任务 → 全部允许确认框 → 执行中 → 完成 → 模型/权限/目录弹层 → 续聊 → 会话菜单，并输出 `NO_ERRORS` 表示没有浏览器控制台报错。

### 验证深浅色主题

在浏览器开发者工具（F12）的 Rendering 面板中切换 `prefers-color-scheme`，或在 Playwright 中调用 `page.emulateMedia({ colorScheme: 'dark' })`，应看到界面在不刷新页面的情况下即时切换；「设置 → 外观」选择「跟随系统 / 浅色 / 深色」后分别验证实时预览、取消还原和保存后刷新仍生效。

### 用真实 CLI 验证

```bash
DOUBAO_GUI_PORT=3794 node server.mjs
curl http://127.0.0.1:3794/api/status   # 应返回 cliVersion、cliPath、loggedIn 等
```

## 安全说明

- 服务永远只绑定 `127.0.0.1`，不对外网开放；但它对本机所有用户/进程没有鉴权，**不要把端口转发到公网，也不要在共享主机上多用户共用**。
- 「全部允许」对应 CLI 的 `--permission-mode always_allow`，模型可以在工作目录及其可访问范围内读写文件和执行命令；界面在每次提交前会要求勾选确认。
- 会话内容、账号信息由豆包 CLI 自己管理（`~/.local/share/doubao_cli/`）；本项目只额外保存 `sessions-meta.json`（标题、cwd、置顶/归档标记），不保存登录凭据。
- 前端渲染使用 DOMPurify 消毒，Markdown 中的原始 HTML 会被过滤。
- 关闭页面不会立即终止正在运行的任务（后台服务进程继续运行并保留结果）；执行 `start.sh stop` 或重启服务会终止所有进行中的任务，重启后旧任务状态会提示“任务状态已失效”。

## 排错

| 现象 | 排查方式 |
| --- | --- |
| 页面打不开 / 空白 | `curl http://127.0.0.1:3788/api/health`；看 `~/.local/share/doubao-work-gui/server.log` |
| 右上角显示「未连接」 | `~/.local/share/doubao_cli/app/current/doubao --version`；确认 Node 能启动；检查 `DOUBAO_CLI_BIN` 是否指向错误路径 |
| 界面识别不到登录态 | 终端执行 `doubao auth status`，看是否提示 `login_required`；在界面重新扫码或终端 `doubao login` |
| 登录二维码不显示 | 查看 `server.log` 中 CLI 输出；云服务器/无外网环境 CLI 会返回 `auth_unavailable`，需要在可联网的本机操作 |
| 发送消息后提示超时 | 终端手动运行一次 `doubao -C <目录> -p "你好" --output-format stream-json`，确认 CLI 自身能正常完成 |
| 风险操作被拒绝 | 把权限切到「全部允许」；`ask_risky` / `ask_always` 在无 TTY 环境下会被 CLI 直接拒绝 |
| 任务中关掉浏览器再打开看不到进度 | 重新进入该会话可读取历史消息；实时进度只存在内存中，可重新发送 |
| 应用菜单没有「豆包工作」 | 注销/重登桌面，或终端 `bash ~/.local/share/doubao-work-gui/start.sh`；确认 `.desktop` 文件在 `~/.local/share/applications/` |
| 中文输入法/字体异常 | 界面使用系统中文字体回退；Linux Mint 默认字体即可正常显示 |

## 已知限制

- 仅支持 Linux 与 CLI 2.41.x；不保证与后续 CLI 版本的事件格式兼容
- 主题只支持浅色、深色与跟随系统，没有定时或按日出日落自动切换
- 实时任务进度保存在服务进程内存，服务重启后无法恢复正在运行的任务
- 没有多用户、远程访问、鉴权设计，定位是单机个人工具
- 不提供云电脑/项目/用量/附件等 CLI 本身没有的能力
- 置顶、归档只是本地界面状态，换机器或换 `DOUBAO_GUI_DATA` 不会同步
- 没有打包成 AppImage/Flatpak/原生窗口，本质是本地 Web 应用 + 浏览器 `--app` 窗口

## 贡献

欢迎提 Issue 和 PR，尤其是：

- CLI 新版本输出格式变化后的适配
- 更多桌面环境（Cinnamon / XFCE / GNOME / KDE）的启动器兼容
- 任务历史按钮、快捷键、深色主题等界面增强

提交前请保证：

```bash
node --check server.mjs
node --check public/app.js
bash -n start.sh install.sh
```

## 免责声明

本项目是社区第三方工具，与字节跳动无关联，未获得豆包官方认可或背书。「豆包」相关名称与商标归其权利人所有。使用本项目产生的任何后果由使用者自行承担。

## License

[MIT](LICENSE) © 2026 scpchen