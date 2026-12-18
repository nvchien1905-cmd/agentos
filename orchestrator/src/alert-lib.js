'use strict';

// Gửi cảnh báo Telegram độc lập với bộ điều phối (nó có thể đang hỏng): chỉ cần token và danh sách ID.
async function sendAlert({ token, chatIds, text, fetchImpl }) {
  const f = fetchImpl || fetch;
  let sent = 0;
  for (const chat_id of chatIds) {
    try {
      const r = await f('https://api.telegram.org/bot' + token + '/sendMessage', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id, text: String(text).slice(0, 3900) }),
        signal: AbortSignal.timeout(15000),
      });
      const j = await r.json();
      if (j.ok) sent++;
    } catch (e) { /* thử người kế tiếp */ }
  }
  return sent;
}

// Quản trị viên: ADMIN_USER_IDS; không đặt thì ALLOWED_USER_IDS (giống config.js).
function idsFromEnv(env) {
  const raw = env.ADMIN_USER_IDS === undefined ? env.ALLOWED_USER_IDS : env.ADMIN_USER_IDS;
  return String(raw || '').split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
}

// OnFailure= chạy ở MỖI lần dịch vụ lỗi, kể cả khi systemd sẽ tự chạy lại sau RestartSec (VD lỡ watchdog 1 lần
// do máy khựng). Chỉ báo "systemd đã bỏ cuộc" khi dịch vụ THẬT SỰ dừng hẳn (hết lượt tự chạy lại: failed/inactive).
// state = kết quả systemctl show -p ActiveState,SubState.
function gaveUp(state) {
  const a = String((state && state.ActiveState) || "");
  if (!a) return true;                                   // không đọc được trạng thái → báo cho chắc
  return a === "failed" || a === "inactive";
}

function parseShow(text) {
  const o = {};
  for (const line of String(text || "").split("\n")) { const i = line.indexOf("="); if (i > 0) o[line.slice(0, i)] = line.slice(i + 1).trim(); }
  return o;
}

module.exports = { sendAlert, idsFromEnv, gaveUp, parseShow };
