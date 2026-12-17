# Claude Computer Use 全栈逆向分析方法论与工具链指南

> **合规边界声明**：所有分析工具均为**纯只读静态分析脚本**，仅解析本地已安装的软件结构、PE64 导入/符号表、Electron `app.asar` 元数据与 MV3 扩展逻辑；本仓库**不存储、不分发任何 Anthropic 闭源二进制或混淆源码**，所有工程落地均基于公开 Windows API / WinRT / COM / Chrome MV3 / CDP / MCP 协议进行 Clean-Room 独立实现。

---

## 一、逆向目标全景图

Claude Computer Use 在 Windows 上由四大组件协同构成，必须**四层联动分析**才不会遗漏任何底层黑科技：

```mermaid
flowchart TD
    A["1. Claude Desktop JS 编排层<br/>app.asar (.vite/build/*.js)"] -->|N-API 调用 57 个 cu* 接口| B["2. 桌面原生二进制引擎<br/>claude-native-binding.node (14.69MB Rust)"]
    A -->|Named Pipe IPC| C["3. 浏览器原生宿主<br/>chrome-native-host.exe (1.26MB Rust)"]
    C -->|Chrome Native Messaging stdio| D["4. 浏览器 MV3 扩展<br/>fcoeoabgfenejglbffodgkkbkcdhcgfn (1.0.112)"]
    B -->|Win32 / WGC / D3D11 / COM UIA / Hooks| E["Windows OS & 目标应用"]
    D -->|chrome.debugger CDP 1.3 + Scripting + Shadow DOM| F["Chrome / Edge 浏览器"]
```

