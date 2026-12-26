'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createZalo, decide, consumeGrant, defaults } = require('../src/zalo');
const deskMcp = require('../src/desk-mcp');
const { classify } = require('../src/cmdTool');

let curNow = Date.now;
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zalo-')), 'zalo.json');
const at = (h, m) => new Date(2026, 10, 15, h, m || 0).getTime();       // 15/11/2026
function mk(extra) {
  const file = tmp(); let t = at(10, 0); const sent = [], asks = [], jobs = []; curNow = () => t;
  const z = createZalo(Object.assign({ file, now: () => t, admin: () => 'owner', notify: async (c, x) => { sent.push(x); }, ask: async (c, x, b) => { asks.push({ x, b }); }, submit: (p) => { jobs.push(p); return 77; } }, extra || {}));
  return { z, file, sent, asks, jobs, setT: (v) => { t = v; }, adv: (ms) => { t += ms; } };
}
function fakeDesk(active) {
  const calls = [];
  return { calls, call: async (req) => { calls.push(req); if (req.cmd === 'info') return { ok: true, width: 1, height: 1, active }; if (req.cmd === 'screenshot') return { ok: true, file: '/x.png' }; return { ok: true }; } };
}
const mkDesk = (desk, file, extra) => deskMcp.createHandler(Object.assign({ desk, zaloFile: file, readFile: () => Buffer.from('P'), rm: () => {}, sleep: async () => {}, settleMs: 0, rand: () => 0.5, now: () => curNow() }, extra || {}));

test('zalo: mặc định TẮT — không cấp phiếu; bật rồi chế độ nháp vẫn không tự gửi (cần chủ máy duyệt)', () => {
  const { z } = mk();
  assert.match(z.request('Nhóm A', 'xin chào'), /TỪ CHỐI: Trợ lý Zalo đang TẮT/);
  assert.match(z.command('bat nhap'), /rủi ro|khóa tạm/);
  assert.match(z.request('Nhóm A', 'xin chào'), /CHỜ CHỦ DUYỆT/);
});

test('zalo: chế độ tự động cấp phiếu 1 lần; hạn mức giờ, nhịp giữa hai tin, khung giờ, danh sách chặn', () => {
  const { z, file, adv, setT } = mk(); z.command('bat'); z.command('tudong');
  assert.match(z.request('Nhóm A', 'tin 1'), /ĐƯỢC GỬI/);
  assert.match(z.request('Nhóm A', 'tin 2'), /TỪ CHỐI: Vừa gửi tin trước/);       // chưa qua 30 giây
  adv(31000); assert.match(z.request('Nhóm A', 'tin 2'), /ĐƯỢC GỬI/);
  z.command('chan Phương Đình'); adv(31000);
  assert.match(z.request('phuong dinh', 'chào'), /TỪ CHỐI: .*KHÔNG tự gửi/);       // chặn không phân biệt dấu/hoa thường
  z.command('bochan Phương Đình'); assert.match(z.request('Phương Đình', 'chào'), /ĐƯỢC GỬI/);
  z.command('gioihan 3'); adv(31000);
  assert.match(z.request('Nhóm B', 'x'), /TỪ CHỐI: Đã gửi 3 tin trong 1 giờ/);
  setT(at(23, 30)); assert.match(z.request('Nhóm C', 'x'), /TỪ CHỐI: Ngoài khung giờ/);
  const c = JSON.parse(fs.readFileSync(file, 'utf8')); assert.equal(c.history.length, 3);
  assert.equal((fs.statSync(file).mode & 0o077), process.platform === 'win32' ? (fs.statSync(file).mode & 0o077) : 0, 'tệp riêng tư');
});

