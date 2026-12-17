# Claude Computer Use 省 Token 与极速智能执行策略全量解析

> Claude Computer Use 之所以“既快又省 Token、成功率还极高”，并不仅仅依赖底层 Win32/CDP，更在于它在**视觉 Token 数学预算、按需降采样、无图文本优先、智能早停等待、单回合批处理、失败快速短路**六大维度上做到了极致。本文档完整记录了从 `app.asar`（`CwKgdJE2` / `CRYLqB30` / `4Mavblti`）与浏览器扩展（`ShortcutExecutionService` / `accessibility-tree.js`）逆向提取的全部算法公式与阈值常量。

---

## 一、视觉省 Token 策略（最多省 75%~95% Vision Tokens）

### 1. 基于 Vision Token 网格的二分缩放算法（`Ld` / `hSt`）
Claude 并非固定写死 `1280×800`，而是精确按照大模型视觉编码器 patch 网格计算最优分辨率：
- **参数常量**：
  - `pxPerToken = 28`（每 28×28 像素 ≈ 1 个视觉 token）
  - `maxTargetTokens = 1568`
  - `maxTargetPx = 1568`
- **公式**：
  $$\text{tokens}(w, h) = \lceil w / 28 \rceil \times \lceil h / 28 \rceil$$
- **算法**：若原始尺寸已满足 $w \le 1568, h \le 1568, \text{tokens}(w,h) \le 1568$ 则原样返回；否则保持原始宽高比，在 $[1, \max(w,h)]$ 上**二分搜索最大可行宽度**，确保在不超过 1568 token 预算前提下保留最高清晰度。

### 2. 动态 `scale ∈ [0.1, 1.0]` 参数 + 坐标帧解耦（省 75% Token）
- 所有截图工具（`screenshot`、`app_screenshot`、`zoom`、`app_zoom`、浏览器 `computer(screenshot)`）均支持可选参数 **`scale`**（范围 `0.1 ~ 1.0`，默认 `1.0`）：
  - 当只需确认页面是否加载完毕、概览布局或校验操作结果时，传 **`scale: 0.5`** 将宽高减半 → **面积变为 1/4，消耗仅约 1/4 视觉 Token**！
- **关键体验保证（Frame-Locked Coordinates）**：
  - 无论传什么 `scale`，返回的 `coordinateFrame`（`frameWidth × frameHeight`）**永远锁定在 `scale=1` 的全分辨率参考帧**；
  - 后续点击/缩放仍使用原参考帧坐标，模型**永远不需要自己做乘法换算**！

### 3. 应用作用域默认「无图文本树优先」（`include: "tree" | "image" | "both"`）
- 在桌面 `app_screenshot` 及所有 `app_*` 动作的后置 `include` 参数中，Claude 区分三种返回模式：
  - `"tree"`：**仅返回紧凑 UIA 交互元素文本列表**（仅 ~50~300 文本 Token，零截图编码/传输延迟，比传图省 **85%~95% Token**）；
  - `"image"`：仅返回窗口截图；
  - `"both"`：同时返回图像与元素树。
- 且内联摘要只返回精简的顶部可交互元素，`app_ax_find` 直接检索**已缓存的元素列表**（不重新遍历 UIA），`app_read_element` 上限 4000 字符且优先读取 `TextPattern` 可见视口范围。

### 4. 浏览器合成器端 `clip.scale` 缩放 + 自适应 JPEG 质量步进
- 浏览器 `Page.captureScreenshot` 支持直接传入 `clip: { x: scrollX, y: scrollY, width: vpW, height: vpH, scale }`，在 Chromium GPU 合成器内部直接完成缩放，避免跨进程传输数 MB 全分辨率大图再二次重绘；
- **自适应 JPEG 压缩**：初始质量 `0.75`（而非过高的 `0.85`），当 Base64 长度超过 **`1,398,100` 字符（~1 MB）** 时，按 **`0.05` 步进**自动降质（最低 `0.10`），严控上下文体积。

### 5. 紧凑 1 空格缩进 AXTree + 行边界截断 + 增量 Diff（我方保留并强化）
- `accessibility-tree.js` 采用 **1 空格缩进**（较 2 空格在深层 DOM 上省 ~12% 字符）、默认上限 `50,000` 字符、强制按换行符 `\n` 边界截断并提示总字符数与 `ref_id`/`depth` 缩小建议；
- 我们额外自研的 **`read_page(mode: "diff")`**（无变化时仅返 `(no changes)`）、**`viewportOnly` 视口过滤** 与 **多字段 `form_input(fields, submit, returnDiff)`** 在此基础上进一步省 Token，继续保留并完美融合。

---

## 二、极速执行与智能加速策略（提速 3~5 倍）

