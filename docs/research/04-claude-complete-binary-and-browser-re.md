# Claude Computer Use 全量逆向结果技术规格书（二进制 + JS + 浏览器扩展）

> **版本基线**：Claude Desktop `19.28495.1.0`（Windows x64 MSIX）+ Claude Browser Extension `1.0.112`（`fcoeoabgfenejglbffodgkkbkcdhcgfn`）。
> 本文档整理了全部四层逆向与 PE64 反汇编交叉验证结果，作为 `antigravity-computer-use` 全量对齐开发的权威技术对照基准。

---

## 一、重大悬案定论：浏览器“是否同意进行调试”确认弹窗的底层根因

经过四重实证（Edge/Chrome 注册表策略 + `chrome-native-host.exe` 反汇编 + Claude 扩展源码 + 本地 `mcp_config.json`）：

1. **Claude 并未使用任何特殊绕过或隐藏策略**：
   - `HKLM/HKCU\SOFTWARE\Policies\Microsoft\Edge` 与 `Chrome` 中**无任何 Claude 策略项**；
   - `chrome-native-host.exe`（1,264,976 字节）仅导入 `kernel32`、`advapi32`、`ntdll`、`bcryptprimitives`、`api-ms-win-core-synch` 5 个 DLL，内部使用 `tokio::net::windows::named_pipe` + `ConvertStringSecurityDescriptorToSecurityDescriptorW` 做纯管道转发；
   - Claude 扩展 `manifest.json` 同样声明 `"debugger"` 权限，并在 `ShortcutExecutionService` 调用标准 `chrome.debugger.attach({ tabId }, "1.3")`。
2. **`chrome.debugger.attach` 不会弹阻塞确认框**：
   - Chrome/Edge 对扩展调用 `chrome.debugger.attach` **仅显示顶部非阻塞黄色信息栏**（`"<扩展名> 开始调试此浏览器 [取消]"`），**绝不会弹出要求用户每次点击的阻塞模态框**。
3. **每次都要点“是否允许调试”的真实元凶**：
   - 用户环境同时挂载了 **`chrome-devtools-mcp --autoConnect`**，它通过 Chromium 136+/Edge 144+ 的 `chrome://inspect/#remote-debugging` 管道连接浏览器，该安全管道**强制每次会话弹出模态授权框**。
4. **Claude 在 `chrome.debugger` 生命周期上的 4 项精细体验优化**：
   - **按需附加**：`read_page`、`find`、`form_input`、`get_page_text`、`tabs_*` 不触发 `attach`；
   - **20 秒空闲自动分离（`idle-20s`）**：空闲 20s 后自动调用 `chrome.debugger.detach()`，黄色横幅自动消失（若有 JS 弹窗未关则延迟至 `detachOnceBoxGoes`）；
   - **按需启用 CDP 域**：仅在调用 `read_console_messages` / `read_network_requests` 时分别发 `Runtime.enable` / `Network.enable`，避免常驻开销；
   - **受保护页面前置拦截**：附加前检测 `chrome://`、`edge://`、`about:`、`chrome-extension://`，返回结构化 `chrome_protected_page` 错误。

---

## 二、浏览器端（Claude Browser Extension `1.0.112`）全量逆向规格

### 2.1 清单权限与内容脚本注入时机
- **权限（19 项）**：`sidePanel`, `storage`, `activeTab`, `scripting`, `debugger`, `tabGroups`, `tabs`, `alarms`, `contextMenus`, `notifications`, `webNavigation`, `declarativeNetRequestWithHostAccess`, `offscreen`, `nativeMessaging`, `unlimitedStorage`, `downloads`, `identity`, `idle`, `favicon`。
- **关键注入时机**：
  - `accessibility-tree.js`：`run_at: "document_start"`, `all_frames: true`（保证页面加载瞬间即可读树，且覆盖所有子 frame）；
  - `cursor-motion.iife.js` + `agent-visual-indicator.js`：`run_at: "document_idle"`, `all_frames: false`。

