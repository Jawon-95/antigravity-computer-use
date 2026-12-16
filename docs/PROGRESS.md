# 项目进展记录 (Progress Log)

## 2026-12-16

### Milestone 1: 仓库初始化与 Claude 架构深度研究 — ✅ 已完成 (`beda063`)
- 初始化 Git 仓库（`main` 分支）与 Monorepo 目录结构。
- 编写只读分析脚本研究本地安装的 Claude Desktop (`19.28495.1.0`) 与 Claude Browser Extension (`1.0.112`)。
- 整理核心研究结论至 [`docs/research/01-claude-computer-use-analysis.md`](./research/01-claude-computer-use-analysis.md)，设计 Clean-Room 架构至 [`docs/architecture/01-system-architecture.md`](./architecture/01-system-architecture.md)。

### Milestone 2: 构建 Windows 原生桌面引擎 (`packages/desktop-mcp`) — ✅ 已完成 (`744bd4a`)
- 实现 `WinAgentHelper.cs`（Per-Monitor-V2 DPI 感知、`BitBlt` + `PrintWindow`、`SendInput` 键鼠/Unicode、Windows `UIAutomation`、全分辨率内存缓存 + `zoom` 无损裁剪）。
- 编译耗时 ~790ms（零外部依赖，直接使用系统内置 `.NET csc.exe`）。
- 实测基准（2560×1080）：热截图 ~75ms、`zoom` 裁剪 ~6ms、`app_list_windows` ~18ms、`app_screenshot` ~70ms、`app_ax_find` ~100ms。

### Milestone 3: 构建无需登录浏览器扩展 & 统一 MCP Bridge — ✅ 已完成
- 完成 `packages/browser-extension`（MV3 扩展，完全移除登录/云端耦合）：
  - `background.js`：本地 WebSocket 自动重连 + Keepalive + `chrome.debugger` (CDP) 完整执行器 + OffscreenCanvas 缩放/裁剪 + Console/Network/Dialog 捕获 + Tab Group 隔离 + `browser_batch`。
  - `content/accessibility-tree.js`：支持 Shadow DOM & iframe 的轻量 `ref_N` 语义树、`find`、React/Vue 友好 `form_input`、`getPageText`。
  - `content/visual-indicator.js`：Shadow DOM 隔离的发光边框、贝塞尔平滑幽灵光标、点击波纹、一键「Stop」急停条，截图前自动隐藏。
  - `popup.html` / `popup.js`：状态监控、端口配置、开关控制与急停/断开按钮。
- 完成 `packages/mcp-bridge`（零外部 NPM 依赖）：
  - `ws-server.mjs`：纯 Node.js RFC-6455 WebSocket 服务端（支持大帧分片与多浏览器实例）。
  - `tool-registry.mjs`：53 个统一桌面 + 浏览器工具 Schema 与原生 MCP `image` 响应格式化。
  - `bridge-hub.mjs` + `server.mjs` + `client-sdk.mjs`：统一暴露 MCP (`stdio` & `Streamable HTTP`) + REST API，并支持多客户端自动透明代理共享同一浏览器连接。

### Milestone 4: 端到端验证与文档完善 — ✅ 已完成
- 运行 `npm test`（`test-desktop-engine.mjs` + `test-e2e-bridge.mjs`），全链路 100% 通过。
- 完善 `README.md` 接入指南，支持直接推送到任意 Git 远程仓库。
