'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const core = require('../src/licenseCore');
const { createLicense } = require('../src/license');
const { createLicenseServer } = require('../../license-server/server');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }), PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' });
const D = core.DAY;

test('mã máy: ổn định, đúng dạng, máy khác mã khác; ký/kiểm: sửa là hỏng', () => {
  const c = core.machineCode('abc'); assert.match(c, /^AOS[A-Z2-7]{10}$/); assert.equal(c, core.machineCode(' abc\n')); assert.notEqual(c, core.machineCode('abd'));
  const tok = core.sign({ code: c, plan: 'trial', expires: '2030-01-01T00:00:00.000Z', issued: 'x' }, PRIV);
  assert.equal(core.verify(tok, PUB).code, c);
  const dot = tok.indexOf('.') + 10; assert.equal(core.verify(tok.slice(0, dot) + (tok[dot] === 'A' ? 'B' : 'A') + tok.slice(dot + 1), PUB), null);
  const [b, s] = tok.split('.'); const forged = Buffer.from(JSON.stringify({ code: c, plan: 'life', expires: null })).toString('base64').replace(/=+$/, '') + '.' + s;
  assert.equal(core.verify(forged, PUB), null, 'sửa nội dung giữ chữ ký → hỏng');
  assert.equal(core.verify(tok, crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' })), null, 'sai khóa');
});

test('trạng thái: ok → warn (≤30 ngày) → grace (≤7 ngày quá hạn) → locked; trọn đời luôn ok', () => {
  const t0 = Date.parse('2027-01-01T00:00:00Z'), exp = new Date(t0 + 100 * D).toISOString(), p = { code: 'AOSAAAAAAAAAA', plan: 'year', expires: exp };
  assert.equal(core.status(p, t0).state, 'ok');
  assert.equal(core.status(p, t0 + 80 * D).state, 'warn');
  assert.equal(core.status(p, t0 + 103 * D).state, 'grace'); assert.equal(core.status(p, t0 + 103 * D).graceLeft, 4);
  assert.equal(core.status(p, t0 + 108 * D).state, 'locked');
  assert.equal(core.status({ code: 'x', plan: 'life', expires: null }, t0 + 9999 * D).state, 'ok');
  assert.equal(core.status(null, t0).state, 'locked');
});

test('nội dung chuyển khoản: tìm mã dù hoa/thường, có dấu cách/gạch; số tiền → gói', () => {
  assert.equal(core.codeFromContent('MBVCB.123 aos-abcde fghi2 chuyen tien'), 'AOSABCDEFGHI2'.slice(0, 13));
  assert.equal(core.codeFromContent('khong co ma'), null);
  assert.deepEqual(core.planForAmount(1990000), { plan: 'year', years: 1 });
  assert.deepEqual(core.planForAmount(3980000), { plan: 'year', years: 2 });
  assert.deepEqual(core.planForAmount(15990000), { plan: 'life' });
  assert.deepEqual(core.planForAmount(20000000), { plan: 'life' });
  assert.equal(core.planForAmount(1000000), null);
  assert.equal(core.extend('2027-01-01T00:00:00.000Z', 1, Date.parse('2026-06-01Z')), '2028-01-01T00:00:00.000Z', 'còn hạn: cộng nối tiếp');
  assert.equal(core.extend('2020-01-01T00:00:00.000Z', 1, Date.parse('2026-06-01Z')), '2027-06-01T00:00:00.000Z', 'quá hạn: tính từ hôm nay');
});

function mkServer(t) { const now = { v: Date.parse('2026-12-04T00:00:00Z') }; const s = createLicenseServer({ privPem: PRIV, sepayKey: 'K', adminKey: 'ADM', bankAcc: '123', bankName: 'MBBank', now: () => now.v }); return { s, now }; }

test('máy chủ: lần đầu tặng 6 tháng miễn phí; QR có đúng số tiền + nội dung; mã sai bị từ chối', () => {
  const { s, now } = mkServer(); const code = core.machineCode('m1');
  const r = s.check({ code }); assert.equal(r.status, 200);
  const p = core.verify(r.body.license, PUB); assert.equal(p.plan, 'trial'); assert.equal(p.expires, new Date(now.v + core.TRIAL_DAYS * D).toISOString());
  const [y, life] = r.body.pay.options; assert.equal(y.amount, 1990000); assert.equal(life.amount, 15990000);
  assert.match(y.qr, /qr\.sepay\.vn\/img\?acc=123&bank=MBBank&amount=1990000&des=AOS/); assert.ok(y.qr.endsWith('des=' + code));
  assert.equal(s.check({ code: 'xxx' }).status, 400);
  const again = s.check({ code }); assert.equal(core.verify(again.body.license, PUB).expires, p.expires, 'gọi lại không tặng thêm');
});

test('máy chủ: SePay trả tiền → gia hạn; gửi lại cùng giao dịch không cộng hai lần; thiếu tiền / sai mã không gia hạn; trọn đời', () => {
  const { s } = mkServer(); const code = core.machineCode('m2'); s.check({ code });
  const exp0 = s.db().devices[code].expires;
  assert.equal(s.payment({ id: 1, transferType: 'in', transferAmount: 1990000, content: 'ck ' + code.toLowerCase() }).applied, true);
  const exp1 = s.db().devices[code].expires; assert.equal(Date.parse(exp1) - Date.parse(exp0), 365 * D);
  assert.equal(s.payment({ id: 1, transferType: 'in', transferAmount: 1990000, content: code }).applied, false, 'trùng giao dịch');
  assert.equal(s.db().devices[code].expires, exp1);
  assert.equal(s.payment({ id: 2, transferType: 'in', transferAmount: 500000, content: code }).applied, false, 'thiếu tiền');
  assert.equal(s.payment({ id: 3, transferType: 'in', transferAmount: 1990000, content: 'AOSZZZZZZZZZZ' }).applied, false, 'máy chưa đăng ký');
  assert.equal(s.payment({ id: 4, transferType: 'out', transferAmount: 1990000, content: code }).applied, false, 'tiền ra');
  assert.equal(s.payment({ id: 5, transferType: 'in', transferAmount: 15990000, content: code }).applied, true);
  const lic = core.verify(s.check({ code }).body.license, PUB); assert.equal(lic.plan, 'life'); assert.equal(lic.expires, null);
});

test('máy chủ qua HTTP: webhook SePay cần đúng khóa; quản trị cần khóa; thu hồi → 403', async () => {
  const { s } = mkServer(); const code = core.machineCode('m3');
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r)); const port = s.server.address().port, base = 'http://127.0.0.1:' + port;
  try {
    const post = (p, body, h) => fetch(base + p, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, h || {}), body: JSON.stringify(body) });
    assert.equal((await post('/api/sepay', { id: 9, transferAmount: 1990000, content: code })).status, 401);
    assert.equal((await post('/api/sepay', { id: 9 }, { authorization: 'Apikey sai' })).status, 401);
    await post('/api/check', { code });
    const ok = await post('/api/sepay', { id: 10, transferType: 'in', transferAmount: 1990000, content: code }, { authorization: 'Apikey K' });
    assert.equal(ok.status, 200); assert.deepEqual(await ok.json(), { success: true });
    assert.equal((await fetch(base + '/admin/devices')).status, 401);
    const list = await (await fetch(base + '/admin/devices', { headers: { 'x-admin-key': 'ADM' } })).json(); assert.equal(list.devices[0].payments, 1);
    await post('/admin/grant', { code, revoke: true }, { 'x-admin-key': 'ADM' });
    const rv = await post('/api/check', { code }); assert.equal(rv.status, 403); assert.equal((await rv.json()).revoked, true);
  } finally { s.server.close(); }
});

