'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createZaloAccounts } = require('../lib/zalocn');
const { createLoginPoller, REQ, RES, PNG } = require('../../orchestrator/src/zaloLogin');
const { createBotBoard } = require('../lib/botboard');

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcn-'));
  const main = path.join(root, 'main'), agents = path.join(root, 'agents');
  const board = createBotBoard({ mainDataDir: main, agentsHome: agents });
  const chowned = [];
  const z = createZaloAccounts({ target: (k) => board.target(k), now: () => 1e12, chown: (p, u) => chowned.push([p, u]) });
  return { root, main, agents, board, z, chowned };
}

test('Zalo cá nhân: mỗi bot một tài khoản riêng, mặc định TỰ ĐỘNG, đọc đúng tệp của từng bot', () => {
  const S = setup();
  const l = S.z.list([{ key: 'main', name: 'Bot quản lý' }, { key: 'a1', name: 'Bot bán hàng' }]);
  assert.equal(l.length, 2);
  assert.equal(l[0].mode, 'tudong'); assert.equal(l[1].mode, 'tudong');
  assert.equal(l[0].enabled, false);
  S.z.set('a1', { enabled: true, mode: 'nhap' });
  const after = S.z.list([{ key: 'main', name: 'Bot quản lý' }, { key: 'a1', name: 'Bot bán hàng' }]);
  assert.equal(after[1].enabled, true); assert.equal(after[1].mode, 'nhap');
  assert.equal(after[0].enabled, false, 'bot khác không bị ảnh hưởng');
  assert.ok(fs.existsSync(path.join(S.agents, 'a1', 'data', 'zalo.json')), 'ghi vào thư mục dữ liệu của đúng bot');
  assert.ok(!fs.existsSync(path.join(S.main, 'zalo.json')));
  assert.ok(S.chowned.some(([p, u]) => p.endsWith(path.join('a1', 'data', 'zalo.json')) && u === 'agentos-a1'), 'chuyển chủ cho bot đọc/ghi được');
});

test('Zalo cá nhân: kiểm giá trị (giờ trực, hạn mức), tự canh bật thì làm mới mốc, tệp cũ NHÁP chuyển TỰ ĐỘNG một lần', () => {
  const S = setup();
  S.z.set('main', { from: '07:00', to: '02:00', perHour: 10, perDay: 50 });
  const v = S.z.list()[0];
  assert.equal(v.from, '07:00'); assert.equal(v.to, '02:00'); assert.equal(v.perHour, 10); assert.equal(v.perDay, 50);
  assert.throws(() => S.z.set('main', { from: '08:00', to: '08:00' }), /Khung giờ/);
  assert.throws(() => S.z.set('main', { from: 'abc' }), /Khung giờ/);
  assert.throws(() => S.z.set('main', { perHour: 0 }), /từ 1 đến 120/);
  assert.throws(() => S.z.set('main', { perDay: 5 }), /mỗi ngày/);
  assert.throws(() => S.z.set('main', { mode: 'la' }), /Chế độ/);
  assert.equal(S.z.list()[0].from, '07:00', 'lệnh sai không làm đổi gì');
  S.z.set('main', { watch: true, watchAct: 'bao' });
  const c = JSON.parse(fs.readFileSync(path.join(S.main, 'zalo.json'), 'utf8'));
  assert.equal(c.watch, true); assert.equal(c.watchBase, false); assert.equal(c.watchAct, 'bao');
  // tệp cũ chưa có autoMig đang để nháp → hiện TỰ ĐỘNG
  fs.writeFileSync(path.join(S.main, 'zalo.json'), JSON.stringify({ enabled: true, mode: 'nhap' }));
  assert.equal(S.z.list()[0].mode, 'tudong');
  assert.throws(() => S.z.set('../x', {}), /không hợp lệ/);
});

