# Standalone Computer Use (`open-computer-use`) 架构设计规范

## 1. 总体架构

本项目将 **桌面控制（Desktop Computer Use）** 与 **浏览器控制（Browser Extension CDP）** 统一封装在一个**无需登录、零外部重依赖、全平台可接入**的开源架构中：

```mermaid
flowchart TB
    subgraph Platforms["任意 AI 平台 / Agent 客户端"]
        P1["Antigravity / Cursor / Claude Code / Windsurf"]
        P2["OpenAI Agents / LangChain / AutoGen / 自研 Agent"]
        P3["HTTP / TypeScript SDK 调用方"]
    end

    subgraph Server["Unified Computer-Use MCP & Bridge Server (Node.js)"]
        MCP_STDIO["MCP Server (stdio)"]
        MCP_HTTP["MCP Server (Streamable HTTP) + REST API"]
        WS_BRIDGE["Local WebSocket Bridge (ws://127.0.0.1:18792)"]
        DESKTOP_MGR["Desktop Session & Coordinate Frame Manager"]
        BROWSER_MGR["Browser Tool Router & Request Correlator"]
    end

    subgraph Desktop["Windows Native Desktop Engine (常驻 C#/.NET 进程)"]
        WIN_CAP["BitBlt / PrintWindow 截图 & Full-Res Zoom 缓存"]
        WIN_INPUT["Win32 SendInput (鼠标/平滑移动/滚轮/Unicode键盘/热键)"]
        WIN_UIA["UIAutomation (窗口枚举 / AX树查找 / 元素读取与点击)"]
        WIN_SYS["剪贴板 / 多显示器 / 应用启动"]
    end

    subgraph Browser["Login-Free Chrome/Edge MV3 Extension (无需登录)"]
        EXT_SW["Service Worker (WS 自动重连 + Keepalive + CDP 调度器)"]
        EXT_CDP["chrome.debugger (Input/Page/Runtime/Network/Emulation)"]
        EXT_AX["accessibility-tree.js (ref_N 语义树 + find + form_input)"]
        EXT_VIS["visual-indicator.js (发光边框 + 丝滑幽灵光标 + 一键停止)"]
        EXT_UI["Popup 控制面板 (连接状态 / 端口配置 / 急停按钮)"]
    end

    P1 -->|MCP stdio / HTTP| MCP_STDIO
    P2 -->|MCP HTTP / REST| MCP_HTTP
    P3 -->|HTTP JSON-RPC| MCP_HTTP

    MCP_STDIO --> DESKTOP_MGR
    MCP_STDIO --> BROWSER_MGR
    MCP_HTTP --> DESKTOP_MGR
    MCP_HTTP --> BROWSER_MGR

    DESKTOP_MGR <-->|Persistent NDJSON stdin/stdout| Desktop
    BROWSER_MGR <--> WS_BRIDGE
    WS_BRIDGE <-->|Local WebSocket (无需登录/无需注册表)| EXT_SW
    EXT_SW --> EXT_CDP
    EXT_SW --> EXT_AX
    EXT_SW --> EXT_VIS
```

---

## 2. 模块划分

| 目录 | 模块 | 职责 |
|---|---|---|
| `packages/desktop-mcp` | 原生桌面控制引擎 | C# 编译的常驻原生 Win32/UIA 进程 (`win-agent-helper.exe`) + Node.js 封装层，提供全屏 & 应用级双模式控制 |
| `packages/browser-extension` | 无需登录浏览器扩展 (MV3) | 兼容 Chrome/Edge/Brave，通过 `chrome.debugger` + 轻量 `ref_N` 语义树 + 发光边框/幽灵光标提供丝滑浏览器控制 |
| `packages/mcp-bridge` | 统一 MCP Server & Bridge | 单一入口提供 MCP (`stdio` + `HTTP`)、REST API 与 WebSocket Bridge，同时暴露全部桌面 + 浏览器工具 |
| `scripts/` | 研究分析 & 构建脚本 | 架构研究脚本、一键编译脚本、端到端冒烟测试脚本 |
| `docs/` | 研究方法、架构设计、进展记录 | 完整记录研究过程、技术选型与验证结果 |

---

## 3. 统一工具集规范（与 Claude Computer Use 语义对齐）

### 3.1 桌面端工具 (`desktop_*` / 兼容 Claude 命名)

- **视觉与坐标帧**：
  - `screenshot`：捕获当前显示器并智能缩放到模型友好分辨率（默认长边 ≤ 1280px），记录当前坐标帧并缓存原始全分辨率图像；返回 base64 PNG/JPEG 与精确坐标帧元数据。
  - `zoom`：输入 `region: [x0, y0, x1, y1]`（沿用最近一次 `screenshot` 坐标帧），从原始高分辨率缓存中无损裁剪放大返回，**不改变后续点击的坐标帧**。
  - `switch_display` / `list_displays`：列出与切换多显示器。
