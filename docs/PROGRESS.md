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

### Milestone 4: 端到端验证与文档完善 — ✅ 已完成 (`9435635`)
- 运行 `npm test`（`test-desktop-engine.mjs` + `test-e2e-bridge.mjs`），全链路 100% 通过。
- 完善 `README.md` 接入指南，支持直接推送到任意 Git 远程仓库。

### Milestone 5: 体验深度对齐 — ✅ 已完成 (`5e01cf3`)
- 完成桌面端分层光效/虚拟鼠标/背景应用输入和浏览器后台分组隔离基础版。

### Milestone 6: 全面逆向补齐、`antigravity-computer-use` 品牌重构与 Antigravity 深度接入 — ✅ 已完成
- **全面补齐逆向发现机制**：
  - 桌面端与浏览器端均实现 **Fitts 定律五次平滑虚拟鼠标**（自然弧线 + 微过冲 + 速度倾斜）；
  - 桌面端补齐 `CollisionWatch`（用户移动鼠标自动让权）、`verifyPixels`（点击前像素变化防误点）、后台优先 `app_click`/`app_type`/`app_scroll`（UIA Pattern / Win32 `PostMessage`）与 `app_focused_control`；
  - 浏览器端补齐 `read_page(allFrames: true)` 跨帧读取、`read_downloads` 下载追踪，并修复实测发现的 `<label>` 抢占 `find` 排序问题（`form_input` 自动穿透 `label.control`）。
- **Antigravity 极光主题色 & 零残留重塑**：
  - 桌面端与浏览器端统一切换为 Antigravity 宇宙靛蓝-青紫极光主题（`#6366F1` → `#8B5CF6` → `#38BDF8`），浏览器分组升级为蓝色 `Antigravity`（运行中 `✦ Antigravity`），重新生成极光图标；
  - `packages/` 全量扫描确认 **0 处** `claude` / 旧品牌残留；60 个工具全部通过 Gemini 严格 JSON Schema 校验。
- **直接接入当前 Antigravity 并完成真实端到端实测**：
  - 写入全局 MCP 配置 `C:\Users\Jawon\.gemini\config\mcp_config.json` 与全局 Skill `C:\Users\Jawon\.gemini\config\skills\antigravity-computer-use\SKILL.md`；
  - 跑通桌面真实记事本自动化（`test-live-desktop-ux.mjs`）、MCP 协议与 60 工具校验（`test-e2e-bridge.mjs`）以及 **真实 Microsoft Edge 159 免登录加载扩展 + 蓝色 `Antigravity` 分组真后台并发测试**（`test-real-edge-extension.mjs`，6 步后台批处理 654ms）。
