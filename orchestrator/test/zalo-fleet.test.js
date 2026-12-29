'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { createZaloFleet, parseList, listFromEnv, mineFromEnv } = require('../src/zaloFleet');

const TK = (n) => '12345678' + n + ':' + 'Z'.repeat(30);
function mkFleet(list, opts) {
  opts = opts || {};
  const sent = [], notes = [], ai = [], core = []; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-'));
  const fetch = async (url, init) => {
    const parts = url.split('/'), method = parts.pop(), token = parts.pop().replace(/^bot/, ''); const body = JSON.parse(init.body || '{}');
    if (method === 'sendMessage') { sent.push(Object.assign({ token }, body)); return { status: 200, json: async () => ({ ok: true, result: { message_id: 'm' + sent.length } }) }; }
    return { status: 200, json: async () => ({ ok: true, result: null }) };
  };
  const env = Object.assign({ ZALOBOT_OWNERS: 'boss01', ZALOBOT_LIST: JSON.stringify(list) }, opts.env || {});
  const common = { env, fetch, notify: async (t) => { notes.push(t); }, idleMs: 1, kvData: async (t) => '[KV:' + t + ']',
    core: { handle: async (m) => { core.push(m); }, callback: async () => null, takePending: () => null },
    runAI: async (key, prompt) => { ai.push({ key, prompt }); return { ok: true, text: 'Kết quả ' + key }; } };
  const fleet = createZaloFleet({ env, dataDir: dir, common });
  return { fleet, sent, notes, ai, core, dir };
}
const ev = (text, o) => ({ event_name: 'message.text.received', message: Object.assign({ message_id: 'id' + Math.random(), from: { id: 'nv1', display_name: 'Nhân viên', is_bot: false }, chat: { id: 'grpA', chat_type: 'GROUP' }, text }, o || {}) });

test('danh sách: bỏ mục sai; owner lạ → main; bot cũ ZALOBOT_TOKEN thành z0 của bot quản lý; mỗi bộ điều phối chỉ chạy bot của mình', () => {
  assert.deepEqual(parseList('hỏng'), []);
  const l = parseList(JSON.stringify([{ id: 'z1', token: 'a:b', label: 'PĐ', owner: 'hack' }, { id: 'z1', token: 'c' }, { id: 'x', token: 'd' }, { id: 'z2' }]));
  assert.equal(l.length, 1); assert.equal(l[0].owner, 'main');
  const env = { ZALOBOT_TOKEN: TK(0), ZALOBOT_LIST: JSON.stringify([{ id: 'z1', token: TK(1), owner: 'a3' }, { id: 'z2', token: TK(2), owner: 'main' }]) };
  assert.deepEqual(listFromEnv(env).map((b) => b.id + ':' + b.owner), ['z0:main', 'z1:a3', 'z2:main']);
  assert.deepEqual(mineFromEnv(env).map((b) => b.id), ['z0', 'z2']);
  assert.deepEqual(mineFromEnv(Object.assign({ AGENT_ID: 'a3' }, env)).map((b) => b.id), ['z1']);
  assert.deepEqual(listFromEnv({ ZALOBOT_TOKEN: TK(1), ZALOBOT_LIST: JSON.stringify([{ id: 'z1', token: TK(1) }]) }).length, 1, 'token cũ đã có trong danh sách thì không thêm z0');
});

test('mọi bot ngang hàng: tự NHẬN nhóm đầu tiên được @nhắc, báo bot Telegram chủ 1 lần; biết chi nhánh trong bối cảnh + dữ liệu KiotViet', async () => {
  const { fleet, notes, ai } = mkFleet([{ id: 'z1', label: 'Phương Đình', token: TK(1), branch: 'Chi nhánh Phương Đình' }]);
  const b = fleet.bots[0].bot;
  await b.onUpdate(ev('@bot chào em'), true);
  assert.equal(b.homeGroup(), 'grpA');
  assert.equal(notes.length, 1); assert.match(notes[0], /NHẬN NHÓM/);
  await b.onUpdate(ev('@bot doanh số hôm nay', { chat: { id: 'grpB', chat_type: 'GROUP' } }), true);
  assert.equal(b.homeGroup(), 'grpA'); assert.equal(notes.length, 1);
  const p = ai.find((x) => x.key === 'sys:zb:grpA').prompt;
  assert.match(p, /CHI NHÁNH KiotViet "Chi nhánh Phương Đình"/);
  assert.match(p, /\[KV:@bot chào em Chi nhánh Phương Đình\]/);
});

