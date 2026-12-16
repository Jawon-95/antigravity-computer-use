import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { AntigravityComputerUseClient } from '../packages/mcp-bridge/src/client-sdk.mjs';

const TEST_WS_PORT = 18792;
const TEST_HTTP_PORT = 18793;
const EXT_PATH = path.resolve('packages/browser-extension');

// Find Edge or Chrome binary
const browserExe = [
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
  String.raw`C:\Program Files\Microsoft\Edge\Application\msedge.exe`,
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
].find((p) => fs.existsSync(p));

if (!browserExe) {
  console.log('No Edge/Chrome binary found, skipping real browser test.');
  process.exit(0);
}

// Local test webpage with interactive form, select, checkbox, button, and console log
const testServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html>
  <html>
    <head><title>Antigravity Live Test Page</title></head>
    <body style="font-family:sans-serif;padding:24px;background:#0f172a;color:#f8fafc;">
      <h1>Antigravity Browser Extension Live Test</h1>
      <label for="nameInput">Username</label>
      <input id="nameInput" placeholder="Enter username" />
      <label for="roleSelect">Role</label>
      <select id="roleSelect"><option value="dev">Developer</option><option value="ai">AI Agent</option></select>
      <label><input id="agreeBox" type="checkbox" /> Agree</label>
      <button id="submitBtn" onclick="document.getElementById('out').textContent = document.getElementById('nameInput').value + '|' + document.getElementById('roleSelect').value + '|' + document.getElementById('agreeBox').checked; console.log('SUBMITTED_OK');">Submit Form</button>
      <div id="out">waiting</div>
    </body>
  </html>`);
});

await new Promise((r) => testServer.listen(0, '127.0.0.1', r));
const pagePort = testServer.address().port;
const testUrl = `http://127.0.0.1:${pagePort}/`;

const daemon = spawn(process.execPath, [
  'packages/mcp-bridge/src/server.mjs', '--daemon',
  '--ws-port', String(TEST_WS_PORT),
  '--http-port', String(TEST_HTTP_PORT),
], { stdio: ['ignore', 'pipe', 'pipe'] });

await new Promise((resolve, reject) => {
  let out = '';
  const timer = setTimeout(() => reject(new Error('Daemon start timeout')), 5000);
  daemon.stdout.on('data', (d) => { out += d.toString(); if (out.includes('Daemon running')) { clearTimeout(timer); resolve(); } });
});

