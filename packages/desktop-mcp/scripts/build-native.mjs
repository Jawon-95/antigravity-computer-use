import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const srcPath = path.join(pkgRoot, 'native', 'WinAgentHelper.cs');
const binDir = path.join(pkgRoot, 'bin');
const outPath = path.join(binDir, 'agy-desktop-helper.exe');

function findFirstExisting(candidates) {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function findInDir(rootDir, filename) {
  if (!fs.existsSync(rootDir)) return null;
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.name.toLowerCase() === filename.toLowerCase()) return full;
    }
  }
  return null;
}

export function buildNativeHelper({ force = false } = {}) {
  if (process.platform !== 'win32') {
    throw new Error('WinAgentHelper currently targets Windows (win32).');
  }
  fs.mkdirSync(binDir, { recursive: true });

  if (!force && fs.existsSync(outPath)) {
    const srcMtime = fs.statSync(srcPath).mtimeMs;
    const binMtime = fs.statSync(outPath).mtimeMs;
    if (binMtime >= srcMtime) {
      return outPath;
    }
  }

  const fw64 = String.raw`C:\Windows\Microsoft.NET\Framework64\v4.0.30319`;
  const gacMsil = String.raw`C:\Windows\Microsoft.NET\assembly\GAC_MSIL`;

  const csc = findFirstExisting([
    path.join(fw64, 'csc.exe'),
    String.raw`C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe`,
  ]);
  if (!csc) throw new Error('Could not find .NET csc.exe compiler.');

  const uiaClient = findFirstExisting([
    path.join(fw64, 'WPF', 'UIAutomationClient.dll'),
    findInDir(path.join(gacMsil, 'UIAutomationClient'), 'UIAutomationClient.dll'),
  ]);
  const uiaTypes = findFirstExisting([
    path.join(fw64, 'WPF', 'UIAutomationTypes.dll'),
    findInDir(path.join(gacMsil, 'UIAutomationTypes'), 'UIAutomationTypes.dll'),
  ]);
  const winBase = findFirstExisting([
    path.join(fw64, 'WPF', 'WindowsBase.dll'),
    findInDir(path.join(gacMsil, 'WindowsBase'), 'WindowsBase.dll'),
  ]);

  if (!uiaClient || !uiaTypes || !winBase) {
    throw new Error(`Missing UIAutomation assemblies: client=${uiaClient}, types=${uiaTypes}, winBase=${winBase}`);
  }

  const args = [
    '/nologo',
    '/optimize+',
    '/platform:x64',
    '/target:exe',
    `/out:${outPath}`,
    '/r:System.Drawing.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.Web.Extensions.dll',
    `/r:${uiaClient}`,
    `/r:${uiaTypes}`,
    `/r:${winBase}`,
    srcPath,
  ];

  execFileSync(csc, args, { stdio: 'inherit' });
  return outPath;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const force = process.argv.includes('--force');
  const t0 = Date.now();
  const exe = buildNativeHelper({ force });
  console.log(`Built ${exe} in ${Date.now() - t0}ms`);
}
