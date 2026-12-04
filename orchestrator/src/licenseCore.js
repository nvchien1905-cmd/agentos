'use strict';
const crypto = require('crypto');

// BẢN QUYỀN AGENTOS — phần dùng chung cho máy khách (kiểm tra) và máy chủ cấp phép (ký).
// Mô hình giá (chủ máy chốt): 6 THÁNG ĐẦU MIỄN PHÍ (183 ngày) kể từ lần kích hoạt đầu, các năm sau 1.990.000đ/năm, mua TRỌN ĐỜI 15.990.000đ. Thu tiền qua SePay (chuyển khoản ngân hàng, đối chiếu theo nội dung).
// Giấy phép = JSON có chữ ký Ed25519 (khóa riêng chỉ nằm ở máy chủ cấp phép), gắn với MÃ MÁY (băm của /etc/machine-id, không lộ mã gốc).
const PLANS = { year: { price: 1990000, label: 'Gia hạn 1 năm' }, life: { price: 15990000, label: 'Mua trọn đời' } };
const TRIAL_DAYS = 183;       // 6 tháng miễn phí (chủ máy chốt 05/12/2026; trước đó là 1 năm)
const GRACE_DAYS = 7;      // quá hạn vẫn chạy thêm ngần ấy ngày (mất mạng / máy chủ cấp phép trục trặc / khách đang chuyển khoản)
const WARN_DAYS = 30;      // báo trước ngần ấy ngày
const DAY = 86400000;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// Mã máy dạng AOS + 10 ký tự (A-Z, 2-7): đủ ngắn để ghi vào nội dung chuyển khoản, bank không làm mất ký tự.
function machineCode(raw) {
  const h = crypto.createHash('sha256').update('agentos-license:' + String(raw || '').trim()).digest();
  let out = ''; for (let i = 0; i < 10; i++) out += B32[h[i] % 32];
  return 'AOS' + out;
}

const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// payload: { code, plan:'trial'|'year'|'life', expires: ISO|null (null = trọn đời), issued: ISO }
function sign(payload, privPem) {
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.sign(null, Buffer.from(body), crypto.createPrivateKey(privPem));
  return body + '.' + b64u(sig);
}
function verify(token, pubPem) {
  try {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    if (!crypto.verify(null, Buffer.from(body), crypto.createPublicKey(pubPem), unb64u(sig))) return null;
    const p = JSON.parse(unb64u(body).toString('utf8'));
    return p && typeof p === 'object' && /^AOS[A-Z2-7]{10}$/.test(String(p.code)) ? p : null;
  } catch (e) { return null; }
}

// Trạng thái từ giấy phép: ok (còn hạn) · warn (còn ≤30 ngày) · grace (quá hạn ≤7 ngày, vẫn chạy) · locked (khóa)
function status(p, now) {
  if (!p) return { state: 'locked', reason: 'none', daysLeft: 0, plan: '' };
  if (p.expires === null || p.plan === 'life') return { state: 'ok', plan: 'life', daysLeft: Infinity, expires: null };
  const exp = Date.parse(p.expires); if (!Number.isFinite(exp)) return { state: 'locked', reason: 'bad', daysLeft: 0, plan: p.plan };
  const left = Math.ceil((exp - now) / DAY);
  if (now <= exp) return { state: left <= WARN_DAYS ? 'warn' : 'ok', plan: p.plan, daysLeft: left, expires: p.expires };
  const over = Math.floor((now - exp) / DAY);
  if (over < GRACE_DAYS) return { state: 'grace', plan: p.plan, daysLeft: -over, expires: p.expires, graceLeft: GRACE_DAYS - over };
  return { state: 'locked', reason: 'expired', plan: p.plan, daysLeft: -over, expires: p.expires };
}

// Tìm mã máy trong nội dung chuyển khoản (ngân hàng hay đổi hoa/thường, chèn dấu cách/gạch)
function codeFromContent(content) {
  const t = String(content || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = t.match(/AOS([A-Z2-7]{10})/);
  return m ? 'AOS' + m[1] : null;
}
// Số tiền → gói: ≥ giá trọn đời → trọn đời; ≥ giá năm → số năm = phần nguyên (tối đa 5); dưới → không đủ
function planForAmount(amount) {
  const a = Number(amount) || 0;
  if (a >= PLANS.life.price) return { plan: 'life' };
  const years = Math.min(5, Math.floor(a / PLANS.year.price));
  return years >= 1 ? { plan: 'year', years } : null;
}
// Gia hạn: tính từ ngày hết hạn hiện tại nếu còn hạn, ngược lại từ hôm nay
function extend(expiresIso, years, now) {
  const base = Math.max(now, Date.parse(expiresIso) || 0);
  return new Date(base + years * 365 * DAY).toISOString();
}
// Ảnh QR chuyển khoản của SePay (khách quét bằng app ngân hàng, đã điền sẵn số tiền + nội dung)
function qrUrl(o) {
  return 'https://qr.sepay.vn/img?acc=' + encodeURIComponent(o.acc) + '&bank=' + encodeURIComponent(o.bank) + '&amount=' + encodeURIComponent(o.amount) + '&des=' + encodeURIComponent(o.des);
}

module.exports = { PLANS, TRIAL_DAYS, GRACE_DAYS, WARN_DAYS, DAY, machineCode, sign, verify, status, codeFromContent, planForAmount, extend, qrUrl };
