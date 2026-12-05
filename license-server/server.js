#!/usr/bin/env node
'use strict';
// MÁY CHỦ CẤP PHÉP AGENTOS (chạy trên VPS của chủ dự án, KHÔNG đóng gói vào máy khách).
//  - POST /api/check  {code}  → giấy phép có chữ ký + thông tin thanh toán (lần đầu: tạo thiết bị, tặng 6 tháng miễn phí)
//  - POST /api/sepay          → webhook của SePay (Authorization: Apikey <SEPAY_API_KEY>): thấy tiền vào có nội dung chứa mã máy → tự gia hạn / trọn đời
//  - GET  /admin/devices, POST /admin/grant  (tiêu đề x-admin-key) — xem thiết bị, tặng thêm năm / trọn đời / thu hồi
// Cấu hình qua biến môi trường: PORT, DATA_FILE, PRIVATE_KEY_FILE, SEPAY_API_KEY, BANK_ACC, BANK_NAME, ADMIN_KEY.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const core = require('../orchestrator/src/licenseCore');

const DAY = core.DAY;

function createLicenseServer(o) {
  o = o || {};
  const now = o.now || Date.now;
  const privPem = o.privPem, apiKey = String(o.sepayKey || ''), adminKey = String(o.adminKey || '');
  const bank = { acc: o.bankAcc || '', name: o.bankName || '' };
  const file = o.dataFile || '';
  let db = { devices: {}, txns: {} };
  try { if (file && fs.existsSync(file)) db = Object.assign(db, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (e) { /* bắt đầu mới */ }
  const save = () => { if (!file) return; fs.mkdirSync(path.dirname(file), { recursive: true }); const t = file + '.tmp'; fs.writeFileSync(t, JSON.stringify(db), { mode: 0o600 }); fs.renameSync(t, file); };
  const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

  function device(code, create) {
    let d = db.devices[code];
    if (!d && create) { d = db.devices[code] = { code, first: new Date(now()).toISOString(), expires: new Date(now() + core.TRIAL_DAYS * DAY).toISOString(), life: false, revoked: false, payments: [], seen: 0 }; }
    return d;
  }
  const licenseOf = (d) => core.sign({ code: d.code, plan: d.life ? 'life' : (d.payments.length ? 'year' : 'trial'), expires: d.life ? null : d.expires, issued: new Date(now()).toISOString() }, privPem);
  function payInfo(code) {
    const mk = (plan) => ({ plan, label: core.PLANS[plan].label, amount: core.PLANS[plan].price, content: code, qr: core.qrUrl({ acc: bank.acc, bank: bank.name, amount: core.PLANS[plan].price, des: code }) });
    return { bankAcc: bank.acc, bankName: bank.name, content: code, options: [mk('year'), mk('life')] };
  }

  function check(body) {
    const code = String((body && body.code) || '');
    if (!/^AOS[A-Z2-7]{10}$/.test(code)) return { status: 400, body: { error: 'Mã máy không hợp lệ' } };
    const d = device(code, true); d.seen = now(); d.version = String((body && body.version) || '').slice(0, 20); d.name = String((body && body.name) || d.name || '').slice(0, 60);
    save();
    if (d.revoked) return { status: 403, body: { error: 'Giấy phép đã bị thu hồi', revoked: true, time: new Date(now()).toISOString(), pay: payInfo(code) } };
    return { status: 200, body: { license: licenseOf(d), time: new Date(now()).toISOString(), pay: payInfo(code) } };
  }

  // Một giao dịch SePay: { id, transferType:'in', transferAmount, content, ... }. Trả { ok, applied, why }.
  function payment(tx) {
    if (!tx || String(tx.transferType || 'in') !== 'in') return { ok: true, applied: false, why: 'không phải tiền vào' };
    const id = String(tx.id || tx.referenceCode || ''); if (!id) return { ok: false, applied: false, why: 'thiếu mã giao dịch' };
    if (db.txns[id]) return { ok: true, applied: false, why: 'đã xử lý' };           // SePay có thể gửi lại: không cộng hai lần
    const code = core.codeFromContent(tx.content || tx.description);
    const amount = Number(tx.transferAmount) || 0;
    const rec = { at: new Date(now()).toISOString(), amount, code: code || '', content: String(tx.content || '').slice(0, 200) };
    const d = code && db.devices[code];
    if (!d) { db.txns[id] = Object.assign(rec, { result: code ? 'máy chưa đăng ký' : 'không có mã máy' }); save(); return { ok: true, applied: false, why: db.txns[id].result }; }
    const pl = core.planForAmount(amount);
    if (!pl) { db.txns[id] = Object.assign(rec, { result: 'số tiền chưa đủ gói nào' }); save(); return { ok: true, applied: false, why: 'chưa đủ tiền' }; }
    if (pl.plan === 'life') { d.life = true; d.revoked = false; } else { d.expires = core.extend(d.expires, pl.years, now()); d.revoked = false; }
    d.payments.push({ id, amount, plan: pl.plan, years: pl.years || 0, at: rec.at });
    db.txns[id] = Object.assign(rec, { result: pl.plan === 'life' ? 'trọn đời' : '+' + pl.years + ' năm' });
    save();
    return { ok: true, applied: true, plan: pl.plan, code };
  }

  const json = (res, st, b) => { const s = JSON.stringify(b); res.writeHead(st, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(s); };
  const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 100000) req.destroy(); }); req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve(null); } }); req.on('error', () => resolve(null)); });
  const adminOk = (req) => adminKey && eq(req.headers['x-admin-key'] || '', adminKey);

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    if (req.method === 'GET' && p === '/health') return json(res, 200, { ok: true });
    if (req.method === 'POST' && p === '/api/check') { const b = await readBody(req); if (!b) return json(res, 400, { error: 'JSON sai' }); const r = check(b); return json(res, r.status, r.body); }
    if (req.method === 'POST' && p === '/api/sepay') {
      const auth = String(req.headers.authorization || '');
      if (!apiKey || !eq(auth, 'Apikey ' + apiKey)) return json(res, 401, { success: false });
      const b = await readBody(req); if (!b) return json(res, 400, { success: false });
      const r = payment(b);
      return json(res, 200, { success: r.ok });                                  // SePay cần {"success":true} mới coi là đã nhận
    }
    if (p.startsWith('/admin/')) {
      if (!adminOk(req)) return json(res, 401, { error: 'sai khóa quản trị' });
      if (req.method === 'GET' && p === '/admin/devices') return json(res, 200, { devices: Object.values(db.devices).map((d) => ({ code: d.code, name: d.name || '', first: d.first, expires: d.life ? 'trọn đời' : d.expires, revoked: d.revoked, seen: d.seen ? new Date(d.seen).toISOString() : '', version: d.version || '', payments: d.payments.length })) });
      if (req.method === 'POST' && p === '/admin/grant') {
        const b = await readBody(req) || {}; const d = db.devices[String(b.code)];
        if (!d) return json(res, 404, { error: 'không có máy này' });
        if (b.revoke) d.revoked = true; else if (b.restore) d.revoked = false;
        if (b.life) d.life = true; else if (Number(b.years) > 0) d.expires = core.extend(d.expires, Math.min(10, Number(b.years)), now());
        save(); return json(res, 200, { ok: true });
      }
    }
    return json(res, 404, { error: 'không có' });
  }
  const server = http.createServer((req, res) => { handle(req, res).catch(() => json(res, 500, { error: 'lỗi máy chủ' })); });
  return { server, check, payment, db: () => db, handle };
}

if (require.main === module) {
  const e = process.env;
  const need = ['PRIVATE_KEY_FILE', 'SEPAY_API_KEY', 'BANK_ACC', 'BANK_NAME', 'ADMIN_KEY'].filter((k) => !e[k]);
  if (need.length) { console.error('Thiếu biến môi trường: ' + need.join(', ')); process.exit(2); }
  const s = createLicenseServer({ privPem: fs.readFileSync(e.PRIVATE_KEY_FILE, 'utf8'), sepayKey: e.SEPAY_API_KEY, adminKey: e.ADMIN_KEY, bankAcc: e.BANK_ACC, bankName: e.BANK_NAME, dataFile: e.DATA_FILE || path.join(__dirname, 'data', 'licenses.json') });
  s.server.listen(Number(e.PORT) || 3600, '127.0.0.1', () => console.log('Máy chủ cấp phép AgentOS chạy ở cổng ' + (Number(e.PORT) || 3600)));
}
module.exports = { createLicenseServer };
