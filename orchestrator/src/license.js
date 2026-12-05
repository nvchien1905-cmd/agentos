'use strict';
const fs = require('fs');
const path = require('path');
const core = require('./licenseCore');

// KIỂM TRA BẢN QUYỀN TRÊN MÁY KHÁCH. Mỗi vài giờ hỏi máy chủ cấp phép (LICENSE_URL); nhận giấy phép có chữ ký, lưu lại, ghi trạng thái ra license-state.json
// để trang Cài đặt hiện màn hình khóa + mã QR. Mất mạng thì dùng giấy phép đã lưu; quá hạn có thêm 7 ngày ân hạn rồi mới khóa.
// TẮT mặc định: chỉ bật khi có LICENSE_URL (máy của chủ, máy chưa bán không bị khóa).
const FIRST_RUN_GRACE_DAYS = 14;        // chưa từng kích hoạt được (mất mạng ngay từ đầu): cho chạy thử tối đa ngần ấy ngày rồi khóa
const STATE = 'license-state.json', LIC = 'license.json';

function createLicense(o) {
  o = o || {};
  const dir = o.dir, now = o.now || Date.now, log = o.log || (() => {});
  const url = String(o.url || '').replace(/\/+$/, '');
  const enabled = !!url && o.enabled !== false;
  const fetchFn = o.fetch || (typeof fetch === 'function' ? fetch : null);
  const code = core.machineCode(o.machineRaw);
  const pubPem = o.pubPem;
  let saved = null, timer = null, busy = false;

  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; } };
  const writeJson = (f, obj) => { try { fs.mkdirSync(dir, { recursive: true }); const p = path.join(dir, f), t = p + '.' + process.pid + '.tmp'; fs.writeFileSync(t, JSON.stringify(obj), { mode: 0o644 }); fs.renameSync(t, p); } catch (e) { log('bản quyền: không ghi được ' + f + ': ' + e.message); } };
  saved = readJson(LIC) || { firstRun: now(), token: '', pay: null, checkedAt: 0 };
  if (!saved.firstRun) saved.firstRun = now();

  // Giờ dùng để tính hạn: không bao giờ lùi dưới mốc lớn nhất từng thấy (chống chỉnh đồng hồ máy lùi lại để kéo dài hạn). Hỏi được máy chủ cấp phép thì lấy giờ máy chủ làm chuẩn.
  let lastSaved = saved.maxSeen || 0;
  function eff() { const n = now(); if (n > (saved.maxSeen || 0)) saved.maxSeen = n; return Math.max(n, saved.maxSeen || 0); }

  // Trạng thái hiện tại (tính lại theo giờ hiện tại, không cần gọi mạng)
  function state() {
    if (!enabled) return { state: 'off', code, locked: false };
    const T = eff();
    const p = core.verify(saved.token, pubPem);
    const good = p && p.code === code ? p : null;                        // giấy phép của máy khác / sửa tay → coi như không có
    let st;
    if (good) st = core.status(good, T);
    else {
      const left = FIRST_RUN_GRACE_DAYS - Math.floor((T - saved.firstRun) / core.DAY);
      st = left > 0 ? { state: 'grace', plan: 'chua-kich-hoat', daysLeft: -0, graceLeft: left, reason: 'unactivated' } : { state: 'locked', reason: 'unactivated', plan: '', daysLeft: 0 };
    }
    return Object.assign({ code, locked: st.state === 'locked', pay: saved.pay || null, checkedAt: saved.checkedAt || 0 }, st);
  }
  const publish = () => { const s = state(); writeJson(STATE, s); if ((saved.maxSeen || 0) - lastSaved > 600000) { lastSaved = saved.maxSeen; writeJson(LIC, saved); } return s; };

  // Hỏi máy chủ cấp phép. Lỗi mạng → giữ giấy phép cũ.
  async function check() {
    if (!enabled || !fetchFn) return state();
    if (busy) return state();
    busy = true;
    try {
      const r = await fetchFn(url + '/api/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, version: o.version || '', name: o.name || '' }), signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
      const j = await r.json().catch(() => null);
      if (j && j.pay) saved.pay = j.pay;
      const srv = j && j.time ? Date.parse(j.time) : NaN; if (Number.isFinite(srv)) { saved.maxSeen = srv; lastSaved = srv; }     // giờ máy chủ là chuẩn (kể cả khi đồng hồ máy khách chạy nhanh)
      if (r.status === 200 && j && j.license && core.verify(j.license, pubPem)) { saved.token = j.license; saved.checkedAt = now(); }
      else if (r.status === 403 && j && j.revoked) { saved.token = ''; saved.firstRun = 1; }     // thu hồi: khóa ngay
      writeJson(LIC, saved);
    } catch (e) { log('bản quyền: chưa hỏi được máy chủ cấp phép (' + String(e && e.message || e).split('\n')[0] + ') — dùng giấy phép đã lưu'); }
    finally { busy = false; }
    return publish();
  }

  // Vòng nền: bình thường 6 giờ/lần; đang khóa thì 20 giây/lần để khách trả tiền xong là mở lại ngay.
  function start() {
    if (!enabled || timer) return;
    const loop = async () => { let s; try { s = await check(); } catch (e) { s = state(); } timer = setTimeout(loop, s.locked ? 20000 : 6 * 3600000); if (timer.unref) timer.unref(); };
    publish(); loop();
  }
  function stop() { if (timer) { clearTimeout(timer); timer = null; } }

  // Tin nhắn khi bị khóa
  function lockText() {
    const s = state(), pay = saved.pay;
    let t = '🔒 AgentOS đã hết hạn bản quyền nên tạm dừng. Dữ liệu của anh vẫn được giữ nguyên.\nMã máy: ' + code;
    if (pay && pay.options) {
      t += '\nGia hạn: chuyển khoản tới ' + (pay.bankName || '') + ' ' + (pay.bankAcc || '') + ', NỘI DUNG phải ghi đúng: ' + code;
      for (const op of pay.options) t += '\n• ' + op.label + ': ' + String(op.amount).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';
      t += '\nChuyển xong máy tự mở lại sau ít phút.';
    } else t += '\nChưa kết nối được máy chủ cấp phép, anh kiểm tra mạng hoặc liên hệ nhà cung cấp.';
    return t;
  }

  // Trả lời /banquyen, /giahan: tình trạng + cách gia hạn
  function statusText() {
    if (!enabled) return 'ℹ️ Máy này chưa bật quản lý bản quyền.';
    const s = state(), d = (iso) => String(iso || '').slice(0, 10);
    const NL = String.fromCharCode(10); let t = 'Mã máy: ' + code + NL;
    if (s.plan === 'life') t += '✅ Bản quyền TRỌN ĐỜI.';
    else if (s.state === 'ok' || s.state === 'warn') t += (s.state === 'warn' ? '⚠️ Sắp hết hạn: ' : '✅ Còn hạn: ') + 'đến ' + d(s.expires) + ' (còn ' + s.daysLeft + ' ngày). ' + (s.plan === 'trial' ? 'Đang trong thời gian dùng miễn phí.' : '');
    else if (s.state === 'grace') t += '⚠️ Đã hết hạn, đang trong thời gian ân hạn' + (s.graceLeft ? ' (còn ' + s.graceLeft + ' ngày)' : '') + '.';
    else t += '🔒 Đã hết hạn và bị khóa.';
    if ((s.state !== 'ok' || s.plan === 'trial') && saved.pay && saved.pay.options) { t += NL + 'Gia hạn: chuyển khoản ' + (saved.pay.bankName || '') + ' ' + (saved.pay.bankAcc || '') + ', nội dung ghi đúng ' + code + '.'; for (const op of saved.pay.options) t += NL + '• ' + op.label + ': ' + Number(op.amount).toLocaleString('vi-VN') + 'đ'; }
    return t;
  }

  return { enabled, code, state, check, start, stop, lockText, statusText, publish };
}

module.exports = { createLicense, FIRST_RUN_GRACE_DAYS };
