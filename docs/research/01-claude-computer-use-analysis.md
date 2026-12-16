# Claude Computer Use 架构逆向分析与「丝滑体验」核心原理研究

> **研究目的**：分析本地安装的 Claude Desktop (`19.28495.1.0`) 与 Claude Browser Extension (`1.0.112`) 的架构设计与交互协议，提取其实现高成功率、低延迟、丝滑体验的核心工程设计，用于从零构建**完全独立、无需登录、无闭源依赖、可集成到任意平台（MCP / HTTP / SDK）的 Clean-Room 开源实现**。
>
> **合规说明**：本仓库不包含任何 Anthropic 闭源二进制文件（如 `claude-native-binding.node`、`app.asar`）或修改后的官方扩展混淆代码，不绕过任何云端鉴权机制；所有实现均为基于公开 Windows API / Chrome Extension MV3 / CDP / MCP 协议的全新干净实现。

---

## 1. 研究方法

所有只读分析脚本均保存在 [`scripts/`](../../scripts/) 目录中：
1. [`scripts/research-inspect.mjs`](../../scripts/research-inspect.mjs)：解析 Claude Desktop `app.asar` 文件索引与 Edge 扩展目录结构，定位核心模块。
2. [`scripts/analyze-architecture.mjs`](../../scripts/analyze-architecture.mjs)：读取 `@ant/claude-native` 模块元数据与 `app.asar` 构建产物，识别桌面端底层技术栈。
3. [`scripts/analyze-tools-and-protocols.mjs`](../../scripts/analyze-tools-and-protocols.mjs)：提取桌面端与浏览器端 MCP 工具集合、动作枚举、坐标缩放策略和 Native Messaging 架构。
4. [`scripts/analyze-extension-and-scaling.mjs`](../../scripts/analyze-extension-and-scaling.mjs)：统计浏览器扩展使用的全部 Chrome DevTools Protocol (CDP) 命令、无障碍树（Accessibility Tree）设计、视觉指示器与幽灵光标机制。

---

## 2. 核心发现：为什么 Claude 的 Computer Use 如此「丝滑」？

传统 Computer Use 实现（如每次调用起一次截图进程 + 裸坐标盲点 + 每次一步操作 + Playwright 无头浏览器）通常存在四大痛点：**延迟高、坐标漂移、焦点抢占/冲突、表单控件失灵**。Claude 的实现在桌面端和浏览器端分别做到了极致优化：

### 2.1 桌面端（Desktop Computer Use）核心设计

通过分析 `app.asar` 与 `@ant/claude-native`：

1. **双模式协同（Full-Screen + App-Scoped）**：
   - **全屏模式** (`screenshot`, `zoom`, `left_click`, `double_click`, `triple_click`, `right_click`, `middle_click`, `mouse_move`, `left_click_drag`, `left_mouse_down`, `left_mouse_up`, `type`, `key`, `hold_key`, `scroll`, `wait`, `cursor_position`, `switch_display`, `read_clipboard`, `write_clipboard`, `list_apps`, `open_application`)。
   - **应用/窗口作用域模式** (`app_list_windows`, `app_screenshot`, `app_zoom`, `app_ax_find`, `app_read_element`, `app_click`, `app_type`, `app_key`, `app_scroll`, `app_drag`, `app_focus`, `app_batch`)：
     - 底层采用 Windows Graphics Capture (WGC) / GDI `PrintWindow` 精准捕获单个窗口画面；
     - 在独立 MTA 线程运行 UI Automation (`AutoSetFocus = false`) 进行非侵入式元素探测；
     - 返回带 `[x, y, w×h]` 坐标帧的紧凑元素列表，支持直接按 `element_index` 或窗口坐标操作！
2. **统一坐标帧（Consistent Coordinate Frame）+ 高清局部放大（`zoom`）**：
   - 全屏截图会智能缩放到适合视觉模型（VLM）的分辨率（减少 token 消耗并加速推理），但服务端会记录当前坐标帧映射表；
   - `zoom([x0, y0, x1, y1])` 从**原始全分辨率缓存**中裁剪清晰细节，而模型后续点击仍然使用**原全屏坐标帧**，彻底消除模型自行换算缩放比例导致的偏移！