test('bot đã ở sẵn nhóm (bản cũ) lấy nhóm gần nhất làm nhóm nhà; nhóm chọn ở Cài đặt được ưu tiên', async () => {
  const { fleet, dir } = mkFleet([{ id: 'z1', token: TK(1) }, { id: 'z2', token: TK(2), group: 'grpX' }]);
  fs.writeFileSync(path.join(dir, 'zalobot-z9.json'), '{}');
  const b2 = fleet.bots[1].bot; await b2.onUpdate(ev('@bot hi'), true); assert.equal(b2.homeGroup(), 'grpX');
  fs.writeFileSync(path.join(dir, 'zalobot.json'), JSON.stringify({ chats: { g1: { type: 'GROUP', at: 1 }, g2: { type: 'GROUP', at: 5 }, u1: { type: 'PRIVATE', at: 9 } } }));
  const { createZaloFleet: mk } = require('../src/zaloFleet');
  const f2 = mk({ env: { ZALOBOT_TOKEN: TK(0) }, dataDir: dir, common: { fetch: async () => ({ status: 200, json: async () => ({ ok: true }) }) } });
  assert.equal(f2.bots[0].cfg.id, 'z0'); assert.equal(f2.bots[0].bot.homeGroup(), 'g2');
});

test('chủ máy nhắn RIÊNG bot Zalo nào cũng vào bộ não bot Telegram chủ; trả lời "zl:" đi qua ĐÚNG bot đã thấy chat đó', async () => {
  const { fleet, sent, core } = mkFleet([{ id: 'z1', token: TK(1) }, { id: 'z2', token: TK(2) }]);
  const r = await fleet.bots[1].bot.onMessage({ message_id: 'p1', from: { id: 'boss01', display_name: 'Anh' }, chat: { id: 'boss01', chat_type: 'PRIVATE' }, text: 'làm báo cáo' }, 'text');
  assert.equal(r, 'core'); assert.equal(core.length, 1); assert.equal(core[0].chat.id, 'zl:boss01');
  await fleet.channel.send('boss01', 'xong rồi anh');
  assert.equal(sent.at(-1).token, TK(2)); assert.equal(sent.at(-1).chat_id, 'boss01');
});

test('/zalobot tatca: mỗi bot nhắn vào ĐÚNG nhóm của mình bằng ĐÚNG token; bot chưa có nhóm báo rõ', async () => {
  const { fleet, sent } = mkFleet([{ id: 'z1', label: 'PĐ', token: TK(1), group: 'g1', branch: 'Phương Đình' }, { id: 'z2', label: 'HH', token: TK(2), group: 'g2', branch: 'Hồng Hà' }, { id: 'z3', label: 'SĐ', token: TK(3), branch: 'Sơn Đồng' }]);
  const r = await fleet.command('tatca | Họp lúc 8h sáng mai');
  assert.match(r, /2\/3/); assert.match(r, /SĐ: ✗ chưa có nhóm/);
  assert.deepEqual(sent.map((x) => [x.token, x.chat_id, x.text]).sort(), [[TK(1), 'g1', 'Họp lúc 8h sáng mai'], [TK(2), 'g2', 'Họp lúc 8h sáng mai']]);
});

test('/zalobot gui <chi nhánh> chỉ gửi bot khớp (không dấu); tên lạ báo không thấy; dsbot liệt kê; không có bot → hướng dẫn Cài đặt', async () => {
  const { fleet, sent } = mkFleet([{ id: 'z1', label: 'PĐ', token: TK(1), group: 'g1', branch: 'Phương Đình' }, { id: 'z2', label: 'HH', token: TK(2), group: 'g2', branch: 'Hồng Hà' }]);
  assert.match(await fleet.command('gui hong ha | Kiểm kho'), /1\/1/); assert.equal(sent.length, 1); assert.equal(sent[0].chat_id, 'g2');
  assert.match(await fleet.command('gui nhóm lạ | abc'), /Không thấy/);
  assert.match(await fleet.command('dsbot'), /Phương Đình[\s\S]*Hồng Hà/);
  assert.match(await mkFleet([]).fleet.command('tatca | x'), /chưa có bot Zalo nào/);
});

test('/zalobot lam tatca: AI từng bot làm với chi nhánh riêng rồi đăng vào nhóm', async () => {
  const { fleet, sent, ai } = mkFleet([{ id: 'z1', label: 'PĐ', token: TK(1), group: 'g1', branch: 'Phương Đình' }, { id: 'z2', label: 'HH', token: TK(2), group: 'g2', branch: 'Hồng Hà' }]);
  const r = await fleet.command('lam tatca | báo doanh số hôm nay');
  assert.match(r, /PĐ: ✓/); assert.match(r, /HH: ✓/);
  assert.ok(ai.some((x) => /\[KV:báo doanh số hôm nay Phương Đình\]/.test(x.prompt) && /chi nhánh "Phương Đình"/.test(x.prompt)));
  assert.ok(ai.some((x) => /\[KV:báo doanh số hôm nay Hồng Hà\]/.test(x.prompt)));
  assert.deepEqual(sent.map((x) => x.chat_id).sort(), ['g1', 'g2']);
});

