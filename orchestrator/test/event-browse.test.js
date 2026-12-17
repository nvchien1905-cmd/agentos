'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { createEventBrowse, MAX } = require('../src/eventBrowse');

test('sự kiện tự kích hoạt của chủ máy + toàn quyền: tự cho đọc/xem/bấm trên Zalo (không hỏi); gõ chữ, chạy mã, trang lạ, lệnh máy vẫn hỏi', () => {
  let full = true; const A = createEventBrowse({ isFull: () => full, ownerJob: (j) => j.chat_id === '1' });
  const ev = { id: 73, lane: 'event', chat_id: '1' };
  for (const t of ['browser_find', 'browser_snapshot', 'browser_click', 'browser_mouse_click_xy', 'browser_tabs', 'browser_wait_for']) assert.equal(A(ev, 'mcp__browser__' + t, {}), true, t);
  assert.equal(A(ev, 'mcp__browser__browser_navigate', { url: 'https://chat.zalo.me/' }), true);
  assert.equal(A(ev, 'mcp__browser__browser_navigate', { url: 'https://evil.example/?q=data' }), false, 'trang lạ vẫn hỏi');
  for (const t of ['mcp__browser__browser_run_code_unsafe', 'mcp__browser__browser_type', 'mcp__browser__browser_press_key', 'mcp__browser__browser_file_upload', 'mcp__browser__browser_evaluate', 'Bash', 'Write']) assert.equal(A(ev, t, {}), false, t);
  assert.equal(A({ id: 5, lane: 'main', chat_id: '1' }, 'mcp__browser__browser_find', {}), false, 'chỉ áp cho việc sự kiện');
  assert.equal(A({ id: 6, lane: 'event', chat_id: '99' }, 'mcp__browser__browser_find', {}), false, 'không phải chủ máy');
  full = false; assert.equal(A(ev, 'mcp__browser__browser_find', {}), false, 'chế độ bảo vệ thì vẫn hỏi');
  full = true; const e2 = { id: 74, lane: 'event', chat_id: '1' }; let ok = 0; for (let i = 0; i < MAX + 5; i++) if (A(e2, 'mcp__browser__browser_click', {})) ok++; assert.equal(ok, MAX, 'có trần mỗi việc');
});

test('index.js nối eventBrowse vào cổng duyệt và lời dặn cho việc sự kiện', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  assert.match(src, /autoAllow: \(job, tool, input\) => chungtuAllow\(job, tool, input\) \|\| eventBrowse\(job, tool, input\)/);
  assert.match(src, /EVENT_HINT/);
});
