// Comprehensive E2E Verification Suite for Antigravity Computer Use v2.0 (1:1 Claude Parity)
// Tests BOTH Desktop Native Engine + Real Microsoft Edge MV3 Extension on isolated ports (zero interference).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { DesktopEngine } from '../packages/desktop-mcp/src/desktop-engine.mjs';
import { AntigravityComputerUseClient } from '../packages/mcp-bridge/src/client-sdk.mjs';

const TEST_WS_PORT = 19892;
const TEST_HTTP_PORT = 19893;

console.log('==============================================================');
console.log('  1. DESKTOP NATIVE ENGINE — CLAUDE PARITY VERIFICATION');
console.log('==============================================================');

const engine = new DesktopEngine();
await engine.start();
try {
  // 1.1 Token-budget scaling + dynamic scale=0.5 with frame-locked coordinates
  const fullShot = await engine.call('screenshot', { format: 'jpeg' });
  const halfShot = await engine.call('screenshot', { format: 'jpeg', scale: 0.5 });
  assert.equal(halfShot.frameWidth, fullShot.frameWidth, 'scale=0.5 MUST preserve reference frameWidth');
  assert.equal(halfShot.frameHeight, fullShot.frameHeight, 'scale=0.5 MUST preserve reference frameHeight');
  assert.ok(halfShot.imageWidth <= Math.ceil(fullShot.imageWidth * 0.5) + 1, 'scale=0.5 imageWidth must be ~half');
  assert.ok(halfShot.imageBase64.length < fullShot.imageBase64.length * 0.65, 'scale=0.5 should drastically reduce payload');
  console.log(`  [PASS] Token-budget + scale=0.5: full=${fullShot.imageWidth}x${fullShot.imageHeight} (${fullShot.imageBase64.length} b64) -> half=${halfShot.imageWidth}x${halfShot.imageHeight} (${halfShot.imageBase64.length} b64), locked frame=${halfShot.frameWidth}x${halfShot.frameHeight}`);

  // 1.2 Hardware InputGuardHooks & Session Guard State
  const guard = await engine.call('session_guard_state', { resetEsc: true });
  assert.equal(typeof guard.screenLocked, 'boolean');
  assert.equal(typeof guard.foregroundElevated, 'boolean');
  assert.equal(typeof guard.userActivelyTyping, 'boolean');
  assert.equal(guard.emergencyStopped, false);
  console.log(`  [PASS] session_guard_state: screenLocked=${guard.screenLocked}, fgElevated=${guard.foregroundElevated}, typing=${guard.userActivelyTyping}`);

  // 1.3 Smart early-exit wait (64x40 luma polling)
  const wRes = await engine.call('wait', { duration: 1.0, smart: true });
  assert.equal(typeof wRes.earlyExit, 'boolean');
  assert.ok(wRes.waitedMs >= 100);
  console.log(`  [PASS] smart wait(1.0s): waitedMs=${wRes.waitedMs}, earlyExit=${wRes.earlyExit}`);

  // 1.4 Installed + Running Apps enumeration (AUMIDs + Registry App Paths)
  const apps = await engine.call('list_apps', { includeInstalled: true });
  assert.ok(Array.isArray(apps.apps), 'running apps array required');
  assert.ok(Array.isArray(apps.installed) && apps.installed.length > 0, 'installed AUMID/AppPath apps should be discovered');
  console.log(`  [PASS] list_apps: running=${apps.apps.length}, installed=${apps.installed.length}`);

  // 1.5 computer_batch with Claude `actions` + coordinate frame lock
  const batchRes = await engine.runBatch([
    { action: 'screenshot', input: { scale: 0.5 } },
    { action: 'zoom', input: { region: [40, 40, 200, 160] } },
    { action: 'session_guard_state', input: {} },
  ], { appScoped: false });
  assert.equal(batchRes.count, 3);
  assert.equal(batchRes.steps.every((s) => s.ok), true);
  console.log(`  [PASS] computer_batch (actions + frame lock + live zoom): 3/3 steps OK`);

  // 1.6 App-scoped zero-image tree mode (`include: "tree"`), `app_menu(list)`, `app_batch` short names, `app_release`
  const wins = await engine.call('app_list_windows');
  const target = wins.windows.find((w) => !w.isMinimized && w.bounds.width > 300) || wins.windows[0];
  assert.ok(target, 'Need at least one visible window');
  const treeOnly = await engine.call('app_screenshot', { hwnd: target.hwnd, include: 'tree' });
  assert.equal(treeOnly.imageBase64, undefined, 'include="tree" MUST NOT return imageBase64 (zero vision tokens!)');
  assert.ok(Array.isArray(treeOnly.elements), 'include="tree" MUST return UIA elements');
  console.log(`  [PASS] app_screenshot(include="tree"): 0 image bytes, ${treeOnly.elements.length} UIA elements (framework=${treeOnly.framework})`);

  const appBatch = await engine.runBatch([
    { action: 'screenshot', input: { include: 'tree' } },
    { action: 'ax_find', input: { maxResults: 5 } },
  ], { appScoped: true, hwnd: target.hwnd });
  assert.equal(appBatch.steps.every((s) => s.ok), true, JSON.stringify(appBatch.steps));
  console.log(`  [PASS] app_batch (Claude short action names: screenshot + ax_find): 2/2 steps OK`);

  const rel = await engine.call('app_release', { hwnd: target.hwnd });
  assert.equal(rel.released, true);
  console.log(`  [PASS] app_release: released=${rel.released}`);
} finally {
  await engine.stop();
}

