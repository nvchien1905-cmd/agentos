'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDesk, guardRules, cdpRange } = require('../server');
const A3 = { agent: 'a3' };                 // yêu cầu đến từ ổ cắm riêng của bot a3

// Màn hình ảo riêng của từng bot phụ: lệnh giả, không cần root/Xvfb thật.
function setup(extra) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-'));
  const vd = { dir: path.join(root, 'vd'), runDir: path.join(root, 'run'), sockDir: path.join(root, 'x11'), base: 40, max: 2, waitMs: 500, geometry: '800x600x24' };
  fs.mkdirSync(vd.sockDir, { recursive: true });
  const calls = [], detached = [], alive = new Set(); const ps = { out: '' };
  const users = new Map([['agentos-a3', 1503]]);
  const run = async (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts && opts.env });
    if (cmd === 'id') return users.has(args[1]) ? { code: 0, out: users.get(args[1]) + '\n', err: '' } : { code: 1, out: '', err: 'no' };
    if (cmd === 'ps') return { code: 0, out: ps.out, err: '' };
    if (cmd === 'pgrep') return { code: alive.has(args[1] + ':' + args[3]) ? 0 : 1, out: '', err: '' };
    if (cmd === 'runuser' && args.includes('scrot')) { fs.writeFileSync(args[args.length - 1], 'png'); return { code: 0, out: '', err: '' }; }
    return { code: 0, out: '', err: '' };
  };
  const detach = (cmd, args) => {
    detached.push({ cmd, args });
    const u = args[args.indexOf('-u') + 1];
    if (args.includes('Xvfb')) { fs.writeFileSync(path.join(vd.sockDir, 'X' + args[args.indexOf('Xvfb') + 1].slice(1)), ''); alive.add(u + ':Xvfb'); }
    if (args.some((a) => /xfwm4/.test(a))) alive.add(u + ':xfwm4');
    if (args.includes('x11vnc')) alive.add(u + ':x11vnc');
    return 1;
  };
  const physical = { id: '3', uid: '1000', user: 'chien', display: ':0', home: '/home/chien', active: true, xauth: '' };
  const desk = createDesk(Object.assign({ run, detach, vd, outDir: root, sleep: async () => {}, wmWaitMs: 0, session: async () => physical, agentExists: (id) => id === 'a3' }, extra || {}));
  return { desk, calls, detached, ps };
}

test('bot phụ: lệnh màn hình chạy ở màn hình ảo riêng :73 bằng tài khoản agentos-a3, KHÔNG chạm màn hình thật của chủ máy', async () => {
  const E = setup();
  const r = await E.desk.handle({ cmd: 'click', x: 10, y: 20 }, A3);
  assert.equal(r.ok, true);
  const xv = E.detached.find((d) => d.args.includes('Xvfb'));
  assert.deepEqual(xv.args.slice(0, 4), ['-u', 'agentos-a3', '--', 'Xvfb']);
  assert.equal(xv.args[4], ':73');
  assert.ok(xv.args.includes('-dpms') && xv.args.includes('-s'), 'màn hình ảo không tự tắt (không bảo vệ màn hình, không tiết kiệm điện)');
  const clk = E.calls.find((c) => c.cmd === 'runuser' && c.args.includes('xdotool') && c.args.includes('click'));
  assert.ok(clk && clk.args.includes('DISPLAY=:73') && clk.args.includes('agentos-a3'), 'bấm chuột bằng tài khoản của bot trên :73');
  assert.equal(E.calls.some((c) => c.args && c.args.some && c.args.includes('DISPLAY=:0')), false, 'không có lệnh nào ở màn hình thật');
});

test('bot phụ: grantscreen trả màn hình ảo riêng + tệp khóa X; bot chưa tồn tại thì báo lỗi (không rơi về màn hình thật)', async () => {
  const E = setup();
  const g = await E.desk.handle({ cmd: 'grantscreen' }, A3);
  assert.deepEqual([g.ok, g.display], [true, ':73']); assert.match(g.xauth, /agent-a3[\\/]Xauthority$/);
  const none = await E.desk.handle({ cmd: 'who' }, { agent: 'a9' });
  assert.equal(none.ok, false, 'bot chưa tồn tại: báo lỗi, KHÔNG rơi về màn hình thật'); assert.match(none.error, /chưa tồn tại/);
});