test('zalo: hạn mức ngày; nội dung mật khẩu/OTP/số thẻ không tự gửi mà chờ duyệt; nội dung rỗng/quá dài bị từ chối', () => {
  const c = Object.assign(defaults(), { enabled: true, mode: 'tudong', perHour: 100, perDay: 2, minGap: 5 });
  const t = at(10, 0);
  assert.equal(decide(c, 'A', 'ok', t).ok, true);
  c.history = [{ at: t - 7200000 }, { at: t - 3600001 * 2 }];
  assert.match(decide(c, 'A', 'ok', t).reason, /24 giờ qua/);
  c.history = [];
  for (const bad of ['mật khẩu của em là 123', 'mã OTP là 4821', 'số thẻ 4111 1111 1111 1111', 'cvv 123']) { const d = decide(c, 'A', bad, t); assert.equal(d.ok, false, bad); assert.equal(d.needApproval, true, bad); }
  assert.equal(decide(c, 'A', '', t).ok, false); assert.equal(decide(c, 'A', 'x'.repeat(2001), t).ok, false); assert.equal(decide(c, '', 'x', t).ok, false);
  assert.equal(decide(c, 'A', 'mật khẩu wifi', t, { byOwner: true }).ok, true, 'chủ máy tự ra lệnh thì được');
});

test('zalo: /zalo matkhau bat cho tự gửi tin có "mật khẩu", OTP/số thẻ vẫn chờ duyệt', () => {
  const c = Object.assign(defaults(), { enabled: true, mode: 'tudong', perHour: 100, perDay: 100, minGap: 5, pwAuto: true });
  const t = at(10, 0);
  assert.equal(decide(c, 'A', 'Em gửi anh mật khẩu mở file sao kê: 123', t).ok, true);
  for (const bad of ['mã OTP là 4821', 'số thẻ 4111', 'mật khẩu 1 và mã xác minh 99']) assert.equal(decide(c, 'A', bad, t).needApproval, true, bad);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zl-')), 'zalo.json');
  const z = createZalo({ file: f });
  assert.match(z.command('matkhau'), /chờ anh duyệt/);
  assert.match(z.command('matkhau bat'), /TỰ GỬI/); assert.equal(z.load().pwAuto, true);
  assert.match(z.command('matkhau tat'), /chờ anh bấm/); assert.equal(z.load().pwAuto, false);
});

