'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { createMissions, isMissionJob } = require('../src/missions');
const { skipAnswer, isQuietJob } = require('../src/quiet');

function env(start) {
  const kv = new Map(), jobs = new Map(), sent = []; let t = start || Date.UTC(2026, 11, 17, 2, 0, 0), seq = 100;   // 09:00 giờ VN
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nv-'));
  const M = createMissions({
    db: { kvGet: (k) => kv.get(k), kvSet: (k, v) => kv.set(k, v) }, now: () => t, baseDir: dir,
    notify: async (c, x) => { sent.push(x); }, getJob: (id) => jobs.get(id), cancelJob: (id) => { jobs.get(id).status = 'cancelled'; },
    submit: (chat, prompt) => { const id = ++seq; jobs.set(id, { id, chat_id: chat, prompt, status: 'queued' }); return id; },
  });
  const st = (id, obj) => fs.writeFileSync(path.join(dir, 'nv-' + id, 'TRANG-THAI.json'), JSON.stringify(obj));
  return { M, jobs, sent, dir, st, adv: (ms) => { t += ms; }, now: () => t, last: () => [...jobs.values()].pop() };
}

test('nhiệm vụ: giao → mở phiên làn nền, phiên xong "running" thì tự mở phiên tiếp; phiên không gửi câu trả lời thô', async () => {
  const E = env();
  const r = E.M.command('Xây phần mềm bán hàng như KiotViet', { chatId: '42' });
  assert.match(r, /NHIỆM VỤ #1/); assert.ok(fs.existsSync(path.join(E.dir, 'nv-1', 'MUC-TIEU.md')));
  await E.M.tick();
  const j1 = E.last(); assert.ok(isMissionJob(j1)); assert.match(j1.prompt, /Ngày 1\/100, phiên thứ 1/); assert.match(j1.prompt, /Xây phần mềm bán hàng/);
  assert.ok(skipAnswer(j1, 'xong') && isQuietJob(j1), 'không nhắn câu trả lời thô');
  await E.M.tick(); assert.equal(E.jobs.size, 1, 'đang chạy thì không mở phiên thứ 2');
  j1.status = 'done'; E.st(1, { status: 'running', percent: 10, today: 'lập kế hoạch', next: 'dựng CSDL' });
  await E.M.tick(); assert.equal(E.jobs.size, 1, 'chờ 1 phút giữa các phiên');
  E.adv(61000); await E.M.tick(); assert.equal(E.jobs.size, 2); assert.match(E.last().prompt, /phiên thứ 2/);
});

test('nhiệm vụ: blocked → hỏi chủ máy, trả lời /nhiemvu tl thì làm tiếp kèm câu trả lời; done → báo kết quả', async () => {
  const E = env(); E.M.command('Mở shop online', { chatId: '42' }); await E.M.tick();
  E.last().status = 'done'; E.st(1, { status: 'blocked', percent: 40, question: 'Anh muốn dùng tên miền nào?' });
  await E.M.tick(); assert.ok(E.sent.some((x) => /cần anh quyết/.test(x) && /tên miền/.test(x)));
  E.adv(3600000); await E.M.tick(); assert.equal(E.jobs.size, 1, 'đang chờ thì không chạy');
  assert.match(E.M.command('tl 1 dùng shop.vn', { chatId: '42' }), /làm tiếp ngay/);
  await E.M.tick(); assert.equal(E.jobs.size, 2); assert.match(E.last().prompt, /CHỦ MÁY ĐÃ TRẢ LỜI:[\s\S]*shop\.vn/);
  E.last().status = 'done'; E.st(1, { status: 'done', percent: 100, result: 'Web chạy ở https://shop.vn' });
  await E.M.tick(); assert.ok(E.sent.some((x) => /ĐÃ XONG/.test(x) && /shop\.vn/.test(x)));
  E.adv(86400000); await E.M.tick(); assert.equal(E.jobs.size, 2, 'xong rồi thì thôi');
});

test('nhiệm vụ: báo tiến độ mỗi ngày đúng giờ (1 lần/ngày); sleep chờ tới giờ hẹn; lỗi thì lùi dần; máy khởi động lại thì mở phiên mới', async () => {
  const E = env(); E.M.command('Chạy quảng cáo 30 ngày', { chatId: '42' }); await E.M.tick();
  E.last().status = 'done'; E.st(1, { status: 'sleep', percent: 5, today: 'đặt quảng cáo', next: 'xem số liệu', until: new Date(E.now() + 6 * 3600000).toISOString() });
  await E.M.tick(); E.adv(3600000); await E.M.tick(); assert.equal(E.jobs.size, 1, 'đang chờ tới giờ hẹn');
  E.adv(11 * 3600000); await E.M.tick();                                                  // 21:00 VN > 20:00 → báo tiến độ
  assert.equal(E.sent.filter((x) => /📊 Nhiệm vụ #1/.test(x)).length, 1); assert.ok(E.sent.some((x) => /5%/.test(x) && /đặt quảng cáo/.test(x)));
  assert.equal(E.jobs.size, 2, 'qua giờ hẹn thì mở phiên');
  await E.M.tick(); assert.equal(E.sent.filter((x) => /📊/.test(x)).length, 1, 'không báo 2 lần/ngày');
  E.last().status = 'error'; E.last().error = 'mạng lỗi'; await E.M.tick(); E.adv(61000); await E.M.tick(); assert.equal(E.jobs.size, 2, 'lỗi → chờ 5 phút');
  E.adv(5 * 60000); await E.M.tick(); assert.equal(E.jobs.size, 3); assert.match(E.last().prompt, /Phiên trước lỗi: mạng lỗi/);
  E.last().status = 'interrupted'; await E.M.tick(); E.adv(6000); await E.M.tick(); assert.equal(E.jobs.size, 4, 'bị ngắt do khởi động lại → mở phiên mới');
});

test('nhiệm vụ: dừng/tiếp/huỷ; huỷ phiên đang chạy thì tạm dừng; danh sách; đổi giờ báo', async () => {
  const E = env(); E.M.command('Việc A', { chatId: '42' }); await E.M.tick();
  assert.match(E.M.command('dung 1', {}), /tạm dừng/); assert.equal(E.last().status, 'cancelled');
  await E.M.tick(); E.adv(600000); await E.M.tick(); assert.equal(E.jobs.size, 1);
  assert.match(E.M.command('tiep 1', {}), /làm tiếp/); await E.M.tick(); assert.equal(E.jobs.size, 2);
  E.last().status = 'cancelled'; await E.M.tick(); assert.ok(E.sent.some((x) => /TẠM DỪNG/.test(x)));
  assert.match(E.M.command('', {}), /#1 · ⏸/);
  assert.match(E.M.command('baocao 21:30', {}), /21:30/); assert.match(E.M.command('', {}), /lúc 21:30/);
  assert.match(E.M.command('huy 1', {}), /Đã huỷ/);
});

test('bot: /nhiemvu là lệnh nhanh, AI gọi được qua bot_command, AI được dặn chuyển việc lớn thành nhiệm vụ', () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  assert.match(src('quick.js'), /case 'nhiemvu': return o\.missions/);
  assert.match(src('cmdTool.js'), /new Set\(\['nhiemvu'/);
  assert.match(src('index.js'), /MISSION_HINT = 'VIỆC LỚN = NHIỆM VỤ DÀI NGÀY/); assert.match(src('index.js'), /missions\.tick\(\)/);
});

test('nhiệm vụ: báo tiến độ sau MỖI phiên (thanh %, đã làm, tiếp theo); sleep báo giờ làm tiếp; phiên được dặn làm từng đợt ngắn', async () => {
  const E = env(); E.M.command('Làm 52 video YouTube', { chatId: '42' }); await E.M.tick();
  assert.match(E.last().prompt, /MỘT ĐỢT vừa phải/); assert.match(E.last().prompt, /TỪNG VIDEO MỘT/);
  const ups = () => E.sent.filter((x) => /📈 Nhiệm vụ #1 · xong phiên/.test(x));
  E.last().status = 'done'; E.st(1, { status: 'running', percent: 8, today: 'dựng video 36–39', next: 'video 40–43' }); await E.M.tick();
  assert.equal(ups().length, 1); assert.match(ups()[0], /xong phiên 1/); assert.match(ups()[0], /8%/); assert.match(ups()[0], /video 36–39/); assert.match(ups()[0], /Phiên sau bắt đầu sau 1 phút/);
  E.adv(61000); await E.M.tick(); E.last().status = 'done'; E.st(1, { status: 'sleep', percent: 16, today: 'xong 40–43', until: '2026-12-17T22:00:00+07:00' }); await E.M.tick();
  assert.equal(ups().length, 2); assert.match(ups()[1], /xong phiên 2/); assert.match(ups()[1], /Nghỉ tới 2026-12-17 22:00/);
});

test('thẻ Đang làm: phiên nhiệm vụ có tiêu đề nhiệm vụ + số phiên; index cho phiên nhiệm vụ hiện thẻ', async () => {
  const { createLive } = require('../src/live');
  const sent = []; let t = 0;
  const L = createLive({ tg: { sendHtml: async (c, h) => { sent.push(h); return 1; }, editHtml: async (c, id, h) => { sent.push(h); }, deleteMessage: async () => {}, sendChatAction: async () => {} }, now: () => t, showAfterMs: 0, throttleMs: 0, setTimeout: (f) => { f(); return null; }, setInterval: () => null, clearTimeout: () => {}, clearInterval: () => {} });
  L.begin({ id: 40, chat_id: '42', prompt: '[NHIỆM VỤ #1] Ngày 1/100, phiên thứ 3.\nBạn là...' });
  await new Promise((r) => setImmediate(r));
  assert.ok(sent.some((h) => /🎯 Nhiệm vụ #1 · phiên 3/.test(h) && /Đang làm/.test(h)), sent.join('|'));
  const src = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
  assert.match(src, /const liveOn = \(job\) => !isQuietJob\(job\) \|\| isMission\(job\)/);
  assert.match(src, /bgWorkers = \[1, 2\]\.map\(\(\) => createWorker\(\{\n    db, log, notify, engines, ui: liveBg,/, "phiên nhiệm vụ chạy ở làn nền: worker nền phải có thẻ Đang làm");
  assert.match(src, /phiên đang chạy bị ngắt vì bot khởi động lại\. Khoảng 1 phút nữa em tự mở phiên mới/);
});
