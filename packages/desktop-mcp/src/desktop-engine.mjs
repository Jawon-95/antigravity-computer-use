import fs from 'node:fs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { buildNativeHelper, buildRustNativeAddon, getRustAddonPath } from '../scripts/build-native.mjs';

const require = createRequire(import.meta.url);

export class DesktopEngine {
  constructor() {
    this.nativeAddon = null;
    this.engineKind = null;
    this.proc = null;
    this.rl = null;
    this.nextId = 1;
    this.pending = new Map();
    this.exePath = null;
  }

  _tryLoadRustAddon() {
    if (this.nativeAddon) return true;
    const forceLegacy = process.env.AGY_FORCE_LEGACY_CS === '1';
    if (forceLegacy) return false;
    try {
      let addonPath = getRustAddonPath();
      if (!fs.existsSync(addonPath)) {
        addonPath = buildRustNativeAddon();
      }
      if (fs.existsSync(addonPath)) {
        const mod = require(addonPath);
        if (typeof mod.callCommand === 'function') {
          this.nativeAddon = mod;
          this.engineKind = 'rust-napi';
          if (typeof mod.initNative === 'function') mod.initNative();
          return true;
        }
      }
    } catch (err) {
      process.stderr.write(`[DesktopEngine] Rust N-API addon load fallback to C# helper: ${err?.message || err}\n`);
    }
    return false;
  }

  async start() {
    // Primary path (1:1 Claude architecture): in-process Rust N-API native addon (zero IPC spawn overhead!)
    if (this._tryLoadRustAddon()) {
      await this.call('ping', {}, 5000);
      return;
    }

    // Legacy fallback: C# stdio helper
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return;
    }
    this.engineKind = 'csharp-helper';
    this.exePath = buildNativeHelper();
    this.proc = spawn(this.exePath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.proc.on('exit', (code, signal) => {
      const err = new Error(`agy-desktop-helper exited (code=${code}, signal=${signal})`);
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(err);
      }
      this.pending.clear();
      this.proc = null;
      this.rl = null;
    });

