// One-command, idempotent installer & updater for Antigravity Computer Use v2.0
// Usage:
//   npm run setup                  (fresh install or update using prebuilt Windows x64 Rust N-API addon)
//   npm run setup -- --rebuild-rust (force rebuild antigravity-native-binding.node from Rust source)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildRustNativeAddon, getRustAddonPath } from '../packages/desktop-mcp/scripts/build-native.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const rebuildRust = process.argv.includes('--rebuild-rust') || process.argv.includes('--force');

function toForwardSlash(p) {
  return path.resolve(p).replace(/\\/g, '/');
}

function assertEnv() {
  if (process.platform !== 'win32') {
    throw new Error(`Unsupported platform '${process.platform}'. Antigravity Computer Use currently targets Windows 10/11 x64.`);
  }
  const major = Number(process.versions.node.split('.')[0] || 0);
  if (major < 18) {
    throw new Error(`Node.js 18+ is required (found v${process.versions.node}).`);
  }
  if (process.arch !== 'x64') {
    console.warn(`[warn] Detected arch '${process.arch}'. Prebuilt native addon targets x64; pass --rebuild-rust to compile for ${process.arch}.`);
  }
}

function ensureNativeAddon() {
  const addonPath = buildRustNativeAddon({ force: rebuildRust });
  if (!fs.existsSync(addonPath)) {
    throw new Error(`Native addon missing at ${addonPath}`);
  }
  const mod = require(addonPath);
  if (typeof mod.callCommand !== 'function') {
    throw new Error(`Loaded native addon at ${addonPath} is invalid (missing callCommand export)`);
  }
  const initInfo = typeof mod.initNative === 'function' ? mod.initNative() : null;
  const ping = JSON.parse(mod.callCommand('ping', '{}'));
  if (!ping?.pong && !ping?.ok) {
    throw new Error(`Native addon ping failed: ${JSON.stringify(ping)}`);
  }
  if (typeof mod.shutdownNative === 'function') mod.shutdownNative();
  return { addonPath, version: initInfo?.version || ping.version || '2.0.0' };
}

function registerMcpConfig(configPath, serverEntry) {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  let cfg = { mcpServers: {} };
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, 'utf8').trim();
    if (raw) {
      cfg = JSON.parse(raw);
    }
  }
  if (!cfg || typeof cfg !== 'object') cfg = {};
  if (!cfg.mcpServers || typeof cfg.mcpServers !== 'object') cfg.mcpServers = {};
  const existed = Boolean(cfg.mcpServers['antigravity-computer-use']);
  cfg.mcpServers['antigravity-computer-use'] = serverEntry;
  fs.writeFileSync(configPath, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
  return existed ? 'updated' : 'installed';
}

function installGlobalSkill() {
  const src = path.join(repoRoot, '.agents', 'skills', 'antigravity-computer-use', 'SKILL.md');
  if (!fs.existsSync(src)) return null;
  const dstDir = path.join(os.homedir(), '.gemini', 'config', 'skills', 'antigravity-computer-use');
  const dst = path.join(dstDir, 'SKILL.md');
  fs.mkdirSync(dstDir, { recursive: true });
  fs.copyFileSync(src, dst);
  return dst;
}

try {
  console.log('=== Antigravity Computer Use v2.0 Setup / Update ===');
  assertEnv();

  const { addonPath, version } = ensureNativeAddon();
  console.log(`[1/3] Native Rust N-API engine ready (v${version}): ${addonPath}`);

  const serverEntry = {
    command: toForwardSlash(process.execPath),
    args: [
      toForwardSlash(path.join(repoRoot, 'packages', 'mcp-bridge', 'src', 'server.mjs')),
      '--stdio',
    ],
  };

  const primaryCfg = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  const status1 = registerMcpConfig(primaryCfg, serverEntry);
  console.log(`[2/3] MCP server ${status1} in: ${primaryCfg}`);

  const ideDir = path.join(os.homedir(), '.gemini', 'antigravity-ide');
  if (fs.existsSync(ideDir)) {
    const ideCfg = path.join(ideDir, 'mcp_config.json');
    const status2 = registerMcpConfig(ideCfg, serverEntry);
    console.log(`      Also ${status2} in Antigravity IDE config: ${ideCfg}`);
  }

  const skillDst = installGlobalSkill();
  if (skillDst) {
    console.log(`[3/3] Global skill synced to: ${skillDst}`);
  } else {
    console.log('[3/3] Global skill skipped (SKILL.md not found)');
  }

  const extDir = path.join(repoRoot, 'packages', 'browser-extension');
  console.log('\n=== Setup Complete! Final 2 Manual Steps ===');
  console.log(`1. Browser Extension (Edge/Chrome -> edge://extensions or chrome://extensions):`);
  console.log(`   - New install: Enable Developer mode -> "Load unpacked" -> select:`);
  console.log(`     ${extDir}`);
  console.log(`   - Updating:    Click the Reload button on "Antigravity Computer Use" (and refresh open target tabs).`);
  console.log('2. Restart Antigravity once so it loads the latest native engine & MCP bridge.');
  console.log(`   (Optional verification: run \`npm test\` in ${repoRoot})`);
} catch (err) {
  console.error(`[setup failed] ${err?.message || err}`);
  process.exit(1);
}
