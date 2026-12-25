'use strict';
const fs = require('fs');
const path = require('path');

// ĐĂNG NHẬP ZALO TỪ TRANG CÀI ĐẶT. Trang Cài đặt (chạy bằng root) KHÔNG nối được vào Chrome của từng bot (mỗi bot một tiến trình, một hồ sơ Chrome riêng, dữ liệu cô lập),
// nên nó thả TỆP YÊU CẦU vào thư mục dữ liệu của đúng bot; bot này (vòng kiểm tra vài giây một lần) mở Zalo Web trong Chrome RIÊNG của mình, chụp ảnh trang mã QR
// và ghi kết quả ra zalo-login.json + zalo-login.png để trang Cài đặt hiển thị. Không có mật khẩu nào đi qua đây: chủ máy tự quét QR bằng điện thoại.
const REQ = 'zalo-login-request.json', RES = 'zalo-login.json', PNG = 'zalo-login.png', OPEN_REQ = 'zalo-open-request.json', OPEN_RES = 'zalo-open.json';

function createLoginPoller(o) {
  o = o || {};
  const dir = o.dir, now = o.now || Date.now, log = o.log || (() => {});
  const every = o.everyMs || 4000;
  const watchMs = o.watchMs === undefined ? 4 * 60000 : o.watchMs;   // sau khi hiện QR: tiếp tục kiểm tra chừng ấy thời gian để báo ngay khi chủ máy quét xong
  let busy = false, timer = null, watchUntil = 0;
  const write = (obj) => { try { const f = path.join(dir, RES), t = f + '.' + process.pid + '.tmp'; fs.writeFileSync(t, JSON.stringify(obj), { mode: 0o644 }); fs.renameSync(t, f); } catch (e) { log('zaloLogin: không ghi được kết quả: ' + e.message); } };
  async function tick() {
    if (busy) return { skipped: 'busy' };
    const oreq = path.join(dir, OPEN_REQ);
    if (o.openOnScreen && fs.existsSync(oreq)) {                       // "Mở Chrome của bot": đưa Chrome của bot (tab Zalo) lên màn hình thật
      busy = true;
      try {
        try { fs.unlinkSync(oreq); } catch (e) { return { skipped: 'no-delete' }; }
        let r; try { r = await o.openOnScreen(); } catch (e) { r = { ok: false, error: String((e && e.message) || e).slice(0, 160) }; }
        try { const f = path.join(dir, OPEN_RES), t = f + '.' + process.pid + '.tmp'; fs.writeFileSync(t, JSON.stringify({ at: now(), ok: !!(r && r.ok), shown: !!(r && r.shown), error: (r && r.error) || '' }), { mode: 0o644 }); fs.renameSync(t, f); } catch (e) { log('zaloLogin: không ghi được ' + OPEN_RES); }
        return { opened: !!(r && r.ok) };
      } finally { busy = false; }
    }
    const req = path.join(dir, REQ);
    if (!fs.existsSync(req)) {
      if (!watchUntil || now() > watchUntil) { watchUntil = 0; return { skipped: 'none' }; }
      busy = true;                                                    // đang chờ quét QR: kiểm lại, đã đăng nhập thì báo ngay, chưa thì làm mới ảnh (mã QR hết hạn sẽ đổi)
      try {
        const r = await o.loginShot(path.join(dir, PNG));
        if (r && r.loggedIn) { watchUntil = 0; try { fs.unlinkSync(path.join(dir, PNG)); } catch (e) { /* đã xóa */ } write({ state: 'loggedin', at: now(), n: r.n || 0, account: r.account || '' }); if (r.account && o.onLoggedIn) { try { o.onLoggedIn(r.account); } catch (e) { log('zaloLogin: ' + e.message); } } return { loggedIn: true }; }
        write({ state: 'qr', at: now() }); return { qr: true };
      } catch (e) { return { error: String((e && e.message) || e).split('\n')[0].slice(0, 200) }; }
      finally { busy = false; }
    }
    busy = true;
    try {
      try { fs.unlinkSync(req); } catch (e) { return { skipped: 'no-delete' }; }                 // không xóa được thì không xử lý (tránh lặp vô hạn)
      write({ state: 'running', at: now() });
      try { fs.unlinkSync(path.join(dir, PNG)); } catch (e) { /* chưa có */ }
      try {
        const r = await o.loginShot(path.join(dir, PNG));
        if (r && r.loggedIn) { try { fs.unlinkSync(path.join(dir, PNG)); } catch (e) { /* đã xóa */ } write({ state: 'loggedin', at: now(), n: r.n || 0, account: r.account || '' }); if (r.account && o.onLoggedIn) { try { o.onLoggedIn(r.account); } catch (e) { log('zaloLogin: ' + e.message); } } return { loggedIn: true }; }
        write({ state: 'qr', at: now() }); watchUntil = now() + watchMs; return { qr: true };
      } catch (e) {
        const m = String((e && e.message) || e).split('\n')[0].slice(0, 200);
        write({ state: 'error', at: now(), error: m }); return { error: m };
      }
    } finally { busy = false; }
  }
  function start() { if (timer) return; timer = setInterval(() => { tick().catch(() => {}); }, every); if (timer.unref) timer.unref(); }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  return { tick, start, stop };
}

module.exports = { createLoginPoller, REQ, RES, PNG, OPEN_REQ, OPEN_RES };