### 2.2 真后台并发三大防冻结黑科技
1. **静音 Web Audio 保活**（`agent-visual-indicator.js`）：
   - Agent 激活时创建 `AudioContext` → `GainNode(gain.value = 0)` → `ConstantSourceNode.start()`；
   - 欺骗 Chromium 调度器将该后台标签视作活跃音频页，**彻底禁止后台 JS 定时器降频至 1Hz 或冻结**；失活时调用 `audioCtx.suspend()` 释放资源。
2. **Windows 专属 16×16 微缩 Screencast 保活**（`ShortcutExecutionService` `KW`/`ZW`/`YW`/`QW`）：
   - 仅在非 macOS（即 Windows/Linux）且目标标签非前台聚焦且窗口未最小化时生效；
   - 执行操作前主动发送 `Page.startScreencast({ format: "jpeg", quality: 1, maxWidth: 16, maxHeight: 16, everyNthFrame: 30 })`，以近零 CPU 成本强迫合成器持续产出 `BeginMainFrame`，空闲 1s 后 `Page.stopScreencast`；执行 `Page.captureScreenshot` 时通过 `QW` 暂挂，完成后恢复。
3. **焦点模拟防爆音（`flipMute` / `muteForFocusEmulation`）**：
   - 发送 `Emulation.setFocusEmulationEnabled({ enabled: true })` 会让后台页面误以为获得前台焦点从而触发视频自动播放出声；
   - 若标签原本未发声、未静音且在后台，Claude 立即调用 `chrome.tabs.update(tabId, { muted: true })`，记入 `muted` 集合并设 5s 定时器/切前台事件 `liftMute` 自动解除静音（仅解除由自己静音的标签：`mutedInfo.reason === "extension" && extensionId === chrome.runtime.id`）。

### 2.3 CDP 输入、点击、导航、脚本与截图核心细节
- **键盘输入（`type`）**：
  - ASCII 及已知映射键全部走 **`Input.dispatchKeyEvent(type: "keyDown", key, code, windowsVirtualKeyCode, modifiers, text, unmodifiedText, commands)` + `keyUp`**，自动为 `~!@#$%^&*()_+{}|:"<>?` 和 `A-Z` 附加 `modifiers: 8`（Shift）；仅对非 ASCII/Unicode 字符走 `Input.insertText`；
  - 兼容 Monaco、CodeMirror、Google Docs、搜索自动补全等监听 `keydown`/`keyup` 的现代 Web 应用。
- **点击同步与防漂移（`click` + `sendCursorAhead`）**：
  - 点击前先发 `UPDATE_PHANTOM_CURSOR`（含 `pressed: true`）并等待前台标签的光标滑行动画完成（超时 600ms）；
  - 动画结束后，如为 `ref` 点击则调用 `pointAfterWait()` **重新获取元素实时中心坐标**，防止加载抖动点歪；
  - 附带轻量命中与副作用探针（`YL`），事后判定命中状态（`control`/`covered`/`moved`/`disabled`/`slipped`/`opaque`/`empty`）与页面结果（`changed`/`opened`/`navigated`/`none`）；
  - 点击期间 `keepAttachedForPress` + `Network.setBypassServiceWorker`，防中途断开。
