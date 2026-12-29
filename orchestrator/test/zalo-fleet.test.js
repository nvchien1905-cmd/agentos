'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { createZaloBot } = require('../src/zaloBot');
const { createZaloFleet, parseExtra } = require('../src/zaloFleet');

const TK = (n) => '12345678' + n + ':' + 'Z'.repeat(30);
// fetch giả: ghi lại sendMessage theo token
function mkFleet(extraList, opts) {
  opts = opts || {};
  const sent = [], notes = [], ai = []; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-'));
  const fetch = async (url, init) => {
    const parts = url.split('/'), method = parts.pop(), token = parts.pop().replace(/^bot/, ''); const body = JSON.parse(init.body || '{}');
    if (method === 'sendMessage') { sent.push(Object.assign({ token }, body)); return { status: 200, json: async () => ({ ok: true, result: { message_id: 'm' + sent.length } }) }; }
    return { status: 200, json: async () => ({ ok: true, result: null }) };
  };
  const env = { ZALOBOT_OWNERS: 'boss1', ZALOBOT_EXTRA: JSON.stringify(extraList) };
  if (opts.mainToken) env.ZALOBOT_TOKEN = opts.mainToken;
  const common = { env, fetch, notify: async (t) => { notes.push(t); }, idleMs: 1, kvData: async (t) => '[KV:' + t + ']',
    runAI: async (key, prompt) => { ai.push({ key, prompt }); return { ok: true, text: 'Kết quả ' + key } } };
  const main = createZaloBot(Object.assign({}, common, { file: path.join(dir, 'zb.json') }));
  const fleet = createZaloFleet({ env, main, dataDir: dir, common });
  return { fleet, main, sent, notes, ai, dir };
}
const ev = (text, o) => ({ event_name: 'message.text.received', message: Object.assign({ message_id: 'id' + Math.random(), from: { id: 'nv1', display_name: 'Nhân viên', is_bot: false }, chat: { id: 'grpA', chat_type: 'GROUP' }, text }, o || {}) });

test('parseExtra: bỏ mục sai, trùng id, thiếu token; JSON hỏng → []', () => {
  assert.deepEqual(parseExtra('hỏng'), []);
  const l = parseExtra(JSON.stringify([{ id: 'z1', token: 'a:b', label: 'PĐ' }, { id: 'z1', token: 'c' }, { id: 'x', token: 'd' }, { id: 'z2' }]));
  assert.equal(l.length, 1); assert.equal(l[0].label, 'PĐ');
});

test('bot phụ TỰ NHẬN nhóm đầu tiên được @nhắc, báo Telegram 1 lần; biết chi nhánh trong bối cảnh + dữ liệu KiotViet', async () => {
  const { fleet, notes, ai } = mkFleet([{ id: 'z1', label: 'Phương Đình', token: TK(1), branch: 'Chi nhánh Phương Đình' }]);
  const b = fleet.extras[0].bot;
  assert.equal(b.homeGroup(), '');
  await b.onUpdate(ev('@bot chào em'), true);
  assert.equal(b.homeGroup(), 'grpA');
  assert.equal(notes.length, 1); assert.match(notes[0], /NHẬN NHÓM/); assert.match(notes[0], /grpA/);
  await b.onUpdate(ev('@bot doanh số hôm nay', { chat: { id: 'grpB', chat_type: 'GROUP' } }), true);
  assert.equal(b.homeGroup(), 'grpA', 'nhóm thứ hai không đè nhóm đã nhận'); assert.equal(notes.length, 1);
  const p = ai.find((x) => x.key === 'sys:zb:grpA').prompt;
  assert.match(p, /CHI NHÁNH KiotViet "Chi nhánh Phương Đình"/);
  assert.match(p, /\[KV:@bot chào em Chi nhánh Phương Đình\]/);
});

test('nhóm chủ máy chọn ở Cài đặt được ưu tiên hơn nhóm tự nhận', async () => {
  const { fleet } = mkFleet([{ id: 'z1', token: TK(1), group: 'grpX', branch: 'Hồng Hà' }]);
  const b = fleet.extras[0].bot;
  await b.onUpdate(ev('@bot hi'), true);
  assert.equal(b.homeGroup(), 'grpX');
});

