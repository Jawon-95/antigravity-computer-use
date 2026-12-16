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

function walkAsar(node, prefix = '') {
  const out = [];
  if (node.files) {
    for (const [k, v] of Object.entries(node.files)) {
      const p = prefix ? `${prefix}/${k}` : k;
      if (v.files) out.push(...walkAsar(v, p));
      else out.push({ path: p, size: v.size, unpacked: !!v.unpacked });
    }
  }
  return out;
}

const asar = readAsarHeader(ASAR_PATH);
const allFiles = walkAsar(asar.header);

console.log('=== 1. @ant packages inside app.asar ===');
const antFiles = allFiles.filter(f => f.path.includes('@ant/'));
for (const f of antFiles) console.log(`  ${f.size}\t${f.path}`);

// Read index.d.ts or index.js of @ant/claude-native if present
for (const f of antFiles) {
  if (f.path.endsWith('.d.ts') || f.path.endsWith('package.json')) {
    console.log(`\n--- ${f.path} ---`);
    console.log(getAsarFile(asar, f.path)?.slice(0, 6000));
  }
}

console.log('\n=== 2. Searching app.asar build chunks for computer-use MCP tool names ===');
const buildChunks = allFiles.filter(f => f.path.startsWith('.vite/build/') && f.path.endsWith('.js'));
const cuChunks = [];
for (const f of buildChunks) {
  const txt = getAsarFile(asar, f.path);
  if (!txt) continue;
  const score =
    (txt.match(/left_click_drag|double_click|triple_click|middle_click|right_click|request_access|computer_use|captureScreenshot|sendKey|mouseMove/g) || []).length;
  if (score >= 4) {
    cuChunks.push({ path: f.path, size: f.size, score });
  }
}
cuChunks.sort((a, b) => b.score - a.score);
for (const c of cuChunks.slice(0, 20)) {
  console.log(`  score=${c.score}\tsize=${c.size}\t${c.path}`);
}

fs.closeSync(asar.fd);

console.log('\n=== 3. Extension key JS files (non-shiki/non-mermaid) ===');
const extAssets = fs.readdirSync(path.join(EXT_DIR, 'assets'))
  .filter(n => n.endsWith('.js'))
  .map(n => ({ name: n, size: fs.statSync(path.join(EXT_DIR, 'assets', n)).size }))
  .filter(f => /service-worker|accessibility|visual|cursor|mcp|tool|native|browser|debugger|computer|tab|offscreen|cdp|click|screenshot|zoom|bridge|client|protocol/i.test(f.name) || f.size > 200000);
for (const f of extAssets) {
  console.log(`  ${String(f.size).padStart(9)}  assets/${f.name}`);
}
