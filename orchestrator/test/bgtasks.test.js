'use strict';
// Việc chạy nền hiện rõ: bgtasks.js (quét tiến trình mồ côi của bot → thẻ Telegram, báo xong) + agentos-nen (tên việc, tiến độ)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { createBgTasks, wrapTg, shortCmd } = require('../src/bgtasks');
const NEN = path.join(__dirname, '..', '..', 'iso/config/includes.chroot/usr/local/bin/agentos-nen');

const U = 1001, ME = 500;
function P(pid, ppid, comm, args, o) { return Object.assign({ pid, ppid, pgid: pid, uid: U, comm, args, start: 1000, cpu: 0, up: 5000 }, o || {}); }
function fakeTg() {
  const sent = [], edits = [], dels = []; let id = 10;
  return { sent, edits, dels, sendHtml: async (c, h) => { sent.push({ c, h }); return ++id; }, editHtml: async (c, m, h) => { edits.push({ c, m, h }); }, deleteMessage: async (c, m) => { dels.push(m); } };
}

test('quét: lấy chuỗi dựng video mồ côi, bỏ tiến trình hệ thống và việc đang chạy của bộ điều phối', () => {
  let cpu = 0;
  const list = () => [
    P(1, 0, 'systemd', '/sbin/init', { uid: 0 }),
    P(ME, 1, 'node', 'node src/index.js'),
    P(600, ME, 'claude', 'claude -p'), P(601, 600, 'python3', 'python3 job.py'),             // thuộc việc đang chạy → bỏ
    P(700, 1, 'bash', '/bin/bash vn/chain2.sh'), P(701, 700, 'bash', '/bin/bash vn/chain2.sh'),
    P(702, 701, 'python', 'venv/bin/python vn/build_vn.py v117', { cpu: (cpu += 400) }),
    P(800, 1, 'bash', '/bin/bash ./fbrun2.sh'), P(801, 800, 'sleep', 'sleep 3600', { start: 4000 }),
    P(900, 1, 'python3', 'python3 -m http.server 8765'),
    P(950, 1, 'dbus-run-sessio', 'dbus-run-session -- xfwm4'), P(951, 950, 'xfwm4', 'xfwm4'),
    P(960, 1, 'chrome', '/opt/google/chrome/chrome'),
    P(970, 1, 'python3', 'python3 other.py', { uid: 2002 }),                                   // bot khác
  ];
  let t = 0;
  const b = createBgTasks({ tg: fakeTg(), uid: U, pid: ME, readProcs: list, now: () => (t += 1000) * 10, nenDir: '/khong-co' });
  b.scan();
  const { tasks } = b.scan();
  const labels = tasks.map((x) => x.label);
  assert.deepEqual(labels.sort(), ['./fbrun2.sh', 'python3 -m http.server 8765', 'vn/chain2.sh'].sort());
  const chain = tasks.find((x) => x.label === 'vn/chain2.sh');
  assert.equal(chain.kind, 'work'); assert.deepEqual(chain.doing, ['vn/build_vn.py v117']); assert.ok(chain.cpuPct > 0);
  const fb = tasks.find((x) => x.label === './fbrun2.sh');
  assert.equal(fb.kind, 'wait'); assert.equal(Math.round(fb.wait), 2600);
  assert.equal(tasks.find((x) => x.label.includes('http')).kind, 'idle');
  const html = b.render(tasks);
  assert.match(html, /Việc chạy nền<\/b> · 2 việc/);
  assert.match(html, /đang chờ, chạy tiếp sau 43 phút/);
  assert.match(html, /Mở sẵn, không làm gì: python3 -m http.server/);
});

