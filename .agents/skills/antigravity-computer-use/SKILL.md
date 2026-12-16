---
name: antigravity-computer-use
description: >-
  Fast desktop and background-tab browser automation via the antigravity-computer-use MCP server.
  Use for Windows desktop control (Aurora glow, Fitts-Law cursor, background app_* UIA control)
  and login-free Chrome/Edge browser tasks inside an isolated blue Antigravity Tab Group.
---

# Antigravity Computer Use Workflow Guide

## 1. Browser Tasks (Background-Tab Isolation + Token-Efficient Diff Mode)
1. Start with `tabs_context_mcp({ createIfEmpty: true })` to ensure the isolated blue **Antigravity** Tab Group and background tab exist.
2. Omit `tabId` (or pass the tabId from `agentTabs`) so all navigation, clicks, inputs, and screenshots stay inside the Antigravity Tab Group without stealing focus from the user's active tab.
3. **Save tokens with Diff & Find**:
   - First inspect with `read_page({ filter: "interactive", mode: "auto" })` (compact pruned tree, ~60% smaller than raw DOM) or `read_page({ find: "keyword" })` on large pages.
   - Pass `returnDiff: true` on `browser_computer` (`left_click` / `key` / `type`) so you get ONLY the added/removed/changed lines directly in the action response — no extra `read_page` or screenshot needed!
   - Fill entire forms + click Submit + verify the diff in **ONE call** with `form_input({ fields: [{ ref, value }, ...], submit: "ref_btn", returnDiff: true })`.
4. Batch multi-step interactions in ONE turn with `browser_batch` when mixing different tools.
5. Use `browser_computer({ action: "zoom", region: [x0, y0, x1, y1] })` only when visual inspection is actually needed; never rescale click coordinates yourself.

## 2. Desktop App Tasks (App-Scoped First, Full-Screen When Needed)
1. Prefer app-scoped mode: `app_list_windows({ query })` -> `app_screenshot({ hwnd, include: "both" })`.
2. Act by `element_index` or `element_name` with `app_click` / `app_type` / `app_scroll` (defaults to `background: true`, using UIA patterns / `PostMessage` without stealing focus when supported, and cleanly falling back when needed).
3. Pass `include: "tree"` or `include: "both"` on `app_click` / `app_type` / `app_key` to inspect post-action state in the same tool call.
4. Batch desktop sequences in ONE turn with `app_batch` or `computer_batch`.
5. For full-screen tasks: `screenshot` -> `zoom` if needed -> `left_click` / `type` / `key` / `computer_batch`. Coordinates always stay in the latest `screenshot` frame.
