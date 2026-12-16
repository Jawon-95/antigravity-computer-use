# Antigravity Computer Use (`antigravity-computer-use`)

为 **Antigravity** 深度定制的高性能桌面 + 免登录浏览器 Computer Use 套件（Windows 原生桌面引擎 + 无需登录 Chrome/Edge MV3 扩展 + Antigravity MCP Server）。

100% Clean-Room 独立实现，零第三方 NPM 依赖，**零 `claude` 字样残留**，无需任何云端账号登录，采用 **Antigravity 宇宙靛蓝-青紫极光主题色（Indigo `#6366F1` → Violet `#8B5CF6` → Cyan `#38BDF8`）**，并针对 Gemini 严格 JSON Schema 校验与 Antigravity MCP 协议做了深度适配。

---

## 核心能力（60 个统一工具）

### 1. Windows 原生桌面控制引擎 (`packages/desktop-mcp`)
- **常驻原生引擎** (`agy-desktop-helper.exe`)：系统内置 `.NET csc.exe` 编译（~150ms），零冷启动。
- **Antigravity 极光视觉反馈**：原生 Win32 分层穿透窗口 + `WDA_EXCLUDEFROMCAPTURE`（**截屏 0 污染、鼠标 0 拦截**），提供屏幕/应用边缘靛蓝-青紫呼吸光效、点击涟漪、底部悬浮 `Stop (Esc)` 急停条与全局 `Esc` 中断。
- **Fitts 定律仿生虚拟鼠标**：五次平滑曲线 + 自然弧线 + 微过冲收敛 + 速度倾斜（`lean`），配合 `CollisionWatch`（检测用户手动移鼠标自动让权）和 `verifyPixels`（点击前像素变化防误点校验）。
- **全屏 & 应用作用域双模式**：
  - 全屏模式：`screenshot`、`zoom`（无损局部放大且保持原坐标帧）、键鼠/拖拽/滚轮、原生 `KEYEVENTF_UNICODE` 中文/Emoji 输入、`computer_batch`、多显示器与剪贴板。
  - 应用模式（后台优先）：`app_list_windows`、`app_screenshot(include: "both")`、`app_ax_find`、`app_focused_control`、`app_click` / `app_type`（自动定位输入框 + UIA Pattern / `PostMessage` 后台优先）/ `app_scroll`（后台 `WM_MOUSEWHEEL`）/ `app_menu` / `app_batch`。

### 2. 无需登录 Chrome / Edge MV3 浏览器扩展 (`packages/browser-extension`)
- **零登录本地连接**：直接通过 `ws://127.0.0.1:18792` 自动重连，复用用户真实浏览器登录态与 Cookie。
- **蓝色 `Antigravity` 标签页分组 + 真后台并发**：
  - `tabs_context_mcp({ createIfEmpty: true })` 自动创建蓝色 `Antigravity` 分组（工作中显示 `✦ Antigravity`），分组内弹出新标签自动归组；
  - 新建标签默认 `active: false` + `autoDiscardable: false`，用户在其他标签页正常工作**互不干扰、绝不抢焦点**；
  - 后台截图采用 `fromSurface: true` + Compositor 自动唤醒机制，后台操作零 rAF 阻塞；切入分组标签即可见极光发光边框与 Fitts 定律平滑虚拟鼠标。
- **完整工具链**：`read_page`（支持 Shadow DOM 与 `allFrames` 跨域 iframe）、`find`、`form_input`（自动穿透 `<label>` 且兼容 React/Vue 受控组件）、`get_page_text`、`browser_computer`（18 动作，支持坐标与 `ref_N` 双寻址）、`browser_batch`、`javascript_tool`、`file_upload`、`upload_image`、`gif_creator`、`read_console_messages`、`read_network_requests`、`read_downloads`、`handle_dialog`。

### 3. 已自动接入当前 Antigravity
- MCP 配置已写入 `C:\Users\Jawon\.gemini\config\mcp_config.json`（Server 名：`antigravity-computer-use`）。
- 配套 Skill 已写入 `C:\Users\Jawon\.gemini\config\skills\antigravity-computer-use\SKILL.md`（同步保存在本仓库 `.agents/skills/antigravity-computer-use/SKILL.md`）。

---

## 实测结果

| 场景 | 实测耗时 / 结果 |
|---|---|
| 60 个 MCP 工具 Gemini Schema 严格校验 | **60/60 全部通过** |
| 全屏极光光效 + 2560×1080 → 1280×540 截图 | **~107ms**（无损 `zoom` **~8ms**） |
| 真实记事本自动化（启动 + 树图同返 + 自动定位输入框输入中文/Emoji + 后台滚动） | **全部通过** |
| 真实 Microsoft Edge 159 加载扩展免登录连接 + 创建蓝色 `Antigravity` 分组（用户标签保持 `active=true`） | **全部通过** |
| 后台标签导航 + `read_page` + 6 步 `browser_batch`（3 表单项 + CDP 点击 + 后台截图 + `zoom`）+ Console 捕获 | 导航 **175ms**，`read_page` **11ms**，6 步批处理 **654ms** |

---

## 日常使用

1. **在你的 Chrome / Edge 中加载扩展（仅首次需操作一次）**：
   - 打开 `edge://extensions` 或 `chrome://extensions` → 开启「开发者模式」→ 点击「加载已解压的扩展程序」→ 选择 `d:\projects\antigravity-computer-use\packages\browser-extension`。
2. **重启或刷新 Antigravity MCP Servers**：在 Antigravity 中点击 `... > MCP Servers` 即可看到 `antigravity-computer-use`（60 个工具）已就绪。
3. **运行全量测试**：
   ```powershell
   npm test
   node scripts/test-real-edge-extension.mjs
   ```