test('zalo: nháp → thẻ có nút; ✅ cấp phiếu + tạo việc gửi gõ chậm; bấm đúp không gửi hai lần; ❌ bỏ', async () => {
  const { z, asks, jobs, adv } = mk(); z.command('bat nhap');
  assert.match(z.request('Nhóm A', 'Chào cả nhà'), /CHỜ CHỦ DUYỆT.*nháp #1/);
  assert.equal(asks.length, 1); assert.match(asks[0].x, /Nhóm A/); assert.equal(asks[0].b[0][0].data, 'zl:1:y');
  assert.equal(z.isCallback('zl:1:y'), true); assert.equal(z.isCallback('fb:1:y'), false);
  assert.match(await z.answerCallback('zl:1:y'), /Đang gửi cho "Nhóm A".*#77/);
  assert.equal(jobs.length, 1); assert.ok(jobs[0].startsWith('[ZALO-GỬI]')); assert.match(jobs[0], /Chào cả nhà/); assert.match(jobs[0], /CHẬM/);
  assert.match(await z.answerCallback('zl:1:y'), /đã xử lý/);
  assert.equal(jobs.length, 1);
  adv(31000); z.request('Nhóm B', 'tin B'); assert.match(await z.answerCallback('zl:2:n'), /Đã bỏ/); assert.equal(jobs.length, 1);
  assert.match(await z.answerCallback('zl:9:y'), /hết hạn/);
});

test('zalo: chủ máy ra lệnh /zalo gui — bỏ qua chế độ nháp và khung giờ nhưng vẫn theo hạn mức; tắt thì từ chối', () => {
  const { z, jobs, setT } = mk();
  assert.match(z.command('gui Nhóm A | xin chào'), /đang TẮT/);
  z.command('bat'); setT(at(23, 50));
  assert.match(z.command('gui Nhóm A | xin chào'), /Đang gửi cho "Nhóm A"/); assert.equal(jobs.length, 1);
  assert.match(z.command('gui Nhóm A | tin nữa'), /⛔.*Vừa gửi tin trước/);
  assert.match(z.command('gui thiếu dấu'), /Cách dùng/);
});

test('zalo: màn hình — Zalo TẮT: Enter/Gửi được phép (chủ máy chốt 2026.11.18); BẬT: cần phiếu, mỗi phiếu dùng đúng 1 lần, hết hạn thì không dùng được', async () => {
  const { z, file, adv } = mk();
  const off = mkDesk(fakeDesk('Zalo'), file);
  let r = await off('screen_key', { key: 'Return', screenshot: false }); assert.equal(r.isError, undefined);          // trợ lý Zalo tắt: AI tự bấm Gửi được
  z.command('bat'); z.command('tudong');
  const d = fakeDesk('Zalo - Google Chrome'); const on = mkDesk(d, file);
  r = await on('screen_key', { key: 'Return', screenshot: false }); assert.equal(r.isError, true); assert.match(r.content[0].text, /phiếu gửi/);
  assert.ok(!d.calls.some((c) => c.cmd === 'key'));
  assert.match(z.request('Nhóm A', 'chào'), /ĐƯỢC GỬI/);
  r = await on('screen_key', { key: 'Return', screenshot: false }); assert.equal(r.isError, undefined); assert.ok(d.calls.some((c) => c.cmd === 'key' && c.key === 'Return'));
  r = await on('screen_key', { key: 'Return', screenshot: false }); assert.equal(r.isError, true, 'phiếu đã dùng');
  assert.match(z.request('Nhóm A', 'chào 2'), /TỪ CHỐI/);                 // chưa đủ nhịp
  adv(31000); assert.match(z.request('Nhóm A', 'chào 2'), /ĐƯỢC GỬI/);
  adv(11 * 60000); r = await on('screen_key', { key: 'Return', screenshot: false }); assert.equal(r.isError, true, 'phiếu hết hạn sau 10 phút');
  // phiếu cũ không dùng được khi tắt trợ lý
  adv(31000); z.request('Nhóm A', 'chào 3'); z.command('tat'); r = await on('screen_key', { key: 'Return', screenshot: false }); assert.equal(r.isError, undefined);       // tắt trợ lý: không cần phiếu nữa (AI tự bấm Gửi được)
  assert.equal(consumeGrant(file, Date.now()).ok, false);
});

test('zalo: màn hình — khi trợ lý Zalo BẬT nút "Gửi" theo chữ cũng cần phiếu; ứng dụng chat khác (Gmail/Messenger) và trang đăng nhập không bị chặn nữa', async () => {
  const { z, file } = mk(); z.command('bat'); z.command('tudong');
  let r = await mkDesk(fakeDesk('Zalo'), file)('screen_click_text', { text: 'Gửi', screenshot: false }); assert.equal(r.isError, true);
  for (const title of ['Gmail - Google Chrome', 'Messenger']) { r = await mkDesk(fakeDesk(title), file)('screen_key', { key: 'Return', screenshot: false }); assert.equal(r.isError, undefined, title); }
  r = await mkDesk(fakeDesk('Zalo - Đăng nhập'), file)('screen_type', { text: 'abc', screenshot: false }); assert.equal(r.isError, undefined);
  assert.match(z.request('Nhóm', 'x'), /ĐƯỢC GỬI/);
  r = await mkDesk(fakeDesk('Zalo'), file)('screen_click_text', { text: 'Gửi', screenshot: false }); assert.equal(r.isError, undefined);
});

test('zalo: màn hình — gõ vào Zalo như người thật (nghỉ rồi từng cụm 2–3 từ, mỗi phím chậm); chưa bật thì gõ một lần như cũ', async () => {
  const { z, file } = mk();
  let d = fakeDesk('Zalo'); await mkDesk(d, file)('screen_type', { text: 'a b c d e f', screenshot: false });
  assert.equal(d.calls.filter((c) => c.cmd === 'type').length, 1); assert.equal(d.calls.find((c) => c.cmd === 'type').delay, undefined);
  z.command('bat');
  const waits = []; d = fakeDesk('Zalo');
  const call = mkDesk(d, file, { sleep: async (ms) => { waits.push(ms); } });
  const text = 'Chào cả nhà, hôm nay cửa hàng nghỉ sớm nhé mọi người ơi';
  const r = await call('screen_type', { text, screenshot: false }); assert.equal(r.isError, undefined);
  const typed = d.calls.filter((c) => c.cmd === 'type');
  assert.ok(typed.length >= 4, 'chia thành nhiều cụm'); assert.equal(typed.map((c) => c.text).join(''), text, 'ghép lại đúng nguyên văn');
  assert.ok(typed.every((c) => c.delay >= 60 && c.delay <= 150), 'mỗi phím chậm 60–150 ms');
  assert.ok(waits[0] >= 1000 && waits[0] <= 3000, 'nghĩ 1–3 giây trước khi gõ'); assert.equal(waits.length, typed.length, 'nghỉ giữa các cụm');
  assert.match(r.content[0].text, /Chưa gửi/);
});

test('zalo: cổng duyệt trình duyệt — chỉ việc [ZALO-GỬI] được tự bấm/gõ, tối đa 60 thao tác', () => {
  const { z } = mk();
  const job = { id: 5, prompt: '[ZALO-GỬI] vào chat.zalo.me' };
  assert.equal(z.allowInteract({ id: 6, prompt: 'việc khác' }, 'mcp__browser__browser_type'), false);
  assert.equal(z.allowInteract(job, 'mcp__browser__browser_evaluate'), false);
  assert.equal(z.allowInteract(job, 'Bash'), false);
  for (let i = 0; i < 59; i++) z.allowInteract(job, 'mcp__browser__browser_click');
  assert.equal(z.allowInteract(job, 'mcp__browser__browser_type'), true);          // thao tác thứ 60
  assert.equal(z.allowInteract(job, 'mcp__browser__browser_click'), false);        // thứ 61
});

test('zalo: lệnh cấu hình và cách AI gọi lệnh qua bot_command (duyet an toàn, gui phải hỏi chủ máy)', () => {
  const { z } = mk();
  assert.match(z.command('gioihan 5 20'), /5 tin\/giờ, 20 tin\/ngày/); assert.match(z.command('gioihan 0'), /Cách dùng/); assert.match(z.command('gioihan 50 10'), /Cách dùng/);
  assert.match(z.command('nhip 45'), /45 giây/); assert.match(z.command('nhip 1'), /Cách dùng/);
  assert.match(z.command('gio 8-21'), /08:00–21:00/); assert.match(z.command('gio 9'), /Cách dùng/);
  assert.match(z.command('chidan nói giá lẻ, hẹn gọi lại'), /Đã lưu/); assert.match(z.command(''), /Chỉ dẫn: nói giá lẻ/);
  assert.match(z.command('duyet thiếu'), /cú pháp/); assert.match(z.command('nhatky'), /Chưa gửi/); assert.match(z.command('dangnhap'), /QR/);
  assert.equal(classify('/zalo duyet Nhóm A | chào').level, 'safe');
  assert.equal(classify('/zalo gui Nhóm A | chào').level, 'danger');
  assert.equal(classify('/zalo bat').level, 'normal'); assert.equal(classify('/zalo tudong').level, 'normal');
});

test('zalo: "/zalo bat tudong" bật và chọn chế độ tự động trong một lệnh', () => {
  const { z } = mk();
  assert.match(z.command('bat tudong'), /BẬT.*TỰ ĐỘNG/s); assert.equal(z.load().enabled, true); assert.equal(z.load().mode, 'tudong');
  z.command('bat nhap'); assert.equal(z.load().mode, 'nhap');
});

test('zalo: mặc định TỰ ĐỘNG; tệp cũ để NHÁP chuyển sang TỰ ĐỘNG đúng một lần rồi tôn trọng lựa chọn sau đó', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-mig-')), file = path.join(dir, 'zalo.json');
  fs.writeFileSync(file, JSON.stringify({ enabled: true, mode: 'nhap' }));            // tệp cũ (chưa có autoMig)
  const z = createZalo({ file, now: () => 1e12, admin: () => 1, notify: () => null });
  assert.equal(z.load().mode, 'tudong', 'tệp cũ NHÁP → TỰ ĐỘNG');
  z.command('nhap');
  assert.equal(z.load().mode, 'nhap', 'sau đó chủ máy chọn NHÁP thì giữ');
  assert.equal(defaults().mode, 'tudong');
});

test('zalo: /zalo dangnhap mỗi bot tự chụp mã QR trong Chrome của chính nó; đã đăng nhập thì báo; lỗi Chrome thì dặn làm tay', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-login-')), file = path.join(dir, 'zalo.json');
  let r = { loggedIn: false, file: '/tmp/qr.png' };
  const z = createZalo({ file, now: () => 1e12, admin: () => 1, notify: () => null, loginShot: async () => r });
  const a = await z.command('dangnhap');
  assert.match(a.text, /Quét mã QR/); assert.equal(a.files[0].kind, 'photo'); assert.equal(a.files[0].path, '/tmp/qr.png'); assert.equal(a.files[0].temp, true);
  r = { loggedIn: true, n: 7 };
  assert.match(await z.command('dangnhap'), /ĐÃ đăng nhập.*7 hội thoại/);
  const bad = createZalo({ file, now: () => 1e12, admin: () => 1, notify: () => null, loginShot: async () => { throw new Error('không nối được Chrome'); } });
  assert.match(await bad.command('dangnhap'), /mở Chrome cho anh.*không nối được Chrome/s);
});

