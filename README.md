# Antigravity Computer Use (`antigravity-computer-use`)

为 **Google Antigravity** 深度定制的高性能 Windows 桌面 + 免登录浏览器 Computer Use 套件（Windows 原生 `.NET` 桌面引擎 + 无需登录 Chrome/Edge MV3 扩展 + Antigravity MCP Server）。

100% 独立实现，**零第三方 NPM 依赖**，无需任何云端账号登录，采用 **Antigravity 宇宙靛蓝-青紫极光主题色（Indigo `#6366F1` → Violet `#8B5CF6` → Cyan `#38BDF8`）**，并针对 Gemini 严格 JSON Schema 校验与 Antigravity MCP 协议做了深度适配。

---

## 核心能力（60 个统一工具）

### 1. Windows 原生桌面控制引擎 (`packages/desktop-mcp`)
- **常驻原生引擎** (`agy-desktop-helper.exe`)：系统内置 `.NET csc.exe` 自动编译（~700ms），零冷启动。
- **Antigravity 极光视觉反馈**：原生 Win32 `WS_EX_LAYERED` + `UpdateLayeredWindow` 逐像素抗锯齿直绘 + `WDA_EXCLUDEFROMCAPTURE`（**截屏 0 污染、鼠标 0 拦截**），提供屏幕/应用边缘靛蓝-青紫呼吸光效、点击涟漪、底部悬浮 `Stop (Esc)` 急停胶囊（空闲 3.5 秒自动隐藏，退出自动销毁）与全局 `Esc` 中断。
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
- **超省 Token 的紧凑语义树 + 增量 Diff 引擎**：
  - `read_page` 支持 `mode: "full" | "diff" | "auto"` 与 `find: "关键词"`：自动裁剪冗余嵌套 `generic` 包装层（减少 ~55%–70% 节点噪声），同时保留国内后台常见的非语义可点击叶子 `<span>`（如表格操作列「编辑 / 删除」）；增量 Diff 模式仅返回 `+ / - / ~` 差异行（未变化返回 `(no changes)`）。
  - `form_input` 支持单字段 `{ ref, value }` 与**单次批量多字段提交** `{ fields: [{ ref, value }, ...], submit, returnDiff: true }`（兼容 React/Vue 受控组件，填表 + 提交 + 校验结果 1 步完成）。
  - `browser_computer` 点击/输入/按键支持 `returnDiff: true`，动作后直接带回页面差异，无需额外 `read_page` 或截图。
- **完整工具链**：`read_page`（支持 Shadow DOM 与 `allFrames` 跨域 iframe）、`find`、`form_input`、`get_page_text`、`browser_computer`（18 动作，支持坐标与 `ref_N` 双寻址）、`browser_batch`、`javascript_tool`、`file_upload`、`upload_image`、`gif_creator`、`read_console_messages`、`read_network_requests`、`read_downloads`、`handle_dialog`。

---

## 快速安装与接入 Antigravity

前置环境：**Windows 10 / 11** + **Node.js ≥ 18**（零第三方 npm 包，无需 `npm install`）。

### 1. 克隆仓库并编译本地桌面引擎
```powershell
git clone https://github.com/Jawon-95/antigravity-computer-use.git
cd antigravity-computer-use
node packages/desktop-mcp/scripts/build-native.mjs --force
```

### 2. 注册到 Antigravity 全局 MCP 配置
编辑 `%USERPROFILE%\.gemini\config\mcp_config.json`，在 `mcpServers` 中加入（请将路径替换为你的实际绝对路径，使用正斜杠 `/`）：
```json
{
  "mcpServers": {
    "antigravity-computer-use": {
      "command": "<本机node.exe绝对路径>",
      "args": [
        "<仓库绝对路径>/packages/mcp-bridge/src/server.mjs",
        "--stdio"
      ]
    }
  }
}
```
同时可将仓库中的 `.agents/skills/antigravity-computer-use/SKILL.md` 复制到 `%USERPROFILE%\.gemini\config\skills\antigravity-computer-use\SKILL.md`。

### 3. 在 Chrome / Edge 中加载免登录扩展（仅首次需操作一次）
1. 打开 `edge://extensions`（或 `chrome://extensions`）；
2. 开启 **开发人员模式**；
3. 点击 **加载解压缩的扩展**，选择目录：`<仓库路径>\packages\browser-extension`；
4. 在 Antigravity 右上角 `...` → **MCP Servers** 点击 **Refresh**（或重启 Antigravity），扩展图标右下角显示绿点即连接成功。

---

## 运行全量自动化测试

```powershell
npm test
node scripts/test-real-edge-extension.mjs
```

涵盖：
- 60 个 MCP 工具 Gemini 严格 JSON Schema 校验
- 原生桌面引擎截图 / 无损 `zoom` / UIA 控件遍历 / 记事本实测 / 极光与急停条 `IsWindowVisible` 显隐校验
- 真实 Edge 紧凑语义树裁剪 + 增量 Diff + 多字段表单填充回归测试
- WebSocket 桥接 + MCP stdio 代理端到端测试
