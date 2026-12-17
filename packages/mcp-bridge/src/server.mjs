#!/usr/bin/env node
import http from 'node:http';
import readline from 'node:readline';
import { BridgeHub } from './bridge-hub.mjs';
import { ALL_TOOLS, formatMcpToolResult } from './tool-registry.mjs';

const SERVER_INFO = {
  name: 'antigravity-computer-use',
  version: '1.0.0',
};

function parseArgs(argv) {
  const args = {
    mode: 'stdio',
    wsPort: Number(process.env.AGY_CU_WS_PORT || 18792),
    httpPort: Number(process.env.AGY_CU_HTTP_PORT || 18793),
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--daemon' || a === '--http') args.mode = 'daemon';
    else if (a === '--stdio') args.mode = 'stdio';
    else if (a === '--ws-port' && argv[i + 1]) args.wsPort = Number(argv[++i]);
    else if (a === '--http-port' && argv[i + 1]) args.httpPort = Number(argv[++i]);
  }
  return args;
}

async function handleMcpJsonRpc(hub, req) {
  const { id, method, params } = req;

  // JSON-RPC 2.0 notifications have no id and MUST NOT receive a response
  if (id === undefined || method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: ALL_TOOLS },
    };
  }

  if (method === 'tools/call') {
    const name = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const raw = await hub.executeTool(name, toolArgs);
      return {
        jsonrpc: '2.0',
        id,
        result: formatMcpToolResult(raw),
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Error: ${err?.message || String(err)}` }],
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

const MAX_HTTP_BODY_BYTES = 64 * 1024 * 1024;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > MAX_HTTP_BODY_BYTES) {
        req.destroy();
        reject(new Error('Request body exceeds 64MB limit'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks, total).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function startHttpServer(hub, httpPort) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Mcp-Session-Id');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, server: SERVER_INFO, ...hub.getStatus() }));
        return;
      }

      if (req.method === 'GET' && req.url === '/api/tools') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, count: ALL_TOOLS.length, tools: ALL_TOOLS }));
        return;
      }

      if (req.method === 'POST' && req.url === '/api/tool') {
        try {
          const body = await readJsonBody(req);
          const result = await hub.executeTool(body.tool || body.name, body.params || body.arguments || {});
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, result }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err?.message || String(err) }));
        }
        return;
      }

      // Streamable HTTP MCP Endpoint (/mcp)
      if (req.method === 'POST' && (req.url === '/mcp' || req.url === '/')) {
        try {
          const rpc = await readJsonBody(req);
          const response = await handleMcpJsonRpc(hub, rpc);
          if (response === null) {
            res.writeHead(202);
            res.end();
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(response));
          }
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: err?.message || 'Parse error' },
          }));
        }
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Not found' }));
    });

    server.requestTimeout = 130000;
    server.once('error', reject);
    server.listen(httpPort, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server);
    });
  });
}

async function main() {
  const args = parseArgs(process.argv);
  const hub = new BridgeHub({ wsPort: args.wsPort, httpPort: args.httpPort });

  if (args.mode === 'daemon') {
    await hub.start({ allowProxyFallback: false });
    await startHttpServer(hub, args.httpPort);
    console.log(`[antigravity-computer-use] Daemon running:`);
    console.log(`  - Browser Extension WebSocket Bridge : ws://127.0.0.1:${args.wsPort}`);
    console.log(`  - MCP Streamable HTTP Endpoint       : http://127.0.0.1:${args.httpPort}/mcp`);
    console.log(`  - Universal REST API                 : http://127.0.0.1:${args.httpPort}/api/tool`);
    console.log(`  - Health & Connected Browsers        : http://127.0.0.1:${args.httpPort}/health`);
    process.on('SIGINT', async () => { await hub.stop(); process.exit(0); });
    process.on('SIGTERM', async () => { await hub.stop(); process.exit(0); });
    return;
  }

  // MCP stdio mode (auto-hosts WS + HTTP if port is free, or proxies to running daemon!)
  await hub.start({ allowProxyFallback: true });
  let httpServer = null;
  if (hub.hostingWs) {
    httpServer = await startHttpServer(hub, args.httpPort).catch(() => null);
  }
  hub.onTakeover = async () => {
    if (!httpServer) {
      httpServer = await startHttpServer(hub, args.httpPort).catch(() => null);
    }
  };

  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let req;
    try {
      req = JSON.parse(line);
    } catch (err) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: `Parse error: ${err?.message || 'Invalid JSON'}` },
      }) + '\n');
      return;
    }
    try {
      const resp = await handleMcpJsonRpc(hub, req);
      if (resp !== null) {
        process.stdout.write(JSON.stringify(resp) + '\n');
      }
    } catch (err) {
      if (req && req.id !== undefined) {
        process.stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32603, message: `Internal error: ${err?.message || String(err)}` },
        }) + '\n');
      }
    }
  });

  rl.on('close', async () => {
    if (httpServer) { try { httpServer.close(); } catch {} }
    await hub.stop();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error(`[antigravity-computer-use] Fatal error:`, err);
  process.exit(1);
});
