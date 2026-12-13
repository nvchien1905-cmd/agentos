'use strict';
// Máy khách của trợ lý màn hình (deskd, chạy bằng root): gửi một lệnh cố định, nhận kết quả JSON.
// Bot quản lý nối /run/agentos/desk.sock. Bot phụ (AGENT_ID=a1…) nối Ổ CẮM RIÊNG /run/agentos/desk-<mã>.sock: deskd lấy danh tính bot từ ổ cắm
// (chỉ tài khoản agentos-<mã> nối được), nên bot không thể điều khiển màn hình của bot khác hay màn hình thật của chủ máy dù yêu cầu ghi gì.
const net = require('net');
const AGENT_RE = /^a\d{1,3}$/;

const socketFor = (agent) => (AGENT_RE.test(agent) ? '/run/agentos/desk-' + agent + '.sock' : '/run/agentos/desk.sock');

function createDeskClient(sock, opts) {
  const agent = String((opts && opts.agent) || process.env.AGENT_ID || '');
  const path = sock || process.env.DESK_SOCKET || socketFor(agent);
  return {
    path,
    call(req, timeoutMs) {
      // Trường agent/vscreen chỉ để tương thích deskd cũ; deskd mới bỏ qua và dùng danh tính của ổ cắm.
      if (AGENT_RE.test(agent) && req && req.agent === undefined) { req = Object.assign({}, req, { agent, vscreen: true }); delete req.slot; }
      return new Promise((resolve) => {
        const c = net.connect(path);
        let buf = '', done = false;
        const fin = (r) => { if (!done) { done = true; clearTimeout(t); try { c.destroy(); } catch (e) { /* */ } resolve(r); } };
        const t = setTimeout(() => fin({ ok: false, error: 'Trợ lý màn hình không trả lời kịp.' }), timeoutMs || 60000);
        c.setEncoding('utf8');
        c.on('connect', () => c.write(JSON.stringify(req) + '\n'));
        c.on('data', (d) => { buf += d; });
        c.on('end', () => { try { fin(JSON.parse(buf)); } catch (e) { fin({ ok: false, error: 'Trợ lý màn hình trả lời không đọc được.' }); } });
        c.on('error', (e) => fin({ ok: false, error: e.code === 'ENOENT' || e.code === 'ECONNREFUSED' ? 'Trợ lý màn hình (agentos-deskd) chưa chạy trên máy này (hoặc chưa có ổ cắm riêng cho bot này — khởi động lại agentos-deskd).' : e.code === 'EACCES' ? 'Bot này không có quyền nối ổ cắm màn hình ' + path + '.' : 'Lỗi trợ lý màn hình: ' + e.message }));
      });
    },
  };
}

module.exports = { createDeskClient, socketFor };