    this.proc.stderr.on('data', (chunk) => {
      process.stderr.write(`[agy-desktop-helper] ${chunk}`);
    });

    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.rl.on('line', (line) => {
      if (!line.trim()) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) entry.resolve(msg.result);
      else entry.reject(new Error(msg.error || 'Unknown native helper error'));
    });

    await this.call('ping', {}, 5000);
  }

  async call(cmd, params = {}, timeoutMs = 30000) {
    if (!this.nativeAddon && (!this.proc || this.proc.killed || this.proc.exitCode !== null)) {
      await this.start();
    }

    if (this.nativeAddon) {
      const payload = JSON.stringify(params || {});
      if (typeof this.nativeAddon.callCommandAsync === 'function') {
        let timer = null;
        try {
          const rawJson = await Promise.race([
            this.nativeAddon.callCommandAsync(String(cmd), payload),
            new Promise((_, reject) => {
              timer = setTimeout(() => {
                reject(new Error(`Desktop command '${cmd}' timed out after ${timeoutMs}ms`));
              }, timeoutMs);
            }),
          ]);
          return JSON.parse(rawJson);
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      const rawJson = this.nativeAddon.callCommand(String(cmd), payload);
      return JSON.parse(rawJson);
    }

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Desktop command '${cmd}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      const payload = JSON.stringify({ id, cmd, params }) + '\n';
      this.proc.stdin.write(payload, 'utf8');
    });
  }

  async runBatch(stepsInput, { stopOnError = true, defaultDelayMs = 25, appScoped = false, hwnd = null } = {}) {
    const steps = Array.isArray(stepsInput) ? stepsInput : [];
    if (steps.length === 0) {
      throw new Error('actions/steps must be a non-empty array');
    }

    const scope = appScoped ? 'app' : 'screen';
    await this.call('batch_frame_lock', { lock: true, scope }).catch(() => {});

    const APP_SHORT_NAMES = new Set([
      'click', 'type', 'key', 'scroll', 'drag', 'screenshot', 'zoom', 'focus', 'menu',
      'ax_find', 'read_element', 'release', 'list_windows', 'focused_control', 'bring_to_current_space',
    ]);

    const results = [];
    let lastCoord = null;
    let lastElementIndex = null;

    try {
      for (let i = 0; i < steps.length; i++) {
        let cmd = null;
        try {
          const step = steps[i];
          if (!step || typeof step !== 'object') {
            throw new Error(`Batch step #${i} must be an object`);
          }
          const explicitToolName = step.name || step.tool || step.cmd;
          cmd = explicitToolName || step.action;
          if (!cmd || typeof cmd !== 'string') {
            throw new Error(`Batch step #${i} is missing action/name/tool`);
          }
          if (cmd === 'computer_batch' || cmd === 'app_batch') {
            throw new Error(`Nested ${cmd} is not allowed inside a batch`);
          }

          const hasExplicitInput = Boolean(step.input || step.params || step.args);
          const params = { ...(step.input || step.params || step.args || step) };
          if (!hasExplicitInput) {
            if (!explicitToolName) delete params.action;
            delete params.name;
            delete params.tool;
            delete params.cmd;
          }
          delete params.input;
          delete params.params;
          delete params.args;

          // Support Claude app_batch short names & mouse click shorthands
          if (appScoped && !cmd.startsWith('app_')) {
            if (APP_SHORT_NAMES.has(cmd)) {
              cmd = `app_${cmd}`;
            } else if (cmd === 'left_click') {
              cmd = 'app_click';
              params.button = params.button || 'left';
            } else if (cmd === 'double_click') {
              cmd = 'app_click';
              params.button = params.button || 'left';
              params.count = params.count ?? 2;
            } else if (cmd === 'triple_click') {
              cmd = 'app_click';
              params.button = params.button || 'left';
              params.count = params.count ?? 3;
            } else if (cmd === 'right_click') {
              cmd = 'app_click';
              params.button = 'right';
            } else if (cmd === 'middle_click') {
              cmd = 'app_click';
              params.button = 'middle';
            }
          }

          if (appScoped && hwnd != null && params.hwnd == null) {
            params.hwnd = hwnd;
          }
          // Claude app_batch coordinate/target inheritance: type/key inherit previous click target if omitted
          if (appScoped && (cmd === 'app_type' || cmd === 'app_key')) {
            if (params.coordinate == null && params.element_index == null && params.element_name == null && params.target == null) {
              if (lastElementIndex != null) params.element_index = lastElementIndex;
              else if (lastCoord != null) params.coordinate = lastCoord;
            }
          }
          if (Array.isArray(params.coordinate) && params.coordinate.length === 2) lastCoord = params.coordinate;
          if (params.element_index != null) lastElementIndex = params.element_index;

          // Always respect physical Esc / Stop pill abort between batch steps
          if (params.respectStop === undefined) params.respectStop = true;

          const res = await this.call(cmd, params);
          results.push({ index: i, cmd, ok: true, result: res });
        } catch (err) {
          const msg = err?.message || String(err);
          results.push({ index: i, cmd: cmd || 'unknown', ok: false, error: msg });
          // Always abort batch immediately on user preemption, occlusion, window loss, UIPI, or lock screen!
          const fatalPreemption = /stopped by user|CollisionWatch|occluded|preempted|foreground switched|minimized|hidden|resized|actively typing|UIPI|locked|modal dialog|Virtual Desktop/i.test(msg);
          if (stopOnError || fatalPreemption) break;
        }
        if (i < steps.length - 1 && defaultDelayMs > 0 && cmd !== 'wait') {
          await new Promise((r) => setTimeout(r, defaultDelayMs));
        }
      }
    } finally {
      await this.call('batch_frame_lock', { lock: false, scope }).catch(() => {});
    }
    return { count: results.length, total: steps.length, steps: results };
  }

  async stop() {
    if (this.nativeAddon && typeof this.nativeAddon.shutdownNative === 'function') {
      try { this.nativeAddon.shutdownNative(); } catch {}
    }
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
    }
    this.proc = null;
  }
}
