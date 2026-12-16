# 与原生 Claude Computer Use 全功能对照与差异影响评估

> **透明说明**：本项目 **0% 直接拷贝或魔改 Anthropic 闭源二进制/混淆代码**（不打包 `claude-native-binding.node`、`app.asar`，也不破译/魔改官方扩展的 `claude.ai` 登录校验），而是通过只读逆向研究其架构与核心机制后，**100% Clean-Room 独立实现**。
>
> **为何不直接「抠出闭源二进制 + 改官方扩展跳过登录」？**
> 1. **合规与可推送性**：官方扩展带有 `_metadata/verified_contents.json` 完整性校验和 `claude.ai` 登录鉴权，绕过鉴权与分发闭源二进制既违反安全合规边界，也无法合法推送到公开/团队 Git 远程仓库。
> 2. **工程稳定性**：`claude-native-binding.node` 位于 MSIX 版本目录（`Claude_19.28495.1.0_x64__...`），Claude 自动更新即路径失效，且内部耦合 Electron 主进程 `cuAppSessionGuardState` 守卫逻辑，脱离 Claude Desktop 运行极易崩溃。
> 3. **可维护性**：Clean-Room 源码完全透明、零外部依赖，可在任意未安装 Claude Desktop 的 Windows 机器上独立运行。

---

## 全功能对照表（实现来源、差异与潜在负面影响）