function mkClient(extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-')); const now = { v: Date.parse('2026-12-04T00:00:00Z') };
  const { s } = mkServer(); const srvNow = s;
  const fetchFn = async (u, init) => { if (extra && extra.down) throw new Error('mất mạng'); const body = JSON.parse(init.body); const r = s.check(body); return { status: r.status, json: async () => r.body }; };
  const lic = createLicense(Object.assign({ dir, url: 'https://lic.example', pubPem: PUB, machineRaw: 'raw-1', now: () => now.v, fetch: fetchFn, log() {} }, extra && extra.o || {}));
  return { lic, dir, now, s };
}

test('máy khách: tắt khi không có LICENSE_URL (máy của chủ không bao giờ bị khóa)', async () => {
  const lic = createLicense({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'lic-')), url: '', pubPem: PUB, machineRaw: 'x' });
  assert.equal(lic.enabled, false); assert.equal(lic.state().state, 'off'); assert.equal(lic.state().locked, false);
});

test('máy khách: kích hoạt → còn hạn; quá hạn + ân hạn 7 ngày → khóa; trả tiền xong → mở lại', async () => {
  const { lic, dir, now, s } = mkClient();
  let st = await lic.check(); assert.equal(st.state, 'ok'); assert.equal(st.locked, false); assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'license-state.json'), 'utf8')).code, lic.code);
  now.v += core.TRIAL_DAYS * D + D; assert.equal(lic.state().state, 'grace');                  // quá hạn 1 ngày: vẫn chạy
  now.v += 8 * D; assert.equal(lic.state().locked, true);
  assert.match(lic.lockText(), new RegExp(lic.code)); assert.match(lic.lockText(), /1\.990\.000/); assert.match(lic.lockText(), /15\.990\.000/);
  s.payment({ id: 77, transferType: 'in', transferAmount: 1990000, content: lic.code });
  st = await lic.check(); assert.equal(st.locked, false, 'trả tiền xong mở lại'); assert.ok(['ok', 'warn'].includes(st.state));
});