### 1. 智能早停 `wait`（64×40 亮度稳定性检测，源码 `CwKgdJE2` 函数 `Ve`）
传统 `wait(5)` 无论页面 0.8 秒就加载完了还是 4 秒才加载完，都要死等满 5 秒。Claude 的智能等待机制：
- 将画面缩略为 **`64 × 40` 灰度图**（整数快速亮度公式 `L = (R + 2*G + B) >> 2`，共 2560 像素）；
- 轮询间隔：`interval = clamp(askedMs / 10, 300, 2000)` ms；
- 像素差异判定：单个像素 `|L1 - L2| > 6` 计为变化像素，同时**自动屏蔽鼠标光标区域（`14×22` + `4px` padding）**防止光标闪烁误判；
- **早停条件**：
  1. 相对等待前画面确实发生了显著变化（变化像素比例 $\ge 1.5\%$）；
  2. 且连续稳定帧数达标（`askedMs >= 5000` 需连续 3 帧、否则 2 帧，帧间变化比例 $\le 0.00078125$ 即 ≤2 像素）；
- **一旦画面稳定立刻提前结束等待**并直接返回最新稳定截图，消除冗余等待与额外一轮 `screenshot` 调用！

### 2. 单回合批处理 + 批内坐标帧锁定 + 默认目标继承 + 失败自救
- **三大批处理工具**：`computer_batch`、`app_batch`、`browser_batch`，将 N 次 LLM API 往返（每次往返 1.5~4s）压缩为 **1 次往返**；
- **批内延迟提交坐标帧（`pendingContextScope`）**：
  - 在 `computer_batch` 和 `browser_batch` 中，即使中间插入了 `screenshot` 或 `zoom`，该批次内所有后续动作写的坐标**依然锁定对齐批前截图**；直到整批执行完毕才把最新截图设为下一轮的参考坐标帧，彻底杜绝批内坐标错位；
- **`app_batch` 智能容错与坐标继承**：
  - `type` / `key` 步骤如省略坐标，自动继承上一步点击的坐标/目标；
  - `ineffective`（写入被接受但 UI 尚未重绘）**不中止批次**，继续执行后续步骤或末尾截图验证；
- **`browser_batch` 失败自动补拍诊断图（`HB`）**：
  - 批内某一步失败时自动补截当前页面图一并返回，模型无需多花 1 轮调用来排查失败原因；
- **批内跨站/切前台安全门**：每步执行前核查当前域名/前台应用，若上一步意外跳到了非预期站点或非授权应用，立刻在下一步前熔断。

### 3. Rung 1 失败缓存短路（`5s` TTL）
- 在桌面应用作用域中，如果某个 `(windowId, actionKind)` 的 UIA Rung 1 连续 3 次返回同一种非致命 `unsupported` 错误码，Claude 将其缓存 **5 秒（`5000ms`）**，期间直接跳过 UIA 探测直奔 Rung 2（`cuAppDispatchMsg`），每步省下 50~200ms 无效 COM 探测耗时。

### 4. 快速 `9×9` 像素防误点校验（`pixelCompare`）
- 点击前仅比对目标中心周围 **`9×9`（81 像素）** 原生内存块（而非慢速 GDI+ `GetPixel` 逐点读 28×28 区域），耗时从 ~15ms 降至 **< 1ms**，同时有效拦截弹窗突发导致的误点。

### 5. 后台保活“事前预防”替代“超时抢救”
- **浏览器端**：静音 `AudioContext` + Windows `16×16 everyNthFrame:30` 微缩 Screencast 事前保活，截图响应从“卡 1100ms 后抢救”降至 **~40~90ms**；
- **桌面端**：`TaskListThumbnailWnd` 事前唤醒被遮挡 Chromium 渲染器 + `cuAppPrimeAccessibility` 进程级一次预热缓存 + `fast_image_resize` / 内存锁位图高速缩放。

---

## 三、全量对齐清单（`antigravity-computer-use` 落地指标）

| 策略项 | 目标实现位置 | 对齐标准 |
|---|---|---|
| 28px/token 二分缩放 + `scale ∈ [0.1, 1.0]` 帧解耦 | 浏览器 `background.js` + 桌面 `WinAgentHelper.cs` | 100% 复刻 `pxPerToken=28`, `maxTargetTokens=1568`, `maxTargetPx=1568`, `scale` 与 `frameWidth/frameHeight` 锁定 |
| 浏览器合成器 `clip.scale` + 自适应 JPEG (`0.75 → 0.10`, `1.398MB`) + 敏感框灰块打码 | `packages/browser-extension/background.js` | 完全对齐 |
| 桌面 `app_screenshot` / 动作后置 `include: "tree" \| "image" \| "both"` | `WinAgentHelper.cs` + `tool-registry.mjs` | 完整支持并引导模型按需选 `"tree"` 省 Token |
| 智能早停 `wait`（64×40 亮度 + 光标屏蔽 + 稳定早停返回图） | `WinAgentHelper.cs` | 完整复刻 `Ve` 算法（支持 `smartWait: true` 默认开启） |
| 批处理 `pendingContextScope` + 坐标继承 + 失败自动补拍 + `actions`/`steps` 双兼容 | `background.js` + `desktop-engine.mjs` + `WinAgentHelper.cs` | 完全对齐并向后兼容旧 `steps` 参数 |
| Rung 1 3 次失败 5s 短路缓存 + 快速 `9×9` `LockBits` 像素校验 | `WinAgentHelper.cs` | 完全对齐 |
| 后台双保活（浏览器 AudioContext + 16×16 Screencast；桌面 `TaskListThumbnailWnd`） | `visual-indicator.js` + `background.js` + `WinAgentHelper.cs` | 完全对齐 |
