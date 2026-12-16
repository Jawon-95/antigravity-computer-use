# antigravity-computer-use

An MCP server for Windows desktop and Chrome/Edge browser automation, built for Google Antigravity.

## Features

### Windows Desktop (`packages/desktop-mcp`)
- **Native helper (`agy-desktop-helper.exe`)**: Compiled locally on Windows using the built-in .NET `csc.exe`.
- **App-scoped mode (`app_*`)**: List windows, capture individual windows (`PrintWindow`), query UI Automation (UIA) trees, and interact with controls via UIA patterns or `PostMessage` in the background before falling back to foreground input.
- **Full-screen mode**: Screen capture, region `zoom` (preserving original screenshot coordinates), mouse/keyboard actions (including Unicode text input), drag, scroll, multi-display switching, clipboard read/write, and action batching (`computer_batch`, `app_batch`).
- **Safety & overlay**: Screen/window border overlay excluded from screenshots (`WDA_EXCLUDEFROMCAPTURE`), virtual cursor, automatic pause when the physical mouse moves, and `Esc` to stop.

### Chrome / Edge Extension (`packages/browser-extension`)
- **Local WebSocket bridge**: Connects to `ws://127.0.0.1:18792` and reuses your existing browser tabs, sessions, and cookies without separate sign-in.
- **Background tab group**: Creates a dedicated blue `Antigravity` tab group with background tabs (`active: false`) so tasks run without switching away from your active tab.
- **Compact snapshots & diff**: `read_page` prunes redundant wrapper nodes, skips off-screen elements by default, redacts sensitive inputs (passwords/OTP), and supports `mode: "diff"` and `find` to return only changed or matching elements.
- **Browser tools**: Single or multi-field `form_input` (with optional `submit` and `returnDiff`), `browser_computer` (coordinate or `ref_N` targeting), `browser_batch`, `javascript_tool`, `file_upload`, `handle_dialog`, and console/network/download inspection.

## Requirements

- Windows 10 / 11
- Node.js 18+
- Microsoft Edge or Google Chrome

## Setup

### 1. Clone and build the desktop helper

```powershell
git clone https://github.com/Jawon-95/antigravity-computer-use.git
cd antigravity-computer-use
node packages/desktop-mcp/scripts/build-native.mjs --force
```

### 2. Register the MCP server

Add `antigravity-computer-use` to `%USERPROFILE%\.gemini\config\mcp_config.json` (replace placeholders with your absolute paths using forward slashes `/`):

```json
{
  "mcpServers": {
    "antigravity-computer-use": {
      "command": "<path-to-node.exe>",
      "args": [
        "<path-to-repo>/packages/mcp-bridge/src/server.mjs",
        "--stdio"
      ]
    }
  }
}
```

Optionally copy the included skill file to your global skills directory:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.gemini\config\skills\antigravity-computer-use" | Out-Null
Copy-Item ".agents\skills\antigravity-computer-use\SKILL.md" "$env:USERPROFILE\.gemini\config\skills\antigravity-computer-use\SKILL.md"
```

### 3. Load the browser extension

1. Open `edge://extensions` (or `chrome://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `<path-to-repo>\packages\browser-extension`.
4. In Antigravity, open **MCP Servers** and click **Refresh** (or restart Antigravity). A green status dot on the extension icon indicates the bridge is connected.

## Testing

```powershell
npm test
node scripts/test-real-edge-extension.mjs
```

## Structure

- `packages/desktop-mcp` — Windows C# desktop helper and Node.js client
- `packages/browser-extension` — Chrome/Edge MV3 extension (CDP, accessibility tree, popup)
- `packages/mcp-bridge` — MCP stdio/HTTP server and WebSocket bridge hub
