# Open Computer Use — Standalone Desktop + Login-Free Browser Automation

独立、无需登录、全平台可集成的高性能 Computer Use 套件（桌面端原生 Windows 引擎 + 无需登录 Chrome/Edge MV3 扩展 + 统一 MCP & HTTP Bridge Server）。

设计灵感源自对 Claude Desktop Computer Use 与 Claude Browser Extension 的架构逆向研究（详见 [`docs/research/01-claude-computer-use-analysis.md`](./docs/research/01-claude-computer-use-analysis.md)），100% Clean-Room 独立实现，无闭源依赖、无需任何云端账号登录，可直接集成到 Antigravity、Cursor、Claude Code、Windsurf、Cline、OpenAI Agents、LangChain 或任意自研 Agent 平台。

## 核心特性

- **零登录浏览器扩展 (MV3)**：直接操控你当前的 Chrome/Edge/Brave 浏览器（复用现有登录态与 Cookie），基于 `chrome.debugger` (CDP) + 轻量 `ref_N` 无障碍树 + 发光边框 & 幽灵光标 + Tab Group 隔离 + 一键急停，无需账号登录。
- **毫秒级原生桌面引擎 (Windows)**：常驻原生 Win32/UIAutomation 进程，支持全屏模式 + 应用/窗口作用域模式 (`app_*`)、Per-Monitor-V2 DPI 感知、统一坐标帧 + 高清 `zoom`、原生 Unicode (CJK/Emoji) 输入。
- **单回合批处理**：支持 `computer_batch`、`app_batch` 与 `browser_batch`，一次调用执行多步操作，告别慢吞吞的单步往返。
- **全平台接入**：同时支持 **MCP (`stdio`)**、**MCP (`Streamable HTTP`)** 以及 **REST API (`POST /api/tool`)**。

## 目录结构

```text
├── docs/
│   ├── research/        # Claude Computer Use 架构研究报告
│   ├── architecture/    # Clean-Room 系统架构与工具规范
│   └── PROGRESS.md      # 项目进展与里程碑记录
├── scripts/             # 研究分析脚本、一键构建与端到端测试脚本
└── packages/
    ├── desktop-mcp/     # Windows 原生桌面控制引擎 (C# Win32/UIA + Node 封装)
    ├── browser-extension/ # 无需登录 Chrome/Edge MV3 扩展
    └── mcp-bridge/      # 统一 MCP Server (stdio + HTTP) & Local WebSocket Bridge
```

## 快速开始

> 详细构建与接入步骤将在构建验证完成后更新。
