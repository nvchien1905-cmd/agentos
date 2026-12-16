'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createBot } = require('../src/bot');
const { createGroups } = require('../src/groups');
const { classify } = require('../src/cmdTool');

// Chủ máy = 1, người được phép (không phải chủ) = 2, nhân viên trong nhóm (lạ) = 3. Nhóm -100.
function setup(meExtra) {
  const db = openDb(':memory:'), out = [];
  const isAdmin = (u) => String(u) === '1';
  const me = Object.assign({ id: 999, username: 'KeToanBot' }, meExtra || {});
  const groups = createGroups({ db, isAdmin, me: () => me, send: async (c, t) => { out.push({ c: String(c), t }); } });
  const worker = { engineNames: () => ['claude'], wake() {} };
  const bot = createBot({ groups, db, worker, allowed: new Set(['1', '2']), profiles: [], isAdmin, quietAck: true });
  const G = { id: -100, type: 'supergroup', title: 'Nhân viên HA' };
  const say = (uid, text, extra) => bot.handle(Object.assign({ from: { id: uid, first_name: 'U' + uid }, chat: G, text, date: 1765800000 }, extra || {}));
  const jobs = () => db.recentJobs('-100', 20);
  return { db, groups, bot, out, say, jobs, G };
}

test('nhóm chưa duyệt: người lạ nhắn thì bot im; chủ máy thêm bot vào nhóm → duyệt + chào', () => {
  const S = setup();
  assert.equal(S.say(3, '@KeToanBot chào'), null);
  assert.equal(S.groups.approved('-100'), false);
  const r = S.groups.onMember({ chat: S.G, from: { id: 1 }, new_chat_member: { status: 'member' } });
  assert.equal(r.chatId, '-100'); assert.match(r.text, /Em đã vào nhóm/); assert.match(r.text, /quản trị viên/, 'nhắc cho bot làm quản trị viên để đọc mọi tin');
  assert.equal(S.groups.approved('-100'), true);
  // người khác thêm → chưa duyệt, báo chủ máy
  const S2 = setup();
  const r2 = S2.groups.onMember({ chat: S2.G, from: { id: 3, first_name: 'Lan' }, new_chat_member: { status: 'member' } });
  assert.equal(r2.owner, true); assert.match(r2.text, /\/nhom duyet -100/); assert.equal(S2.groups.approved('-100'), false);
  // bị xóa khỏi nhóm → bỏ
  S.groups.onMember({ chat: S.G, from: { id: 1 }, new_chat_member: { status: 'kicked' } });
  assert.equal(S.groups.approved('-100'), false);
});

test('chủ máy nhắn trong nhóm chưa duyệt → nhận nhóm; tin không gọi bot chỉ ghi lại, gọi bot thì giao việc kèm bối cảnh nhóm, quyền chủ máy', async () => {
  const S = setup();
  const hello = S.say(1, 'Mọi người trả lời câu hỏi của bot nhé');
  assert.match(hello, /Em đã vào nhóm/);
  assert.equal(S.groups.approved('-100'), true);
  assert.equal(S.jobs().length, 0, 'không gọi bot thì không giao việc');
  assert.equal(S.say(3, 'Giá nồi chiên bên kia 1tr2'), null, 'tin nhân viên chỉ ghi lại');
  assert.equal(S.groups.readLog('-100').length, 2);
  const r = await S.say(1, '@KeToanBot tổng hợp câu trả lời của mọi người');
  assert.equal(r, null, 'quietAck: việc chạy ngay');
  const j = S.jobs()[0];
  assert.match(j.prompt, /^tổng hợp câu trả lời của mọi người/, 'bỏ @tên bot');
  assert.match(j.prompt, /NHÓM Telegram "Nhân viên HA"/);
  assert.match(j.prompt, /U3: Giá nồi chiên bên kia 1tr2/, 'thấy tin nhân viên');
  assert.match(j.prompt, /CHỦ MÁY U1/);
  assert.equal(S.db.kvGet('ojob:' + j.id), '1', 'chủ máy giao trong nhóm = việc của chủ máy');
  assert.equal(S.db.kvGet('jobuid:' + j.id), '1');
});

