import fs from 'node:fs';
import path from 'node:path';

/**
 * Read-only analyzer for Claude Desktop `app.asar` computer-use JS orchestrator,
 * 3-rung app-scoped controller, WGC/masking capture pipeline, and token-saving/smart-wait logic.
 */

function findAsarPath() {
  const base = String.raw`C:\Program Files\WindowsApps`;
  const dirs = fs.readdirSync(base).filter((d) => d.startsWith('Claude_')).sort().reverse();
  if (!dirs.length) throw new Error('Claude Desktop app.asar not found');
  return path.join(base, dirs[0], 'app', 'resources', 'app.asar');
}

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
  let cur = asar.header;
  for (const p of relPath.split('/')) {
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

const asarPath = process.argv[2] || findAsarPath();
const asar = readAsarHeader(asarPath);
const files = walkAsar(asar.header);
const buildJs = files.filter((f) => f.path.startsWith('.vite/build/') && f.path.endsWith('.js'));

console.log(`=== Claude Desktop app.asar (${asarPath}) ===`);
const cuChunks = [];
for (const f of buildJs) {
  const txt = getAsarFile(asar, f.path);
  if (!txt) continue;
  const cuCalls = [...new Set([...txt.matchAll(/\b(cu[A-Z][A-Za-z0-9_]*)\b/g)].map((m) => m[1]))];
  if (cuCalls.length >= 2) {
    cuChunks.push({ path: f.path, size: f.size, cuCalls, txt });
  }
}

cuChunks.sort((a, b) => b.cuCalls.length - a.cuCalls.length);
console.log(`Found ${cuChunks.length} computer-use build chunks:`);
for (const c of cuChunks.slice(0, 12)) {
  console.log(`  ${c.path} (${c.size}B): ${c.cuCalls.length} cu* calls`);
}

// Inspect desktop tool definitions & smart wait / pixelCompare
const toolChunk = buildJs.map((f) => ({ path: f.path, txt: getAsarFile(asar, f.path) || '' }))
  .find((x) => x.txt.includes('name:"computer_batch"') && x.txt.includes('name:"app_batch"'));

if (toolChunk) {
  console.log(`\n=== Desktop MCP Tools (${toolChunk.path}) ===`);
  const re = /name:\s*["']([a-z0-9_]+)["']\s*,\s*(?:title:\s*["'][^"']*["']\s*,\s*)?description:/g;
  const names = [...new Set([...toolChunk.txt.matchAll(re)].map((m) => m[1]))];
  console.log(`Tools (${names.length}):`, names.join(', '));
  console.log('Has Smart Wait (64x40 luma settle):', toolChunk.txt.includes('length:2560') && toolChunk.txt.includes('.015'));
  console.log('Has 9x9 pixelCompare:', toolChunk.txt.includes('[pixelCompare]'));
  console.log('Has scale [0.1, 1] token-saving param:', toolChunk.txt.includes('quarter of the tokens'));
  console.log('Has include tree/image/both default-tree mode:', toolChunk.txt.includes('"tree","image","both"'));
}

fs.closeSync(asar.fd);