test('khoá tài khoản Zalo: đang đăng nhập khác tài khoản đã chốt thì KHÔNG cấp phiếu gửi; đúng tài khoản hoặc chưa chốt thì gửi bình thường', () => {
  const os = require('os'), fs = require('fs'), path = require('path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zka-')), 'zalo.json');
  let t = Date.parse('2026-11-29T10:00:00+07:00');
  const z = createZalo({ file, now: () => t, admin: 1 });
  z.mut((c) => { c.enabled = true; c.mode = 'tudong'; c.account = 'Tổng Kho Gia Dụng Huyền Anh'; c.seenAccount = 'Chiến Nguyễn'; c.seenAt = t; });
  const bad = z.authorize('Khách A', 'Chào chị', {});
  assert.equal(bad.ok, false); assert.match(bad.reason, /Chiến Nguyễn.*Tổng Kho/s);
  assert.equal(z.authorize('Khách A', 'Chào chị', { byOwner: true }).ok, false, 'chủ máy ra lệnh cũng không được gửi nhầm tài khoản');
  z.mut((c) => { c.seenAccount = 'tong kho gia dung huyen anh'; });                       // khác hoa/thường, dấu → vẫn là cùng tài khoản
  assert.equal(z.authorize('Khách A', 'Chào chị', {}).ok, true);
  z.mut((c) => { c.seenAccount = 'Chiến Nguyễn'; c.seenAt = t - 7 * 3600000; });          // thông tin quá cũ (>6 giờ) → không chặn, để bộ canh đọc lại
  t += 60000; assert.equal(z.authorize('Khách B', 'Chào anh', {}).ok, true);
  z.mut((c) => { c.account = ''; c.seenAccount = 'Ai đó'; c.seenAt = t; });               // chưa chốt → không chặn
  t += 60000; assert.equal(z.authorize('Khách C', 'Chào em', {}).ok, true);
  assert.match(z.sendPrompt('X', 'abc'), /^\[ZALO-GỬI\]/);
  z.mut((c) => { c.account = 'Tổng Kho'; });
  assert.match(z.sendPrompt('X', 'abc'), /phải là "Tổng Kho".*DỪNG/s);
  assert.match(z.readPrompt(['X']), /phải là "Tổng Kho"/);
  assert.match(String(z.command('taikhoan', {})), /đã chốt.*Tổng Kho/s);
  assert.match(String(z.command('taikhoan bo', {})), /Đã bỏ khoá/);
});

