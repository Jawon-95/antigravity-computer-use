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

console.log('=== DESKTOP: Tool definitions in index.chunk-CwKgdJE2.js ===');
const chunk1 = getAsarFile(asar, '.vite/build/index.chunk-CwKgdJE2.js');
// Find tool names / descriptions near left_click_drag or request_access
const toolMatches = [...chunk1.matchAll(/name:\s*["'`]([a-z0-9_-]{3,40})["'`]\s*,\s*(?:title|description)/g)];
const uniqTools = [...new Set(toolMatches.map(m => m[1]))];
console.log('Matched tool names in CwKgdJE2:', uniqTools);

// Check action enums
const actionMatches = [...chunk1.matchAll(/["'`](left_click|right_click|middle_click|double_click|triple_click|left_click_drag|mouse_move|left_mouse_down|left_mouse_up|screenshot|cursor_position|key|hold_key|type|scroll|wait|zoom|request_access|open_application|read_screen|list_granted_applications|switch_display)["'`]/g)];
console.log('Action tokens in CwKgdJE2:', [...new Set(actionMatches.map(m => m[1]))]);

// Check ChZLEha3 tool names related to computer use
const chunk2 = getAsarFile(asar, '.vite/build/index.chunk-ChZLEha3.js');
const toolMatches2 = [...chunk2.matchAll(/name:\s*["'`]([a-z0-9_-]{3,45})["'`]\s*,\s*description:\s*["'`][^"'`]{10,120}/g)];
console.log('\nSample tool names in ChZLEha3:');
const seen = new Set();
for (const m of toolMatches2) {
  if (!seen.has(m[1]) && /click|screen|mouse|key|type|scroll|zoom|wait|window|app|computer|access|display|drag|cursor|tab|read|browser|file/i.test(m[0])) {
    seen.add(m[1]);
    console.log(' ', m[0].slice(0, 140));
  }
}

// Also check coordinate scaling constants in CwKgdJE2
const scaleHits = [...chunk1.matchAll(/.{0,60}(?:1280|1366|1440|1568|1092|scaleFactor|imageWidth|displayWidth|coordinate|jpeg|webp|quality).{0,60}/gi)];
console.log(`\nCoordinate/Image hits in CwKgdJE2 (${scaleHits.length} total, showing first 15):`);
for (const h of scaleHits.slice(0, 15)) {
  console.log(' ', h[0].replace(/\s+/g, ' '));
}

fs.closeSync(asar.fd);

console.log('\n=== BROWSER EXTENSION: Tool definitions & Native Messaging in service-worker ===');
const sw = fs.readFileSync(path.join(EXT_DIR, 'assets/service-worker.ts-BXodBueK.js'), 'utf8');
const extTools = [...sw.matchAll(/case\s*["'`]([a-z0-9_]{3,40})["'`]\s*:/g)].map(m => m[1]);
console.log('Switch cases in service-worker:', [...new Set(extTools)].filter(x =>
  /tab|read|find|form|computer|nav|js|javascript|console|network|gif|upload|shortcut|resize|window|page|zoom|scroll|click|type|key|screen|ping|tool|mcp|switch/i.test(x)
));

const nmHits = [...sw.matchAll(/com\.anthropic\.[a-z0-9_.-]+/gi)];
console.log('Native host names:', [...new Set(nmHits.map(m => m[0]))]);

const cdpHits = [...sw.matchAll(/["'`]((?:Input|Page|DOM|Runtime|Accessibility|Network|Console|Emulation|Target|Log|Overlay)\.[a-zA-Z]+)["'`]/g)];
console.log('CDP commands used in extension:', [...new Set(cdpHits.map(m => m[1]))].sort());