3. **单回合批处理（`computer_batch` / `app_batch`）**：
   - 允许 Agent 在**一次 MCP 工具调用**中连续执行 `[click -> type -> key("Return") -> wait -> screenshot]`，大幅减少 LLM 往返次数（从 5 轮降为 1 轮），速度和流畅感提升 3–5 倍。
4. **常驻原生引擎（低延迟）**：
   - 不走临时子进程/脚本冷启动，所有截图、UIA 查询、Win32 `SendInput` 均由常驻原生进程执行（毫秒级响应）。

### 2.2 浏览器端（Browser Extension）核心设计

通过分析扩展 `fcoeoabgfenejglbffodgkkbkcdhcgfn` (`1.0.112`)：

1. **直接控制用户的真实浏览器（MV3 扩展 + `chrome.debugger` CDP）**：
   - 不启动独立 Playwright/Puppeteer 进程，无需重启浏览器加 `--remote-debugging-port`；
   - 直接复用用户当前浏览器中的登录态、Cookie、书签与扩展；
   - 核心使用的 CDP 命令精简而精准：
     - 视觉与焦点：`Page.captureScreenshot`、`Emulation.setFocusEmulationEnabled`、`Page.bringToFront`
     - 输入注入：`Input.dispatchMouseEvent`、`Input.dispatchKeyEvent`、`Input.insertText`、`Input.cancelDragging`
     - 页面与弹窗：`Page.enable`、`Page.getNavigationHistory`、`Page.handleJavaScriptDialog`、`Page.javascriptDialogOpening`
     - 可观测性：`Runtime.enable`、`Runtime.evaluate`、`Runtime.consoleAPICalled`、`Runtime.exceptionThrown`、`Network.enable`、`Network.requestWillBeSent`、`Network.responseReceived`、`Network.loadingFailed`
2. **语义引用 + 视觉坐标混合寻址**：
   - `read_page` 在页面内注入轻量无障碍树生成器，为交互元素分配短 ID（`ref_1`, `ref_2`, ...）并用 `WeakRef` Map 缓存，输出极度紧凑的缩进文本树（比原生 DOM / CDP AXTree 省 80%+ token）；
   - `find` 支持按文本/ARIA/占位符快速筛选元素返回 `ref_N`；
   - `form_input` 直接通过 `ref_N` 写入表单值（兼容 React/Vue 受控组件原生 setter + 派发 `input`/`change` 事件），解决 `<select>`、日期框、数字输入框、复选框等顽固控件；
   - `computer` 工具同时支持 `coordinate: [x, y]` 与 `ref: "ref_N"`！
3. **`browser_batch` 单回合多步执行**：
   - 与桌面端一致，支持在一次调用中顺序执行多步浏览器工具，极大提升端到端操作流畅度。
4. **视觉反馈层（Visual Indicator + Phantom Cursor）+ 截图自动隐藏**：
   - 操作期间在受控标签页展示柔和发光边框、平滑贝塞尔移动的幽灵光标（`cursor-motion`）、点击波纹和一键「停止」悬浮按钮；
   - 截图前自动发送 `HIDE_FOR_TOOL_USE` 隐藏所有指示层，截图后立即 `SHOW_AFTER_TOOL_USE` 恢复，保证给模型的画面 100% 干净。
5. **标签页组隔离（Tab Group Isolation）**：
   - Agent 创建的标签页自动归类到独立颜色的 Tab Group 中，避免干扰用户日常标签页；同时支持读取/接管已有标签页。

### 2.3 为什么官方扩展必须登录，而我们的方案可以「彻底无需登录」？

- 官方扩展在 `service-worker` 中通过 `externally_connectable`（`claude.ai`）和 Native Messaging Host (`com.anthropic.claude_browser_extension`) 与 Anthropic 账号会话强绑定；
- 实际上，浏览器扩展执行 `chrome.debugger`、DOM 无障碍树、视觉叠加层、标签管理等功能**完全是本地浏览器 API 能力，根本不需要任何云端账号**；
- 只要将通信层替换为**本地 WebSocket (`ws://127.0.0.1:18792`) + 可选本地 Native Messaging**，再通过标准 **MCP (Model Context Protocol)**（支持 `stdio` 和 `Streamable HTTP`）与 **HTTP JSON-RPC API** 对外暴露，就能让 **任意大模型平台（Antigravity、Claude Code、Cursor、Windsurf、Cline、OpenAI Agents、LangChain、自研 Agent）** 零登录直接使用！