test('Zalo cá nhân: xin mã QR → bot nhận tệp yêu cầu, chụp ảnh, trang Cài đặt thấy ảnh; đã đăng nhập thì báo; lỗi thì báo lỗi', async () => {
  const S = setup();
  fs.mkdirSync(path.join(S.agents, 'a2', 'data'), { recursive: true });
  const dir = path.join(S.agents, 'a2', 'data');
  let result = { loggedIn: false }, saw = null;
  const poller = createLoginPoller({ dir, now: () => 5, loginShot: async (f) => { saw = f; if (!result.loggedIn) fs.writeFileSync(f, Buffer.from('PNGDATA')); return result; } });
  assert.deepEqual(await poller.tick(), { skipped: 'none' });
  S.z.requestLogin('a2');
  assert.equal(S.z.loginState('a2').state, 'wait');
  assert.ok(fs.existsSync(path.join(dir, REQ)));
  assert.deepEqual(await poller.tick(), { qr: true });
  assert.equal(saw, path.join(dir, PNG)); assert.ok(!fs.existsSync(path.join(dir, REQ)), 'yêu cầu chỉ xử lý một lần');
  const st = S.z.loginState('a2');
  assert.equal(st.state, 'qr'); assert.match(st.image, /^data:image\/png;base64,/);
  // đã đăng nhập
  result = { loggedIn: true, n: 9 }; S.z.requestLogin('a2'); await poller.tick();
  const ok = S.z.loginState('a2'); assert.equal(ok.state, 'loggedin'); assert.equal(ok.n, 9); assert.equal(ok.image, null);
  assert.ok(!fs.existsSync(path.join(dir, PNG)));
  assert.equal(S.z.list([{ key: 'a2', name: 'x' }])[0].login.state, 'loggedin');
  // lỗi Chrome
  const bad = createLoginPoller({ dir, now: () => 6, loginShot: async () => { throw new Error('không nối được Chrome\nchi tiết'); } });
  S.z.requestLogin('a2'); assert.deepEqual(await bad.tick(), { error: 'không nối được Chrome' });
  const er = S.z.loginState('a2'); assert.equal(er.state, 'error'); assert.match(er.error, /không nối được Chrome/);
});

test('Zalo cá nhân: nằm trong thẻ bot Telegram (không còn tab riêng), có màn hình riêng của bot và các đường API', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'settings', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /\['zcn', '📱'/);
  assert.match(html, /function zaloCardsInto\(/);
  assert.match(html, /agentscreen\/open/);
  assert.match(html, /zalocn\/login/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'settings', 'server.js'), 'utf8');
  for (const r of ["'GET /api/zalocn'", "'POST /api/zalocn/set'", "'POST /api/zalocn/login'", "'GET /api/zalocn/login'", "'POST /api/agentscreen/open'", "/api/agentscreen/ws"]) assert.ok(srv.includes(r), r);
});

test('Zalo cá nhân: chốt / bỏ chốt tài khoản, lấy tên từ lần đăng nhập QR', () => {
  const S = setup();
  fs.mkdirSync(path.join(S.agents, 'a1', 'data'), { recursive: true });
  // chưa đọc được tên → không chốt mù: nhờ bot đọc lại (thả tệp yêu cầu đăng nhập), đọc xong bot tự chốt
  const p0 = S.z.set('a1', { lockAccount: true });
  assert.equal(p0.pendingLock, true); assert.equal(p0.account, '');
  assert.ok(fs.existsSync(path.join(S.agents, 'a1', 'data', REQ)));
  fs.unlinkSync(path.join(S.agents, 'a1', 'data', REQ));
  fs.writeFileSync(path.join(S.agents, 'a1', 'data', RES), JSON.stringify({ state: 'loggedin', at: 1e12 - 60000, n: 3, account: 'Tổng Kho' }));
  assert.equal(S.z.list([{ key: 'a1', name: 'x' }])[0].seenAccount, 'Tổng Kho');
  const v = S.z.set('a1', { lockAccount: true });
  assert.equal(v.account, 'Tổng Kho');
  const c = JSON.parse(fs.readFileSync(path.join(S.agents, 'a1', 'data', 'zalo.json'), 'utf8')); assert.equal(c.account, 'Tổng Kho');
  assert.equal(S.z.set('a1', { unlockAccount: true }).account, '');
  const html = fs.readFileSync(path.join(__dirname, '..', 'settings', 'index.html'), 'utf8');
  assert.match(html, /data-act="lock"/); assert.match(html, /act === 'lock'/);
});

test('Zalo cá nhân: đã chốt tên cũ, Zalo đăng nhập tài khoản mới → nút "Chốt lại thành" chốt đúng tên mới; tên vừa đổi thì từ chối', () => {
  const S = setup();
  const dir = path.join(S.agents, 'a1', 'data'); fs.mkdirSync(dir, { recursive: true });
  // tên đọc từ 2 giờ trước = có thể CŨ → không chốt theo nó, nhờ bot đọc lại
  fs.writeFileSync(path.join(dir, 'zalo.json'), JSON.stringify({ autoMig: 2, account: 'Kế Toán Ha', seenAccount: 'Kế Toán Ha', seenAt: 1e12 - 2 * 3600000 }));
  const p = S.z.set('a1', { lockAccount: true }); assert.equal(p.pendingLock, true); assert.equal(p.account, 'Kế Toán Ha');
  fs.unlinkSync(path.join(dir, REQ));
  fs.writeFileSync(path.join(dir, 'zalo.json'), JSON.stringify({ autoMig: 2, account: 'Kế Toán Ha', seenAccount: 'Chiến Nguyễn', seenAt: 1e12 - 60000 }));
  assert.throws(() => S.z.set('a1', { lockAccount: true, expect: 'Người Khác' }), /vừa đổi/);
  assert.equal(S.z.set('a1', { lockAccount: true, expect: 'Chiến Nguyễn' }).account, 'Chiến Nguyễn');
  const html = fs.readFileSync(path.join(__dirname, '..', 'settings', 'index.html'), 'utf8');
  assert.match(html, /data-act="relock"/); assert.match(html, /act === 'relock'/);
});

