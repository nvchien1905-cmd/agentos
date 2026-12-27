'use strict';
const fs = require('fs');

// KHỞI ĐỘNG LẠI KHI RẢNH: đổi cấu hình bot (Cài đặt → AI/khóa, tài nguyên chung, giới hạn) mà bot đang làm dở việc thì agentctl KHÔNG cắt ngang,
// chỉ để lại tệp <HOME>/.restart-pending. Bot tự kiểm mỗi 10 giây: hết việc đang chạy/chờ (kể cả 1 phút nghỉ giữa 2 phiên nhiệm vụ) thì tự dừng êm,
// systemd (Restart=always) bật lại ngay với cấu hình mới. Bận liên tục quá MAX_WAIT_MS thì vẫn khởi động lại (cấu hình mới không bị treo mãi).
// (Chủ máy 27/12/2026: lưu cấu hình lúc 17:57 làm đứt phiên dựng video đang chạy.)
const MAX_WAIT_MS = 12 * 3600000;

function createRestartWatch(o) {
  const file = o.file, busy = o.busy, restart = o.restart, log = o.log || (() => {}), now = o.now || Date.now, maxWaitMs = o.maxWaitMs || MAX_WAIT_MS;
  let fired = false;
  // Cờ ".restart-watch": báo cho agentctl/trình cập nhật biết bot này BIẾT tự khởi động lại khi rảnh (bản cũ không có cờ → vẫn restart ngay như trước, tránh bot kẹt bản cũ)
  if (o.flag) { try { fs.writeFileSync(o.flag, String(now()) + '\n'); } catch (e) { /* bỏ qua */ } }
  function check() {
    if (fired || !file) return false;
    let at;
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8') || '{}'); at = Number(j.at) || now(); } catch (e) { if (e && e.code === 'ENOENT') return false; at = now(); }
    let b = false; try { b = !!busy(); } catch (e) { b = false; }
    const waited = now() - at;
    if (b && waited < maxWaitMs) return false;
    fired = true;
    try { fs.unlinkSync(file); } catch (e) { /* bỏ qua */ }
    log(b ? 'cấu hình mới đã chờ ' + Math.round(waited / 3600000) + ' giờ mà bot vẫn bận → khởi động lại để áp dụng' : 'hết việc đang làm → tự khởi động lại để áp cấu hình mới');
    try { restart(); } catch (e) { log('tự khởi động lại lỗi: ' + e.message); }
    return true;
  }
  return { check };
}

module.exports = { createRestartWatch, MAX_WAIT_MS };