- **最小化窗口滚动回退**：检测到 `win.state === "minimized"` 时，CDP `mouseWheel` 失效，自动切换为页面 DOM 滚动。
- **`beforeunload` 离开页弹窗策略**：`navigate` 支持 `force: boolean`（默认 `false` 拦截并报错提示，设为 `true` 则自动 `accept` 丢弃未保存更改）。
- **`javascript_tool` REPL 语义**：调用 `Runtime.evaluate({ expression, returnByValue: true, awaitPromise: true, replMode: true, timeout })`，支持裸表达式自动返回值与顶层 `await`，无需手动 `return`，并带超时中止与同源防漂移校验。
- **截图管线**：
  - 支持 `Page.captureScreenshot` 的 `clip: { x: scrollX, y: scrollY, width: vpW, height: vpH, scale }` 在合成器端直接缩放；
  - Token 预算二分缩放（`pxPerToken=28`, `maxTargetTokens=1568`, `maxTargetPx=1568`）+ 外部 `scale ∈ [0.1, 1.0]`；
  - 自适应 JPEG 质量：`INITIAL_JPEG_QUALITY = 0.75`，若 Base64 > `1,398,100` 字符则按 `0.05` 步进降至 `0.10`；
  - 敏感输入框（密码、信用卡、`webkitTextSecurity`）在 Canvas 阶段用 `#808080` 实心矩形打码。

### 2.4 视觉指示器与幽灵光标（`cursor-motion.iife.js` + `agent-visual-indicator.js`）
- **运动学公式（Web Animations API `element.animate` GPU 合成线程，零 `rAF` 掉帧）**：
  - Fitts 定律时长：`durationMs = clamp(80 + 70 * log2(dist / 24 + 1), 140, 380)`；
  - 前臂自然弧线方向：`elbow = { x: 0.6, y: 0.8 }`，弧高 `min(0.1 * dist, 30)`；
  - 双阶段冲刺 + 微调过冲：`mainEnds = 0.8`, `fixStarts = 0.66`, `overshoot = min(0.03 * dist, 4)`，五次平滑 `t³(10 - 15t + 6t²)`；
  - 速度倾斜：`rotate(9 * tanh(v_diag / 1.8) deg)`；支持 `prefers-reduced-motion: reduce`。
- **像素级视觉规范**：
  - 指针 SVG：`width=22, height=22, viewBox="0 0 18 18"`，`path="M2.2 1.6 L15.4 7.9 L9.5 9.8 L7.2 15.8 Z"`，针尖锚定 `(-3px, -2px)`、`transform-origin: 3px 2px`，填充主色 + `1.5px` 白描边；静息态缩放 `0.8`、透明 `0.55`；
  - 点击波纹：`34×34px` 圆环，`650ms ease-out`，`scale(0.22 → 1)`；
  - 泪滴标签：`border-radius: 3px 10px 10px 10px`（右侧溢出自动翻转为 `10px 3px 10px 10px`），1000ms 后淡出；
  - **Closed Shadow DOM + 防探测**：`attachShadow({ mode: "closed" })`；所有文字用 `::before { content: attr(data-words) }` 防 `window.find` / `Ctrl+F` 命中；截图隐藏用 `opacity:0` + `animation-play-state: paused` 防 `elementFromPoint` 泄漏与 2 帧截图卡顿；
  - **智能躲避悬浮条（`#claude-page-tag`）**：顶部/底部可切换，光标接近目标区域自动翻转到对侧，点击重叠时设 `inert`；
  - **5 秒心跳自愈（`STATIC_INDICATOR_HEARTBEAT`）**：Service Worker 断连或崩溃 5s 内自动移除页面光效。

### 2.5 无障碍树与表单（`accessibility-tree.js` + `form_input` + `find`）
- **完整 Shadow DOM & `<slot>` 展开**：`slot.assignedNodes({ flatten: true })`、`slot.assignedElements()`，ShadowRoot host `aria-label`/`label` 向上回退，标记 `Symbol.for("claude.shadowRef")`；
- **原生可见性检测**：优先 `el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })`；
- **敏感字段全面脱敏**：检测 `type="password|hidden"`、`autocomplete` 密码/OTP/信用卡词、`webkitTextSecurity`、`font-family: text-security`；
- **`find` 丰富语义上下文**：采集 `aria`、`label`、`placeholder`、`title`、`alt`、`value`、`text`、**父容器上下文 (`container`)**、`id`/`name`/`data-testid`/`data-qa`/`data-cy`、`aria-describedby`，单独收集 `fileInputRefs`；
- **`form_input` 健壮写入**：`WeakSet` 防重入锁；派发 **`bubbles: true, composed: true`** 穿透 Shadow DOM；checkbox/radio 点击后**轮询 750ms 验证状态生效**并监听 `beforeunload`/`pagehide`。