test('Zalo cá nhân: nút "Mở Chrome của bot" → thả tệp yêu cầu, bot đưa Chrome của chính nó lên màn hình, trang thấy kết quả; có nút + API', async () => {
  const S = setup();
  assert.equal(S.z.openState('a1').state, 'none');
  S.z.requestOpen('a1'); assert.equal(S.z.openState('a1').state, 'wait');
  let calls = 0;
  const p = createLoginPoller({ dir: S.board.target('a1').dataDir, loginShot: async () => { throw new Error('không được gọi'); }, openOnScreen: async () => { calls++; return { ok: true, shown: true }; } });
  const r = await p.tick(); assert.equal(r.opened, true); assert.equal(calls, 1);
  assert.deepEqual(S.z.openState('a1'), { state: 'done', shown: true, error: '' });
  S.z.requestOpen('a1'); const bad = createLoginPoller({ dir: S.board.target('a1').dataDir, loginShot: async () => ({}), openOnScreen: async () => ({ ok: false, error: 'lỗi thử' }) });
  await bad.tick(); assert.equal(S.z.openState('a1').state, 'error'); assert.equal(S.z.openState('a1').error, 'lỗi thử');
  const html = fs.readFileSync(path.join(__dirname, '..', 'settings', 'index.html'), 'utf8'), srv = fs.readFileSync(path.join(__dirname, '..', 'settings', 'server.js'), 'utf8');
  assert.match(html, /data-act="open"/); assert.match(html, /Mở Chrome của bot/); assert.match(srv, /POST \/api\/zalocn\/open/);
});

test('Zalo cá nhân: hiện QR rồi chủ máy quét xong → bot tự kiểm lại và báo "đã đăng nhập" ngay (không đứng ở màn hình QR)', async () => {
  const S = setup(); const dir = S.board.target('a1').dataDir; let t = 1e12, logged = false;
  const p = createLoginPoller({ dir, now: () => t, watchMs: 60000, loginShot: async (f) => { if (logged) return { loggedIn: true, n: 3, account: 'Tổng Kho' }; fs.writeFileSync(f, 'png'); return { loggedIn: false }; } });
  S.z.requestLogin('a1'); assert.equal((await p.tick()).qr, true); assert.equal(S.z.loginState('a1').state, 'qr');
  t += 5000; assert.equal((await p.tick()).qr, true, 'chưa quét: vẫn QR, làm mới ảnh');
  logged = true; t += 5000; assert.equal((await p.tick()).loggedIn, true);
  const st = S.z.loginState('a1'); assert.equal(st.state, 'loggedin'); assert.equal(st.account, 'Tổng Kho');
  t += 5000; assert.equal((await p.tick()).skipped, 'none', 'xong rồi thì thôi kiểm');
  S.z.requestLogin('a1'); logged = false; await p.tick(); t += 70000; assert.equal((await p.tick()).skipped, 'none', 'quá hạn chờ thì dừng');
});

test('Zalo cá nhân: đăng nhập từ Cài đặt xong (đọc được tên) → bot gọi onLoggedIn để TỰ CHỐT đúng tài khoản vừa đăng nhập; không có tên thì không gọi', async () => {
  const S = setup();
  const dir = path.join(S.agents, 'a3', 'data'); fs.mkdirSync(dir, { recursive: true });
  const locked = []; let result = { loggedIn: true, n: 2, account: 'Chiến Nguyễn' };
  const poller = createLoginPoller({ dir, now: () => 7, loginShot: async () => result, onLoggedIn: (a) => locked.push(a) });
  S.z.requestLogin('a3'); await poller.tick();
  assert.deepEqual(locked, ['Chiến Nguyễn']);
  result = { loggedIn: true, n: 2, account: '' }; S.z.requestLogin('a3'); await poller.tick();
  assert.deepEqual(locked, ['Chiến Nguyễn']);
});