test('desk: cửa sổ Chrome của người khác (chủ máy) → bot không được gõ/bấm/gửi', async () => {
  const mkOwned = (owner) => ({ calls: [], call: async function (req) { this.calls.push(req); if (req.cmd === 'info') return { ok: true, width: 1, height: 1, active: 'Zalo - Google Chrome', owner }; if (req.cmd === 'screenshot') return { ok: true, file: '/x.png' }; return { ok: true }; } });
  const other = mkOwned('chien'); const h = mkDesk(other, tmp(), { me: 'agentos-a3' });
  for (const [n, a] of [['screen_type', { text: 'xin chào' }], ['screen_key', { key: 'Return' }], ['screen_click', { x: 5, y: 5 }]]) {
    const r = await h(n, a); assert.equal(r.isError, true); assert.match(r.content[0].text, /KHÔNG phải Chrome của bot/);
  }
  assert.equal(other.calls.some((c) => ['type', 'key', 'click'].includes(c.cmd)), false, 'không có thao tác nào lọt xuống màn hình');
  const mine = mkOwned('agentos-a3'); const h2 = mkDesk(mine, tmp(), { me: 'agentos-a3' });
  assert.notEqual((await h2('screen_click', { x: 5, y: 5 })).isError, true);
  assert.notEqual((await h('screen_focus', { name: 'Zalo' })).isError, true, 'đưa cửa sổ lên vẫn được để thoát khỏi cửa sổ sai');
});