test('sổ agentos-nen: hiện tên dễ hiểu và x/N; xong thì báo, hết việc thì xóa thẻ', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nen-'));
  fs.writeFileSync(path.join(dir, 'abc.json'), JSON.stringify({ id: 'abc', pid: 700, title: 'Dựng 43 video giọng Thiện Minh', total: 43, done: 12, note: 'xong v117' }));
  let alive = true, now = 1e12;
  const list = () => [P(ME, 1, 'node', 'node src/index.js')].concat(alive ? [P(700, 1, 'node', 'node /usr/local/bin/agentos-nen __run abc -- bash chain.sh'), P(701, 700, 'bash', 'bash chain.sh'), P(702, 701, 'python', 'python build_vn.py v118', { cpu: now / 1000 })] : []);
  const tg = fakeTg();
  const b = createBgTasks({ tg, uid: U, pid: ME, readProcs: list, now: () => (now += 60000), nenDir: dir, chat: () => '42', repostGapMs: 0 });
  await b.tick();
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0].h, /Dựng 43 video giọng Thiện Minh<\/b> — <b>12\/43<\/b> \(28%\)/);
  assert.match(tg.sent[0].h, /đang: build_vn.py v118 · <i>xong v117<\/i>/);
  await b.tick();                                    // lần sau: sửa tại chỗ
  assert.equal(tg.edits.length, 1);
  b.noteOutgoing('42');                              // có tin khác chen vào → đăng lại xuống cuối
  await b.tick();
  assert.equal(tg.sent.length, 2); assert.equal(tg.dels.length, 1);
  fs.writeFileSync(path.join(dir, 'abc.json'), JSON.stringify({ id: 'abc', pid: 700, title: 'Dựng 43 video giọng Thiện Minh', total: 43, done: 43, exit: 0, end: now }));
  alive = false;
  await b.tick();
  const done = tg.sent[tg.sent.length - 1].h;
  assert.match(done, /✅ <b>Xong việc chạy nền:<\/b> Dựng 43 video giọng Thiện Minh \(43\/43\)/);
  assert.equal(tg.dels.length, 2);                   // thẻ đã xóa vì hết việc
});

test('việc agentos-nen thoát mã lỗi → báo ❌ kèm nhật ký', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nen-'));
  fs.writeFileSync(path.join(dir, 'x1.json'), JSON.stringify({ id: 'x1', pid: 700, title: 'Đăng bài hẹn giờ', log: '/tmp/x1.log' }));
  let alive = true, now = 1e12;
  const list = () => [P(ME, 1, 'node', 'node src/index.js')].concat(alive ? [P(700, 1, 'node', 'node agentos-nen __run x1 -- bash a.sh'), P(701, 700, 'sleep', 'sleep 600', { start: 4900 })] : []);
  const tg = fakeTg();
  const b = createBgTasks({ tg, uid: U, pid: ME, readProcs: list, now: () => (now += 60000), nenDir: dir, chat: () => '42' });
  await b.tick();
  fs.writeFileSync(path.join(dir, 'x1.json'), JSON.stringify({ id: 'x1', pid: 700, title: 'Đăng bài hẹn giờ', log: '/tmp/x1.log', exit: 2, end: now }));
  alive = false;
  await b.tick();
  assert.match(tg.sent[tg.sent.length - 1].h, /❌ <b>Việc chạy nền dừng vì lỗi<\/b> \(mã 2\): Đăng bài hẹn giờ[\s\S]*\/tmp\/x1.log/);
});

test('chỉ có tiến trình mở sẵn (không làm gì) → không hiện thẻ', async () => {
  const tg = fakeTg();
  const b = createBgTasks({ tg, uid: U, pid: ME, readProcs: () => [P(ME, 1, 'node', 'node'), P(900, 1, 'python3', 'python3 -m http.server')], nenDir: '/khong-co', chat: () => '42' });
  await b.tick(); await b.tick();
  assert.equal(tg.sent.length, 0);
});

test('wrapTg báo tin gửi đi, trừ chính thẻ việc nền và "đang gõ"', async () => {
  const marks = [];
  const t = wrapTg({ sendMessage: async () => 1, sendHtml: async () => 2, sendChatAction: async () => 3, editHtml: async () => 4 }, (c) => marks.push(c));
  await t.sendMessage('42', 'chào'); await t.sendHtml('42', '🔄 <b>Việc chạy nền</b> · 1 việc'); await t.sendChatAction('42'); await t.editHtml('42', 1, 'x'); await t.sendHtml('42', 'khác');
  assert.deepEqual(marks, ['42', '42']);
});