### 本地文件定位路径（Windows 10/11 MSIX 安装）
1. **Desktop `app.asar`**：`C:\Program Files\WindowsApps\Claude_<version>_x64__pzs8sxrjxfjjc\app\resources\app.asar`
2. **原生桌面引擎（PE64 DLL）**：`...\app\resources\app.asar.unpacked\node_modules\@ant\claude-native\claude-native-binding.node`
3. **浏览器原生宿主（PE64 EXE）**：`...\app\resources\chrome-native-host.exe`
4. **Edge/Chrome 浏览器扩展**：`%LOCALAPPDATA%\Microsoft\Edge\User Data\Default\Extensions\fcoeoabgfenejglbffodgkkbkcdhcgfn\<version>\`
5. **Native Messaging 注册表项**：`HKCU\SOFTWARE\Microsoft\Edge\NativeMessagingHosts\com.anthropic.claude_browser_extension`

---

## 二、四层逆向分析方法与复现脚本

所有只读分析脚本均已整理在 [`scripts/research/`](../../scripts/research/)（及早期脚本 [`scripts/`](../../scripts/)），**零第三方依赖**（仅需系统自带 Node.js 18+ 与 Python 3）：

| 分析层次 | 分析工具脚本 | 核心逆向技术方法 | 产出信息 |
|---|---|---|---|
| **Layer 1: 浏览器扩展与策略** | [`scripts/research/analyze-claude-browser-deep.mjs`](../../scripts/research/analyze-claude-browser-deep.mjs) | ① 解析 `manifest.json` 权限与注入时机；<br>② 扫描 `ShortcutExecutionService` / `SavedPromptsService` / `service-worker.ts` 定位 `chrome.debugger` 生命周期、CDP 方法表与 20 个工具 Schema；<br>③ 逐行还原 `accessibility-tree.js`、`cursor-motion.iife.js`、`agent-visual-indicator.js`；<br>④ 核查 Windows 注册表 Edge/Chrome 策略与 NativeMessagingHosts。 | CDP 命令全集、debugger 20s 懒分离机制、静音 AudioContext & Windows 16×16 Screencast 保活、`flipMute`、Web Animations 光标、`<slot>` 树遍历、工具协议细节。 |
| **Layer 2: Desktop JS 编排与省 Token 策略** | [`scripts/research/analyze-claude-desktop-js-and-tokens.mjs`](../../scripts/research/analyze-claude-desktop-js-and-tokens.mjs) | ① 手动解析 Electron ASAR 文件头（偏移 `0x04` headerSize、`0x0C` jsonLen、`8 + headerSize` 数据区基址），无需安装 `asar` 包；<br>② 按 `cu[A-Z]*` 符号密度定位核心 chunk（`4Mavblti`、`CRYLqB30`、`CwKgdJE2`、`CL7vIB6r`、`ChZLEha3`）；<br>③ 提取桌面全部 38 个 MCP 工具 Schema、三阶执行阶梯、智能等待、像素校验与 Token 预算公式。 | `scale` 省 Token 机制、64×40 亮度稳定提前退出 `wait`、`9×9` `pixelCompare`、批处理延迟坐标帧、三阶 Rung1→Rung2 调度逻辑、非授权窗口打码策略。 |
| **Layer 3: PE64 静态结构与符号分析** | [`scripts/research/analyze-claude-pe64.py`](../../scripts/research/analyze-claude-pe64.py) | ① 纯 Python 解析 PE32+（`0x20B`）Optional Header、Section Table、Export Directory、Import Address Table (IAT) 与 Delay-Import Table；<br>② 从 `.rdata` 提取嵌入的 Rust 源文件路径（`src\platform\win32\*.rs`）、依赖 crate 清单、WinRT 激活类名（`Windows.Graphics.Capture.*`）及全部 `cu*` N-API 注册名。 | 完整 26 个导入 DLL、128 个 `USER32.dll` API、231 个源模块、57 个 `cu*` N-API 导出、`chrome-native-host.exe` 行为定性。 |
| **Layer 4: x86-64 调用图与 API 交叉引用反汇编** | [`scripts/research/trace-claude-native-callgraph.py`](../../scripts/research/trace-claude-native-callgraph.py) | ① 解析 `.pdata` 节中全部 `RUNTIME_FUNCTION`（`BeginAddress`, `EndAddress`, `UnwindInfo`）建立精确函数边界表；<br>② 扫描 `.text` 机器码中的 RIP 相对间接调用 `FF 15 disp32` / `FF 25 disp32`（指向 IAT）以及 `48/4C 8D [rip+disp32]`（指向 `.rdata` ASCII/UTF-16LE 字符串）；<br>③ 绕过 Rust `tokio` 异步 actor 间接跳转，直接从关键 Win32 API 反向回溯 Worker 函数与其同函数内协同 API/字符串。 | 精确定位 `wake.rs`（`TaskListThumbnailWnd`）、`msg.rs`（20.5KB `BM_CLICK`/`EM_SETSEL+EM_REPLACESEL`/`WM_CHAR`）、`launch.rs`（`LockSetForegroundWindow`）、`hooks.rs`（`SetWinEventHook`+`WH_MOUSE_LL`/`WH_KEYBOARD_LL`+`WTSRegisterSessionNotification`）、`capture/wgc.rs`（`IsBorderRequired`/`IncludeSecondaryWindows`）的真实底层实现，并证伪误判（如 `cuSetSystemPointerHidden` 在 Windows 无 `SetSystemCursor`）。 |

---

## 三、一键复现命令

当 Claude Desktop 或浏览器扩展未来更新版本时，直接运行以下 4 条命令即可增量比对新增机制：

```powershell
# 1. 分析桌面原生二进制 PE64 导入表、Rust 模块树与 cu* 导出
python scripts/research/analyze-claude-pe64.py

# 2. 追踪 claude-native-binding.node 的 x86-64 Win32/WinRT 调用图
python scripts/research/trace-claude-native-callgraph.py

# 3. 深度分析 Claude 浏览器扩展 (CDP/保活/光标/AXTree/20工具)
node scripts/research/analyze-claude-browser-deep.mjs

# 4. 分析 Claude Desktop app.asar JS 编排层与省 Token / 加速策略
node scripts/research/analyze-claude-desktop-js-and-tokens.mjs
```

---

## 四、关联文档索引

- [`01-claude-computer-use-analysis.md`](./01-claude-computer-use-analysis.md)：初版架构总览
- [`02-claude-parity-and-tradeoffs.md`](./02-claude-parity-and-tradeoffs.md)：初版功能对照表
- [`04-claude-complete-binary-and-browser-re.md`](./04-claude-complete-binary-and-browser-re.md)：**全量逆向技术规格书（浏览器 + 桌面 JS + PE64 二进制完整结果，零遗漏）**
- [`05-claude-token-saving-and-speed-strategies.md`](./05-claude-token-saving-and-speed-strategies.md)：**Claude 省 Token 与极速智能执行策略专项深度解析**
