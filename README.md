# Open Computer Use — 独立桌面 + 无需登录浏览器 Computer Use 套件

一套**完全独立、无需任何云端账号登录、零第三方 NPM 依赖、可集成到任意 AI 平台**的高性能 Computer Use 套件（Windows 原生桌面控制引擎 + Chrome/Edge 无需登录 MV3 浏览器扩展 + 统一 MCP / HTTP / WebSocket Bridge）。

设计基于对 Claude Desktop Computer Use (`19.28495.1.0`) 与 Claude Browser Extension (`1.0.112`) 的只读架构逆向研究（详见 [`docs/research/01-claude-computer-use-analysis.md`](./docs/research/01-claude-computer-use-analysis.md)），采用 **100% Clean-Room 独立开源实现**，不含任何闭源二进制文件，可直接推送到任意公开/私有 Git 仓库。

---

## 核心特性（对齐 Claude Computer Use 的丝滑体验）

1. **无需登录的 Chrome / Edge MV3 浏览器扩展** (`packages/browser-extension`)
   - 直接操控你正在使用的真实浏览器（完整保留现有登录态、Cookie 与扩展，无需启动无头浏览器或重启加调试端口）。
   - **完全本地连接** (`ws://127.0.0.1:18792`)，零登录、零云端账号、零 OAuth、支持 Chrome / Edge / Brave / Arc。
   - 基于 `chrome.debugger` (CDP) + `Emulation.setFocusEmulationEnabled`，支持后台标签页无干扰操作。
   - **语义 `ref_N` + 视觉坐标混合寻址**：`read_page` / `find` / `form_input`（原生 setter 兼容 React/Vue 受控组件）/ `browser_computer`（同时支持 `[x, y]` 与 `ref_N`）。
   - **视觉反馈层**：发光边框 + 贝塞尔平滑移动幽灵光标 + 点击波纹 + 底部一键「Stop」急停条；截图前自动隐藏，确保给模型的截图 100% 干净。
   - **Tab Group 隔离**：新建标签页自动归类到独立 `Agent` 标签页组。

2. **毫秒级 Windows 原生桌面控制引擎** (`packages/desktop-mcp`)
   - 使用 Windows 内置 `.NET csc.exe` 编译为常驻原生进程（`win-agent-helper.exe`），零冷启动延迟。
   - **Per-Monitor-V2 DPI 感知**：高分屏（125%/150%/200%）和多显示器坐标零偏移。
   - **双模式控制**：
     - 全屏模式 (`screenshot`, `zoom`, `left_click`, `type`, `key`, `scroll`, `left_click_drag`, `computer_batch` 等)
     - 应用/窗口作用域模式 (`app_list_windows`, `app_screenshot`, `app_zoom`, `app_ax_find`, `app_read_element`, `app_click`, `app_type`, `app_batch` 等，基于 `PrintWindow` + Windows UIAutomation)
   - **统一坐标帧 + 无损局部放大 `zoom`**：从全分辨率缓存裁剪局部清晰画面，但点击坐标始终保持在原全屏坐标帧，模型永不换算出错。
   - **原生 Unicode 输入**：Win32 `KEYEVENTF_UNICODE` 完整支持中文、Emoji 与符号，不受输入法干扰。

3. **53 个统一工具 + 单回合批处理 + 全平台即插即用** (`packages/mcp-bridge`)
   - 支持 `computer_batch`、`app_batch`、`browser_batch`，一次工具调用执行多步操作。
   - **零外部依赖**（纯 Node.js 内置模块，内置 RFC-6455 WebSocket 服务端 + MCP `stdio` + MCP `Streamable HTTP` + REST API）。
   - **多客户端无缝共享**：若已启动后台 Daemon，后续接入的多个 MCP `stdio` 客户端自动透明代理到同一个浏览器连接，无端口冲突。

---

## 实测性能基准（2560×1080 显示器）

