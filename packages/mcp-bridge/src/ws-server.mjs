import http from 'node:http';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class WsConnection extends EventEmitter {
  constructor(socket, id, req) {
    super();
    this.socket = socket;
    this.id = id;
    this.req = req;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOpcode = 0;
    this.closed = false;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._emitClose());
    socket.on('error', () => this._emitClose());
  }

  _emitClose() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
  }

  send(text) {
    if (this.closed || this.socket.destroyed) return;
    const payload = Buffer.from(String(text), 'utf8');
    this._sendFrame(0x01, payload);
  }

  ping() {
    if (this.closed || this.socket.destroyed) return;
    this._sendFrame(0x09, Buffer.alloc(0));
  }

  close() {
    if (this.closed) return;
    try {
      this._sendFrame(0x08, Buffer.alloc(0));
    } catch {}
    this.socket.end();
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
    this.socket.write(Buffer.concat([header, payload]));
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) return;

      let payload = this.buffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i] ^ mask[i & 3];
        }
        payload = unmasked;
      } else {
        payload = Buffer.from(payload);
      }

      this.buffer = this.buffer.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x08) {
        this.close();
        return;
      }
      if (opcode === 0x09) {
        this._sendFrame(0x0a, payload);
        continue;
      }
      if (opcode === 0x0a) {
        continue;
      }

      if (opcode !== 0x00) {
        this.fragmentOpcode = opcode;
        this.fragments = [payload];
      } else {
        this.fragments.push(payload);
      }

      if (fin) {
        const full = Buffer.concat(this.fragments);
        const op = this.fragmentOpcode;
        this.fragments = [];
        this.fragmentOpcode = 0;
        if (op === 0x01) {
          this.emit('message', full.toString('utf8'));
        }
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
