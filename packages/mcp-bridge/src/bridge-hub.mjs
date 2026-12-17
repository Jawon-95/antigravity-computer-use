import http from 'node:http';
import { DesktopEngine } from '../../desktop-mcp/src/desktop-engine.mjs';
import { LocalWsServer } from './ws-server.mjs';
import { DESKTOP_TOOL_NAMES, BROWSER_TOOL_NAMES } from './tool-registry.mjs';

export class BridgeHub {
  constructor({ wsPort = 18792, httpPort = 18793 } = {}) {
    this.wsPort = wsPort;
    this.httpPort = httpPort;
    this.desktop = new DesktopEngine();
    this.wsServer = new LocalWsServer();
    this.hostingWs = false;
    this.proxyMode = false;

    // browserId -> { conn, info, connectedAt, lastSeenAt }
    this.browsers = new Map();
    this.activeBrowserId = null;
    this.nextReqId = 1;
    this.pendingBrowserCalls = new Map();
    this._keepaliveTimer = null;
    this.onTakeover = null;
  }

  async start({ allowProxyFallback = true } = {}) {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.wsServer.listen(this.wsPort, '127.0.0.1');
        this.hostingWs = true;
        this.proxyMode = false;
        this._wireWsServer();
        return;
      } catch (err) {
        lastErr = err;
        if (err.code === 'EADDRINUSE' && allowProxyFallback) {
          // Wait briefly on first attempts in case a previous MCP stdio process is exiting
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 180));
            continue;
          }
          this.hostingWs = false;
          this.proxyMode = true;
          return;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  _wireWsServer() {
    if (!this._keepaliveTimer) {
      this._keepaliveTimer = setInterval(() => {
        const now = Date.now();
        for (const [, entry] of this.browsers.entries()) {
          if (now - entry.lastSeenAt > 40000) {
            entry.conn.close();
          } else {
            entry.conn.ping();
          }
        }
      }, 15000);
      this._keepaliveTimer.unref?.();
    }

    this.wsServer.on('connection', (conn) => {
      const entry = {
        conn,
        id: conn.id,
        info: { userAgent: conn.req?.headers?.['user-agent'] || '' },
        connectedAt: Date.now(),
        lastSeenAt: Date.now(),
      };
      this.browsers.set(conn.id, entry);
      if (!this.activeBrowserId) this.activeBrowserId = conn.id;

      conn.on('pong', () => {
        entry.lastSeenAt = Date.now();
      });

      conn.on('message', (raw) => {
        entry.lastSeenAt = Date.now();
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          return;
        }
        if (msg.type === 'heartbeat' || msg.type === 'ping') {
          conn.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }
        if (msg.type === 'hello') {
          entry.info = {
            extensionVersion: msg.extensionVersion,
            userAgent: msg.userAgent,
            tabsCount: msg.tabsCount,
            activeTabId: msg.activeTabId,
          };
          return;
        }
        if (msg.type === 'emergency_stop') {
          for (const [id, p] of this.pendingBrowserCalls.entries()) {
            if (p.browserId === conn.id) {
              clearTimeout(p.timer);
              this.pendingBrowserCalls.delete(id);
              p.reject(new Error('Browser automation stopped by user Emergency Stop'));
            }
          }
          return;
        }
        if (msg.type === 'tool_result') {
          const pending = this.pendingBrowserCalls.get(msg.id);
          if (!pending) return;
          this.pendingBrowserCalls.delete(msg.id);
          clearTimeout(pending.timer);
          if (msg.ok) pending.resolve(msg.result);
          else pending.reject(new Error(msg.error || 'Browser tool failed'));
        }
      });

      conn.on('close', () => {
        this.browsers.delete(conn.id);
        for (const [id, p] of this.pendingBrowserCalls.entries()) {
          if (p.browserId === conn.id) {
            clearTimeout(p.timer);
            this.pendingBrowserCalls.delete(id);
            p.reject(new Error(`Browser extension '${conn.id}' disconnected`));
          }
        }
        if (this.activeBrowserId === conn.id) {
          const next = this.browsers.keys().next();
          this.activeBrowserId = next.done ? null : next.value;
        }
      });
    });
  }

  getStatus() {
    return {
      hostingWs: this.hostingWs,
      proxyMode: this.proxyMode,
      wsPort: this.wsPort,
      httpPort: this.httpPort,
      connectedBrowsers: this.listBrowsers(),
    };
  }

  listBrowsers() {
    const out = [];
    for (const [id, entry] of this.browsers.entries()) {
      out.push({
        browserId: id,
        active: id === this.activeBrowserId,
        connectedAt: entry.connectedAt,
        ...entry.info,
      });
    }
    return out;
  }

  async _proxyToHttpDaemon(tool, params, timeoutMs = 65000) {
    const body = JSON.stringify({ tool, params });
    return new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port: this.httpPort,
        path: '/api/tool',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: timeoutMs,
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (parsed.ok) resolve(parsed.result);
            else reject(new Error(parsed.error || 'Daemon proxy error'));
          } catch (e) {
            reject(e);
          }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Proxy request to daemon timed out'));
      });
      req.write(body);
      req.end();
    });
  }

  async callBrowserTool(tool, params = {}, timeoutMs = 45000) {
    if (tool === 'browser_batch') {
      const steps = params.actions || params.steps || params.calls || [];
      const count = Array.isArray(steps) ? steps.length : 1;
      timeoutMs = Math.min(120000, Math.max(timeoutMs, count * 12000 + 15000));
    }

    if (this.proxyMode) {
      try {
        return await this._proxyToHttpDaemon(tool, params, timeoutMs + 20000);
      } catch (err) {
        // Self-healing: if the previous daemon/MCP exited (ECONNREFUSED), take over hosting wsPort + httpPort!
        if (err && (err.code === 'ECONNREFUSED' || /ECONNREFUSED/i.test(err.message || ''))) {
          try {
            await this.wsServer.listen(this.wsPort, '127.0.0.1');
            this.hostingWs = true;
            this.proxyMode = false;
            this._wireWsServer();
            if (typeof this.onTakeover === 'function') {
              await Promise.resolve(this.onTakeover()).catch(() => {});
            }
            // Wait briefly (up to 2.5s) for browser extension auto-reconnect after takeover
            const deadline = Date.now() + 2500;
            while (this.browsers.size === 0 && Date.now() < deadline) {
              await new Promise((r) => setTimeout(r, 150));
            }
          } catch {}
        }
        if (this.proxyMode) throw err;
      }
    }

    if (tool === 'list_connected_browsers') {
      return {
        activeBrowserId: this.activeBrowserId,
        browsers: this.listBrowsers(),
      };
    }

    if (tool === 'select_browser') {
      const id = params.browserId;
      if (!this.browsers.has(id)) {
        throw new Error(`Browser '${id}' not connected. Connected: ${[...this.browsers.keys()].join(', ') || 'none'}`);
      }
      this.activeBrowserId = id;
      return { selected: id };
    }

    const targetId = params.browserId || this.activeBrowserId;
    const entry = targetId ? this.browsers.get(targetId) : null;
    if (!entry) {
      throw new Error(
        `No Antigravity Computer Use browser extension connected on ws://127.0.0.1:${this.wsPort}. ` +
        `Load packages/browser-extension unpacked in Chrome/Edge (zero login required) and ensure the popup shows "Connected".`
      );
    }

    const id = `req_${this.nextReqId++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingBrowserCalls.delete(id);
        reject(new Error(`Browser tool '${tool}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pendingBrowserCalls.set(id, { resolve, reject, timer, browserId: entry.id });
      const sent = entry.conn.send(JSON.stringify({ type: 'tool_call', id, tool, params }));
      if (!sent) {
        clearTimeout(timer);
        this.pendingBrowserCalls.delete(id);
        reject(new Error(`Browser extension '${entry.id}' connection closed before sending '${tool}'`));
      }
    });
  }

  async executeTool(tool, params = {}) {
    if (DESKTOP_TOOL_NAMES.has(tool)) {
      if (tool === 'computer_batch') {
        return this.desktop.runBatch(params.actions || params.steps, {
          stopOnError: params.stopOnError !== false,
          defaultDelayMs: params.delayMs ?? 30,
          appScoped: false,
        });
      }
      if (tool === 'app_batch') {
        return this.desktop.runBatch(params.actions || params.steps, {
          stopOnError: params.stopOnError !== false,
          defaultDelayMs: params.delayMs ?? 30,
          appScoped: true,
          hwnd: params.hwnd ?? null,
        });
      }
      return this.desktop.call(tool, params);
    }

    if (BROWSER_TOOL_NAMES.has(tool)) {
      return this.callBrowserTool(tool, params);
    }

    throw new Error(`Unknown tool: ${tool}`);
  }

  async stop() {
    if (this._keepaliveTimer) {
      clearInterval(this._keepaliveTimer);
      this._keepaliveTimer = null;
    }
    this.wsServer.close();
    await this.desktop.stop();
  }
}
