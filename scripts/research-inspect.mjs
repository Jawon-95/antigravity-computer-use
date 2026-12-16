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
  fs.closeSync(fd);
  return { header: JSON.parse(jsonBuf.toString('utf8')), baseOffset: 8 + headerSize };
}

function walkAsar(node, prefix = '') {
  const out = [];
  if (node.files) {
    for (const [k, v] of Object.entries(node.files)) {
      const p = prefix ? `${prefix}/${k}` : k;
      if (v.files) out.push(...walkAsar(v, p));
      else out.push({ path: p, size: v.size, offset: v.offset ? Number(v.offset) : null, unpacked: !!v.unpacked });
    }
  }
  return out;
}

const { header } = readAsarHeader(ASAR_PATH);
const files = walkAsar(header);
console.log(`=== app.asar total files: ${files.length} ===`);

const nonNm = files.filter(f => !f.path.startsWith('node_modules/') || f.path.startsWith('node_modules/@ant/') || f.path.startsWith('node_modules/@modelcontextprotocol/'));
console.log(`Non-third-party files (${nonNm.length}):`);
for (const f of nonNm) {
  if (/\.vite\/build|@ant\/|computer|native|chrome|mcp|preload|worker|index\.js|main/i.test(f.path)) {
    console.log(`  ${String(f.size).padStart(9)}  ${f.path}`);
  }
}

console.log('\n=== Extension files ===');
function walkFs(dir, base = dir) {
  let res = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) res.push(...walkFs(full, base));
    else res.push({ rel: path.relative(base, full), size: fs.statSync(full).size });
  }
  return res;
}

const extFiles = walkFs(EXT_DIR);
console.log(`Total extension files: ${extFiles.length}`);
for (const f of extFiles.filter(x => !x.rel.includes('_locales') && !x.rel.endsWith('.png') && !x.rel.endsWith('.svg'))) {
  console.log(`  ${String(f.size).padStart(9)}  ${f.rel}`);
}
