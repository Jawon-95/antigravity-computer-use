import http from 'node:http';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_PAYLOAD_BYTES = 64 * 1024 * 1024; // 64MB safety cap

class WsConnection extends EventEmitter {
  constructor(socket, id, req) {
    super();
    this.socket = socket;
    this.id = id;
    this.req = req;
    this.chunks = [];
    this.bufferedBytes = 0;
    this.fragments = [];
    this.fragmentBytes = 0;
    this.fragmentOpcode = 0;
    this.closed = false;
    this.lastActivityAt = Date.now();

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._emitClose());
    socket.on('error', () => this._emitClose());
  }

  _emitClose() {
    if (this.closed) return;
    this.closed = true;
    this.chunks = [];
    this.bufferedBytes = 0;
    this.fragments = [];
    this.fragmentBytes = 0;
    this.emit('close');
  }

  send(text) {
    if (this.closed || this.socket.destroyed || !this.socket.writable) {
      this._emitClose();
      return false;
    }
    const payload = Buffer.from(String(text), 'utf8');
    return this._sendFrame(0x01, payload);
  }

  ping() {
    if (this.closed || this.socket.destroyed || !this.socket.writable) {
      this._emitClose();
      return false;
    }
    return this._sendFrame(0x09, Buffer.alloc(0));
  }

  close() {
    if (this.closed) return;
    try {
      this._sendFrame(0x08, Buffer.alloc(0));
    } catch {}
    try { this.socket.end(); } catch {}
    this._emitClose();
  }

  _sendFrame(opcode, payload) {
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    try {
      this.socket.write(Buffer.concat([header, payload]));
      return true;
    } catch {
      this._emitClose();
      return false;
    }
  }

  _flattenBuffer() {
    if (this.chunks.length === 0) return Buffer.alloc(0);
    if (this.chunks.length === 1) return this.chunks[0];
    const merged = Buffer.concat(this.chunks, this.bufferedBytes);
    this.chunks = [merged];
    return merged;
  }

  _onData(chunk) {
    if (this.closed || !chunk?.length) return;
    this.lastActivityAt = Date.now();
    this.chunks.push(chunk);
    this.bufferedBytes += chunk.length;
    if (this.bufferedBytes > MAX_WS_PAYLOAD_BYTES + 1024) {
      this.close();
      return;
    }

    let buf = this._flattenBuffer();
    let cursor = 0;
    while (buf.length - cursor >= 2) {
      const b0 = buf[cursor];
      const b1 = buf[cursor + 1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let headerLen = 2;

      if (payloadLen === 126) {
        if (buf.length - cursor < 4) break;
        payloadLen = buf.readUInt16BE(cursor + 2);
        headerLen = 4;
      } else if (payloadLen === 127) {
        if (buf.length - cursor < 10) break;
        const bigLen = buf.readBigUInt64BE(cursor + 2);
        if (bigLen > BigInt(MAX_WS_PAYLOAD_BYTES)) {
          this.close();
          return;
        }
        payloadLen = Number(bigLen);
        headerLen = 10;
      }

      if (payloadLen > MAX_WS_PAYLOAD_BYTES) {
        this.close();
        return;
      }

      const maskLen = masked ? 4 : 0;
      const frameLen = headerLen + maskLen + payloadLen;
      if (buf.length - cursor < frameLen) break;

      let payload = buf.subarray(cursor + headerLen + maskLen, cursor + frameLen);
      if (masked) {
        const mask = buf.subarray(cursor + headerLen, cursor + headerLen + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i] ^ mask[i & 3];
        }
        payload = unmasked;
      } else {
        payload = Buffer.from(payload);
      }

      cursor += frameLen;

      if (opcode === 0x08) {
        this.close();
        return;
      }
      if (opcode === 0x09) {
        this._sendFrame(0x0a, payload);
        continue;
      }
      if (opcode === 0x0a) {
        this.emit('pong');
        continue;
      }

      if (opcode !== 0x00) {
        this.fragmentOpcode = opcode;
        this.fragments = [payload];
        this.fragmentBytes = payload.length;
      } else {
        this.fragments.push(payload);
        this.fragmentBytes += payload.length;
        if (this.fragmentBytes > MAX_WS_PAYLOAD_BYTES) {
          this.close();
          return;
        }
      }

      if (fin) {
        const full = this.fragments.length === 1 ? this.fragments[0] : Buffer.concat(this.fragments, this.fragmentBytes);
        const op = this.fragmentOpcode;
        this.fragments = [];
        this.fragmentBytes = 0;
        this.fragmentOpcode = 0;
        if (op === 0x01) {
          this.emit('message', full.toString('utf8'));
        }
      }
    }

    if (cursor > 0) {
      const rest = buf.subarray(cursor);
      if (rest.length > 0) {
        this.chunks = [Buffer.from(rest)];
        this.bufferedBytes = rest.length;
      } else {
        this.chunks = [];
        this.bufferedBytes = 0;
      }
    }
  }
}

export class LocalWsServer extends EventEmitter {
  constructor() {
    super();
    this.server = null;
    this.nextClientId = 1;
    this.clients = new Map();
  }

  listen(port, host = '127.0.0.1') {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ service: 'antigravity-computer-use-ws-bridge', clients: this.clients.size }));
      });

      this.server.on('upgrade', (req, socket) => {
        const key = req.headers['sec-websocket-key'];
        if (!key) {
          socket.destroy();
          return;
        }
        const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
        socket.write(
          'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
        );
        socket.setNoDelay(true);
        const id = `browser_${this.nextClientId++}`;
        const conn = new WsConnection(socket, id, req);
        this.clients.set(id, conn);
        conn.on('close', () => {
          this.clients.delete(id);
          this.emit('disconnection', conn);
        });
        this.emit('connection', conn);
      });

      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        this.server.removeListener('error', reject);
        resolve();
      });
    });
  }

  close() {
    for (const c of this.clients.values()) c.close();
    this.clients.clear();
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }
}
