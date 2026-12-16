import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outDir = path.join(repoRoot, 'packages', 'browser-extension', 'icons');
fs.mkdirSync(outDir, { recursive: true });

// 1. Try extracting the REAL Antigravity app icon directly on Windows
function tryExtractRealAntigravityIcon() {
  if (process.platform !== 'win32') return false;
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$outDir = '${outDir.replace(/'/g, "''")}'
$srcIco = $null
$srcPng = $null
$srcExe = $null

# 1) Check running Antigravity process path first (exact installed binary!)
$proc = Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1
if ($proc -and (Test-Path $proc.Path)) {
  $srcExe = $proc.Path
  $appDir = Split-Path $srcExe -Parent
  $icoCandidates = Get-ChildItem $appDir -Recurse -Depth 5 -Include '*icon*.ico' -ErrorAction SilentlyContinue |
    Where-Object { $_.Length -gt 10000 } |
    Sort-Object Length -Descending
  if ($icoCandidates) { $srcIco = $icoCandidates[0].FullName }
  $candidates = Get-ChildItem $appDir -Recurse -Depth 4 -Include '*icon*.png','*antigravity*.png','*logo*.png' -ErrorAction SilentlyContinue |
    Where-Object { $_.Length -gt 2000 } |
    Sort-Object Length -Descending
  if ($candidates) { $srcPng = $candidates[0].FullName }
}

# 2) Fallback: check common install locations
if (-not $srcExe) {
  $dirs = @(
    "$env:LOCALAPPDATA\\Programs\\antigravity",
    "$env:LOCALAPPDATA\\Programs\\Antigravity",
    "$env:ProgramFiles\\Antigravity",
    "$env:LOCALAPPDATA\\Antigravity"
  )
  foreach ($d in $dirs) {
    $icoPath = Join-Path $d 'resources\\app.asar.unpacked\\icon.ico'
    if (Test-Path $icoPath) { $srcIco = $icoPath }
    $e = Join-Path $d 'Antigravity.exe'
    if (Test-Path $e) { $srcExe = $e; break }
  }
}

$baseBmp = $null
if ($srcIco -and (Test-Path $srcIco)) {
  Write-Output "SOURCE_ICO=$srcIco"
  $ico = New-Object System.Drawing.Icon($srcIco, 256, 256)
  $baseBmp = $ico.ToBitmap()
  $ico.Dispose()
} elseif ($srcPng -and (Test-Path $srcPng)) {
  Write-Output "SOURCE_PNG=$srcPng"
  $baseBmp = [System.Drawing.Bitmap]::FromFile($srcPng)
} elseif ($srcExe -and (Test-Path $srcExe)) {
  Write-Output "SOURCE_EXE=$srcExe"
  $ico = [System.Drawing.Icon]::ExtractAssociatedIcon($srcExe)
  $baseBmp = $ico.ToBitmap()
  $ico.Dispose()
} else {
  exit 2
}

try {
  foreach ($sz in @(16, 48, 128)) {
    $dst = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($dst)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($baseBmp, 0, 0, $sz, $sz)
    $g.Dispose()
    $outPath = Join-Path $outDir ("icon-$sz.png")
    $dst.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $dst.Dispose()
    Write-Output "SAVED=$outPath"
  }
} finally {
  $baseBmp.Dispose()
}
`;

  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    console.log(out.trim());
    return true;
  } catch (err) {
    console.warn('Could not extract local Antigravity.exe icon, using built-in Aurora A-mark fallback:', err.message);
    return false;
  }
}

// 2. Fallback: Crisp Antigravity Aurora A-chevron icon (pure Node PNG)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createFallbackAntigravityPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  const pad = size * 0.08;
  const rCorner = size * 0.24;

  function sdRoundedBox(px, py, bx, by, r) {
    const qx = Math.abs(px) - bx + r;
    const qy = Math.abs(py) - by + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  }

  function sdSegment(px, py, ax, ay, bx, by) {
    const pax = px - ax, pay = py - ay;
    const bax = bx - ax, bay = by - ay;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
    return Math.hypot(pax - bax * h, pay - bay * h);
  }

  const stroke = Math.max(1.2, size * 0.11);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const px = x + 0.5;
      const py = y + 0.5;
      const dBox = sdRoundedBox(px - cx, py - cy, cx - pad, cy - pad, rCorner);

      if (dBox <= 0.8) {
        const bgAlpha = Math.max(0, Math.min(1, 0.8 - dBox));
        // Deep cosmic navy rounded squircle background
        let r = 15, g = 18, b = 34;

        // Floating Antigravity "A" chevron (left leg + right leg + floating aurora crossbar)
        const dL = sdSegment(px, py, cx, size * 0.22, size * 0.25, size * 0.78);
        const dR = sdSegment(px, py, cx, size * 0.22, size * 0.75, size * 0.78);
        const dBar = sdSegment(px, py, size * 0.37, size * 0.62, size * 0.63, size * 0.62);
        const dGlyph = Math.min(dL, dR, dBar) - stroke * 0.5;

        if (dGlyph < 1.0) {
          const ga = Math.max(0, Math.min(1, 1.0 - dGlyph));
          const t = (px + py) / (2 * size);
          const gr = 99 + t * (56 - 99);
          const gg = 102 + t * (189 - 102);
          const gb = 241 + t * (248 - 241);
          r = Math.round(r * (1 - ga) + gr * ga);
          g = Math.round(g * (1 - ga) + gg * ga);
          b = Math.round(b * (1 - ga) + gb * ga);
        }

        raw[idx] = r;
        raw[idx + 1] = g;
        raw[idx + 2] = b;
        raw[idx + 3] = Math.round(bgAlpha * 255);
      }
    }
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

if (!tryExtractRealAntigravityIcon()) {
  for (const sz of [16, 48, 128]) {
    const fp = path.join(outDir, `icon-${sz}.png`);
    fs.writeFileSync(fp, createFallbackAntigravityPng(sz));
    console.log(`Generated fallback ${fp}`);
  }
}
