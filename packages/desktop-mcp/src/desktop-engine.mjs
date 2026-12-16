import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { buildNativeHelper } from '../scripts/build-native.mjs';

export class DesktopEngine {
  constructor() {
    this.proc = null;
    this.rl = null;
    this.nextId = 1;
    this.pending = new Map();
    this.exePath = null;
  }

  async start() {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return;
    }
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
    if (!this.proc || this.proc.killed || this.proc.exitCode !== null) {
      await this.start();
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

  async runBatch(steps, { stopOnError = true, defaultDelayMs = 30, appScoped = false, hwnd = null } = {}) {
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new Error('steps must be a non-empty array');
    }
    const results = [];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const cmd = step.action || step.name || step.tool;
      const params = { ...(step.input || step.params || step) };
      delete params.action;
      delete params.name;
      delete params.tool;
      delete params.input;
      delete params.params;
      if (appScoped && hwnd != null && params.hwnd == null) {
        params.hwnd = hwnd;
      }
      try {
        const res = await this.call(cmd, params);
        results.push({ index: i, cmd, ok: true, result: res });
      } catch (err) {
        results.push({ index: i, cmd, ok: false, error: err.message });
        if (stopOnError) break;
      }
      if (i < steps.length - 1 && defaultDelayMs > 0 && cmd !== 'wait') {
        await new Promise((r) => setTimeout(r, defaultDelayMs));
      }
    }
    return { count: results.length, total: steps.length, steps: results };
  }

  async stop() {
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
    }
    this.proc = null;
  }
}
