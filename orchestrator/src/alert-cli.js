#!/usr/bin/env node
'use strict';
// Gửi cảnh báo Telegram cho quản trị viên khi dịch vụ lỗi liên tục (systemd OnFailure=agentos-alert@%n.service).
// Đọc TELEGRAM_TOKEN, ADMIN_USER_IDS (hoặc ALLOWED_USER_IDS) từ môi trường.
//   node src/alert-cli.js [--unit <tên dịch vụ>] "nội dung cảnh báo"
// Có --unit: chờ systemd tự chạy lại; dịch vụ đã chạy lại được thì KHÔNG báo (chỉ ghi nhật ký) — tránh báo động giả
// "đã bỏ cuộc" khi máy khựng làm mọi dịch vụ lỡ watchdog 1 lần rồi tự lên lại sau vài giây.
const { execFileSync } = require('child_process');
const { sendAlert, idsFromEnv, gaveUp, parseShow } = require('./alert-lib');

let args = process.argv.slice(2);
let unit = null;
if (args[0] === '--unit') { unit = args[1]; args = args.slice(2); }
const text = args.join(' ') || 'AgentOS: dịch vụ gặp lỗi.';
const token = process.env.TELEGRAM_TOKEN;
const ids = idsFromEnv(process.env);
if (!token || !ids.length) { console.error('Thiếu TELEGRAM_TOKEN hoặc ID quản trị viên'); process.exit(1); }

function state() {
  try { return parseShow(execFileSync('systemctl', ['show', '-p', 'ActiveState,SubState,NRestarts', unit], { encoding: 'utf8', timeout: 10000 })); }
  catch (e) { return {}; }
}

(async () => {
  if (unit) {
    await new Promise((r) => setTimeout(r, Number(process.env.ALERT_WAIT_MS) || 30000));  // RestartSec 5s + thời gian khởi động
    const st = state();
    if (!gaveUp(st)) { console.log('Bỏ qua cảnh báo: ' + unit + ' đã tự chạy lại (' + (st.ActiveState || '?') + ', lần chạy lại ' + (st.NRestarts || '?') + ')'); process.exit(0); }
  }
  const n = await sendAlert({ token, chatIds: ids, text });
  process.exit(n ? 0 : 1);
})();
