'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// 30/12/2026: bot OnnClean thu hồi tệp trên Zalo Web bấm hụt liên tục (nút … chỉ hiện khi rê chuột, bấm vào tên tệp mở xem trước)
test('lời nhắc Zalo: có quy trình thu hồi tin trên Zalo Web, đi kèm cả hai chế độ (trợ lý Zalo bật/tắt)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  const m = src.match(/const ZALO_RECALL = '([^\n]*)';/);
  assert.ok(m, 'có ZALO_RECALL');
  const t = m[1];
  assert.match(t, /browser_hover/); assert.match(t, /Thêm/); assert.match(t, /Thu hồi/); assert.match(t, /KHÔNG bấm vào tên tệp/);
  assert.match(t, /Tin nhắn đã được thu hồi/); assert.match(t, /DƯỚI CÙNG/);
  assert.equal((src.match(/return ZALO_READ \+ ZALO_RECALL \+/g) || []).length, 2);
});
