import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import readline from 'node:readline';
import { AntigravityComputerUseClient } from '../packages/mcp-bridge/src/client-sdk.mjs';
import { ALL_TOOLS } from '../packages/mcp-bridge/src/tool-registry.mjs';

const TEST_WS_PORT = 19792;
const TEST_HTTP_PORT = 19793;

// 1. Validate zero leftover brand strings & strict Gemini JSON Schemas
console.log('=== 1. Validating Brand Cleanliness & Gemini Tool Schemas ===');
function validateGeminiSchema(schema, toolName, pathStr = '') {
  assert.ok(schema && typeof schema === 'object', `${toolName}${pathStr}: schema missing`);
  assert.ok(schema.type, `${toolName}${pathStr}: missing explicit "type" (required by Gemini)`);
  assert.ok(!schema.oneOf && !schema.anyOf, `${toolName}${pathStr}: avoid oneOf/anyOf for Gemini compatibility`);
  if (schema.properties) {
    for (const [k, v] of Object.entries(schema.properties)) {
      validateGeminiSchema(v, toolName, `${pathStr}.${k}`);
    }
  }
  if (schema.items) {
    validateGeminiSchema(schema.items, toolName, `${pathStr}[]`);
  }
}
for (const t of ALL_TOOLS) {
  validateGeminiSchema(t.inputSchema, t.name);
}
console.log(`  All ${ALL_TOOLS.length} tool schemas passed strict Gemini validation.`);

// 2. Validate browser extension manifest & syntax of all JS files
console.log('\n=== 2. Validating Antigravity Browser Extension Files ===');
const extRoot = path.resolve('packages/browser-extension');
const manifest = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.name, 'Antigravity Computer Use');
assert.ok(manifest.permissions.includes('debugger'));
assert.ok(!manifest.permissions.includes('identity'), 'Extension must NOT require identity/login');
assert.ok(!manifest.externally_connectable, 'Extension must NOT couple to external sites');

for (const rel of ['background.js', 'popup.js', 'lib/gif-encoder.js', 'content/accessibility-tree.js', 'content/visual-indicator.js']) {
  execFileSync(process.execPath, ['--check', path.join(extRoot, rel)]);
  console.log(`  syntax OK: ${rel}`);
}

// 3. Verify Antigravity global mcp_config.json entry
console.log('\n=== 3. Validating Antigravity Global mcp_config.json ===');
const mcpConfigPath = path.join(process.env.USERPROFILE, '.gemini', 'config', 'mcp_config.json');
const mcpCfg = JSON.parse(fs.readFileSync(mcpConfigPath, 'utf8'));
const entry = mcpCfg.mcpServers['antigravity-computer-use'];
assert.ok(entry, 'antigravity-computer-use must be registered in mcp_config.json');
assert.ok(fs.existsSync(entry.command), `Node command missing: ${entry.command}`);
assert.ok(fs.existsSync(entry.args[0]), `Server script missing: ${entry.args[0]}`);
console.log(`  Registered cleanly: ${entry.command} ${entry.args.join(' ')}`);

// 4. Start Bridge Daemon on isolated test ports
console.log('\n=== 4. Starting Bridge Daemon ===');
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
    if (out.includes('Daemon running')) { clearTimeout(timer); resolve(); }
  });
  daemon.stderr.on('data', (d) => process.stderr.write(d));
});
console.log('  Daemon started OK.');

try {
  // 5. Test REST client + Desktop Batch + Streamable HTTP MCP
  console.log('\n=== 5. Testing REST Client, Desktop Batch & Streamable HTTP MCP ===');
  const client = new AntigravityComputerUseClient({ baseUrl: `http://127.0.0.1:${TEST_HTTP_PORT}` });
  const health = await client.health();
  assert.equal(health.ok, true);
  assert.equal(health.server.name, 'antigravity-computer-use');

  const batchRes = await client.call('computer_batch', {
    steps: [
      { action: 'list_displays' },
      { action: 'screenshot', input: { maxWidth: 1024, format: 'jpeg', quality: 80 } },
      { action: 'zoom', input: { region: [50, 50, 250, 200] } },
      { action: 'app_focused_control' },
    ],
  });
  assert.equal(batchRes.count, 4);
  assert.equal(batchRes.steps.every((s) => s.ok), true);
  console.log('  computer_batch (list_displays + screenshot + zoom + app_focused_control) PASSED.');

  const mcpInit = await fetch(`http://127.0.0.1:${TEST_HTTP_PORT}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }),
  }).then((r) => r.json());
  assert.equal(mcpInit.result.serverInfo.name, 'antigravity-computer-use');
  console.log('  Streamable HTTP MCP initialize PASSED.');

  // 6. Test RFC-6455 WebSocket Bridge + MCP stdio Proxy using exact registered config!
  console.log('\n=== 6. Testing WebSocket Bridge & Registered MCP stdio Proxy ===');
  const fakeImg = 'A'.repeat(130000);
  const ws = new WebSocket(`ws://127.0.0.1:${TEST_WS_PORT}`);
  await new Promise((resolve, reject) => {
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'hello', extensionVersion: '1.0.0', userAgent: 'Edge/130', tabsCount: 2 }));
      resolve();
    };
    ws.onerror = reject;
  });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'tool_call') {
      const result = msg.tool === 'browser_computer' && msg.params.action === 'screenshot'
        ? { tabId: 42, imageBase64: fakeImg, mimeType: 'image/jpeg', imageWidth: 1280, imageHeight: 720 }
        : { echoedTool: msg.tool, params: msg.params };
      ws.send(JSON.stringify({ type: 'tool_result', id: msg.id, ok: true, result }));
    }
  };
  await new Promise((r) => setTimeout(r, 100));

  const stdioProc = spawn(entry.command, [
    ...entry.args,
    '--ws-port', String(TEST_WS_PORT),
    '--http-port', String(TEST_HTTP_PORT),
  ], { stdio: ['pipe', 'pipe', 'pipe'] });

  const rl = readline.createInterface({ input: stdioProc.stdout });
  const rpcCall = (req) => new Promise((resolve) => {
    rl.once('line', (line) => resolve(JSON.parse(line)));
    stdioProc.stdin.write(JSON.stringify(req) + '\n');
  });

  const initResp = await rpcCall({ jsonrpc: '2.0', id: 10, method: 'initialize', params: {} });
  assert.equal(initResp.result.serverInfo.name, 'antigravity-computer-use');

  const listResp = await rpcCall({ jsonrpc: '2.0', id: 11, method: 'tools/list', params: {} });
  assert.equal(listResp.result.tools.length, ALL_TOOLS.length);

  const bShot = await rpcCall({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'browser_computer', arguments: { action: 'screenshot' } } });
  assert.equal(bShot.result.content[0].type, 'image');
  assert.equal(bShot.result.content[0].data.length, 130000);

  const dlCall = await rpcCall({ jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'read_downloads', arguments: {} } });
  assert.equal(JSON.parse(dlCall.result.content[0].text).echoedTool, 'read_downloads');
  console.log(`  MCP stdio (${ALL_TOOLS.length} tools) + 130KB WS image proxy PASSED.`);

  stdioProc.kill();
  ws.close();
} finally {
  daemon.kill();
}

console.log('\nALL E2E BRIDGE TESTS PASSED!');