test('zalo: chủ máy chỉ đạo thì gửi luôn — tin có mật khẩu không bị giữ lại; việc [ZALO-GỬI] đã duyệt không bắt duyệt lần hai', () => {
  const { z, jobs, asks, adv } = mk(); z.command('bat'); z.command('nhap');
  const pw = 'Em gửi mật khẩu mở file sao kê: abc123';
  // AI tự soạn (không phải chủ máy giao) → vẫn giữ lại chờ duyệt
  assert.match(z.command('duyet Kê khai thuế HA002 | ' + pw, { job: { id: 1, prompt: 'việc nền' } }), /CHỜ CHỦ DUYỆT/);
  // Việc chủ máy nhắn giao trực tiếp → gửi luôn, kể cả chế độ nháp và có chữ mật khẩu
  assert.match(z.command('duyet Kê khai thuế HA002 | ' + pw, { job: { id: 2, prompt: 'gửi cho nhóm' }, owner: true }), /ĐƯỢC GỬI/);
  // Chủ máy /zalo gui → việc [ZALO-GỬI]; trong việc đó AI xin phiếu lại (ngay sau, chưa qua nhịp 30 giây) → vẫn ĐƯỢC GỬI, không tạo nháp
  const nAsk = asks.length; adv(31000);
  assert.match(z.command('gui Kê khai thuế HA002 | ' + pw), /Đang gửi/);
  const job = { id: 3, prompt: jobs[jobs.length - 1] };
  assert.match(z.command('duyet Kê khai thuế HA002 | ' + pw, { job }), /ĐƯỢC GỬI/);
  assert.equal(asks.length, nAsk);
  // Nhưng nội dung KHÁC trong việc đó thì không được miễn
  assert.match(z.command('duyet Kê khai thuế HA002 | tin khác có mật khẩu', { job }), /CHỜ CHỦ DUYỆT|TỪ CHỐI/);
});

