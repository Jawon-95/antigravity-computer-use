# 项目进展记录 (Progress Log)

## 2026-12-16

### Milestone 1: 仓库初始化与 Claude 架构深度研究 — ✅ 已完成
- 初始化 Git 仓库（`main` 分支）与标准 Monorepo 目录结构。
- 编写只读分析脚本（`scripts/research-inspect.mjs`, `scripts/analyze-architecture.mjs`, `scripts/analyze-tools-and-protocols.mjs`, `scripts/analyze-extension-and-scaling.mjs`）研究本地安装的 Claude Desktop (`19.28495.1.0`) 与 Claude Browser Extension (`1.0.112`)。
- 关键发现整理成报告：[`docs/research/01-claude-computer-use-analysis.md`](./research/01-claude-computer-use-analysis.md)。
- 明确 Clean-Room 架构设计方案：[`docs/architecture/01-system-architecture.md`](./architecture/01-system-architecture.md)。

### Milestone 2: 构建 Windows 原生桌面引擎 (`packages/desktop-mcp`) — 🚧 进行中
- 使用 Windows 内置 .NET `csc.exe` 编译 Per-Monitor-V2 DPI 感知常驻原生助手（BitBlt/PrintWindow + SendInput + UIAutomation）。
- 实现全屏模式、App-Scoped 模式、统一坐标帧、`zoom` 与 `computer_batch`/`app_batch`。

### Milestone 3: 构建无需登录浏览器扩展 (`packages/browser-extension`) & 统一 MCP Bridge (`packages/mcp-bridge`) — ⏳ 待开始
- MV3 Service Worker + `chrome.debugger` CDP 执行器 + 本地 WebSocket 自动重连。
- 轻量 `ref_N` 无障碍树 + `find` + React/Vue 友好 `form_input` + 发光边框/幽灵光标/急停按钮。
- 统一 MCP (`stdio` + `HTTP`) + REST API Server。

### Milestone 4: 端到端实测与性能/丝滑度验证 — ⏳ 待开始
- 验证桌面端截图延迟、DPI 坐标精度、UIA 控件识别、Unicode 中文输入与批处理。
- 验证浏览器扩展免登录连接、CDP 点击/输入/截图、`read_page`/`form_input`、`browser_batch` 与视觉指示层。