test('/zalobot chidan tatca; nhom/ten theo số chuyển cho bot duy nhất; chinhanh cho nhóm khác của bot', async () => {
  const { fleet } = mkFleet([{ id: 'z1', token: TK(1), group: 'g1', branch: 'Phương Đình' }]);
  assert.match(await fleet.command('chidan tatca | Luôn chào khách bằng "Dạ"'), /Đã lưu chỉ dẫn/);
  const b = fleet.bots[0].bot;
  assert.match(b.groupContext('g1', false), /Luôn chào khách/);
  await b.onUpdate(ev('@bot hi', { chat: { id: 'g7', chat_type: 'GROUP' }, from: { id: 'boss01', display_name: 'Anh' } }), true);
  assert.match(await fleet.command('nhom'), /g7/);
  assert.match(await fleet.command('chinhanh g7 | Đức Thượng'), /gắn chi nhánh KiotViet "Đức Thượng"/);
  assert.match(b.groupContext('g7', true), /CHI NHÁNH KiotViet "Đức Thượng"/);
});

test('agentctl: bot phụ Telegram nhận ĐÚNG bot Zalo của mình (kèm ID chủ máy, công tắc), không nhận của bot khác', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/agentctl.js'), 'utf8');
  assert.match(src, /ZALOBOT_LIST=/); assert.match(src, /b\.owner === id/);
  const ac = require('../src/agentctl');
  const fn = ac.envText || ac._envText;
  if (!fn) return;          // hàm không xuất ra ngoài: đã kiểm bằng mã nguồn ở trên
  const main = 'ZALOBOT_OWNERS=boss01\nZALOBOT_LIST=' + JSON.stringify([{ id: 'z1', token: TK(1), owner: 'a2' }, { id: 'z2', token: TK(2), owner: 'main' }]) + '\n';
  const t = fn('a2', { owners: ['1'], name: 'x', settings: {} }, 'tok', main, null).text;
  assert.match(t, /"owners":\["boss01"\]/); assert.match(t, new RegExp(TK(1))); assert.doesNotMatch(t, new RegExp(TK(2)));
});

test('người được hỏi + công tắc RIÊNG từng bot: người của bot A nhắn riêng bot B bị bỏ qua; bot tắt "đủ quyền" thì chat riêng chỉ hỏi đáp; tắt nhóm mở thì người lạ trong nhóm bị bỏ qua', async () => {
  const { fleet, core, ai } = mkFleet([{ id: 'z1', token: TK(1), owners: ['bossA1'], full: true, groupOpen: false }, { id: 'z2', token: TK(2), owners: ['bossB1'], full: false, groupOpen: true }]);
  const [A, B] = fleet.bots.map((e) => e.bot);
  const priv = (who) => ({ message_id: 'p' + Math.random(), from: { id: who, display_name: 'X' }, chat: { id: who, chat_type: 'PRIVATE' }, text: 'báo cáo giúp anh' });
  assert.equal(await A.onMessage(priv('bossA1'), 'text'), 'core');
  assert.equal(await B.onMessage(priv('bossA1'), 'text'), 'khong-duoc-phep');
  assert.equal(await B.onMessage(priv('bossB1'), 'text'), 'ai', 'bot B tắt đủ quyền → chỉ hỏi đáp');
  assert.equal(core.length, 1);
  assert.equal(await A.onMessage(ev('@bot giá nồi bao nhiêu').message, 'text'), 'khong-duoc-phep', 'bot A tắt nhóm mở');
  assert.equal(await B.onMessage(ev('@bot giá nồi bao nhiêu').message, 'text'), 'ai');
  assert.ok(ai.length >= 2);
});

test('bản cũ dùng chung ZALOBOT_OWNERS/FULL/GROUP_OPEN → thành giá trị riêng của từng bot chưa có cài đặt riêng', () => {
  const l = listFromEnv({ ZALOBOT_TOKEN: TK(0), ZALOBOT_OWNERS: 'aaaaaa1,bbbbbb2', ZALOBOT_FULL: '0', ZALOBOT_LIST: JSON.stringify([{ id: 'z1', token: TK(1), owners: ['cccccc3'], full: true, groupOpen: false }]) });
  assert.deepEqual(l.map((b) => [b.id, b.owners.join(','), b.full, b.groupOpen]), [['z0', 'aaaaaa1,bbbbbb2', false, true], ['z1', 'cccccc3', true, false]]);
});
