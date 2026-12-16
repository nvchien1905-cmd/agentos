'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createWorker } = require('../src/worker');
const { resumePlan } = require('../src/resume');

const H = 3600000, NOW = 1797430000000;

test('tắt dịch vụ (cập nhật) giữa chừng: việc KHÔNG bị đánh dấu "đã hủy", không báo hủy, giữ phiên AI; khởi động lại thì thành "bị ngắt"', async () => {
  const db = openDb(':memory:'); const sent = []; let killed;
  const engine = { start: () => { let res; const done = new Promise((r) => { res = r; }); killed = () => res({ ok: false, cancelled: true, error: 'đã hủy' }); return { done, kill() { killed(); } }; } };
  db.kvSet('session:7:claude', 'phien-cu');
  const worker = createWorker({ db, engines: { claude: engine }, order: ['claude'], notify: async (c, t) => { sent.push(t); }, log: () => {} });
  const id = db.addJob(7, 'làm liên tục đi');
  const w = worker.wake();
  for (let i = 0; i < 50 && db.getJob(id).status !== 'running'; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(db.getJob(id).status, 'running');
  await worker.stop(); await w;
  assert.equal(db.getJob(id).status, 'running', 'để nguyên, lần khởi động sau xử lý');
  assert.ok(!sent.some((t) => /đã hủy/.test(t)), 'không báo "đã hủy"');
  const it = db.markInterrupted();
  assert.deepEqual(it.map((j) => j.id), [id]);
  assert.equal(db.getJob(id).status, 'interrupted');
});

test('hủy thật (chủ máy bấm hủy) vẫn là "đã hủy"', async () => {
  const db = openDb(':memory:'); const sent = [];
  let kill; const engine = { start: () => { let res; const done = new Promise((r) => { res = r; }); kill = () => res({ ok: false, cancelled: true }); return { done, kill() { kill(); } }; } };
  const worker = createWorker({ db, engines: { claude: engine }, order: ['claude'], notify: async (c, t) => { sent.push(t); }, log: () => {} });
  const id = db.addJob(7, 'x'); const w = worker.wake();
  for (let i = 0; i < 50 && db.getJob(id).status !== 'running'; i++) await new Promise((r) => setTimeout(r, 10));
  worker.cancelJob(id); await w;
  assert.equal(db.getJob(id).status, 'cancelled'); assert.ok(sent.some((t) => /đã hủy/.test(t)));
  await worker.stop();
});

test('resumePlan: tắt êm → làm tiếp dù việc chạy lâu; tắt đột ngột chỉ việc mới; tắt êm tối đa 12 lần, đột ngột 3 lần; giữ yêu cầu gốc', () => {
  const j = { id: 8, chat_id: '6779563913', lane: 'main', prompt: 'Làm liên tục đi em', created_at: NOW - 10 * H };
  assert.equal(resumePlan(j, { stoppedAt: 0, now: NOW, count: 1 }), null, 'mất điện + việc cũ 10 giờ → không tự làm');
  const r1 = resumePlan(j, { stoppedAt: NOW - 120000, now: NOW, count: 1 });
  assert.match(r1.prompt, /^Tiếp tục việc #8 \(/); assert.match(r1.prompt, /Yêu cầu gốc:\nLàm liên tục đi em$/);
  assert.ok(resumePlan(Object.assign({}, j, { created_at: NOW - H }), { stoppedAt: 0, now: NOW, count: 1 }), 'việc mới < 2 giờ vẫn làm tiếp');
  const r2 = resumePlan({ id: 9, chat_id: j.chat_id, lane: 'main', prompt: r1.prompt, created_at: NOW }, { stoppedAt: NOW, now: NOW, count: 1 });
  assert.match(r2.prompt, /^Tiếp tục việc #9 \[lần 2\]/); assert.match(r2.prompt, /Yêu cầu gốc:\nLàm liên tục đi em$/);
  assert.equal((r2.prompt.match(/Yêu cầu gốc/g) || []).length, 1, 'không lồng yêu cầu');
  const r3 = resumePlan({ id: 10, chat_id: j.chat_id, lane: 'main', prompt: r2.prompt, created_at: NOW }, { stoppedAt: NOW, now: NOW, count: 1 });
  assert.match(r3.prompt, /\[lần 3\]/);
  // tắt ÊM: một lần cập nhật khởi động lại 2–3 lần liền → lần 4 vẫn làm tiếp (việc #17 từng bị bỏ dở), trần 12
  const r4 = resumePlan({ id: 11, chat_id: j.chat_id, lane: 'main', prompt: r3.prompt, created_at: NOW }, { stoppedAt: NOW, now: NOW, count: 1 });
  assert.match(r4.prompt, /\[lần 4\]/); assert.equal(r4.round, 4);
  const mk = (n) => 'Tiếp tục việc #1 [lần ' + n + '] (x)\nYêu cầu gốc:\nLàm liên tục đi em';
  assert.ok(resumePlan({ id: 12, chat_id: j.chat_id, lane: 'main', prompt: mk(11), created_at: NOW }, { stoppedAt: NOW, now: NOW, count: 1 }));
  assert.equal(resumePlan({ id: 13, chat_id: j.chat_id, lane: 'main', prompt: mk(12), created_at: NOW }, { stoppedAt: NOW, now: NOW, count: 1 }), null, 'trần 12 lần');
  // tắt ĐỘT NGỘT: vẫn tối đa 3 lần
  assert.equal(resumePlan({ id: 14, chat_id: j.chat_id, lane: 'main', prompt: r3.prompt, created_at: NOW }, { stoppedAt: 0, now: NOW, count: 1 }), null);
  assert.equal(resumePlan(Object.assign({}, j, { lane: 'event' }), { stoppedAt: NOW, now: NOW, count: 1 }), null);
  assert.equal(resumePlan(Object.assign({}, j, { chat_id: 'sys:x' }), { stoppedAt: NOW, now: NOW, count: 1 }), null);
});

test('index.js: chỉ báo "bị ngắt" ở lần đầu của chuỗi làm tiếp, không gửi trùng 2 tin', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'index.js'), 'utf8');
  assert.match(src, /if \(round <= 1\) notify\(j\.chat_id, msg\)\.catch\(\(\) => \{ setTimeout/);
  assert.doesNotMatch(src, /notify\(j\.chat_id, msg\)\.catch\(\(\) => \{\}\);\n\s*setTimeout\(\(\) => notify\(j\.chat_id, msg\)/);
});
