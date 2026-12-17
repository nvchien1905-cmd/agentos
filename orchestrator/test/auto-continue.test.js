'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { createAutoContinue, asksOwner, MAX_CHAIN } = require('../src/autoContinue');

const TODOS = [{ c: 'K1 khung', s: 'completed' }, { c: 'K2 bán hàng', s: 'in_progress' }, { c: 'K3 thiết lập', s: 'pending' }];

function env() {
  const kv = new Map(), jobs = new Map(), sent = [], todos = new Map(); let t = Date.UTC(2026, 11, 17, 2, 0, 0), seq = 0;
  const add = (o) => { const id = ++seq; const j = Object.assign({ id, chat_id: '42', lane: 'main', project: 'p1', status: 'done' }, o); jobs.set(id, j); return j; };
  const A = createAutoContinue({
    db: { kvGet: (k) => kv.get(k), kvSet: (k, v) => kv.set(k, v), getJob: (id) => jobs.get(id), scopeOf: (j) => j.chat_id + '#' + (j.project || ''),
      lastJobId: (scope) => Math.max(0, ...[...jobs.values()].filter((j) => j.chat_id + '#' + (j.project || '') === scope).map((j) => j.id)) },
    log: () => {}, now: () => t, notify: async (c, x) => { sent.push(x); }, readTodos: async (id) => todos.get(id) || null,
    submit: (job, prompt) => add({ chat_id: job.chat_id, project: job.project, prompt, status: 'queued' }).id,
  });
  return { A, jobs, sent, todos, add, adv: (ms) => { t += ms; }, last: () => [...jobs.values()].pop() };
}

