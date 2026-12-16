import fs from 'node:fs';
import path from 'node:path';

const ASAR_PATH = String.raw`C:\Program Files\WindowsApps\Claude_19.28495.1.0_x64__pzs8sxrjxfjjc\app\resources\app.asar`;
const EXT_DIR = String.raw`C:\Users\Jawon\AppData\Local\Microsoft\Edge\User Data\Default\Extensions\fcoeoabgfenejglbffodgkkbkcdhcgfn\1.0.112_0`;

function readAsarHeader(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  const headerBuf = Buffer.alloc(16);
  fs.readSync(fd, headerBuf, 0, 16, 0);
  const headerSize = headerBuf.readUInt32LE(4);
  const jsonLen = headerBuf.readUInt32LE(12);
  const jsonBuf = Buffer.alloc(jsonLen);
  fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
  return { fd, header: JSON.parse(jsonBuf.toString('utf8')), baseOffset: 8 + headerSize };
}

function getAsarFile(asar, relPath) {
  const parts = relPath.split('/');
  let cur = asar.header;
  for (const p of parts) {
    if (!cur.files || !cur.files[p]) return null;
    cur = cur.files[p];
  }
  if (cur.unpacked) return null;
  const buf = Buffer.alloc(cur.size);
  fs.readSync(asar.fd, buf, 0, cur.size, asar.baseOffset + Number(cur.offset));
  return buf.toString('utf8');
}

const asar = readAsarHeader(ASAR_PATH);
const cw = getAsarFile(asar, '.vite/build/index.chunk-CwKgdJE2.js');

console.log('=== 1. ALL Desktop Computer-Use Tools & Descriptions in CwKgdJE2 ===');
const toolRe = /name:\s*["'`]([a-z0-9_]+)["'`]\s*,\s*(?:title:\s*["'`][^"'`]*["'`]\s*,\s*)?description:\s*(?:["'`]([^"'`]{5,220})["'`]|`([^`]{5,220})`)/g;
const seenTools = new Set();
for (const m of cw.matchAll(toolRe)) {
  if (!seenTools.has(m[1])) {
    seenTools.add(m[1]);
    console.log(`  - ${m[1]}: ${(m[2] || m[3] || '').replace(/\s+/g, ' ').slice(0, 160)}`);
  }
}

console.log('\n=== 2. Desktop Safety/Smoothness Mechanisms (collision, pixelCompare, phantom cursor, focus, quiet launch, hide apps) ===');
for (const kw of ['pixelCompare', 'CollisionWatch', 'PhantomCursor', 'SetSystemPointerHidden', 'cuHideApps', 'cuAppDispatchMsg', 'cuAppDispatchUia', 'cuAppMenu', 'cuEscapePressed', 'cuAppFileDialogsAt', 'cuAppQuietLaunch', 'WDA_']) {
  const hits = [...cw.matchAll(new RegExp(`.{0,70}${kw}.{0,110}`, 'gi'))];
  if (hits.length) {
    console.log(`  [${kw}] (${hits.length} hits): ${hits[0][0].replace(/\s+/g, ' ')}`);
  }
}

console.log('\n=== 3. Desktop Teach/Watch/Overlay Windows ===');
for (const f of ['.vite/build/computerUseTeach.js', '.vite/build/computerUseWatchRecord.js']) {
  const txt = getAsarFile(asar, f);
  if (txt) console.log(`  ${f}: ${txt.slice(0, 350).replace(/\s+/g, ' ')}`);
}

// Check ALL browser extension features & visual indicator modes
console.log('\n=== 4. Browser Extension Visual Indicator & Page Tag & Tab Ask & Cursor Motion ===');
const vis = fs.readFileSync(path.join(EXT_DIR, 'assets/agent-visual-indicator.js-ueRM4h54.js'), 'utf8');
const visMsgs = [...new Set([...vis.matchAll(/case\s*["'`]([A-Z0-9_]+)["'`]/g)].map(m => m[1]))];
console.log('  Visual indicator message cases:', visMsgs);
const curJs = fs.readFileSync(path.join(EXT_DIR, 'src/cursor-motion.iife.js'), 'utf8');
console.log('  Cursor motion full structure (1.8KB summary):');
console.log('  ', curJs.slice(0, 700).replace(/\s+/g, ' '));

console.log('\n=== 5. Browser Extension Accessibility Tree Features (ShadowDOM / iframes / roles / depth / filtering) ===');
const ax = fs.readFileSync(path.join(EXT_DIR, 'assets/accessibility-tree.js-CJXZbGu5.js'), 'utf8');
const axKeywords = [...new Set([...ax.matchAll(/shadowRoot|contentDocument|iframe|aria-[a-z]+|scrollIntoView|getBoundingClientRect|WeakRef|ref_|interactive|all|filter|depth|max_chars|scrollable|editable|clickable/gi)].map(m => m[0]))];
console.log('  AXTree capabilities:', axKeywords.sort());

console.log('\n=== 6. Browser Extension Tool Schemas & Edge Cases in ShortcutExecutionService ===');
const exec = fs.readFileSync(path.join(EXT_DIR, 'assets/ShortcutExecutionService-BHjf32Os.js'), 'utf8');
const cdpExtra = [...new Set([...exec.matchAll(/["'`]((?:DOM|Input|Page|Runtime|Network|Emulation|Accessibility|Target|Fetch|Browser|CSS)\.[a-zA-Z]+)["'`]/g)].map(m => m[1]))].sort();
console.log('  CDP methods in executor:', cdpExtra);
const gifHits = [...exec.matchAll(/.{0,60}(?:gif_creator|start_recording|stop_recording|export|download|filename|frameDelay|quality).{0,80}/g)].slice(0, 8);
for (const g of gifHits) console.log('  GIF:', g[0].replace(/\s+/g, ' '));

fs.closeSync(asar.fd);
