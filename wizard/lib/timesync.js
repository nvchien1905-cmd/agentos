'use strict';
// ĐỒNG BỘ GIỜ MÁY: AgentOS không cài dịch vụ NTP, máy có đồng hồ phần cứng sai (vd. chạy nhanh 7 tiếng) thì giờ sai mãi —
// bot ghi nhầm ngày, khung giờ trực Zalo lệch, chứng chỉ/đăng nhập lỗi. Dịch vụ Cài đặt (chạy root) hỏi giờ chuẩn qua tiêu đề "Date"
// của vài trang HTTPS lớn (đi được qua mọi mạng chặn NTP), lệch quá 60 giây thì chỉnh giờ hệ thống + ghi lại vào đồng hồ phần cứng.
// Chỉ chỉnh khi ít nhất 2 nguồn khớp nhau (sai khác ≤ 5 giây) để một trang trả giờ sai không làm hỏng giờ máy.
const https = require('https');
const { execFile } = require('child_process');

const SOURCES = ['https://www.google.com/', 'https://www.cloudflare.com/', 'https://www.microsoft.com/', 'https://zalo.me/'];
const MAX_SKEW_MS = 60000, AGREE_MS = 5000;

function askDate(url, timeoutMs) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const req = https.request(url, { method: 'HEAD', timeout: timeoutMs || 8000 }, (res) => {
      const t1 = Date.now(); res.resume();
      const d = Date.parse(res.headers.date || '');
      resolve(Number.isFinite(d) ? { url, offset: d + 500 - (t0 + t1) / 2 } : null);   // Date chỉ chính xác tới giây: cộng nửa giây
    });
    req.on('timeout', () => req.destroy()); req.on('error', () => resolve(null)); req.end();
  });
}

// Từ các độ lệch đo được → độ lệch tin được (trung vị) nếu ≥ 2 nguồn khớp quanh trung vị, ngược lại null
function agreedOffset(offsets) {
  const v = offsets.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length < 2) return null;
  const med = v[Math.floor(v.length / 2)];
  return v.filter((x) => Math.abs(x - med) <= AGREE_MS).length >= 2 ? med : null;
}

function createTimeSync(o) {
  o = o || {};
  const log = o.log || ((s) => console.log('[giờ máy] ' + s));
  const ask = o.ask || askDate, sources = o.sources || SOURCES;
  const run = o.run || ((cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 15000 }, (e, out, err) => resolve({ ok: !e, out: String(out || ''), err: String(err || (e && e.message) || '') }))));
  let last = null;
  async function check() {
    const got = (await Promise.all(sources.map((u) => ask(u)))).filter(Boolean);
    const off = agreedOffset(got.map((g) => g.offset));
    last = { at: Date.now(), offset: off, n: got.length, fixed: false };
    if (off === null) { log('không hỏi được giờ chuẩn (' + got.length + ' nguồn trả lời), giữ nguyên'); return last; }
    if (Math.abs(off) > MAX_SKEW_MS) {
      const target = Math.round((Date.now() + off) / 1000);
      const r = await run('date', ['-u', '-s', '@' + target]);
      if (!r.ok) { log('lệch ' + Math.round(off / 1000) + ' giây nhưng không chỉnh được: ' + r.err.slice(0, 200)); return last; }
      last.fixed = true;
      log('giờ máy lệch ' + Math.round(off / 1000) + ' giây so với giờ chuẩn → đã chỉnh');
    }
    // Đồng hồ phần cứng (RTC) lệch giờ hệ thống (đã đúng) → ghi lại, để khởi động lại máy không sai giờ nữa
    const rtc = readRtc();
    if (last.fixed || (rtc !== null && Math.abs(rtc - Date.now()) > MAX_SKEW_MS)) {
      let w = await run('hwclock', ['--systohc', '--utc']);
      if (!w.ok) w = await run('sh', ['-c', 'timedatectl set-time "$(date "+%Y-%m-%d %H:%M:%S")"']);     // máy không có hwclock: systemd-timedated ghi RTC
      last.rtcFixed = w.ok;
      if (!last.fixed) log('đồng hồ phần cứng lệch ' + Math.round((rtc - Date.now()) / 1000) + ' giây → ' + (w.ok ? 'đã ghi lại' : 'không ghi được: ' + w.err.slice(0, 160)));
    }
    return last;
  }
  function readRtc() { if (o.readRtc) return o.readRtc(); try { const v = Number(require('fs').readFileSync('/sys/class/rtc/rtc0/since_epoch', 'utf8')); return v > 0 ? v * 1000 : null; } catch (e) { return null; } }
  let timer = null, first = null;
  return {
    check,
    status: () => last,
    start(everyMs, delayMs) {
      first = setTimeout(() => check().catch(() => {}), delayMs == null ? 15000 : delayMs); if (first.unref) first.unref();
      timer = setInterval(() => check().catch(() => {}), everyMs || 3 * 3600000); if (timer.unref) timer.unref();
    },
    stop() { if (timer) clearInterval(timer); if (first) clearTimeout(first); },
  };
}

module.exports = { createTimeSync, agreedOffset, askDate, MAX_SKEW_MS };
