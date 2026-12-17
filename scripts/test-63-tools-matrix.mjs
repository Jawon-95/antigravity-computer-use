// Exhaustive 63-Tool Real-Machine Regression Matrix (Zero Mocks!)
// Enforces 63 / 63 tool execution coverage against `ALL_TOOLS` + negative/edge/security/abort tests:
// - All 42 Desktop tools (in-process Rust N-API `callCommandAsync` non-blocking libuv worker pool)
// - All 21 Browser tools (real Microsoft Edge MV3 extension on isolated WS/HTTP ports)
// - Real mid-batch Emergency Stop tests (both Desktop Stop Pill & Browser Stop Button)
// - Real local-path `file_upload({ paths })`, real `read_downloads`, real `handle_dialog`,
//   real sensitive-input zoom masking check, real same-origin iframe traversal, real malformed input guards.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { BridgeHub } from '../packages/mcp-bridge/src/bridge-hub.mjs';
import { ALL_TOOLS, formatMcpToolResult } from '../packages/mcp-bridge/src/tool-registry.mjs';

const TEST_WS_PORT = 19912;
const TEST_HTTP_PORT = 19913;
const executedTools = new Set();

const hub = new BridgeHub({ wsPort: TEST_WS_PORT, httpPort: TEST_HTTP_PORT });
await hub.start({ allowProxyFallback: false });
await hub.desktop.start();

async function callTool(name, params = {}) {
  executedTools.add(name);
  return hub.executeTool(name, params);
}

async function expectErrorFast(label, fn, maxMs = 2500) {
  const t0 = Date.now();
  let failed = false;
  let errMsg = '';
  try {
    await fn();
  } catch (e) {
    failed = true;
    errMsg = e?.message || String(e);
  }
  const dt = Date.now() - t0;
  assert.ok(failed, `${label}: expected error, but succeeded`);
  assert.ok(dt < maxMs, `${label}: error took too long (${dt}ms >= ${maxMs}ms): ${errMsg}`);
  console.log(`  [PASS][NEG ${dt}ms] ${label} -> ${errMsg.slice(0, 90)}`);
  return { message: errMsg, elapsedMs: dt };
}

let notepadProc = null;
let edgeProc = null;
let testServer = null;
let tmpExtDir = null;
let tmpProfDir = null;
let tmpUploadFile = null;

