'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { createAgentScreen, frame, createParser } = require('../lib/agentscreen');

const mask = (payload, op) => {        // khung của trình duyệt: luôn che dữ liệu
  const key = crypto.randomBytes(4), d = Buffer.from(payload); for (let i = 0; i < d.length; i++) d[i] ^= key[i & 3];
  return Buffer.concat([Buffer.from([0x80 | op, 0x80 | d.length]), key, d]);
};

async function setup() {
  const got = []; let vncSock = null;
  const vnc = net.createServer((c) => { vncSock = c; c.on('data', (d) => got.push(d.toString())); }); await new Promise((r) => vnc.listen(0, '127.0.0.1', r));
  const desk = { calls: [], call: async function (req) { this.calls.push(req); return { ok: true, port: vnc.address().port }; } };
  const as = createAgentScreen({ desk });
  const srv = http.createServer(); srv.on('upgrade', (req, sock, head) => as.upgrade(req, sock, head)); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const ws = (t) => new Promise((resolve) => {
    const s = net.connect(srv.address().port, '127.0.0.1'); let buf = '';
    s.write('GET /api/agentscreen/ws?t=' + t + ' HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: abc123==\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: binary\r\n\r\n');
    s.on('data', (d) => { buf += d.toString('latin1'); if (buf.includes('\r\n\r\n')) resolve({ s, head: buf }); });
    s.on('close', () => resolve({ s, head: buf }));
  });
  return { as, desk, got, ws, vncSock: () => vncSock, close: () => { if (vncSock) vncSock.destroy(); srv.closeAllConnections(); srv.close(); vnc.close(); } };
}

test('màn hình bot: bot phụ aN và bot quản lý (main = màn hình thật); mã lạ bị từ chối; deskd được nhờ bật VNC đúng bot', async () => {
  const E = await setup();
  assert.equal((await E.as.open('a3; rm')).ok, false); assert.equal((await E.as.open('x')).ok, false);
  const r = await E.as.open('a3'); assert.equal(r.ok, true); assert.match(r.ticket, /^[0-9a-f]{36}$/); assert.equal(r.main, false);
  assert.deepEqual(E.desk.calls[0], { cmd: 'agentvnc', agent: 'a3' });
  const m = await E.as.open('main'); assert.equal(m.ok, true); assert.equal(m.main, true);
  assert.deepEqual(E.desk.calls[1], { cmd: 'agentvnc', agent: 'main' });
  E.close();
});

test('WebSocket → VNC: vé hợp lệ nối được, dữ liệu đi hai chiều đúng khung; vé dùng 1 lần; vé sai bị 403', async () => {
  const E = await setup();
  const { ticket } = await E.as.open('a3');
  const c = await E.ws(ticket);
  assert.match(c.head, /101 Switching Protocols/); assert.match(c.head, /Sec-WebSocket-Protocol: binary/);
  assert.match(c.head, new RegExp('Sec-WebSocket-Accept: ' + crypto.createHash('sha1').update('abc123==258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64').replace(/[+/=]/g, '.')));
  c.s.write(mask('RFB 003.008\n', 2));
  await new Promise((r) => setTimeout(r, 150)); assert.deepEqual(E.got, ['RFB 003.008\n']);
  const recv = new Promise((resolve) => { const feed = []; c.s.on('data', (d) => { feed.push(d); const b = Buffer.concat(feed); if (b.length >= 2 + 5) resolve(b); }); });
  E.vncSock().write('hello'); const b = await recv;
  assert.equal(b[0], 0x82); assert.equal(b[1], 5); assert.equal(b.subarray(2, 7).toString(), 'hello');
  c.s.destroy();
  const again = await E.ws(ticket); assert.match(again.head, /403/);
  assert.match((await E.ws('khongco')).head, /403/);
  E.close();
});

test('bộ giải khung: gộp mảnh, từ chối khung không che hoặc quá lớn', () => {
  const out = []; const feed = createParser((op, d) => out.push([op, d.toString()]), 100);
  const a = mask('ab', 2); a[0] &= 0x7f;                                   // mảnh đầu (fin=0)
  const b = mask('cd', 0);
  assert.equal(feed(Buffer.concat([a, b])), true); assert.deepEqual(out, [[2, 'abcd']]);
  assert.equal(feed(frame(Buffer.from('x'), 2)), false, 'khung không che là sai');
  assert.equal(createParser(() => {}, 3)(mask('quá dài', 2)), false);
});