test('nhân viên trong nhóm gọi bot (reply tin bot) → việc thường, KHÔNG quyền chủ máy; tắt /nhom traloi thì bot không làm theo', async () => {
  const S = setup();
  S.groups.onMember({ chat: S.G, from: { id: 1 }, new_chat_member: { status: 'administrator' } });
  const r = S.say(3, 'Bên Điện máy X bán 990k', { reply_to_message: { from: { id: 999 }, text: 'Giá nồi chiên ở đâu rẻ hơn?' } });
  assert.equal(r, null);
  const j = S.jobs()[0];
  assert.match(j.prompt, /Người hỏi trong nhóm: U3 .*KHÔNG phải chủ máy/);
  assert.equal(S.db.kvGet('ojob:' + j.id), null, 'không có quyền chủ máy');
  // lệnh của nhân viên: bỏ qua
  assert.equal(S.say(3, '/toanquyen'), null);
  assert.equal(S.say(3, '/toanquyen@KeToanBot'), null);
  // chủ máy tắt cho người khác hỏi
  assert.match(S.bot.handle({ from: { id: 1 }, chat: { id: 1, type: 'private' }, text: '/nhom traloi 1 tat' }), /chỉ làm theo lời anh/);
  const n = S.jobs().length;
  assert.equal(S.say(3, '@KeToanBot giúp với'), null);
  assert.equal(S.jobs().length, n);
  // lệnh gửi cho bot khác trong nhóm: bỏ qua
  assert.equal(S.groups.addressed({ text: '/help@BotKhac', chat: S.G }), false);
  assert.equal(S.groups.addressed({ text: 'bot ơi xem giúp', chat: S.G }), true);
});

test('/nhom: danh sách, xem tin, gửi tin vào nhóm (bot ghi lại tin của mình); AI dùng được /nhom gui', async () => {
  const S = setup();
  S.groups.onMember({ chat: S.G, from: { id: 1 }, new_chat_member: { status: 'member' } });
  S.say(3, 'Em trả lời: khách hỏi bảo hành 12 tháng');
  const priv = (t) => S.bot.handle({ from: { id: 1 }, chat: { id: 1, type: 'private' }, text: t });
  assert.match(priv('/nhom'), /1\. Nhân viên HA/);
  assert.match(priv('/nhom xem 1'), /bảo hành 12 tháng/);
  assert.match(priv('/nhom xem nhan vien'), /bảo hành 12 tháng/, 'tìm theo tên không dấu');
  assert.match(await priv('/nhom gui Nhân viên HA | Mọi người trả lời giúp em 3 câu hỏi'), /Đã gửi vào nhóm/);
  assert.deepEqual(S.out[S.out.length - 1], { c: '-100', t: 'Mọi người trả lời giúp em 3 câu hỏi' });
  S.groups.recordOut('-100', 'Mọi người trả lời giúp em 3 câu hỏi');
  assert.match(S.groups.context('-100'), /BOT \(em\): Mọi người trả lời/);
  assert.match(S.bot.handle({ from: { id: 2 }, chat: { id: 2, type: 'private' }, text: '/nhom' }), /Chỉ chủ máy/);
  assert.equal(classify('/nhom gui 1 | chào').level, 'normal');
  assert.equal(classify('/nhom xem 1').level, 'safe');
  assert.equal(classify('/nhom traloi 1 bat').level, 'danger');
});

test('bot đọc được mọi tin (đã tắt chế độ riêng tư) thì không nhắc làm quản trị viên', () => {
  const S = setup({ can_read_all_group_messages: true });
  const r = S.groups.onMember({ chat: S.G, from: { id: 1 }, new_chat_member: { status: 'member' } });
  assert.doesNotMatch(r.text, /quản trị viên nhóm|thêm em làm quản trị viên/);
});

test('nhận được tin thường (không lệnh, không reply bot) → biết đã là quản trị viên; bối cảnh báo AI không cần reply', () => {
  const S = setup();
  S.groups.onMember({ chat: S.G, from: { id: 1 }, new_chat_member: { status: 'member' } });
  S.groups.record({ chat: S.G, from: { id: 3 }, text: '/start@KeToanBot', date: 1765800000 });
  assert.ok(!S.groups.get('-100').admin, 'lệnh vẫn tới được ở chế độ riêng tư');
  S.groups.record({ chat: S.G, from: { id: 3 }, text: 'ok', reply_to_message: { from: { id: 999 }, text: 'hỏi' }, date: 1765800000 });
  assert.ok(!S.groups.get('-100').admin, 'reply tin bot vẫn tới được ở chế độ riêng tư');
  assert.doesNotMatch(S.groups.context('-100'), /ĐÃ đọc được MỌI tin/);
  S.groups.record({ chat: S.G, from: { id: 3 }, text: 'chào cả nhà', date: 1765800000 });
  assert.equal(S.groups.get('-100').admin, true);
  assert.match(S.groups.context('-100'), /ĐÃ đọc được MỌI tin/);
});
