'use strict';
// Công cụ thiết kế agentos-design: đủ tệp đi kèm (hướng dẫn, phông, mẫu), mã không lỗi cú pháp, lời nhắc AI có quy trình thiết kế
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const CLI = path.join(ROOT, 'iso/config/includes.chroot/usr/local/bin/agentos-design');
const SRC = path.join(ROOT, 'orchestrator/src');

test('agentos-design: cú pháp đúng, có đủ lệnh', () => {
  const r = cp.spawnSync(process.execPath, ['--check', CLI], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const s = fs.readFileSync(CLI, 'utf8');
  for (const c of ['huongdan', 'fonts', 'pdf', 'png', 'kiemtra', 'mau', 'vidu']) assert.ok(s.includes("'" + c + "'"), 'thiếu lệnh ' + c);
  assert.ok(s.startsWith('#!/usr/bin/env node'));
});

test('agentos-design: huongdan in ra quy trình, vidu chép mẫu', () => {
  const env = Object.assign({}, process.env, { AGENTOS_DIR: ROOT });
  const g = cp.spawnSync(process.execPath, [CLI, 'huongdan'], { encoding: 'utf8', env });
  assert.strictEqual(g.status, 0, g.stderr);
  assert.match(g.stdout, /KHÔNG vá, tẩy, xoá hay đè chữ lên ảnh bitmap/);
  assert.match(g.stdout, /MỞ XEM TỪNG Ô PHÓNG TO/);
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'vidu-'));
  const v = cp.spawnSync(process.execPath, [CLI, 'vidu', dir], { encoding: 'utf8', env });
  assert.strictEqual(v.status, 0, v.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'mau-tem-nhan-in.html')) && fs.existsSync(path.join(dir, 'mau-bai-dang-facebook.html')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('phông thiết kế: tệp TTF thật + giấy phép OFL, mẫu in có @page và vùng an toàn', () => {
  const fd = path.join(SRC, 'design-fonts');
  const ttf = fs.readdirSync(fd).filter((f) => f.endsWith('.ttf'));
  assert.ok(ttf.length >= 10);
  for (const f of ttf) assert.deepStrictEqual([...fs.readFileSync(path.join(fd, f)).subarray(0, 4)], [0, 1, 0, 0], f + ' không phải TTF');
  for (const fam of ['bevietnampro', 'montserrat', 'nunito']) assert.ok(fs.existsSync(path.join(fd, 'OFL-' + fam + '.txt')));
  const tem = fs.readFileSync(path.join(SRC, 'design-examples/tem-nhan-in.html'), 'utf8');
  assert.match(tem, /@page \{ size: 79mm 116mm/);
  assert.match(tem, /class="safe"/);
});

test('lời nhắc AI: việc thiết kế phải theo quy trình agentos-design', () => {
  const s = fs.readFileSync(path.join(SRC, 'index.js'), 'utf8');
  assert.match(s, /const DESIGN_HINT = .*agentos-design huongdan/);
  assert.match(s, /const ONEDRIVE_HINT = OFFICE_HINT \+ DESIGN_HINT \+/);
});

test('gói cập nhật: mọi tệp trong orchestrator/src (kể cả phông, mẫu) có tên hợp lệ với máy khách', () => {
  const lib = require('../../update/lib.js');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const names = walk(SRC).map((p) => 'opt/agentos/orchestrator/src/' + path.relative(SRC, p).split(path.sep).join('/'));
  const r = lib.checkEntries(names);
  assert.deepStrictEqual(r.bad, []);
});