test('agentvnc: bật x11vnc chỉ nghe 127.0.0.1 trên màn hình của bot, trả cổng 5973; agentclose tắt Xvfb', async () => {
  const E = setup();
  const r = await E.desk.handle({ cmd: 'agentvnc' }, A3);
  assert.equal(r.ok, true); assert.equal(r.port, 5973);
  const v = E.detached.find((d) => d.args.includes('x11vnc'));
  assert.ok(v.args.includes('-localhost') && v.args.includes('5973') && v.args.includes(':73'));
  const c = await E.desk.handle({ cmd: 'agentclose' }, A3);
  assert.equal(c.ok, true);
  assert.ok(E.calls.some((x) => x.cmd === 'pkill' && x.args.includes('Xvfb')));
});

test('bot phụ: reboot/khóa màn hình không đi qua màn hình riêng', async () => {
  const E = setup();
  const r = await E.desk.handle({ cmd: 'who' }, A3);
  assert.equal(r.display, ':73');
});

test('mỗi màn hình riêng của bot chỉ một Chrome: giữ Chrome của bot (có cổng gỡ lỗi), đóng Chrome thừa; một Chrome thì không đụng', async () => {
  const E = setup();
  E.ps.out = [
    ' 101 /opt/google/chrome/chrome --user-data-dir=/var/lib/agentos-agents/a3/data/browser-profile --remote-debugging-port=40111 about:blank',
    ' 102 /opt/google/chrome/chrome --type=renderer --user-data-dir=/var/lib/agentos-agents/a3/data/browser-profile',
    ' 205 /opt/google/chrome/chrome --user-data-dir=/tmp/khac --no-first-run',
    ' 206 /opt/google/chrome/chrome --type=gpu-process --user-data-dir=/tmp/khac'].join('\n');
  await E.desk.handle({ cmd: 'who' }, A3);
  const k = E.calls.filter((c) => c.cmd === 'kill');
  assert.equal(k.length, 1); assert.deepEqual(k[0].args, ['-TERM', '205']);
  E.calls.length = 0; E.ps.out = ' 101 /opt/google/chrome/chrome --user-data-dir=/a --remote-debugging-port=1\n 102 /opt/google/chrome/chrome --type=renderer --user-data-dir=/a';
  await E.desk.handle({ cmd: 'who' }, A3);
  assert.equal(E.calls.some((c) => c.cmd === 'kill'), false);
});

test('danh tính lấy từ Ổ CẮM: bot a3 ghi agent:"a2"/slot/vscreen:false vẫn chỉ chạy ở màn hình :73 của chính nó; lệnh của bot quản lý bị từ chối', async () => {
  const E = setup();
  const r = await E.desk.handle({ cmd: 'click', x: 1, y: 2, agent: 'a2', slot: '123456', vscreen: false }, A3);
  assert.equal(r.ok, true);
  const clk = E.calls.find((c) => c.cmd === 'runuser' && c.args.includes('click'));
  assert.ok(clk.args.includes('DISPLAY=:73') && clk.args.includes('agentos-a3'));
  assert.equal(E.calls.some((c) => c.args && c.args.some && c.args.some((a) => /agentos-a2|DISPLAY=:72|DISPLAY=:0|agv/.test(String(a)))), false, 'không chạm bot khác / màn hình thật / slot');
  for (const cmd of ['reboot', 'poweroff', 'lock', 'nolock', 'vdlist', 'vdclose', 'rdconnect']) assert.match((await E.desk.handle({ cmd }, A3)).error, /chỉ điều khiển được màn hình riêng/, cmd);
});

test('màn hình riêng có KHÓA X (cookie): Xvfb chạy -auth tệp trong thư mục 700 của bot; mọi lệnh X kèm XAUTHORITY; VNC dùng -auth', async () => {
  const E = setup();
  await E.desk.handle({ cmd: 'click', x: 1, y: 1 }, A3);
  const xa = E.calls.find((c) => c.cmd === 'runuser' && c.args.includes('xauth'));
  assert.ok(xa && xa.args.slice(0, 3).join(' ') === '-u agentos-a3 --' && xa.args.includes(':73'), 'cookie tạo bằng tài khoản của bot');
  const xv = E.detached.find((d) => d.args.includes('Xvfb'));
  assert.ok(xv.args.includes('-auth') && /agent-a3[\\/]Xauthority$/.test(xv.args[xv.args.indexOf('-auth') + 1]));
  const clk = E.calls.find((c) => c.cmd === 'runuser' && c.args.includes('click'));
  assert.ok(clk.args.some((a) => /^XAUTHORITY=.*agent-a3[\\/]Xauthority$/.test(a)));
  await E.desk.handle({ cmd: 'agentvnc' }, A3);
  const v = E.detached.find((d) => d.args.includes('x11vnc')); assert.ok(v.args.includes('-auth'));
});