test('chủ máy nhắn RIÊNG bot phụ → được nhắc ra lệnh ở Telegram, không chạy AI', async () => {
  const { fleet, sent, ai } = mkFleet([{ id: 'z1', token: TK(1), branch: 'Sơn Đồng' }]);
  const r = await fleet.extras[0].bot.onMessage({ message_id: 'p1', from: { id: 'boss1', display_name: 'Anh' }, chat: { id: 'boss1', chat_type: 'PRIVATE' }, text: 'làm báo cáo' }, 'text');
  assert.equal(r, 'phu-rieng'); assert.equal(ai.length, 0); assert.match(sent[0].text, /bot Telegram quản lý/); assert.match(sent[0].text, /Sơn Đồng/);
});

test('/zalobot tatca: mỗi bot phụ nhắn vào ĐÚNG nhóm của mình bằng ĐÚNG token của mình; bot chưa có nhóm báo rõ', async () => {
  const { fleet, sent } = mkFleet([{ id: 'z1', label: 'PĐ', token: TK(1), group: 'g1', branch: 'Phương Đình' }, { id: 'z2', label: 'HH', token: TK(2), group: 'g2', branch: 'Hồng Hà' }, { id: 'z3', label: 'SĐ', token: TK(3), branch: 'Sơn Đồng' }]);
  const r = await fleet.command('tatca | Họp lúc 8h sáng mai');
  assert.match(r, /2\/3/); assert.match(r, /SĐ: ✗ chưa có nhóm/);
  assert.deepEqual(sent.map((x) => [x.token, x.chat_id, x.text]).sort(), [[TK(1), 'g1', 'Họp lúc 8h sáng mai'], [TK(2), 'g2', 'Họp lúc 8h sáng mai']]);
});

test('/zalobot gui <chi nhánh> chỉ gửi bot khớp (không dấu); tên nhóm của bot chính vẫn chuyển cho bot chính', async () => {
  const { fleet, sent } = mkFleet([{ id: 'z1', label: 'PĐ', token: TK(1), group: 'g1', branch: 'Phương Đình' }, { id: 'z2', label: 'HH', token: TK(2), group: 'g2', branch: 'Hồng Hà' }], { mainToken: TK(9) });
  const r = await fleet.command('gui hong ha | Kiểm kho');
  assert.match(r, /1\/1/); assert.equal(sent.length, 1); assert.equal(sent[0].chat_id, 'g2');
  const r2 = await fleet.command('gui nhóm lạ | abc');
  assert.match(r2, /không thấy nhóm/i);       // bot chính trả lời
  assert.match(await fleet.command('dsbot'), /Phương Đình[\s\S]*Hồng Hà/);
});

test('/zalobot lam tatca: AI từng bot làm với chi nhánh riêng rồi đăng vào nhóm', async () => {
  const { fleet, sent, ai } = mkFleet([{ id: 'z1', label: 'PĐ', token: TK(1), group: 'g1', branch: 'Phương Đình' }, { id: 'z2', label: 'HH', token: TK(2), group: 'g2', branch: 'Hồng Hà' }]);
  const r = await fleet.command('lam tatca | báo doanh số hôm nay');
  assert.match(r, /PĐ: ✓/); assert.match(r, /HH: ✓/);
  assert.equal(ai.length, 2);
  assert.ok(ai.some((x) => /\[KV:báo doanh số hôm nay Phương Đình\]/.test(x.prompt) && /chi nhánh "Phương Đình"/.test(x.prompt)));
  assert.ok(ai.some((x) => /\[KV:báo doanh số hôm nay Hồng Hà\]/.test(x.prompt)));
  assert.deepEqual(sent.map((x) => x.chat_id).sort(), ['g1', 'g2']);
});

test('/zalobot chidan tatca + bot chính gắn chi nhánh cho nhóm bằng chinhanh', async () => {
  const { fleet, main, ai } = mkFleet([{ id: 'z1', token: TK(1), group: 'g1', branch: 'Phương Đình' }], { mainToken: TK(9) });
  assert.match(await fleet.command('chidan tatca | Luôn chào khách bằng "Dạ"'), /Đã lưu chỉ dẫn/);
  assert.match(fleet.extras[0].bot.groupContext('g1', false), /Luôn chào khách/);
  await main.onUpdate(ev('@bot hi', { chat: { id: 'gm', chat_type: 'GROUP' }, from: { id: 'boss1', display_name: 'Anh' } }), true);
  assert.match(await fleet.command('chinhanh 1 | Đức Thượng'), /gắn chi nhánh KiotViet "Đức Thượng"/);
  assert.match(main.groupContext('gm', true), /CHI NHÁNH KiotViet "Đức Thượng"/);
  assert.ok(ai.length >= 1);
});
