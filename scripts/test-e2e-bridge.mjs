import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import readline from 'node:readline';
import { OpenComputerUseClient } from '../packages/mcp-bridge/src/client-sdk.mjs';

const TEST_WS_PORT = 19792;
const TEST_HTTP_PORT = 19793;

// 1. Validate browser extension manifest & syntax of all JS files
console.log('=== 1. Validating Browser Extension Files ===');
const extRoot = path.resolve('packages/browser-extension');
const manifest = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.ok(manifest.permissions.includes('debugger'));
assert.ok(!manifest.permissions.includes('identity'), 'Extension must NOT require identity/login');
assert.ok(!manifest.externally_connectable, 'Extension must NOT couple to claude.ai');

for (const rel of ['background.js', 'popup.js', 'content/accessibility-tree.js', 'content/visual-indicator.js']) {
  execFileSync(process.execPath, ['--check', path.join(extRoot, rel)]);
  console.log(`  syntax OK: ${rel}`);
}
for (const icon of ['icons/icon-16.png', 'icons/icon-48.png', 'icons/icon-128.png']) {
  assert.ok(fs.existsSync(path.join(extRoot, icon)), `Missing ${icon}`);
}

// 2. Start Bridge Daemon on isolated test ports
console.log('\n=== 2. Starting Bridge Daemon ===');
const daemon = spawn(process.execPath, [
  'packages/mcp-bridge/src/server.mjs',
  '--daemon',
  '--ws-port', String(TEST_WS_PORT),
  '--http-port', String(TEST_HTTP_PORT),
], { stdio: ['ignore', 'pipe', 'pipe'] });

await new Promise((resolve, reject) => {
  let out = '';
  const timer = setTimeout(() => reject(new Error('Daemon start timeout')), 5000);
  daemon.stdout.on('data', (d) => {
    out += d.toString();
    if (out.includes('Daemon running')) {
      clearTimeout(timer);
      resolve();
    }
  });
  daemon.stderr.on('data', (d) => process.stderr.write(d));
});
console.log('  Daemon started OK.');

try {
  // 3. Test REST SDK + MCP Streamable HTTP + Desktop Tools
  console.log('\n=== 3. Testing REST SDK & Desktop Batch via HTTP ===');
  const client = new OpenComputerUseClient({ baseUrl: `http://127.0.0.1:${TEST_HTTP_PORT}` });
  const health = await client.health();
  assert.equal(health.ok, true);
  assert.equal(health.hostingWs, true);

  const toolsList = await client.listTools();
  assert.ok(toolsList.count >= 50, `Expected >= 50 tools, got ${toolsList.count}`);
  console.log(`  Exposed unified tools: ${toolsList.count}`);

  const batchRes = await client.call('computer_batch', {
    steps: [
      { action: 'list_displays' },
      { action: 'screenshot', input: { maxWidth: 1024, format: 'jpeg', quality: 80 } },
      { action: 'zoom', input: { region: [50, 50, 250, 200] } },
    ],
  });
  assert.equal(batchRes.count, 3);
  assert.equal(batchRes.steps.every((s) => s.ok), true);
  assert.ok(batchRes.steps[1].result.imageBase64.length > 5000);
  assert.ok(batchRes.steps[2].result.imageBase64.length > 500);
  console.log('  computer_batch (list_displays + screenshot + zoom) PASSED.');

  // 4. Test Streamable HTTP MCP endpoint (/mcp)
  console.log('\n=== 4. Testing Streamable HTTP MCP (/mcp) ===');
  const mcpInit = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }),
  }).then((r) => r.json());
  assert.equal(mcpInit.result.serverInfo.name, 'open-computer-use');

  const mcpCall = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'screenshot', arguments: { maxWidth: 800 } },
    }),
  }).then((r) => r.json());
  assert.equal(mcpCall.result.content[0].type, 'image');
  assert.equal(mcpCall.result.content[0].mimeType, 'image/jpeg');
  console.log('  MCP Streamable HTTP native image content block PASSED.');

  // 5. Test RFC-6455 WebSocket Bridge with Node 22 native WebSocket client (including >100KB payload!)
  console.log('\n=== 5. Testing Login-Free WebSocket Bridge (with >120KB Screenshot Frame) ===');
  const fakeImg = 'A'.repeat(130000);
  const ws = new WebSocket(`ws://127.0.0.1:${TEST_WS_PORT}`);
  await new Promise((resolve, reject) => {
    ws.onopen = () => {
      ws.send(JSON.stringify({
        type: 'hello',
        extensionVersion: '0.1.0',
        userAgent: 'TestChrome/130',
        tabsCount: 3,
        activeTabId: 42,
      }));
      resolve();
    };
    ws.onerror = reject;
  });

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'tool_call') {
      if (msg.tool === 'browser_computer' && msg.params.action === 'screenshot') {
        ws.send(JSON.stringify({
          type: 'tool_result',
          id: msg.id,
          ok: true,
          result: { tabId: 42, imageBase64: fakeImg, mimeType: 'image/jpeg', imageWidth: 1280, imageHeight: 720 },
        }));
      } else {
        ws.send(JSON.stringify({
          type: 'tool_result',
          id: msg.id,
          ok: true,
          result: { echoedTool: msg.tool, params: msg.params },
        }));
      }
    }
  };

  await new Promise((r) => setTimeout(r, 100));
  const browsers = await client.call('list_connected_browsers');
  assert.equal(browsers.browsers.length, 1);
  assert.equal(browsers.browsers[0].extensionVersion, '0.1.0');

  const bShot = await client.call('browser_computer', { action: 'screenshot' });
  assert.equal(bShot.imageBase64.length, 130000);
  console.log('  Large 130KB WebSocket screenshot round-trip PASSED.');

  // 6. Test MCP stdio client running in transparent proxy mode while daemon owns port 19792!
  console.log('\n=== 6. Testing MCP stdio Server (Multi-Client Proxy Mode) ===');
  const stdioProc = spawn(process.execPath, [
    'packages/mcp-bridge/src/server.mjs',
    '--stdio',
    '--ws-port', String(TEST_WS_PORT),
    '--http-port', String(TEST_HTTP_PORT),
  ], { stdio: ['pipe', 'pipe', 'pipe'] });

  const rl = readline.createInterface({ input: stdioProc.stdout });
  const rpcCall = (req) => new Promise((resolve) => {
    rl.once('line', (line) => resolve(JSON.parse(line)));
    stdioProc.stdin.write(JSON.stringify(req) + '\n');
  });

  const initResp = await rpcCall({ jsonrpc: '2.0', id: 10, method: 'initialize', params: {} });
  assert.equal(initResp.result.serverInfo.name, 'open-computer-use');

  const listResp = await rpcCall({ jsonrpc: '2.0', id: 11, method: 'tools/list', params: {} });
  assert.ok(listResp.result.tools.length >= 50);

  // Call browser tool through stdio MCP -> transparently proxied to daemon -> WS browser extension!
  const proxyCall = await rpcCall({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: { name: 'read_page', arguments: { filter: 'interactive' } },
  });
  const parsedProxy = JSON.parse(proxyCall.result.content[0].text);
  assert.equal(parsedProxy.echoedTool, 'read_page');
  console.log('  MCP stdio transparent proxy to WebSocket browser extension PASSED.');

  stdioProc.kill();
  ws.close();
} finally {
  daemon.kill();
}

console.log('\nALL END-TO-END TESTS PASSED!');