console.log('\n==============================================================');
console.log('  2. REAL EDGE EXTENSION v2.0 — CLAUDE PARITY VERIFICATION');
console.log('==============================================================');

const browserExe = [
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
  String.raw`C:\Program Files\Microsoft\Edge\Application\msedge.exe`,
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
].find((p) => fs.existsSync(p));

if (!browserExe) {
  console.log('No Edge/Chrome binary found, skipping live browser parity test.');
  process.exit(0);
}

// Create isolated extension copy pointing at TEST_WS_PORT so we never disturb live bridge port 18792
const tmpExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ext-v2-'));
fs.cpSync(path.resolve('packages/browser-extension'), tmpExtDir, { recursive: true });
const bgPath = path.join(tmpExtDir, 'background.js');
fs.writeFileSync(bgPath, fs.readFileSync(bgPath, 'utf8').replace('ws://127.0.0.1:18792', `ws://127.0.0.1:${TEST_WS_PORT}`));

const testServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html>
  <html>
    <head><title>Antigravity Claude-Parity Test</title></head>
    <body style="font-family:sans-serif;padding:24px;background:#141413;color:#f8fafc;">
      <h1>Claude Parity Live Page</h1>
      <label for="userInput">Username</label>
      <input id="userInput" data-testid="user-field" placeholder="Type name" />
      <label for="pwdInput">Password</label>
      <input id="pwdInput" type="password" value="TopSecret999" />
      <label for="fileIn">Upload</label>
      <input id="fileIn" type="file" />
      <div id="slotHost"></div>
      <button id="goBtn" onclick="document.getElementById('status').textContent = 'DONE:' + document.getElementById('userInput').value + ':' + (document.getElementById('fileIn').files[0]?.name || 'none'); console.log('PARITY_CLICK_OK');">Run Action</button>
      <div id="status">idle</div>
      <script>
        const host = document.getElementById('slotHost');
        const sr = host.attachShadow({ mode: 'open' });
        sr.innerHTML = '<div><slot></slot></div>';
        const btn = document.createElement('button');
        btn.id = 'slottedBtn';
        btn.textContent = 'Slotted LightDOM Button';
        host.appendChild(btn);
      </script>
    </body>
  </html>`);
});
await new Promise((r) => testServer.listen(0, '127.0.0.1', r));
const testUrl = `http://127.0.0.1:${testServer.address().port}/`;

