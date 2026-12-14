'use strict';
// Bot phụ: tin ĐẦU TIÊN của một cuộc trò chuyện chưa chọn dự án → hỏi "tin này thuộc dự án nào" ngay (không đợi vắng 3 giờ); chọn xong thì không hỏi lại tới lần vắng sau.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { createProjects } = require('../src/projects');
const { createProjectFlow } = require('../src/projectFlow');

function mk(askFirst) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-')); const kv = new Map(); const db = { kvGet: (k) => (kv.has(k) ? kv.get(k) : null), kvSet: (k, v) => { kv.set(k, String(v)); }, kvDel: (k) => { kv.delete(k); }, history: () => [] }; const t = 1700000000000;
  const projects = createProjects({ baseDir: dir, db, now: () => t, log: () => {} });
  const sent = []; const flow = createProjectFlow({ askFirst, db, projects, isAdmin: () => true, submit: (c, text, a, b, pid) => { sent.push({ text, pid }); return null; }, now: () => t, send: () => null });
  return { projects, flow, sent };
}

test('bot phụ hỏi dự án ngay tin đầu, chọn xong thì giao tin đã giữ và không hỏi lại', async () => {
  const { projects, flow, sent } = mk(true);
  const p = projects.create('Zalo Đức Thượng', '42');
  const g = flow.gate('42', '42', 'Trả lời khách giúp anh', 0);
  assert.ok(g && /thuộc dự án nào/.test(g.text) && /đúng chỗ/.test(g.text));
  assert.match(g.buttons.flat().map((b) => b.text).join('|'), /Zalo Đức Thượng/);
  const r = await flow.callback({ from: { id: 42 }, message: { chat: { id: 42 } }, data: 'pj:pick:' + p.id });
  assert.match(r, /Đã chọn/); assert.deepEqual(sent, [{ text: 'Trả lời khách giúp anh', pid: p.id }]);
  assert.equal(flow.gate('42', '42', 'việc tiếp', Date.now()), null, 'đã chọn rồi thì không hỏi lại');
});

test('bot phụ: đã vào dự án có tên bằng /duan thì không hỏi; bot quản lý giữ nguyên (không hỏi tin đầu)', () => {
  const a = mk(true); const p = a.projects.create('Kế toán', '7'); a.projects.setActive('7', p.id);
  assert.equal(a.flow.gate('7', '7', 'làm báo cáo', 0), null);
  const m = mk(false);
  assert.equal(m.flow.gate('7', '7', 'làm báo cáo', 0), null);
});
