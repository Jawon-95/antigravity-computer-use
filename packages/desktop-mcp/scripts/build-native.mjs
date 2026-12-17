import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(pkgRoot, '..', '..');
const rustCrateDir = path.join(repoRoot, 'packages', 'desktop-native-rs');
const srcPath = path.join(pkgRoot, 'native', 'WinAgentHelper.cs');
const extraSrcPath = path.join(pkgRoot, 'native', 'WinClaudeNative.cs');
const binDir = path.join(pkgRoot, 'bin');
const rustNodeOutPath = path.join(binDir, 'antigravity-native-binding.node');
const outPath = path.join(binDir, 'agy-desktop-helper.exe');

function findFirstExisting(candidates) {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function findCargoBin() {
  const homeCargo = path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
  if (fs.existsSync(homeCargo)) return homeCargo;
  return 'cargo';
}

function latestMtimeInDir(dir) {
  if (!fs.existsSync(dir)) return 0;
  let latest = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.name === 'target' || e.name === 'node_modules') continue;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.name.endsWith('.rs') || e.name === 'Cargo.toml') {
        const m = fs.statSync(full).mtimeMs;
        if (m > latest) latest = m;
      }
    }
  }
  return latest;
}

export function getRustAddonPath() {
  return rustNodeOutPath;
}

function hasCargo(cargoBin) {
  try {
    execFileSync(cargoBin, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function buildRustNativeAddon({ force = false } = {}) {
  if (process.platform !== 'win32') {
    throw new Error('antigravity-native-binding currently targets Windows (win32).');
  }
  fs.mkdirSync(binDir, { recursive: true });

  const cargoBin = findCargoBin();
  const cargoAvailable = hasCargo(cargoBin);

  // Use prebuilt Windows x64 addon out-of-the-box when not forcing a source rebuild
  // (avoids requiring Rust/cargo after `git clone` / `git pull`, where `.rs` checkout mtime can be newer than `.node`).
  if (!force && fs.existsSync(rustNodeOutPath)) {
    return rustNodeOutPath;
  }
  if (force && !cargoAvailable && fs.existsSync(rustNodeOutPath)) {
    console.log(`[build-native] Rust cargo not found; keeping prebuilt ${rustNodeOutPath}`);
    return rustNodeOutPath;
  }
  if (!cargoAvailable) {
    throw new Error('Rust cargo toolchain not found and prebuilt antigravity-native-binding.node is missing. Install Rust (https://rustup.rs) or re-pull the repo.');
  }

  const cargoDir = path.join(os.homedir(), '.cargo', 'bin');
  const gnuBinDir = path.join(
    os.homedir(),
    '.rustup',
    'toolchains',
    'stable-x86_64-pc-windows-gnu',
    'lib',
    'rustlib',
    'x86_64-pc-windows-gnu',
    'bin'
  );
  const selfContainedDir = path.join(gnuBinDir, 'self-contained');
  // Ensure self-contained llvm-dlltool shim exists (llvm-ar multicall implements llvm-dlltool natively!)
  const llvmAr = path.join(gnuBinDir, 'llvm-ar.exe');
  const llvmDlltool = path.join(gnuBinDir, 'dlltool.exe');
  if (fs.existsSync(llvmAr) && !fs.existsSync(llvmDlltool)) {
    try { fs.copyFileSync(llvmAr, llvmDlltool); } catch {}
  }
  const extraPaths = [cargoDir, gnuBinDir, selfContainedDir].filter((p) => fs.existsSync(p));
  const env = {
    ...process.env,
    PATH: extraPaths.length > 0 ? `${extraPaths.join(';')};${process.env.PATH || ''}` : process.env.PATH,
  };

  execFileSync(cargoBin, ['build', '--release'], {
    cwd: rustCrateDir,
    env,
    stdio: 'inherit',
  });

  const builtDll = findFirstExisting([
    path.join(rustCrateDir, 'target', 'release', 'antigravity_native_binding.dll'),
    path.join(rustCrateDir, 'target', 'x86_64-pc-windows-gnu', 'release', 'antigravity_native_binding.dll'),
    path.join(rustCrateDir, 'target', 'x86_64-pc-windows-msvc', 'release', 'antigravity_native_binding.dll'),
  ]);
  if (!builtDll) {
    throw new Error(`Rust release DLL not found in ${path.join(rustCrateDir, 'target')}`);
  }
  // Safe atomic replace on Windows even if an existing MCP server currently has the old .node DLL loaded in memory
  if (fs.existsSync(rustNodeOutPath)) {
    const oldPath = `${rustNodeOutPath}.old.${Date.now()}`;
    try {
      fs.renameSync(rustNodeOutPath, oldPath);
      try { fs.unlinkSync(oldPath); } catch {}
    } catch {}
  }
  fs.copyFileSync(builtDll, rustNodeOutPath);
  return rustNodeOutPath;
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
    const srcMtime = Math.max(
      fs.statSync(srcPath).mtimeMs,
      fs.existsSync(extraSrcPath) ? fs.statSync(extraSrcPath).mtimeMs : 0
    );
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
    extraSrcPath,
  ];

  execFileSync(csc, args, { stdio: 'inherit' });
  return outPath;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const force = process.argv.includes('--force');
  const legacyOnly = process.argv.includes('--legacy-cs');
  const t0 = Date.now();
  if (legacyOnly) {
    const exe = buildNativeHelper({ force });
    console.log(`Built legacy C# helper ${exe} in ${Date.now() - t0}ms`);
  } else {
    const addon = buildRustNativeAddon({ force });
    console.log(`Built Rust N-API addon ${addon} in ${Date.now() - t0}ms`);
  }
}