test('máy khách: mất mạng dùng giấy phép đã lưu; giấy phép của máy khác / sửa tay bị bỏ; chưa kích hoạt được thì chạy thử 14 ngày rồi khóa; thu hồi khóa ngay', async () => {
  const c = mkClient(); await c.lic.check();
  const c2 = createLicense({ dir: c.dir, url: 'https://x', pubPem: PUB, machineRaw: 'raw-1', now: () => c.now.v, fetch: async () => { throw new Error('mất mạng'); }, log() {} });
  assert.equal(c2.state().state, 'ok', 'khởi động lại, mất mạng: vẫn dùng bản đã lưu');
  const other = createLicense({ dir: c.dir, url: 'https://x', pubPem: PUB, machineRaw: 'raw-KHAC', now: () => c.now.v, fetch: async () => { throw new Error('x'); }, log() {} });
  assert.notEqual(other.state().plan, 'trial', 'giấy phép của máy khác không dùng được'); assert.equal(other.state().reason, 'unactivated');
  const fresh = mkClient({ down: true }); assert.equal(fresh.lic.state().state, 'grace'); fresh.now.v += 15 * D; assert.equal(fresh.lic.state().locked, true);
  const rv = mkClient(); await rv.lic.check(); rv.s.db().devices[rv.lic.code].revoked = true; const st = await rv.lic.check(); assert.equal(st.locked, true);
});

test('/banquyen: nói rõ tình trạng (năm miễn phí / còn bao nhiêu ngày / khóa) và cách gia hạn', async () => {
  const off = createLicense({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'lic-')), url: '', pubPem: PUB, machineRaw: 'x' }); assert.match(off.statusText(), /chưa bật/);
  const { lic, now } = mkClient(); await lic.check();
  let t = lic.statusText(); assert.match(t, /Còn hạn/); assert.match(t, /miễn phí/); assert.match(t, new RegExp(lic.code)); assert.match(t, /1\.990\.000/); assert.match(t, /15\.990\.000/);
  now.v += (core.TRIAL_DAYS + 15) * D; assert.match(lic.statusText(), /bị khóa/);
});

test('máy khách: chỉnh đồng hồ lùi lại không kéo dài hạn; nối mạng thì lấy giờ máy chủ làm chuẩn', async () => {
  const c = mkClient(); await c.lic.check();
  c.now.v += (core.TRIAL_DAYS + 9) * D; assert.equal(c.lic.state().locked, true);
  c.lic.publish(); c.now.v -= 100 * D;                                    // khách lùi đồng hồ 100 ngày
  assert.equal(c.lic.state().locked, true, 'vẫn khóa dù đồng hồ lùi');
  const re = createLicense({ dir: c.dir, url: 'https://x', pubPem: PUB, machineRaw: 'raw-1', now: () => c.now.v, fetch: async () => { throw new Error('mất mạng'); }, log() {} });
  assert.equal(re.state().locked, true, 'khởi động lại rồi vẫn khóa');
});
