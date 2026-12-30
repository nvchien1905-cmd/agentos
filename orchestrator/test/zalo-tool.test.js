'use strict';
// agentos-zalo (thao tác tệp Zalo theo tên) + agentos-design soat (soát cả bộ trước khi gửi): phần logic chạy được không cần Chrome/Zalo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const ZCLI = path.join(ROOT, 'iso/config/includes.chroot/usr/local/bin/agentos-zalo');
const DCLI = path.join(ROOT, 'iso/config/includes.chroot/usr/local/bin/agentos-design');
const Z = require(ZCLI);

test('agentos-zalo: cú pháp đúng, đủ lệnh', () => {
  const r = cp.spawnSync(process.execPath, ['--check', ZCLI], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const s = fs.readFileSync(ZCLI, 'utf8');
  for (const c of ['dangmo', 'mo', 'tep', 'thuhoi', 'gui', 'do']) assert.ok(s.includes("cmd === '" + c + "'"), 'thiếu lệnh ' + c);
  assert.ok(s.startsWith('#!/usr/bin/env node'));
});

test('mẫu tên: chuỗi con không dấu/hoa thường, nhiều mẫu, biểu thức, *', () => {
  assert.ok(Z.matcher('r3')('OnnClean-05-tay-xoong-v7-R3-ma.pdf'));
  assert.ok(Z.matcher('hương quế')('Tem-HUONG-QUE.pdf'.replace(/-/g, ' ')));
  assert.ok(Z.matcher('r2, r3')('x-r2-y.pdf'));
  assert.equal(Z.matcher('/-r[0-3]-/')('a-r4-b.pdf'), false);
  assert.ok(Z.matcher('/-r[0-3]-/')('a-r3-b.pdf'));
  assert.ok(Z.matcher('*')('bất kỳ'));
  assert.equal(Z.matcher(''), null);
});

test('chọn tệp thu hồi: CHỈ tệp của mình, chưa thu hồi, khớp mẫu, trừ mẫu giữ lại (vụ 30/12 thu hồi nhầm bộ r4)', () => {
  const items = [
    { name: 'OnnClean-01-r3.pdf', mine: true, time: '10:22', kind: 'file' },
    { name: 'OnnClean-01-r4.pdf', mine: true, time: '12:22', kind: 'file' },
    { name: 'OnnClean-02-r3-KICH-THUOC.pdf', mine: true, time: '11:03', kind: 'file' },
    { name: 'Khuon-be-r3.pdf', mine: false, time: '11:57', kind: 'file' },          // của người khác: không bao giờ chọn
    { name: 'OnnClean-03-r3.pdf', mine: true, recalled: true, time: '10:23', kind: 'file' },
    { name: 'Ảnh', mine: true, time: '10:30', kind: 'image' },
  ];
  const pick = Z.pickRecall(items, { ten: 'OnnClean', tru: 'r4' }).map((x) => x.name);
  assert.deepEqual(pick, ['OnnClean-01-r3.pdf', 'OnnClean-02-r3-KICH-THUOC.pdf']);
  assert.deepEqual(Z.pickRecall(items, { ten: 'r3', sau: '11:00' }).map((x) => x.name), ['OnnClean-02-r3-KICH-THUOC.pdf']);
  assert.deepEqual(Z.pickRecall(items, { ten: '*', anh: true, truoc: '10:25' }).map((x) => x.name), ['OnnClean-01-r3.pdf']);
  assert.deepEqual(Z.pickRecall(items, { ten: '*', anh: true, sau: '10:25', truoc: '10:40' }).map((x) => x.name), ['Ảnh']);
  assert.throws(() => Z.pickRecall(items, {}), /cần --ten/);
});

test('tên tài khoản từ tiêu đề tab, so tên nhóm không phân biệt dấu/hoa', () => {
  assert.equal(Z.account('Zalo - Ha Onnclean'), 'Ha Onnclean');
  assert.equal(Z.account('(3) Zalo - Ha Onnclean'), 'Ha Onnclean');
  assert.equal(Z.account('Zalo'), '');
  assert.ok(Z.sameName('Sản xuất  tem', 'san xuat tem'));
  assert.equal(Z.sameName('SIMCHA - HAPPYLIFE', 'sản xuất tem'), false);
});

test('gửi tệp đi qua hàng rào Zalo: tắt / ngoài giờ / tài khoản sai thì từ chối; được thì ghi lịch sử (tính hạn mức)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-')), f = path.join(dir, 'zalo.json');
  const old = process.env.AGENTOS_ZALO_FILE; process.env.AGENTOS_ZALO_FILE = f;
  process.env.AGENTOS_DIR = ROOT;
  try {
    fs.writeFileSync(f, JSON.stringify({ enabled: false }));
    assert.match(Z.gateSend('sản xuất tem', 'a.pdf').reason, /TẮT/);
    fs.writeFileSync(f, JSON.stringify({ enabled: true, from: 0, to: 1440, minGap: 0, mode: 'tudong', autoMig: 2, limMig: 1 }));
    assert.equal(Z.gateSend('sản xuất tem', 'a.pdf').ok, true);
    const c = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.equal(c.history.length, 1); assert.match(c.history[0].text, /\[Tệp\] a\.pdf/); assert.equal(c.history[0].by, 'agentos-zalo');
    fs.writeFileSync(f, JSON.stringify({ enabled: true, from: 0, to: 1440, minGap: 0, block: ['Sản xuất tem'] }));
    assert.match(Z.gateSend('san xuat tem', 'a.pdf').reason, /KHÔNG tự gửi/);
  } finally { if (old === undefined) delete process.env.AGENTOS_ZALO_FILE; else process.env.AGENTOS_ZALO_FILE = old; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('agentos-design: có lệnh soat + phang, kiểm khung thừa/chữ lệch trong khung', () => {
  const s = fs.readFileSync(DCLI, 'utf8');
  assert.ok(s.includes("cmd === 'soat'") && s.includes("cmd === 'phang'"));
  assert.match(s, /ẢNH TRONG SUỐT/);
  assert.match(s, /LẪN nhiều phiên bản/);
  assert.match(s, /rộng hơn chữ nhiều/);
  assert.match(s, /LỆCH trong khung/);
  assert.match(s, /ket-qua\.json/);
});

test('lời nhắc AI: soát cả bộ trước khi gửi; tệp Zalo dùng agentos-zalo', () => {
  const s = fs.readFileSync(path.join(ROOT, 'orchestrator/src/index.js'), 'utf8');
  assert.match(s, /const DESIGN_HINT = .*agentos-design soat/);
  assert.match(s, /const ZALO_RECALL = .*agentos-zalo thuhoi/);
  assert.match(s, /const ZALO_RECALL = .*agentos-zalo gui/);
  const g = fs.readFileSync(path.join(ROOT, 'orchestrator/src/design-guide.md'), 'utf8');
  assert.match(g, /agentos-design soat/);
});