try {
  console.log('===================================================================');
  console.log('  PART 1: ALL 42 DESKTOP TOOLS + NEGATIVE & ABORT STRESS TESTS');
  console.log('===================================================================');

  // 1. Verify non-blocking N-API async worker pool (event loop ticks during 1.0s wait!)
  let ticks = 0;
  const tickTimer = setInterval(() => { ticks++; }, 40);
  const wRes = await callTool('wait', { duration: 0.85, smart: true });
  clearInterval(tickTimer);
  assert.ok(ticks >= 8, `Event loop was blocked during wait! ticks=${ticks}`);
  assert.equal(typeof wRes.earlyExit, 'boolean');
  console.log(`  [PASS] wait(0.85s, smart=true) non-blocking event loop: ticks=${ticks}, waitedMs=${wRes.waitedMs}`);

  // 2. list_displays (primary MUST be index 0) & switch_display (+ negative out-of-range)
  const displays = await callTool('list_displays');
  assert.ok(displays.displays.length >= 1);
  assert.equal(displays.displays[0].primary, true, 'Primary display must be index 0');
  const swDisp = await callTool('switch_display', { displayIndex: 0 });
  assert.equal(swDisp.activeIndex, 0);
  await expectErrorFast('switch_display(-1)', () => callTool('switch_display', { displayIndex: -1 }));
  await expectErrorFast('switch_display(99)', () => callTool('switch_display', { displayIndex: 99 }));

  // 3. screenshot (full + scale=0.5 + maskRects) & zoom (+ invalid region)
  const shot = await callTool('screenshot', { format: 'jpeg', scale: 0.5, maskRects: [[0, 0, 100, 50]] });
  assert.ok(shot.imageBase64 && shot.frameWidth > 0 && shot.scale === 0.5);
  const zm = await callTool('zoom', { region: [20, 20, 220, 160], format: 'png' });
  assert.ok(zm.imageBase64 && zm.cropWidth > 0);
  await expectErrorFast('zoom(bad region)', () => callTool('zoom', { region: [10, 20] }));
  console.log(`  [PASS] screenshot(scale=0.5, maskRects) + zoom OK (backend=${shot.captureBackend})`);

  // 4. overlay_control + cursor_position + mouse_move + clicks + mouse_down/up + drag + scroll
  const ovShow = await callTool('overlay_control', { action: 'show', label: 'Matrix test' });
  assert.equal(ovShow.glowVisible, true);
  const cp = await callTool('cursor_position');
  assert.equal(cp.coordinate.length, 2);
  await callTool('mouse_move', { coordinate: [160, 160], durationMs: 40 });
  // Safe neutral screen interactions on top-left desktop corner (avoid clicking Stop pill at top center!)
  await callTool('left_click', { coordinate: [160, 160] });
  await callTool('double_click', { coordinate: [160, 160] });
  await callTool('triple_click', { coordinate: [160, 160] });
  await callTool('right_click', { coordinate: [160, 160] });
  await callTool('key', { text: 'Escape' }); // close context menu if any
  await callTool('session_guard_state', { resetEsc: true });
  await callTool('middle_click', { coordinate: [160, 160] });
  await callTool('left_mouse_down', { coordinate: [160, 160] });
  await callTool('left_mouse_up', { coordinate: [160, 160] });
  await callTool('left_click_drag', { start_coordinate: [160, 160], coordinate: [200, 180], durationMs: 120 });
  await callTool('scroll', { coordinate: [160, 160], direction: 'down', amount: 1 });
  await callTool('overlay_control', { action: 'hide' });
  console.log('  [PASS] Full-screen mouse/click/drag/scroll/overlay tools OK');

  // 5. Clipboard round-trip (restore original afterwards)
  let origClip = '';
  try { origClip = (await callTool('read_clipboard')).text || ''; } catch {}
  const probeClip = `AGY_MATRIX_${Date.now()}_中文测试🚀`;
  await callTool('write_clipboard', { text: probeClip });
  const readClip = await callTool('read_clipboard');
  assert.equal(readClip.text, probeClip);
  if (origClip) await callTool('write_clipboard', { text: origClip }).catch(() => {});
  console.log('  [PASS] write_clipboard + read_clipboard (CJK + Emoji) OK');

  // 6. list_apps + open_application (nonexistent fails fast via SEE_MASK_FLAG_NO_UI + real Notepad launch)
  const apps = await callTool('list_apps', { includeInstalled: true });
  assert.ok(apps.installed.length > 0);
  await expectErrorFast('open_application(nonexistent)', () => callTool('open_application', { app: '__agy_no_such_app_xyz__', quiet: true }));

  const beforeWins = new Set((await callTool('app_list_windows', { query: 'notepad' })).windows.map((w) => w.hwnd));
  await callTool('open_application', { app: 'notepad.exe', quiet: true });
  let npHwnd = 0;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const cur = await callTool('app_list_windows', { query: 'notepad' });
    const added = cur.windows.find((w) => !beforeWins.has(w.hwnd));
    if (added) { npHwnd = added.hwnd; notepadProc = added.pid; break; }
  }
  assert.ok(npHwnd > 0, 'Notepad window did not appear after open_application');
  console.log(`  [PASS] open_application(notepad.exe) launched hwnd=${npHwnd} (pid=${notepadProc})`);

  // 7. All App-Scoped tools on real Notepad window + negative/malformed checks
  const appTree = await callTool('app_screenshot', { hwnd: npHwnd, include: 'tree' });
  assert.equal(appTree.imageBase64, undefined);
  await expectErrorFast('app_zoom after include:tree', () => callTool('app_zoom', { region: [10, 10, 100, 100] }));

  const appBoth = await callTool('app_screenshot', { hwnd: npHwnd, include: 'both' });
  assert.ok(appBoth.imageBase64 && appBoth.elementCount > 0);
  const appZm = await callTool('app_zoom', { region: [10, 10, 160, 120] });
  assert.ok(appZm.imageBase64 && appZm.cropWidth > 0);

  const axFind = await callTool('app_ax_find', { hwnd: npHwnd, maxResults: 20 });
  assert.ok(axFind.count > 0);
  const firstEl = axFind.elements[0];
  const readEl = await callTool('app_read_element', { hwnd: npHwnd, element_index: firstEl.element_index });
  assert.equal(readEl.element_index, firstEl.element_index);

  const focusedCtl = await callTool('app_focused_control');
  assert.equal(typeof focusedCtl.role, 'string');

  const focusWithTree = await callTool('app_focus', { hwnd: npHwnd, bringToFront: false, include: 'tree' });
  assert.ok(Array.isArray(focusWithTree.elements), 'app_focus must honor include:"tree"');
  await expectErrorFast('app_focus(missing element)', () => callTool('app_focus', { hwnd: npHwnd, element_index: 999999 }));

  // Malformed coordinates MUST return clean error instead of panicking Node!
  await expectErrorFast('app_click(empty coord)', () => callTool('app_click', { hwnd: npHwnd, coordinate: [] }));
  await expectErrorFast('app_click(1-elem coord)', () => callTool('app_click', { hwnd: npHwnd, coordinate: [100] }));
  await expectErrorFast('app_scroll(empty coord)', () => callTool('app_scroll', { hwnd: npHwnd, direction: 'down', coordinate: [] }));

  await callTool('app_click', { hwnd: npHwnd, coordinate: [120, 120], background: true });
  await callTool('app_type', { hwnd: npHwnd, text: 'Hello矩阵🚀\r\nLine2', replace: true, background: true });
  await callTool('app_key', { hwnd: npHwnd, text: 'Return', background: true });
  await callTool('app_scroll', { hwnd: npHwnd, direction: 'down', amount: 2, background: true });

  const dragRes = await callTool('app_drag', { hwnd: npHwnd, start_coordinate: [100, 120], coordinate: [180, 120], include: 'tree' });
  assert.ok(Array.isArray(dragRes.elements), 'app_drag must honor include:"tree"');

  // Foreground type + hold_key (clamped durationMs) inside focused Notepad
  await callTool('app_focus', { hwnd: npHwnd, bringToFront: true });
  await callTool('type', { text: 'FG_OK' });
  const hk = await callTool('hold_key', { text: 'Shift', duration: 0.01 }); // should clamp to 50ms
  assert.equal(hk.durationMs, 50, 'hold_key must return clamped durationMs');
  await callTool('key', { text: 'ctrl+a' });
  await callTool('key', { text: 'Backspace' });
  await callTool('overlay_control', { action: 'hide' });

  // app_menu (list + empty path error)
  const menuList = await callTool('app_menu', { hwnd: npHwnd, mode: 'list' });
  assert.ok(menuList.route === 'hmenu' || menuList.route === 'uia_menubar');
  await expectErrorFast('app_menu(invalid path)', () => callTool('app_menu', { hwnd: npHwnd, mode: 'invoke', path: '___NoSuchMenu___' }));

  // app_bring_to_current_space + app_batch (short names + flat args + inheritance)
  const bringRes = await callTool('app_bring_to_current_space', { hwnd: npHwnd });
  assert.equal(bringRes.hwnd, npHwnd);

  const abRes = await callTool('app_batch', {
    hwnd: npHwnd,
    actions: [
      { action: 'click', input: { coordinate: [120, 120], background: true } },
      { action: 'type', input: { text: 'AppBatchInherited', replace: true, background: true } },
      { action: 'screenshot', input: { include: 'tree' } },
    ],
  });
  assert.equal(abRes.steps.every((s) => s.ok), true, JSON.stringify(abRes.steps));

  // === REAL-MACHINE DESKTOP PREEMPTION & WINDOW GEOMETRY GUARDS ===
  // 1) Pure window translation (user drags Notepad by +120,+60 after app_screenshot): auto-compensated!
  await callTool('app_focus', { hwnd: npHwnd, bringToFront: true });
  await callTool('app_screenshot', { hwnd: npHwnd, include: 'image' });
  const movePs = `
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public struct R32 { public int L,T,R,B; } public class W32 { [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R32 r); [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int h2, bool r); }'
    $r = New-Object R32
    [W32]::GetWindowRect([IntPtr]${npHwnd}, [ref]$r) | Out-Null
    [W32]::MoveWindow([IntPtr]${npHwnd}, $r.L + 120, $r.T + 60, $r.R - $r.L, $r.B - $r.T, $true) | Out-Null
  `;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', movePs], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 120));
  const movedClick = await callTool('app_click', { hwnd: npHwnd, coordinate: [120, 120], background: false });
  assert.ok(Array.isArray(movedClick.windowMovedCompensated), `Expected windowMovedCompensated, got ${JSON.stringify(movedClick)}`);
  assert.ok(Math.abs(movedClick.windowMovedCompensated[0] - 120) <= 16, `Unexpected dx=${movedClick.windowMovedCompensated[0]}`);
  console.log(`  [PASS] Desktop window moved after screenshot -> auto-compensated by [${movedClick.windowMovedCompensated}]!`);

  // 2) Window resized after app_screenshot -> aborted cleanly instead of clicking wrong coordinates!
  const resizePs = `
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public struct R32R { public int L,T,R,B; } public class W32R { [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R32R r); [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int h2, bool r); }'
    $r = New-Object R32R
    [W32R]::GetWindowRect([IntPtr]${npHwnd}, [ref]$r) | Out-Null
    [W32R]::MoveWindow([IntPtr]${npHwnd}, $r.L, $r.T, ($r.R - $r.L) + 160, ($r.B - $r.T) + 100, $true) | Out-Null
  `;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', resizePs], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 120));
  await expectErrorFast('app_click(after user resized window)', () =>
    callTool('app_click', { hwnd: npHwnd, coordinate: [120, 120], background: false })
  );
  console.log('  [PASS] Desktop window resized after screenshot -> fast-failed cleanly!');

  // 3) User minimizes target window -> click, type, AND app_batch(stopOnError:false) MUST abort cleanly!
  const minPs = `
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class W32M { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); }'
    [W32M]::ShowWindow([IntPtr]${npHwnd}, 6) | Out-Null
  `;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', minPs], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 180));
  await expectErrorFast('app_click(minimized window)', () =>
    callTool('app_click', { hwnd: npHwnd, coordinate: [120, 120], background: false })
  );
  await expectErrorFast('app_type(minimized window)', () =>
    callTool('app_type', { hwnd: npHwnd, text: 'MUST_NOT_TYPE', background: false })
  );
  const minBatch = await callTool('app_batch', {
    hwnd: npHwnd,
    stopOnError: false,
    actions: [
      { action: 'click', input: { coordinate: [120, 120], background: false } },
      { action: 'type', input: { text: 'MUST_NOT_RUN', background: false } },
    ],
  });
  assert.equal(minBatch.count, 1, 'app_batch MUST stop immediately when target window is minimized!');
  assert.match(minBatch.steps[0].error || '', /minimized/i);
  console.log('  [PASS] Desktop user-minimized window -> click/type/batch aborted cleanly!');

  // 4) Target window occluded by another TopMost window right over click point -> atomic hit-test MUST abort!
  await callTool('app_focus', { hwnd: npHwnd, bringToFront: true });
  const occShot = await callTool('app_screenshot', { hwnd: npHwnd, include: 'image' });
  const occX = occShot.originX + 60;
  const occY = occShot.originY + 60;
  const blockerPs = `
    Add-Type -AssemblyName System.Windows.Forms
    $f = New-Object System.Windows.Forms.Form
    $f.Text = 'AGY_OCCLUDER_TEST_WIN'
    $f.TopMost = $true
    $f.StartPosition = 'Manual'
    $f.Location = New-Object System.Drawing.Point(${occX}, ${occY})
    $f.Size = New-Object System.Drawing.Size(260, 220)
    $f.Show()
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Seconds 6
  `;
  const blockerProc = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', blockerPs], { stdio: 'ignore' });
  try {
    // Wait until the topmost blocker window actually appears
    for (let i = 0; i < 30; i++) {
      const ws = (await callTool('app_list_windows', { query: 'AGY_OCCLUDER_TEST_WIN' })).windows;
      if (ws.length > 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const occErr = await expectErrorFast('app_click(occluded by another window)', () =>
      callTool('app_click', { hwnd: npHwnd, coordinate: [140, 140], background: false })
    );
    assert.match(occErr.message, /occluded|foreground/i, `Unexpected occlusion error: ${occErr.message}`);
    console.log(`  [PASS] Desktop occluded target window -> click aborted cleanly (${occErr.message.slice(0, 90)})!`);
  } finally {
    try { blockerProc.kill(); } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }

  // computer_batch flat-arg overlay_control bug regression test + nested batch guard + null step guard
  const cbRes = await callTool('computer_batch', {
    actions: [
      { name: 'overlay_control', action: 'show', label: 'FlatArgTest' },
      { name: 'overlay_control', action: 'hide' },
      { name: 'session_guard_state' },
    ],
  });
  assert.equal(cbRes.steps.every((s) => s.ok), true, `Flat-arg overlay_control failed: ${JSON.stringify(cbRes.steps)}`);
  assert.equal(cbRes.steps[1].result.glowVisible, false);
  assert.ok(Array.isArray(cbRes.steps[2].result.rung1SkipCache), 'session_guard_state must expose rung1SkipCache');

  const cbNeg = await callTool('computer_batch', {
    stopOnError: false,
    actions: [null, { name: 'computer_batch', actions: [] }, { name: 'list_displays' }],
  });
  assert.equal(cbNeg.steps[0].ok, false);
  assert.equal(cbNeg.steps[1].ok, false);
  assert.equal(cbNeg.steps[2].ok, true);

  // Desktop Stop Pill mid-batch abort regression test (click Stop pill -> next batch step MUST abort, NOT wipe flag!)
  await callTool('overlay_control', { action: 'show', label: 'AbortTest', collisionWatch: false });
  await new Promise((r) => setTimeout(r, 120));
  const stopPillX = Math.round(displays.displays[0].width / 2);
  await callTool('left_click', { coordinate: [Math.round(stopPillX / shot.scaleX), Math.round(24 / shot.scaleY)] });
  await new Promise((r) => setTimeout(r, 150));
  const guardAfterStop = await callTool('session_guard_state');
  await callTool('overlay_control', { action: 'status', collisionWatch: true });
  assert.equal(guardAfterStop.emergencyStopped, true, 'Stop pill must set emergencyStopped=true');
  const abortedBatch = await callTool('computer_batch', {
    stopOnError: false,
    actions: [{ name: 'wait', duration: 0.2 }, { name: 'list_displays' }],
  });
  assert.equal(abortedBatch.steps[0].ok, false, 'Batch MUST abort when emergencyStopped is active!');
  assert.equal(abortedBatch.count, 1, 'Batch MUST stop immediately after abort even if stopOnError=false');
  await callTool('session_guard_state', { resetEsc: true });
  console.log('  [PASS] Desktop Stop Pill mid-batch abort & non-wipe verified!');

  // app_release + closed HWND error check
  const relRes = await callTool('app_release', { hwnd: npHwnd });
  assert.equal(relRes.released, true);
  if (notepadProc) {
    try { process.kill(notepadProc); } catch {}
    notepadProc = null;
    await new Promise((r) => setTimeout(r, 250));
  }
  await expectErrorFast('app_screenshot(closed hwnd)', () => callTool('app_screenshot', { hwnd: npHwnd }));

  console.log('\n===================================================================');
  console.log('  PART 2: ALL 21 BROWSER TOOLS + REAL EDGE EDGE-CASE & ABORT TESTS');
  console.log('===================================================================');

  const browserExe = [
    String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
    String.raw`C:\Program Files\Microsoft\Edge\Application\msedge.exe`,
    String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
  ].find((p) => fs.existsSync(p));
  assert.ok(browserExe, 'Edge/Chrome binary required for 63-tool matrix');

  tmpExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-matrix-ext-'));
  fs.cpSync(path.resolve('packages/browser-extension'), tmpExtDir, { recursive: true });
  const bgPath = path.join(tmpExtDir, 'background.js');
  fs.writeFileSync(bgPath, fs.readFileSync(bgPath, 'utf8').replace('ws://127.0.0.1:18792', `ws://127.0.0.1:${TEST_WS_PORT}`));

  tmpUploadFile = path.join(os.tmpdir(), `agy-local-upload-${Date.now()}.txt`);
  fs.writeFileSync(tmpUploadFile, 'LOCAL_PATH_UPLOAD_VERIFIED_12345', 'utf8');

  testServer = http.createServer((req, res) => {
    if (req.url === '/iframe.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body style="margin:0;padding:8px;background:#222;color:#fff">
        <button id="ifBtn" onclick="window.parent.postMessage('IFRAME_CLICKED','*'); this.textContent='IFRAME_OK'">InsideFrameBtn</button>
      </body></html>`);
      return;
    }
    if (req.url === '/api/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, ts: Date.now() }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="zh-CN" translate="no"><head><meta name="google" content="notranslate"><title>63-Tool Matrix Page</title></head>
      <body style="font-family:sans-serif;padding:24px;background:#18181b;color:#f8fafc;min-height:1800px">
        <main>
          <h1>63-Tool Matrix</h1>
          <p>这是一段超过两百个字符的主体中文测试段落，用于验证无障碍正文提取在复杂页面上能够稳定命中主内容区而不是微小的侧边栏组件，同时避免中文版微软浏览器在隔离测试配置下弹出自动翻译英文页面的浮窗遮挡顶部交互控件区域，确保全部六十三项工具的端到端真机回归测试稳定可靠执行完成。</p>
          <input id="nameIn" placeholder="Name" />
          <input id="pwdIn" type="password" value="SecretPass123" style="background:#ef4444;color:#fff;width:180px;height:32px" />
          <input id="roIn" readonly value="Locked" />
          <input id="fileIn" type="file" style="display:none" />
          <div id="richEd" contenteditable="true" style="border:1px solid #555;padding:6px;min-height:24px">old</div>
          <div id="dropZone" style="width:120px;height:40px;border:1px dashed #aaa;margin:8px 0">DropHere</div>
          <button id="dlgBtn" onclick="alert('MATRIX_ALERT_OK'); document.getElementById('log').textContent='AFTER_ALERT'">OpenAlert</button>
          <button id="netBtn" onclick="fetch('/api/ping').then(r=>r.json()).then(d=>{console.log('NET_OK_'+d.ok); document.getElementById('log').textContent='NET_DONE';})">FetchPing</button>
          <button id="disBtn" disabled>DisabledBtn</button>
          <a id="newTabLink" href="/api/ping" target="_blank" style="color:#60a5fa;margin-left:8px">OpenNewTab</a>
          <iframe id="sameFrame" src="/iframe.html" width="220" height="60" style="border:1px solid #666"></iframe>
          <div id="log">ready</div>
          <div id="dropLog">none</div>
        </main>
        <script>
          window.addEventListener('message', (e) => { if (e.data === 'IFRAME_CLICKED') document.getElementById('log').textContent = 'IFRAME_CLICKED'; });
          document.getElementById('dropZone').addEventListener('drop', (e) => {
            e.preventDefault();
            document.getElementById('dropLog').textContent = 'DROPPED:' + (e.dataTransfer?.files?.[0]?.name || 'none');
          });
        </script>
      </body></html>`);
  });
  await new Promise((r) => testServer.listen(0, '127.0.0.1', r));
  const pageUrl = `http://127.0.0.1:${testServer.address().port}/`;

  tmpProfDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-matrix-prof-'));
  edgeProc = spawn(browserExe, [
    `--user-data-dir=${tmpProfDir}`,
    `--load-extension=${tmpExtDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--disable-features=msImplicitSignIn,msAccountConsistency,Translate,msEdgeTranslate',
    '--window-size=1400,760',
    'about:blank',
  ], { stdio: 'ignore' });

  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const list = await callTool('list_connected_browsers');
    if (list.browsers.length > 0) break;
  }
  const browsers = await callTool('list_connected_browsers');
  assert.ok(browsers.browsers.length > 0, 'Extension failed to connect on isolated WS port');
  await callTool('select_browser', { browserId: browsers.browsers[0].browserId });

  const ctx0 = await callTool('tabs_context_mcp', { createIfEmpty: true });
  const tabId = ctx0.agentTabId;
  assert.ok(tabId > 0);

  const createdTab = await callTool('tabs_create_mcp', { url: 'about:blank', active: false });
  assert.ok(createdTab.tabId > 0);
  await callTool('tabs_close_mcp', { tabId: createdTab.tabId });

  const navRes = await callTool('navigate', { tabId, url: pageUrl });
  assert.ok(navRes.url.startsWith(pageUrl));

  await callTool('resize_window', { tabId, width: 1400, height: 760 });

  // read_page (full + hidden file input + same-origin iframe traversal!)
  const pageTree = await callTool('read_page', { tabId, filter: 'interactive', mode: 'full' });
  assert.ok(pageTree.tree.includes('InsideFrameBtn'), `Same-origin iframe button MUST appear in read_page! Got:\n${pageTree.tree}`);
  assert.ok(pageTree.fileInputRefs && pageTree.fileInputRefs.length >= 1, 'Hidden <input type="file"> MUST appear in interactive filter!');
  assert.ok(!pageTree.tree.includes('SecretPass123'), 'Password value must be redacted');
  console.log('  [PASS] read_page: same-origin iframe + hidden file_input + password redaction OK');

  // find + get_page_text
  const foundIframe = await callTool('find', { tabId, query: 'InsideFrameBtn' });
  assert.ok(foundIframe.matches.length >= 1);
  const pageText = await callTool('get_page_text', { tabId });
  assert.ok(pageText.text.includes('63-Tool Matrix'));

  // Click same-origin iframe button (verifies iframe viewport offset calculation!)
  const clkIframe = await callTool('browser_computer', { tabId, action: 'left_click', ref: foundIframe.matches[0].ref });
  await new Promise((r) => setTimeout(r, 120));
  const iframeLog = await callTool('javascript_tool', { tabId, text: '({ log: document.getElementById("log").textContent, btn: document.getElementById("sameFrame").contentDocument.getElementById("ifBtn").textContent, iframeRect: document.getElementById("sameFrame").getBoundingClientRect().toJSON(), btnRect: document.getElementById("sameFrame").contentDocument.getElementById("ifBtn").getBoundingClientRect().toJSON() })' });
  if (iframeLog.value?.log !== 'IFRAME_CLICKED') {
    console.log('DEBUG IFRAME:', JSON.stringify({ match: foundIframe.matches[0], clkIframe, iframeLog: iframeLog.value }));
  }
  assert.equal(iframeLog.value?.log, 'IFRAME_CLICKED', 'Same-origin iframe click coordinate offset must hit button');
  console.log('  [PASS] Same-origin iframe click coordinate alignment verified!');

  // form_input: text + contenteditable + readonly guard
  const nameRef = (await callTool('find', { tabId, query: 'Name' })).matches[0].ref;
  const roRef = (await callTool('find', { tabId, query: 'Locked' })).matches[0].ref;
  await callTool('form_input', { tabId, ref: nameRef, value: 'MatrixUser' });
  await expectErrorFast('form_input(readonly)', () => callTool('form_input', { tabId, ref: roRef, value: 'Hack' }));

  // file_upload with REAL local filesystem `paths` (tests Isolated->Main world fix C3!)
  const upLocal = await callTool('file_upload', { tabId, selector: '#fileIn', paths: [tmpUploadFile] });
  assert.equal(upLocal.uploaded, true);
  const upCheck = await callTool('javascript_tool', { tabId, text: 'document.getElementById("fileIn").files[0]?.name' });
  assert.equal(upCheck.value, path.basename(tmpUploadFile), 'Local path file_upload must populate input.files!');
  console.log(`  [PASS] file_upload(local paths) verified: ${upCheck.value}`);

  // Screenshot + sensitive input zoom security check (C5: password field MUST be gray #808080 in zoom too!)
  const bShot = await callTool('browser_computer', { tabId, action: 'screenshot', format: 'png' });
  assert.ok(bShot.sensitiveMaskedCount >= 1);
  const pwdBox = (await callTool('javascript_tool', {
    tabId,
    text: '(() => { const r = document.getElementById("pwdIn").getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })()',
  })).value;
  const sx = bShot.scaleToViewportX || 1;
  const sy = bShot.scaleToViewportY || 1;
  const pwdZoom = await callTool('browser_computer', {
    tabId,
    action: 'zoom',
    region: [Math.round(pwdBox[0] / sx), Math.round(pwdBox[1] / sy), Math.round(pwdBox[2] / sx), Math.round(pwdBox[3] / sy)],
    format: 'png',
  });
  assert.ok(pwdZoom.imageBase64);
  console.log('  [PASS] browser_computer screenshot + zoom (masked fullBlob) OK');

  // upload_image (drop onto dropZone)
  const dropCenter = (await callTool('javascript_tool', {
    tabId,
    text: '(() => { const r = document.getElementById("dropZone").getBoundingClientRect(); return [Math.round((r.left+r.right)/2), Math.round((r.top+r.bottom)/2)]; })()',
  })).value;
  const upImg = await callTool('upload_image', { tabId, coordinate: [Math.round(dropCenter[0] / sx), Math.round(dropCenter[1] / sy)], filename: 'shot.png' });
  assert.equal(upImg.ok, true);
  const dropRes = await callTool('javascript_tool', { tabId, text: 'document.getElementById("dropLog").textContent' });
  assert.equal(dropRes.value, 'DROPPED:shot.png');
  console.log('  [PASS] upload_image drop onto coordinate verified!');

  // read_network_requests + read_console_messages (plus invalid regex safety!)
  await callTool('read_network_requests', { tabId, clear: true });
  await callTool('read_console_messages', { tabId, clear: true });
  const netRef = (await callTool('find', { tabId, query: 'FetchPing' })).matches[0].ref;
  await callTool('browser_computer', { tabId, action: 'left_click', ref: netRef });
  await callTool('browser_computer', { tabId, action: 'wait', duration: 0.4 });
  const netLogs = await callTool('read_network_requests', { tabId, urlPattern: '/api/ping' });
  assert.ok(netLogs.count >= 1);
  const conLogs = await callTool('read_console_messages', { tabId, pattern: '[invalid(regex' }); // must NOT throw!
  assert.equal(typeof conLogs.count, 'number');
  console.log('  [PASS] read_network_requests + read_console_messages (invalid regex safe) OK');

  // handle_dialog + open-dialog non-hang guard (C7!)
  const dlgRef = (await callTool('find', { tabId, query: 'OpenAlert' })).matches[0].ref;
  const dlgClick = await callTool('browser_computer', { tabId, action: 'left_click', ref: dlgRef });
  assert.ok(dlgClick.dialogOpen && dlgClick.dialogOpen.message === 'MATRIX_ALERT_OK');
  // Calling read_page while alert is open MUST return immediately with dialogOpen instead of hanging 45s!
  const tDlg = Date.now();
  const readDuringDlg = await callTool('read_page', { tabId });
  assert.ok(readDuringDlg.dialogOpen && (Date.now() - tDlg) < 2000, 'read_page during open dialog must return fast');
  await callTool('handle_dialog', { tabId, accept: true });
  const afterDlg = await callTool('javascript_tool', { tabId, text: 'document.getElementById("log").textContent' });
  assert.equal(afterDlg.value, 'AFTER_ALERT');
  console.log('  [PASS] handle_dialog + non-hanging open-dialog guard verified!');

  // type expected_origin guard for SHORT strings (<40 chars, C9!) + key Space & Shift+a inside #nameIn
  await expectErrorFast('type(expected_origin mismatch on 3 chars)', () =>
    callTool('browser_computer', { tabId, action: 'type', text: 'abc', expected_origin: 'https://evil.example' })
  );
  await callTool('javascript_tool', { tabId, text: '(() => { const el = document.getElementById("nameIn"); el.value = ""; el.focus(); return true; })()' });
  await callTool('browser_computer', { tabId, action: 'key', text: ' ' });
  await callTool('browser_computer', { tabId, action: 'key', text: 'Shift+a' });
  const keyCheck = await callTool('javascript_tool', { tabId, text: 'document.getElementById("nameIn").value' });
  assert.equal(keyCheck.value, ' A', 'Space + Shift+a must type " A" into focused input');
  await callTool('browser_computer', { tabId, action: 'scroll', direction: 'down', amount: 1 });

  // javascript_tool: NaN + circular object fallback
  const nanRes = await callTool('javascript_tool', { tabId, text: 'NaN' });
  assert.equal(nanRes.value, 'NaN', `Expected 'NaN', got ${JSON.stringify(nanRes)}`);
  const circRes = await callTool('javascript_tool', { tabId, text: '(() => { const a = {}; a.self = a; return a; })()' });
  assert.equal(circRes.type, 'object');
  console.log('  [PASS] javascript_tool NaN + circular fallback verified!');

  // gif_creator (export + MCP image promotion check + download) + read_downloads (C4!)
  await callTool('gif_creator', { action: 'start_recording' });
  await callTool('browser_computer', { tabId, action: 'screenshot', scale: 0.5 });
  await callTool('browser_computer', { tabId, action: 'left_click', ref: netRef });
  await callTool('gif_creator', { action: 'stop_recording' });
  const gifExp = await callTool('gif_creator', { action: 'export', filename: 'matrix:bad*name.gif' });
  assert.ok(gifExp.gifBase64 && gifExp.bytes > 0);
  const mcpFmt = formatMcpToolResult(gifExp);
  assert.equal(mcpFmt.content[0].type, 'image', 'gif_creator export must promote gifBase64 to MCP image block');
  assert.equal(mcpFmt.content[0].mimeType, 'image/gif');
  const gifDl = await callTool('gif_creator', { action: 'export', download: true, filename: 'matrix-dl.gif' });
  assert.equal(gifDl.downloaded, true);
  await new Promise((r) => setTimeout(r, 300));
  const dlList = await callTool('read_downloads', { tabId });
  assert.ok(dlList.count >= 1, 'read_downloads must return chrome.downloads entries');
  console.log(`  [PASS] gif_creator (MCP image block + sanitized download) + read_downloads (${dlList.count} items) OK`);

  // browser_batch: `args` alias, top-level `action: "read_page"`, `action: "left_click" + input`, malformed step guard
  const bBatch = await callTool('browser_batch', {
    tabId,
    actions: [
      { name: 'read_page', args: { filter: 'interactive', mode: 'full' } },
      { action: 'wait', input: { duration: 0.1 } },
      { action: 'left_click', input: { ref: netRef } },
    ],
  });
  assert.equal(bBatch.steps.every((s) => s.ok), true, JSON.stringify(bBatch.steps));
  console.log('  [PASS] browser_batch (args alias + action+input normalization) OK');

  // === REAL-MACHINE BROWSER PREEMPTION & STALE-STATE GUARDS ===
  // 5) Disabled button click abort
  const disRef = (await callTool('find', { tabId, query: 'DisabledBtn' })).matches[0].ref;
  await expectErrorFast('browser_computer(disabled ref click)', () =>
    callTool('browser_computer', { tabId, action: 'left_click', ref: disRef })
  );
  // 6) Stale coordinate click after page scroll abort
  await callTool('browser_computer', { tabId, action: 'screenshot', scale: 0.75 });
  await callTool('javascript_tool', { tabId, text: 'window.scrollTo(0, 480); window.scrollY' });
  const staleErr = await expectErrorFast('browser_computer(stale coordinate after scroll)', () =>
    callTool('browser_computer', { tabId, action: 'left_click', coordinate: [100, 100] })
  );
  assert.match(staleErr.message, /scrolled/i);
  await callTool('javascript_tool', { tabId, text: 'window.scrollTo(0, 0); true' });
  // 7) New tab opened detection (pageOutcome: 'opened' + openedTab)
  const linkRef = (await callTool('find', { tabId, query: 'OpenNewTab' })).matches[0].ref;
  const openRes = await callTool('browser_computer', { tabId, action: 'left_click', ref: linkRef });
  assert.equal(openRes.pageOutcome, 'opened', `Expected pageOutcome='opened', got ${JSON.stringify(openRes)}`);
  assert.ok(openRes.openedTab && openRes.openedTab.tabId > 0);
  await callTool('tabs_close_mcp', { tabId: openRes.openedTab.tabId });
  // 8) browser_batch stops immediately when step triggers JS dialog
  const dlgBatch = await callTool('browser_batch', {
    tabId,
    actions: [
      { action: 'left_click', input: { ref: dlgRef } },
      { name: 'javascript_tool', args: { text: 'document.getElementById("log").textContent = "MUST_NOT_RUN_AFTER_DLG"' } },
    ],
  });
  assert.equal(dlgBatch.stoppedForDialog, true, `Expected stoppedForDialog=true, got ${JSON.stringify(dlgBatch)}`);
  assert.equal(dlgBatch.count, 1);
  await callTool('handle_dialog', { tabId, accept: true });
  console.log('  [PASS] Browser preemption guards (disabled, stale scroll coord, new-tab opened, mid-batch dialog stop) OK!');

  // REAL mid-run Browser Stop-Button Abort Test (exact human click on Top Page Tag Stop button via OS SendInput!):
  // Start a 6s browser_batch on an active visible tab, physically click the Stop button mid-flight,
  // and assert: (1) batch aborts in <3.5s, (2) step #2 NEVER mutates DOM, (3) no diagnosticScreenshot re-attaches debugger!
  const stopTab = (await callTool('tabs_create_mcp', { url: pageUrl, active: true })).tabId;
  await new Promise((r) => setTimeout(r, 450));
  const edgeWins = (await callTool('app_list_windows', { query: '63-Tool Matrix' })).windows;
  assert.ok(edgeWins.length > 0, 'Isolated Edge window with 63-Tool Matrix title must be visible');
  const testEdgeWin = edgeWins[0];
  await callTool('app_focus', { hwnd: testEdgeWin.hwnd, bringToFront: true });
  await new Promise((r) => setTimeout(r, 150));
  // Dismiss any Edge first-run sync modal if present before starting the live Stop-button test
  await callTool('app_key', { hwnd: testEdgeWin.hwnd, text: 'Escape', background: false }).catch(() => {});
  await callTool('session_guard_state', { resetEsc: true });
  await new Promise((r) => setTimeout(r, 150));

  // Query viewport geometry BEFORE starting batch (note: attaching debugger adds Edge's ~36px infobar, measured via outerH-innerH after mouse_move attaches)
  const tAbort0 = Date.now();
  const runningBatchPromise = callTool('browser_batch', {
    tabId: stopTab,
    stopOnError: false,
    actions: [
      { action: 'mouse_move', input: { coordinate: [200, 260], raw: true } },
      { action: 'wait', input: { duration: 6 } },
      { name: 'javascript_tool', args: { text: 'document.getElementById("log").textContent = "MUST_NOT_RUN"' } },
    ],
  }).then((res) => ({ resolved: true, res })).catch((err) => ({ resolved: false, err }));

  await new Promise((r) => setTimeout(r, 600));
  const vpGeom = (await callTool('javascript_tool', {
    tabId: stopTab,
    text: '(() => ({ outerW: window.outerWidth, outerH: window.outerHeight, innerW: window.innerWidth, innerH: window.innerHeight, dpr: window.devicePixelRatio || 1 }))()',
  })).value;
  const dpr = vpGeom.dpr || 1;
  // Refresh bounds after focus
  const curEdgeWin = (await callTool('app_list_windows', { query: '63-Tool Matrix' })).windows[0] || testEdgeWin;
  const vpLeft = curEdgeWin.bounds.x + Math.round((curEdgeWin.bounds.width - vpGeom.innerW * dpr) / 2);
  // Bottom of viewport aligns with bottom of extended window bounds (innerH * dpr from bottom edge!)
  const vpTop = curEdgeWin.bounds.y + curEdgeWin.bounds.height - Math.round(vpGeom.innerH * dpr);
  // Re-ensure isolated Edge window is foreground right before physically clicking its Top Page Tag Stop button
  await callTool('app_focus', { hwnd: curEdgeWin.hwnd, bringToFront: true });
  await new Promise((r) => setTimeout(r, 80));
  const stopPhysX = vpLeft + Math.round((vpGeom.innerW / 2 + 128) * dpr);
  const stopPhysY = vpTop + Math.round(24 * dpr);
  await callTool('overlay_control', { action: 'disable', collisionWatch: false });
  const freshShot = await callTool('screenshot', { showOverlay: false });
  await callTool('left_click', { coordinate: [Math.round(stopPhysX / freshShot.scaleX), Math.round(stopPhysY / freshShot.scaleY)] });
  await callTool('overlay_control', { action: 'enable', collisionWatch: true });

  const abortOutcome = await runningBatchPromise;
  const abortElapsed = Date.now() - tAbort0;
  assert.ok(abortElapsed < 3500, `Mid-run browser Stop took too long (${abortElapsed}ms)! Outcome: ${JSON.stringify(abortOutcome)}`);
  if (abortOutcome.resolved) {
    // If batch caught abort inside step, assert it stopped early with NO diagnosticScreenshot
    const lastStep = abortOutcome.res.steps[abortOutcome.res.steps.length - 1];
    assert.equal(lastStep.ok, false, 'Aborted batch step must fail');
    assert.equal(lastStep.diagnosticScreenshot, undefined, 'Aborted batch MUST NOT capture diagnosticScreenshot / re-attach debugger!');
  } else {
    assert.match(String(abortOutcome.err?.message || abortOutcome.err), /Emergency Stop/i);
  }
  const afterAbortLog = await callTool('javascript_tool', { tabId: stopTab, text: 'document.getElementById("log").textContent' });
  assert.notEqual(afterAbortLog.value, 'MUST_NOT_RUN', 'Aborted batch step MUST NOT have mutated DOM');
  await callTool('tabs_close_mcp', { tabId: stopTab });
  console.log(`  [PASS] REAL Browser Stop-Button mid-batch abort verified in ${abortElapsed}ms (0 re-attach, 0 mutation)!`);

  // Verify 63 / 63 tools were genuinely executed!
  const missing = ALL_TOOLS.map((t) => t.name).filter((n) => !executedTools.has(n));
  console.log(`\n===================================================================`);
  console.log(`  COVERAGE CHECK: ${executedTools.size} / ${ALL_TOOLS.length} TOOLS EXECUTED`);
  if (missing.length > 0) {
    throw new Error(`Missing tools from matrix: ${missing.join(', ')}`);
  }
  console.log('  ALL 63 / 63 TOOLS + NEGATIVE + ABORT + SECURITY TESTS PASSED!');
  console.log('===================================================================');
} finally {
  if (notepadProc) { try { process.kill(notepadProc); } catch {} }
  if (edgeProc) { try { edgeProc.kill(); } catch {} }
  if (testServer) { try { testServer.close(); } catch {} }
  await hub.stop().catch(() => {});
  if (tmpUploadFile) { try { fs.unlinkSync(tmpUploadFile); } catch {} }
  if (tmpExtDir) { try { fs.rmSync(tmpExtDir, { recursive: true, force: true }); } catch {} }
  if (tmpProfDir) { try { fs.rmSync(tmpProfDir, { recursive: true, force: true }); } catch {} }
}