- **全屏键鼠输入**：
  - `left_click`, `double_click`, `triple_click`, `right_click`, `middle_click`（支持 `coordinate: [x, y]` 与 `modifiers`）
  - `mouse_move`（支持平滑轨迹插值）
  - `left_click_drag` (`start_coordinate`, `coordinate`)
  - `left_mouse_down`, `left_mouse_up`
  - `type`（Win32 `KEYEVENTF_UNICODE`，完整支持中文/Emoji/符号，不受输入法干扰）
  - `key`（支持组合键 `ctrl+c`, `alt+tab`, `win+r`, `Return`, `Escape`, `BackSpace`, `Page_Down` 等）
  - `hold_key`（按住按键指定时长）
  - `scroll`（支持 `up`/`down`/`left`/`right` 与刻度）
  - `cursor_position`、`wait`
- **系统与应用**：
  - `list_apps`、`open_application`、`read_clipboard`、`write_clipboard`
- **应用/窗口作用域模式（App-Scoped Mode）**：
  - `app_list_windows`：列出所有可见窗口 (`hwnd`, `pid`, `title`, `processName`, `bounds`, `isMinimized`)
  - `app_screenshot`：针对单个 `hwnd` 使用 `PrintWindow(PW_RENDERFULLCONTENT)` 捕获清晰窗口画面并建立窗口坐标帧
  - `app_zoom`：在窗口坐标帧内高清放大局部区域
  - `app_ax_find`：使用 Windows UIAutomation 搜索窗口内控件，返回带 `element_index`、`role`、`name`、`value`、窗口相对 `[x, y, w, h]` 与状态（`enabled`/`checked`/`focused`）的紧凑列表
  - `app_read_element`：按 `element_index` 读取控件完整属性与文本值
  - `app_click`, `app_type`, `app_key`, `app_scroll`, `app_drag`, `app_focus`：支持按 `element_index` 或窗口坐标 `[x, y]` 操作
- **单回合批处理**：
  - `computer_batch` / `app_batch`：一次调用顺序执行多步操作（如点击→输入→回车→等待→截图），减少 LLM 往返延迟！

### 3.2 浏览器端工具（无需登录 MV3 扩展）

- **标签页与会话**：
  - `tabs_context_mcp`：列出受控 Tab Group 与所有打开标签页状态（`tabId`, `title`, `url`, `active`, `groupId`）
  - `tabs_create_mcp`：在独立 Agent Tab Group 中新建标签页
  - `tabs_close_mcp`：关闭指定标签页
  - `navigate`：跳转 URL 或 `back` / `forward` / `reload`
  - `resize_window`：调整浏览器窗口尺寸
- **语义 DOM 读取与表单**：
  - `read_page`：注入轻量无障碍树提取器，支持 `filter: "interactive" | "all"`、`depth`、`ref_id` 局部子树，返回紧凑缩进格式 + `ref_N` 映射
  - `find`：按关键词/角色/占位符/ARIA 标签在页面中快速搜索交互元素并返回 `ref_N` + 中心坐标
  - `form_input`：通过 `ref_N` 直接设置输入框/下拉框/复选框/日期框/富文本的值（兼容 React/Vue/Angular 受控状态）
  - `get_page_text`：提取正文纯文本（优先 `<article>`/`<main>`）
- **CDP 键鼠与截图 (`browser_computer`)**：
  - 统一 `action`：`screenshot`, `zoom`, `left_click`, `double_click`, `triple_click`, `right_click`, `middle_click`, `mouse_move`, `hover`, `left_click_drag`, `left_mouse_down`, `left_mouse_up`, `type`, `key`, `hold_key`, `scroll`, `scroll_to`, `wait`
  - 同时支持 `coordinate: [x, y]` 与 `ref: "ref_N"`！
  - 截图前自动隐藏视觉指示层（发光边框/幽灵光标），截图后自动恢复！
- **调试、脚本与批处理**：
  - `javascript_tool`：通过 `Runtime.evaluate` 在指定标签页执行 JS 并返回序列化结果
  - `read_console_messages`：读取自动捕获的 Console 日志与异常
  - `read_network_requests`：读取自动捕获的 Fetch/XHR/文档网络请求与状态码
  - `handle_dialog`：查看或响应 `alert`/`confirm`/`prompt`（防止页面卡死）
  - `browser_batch`：一次调用连续执行多步浏览器工具！

---

## 4. 关键「丝滑度」保障机制

1. **零冷启动延迟**：Windows 桌面引擎使用 `csc.exe` 预先编译成原生 `.exe` 并以常驻子进程运行（stdin/stdout NDJSON），单次点击/输入 < 10ms，截图 < 40ms。
2. **Per-Monitor-V2 DPI 感知**：桌面原生引擎显式声明 `SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)`，彻底消灭高分屏（125%/150%/200% 缩放）坐标偏移。
3. **浏览器后台保活与断线秒连**：MV3 Service Worker 使用 `chrome.alarms` 心跳 + 指数退避自动重连 `ws://127.0.0.1:18792`，休眠唤醒也能无缝恢复。
4. **视觉反馈 + 一键急停**：浏览器受控标签页展示柔和发光边框、贝塞尔平滑移动的幽灵光标与点击涟漪，以及右下角悬浮「Stop」急停按钮（按下后立即中断当前及后续任务）。
5. **全平台即插即用**：
   - 支持 MCP `stdio`（直接配置进 Antigravity / Claude Code / Cursor / Windsurf / Cline）
   - 支持 MCP `Streamable HTTP` + 简洁 `POST /api/tool` REST 接口（任何语言/框架 3 行代码接入）