test('shortCmd rút gọn dòng lệnh', () => {
  assert.equal(shortCmd('/var/lib/a9/venv_vieneu/bin/python vn/build_vn.py v117'), 'vn/build_vn.py v117');
  assert.equal(shortCmd('/usr/bin/python3 -u /home/x/proj/tools/run.py --all'), 'tools/run.py --all');
  assert.equal(shortCmd('python3 -m http.server 8765'), 'python3 -m http.server 8765');
  assert.equal(shortCmd('/usr/bin/ffmpeg -i a.mp4 b.mp4'), 'ffmpeg → b.mp4');
  assert.equal(shortCmd('/usr/bin/ffmpeg.real -y -f concat -i /x/list.txt -c copy /x/out/v118.mp4'), 'ffmpeg → v118.mp4');
});

test('agentos-nen: chạy nền, báo tiến độ, ghi mã thoát', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nen-'));
  const env = Object.assign({}, process.env, { AGENTOS_NEN_DIR: dir });
  const r = cp.spawnSync(process.execPath, [NEN, 'chay', 'Thử việc nền', '--tong', '2', '--', 'sh', '-c', `"${process.execPath}" "${NEN}" buoc "phần 1" --them 1; "${process.execPath}" "${NEN}" buoc "phần 2" --them 1; exit 3`], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const id = /việc (\w+):/.exec(r.stdout)[1];
  let j;
  for (let i = 0; i < 50; i++) { await new Promise((ok) => setTimeout(ok, 100)); j = JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8')); if (j.end) break; }
  assert.equal(j.exit, 3); assert.equal(j.done, 2); assert.equal(j.total, 2); assert.equal(j.note, 'phần 2'); assert.equal(j.title, 'Thử việc nền');
  const ds = cp.spawnSync(process.execPath, [NEN, 'ds'], { env, encoding: 'utf8' });
  assert.match(ds.stdout, /lỗi mã 3  2\/2  Thử việc nền/);
});

test('agentos-nen: cú pháp đúng', () => {
  assert.equal(cp.spawnSync(process.execPath, ['--check', NEN]).status, 0);
  assert.ok(fs.readFileSync(NEN, 'utf8').startsWith('#!/usr/bin/env node'));
});

test('busy(): có việc nền đang làm thì bận (chặn tự khởi động lại), chỉ chờ/mở sẵn thì không', () => {
  const mk = (list) => createBgTasks({ tg: fakeTg(), uid: U, pid: ME, readProcs: () => list, nenDir: '/khong-co' });
  assert.equal(mk([P(ME, 1, 'node', 'node'), P(700, 1, 'bash', 'bash c.sh'), P(701, 700, 'python', 'python build.py v1')]).busy(), true);
  assert.equal(mk([P(ME, 1, 'node', 'node'), P(800, 1, 'bash', 'bash f.sh'), P(801, 800, 'sleep', 'sleep 900')]).busy(), false);
  assert.equal(mk([P(ME, 1, 'node', 'node'), P(900, 1, 'python3', 'python3 -m http.server')]).busy(), false);
});

test('chỉ tính tiến trình cùng nhóm dịch vụ (cgroup) với bot: chương trình màn hình chính/SSH bị bỏ', () => {
  const cg = '/agentos.slice/agentos-bots.slice/agentos-agent-a9.service';
  const list = () => [P(ME, 1, 'node', 'node src/index.js', { cg }),
    P(700, 1, 'bash', 'bash vn/chain2.sh', { cg }), P(701, 700, 'python', 'python build.py v1', { cg }),
    P(800, 1, 'xfdesktop', 'xfdesktop', { cg: '/user.slice/session-2.scope' }),
    P(810, 1, 'Thunar', 'Thunar --daemon', { cg: '/user.slice/session-2.scope' })];
  const b = createBgTasks({ tg: fakeTg(), uid: U, pid: ME, readProcs: list, nenDir: '/khong-co' });
  assert.deepEqual(b.scan().tasks.map((x) => x.label), ['vn/chain2.sh']);
});