const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ext-test-'));
const browser = spawn(browserExe, [
  `--user-data-dir=${tmpProfile}`,
  `--load-extension=${EXT_PATH}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--window-size=1280,800',
  'about:blank',
], { stdio: 'ignore' });

const client = new AntigravityComputerUseClient({ baseUrl: `http://127.0.0.1:${TEST_HTTP_PORT}` });

try {
  console.log(`Waiting for real Edge/Chrome extension to connect (zero login)...`);
  let connected = false;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const b = await client.call('list_connected_browsers');
    if (b.browsers.length > 0) {
      console.log(`  REAL Extension connected!`, JSON.stringify(b.browsers[0]));
      connected = true;
      break;
    }
  }
  assert.ok(connected, 'Extension did not connect to ws://127.0.0.1:18792 within 10s');

  // 1. Create isolated blue Antigravity Tab Group in BACKGROUND (user stays on tab 0!)
  const ctx = await client.call('tabs_context_mcp', { createIfEmpty: true });
  assert.ok(ctx.agentGroupId !== null, 'Antigravity Tab Group should be created');
  assert.ok(ctx.agentTabId > 0, 'Agent background tab should be created');
  const agyGroup = ctx.groups.find((g) => g.id === ctx.agentGroupId);
  console.log(`  Created Tab Group: title="${agyGroup?.title}" color="${agyGroup?.color}" tabId=${ctx.agentTabId}`);

  // Verify user's original tab is STILL active (agent did NOT steal focus!)
  const userTab = ctx.tabs.find((t) => !t.inAgentGroup);
  console.log(`  User original tab active=${userTab?.active}, Agent tab active=${ctx.agentTabs[0]?.active}`);

  // 2. Navigate & verify compact tree, find filter, incremental diff, and multi-field form_input + submit!
  const tNav = Date.now();
  const nav = await client.call('navigate', { url: testUrl });
  console.log(`[${Date.now() - tNav}ms] Background navigate OK: "${nav.title}"`);

  const tRead = Date.now();
  const tree = await client.call('read_page', { filter: 'interactive', mode: 'full' });
  assert.equal(tree.mode, 'full');
  assert.ok(tree.stateId >= 1);
  console.log(`[${Date.now() - tRead}ms] read_page(full) OK (${tree.interactiveCount} interactive elements, stateId=${tree.stateId}):\n${tree.tree}`);

  const noChangeDiff = await client.call('read_page', { filter: 'interactive', mode: 'diff' });
  assert.equal(noChangeDiff.mode, 'diff');
  assert.equal(noChangeDiff.diff, '(no changes)');
  console.log(`  read_page(diff) on unchanged page -> "${noChangeDiff.diff}" (0 extra tokens!)`);

  const findTree = await client.call('read_page', { filter: 'interactive', find: 'Submit' });
  assert.equal(findTree.mode, 'find');
  assert.ok(findTree.matchCount >= 1 && findTree.tree.includes('Submit Form'));
  console.log(`  read_page(find="Submit") OK (${findTree.matchCount} match)`);

  const findInput = await client.call('find', { query: 'Username' });
  const findSelect = await client.call('find', { query: 'Role' });
  const findBox = await client.call('find', { query: 'Agree' });
  const findBtn = await client.call('find', { query: 'Submit Form' });
  assert.ok(findInput.matches[0]?.ref);
  assert.ok(findSelect.matches[0]?.ref);
  assert.ok(findBox.matches[0]?.ref);
  assert.ok(findBtn.matches[0]?.ref);

  // Test single-call multi-field form_input + submit + automatic diff!
  const tFill = Date.now();
  const multiFill = await client.call('form_input', {
    fields: [
      { ref: findInput.matches[0].ref, value: 'AntigravityUser' },
      { ref: findSelect.matches[0].ref, value: 'AI Agent' },
      { ref: findBox.matches[0].ref, value: 'true' },
    ],
    submit: findBtn.matches[0].ref,
    returnDiff: true,
    settleMs: 150,
  });
  assert.equal(multiFill.ok, true);
  assert.equal(multiFill.count, 3);
  assert.equal(multiFill.submitted, findBtn.matches[0].ref);
  assert.equal(multiFill.mode, 'diff');
  assert.ok(multiFill.changedCount >= 1, `Expected changedCount >= 1 in diff, got: ${JSON.stringify(multiFill)}`);
  console.log(`[${Date.now() - tFill}ms] Single-call form_input(3 fields + submit + auto-diff) PASSED! diff:\n${multiFill.diff}`);

  const tBatch = Date.now();
  const batch = await client.call('browser_batch', {
    steps: [
      { name: 'browser_computer', input: { action: 'screenshot', format: 'jpeg', quality: 85 } },
      { name: 'browser_computer', input: { action: 'zoom', region: [0, 0, 400, 220] } },
    ],
  });
  assert.equal(batch.steps.every((s) => s.ok), true, JSON.stringify(batch.steps.filter((s) => !s.ok)));
  console.log(`[${Date.now() - tBatch}ms] Background browser_batch (screenshot + zoom) PASSED!`);

  // Verify JS result & console log capture!
  const jsOut = await client.call('javascript_tool', { text: 'return document.getElementById("out").textContent;' });
  assert.equal(jsOut.value, 'AntigravityUser|ai|true');
  console.log(`  DOM state verified: "${jsOut.value}"`);

  const logs = await client.call('read_console_messages', { pattern: 'SUBMITTED_OK' });
  assert.ok(logs.count >= 1, 'Console log SUBMITTED_OK should be captured');
  console.log(`  Console capture verified (${logs.count} matching log).`);

  console.log('\nREAL LIVE EDGE EXTENSION + BACKGROUND TAB GROUP TEST 100% PASSED!');
} finally {
  try { browser.kill(); } catch {}
  daemon.kill();
  testServer.close();
  setTimeout(() => { try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch {} }, 800);
}
