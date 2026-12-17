import fs from 'node:fs';
import path from 'node:path';

/**
 * Read-only deep analyzer for Claude Browser Extension (MV3) + Edge/Chrome NativeMessagingHosts.
 * Inspects: manifest permissions, chrome.debugger lifecycle (attach/idle-20s detach/on-demand domains),
 * Windows 16x16 screencast keepalive, flipMute, silent AudioContext, token-budget resize,
 * cursor-motion Web Animations API, accessibility-tree <slot>/ShadowDOM, and all 20 tool schemas.
 */

function findExtensionDir() {
  const roots = [
    path.join(process.env.LOCALAPPDATA || '', String.raw`Microsoft\Edge\User Data\Default\Extensions\fcoeoabgfenejglbffodgkkbkcdhcgfn`),
    path.join(process.env.LOCALAPPDATA || '', String.raw`Google\Chrome\User Data\Default\Extensions\fcoeoabgfenejglbffodgkkbkcdhcgfn`),
  ];
  for (const r of roots) {
    if (fs.existsSync(r)) {
      const vers = fs.readdirSync(r).filter((d) => fs.statSync(path.join(r, d)).isDirectory()).sort().reverse();
      if (vers.length) return path.join(r, vers[0]);
    }
  }
  throw new Error('Claude Browser Extension not found in Edge or Chrome default profile.');
}

const extDir = process.argv[2] || findExtensionDir();
const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
console.log(`=== Claude Extension ${manifest.version} (${extDir}) ===`);
console.log('Permissions:', manifest.permissions.join(', '));
console.log('Content Scripts:', manifest.content_scripts.map((c) => `${c.run_at} all_frames=${!!c.all_frames} -> ${c.js.join(',')}`));

const assetsDir = path.join(extDir, 'assets');
const assetFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
const findAsset = (prefix) => {
  const f = assetFiles.find((n) => n.startsWith(prefix));
  return f ? fs.readFileSync(path.join(assetsDir, f), 'utf8') : '';
};

const execJs = findAsset('ShortcutExecutionService-');
const visJs = findAsset('agent-visual-indicator.js-');
const axJs = findAsset('accessibility-tree.js-');
const curJs = fs.existsSync(path.join(extDir, 'src/cursor-motion.iife.js'))
  ? fs.readFileSync(path.join(extDir, 'src/cursor-motion.iife.js'), 'utf8')
  : '';

console.log('\n=== 1. Debugger Lifecycle & CDP Methods ===');
const cdpMethods = [...new Set([...execJs.matchAll(/["']((?:DOM|Input|Page|Runtime|Network|Emulation|Accessibility|Target|Browser|CSS)\.[a-zA-Z]+)["']/g)].map((m) => m[1]))].sort();
console.log(`CDP Methods (${cdpMethods.length}):`, cdpMethods.join(', '));
console.log('Has idle-20s detach:', execJs.includes('idle-20s'));
console.log('Has focusEmulatedTabs + flipMute:', execJs.includes('focusEmulatedTabs') && execJs.includes('unmuteAfterFocusEmulation'));
console.log('Has Windows 16x16 screencast keepalive:', execJs.includes('maxWidth:16,maxHeight:16,everyNthFrame:30'));
console.log('Has clip-scale captureScreenshot:', execJs.includes('captureScreenshotClipScale'));
console.log('Has MAX_BASE64_CHARS adaptive JPEG:', execJs.includes('MAX_BASE64_CHARS=1398100'));
console.log('Has replMode in javascript_tool:', execJs.includes('replMode:'));

console.log('\n=== 2. Visual Indicator & Background Keep-Alive ===');
console.log('Closed Shadow DOM:', visJs.includes('attachShadow({mode:"closed"})'));
console.log('Silent AudioContext keepalive:', visJs.includes('createConstantSource'));
console.log('5s Heartbeat self-heal:', visJs.includes('STATIC_INDICATOR_HEARTBEAT'));
console.log('Web Animations API cursor:', curJs.includes('.animate('));

console.log('\n=== 3. Accessibility Tree Capabilities ===');
console.log('Shadow DOM + <slot> flatten:', axJs.includes('assignedNodes({flatten:!0})'));
console.log('Native checkVisibility:', axJs.includes('checkVisibility'));
console.log('Sensitive field redaction:', axJs.includes('redactMaskedFields') && axJs.includes('webkitTextSecurity'));

console.log('\n=== 4. Registered Browser Tools ===');
const toolRe = /name:\s*["']([a-z0-9_]+)["']\s*,\s*(?:title:\s*["'][^"']*["']\s*,\s*)?description:\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|`([^`]*)`)/g;
const seen = new Set();
for (const m of execJs.matchAll(toolRe)) {
  if (!seen.has(m[1]) && (m[2] || m[3] || m[4] || '').length > 20) {
    seen.add(m[1]);
    console.log(`  - ${m[1]}`);
  }
}