### 2.6 `file_upload` 与 `gif_creator`
- `file_upload` 支持 `files: [{ data: base64, name, mimeType }]`（上限 10MB）页面内 `DataTransfer` 注入（穿透 Shadow DOM），兼顾宿主机路径模式；
- `gif_creator` 真正编码输出 **GIF89a 动画文件**（支持点击指示圈、拖拽箭头、动作标签、进度条、水印与 `download`/`coordinate` 拖放上传）。

---

## 三、桌面端原生二进制（`claude-native-binding.node`）全量反编译规格

### 3.1 二进制画像与核心依赖栈
- **格式**：PE32+ x86-64 DLL，14,689,104 字节，唯一导出 `napi_register_module_v1`（RVA `0x7f6b80`）。
- **Rust 技术栈**：`napi 2.16.17`、`tokio 1.47.1`、`windows 0.58.0`、`fast_image_resize 6.1.0`（AVX2/SSE4 SIMD）、`image 0.24.9`、`png 0.17.16`、`enigo 0.6.1`。
- **核心源模块架构**（实测从 `.rdata` 提取）：
  - `src\app_scoped_core\{chromium, element_read, field_edit, geometry, menu, proxy_allow, roles, stack, text}.rs`
  - `src\platform\win32\app_scoped\{actuator, cursor, guards, hooks, identity, launch, menu_uia, msg, napi, quiet, sink, summary, uia, wake, wnd}.rs`
  - `src\platform\win32\app_scoped\capture\{mod, wgc}.rs`
  - `src\platform\win32\{app_enum, capture, cu, cu_click, cu_file_dialog, watch_recorder}.rs`
  - `src\capture_jpeg.rs`, `src\frame_mask.rs`, `src\system_pointer.rs`, `src\input\enigo_wrap.rs`

### 3.2 全部 57 个 `cu*` N-API 原生导出分类清单
- **应用作用域核心（23 个）**：`cuAppProbeCapabilities`, `cuAppListWindows`, `cuAppWindowOwner`, `cuAppWindowHandles`, `cuAppIsWindowLive`, `cuAppPrimeAccessibility`, `cuAppCaptureWindow`, `cuAppReadElementText`, `cuAppDispatchUia`, `cuAppDispatchMsg`, `cuAppMenu`, `cuAppFileDialogsAt`, `cuAppQuietLaunchBegin`, `cuAppQuietLaunchEnd`, `cuAppEndLeftoverHold`, `cuAppSessionGuardState`, `cuAppSetCollisionCallback`, `cuAppClearCollisionCallback`, `cuAppCollisionWatch`, `cuAppCollisionUnwatch`, `cuAppTakeRaisedVerdicts`, `cuAppSetPhantomCursor`, `cuAppHidePhantomCursor`, `cuAppSetHostProcess`, `cuAppCancelAll`, `cuAppShutdown`, `cuAppDebugState`。
- **屏幕/窗口捕获与隐私遮罩（7 个）**：`cuCaptureJpeg`, `cuListDisplays`, `cuDisplayForPid`, `cuExcludedWindowRects`, `cuMaskedWindowRects`, `cuHideApps`, `cuUnhideApps`, `cuUnhideAppsAsync`。
- **全局键鼠、光标与点击校验（9 个）**：`cuPressAt`, `cuMousePressIsUnderWay`, `cuWaitForWindowUnderCursor`, `cuEscapePressed`, `cuSetSystemPointerHidden`（Windows 不调用 `SetSystemCursor`，仅 macOS 生效）, `cuKeySequenceFor`, `cuGlobalHotkeyTaken`, `cuBringWindowForward`, `cuKeyWindowBelow`。
- **窗口/应用/控件/安全探测（13 个）**：`cuListInstalledApps`, `cuListRunningApps`, `cuListOpenWindows`, `cuGetAppIcon`, `cuGetOwnBundleId`, `cuAppUnderPoint`, `cuControlAtPoint`, `cuFocusedControl`, `cuFocusedWindowCaption`, `cuWindowCaptionAtPoint`, `cuWin32FileDialogs`, `cuIsRemoteSession`, `cuWindowsDirectory`, `cuNameWithholdsContent`。

