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

// 1. Inspect how Claude Extension handles background-tab captureScreenshot, tabGroups, file_upload, cursor motion
const execJs = fs.readFileSync(path.join(EXT_DIR, 'assets/ShortcutExecutionService-BHjf32Os.js'), 'utf8');

console.log('=== 1. Extension Page.captureScreenshot patterns ===');
for (const m of [...execJs.matchAll(/.{0,140}captureScreenshot.{0,180}/g)].slice(0, 8)) {
  console.log(' ', m[0].replace(/\s+/g, ' '));
}

console.log('\n=== 2. Extension tabGroups / createIfEmpty patterns ===');
for (const m of [...execJs.matchAll(/.{0,100}(?:createIfEmpty|tabGroups\.update|tabs\.group|setFocusEmulationEnabled).{0,140}/g)].slice(0, 12)) {
  console.log(' ', m[0].replace(/\s+/g, ' '));
}

console.log('\n=== 3. Extension file_upload / DOM.setFileInputFiles patterns ===');
for (const m of [...execJs.matchAll(/.{0,100}(?:file_upload|setFileInputFiles|DOM\.getDocument|DOM\.describeNode).{0,140}/g)].slice(0, 8)) {
  console.log(' ', m[0].replace(/\s+/g, ' '));
}

console.log('\n=== 4. Extension visual cursor & glow colors/timings ===');
const visJs = fs.readFileSync(path.join(EXT_DIR, 'assets/agent-visual-indicator.js-ueRM4h54.js'), 'utf8');
for (const m of [...visJs.matchAll(/.{0,80}(?:glow-border|phantom-cursor|cubic-bezier|rgba\(217|#[a-fA-F0-9]{6}|HIDE_FOR_TOOL_USE).{0,100}/g)].slice(0, 14)) {
  console.log(' ', m[0].replace(/\s+/g, ' '));
}

// 2. Inspect Claude Desktop overlay/glow/cursor/capture design
const asar = readAsarHeader(ASAR_PATH);
const desktopChunk = getAsarFile(asar, '.vite/build/index.chunk-CwKgdJE2.js');
console.log('\n=== 5. Desktop overlay / border / cursor / wgc / capture patterns ===');
for (const m of [...desktopChunk.matchAll(/.{0,90}(?:border|overlay|cursor|glow|affinity|wgc|printWindow|screenshot|maxPixels|1568|1092|app_ax_find|element_index).{0,110}/gi)].slice(0, 18)) {
  console.log(' ', m[0].replace(/\s+/g, ' '));
}

// Check which files in app.asar mention computerUseOverlay / border / glow
const allFiles = [];
(function walk(node, prefix = '') {
  if (node.files) {
    for (const [k, v] of Object.entries(node.files)) {
      const p = prefix ? `${prefix}/${k}` : k;
      if (v.files) walk(v, p);
      else allFiles.push({ path: p, size: v.size });
    }
  }
})(asar.header);

const overlayFiles = allFiles.filter(f => /overlay|border|cursor|computerUse|cu-/i.test(f.path));
console.log('\n=== 6. Desktop files matching overlay/border/cursor/computerUse ===');
for (const f of overlayFiles.slice(0, 25)) console.log(`  ${f.size}\t${f.path}`);

fs.closeSync(asar.fd);