test('tự làm tiếp: việc lỗi giữa chừng (tiến trình bị tắt) khi kế hoạch còn dở → sau vài phút tự giao phần còn lại, kèm danh sách việc + yêu cầu gốc', async () => {
  const E = env();
  const j = E.add({ prompt: 'Xây POS giống hệt KiotViet' }); E.todos.set(j.id, TODOS);
  assert.ok(E.A.consider(j, 'error', { error: 'Thoát với mã null' }));
  await E.A.tick(); assert.equal(E.jobs.size, 1, 'chờ trước khi làm tiếp');
  E.adv(3 * 60000); await E.A.tick();
  const n = E.last(); assert.equal(E.jobs.size, 2);
  assert.match(n.prompt, /^Tự làm tiếp việc #1 —/); assert.match(n.prompt, /2\/3 mục chưa xong/); assert.match(n.prompt, /⬜ K3 thiết lập/); assert.match(n.prompt, /Yêu cầu gốc:\nXây POS giống hệt KiotViet$/);
  assert.equal(n.project, 'p1'); assert.match(E.sent[0], /tự làm tiếp \(việc #2\)/);
  // lần sau: đếm lần, giữ yêu cầu gốc, không lồng lời dặn
  n.status = 'error'; E.todos.set(n.id, TODOS); E.A.consider(n, 'error', { error: 'x' }); E.adv(10 * 60000); await E.A.tick();
  assert.match(E.last().prompt, /^Tự làm tiếp việc #1 \[lần 2\]/); assert.equal((E.last().prompt.match(/Yêu cầu gốc/g) || []).length, 1);
});

test('tự làm tiếp: KHÔNG chạy khi kế hoạch đã xong, khi AI đang hỏi chủ máy, khi chủ máy nhắn việc mới, khi hủy, việc nền/hệ thống', async () => {
  const E = env();
  const a = E.add({ prompt: 'việc A' }); E.todos.set(a.id, TODOS.map((t) => ({ ...t, s: 'completed' })));
  E.A.consider(a, 'done', { text: 'Xong hết.' }); E.adv(120000); await E.A.tick(); assert.equal(E.jobs.size, 1, 'kế hoạch xong');
  const b = E.add({ prompt: 'việc B' }); E.todos.set(b.id, TODOS);
  assert.equal(E.A.consider(b, 'done', { text: 'Em làm xong K1. Anh chọn giao diện sáng hay tối?' }), false, 'đang hỏi chủ máy');
  assert.equal(E.A.consider(b, 'cancelled', {}), false, 'hủy');
  const c = E.add({ prompt: 'việc C' }); E.todos.set(c.id, TODOS); E.A.consider(c, 'error', { error: 'x' });
  E.add({ prompt: 'chủ máy nhắn việc khác' }); E.adv(10 * 60000); await E.A.tick(); assert.equal(E.jobs.size, 4, 'có việc mới trong cuộc trò chuyện');
  assert.equal(E.A.consider(E.add({ prompt: 'x', lane: 'bg' }), 'error', {}), false);
  assert.equal(E.A.consider(E.add({ prompt: 'x', chat_id: 'sys:fb' }), 'error', {}), false);
  assert.equal(E.A.consider(E.add({ prompt: '[NHIỆM VỤ #1] Ngày 1/100' }), 'error', {}), false);
});

test('tự làm tiếp: xong lượt mà kế hoạch còn dở (không hỏi gì) → 1 phút sau làm tiếp; tới trần thì dừng và báo', async () => {
  const E = env();
  const j = E.add({ prompt: 'Tự làm tiếp việc #7 [lần ' + MAX_CHAIN + '] — x\nYêu cầu gốc:\nviệc gốc' }); E.todos.set(j.id, TODOS);
  E.A.consider(j, 'done', { text: 'Đã làm K1, K2 đang chạy.' }); E.adv(61000); await E.A.tick();
  assert.equal(E.jobs.size, 1, 'quá trần không giao thêm'); assert.match(E.sent[0], /đã tự làm tiếp 20 lần/);
  const k = E.add({ prompt: 'việc mới' }); E.todos.set(k.id, TODOS);
  E.A.consider(k, 'done', { text: 'Đã làm K1.' }); E.adv(61000); await E.A.tick(); assert.equal(E.jobs.size, 3);
});

test('asksOwner nhận ra câu hỏi cuối câu trả lời', () => {
  assert.ok(asksOwner('…\nAnh muốn em làm tiếp phần nào?'));
  assert.ok(asksOwner('Anh xác nhận giúp em giá bán nhé.'));
  assert.ok(!asksOwner('Đã xong K1. Đang làm K2.'));
});

test('index.js nối tự làm tiếp vào worker chính và vòng 30 giây', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  assert.match(src, /onFinish: \(job, outcome, res\) => autoCont\.consider/);
  assert.match(src, /autoCont\.tick\(\)/);
});

test('tự làm tiếp: tiến trình AI bị dừng đột ngột (tín hiệu) khi CHƯA kịp lập danh sách việc → vẫn tự làm tiếp sau 30 giây, kèm lời dặn không pkill rộng', async () => {
  const E = env();
  const j = E.add({ prompt: 'Tiếp tục việc #39 [lần 2] (trước đó bị ngắt…)\nYêu cầu gốc:\nXây POS' });
  E.A.consider(j, 'error', { error: 'Tiến trình AI bị dừng đột ngột (tín hiệu SIGTERM)', signal: 'SIGTERM' });
  E.adv(31000); await E.A.tick();
  assert.equal(E.jobs.size, 2); const n = E.last();
  assert.match(n.prompt, /^Tự làm tiếp việc #1 — .*giữa chừng/); assert.match(n.prompt, /KHÔNG dùng pkill/); assert.match(n.prompt, /Yêu cầu gốc:\nXây POS$/);
  const k = E.add({ prompt: 'việc lỗi thường' }); E.A.consider(k, 'error', { error: 'API lỗi 500' }); E.adv(10 * 60000); await E.A.tick();
  assert.equal(E.jobs.size, 3, 'lỗi thường mà không có danh sách việc thì không tự làm tiếp');
});

test('exitWhy: ghi rõ tín hiệu dừng thay cho "Thoát với mã null"', () => {
  const { exitWhy } = require('../src/engines/proc');
  assert.equal(exitWhy({ code: null, signal: 'SIGKILL' }), 'Tiến trình AI bị dừng đột ngột (tín hiệu SIGKILL)');
  assert.equal(exitWhy({ code: 1 }), 'Thoát với mã 1');
});
