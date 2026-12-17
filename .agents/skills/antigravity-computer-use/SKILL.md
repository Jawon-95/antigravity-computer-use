---
name: antigravity-computer-use
description: >-
  Fast desktop and background-tab browser automation via the antigravity-computer-use MCP server (1:1 Claude Computer Use parity).
  Use for Windows desktop control (terracotta edge glow, Fitts-Law cursor, WH_KEYBOARD_LL/WH_MOUSE_LL guard, background app_* UIA/HMENU control)
  and login-free Chrome/Edge browser tasks inside an isolated orange Antigravity Tab Group.
---

# Antigravity Computer Use Workflow Guide (Claude Parity v2.0)

## 1. Browser Tasks (Isolated Orange Tab Group + Token-Saving Strategies)
1. Start with `tabs_context_mcp({ createIfEmpty: true })` to create/reuse the isolated orange **Antigravity** Tab Group and background tab (`active: false`) without stealing the user's active tab.
2. Debugger domains (`Runtime`/`Network`/`DOM`) attach on demand and **auto-detach after 20s idle** (`idle-20s`), with zero blocking remote-debugging consent prompts.
3. **Token-Saving & Speed Playbook**:
   - Prefer `read_page({ filter: "interactive", mode: "auto" })` or `read_page({ find: "keyword" })` before taking screenshots.
   - When a screenshot is needed for coarse layout/state checks, pass `scale: 0.5` on `browser_computer({ action: "screenshot", scale: 0.5 })` to cut vision tokens by ~75% while keeping coordinates locked to the full reference frame.
   - Pass `returnDiff: true` on `browser_computer` (`left_click` / `key` / `type`) to receive only incremental page changes in the same call.
   - Fill multiple fields + submit + verify diff in ONE call via `form_input({ fields: [...], submit: "ref_btn", returnDiff: true })`.
   - Combine multi-step flows into ONE `browser_batch({ actions: [...] })` (frame-locked coordinates + cross-host guard + automatic diagnostic screenshot on failure).
   - Use `javascript_tool` in REPL mode (bare expressions & top-level `await` return directly without wrapping in `return`).
   - Use `gif_creator` (`start_recording` -> actions -> `stop_recording` -> `export`) to produce real animated GIF89a recordings.
4. Use `browser_computer({ action: "zoom", region: [x0, y0, x1, y1] })` only when fine visual detail is needed; never rescale click coordinates yourself.

## 2. Desktop App Tasks (App-Scoped First + Token-Saving Mode)
1. Prefer app-scoped mode: `app_list_windows({ query })` -> `app_screenshot({ hwnd, include: "both" })` (or `include: "tree"` for **zero-image** UIA-only reads, or `scale: 0.5` for ~75% fewer vision tokens).
2. Act by `element_index` or `element_name` with `app_click` / `app_type` / `app_key` / `app_scroll` (defaults to `background: true`, using 3-rung UIA patterns -> Win32 `PostMessage`/`WM_CHAR` -> foreground fallback with Rung-1 3-failure 5s skip cache and typing-pause guard).
3. Use `app_menu({ hwnd, mode: "list" })` / `app_menu({ hwnd, path: "File > Save" })` for silent Win32 `HMENU` (`WM_COMMAND`) + UIA menu invocation.
4. Pass `include: "tree"` or `include: "both"` on `app_click` / `app_type` / `app_key` to inspect post-action state in the same call.
5. Batch desktop sequences in ONE call with `app_batch({ hwnd, actions: [...] })` or `computer_batch({ actions: [...] })` (coordinate frame stays locked until batch finishes).
6. Use `wait({ duration: 3, smart: true })` to exit early as soon as the screen updates and settles (64×40 luma diff polling).
7. Call `app_release({ hwnd })` when finished with an app window (cleanly restores any silently un-minimized window and clears the glow), and `session_guard_state` to inspect physical `Esc` / user input guard status.