### 3.3 反汇编证实的十大 Win32/WinRT 底层关键机制

1. **WGC 硬件捕获 + DPI 对齐 `PrintWindow` + 弹窗合成（`capture/wgc.rs`, `0x73f750`, `0x7b0110`）**
   - 首选 WinRT `Windows.Graphics.Capture.Direct3D11CaptureFramePool` + `GraphicsCaptureItem` + `GraphicsCaptureSession` + `D3D11CreateDevice`（硬件优先、WARP 兜底），调用 **`IsBorderRequired(false)`** 去掉 Win11 黄框，并利用 **`IncludeSecondaryWindows(true)`** 原生捕获子菜单/弹窗；
   - 回退 `PrintWindow` 时通过 `GetWindowDpiAwarenessContext` + **`SetThreadDpiAwarenessContext`** 对齐窗口 DPI，使用 `CreateDIBSection` 零拷贝读取，并扩大画布合成附属弹窗（`canvas_grown_for_popups`）；
   - 全屏 `BitBlt` 前执行 **`DwmFlush()` + `GdiFlush()`**。

2. **被遮挡 Chromium 渲染器唤醒 + 最小化无闪恢复（`wake.rs` `0x7b3030`, `0x2dee10`）**
   - `wake.rs` 注册并创建一个隐藏的 **`TaskListThumbnailWnd`** 类窗口，触发 Chromium `NativeWindowOcclusionTrackerWin` 解除遮挡挂起，使被完全遮挡的 Electron/Chrome 窗口恢复出帧（`wake=held`）；
   - 恢复最小化窗口前先调用 **`DwmSetWindowAttribute(hwnd, DWMWA_CLOAK, 1)`** 隐身，再 `ShowWindow` + `SetWindowPos` 置后，最后解除 cloak，实现零闪烁、零抢焦点恢复。

3. **后台输入三阶阶梯与框架识别（`msg.rs` `0x4b26b0` 20.5KB + `uia.rs` `0x463fa0`）**
   - **Rung 1（原生 COM `IUIAutomation`）**：显式设 `AutoSetFocus = false`、`TransactionTimeout`，支持 **10 种 Pattern**（`Invoke`、`Toggle`、`SelectionItem.Select`、`ExpandCollapse`、`Value.SetValue`、`RangeValue.SetValue`、`Scroll`、`Window.Close`、`LegacyIAccessible.DoDefaultAction`、`ShowContextMenu` + `TextPattern` 读可见文本）；执行前支持 `dryRun` 校验、3 次同类失败缓存跳过 5s、写后回读状态校验；
   - **Chromium 无障碍预热（`cuAppPrimeAccessibility`）**：调用 `oleacc.dll!AccessibleObjectFromWindow`（发送 `WM_GETOBJECT`）+ `NotifyWinEvent` / `UiaRaiseAutomationEvent` 唤醒 Electron/CEF 惰性无障碍树；
   - **Rung 2（`cuAppDispatchMsg`）**：按 10 类 UI 框架（Win32/WinForms/WPF/DirectUI/Chromium/WebView2/WinUI/Qt/GTK/Java）路由：Button 发 `BM_CLICK`，Edit 发 `EM_SETSEL` + `EM_REPLACESEL`，通用/Chromium 后台发 `WM_LBUTTONDOWN/UP`、`WM_CHAR`、`WM_KEYDOWN/UP`、`WM_MOUSEWHEEL`（配合 `AttachThreadInput` + `SetKeyboardState` + `SendMessageTimeoutW`），长文本按 512 字符（保护 UTF-16 代理对与 CRLF）分块注入。