test('Xvfb cũ KHÔNG khóa (bản trước) thì bị tắt và dựng lại có -auth', async () => {
  const E = setup();
  await E.desk.handle({ cmd: 'who' }, A3);                        // dựng lần đầu
  E.ps.out = ' 50 Xvfb :73 -screen 0 1366x768x24 -nolisten tcp\n 51 xfwm4 --compositor=off';
  E.calls.length = 0;
  await E.desk.handle({ cmd: 'who' }, A3);
  assert.ok(E.calls.some((c) => c.cmd === 'pkill' && c.args.includes('Xvfb') && c.args.includes('agentos-a3')), 'tắt Xvfb không khóa');
  E.calls.length = 0; E.ps.out = ' 50 Xvfb :73 -screen 0 1366x768x24 -nolisten tcp -auth /run/agentos-vd/agent-a3/Xauthority';
  await E.desk.handle({ cmd: 'who' }, A3);
  assert.equal(E.calls.some((c) => c.cmd === 'pkill'), false, 'Xvfb đã khóa thì để nguyên');
});

test('bot phụ mở Chrome/Zalo của nó: ở màn hình riêng, đúng tài khoản + hồ sơ của nó, KHÔNG xin quyền vẽ màn hình thật', async () => {
  const E = setup();
  const r = await E.desk.handle({ cmd: 'open', app: 'zalo' }, A3);
  assert.equal(r.ok, true);
  const d = E.detached.find((x) => x.args.includes('https://chat.zalo.me/'));
  assert.deepEqual(d.args.slice(0, 3), ['-u', 'agentos-a3', '--']);
  assert.ok(d.args.includes('DISPLAY=:73') && d.args.includes('--user-data-dir=/var/lib/agentos-agents/a3/data/browser-profile'));
  assert.equal(E.calls.some((c) => c.args && c.args.includes && c.args.includes('xhost')), false);
});

test('một Chrome mỗi màn hình: giữ đúng hồ sơ CHÍNH của bot (Zalo) dù Chrome phụ khởi động trước và cũng có cổng gỡ lỗi', async () => {
  const E = setup();
  E.ps.out = [' 90 /opt/google/chrome/chrome --user-data-dir=/var/lib/agentos-agents/a3/data/browser-profiles/id-55 --remote-debugging-port=29061',
    ' 101 /opt/google/chrome/chrome --user-data-dir=/var/lib/agentos-agents/a3/data/browser-profile --remote-debugging-port=29060'].join('\n');
  await E.desk.handle({ cmd: 'who' }, A3);
  const k = E.calls.filter((c) => c.cmd === 'kill'); assert.equal(k.length, 1); assert.deepEqual(k[0].args, ['-TERM', '90']);
});

test('tường lửa: cổng Chrome của mỗi bot chỉ chính bot đó (và root) nối được; bot không nối được VNC', () => {
  assert.deepEqual(cdpRange(0), [29000, 29019]); assert.deepEqual(cdpRange(3), [29060, 29079]);
  const r = guardRules([{ n: 0, uid: 997 }, { n: 3, uid: 994 }], [997, 994, 2001]);
  assert.match(r, /delete table inet agentos_guard/);
  assert.match(r, /meta skuid 0 accept/);
  assert.match(r, /tcp dport 29000-29019 meta skuid != 997 reject/);
  assert.match(r, /tcp dport 29060-29079 meta skuid != 994 reject/);
  assert.match(r, /tcp dport 5900-6069 meta skuid \{ 997, 994, 2001 \} reject/);
  const { cdpRange: orch } = require('../../orchestrator/src/browserHost');
  assert.deepEqual(orch('a3'), cdpRange(3), 'dải cổng của bộ điều phối khớp deskd'); assert.deepEqual(orch(''), cdpRange(0));
});