test('zalo: /zalo khongduyet bat — tin trong nhóm gửi luôn, không giữ vì mật khẩu/OTP/nháp; hạn mức + chặn vẫn giữ', () => {
  const { z, asks, adv } = mk(); z.command('bat'); z.command('nhap');
  assert.match(z.request('Nhóm A', 'mật khẩu file là 123'), /CHỜ CHỦ DUYỆT/);
  assert.match(z.command('khongduyet bat'), /KHÔNG DUYỆT/);
  adv(31000); const n = asks.length;
  assert.match(z.request('Nhóm A', 'mật khẩu file là 123'), /ĐƯỢC GỬI/);
  adv(31000); assert.match(z.request('Nhóm A', 'mã OTP 4455'), /ĐƯỢC GỬI/);
  assert.equal(asks.length, n);
  assert.match(z.request('Nhóm A', 'tin dồn'), /TỪ CHỐI: Vừa gửi/);
  z.command('chan Nhóm B'); adv(31000); assert.match(z.request('Nhóm B', 'chào'), /TỪ CHỐI/);
  assert.match(z.command(''), /KHÔNG DUYỆT/);
  z.command('khongduyet tat'); adv(31000); assert.match(z.request('Nhóm A', 'mật khẩu 1'), /CHỜ CHỦ DUYỆT/);
  assert.equal(classify('/zalo khongduyet bat').level, 'danger');
});

test('zalo: tài khoản lệch → nút Telegram một chạm chốt lại tên đang đăng nhập; "Giữ" thì vẫn chặn; đăng nhập từ Cài đặt tự chốt (lockTo)', async () => {
  const { z, asks } = mk();
  z.mut((c) => { c.enabled = true; c.account = 'Kế Toán Ha'; c.seenAccount = 'Chiến Nguyễn'; c.seenAt = at(10, 0); });
  assert.equal(z.authorize('Chị Dung', 'chào chị', { byOwner: true }).ok, false);           // lệch tài khoản → chặn
  z.alertMismatch('Chiến Nguyễn', 'Kế Toán Ha');
  const btns = asks[0].b[0].map((b) => b.data); assert.deepEqual(btns, ['zla:y', 'zla:n']); assert.match(asks[0].x, /Chiến Nguyễn/);
  assert.ok(z.isCallback('zla:y') && z.isCallback('zla:n') && !z.isCallback('zla:x'));
  assert.match(await z.answerCallback('zla:n'), /Giữ/); assert.equal(z.load().account, 'Kế Toán Ha');
  assert.match(await z.answerCallback('zla:y'), /Đã chốt lại.*Chiến Nguyễn/); assert.equal(z.load().account, 'Chiến Nguyễn');
  assert.equal(z.authorize('Chị Dung', 'chào chị', { byOwner: true }).ok, true);            // hết chặn
  assert.equal(z.lockTo('  Tổng Kho  '), true); assert.equal(z.load().account, 'Tổng Kho'); assert.equal(z.load().seenAccount, 'Tổng Kho');
  assert.equal(z.lockTo(''), false); assert.equal(z.load().account, 'Tổng Kho');
});

test('hạn mức Zalo mặc định 50/giờ, 500/ngày; tệp cũ thấp hơn được nâng MỘT lần, sau đó hạ lại được', () => {
  const { makeStore } = require('../src/zalo');
  const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'zl-'));
  const f = require('path').join(dir, 'zalo.json');
  assert.equal(makeStore(f).load().perHour, 50); assert.equal(makeStore(f).load().watchMaxAiDay, 500);
  require('fs').writeFileSync(f, JSON.stringify({ autoMig: 2, perHour: 12, perDay: 80, watchMaxAi: 6 }));
  const st = makeStore(f); let c = st.load();
  assert.deepEqual([c.perHour, c.perDay, c.watchMaxAi, c.watchMaxAiDay], [50, 500, 50, 500]);
  st.mut((x) => { x.watchMaxAi = 10; }); assert.equal(makeStore(f).load().watchMaxAi, 10, 'chủ máy hạ lại thì giữ');
});
