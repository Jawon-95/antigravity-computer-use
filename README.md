# antigravity-computer-use

A 63-tool MCP server for Windows desktop and login-free Chrome/Edge browser automation, built for Google Antigravity with full Claude Computer Use v2.0 parity.

## Quick Install & Update (Zero-Dependency, No Rust Required)

> **AI-assisted setup**: New and existing users can simply paste this repository URL into Antigravity and ask it to install or update `antigravity-computer-use` — `npm run setup` handles everything automatically.

### Requirements

- Windows 10 / 11 (x64)
- Node.js 18+
- Microsoft Edge or Google Chrome
- *(Optional)* Rust (`cargo`) is **not required** — a prebuilt Windows x64 `antigravity-native-binding.node` is included. Only needed if you want to modify and recompile `packages/desktop-native-rs`.

### New Users (First-Time Install)

```powershell
git clone https://github.com/Jawon-95/antigravity-computer-use.git
cd antigravity-computer-use
npm run setup
```

`npm run setup` automatically:
1. Verifies the prebuilt native Rust N-API engine (`packages/desktop-mcp/bin/antigravity-native-binding.node`).
2. Registers `antigravity-computer-use` in `%USERPROFILE%\.gemini\config\mcp_config.json` (and Antigravity IDE config if present) using your local `node.exe` and repo path.
3. Installs the global skill to `%USERPROFILE%\.gemini\config\skills\antigravity-computer-use\SKILL.md`.

Then complete the 2 one-time UI steps:
1. Open `edge://extensions` (or `chrome://extensions`) -> enable **Developer mode** -> click **Load unpacked** -> select `<repo>\packages\browser-extension`.
2. Restart Antigravity once. A green status dot on the extension icon indicates the bridge is connected.

### Existing Users (Update to v2.0)

```powershell
cd <path-to-repo>
git pull
npm run update
```

Then:
1. Click **Reload** on **Antigravity Computer Use** in `edge://extensions` (or `chrome://extensions`) and refresh open target tabs.
2. Restart Antigravity once to load the updated native `.node` addon and MCP bridge.

*(Optional: to rebuild the Rust native addon from source after modifying `.rs` files, run `npm run setup -- --rebuild-rust` or `npm run build`.)*

---

## Features (v2.0)

### Windows Desktop Engine (`packages/desktop-native-rs` + `packages/desktop-mcp`)
- **In-process Rust N-API engine (`antigravity-native-binding.node`)**: Non-blocking libuv worker-pool dispatch (`callCommandAsync`), Windows Graphics Capture (WGC + D3D11) with DPI-aligned `PrintWindow` fallback, AVX2/SSE4 SIMD scaling (`fast_image_resize`), and 28px/token budget scaling with frame-locked `scale ∈ [0.1, 1.0]`.
- **App-scoped background-first control (`app_*`)**:
  - 3-rung execution: COM `CUIAutomation8` patterns (with 3-failure 5s skip cache) -> Win32 `BM_CLICK`/`EM_REPLACESEL`/`PostMessage` -> verified foreground `SendInput`.
  - Silent Win32 `HMENU` + UIA `MenuBar` (`app_menu`), occluded Chromium wake (`TaskListThumbnailWnd`), cloak-restore for minimized windows (`DWMWA_CLOAK`), cross-Virtual-Desktop support (`IVirtualDesktopManager`), and `FOLDERID_AppsFolder` AUMID launching.
  - Zero-image `include: "tree"` mode and `app_batch` / `computer_batch` with frame locking and smart early-exit `wait` (64×40 luma diff).
- **Concurrent-use & user-preemption guards**:
  - Live window geometry tracking: auto-compensates pure window movement (`windowMovedCompensated`), fast-fails cleanly on resize/minimize/hide/close/hung/cross-desktop/modal-dialog lock.
  - Verified foreground acquisition (`cuWaitForWindowUnderCursor`) + atomic last-millisecond `WindowFromPoint` hit-test right before mouse press, mid-typing/mid-drag focus & `CollisionWatch` guards (with optical-mouse jitter filtering), Lock/UAC & Admin UIPI elevation detection, and instant `Esc` / Stop-pill abort.

### Chrome / Edge Extension (`packages/browser-extension`)
- **Zero-login, zero-consent-popup local bridge**: Connects via `ws://127.0.0.1:18792`, attaches `chrome.debugger` strictly on demand, and auto-detaches after 20s idle (`idle-20s`).
- **Isolated orange `Antigravity` Tab Group**: Runs in background tabs (`active: false`) with Windows 16×16 screencast keep-alive, silent Web Audio keep-alive, and auto-mute focus emulation so your active tab is never stolen.
- **Pixel-accurate Claude visual indicator**: Closed Shadow DOM terracotta border glow, Fitts-Law Web Animations virtual cursor, and auto-dodging Top/Bottom Page Tag with working `Stop` button.
- **Compact accessibility tree & preemption guards**: Same-origin `<iframe>` + Shadow DOM `<slot>` traversal, `mode: "diff"`, sensitive input redaction & full-res `#808080` masking (including `zoom`/`upload_image`), disabled/hidden/covered element probes (`coveredBy`), stale scroll/resize coordinate guards, `target="_blank"` new-tab reporting (`openedTab`), `file_upload` (base64 & local paths), `gif_creator` (GIF89a), `read_downloads`, and `browser_batch` with cross-host, navigation, and dialog auto-stop.

---

## Testing

Runs all 6 real-machine test suites (including the 63/63 tool regression matrix, preemption/occlusion tests, and real Desktop & Browser Stop-button abort tests):

```powershell
npm test
```

## Structure

- `packages/desktop-native-rs` — Rust N-API Windows desktop engine (`antigravity-native-binding.node`)
- `packages/desktop-mcp` — Prebuilt addon (`bin/`), Node.js engine wrapper, and build script
- `packages/browser-extension` — Chrome/Edge MV3 extension (CDP, accessibility tree, visual indicator, GIF89a)
- `packages/mcp-bridge` — 63-tool MCP stdio/HTTP server and WebSocket bridge hub
- `scripts/setup.mjs` — One-command installer & updater
- `docs/research` — Architecture & Claude Computer Use parity documentation
