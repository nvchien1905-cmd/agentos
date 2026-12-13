'use strict';
// MÀN HÌNH RIÊNG CỦA BOT: cho chủ máy xem/điều khiển màn hình ảo của một bot phụ ngay trong trang Cài đặt (noVNC).
//  - open(bot): nhờ deskd bật VNC (x11vnc chỉ nghe 127.0.0.1) của bot, trả vé dùng 1 lần (60 giây).
//  - upgrade(req, socket, head): đổi kết nối WebSocket (?t=vé) thành đường ống tới cổng VNC đó. Chỉ chủ máy (đã kiểm ở server.js trước khi gọi).
const crypto = require('crypto');
const net = require('net');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const AGENT_RE = /^a\d{1,3}$/;

// Khung WebSocket tối thiểu: server → trình duyệt (không che), trình duyệt → server (có che).
function frame(buf, op) {
  const n = buf.length; let h;
  if (n < 126) h = Buffer.from([0x80 | op, n]);
  else if (n < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(n, 2); }
  else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([h, buf]);
}
// Bộ giải khung: gọi on(op, payload) cho mỗi tin trọn vẹn (gộp phần mảnh).
function createParser(on, maxBytes) {
  let buf = Buffer.alloc(0), parts = [], partOp = 0, partLen = 0;
  return function feed(chunk) {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return true;
      const fin = !!(buf[0] & 0x80), op = buf[0] & 0x0f, masked = !!(buf[1] & 0x80);
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return true; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return true; const b = buf.readBigUInt64BE(2); if (b > BigInt(maxBytes)) return false; len = Number(b); off = 10; }
      if (len > maxBytes) return false;
      if (!masked) return false;                                         // trình duyệt luôn che dữ liệu
      if (buf.length < off + 4 + len) return true;
      const mask = buf.subarray(off, off + 4); const data = Buffer.from(buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(off + 4 + len);
      if (op >= 8) { on(op, data); continue; }                          // đóng / ping / pong
      if (op !== 0) { parts = []; partOp = op; partLen = 0; }
      parts.push(data); partLen += data.length; if (partLen > maxBytes) return false;
      if (fin) { const all = Buffer.concat(parts); parts = []; on(partOp, all); }
    }
  };
}

function createAgentScreen(o) {
  o = o || {};
  const desk = o.desk, now = o.now || Date.now, connect = o.connect || ((port) => net.connect(port, '127.0.0.1'));
  const tickets = new Map();                                            // vé → { port, bot, exp }
  const sweep = () => { const t = now(); for (const [k, v] of tickets) if (v.exp < t) tickets.delete(k); };

  async function open(bot) {
    bot = String(bot || '');
    // 'main' = bot quản lý: làm việc trên màn hình thật của chủ máy (deskd bật VNC của phiên đang đăng nhập)
    if (bot !== 'main' && !AGENT_RE.test(bot)) return { ok: false, error: 'Mã bot không hợp lệ.' };
    const r = await desk.call({ cmd: 'agentvnc', agent: bot }, 60000);
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'Không bật được màn hình riêng của bot.' };
    sweep();
    const ticket = crypto.randomBytes(18).toString('hex');
    tickets.set(ticket, { port: r.port, bot, exp: now() + 60000 });
    return { ok: true, ticket, width: r.width || 1366, height: r.height || 768, wm: r.wm !== false, wmLog: r.wmLog || '', main: bot === 'main' };
  }

  function upgrade(req, socket, head) {
    const bad = (code) => { try { socket.end('HTTP/1.1 ' + code + '\r\nConnection: close\r\n\r\n'); } catch (e) { /* bỏ */ } };
    const url = new URL(req.url, 'http://x');
    const key = req.headers['sec-websocket-key'];
    if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket' || !key) return bad('400 Bad Request');
    sweep();
    const tk = url.searchParams.get('t') || '', v = tickets.get(tk);
    if (!v) return bad('403 Forbidden');
    tickets.delete(tk);                                                  // dùng một lần
    const proto = String(req.headers['sec-websocket-protocol'] || '').split(',').map((x) => x.trim()).includes('binary') ? 'Sec-WebSocket-Protocol: binary\r\n' : '';
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    const vnc = connect(v.port);
    let live = true;
    const end = () => { if (!live) return; live = false; try { vnc.destroy(); } catch (e) { /* bỏ */ } try { socket.destroy(); } catch (e) { /* bỏ */ } };
    vnc.on('error', end); vnc.on('close', end); socket.on('error', end); socket.on('close', end);
    vnc.once('connect', () => {
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n' + proto + '\r\n');
      const feed = createParser((op, data) => {
        if (op === 8) { try { socket.write(frame(Buffer.alloc(0), 8)); } catch (e) { /* bỏ */ } end(); }
        else if (op === 9) socket.write(frame(data, 10));
        else if (op === 1 || op === 2) vnc.write(data);
      }, 4 * 1024 * 1024);
      const onData = (c) => { if (!feed(c)) end(); };
      if (head && head.length) onData(head);
      socket.on('data', onData);
      vnc.on('data', (c) => { if (live) socket.write(frame(c, 2)); });
    });
  }
  return { open, upgrade, _tickets: tickets };
}

module.exports = { createAgentScreen, frame, createParser };