4. **焦点/窗口弹出绊线与自动回滚（`sink.rs`, `4Mavblti.js`）**
   - 每次后台操作监测 `focusMovedByTarget` 与 `windowRaisedByTarget`，一旦目标窗口擅自抢夺前台或浮到用户窗口上方，立即自动还原用户前台焦点并用 `SetWindowPos` 将目标窗口沉回原位。

5. **静默启动应用与全量应用枚举（`launch.rs` `0x73eac0`, `app_enum.rs` `0x655530`）**
   - 启动前调用 **`LockSetForegroundWindow(LSFW_LOCK)`** 禁止新进程抢前台，并写入 `claude-cu-open-hold.txt` 崩溃恢复锁；
   - 通过 `SHGetKnownFolderItem(FOLDERID_AppsFolder)` + COM `IEnumShellItems` 枚举系统全部 Win32 + UWP/MSIX 应用（含 AUMID、真实路径与 `ExtractIconExW` 图标），支持 `shell:AppsFolder\<AUMID>` 启动。

6. **独立消息泵实时 Hook 守卫（`hooks.rs` `0x580910`）**
   - 专用线程 `ClaudeCuAppScopedMsgWindow` 挂载 `SetWinEventHook` + `SetWindowsHookExW(WH_MOUSE_LL, WH_KEYBOARD_LL)` + `WTSRegisterSessionNotification`；
   - 通过 `GetCurrentInputMessageSource` / `LLMHF_INJECTED` / `LLKHF_INJECTED` 精准区分真人输入与脚本注入：真人打字触发 `user_actively_typing` 退避（最多 6×400ms）、真人按 Esc 毫秒级中断、锁屏/切用户即时感知。

7. **双路由后台菜单栏（`menu_uia.rs` `0x305cb0`）**
   - 优先 Win32 `GetMenu` / `GetMenuInfo` / `GetMenuItemCount` / `GetMenuItemInfoW` + `WM_COMMAND` 静默触发，回退 UIA `MenuBar`，支持列出全部菜单项+状态与模糊匹配 `closestMatch`。

8. **安全与环境守卫（`guards.rs`）**
   - `OpenInputDesktop` 检测锁屏/UAC 桌面；`GetTokenInformation(TokenIntegrityLevel)` 检测管理员权限高完整性窗口（UIPI 防静默失效）；`IsHungAppWindow` 检测卡死窗口；`WTSQuerySessionInformationW` 检测远程桌面会话。

9. **原子点击、热键与前台键盘布局（`cu_click.rs` `0x7b1870`, `0x359b10`）**
   - `cuPressAt` 点击前通过 `WindowFromPhysicalPoint` + 8px 容差核验窗口归属；
   - `cuKeySequenceFor` 用 **`GetKeyboardLayout(fgThread)`**（前台窗口真实线程布局）调用 `VkKeyScanExW` / `MapVirtualKeyExW`；
   - `cuGlobalHotkeyTaken` 用 `RegisterHotKey`/`UnregisterHotKey` 探测全局热键冲突。

10. **轻量独立虚拟光标窗口（`cursor.rs` `0x5835d0`, `0x7492c0`）**
    - 后台模式创建极小尺寸的 **`ClaudePhantomCursor`** 分层窗口（`UpdateLayeredWindow` + `CreateDIBSection` + `GetDpiForMonitor` + `WDA_EXCLUDEFROMCAPTURE`），不重绘整屏位图；
    - 全屏光效边框采用四边细条/硬件合成层，大幅降低 4K 屏 CPU 占用；
    - **重要更正**：反汇编证实 Windows 版 `claude-native-binding.node` 未导入 `SetSystemCursor`/`ShowCursor`，Windows 端保留系统指针（防异常退出丢失光标）。