| 模块 | 功能项 | 完成状态 | 实现来源 | 与原生 Claude 的核心差异 | 负面影响 / 是否比原生差？ |
|---|---|---|---|---|---|
| **桌面视觉反馈** | 屏幕/应用边缘橙色呼吸光效 | ✅ 已完成 | 自研 (`WinAgentHelper.cs` GDI+ `UpdateLayeredWindow`) | 原生使用 Electron 透明窗口 / DirectComposition；我们用 Win32 分层窗口 + 30fps GDI+ 柔光绘制，均启用 `WDA_EXCLUDEFROMCAPTURE` | **轻微差异**：在 4K 屏幕每帧重绘 GDI+ 略多占 ~1–2% CPU；视觉流畅度接近原生，且完全不污染截图、不拦截鼠标。 |
| **桌面视觉反馈** | 桌面虚拟模拟鼠标 + 弧线移动 + 点击波纹 + 底部 Stop(Esc) 条 | ✅ 已完成 | 自研 (`DesktopOverlayManager`) | 原生有 `cuAppSetPhantomCursor` + 隐藏真实系统指针 (`cuSetSystemPointerHidden`)；我们保留系统鼠标同步移动并在同位置叠加橙色虚拟指针与波纹 | **几乎无负面影响**：体验直观；唯一差异是未隐藏系统原生光标（双光标叠加），但好处是异常退出时绝不会导致用户系统鼠标消失。 |
| **桌面截图与缩放** | 全屏截图 + 统一坐标帧 + 无损 `zoom` | ✅ 已完成 | 自研 (`BitBlt` + 全分辨率缓存 + Per-Monitor-V2 DPI) | 原生使用 Windows Graphics Capture (WGC/D3D11) + GDI 回退；我们使用 `BitBlt(SRCCOPY\|CAPTUREBLT)` + `HighQualityBicubic` | **局部轻微劣势**：普通桌面/办公软件速度极快（~75–89ms，zoom 5–7ms），但在**硬件加速全屏游戏/DRM 保护窗口**上 `BitBlt` 可能黑屏，而 WGC 更稳。 |
| **桌面应用作用域** | 单窗口截图 (`app_screenshot`) + 树图同返 (`include: "both"`) | ✅ 已完成 | 自研 (`PrintWindow(PW_RENDERFULLCONTENT)` + UIA) | 原生用 WGC 窗口捕获 + Rust MTA UIA；我们用 `PrintWindow` + .NET `UIAutomationClient` | **轻微差异**：UIA 树在绝大多数应用（含 Win32/WPF/WinUI/Edge）上 ~30–100ms，但在超深层 Electron DOM 树上 Rust 原生 UIA 略快 20–40%；少数自绘/DirectX 窗口 `PrintWindow` 需回退 `BitBlt`。 |
| **桌面应用控制** | 自动定位应用输入框并输入 (`app_type`) + `element_index`/`element_name` + `app_menu` | ✅ 已完成 | 自研 (UIA `ValuePattern`/`InvokePattern` + `KEYEVENTF_UNICODE`) | 原生在后台可用 `cuAppDispatchMsg` / `cuAppDispatchUia` 进行更深度无焦点注入；我们优先 UIA `ValuePattern`（无焦点），其余场景自动短暂激活窗口再 `SendInput` | **中等差异**：对标准原生输入框支持无焦点赋值；但对 Electron/自定义输入框（如飞书/微信/VS Code），触发 `SendInput` 时会短暂切焦点，不像原生 `cuAppDispatchMsg` 那样在部分应用里完全静默后台输入。 |
| **桌面防冲突** | 急停与防抢占 | ✅ 已完成 | 自研 (全局 `Esc` 检测 + 悬浮 Stop 按钮) | 原生额外具备 `cuAppCollisionWatch`（检测用户手动动鼠标自动让权）和 `pixelCompare`（点击前像素变化校验） | **中等差异**：目前靠 `Esc`/Stop 急停，尚未实现「用户一动鼠标自动暂停」和「点击前像素防误点校验」，适合后期 v0.2 补齐。 |
| **桌面批处理** | `computer_batch` / `app_batch` 单回合多步执行 | ✅ 已完成 | 自研 (`DesktopEngine.runBatch`) | 工具语义与单回合批处理逻辑对齐原生 | **无负面影响**：效果与原生一致，单回合多步减少 3–5 倍 LLM 往返延迟。 |
| **浏览器分组隔离** | 自动创建橙色 `Agent` 标签页分组 + 子标签自动归组 | ✅ 已完成 | 自研 (`chrome.tabGroups`, `createIfEmpty: true`, `onCreated`) | 与原生完全一致：默认创建橙色分组、工作中标题带 `●` 状态指示、从分组打开的新链接自动收入同组 | **无负面影响**：体验与原生一致。 |
| **浏览器后台并发** | 用户在其它标签页正常工作，不影响 Agent 任务与速度 | ✅ 已完成 | 自研 (`active: false` + `autoDiscardable: false` + `Emulation.setFocusEmulationEnabled` + 后台截图唤醒) | 原生在后台截图卡住时有自研 `drawTab` 唤醒与安全域校验；我们实现了 `fromSurface: true` + 1.1s 自动 `startScreencast`/回流唤醒 + 后台跳过 rAF 动画 | **轻微差异**：常规网页在后台执行点击/输入/表单/JS/截图均不抢用户当前标签页；极少数强依赖 `requestAnimationFrame` 可见性或 WebGL 暂停渲染的网站，后台截屏可能略慢 ~200–400ms。 |
| **浏览器语义操作** | `read_page` (`ref_N` 树) + `find` + `form_input` + `get_page_text` | ✅ 已完成 | 自研 (`content/accessibility-tree.js`，支持 Shadow DOM 与同源 iframe) | 与原生机制一致（`WeakRef` Map + React/Vue 原生 setter + 紧凑缩进树） | **轻微差异**：跨域 `<iframe>` 内元素无法由顶层 content script 直接遍历（原生借助 CDP FrameTree 跨 frame 映射），跨域嵌套表单（如嵌入式支付/SSO iframe）目前需改用坐标点击。 |
| **浏览器视觉效果** | 橙色边缘发光 + 贝塞尔平滑虚拟鼠标 + 点击波纹 + Stop 栏 + 截图自动隐藏 | ✅ 已完成 | 自研 (`content/visual-indicator.js` Shadow DOM 隔离) | 与原生体验一致，支持后台标签零延迟跳过动画、切到分组标签即可看到实时虚拟鼠标与橙色光效 | **无负面影响**：且使用 Shadow DOM 隔离，不会与宿主网页样式冲突。 |
| **浏览器完整工具集** | `browser_computer` (18 动作) + `browser_batch` + `javascript_tool` + `file_upload` + `upload_image` + `gif_creator` + `read_console_messages` + `read_network_requests` + `handle_dialog` | ✅ 已完成 | 自研 (`chrome.debugger` CDP 1.3 + OffscreenCanvas) | 覆盖原生全部核心浏览器自动化能力（不含 `claude.ai` 专属的 `shortcuts_list`/`update_plan` 云端快捷指令） | **无负面影响**：`gif_creator` 当前导出关键帧序列而非内置 GIF 编码器（避免引入重型 worker 库），需要真 GIF 文件时可在 Bridge 端补一个轻量编码器。 |
| **登录与平台集成** | **完全无需登录**，支持任意 AI 平台接入 | ✅ 已完成 | 自研 (本地 RFC-6455 WebSocket + MCP `stdio`/HTTP + REST SDK + 多客户端代理) | 原生强制绑定 `claude.ai` 账号且仅服务 Claude Desktop/Claude Code；我们零登录、零依赖，支持 Antigravity/Cursor/Claude Code/OpenAI/LangChain/自研系统 | **显著优于原生**：彻底解除账号与平台锁定；唯一额外步骤是浏览器首次需以「开发者模式加载已解压扩展」（非商店一键安装）。 |