const daemon = spawn(process.execPath, [
  'packages/mcp-bridge/src/server.mjs', '--daemon',
  '--ws-port', String(TEST_WS_PORT),
  '--http-port', String(TEST_HTTP_PORT),
], { stdio: ['ignore', 'pipe', 'pipe'] });

await new Promise((resolve, reject) => {
  let out = '';
  const timer = setTimeout(() => reject(new Error('Daemon start timeout')), 5000);
  daemon.stdout.on('data', (d) => { out += d.toString(); if (out.includes('Daemon running')) { clearTimeout(timer); resolve(); } });
  daemon.stderr.on('data', (d) => process.stderr.write(d));
});

const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-edge-prof-'));
const browser = spawn(browserExe, [
  `--user-data-dir=${tmpProfile}`,
  `--load-extension=${tmpExtDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--window-size=1280,800',
  'about:blank',
], { stdio: 'ignore' });

const client = new AntigravityComputerUseClient({ baseUrl: `http://127.0.0.1:${TEST_HTTP_PORT}` });

try {
  let connected = null;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const b = await client.call('list_connected_browsers');
    if (b.browsers.length > 0 && b.browsers[0].extensionVersion) { connected = b.browsers[0]; break; }
  }
  assert.ok(connected, 'Extension v2.0 did not connect within 10s');
  assert.equal(connected.extensionVersion, '2.0.0');
  console.log(`  [PASS] Extension v${connected.extensionVersion} connected on isolated WS port ${TEST_WS_PORT}`);

  // 2.1 Orange Antigravity Tab Group (Claude parity)
  const ctx = await client.call('tabs_context_mcp', { createIfEmpty: true });
  const grp = ctx.groups.find((g) => g.id === ctx.agentGroupId);
  assert.equal(grp?.color, 'orange', `Expected orange tab group, got ${grp?.color}`);
  console.log(`  [PASS] Isolated Tab Group created: title="${grp.title}", color="${grp.color}", bgActive=${ctx.agentTabs[0]?.active}`);

  // 2.2 Navigate + Shadow DOM <slot> expansion + sensitive password redaction
  await client.call('navigate', { url: testUrl });
  const tree = await client.call('read_page', { filter: 'interactive', mode: 'full' });
  assert.ok(tree.tree.includes('Slotted LightDOM Button'), 'Shadow DOM <slot> assigned node MUST be traversed');
  assert.ok(!tree.tree.includes('TopSecret999'), 'Password value MUST be redacted');
  console.log(`  [PASS] read_page: Shadow <slot> traversal + password redaction OK`);

  // 2.3 find by data-testid attribute (Claude parity)
  const foundByTestId = await client.call('find', { query: 'user-field' });
  assert.ok(foundByTestId.matches.length >= 1, 'find MUST match data-testid');
  console.log(`  [PASS] find(data-testid="user-field"): matched ${foundByTestId.matches[0].ref}`);

  // 2.4 Screenshot token-budget + scale=0.5 + sensitive #808080 masking + locked reference frame
  const bFull = await client.call('browser_computer', { action: 'screenshot' });
  const bHalf = await client.call('browser_computer', { action: 'screenshot', scale: 0.5 });
  assert.equal(bHalf.frameWidth, bFull.frameWidth);
  assert.equal(bHalf.frameHeight, bFull.frameHeight);
  assert.ok(bHalf.imageWidth <= Math.ceil(bFull.imageWidth * 0.5) + 1);
  assert.ok((bFull.sensitiveMaskedCount || 0) >= 1, 'Password input should be masked with #808080 in screenshot');
  console.log(`  [PASS] Browser screenshot: scale=0.5 (${bHalf.imageWidth}x${bHalf.imageHeight}, locked ${bHalf.frameWidth}x${bHalf.frameHeight}), sensitiveMaskedCount=${bFull.sensitiveMaskedCount}`);

  // 2.5 Base64 DataTransfer file_upload
  const upRes = await client.call('file_upload', {
    selector: '#fileIn',
    files: [{ name: 'hello-parity.txt', mimeType: 'text/plain', data: Buffer.from('hello claude parity').toString('base64') }],
  });
  assert.equal(upRes.ok, true);
  console.log(`  [PASS] file_upload(base64 DataTransfer): attached hello-parity.txt`);

  // 2.6 GIF89a recording + real animated GIF export!
  await client.call('gif_creator', { action: 'start_recording' });
  const btnRef = (await client.call('find', { query: 'Run Action' })).matches[0].ref;
  const batch = await client.call('browser_batch', {
    actions: [
      { name: 'form_input', input: { ref: foundByTestId.matches[0].ref, value: 'ClaudeAligned' } },
      { name: 'browser_computer', input: { action: 'screenshot' } },
      { name: 'browser_computer', input: { action: 'left_click', ref: btnRef } },
      { name: 'browser_computer', input: { action: 'screenshot' } },
    ],
  });
  assert.equal(batch.steps.every((s) => s.ok), true, JSON.stringify(batch.steps));
  await client.call('gif_creator', { action: 'stop_recording' });
  const gifOut = await client.call('gif_creator', { action: 'export', filename: 'parity-test.gif' });
  assert.equal(gifOut.mimeType, 'image/gif');
  assert.ok(gifOut.gifBase64 && Buffer.from(gifOut.gifBase64, 'base64').subarray(0, 6).toString('ascii') === 'GIF89a', 'Export MUST be real GIF89a binary!');
  console.log(`  [PASS] browser_batch(actions) + gif_creator real GIF89a export: ${gifOut.frameCount} frames, ${gifOut.byteLength} bytes, header="GIF89a"`);

  // 2.7 javascript_tool REPL mode (bare expression + top-level await WITHOUT return!)
  const jsBare = await client.call('javascript_tool', { text: 'document.getElementById("status").textContent' });
  assert.equal(jsBare.value, 'DONE:ClaudeAligned:hello-parity.txt');
  const jsAwait = await client.call('javascript_tool', { text: 'await Promise.resolve(21 * 2)' });
  assert.equal(jsAwait.value, 42);
  console.log(`  [PASS] javascript_tool(replMode): bare expr="${jsBare.value}", top-level await=${jsAwait.value}`);

  // 2.8 On-demand Runtime domain console replay verification
  const logs = await client.call('read_console_messages', { pattern: 'PARITY_CLICK_OK' });
  assert.ok(logs.count >= 1, `Expected PARITY_CLICK_OK console log via on-demand Runtime domain, got ${JSON.stringify(logs)}`);
  console.log(`  [PASS] read_console_messages (on-demand Runtime domain): captured ${logs.count} matching log`);

  // 2.9 browser_batch error diagnostic screenshot auto-attachment!
  const errBatch = await client.call('browser_batch', {
    actions: [
      { name: 'browser_computer', input: { action: 'left_click', ref: 'ref_999999' } },
    ],
  });
  assert.equal(errBatch.steps[0].ok, false);
  assert.ok(errBatch.steps[0].diagnosticScreenshot?.imageBase64?.length > 1000, 'Failed batch step MUST attach diagnosticScreenshot');
  console.log(`  [PASS] browser_batch failure diagnosticScreenshot auto-attached (${errBatch.steps[0].diagnosticScreenshot.imageBase64.length} b64 chars)`);

  console.log('\n==============================================================');
  console.log('  ALL CLAUDE-PARITY E2E VERIFICATIONS 100% PASSED!');
  console.log('==============================================================');
} finally {
  try { browser.kill(); } catch {}
  daemon.kill();
  testServer.close();
  setTimeout(() => {
    try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(tmpExtDir, { recursive: true, force: true }); } catch {}
  }, 1000);
}