| 操作 | 实测耗时 | 说明 |
|---|---|---|
| 原生助手编译 (`csc.exe`) | ~790ms | 首次自动编译，后续复用 |
| 常驻原生引擎启动 | ~86ms | 进程常驻，后续调用无冷启动 |
| 全屏截图 (2560×1080 → 1280×540 JPEG) | **~75ms** | 精确 2.000× 缩放坐标帧 |
| 无损局部放大 (`zoom` 600×400 PNG) | **~6ms** | 直接从全分辨率内存缓存裁剪 |
| 窗口枚举 (`app_list_windows`) | **~18ms** | 自动过滤 DWM Cloaked 不可见窗口 |
| 单窗口截图 (`app_screenshot`) | **~70ms** | `PrintWindow(PW_RENDERFULLCONTENT)` |
| UIAutomation 控件树查询 (`app_ax_find`) | **~100ms** | 返回 `element_index` 与窗口相对坐标 |

---

## 快速开始

### 1. 构建原生桌面助手（Windows）

```powershell
npm run build
```

### 2. 加载「无需登录」浏览器扩展（Chrome / Edge / Brave）

1. 打开浏览器扩展管理页：`chrome://extensions` 或 `edge://extensions`
2. 开启右上角 **开发者模式 (Developer mode)**
3. 点击 **加载已解压的扩展程序 (Load unpacked)**，选择本仓库下的：
   `packages/browser-extension`
4. 完成！**无需登录任何账号**。当 Bridge 运行时，扩展图标会亮起绿色 `ON` 徽标。

### 3. 接入任意平台

#### 方式 A：MCP `stdio`（推荐 — Antigravity / Cursor / Claude Code / Windsurf / Cline）

在你的 MCP 配置文件中加入：

```json
{
  "mcpServers": {
    "open-computer-use": {
      "command": "node",
      "args": ["d:/projects/claude-computer-use/packages/mcp-bridge/src/server.mjs", "--stdio"]
    }
  }
}
```

> 开箱即用：若后台未运行 Daemon，MCP Server 会自动在 `ws://127.0.0.1:18792` 启动浏览器桥接；若已运行 Daemon，则自动透明复用！

#### 方式 B：常驻 Daemon 模式（MCP Streamable HTTP + 通用 REST API）

```powershell
npm run daemon
```

启动后即可通过以下端点接入任意语言/Agent 框架（OpenAI Agents / LangChain / AutoGen / Python / Go 等）：
- Browser Extension WebSocket Bridge: `ws://127.0.0.1:18792`
- MCP Streamable HTTP: `POST http://127.0.0.1:18793/mcp`
- 通用 REST API:
  - `GET  http://127.0.0.1:18793/health`
  - `GET  http://127.0.0.1:18793/api/tools`
  - `POST http://127.0.0.1:18793/api/tool` (`{ "tool": "screenshot", "params": {} }`)

#### 方式 C：Node.js / TypeScript SDK

```js
import { OpenComputerUseClient } from './packages/mcp-bridge/src/client-sdk.mjs';

const cu = new OpenComputerUseClient();
const tabs = await cu.call('tabs_context_mcp');
const tree = await cu.call('read_page', { filter: 'interactive' });
await cu.call('browser_batch', {
  steps: [
    { name: 'form_input', input: { ref: 'ref_1', value: 'hello world' } },
    { name: 'browser_computer', input: { action: 'key', text: 'Enter' } },
    { name: 'browser_computer', input: { action: 'screenshot' } }
  ]
});
```

---

## 运行自检测试

```powershell
npm test
```

## 目录结构

```text
├── docs/
│   ├── research/01-claude-computer-use-analysis.md   # Claude 架构逆向研究报告
│   ├── architecture/01-system-architecture.md        # Clean-Room 架构设计规范
│   └── PROGRESS.md                                   # 阶段进展记录
├── scripts/
│   ├── research-inspect.mjs                          # Claude Desktop & 扩展结构分析脚本
│   ├── analyze-architecture.mjs                      # @ant/claude-native 与构建块分析
│   ├── analyze-tools-and-protocols.mjs               # 工具集与坐标帧分析
│   ├── analyze-extension-and-scaling.mjs             # CDP 命令、无障碍树与视觉层分析
│   ├── generate-extension-icons.mjs                  # 扩展图标生成脚本
│   ├── test-desktop-engine.mjs                       # 桌面原生引擎基准测试
│   └── test-e2e-bridge.mjs                           # 全链路 MCP + HTTP + WS 端到端测试
└── packages/
    ├── desktop-mcp/                                  # Windows 原生 Win32/UIA 桌面引擎
    ├── browser-extension/                            # 无需登录 Chrome/Edge MV3 扩展
    └── mcp-bridge/                                   # 零依赖统一 MCP + HTTP + WS Bridge
```
