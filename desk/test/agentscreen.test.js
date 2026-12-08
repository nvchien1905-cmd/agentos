'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDesk } = require('../server');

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
  const r = await E.desk.handle({ cmd: 'click', x: 10, y: 20, agent: 'a3', vscreen: true });
  assert.equal(r.ok, true);
  const xv = E.detached.find((d) => d.args.includes('Xvfb'));
  assert.deepEqual(xv.args.slice(0, 4), ['-u', 'agentos-a3', '--', 'Xvfb']);
  assert.equal(xv.args[4], ':73');
  const clk = E.calls.find((c) => c.cmd === 'runuser' && c.args.includes('xdotool') && c.args.includes('click'));
  assert.ok(clk && clk.args.includes('DISPLAY=:73') && clk.args.includes('agentos-a3'), 'bấm chuột bằng tài khoản của bot trên :73');
  assert.equal(E.calls.some((c) => c.args && c.args.some && c.args.includes('DISPLAY=:0')), false, 'không có lệnh nào ở màn hình thật');
});

test('bot phụ: grantscreen trả màn hình ảo riêng; bot chưa tồn tại thì dùng màn hình thật như cũ (không lỗi lạ)', async () => {
  const E = setup();
  const g = await E.desk.handle({ cmd: 'grantscreen', agent: 'a3', vscreen: true });
  assert.deepEqual([g.ok, g.display], [true, ':73']);
  const none = await E.desk.handle({ cmd: 'who', agent: 'a9', vscreen: true });
  assert.equal(none.display, ':0');
});

test('agentvnc: bật x11vnc chỉ nghe 127.0.0.1 trên màn hình của bot, trả cổng 5973; agentclose tắt Xvfb', async () => {
  const E = setup();
  const r = await E.desk.handle({ cmd: 'agentvnc', agent: 'a3', vscreen: true });
  assert.equal(r.ok, true); assert.equal(r.port, 5973);
  const v = E.detached.find((d) => d.args.includes('x11vnc'));
  assert.ok(v.args.includes('-localhost') && v.args.includes('5973') && v.args.includes(':73'));
  const c = await E.desk.handle({ cmd: 'agentclose', agent: 'a3', vscreen: true });
  assert.equal(c.ok, true);
  assert.ok(E.calls.some((x) => x.cmd === 'pkill' && x.args.includes('Xvfb')));
});

test('bot phụ: reboot/khóa màn hình không đi qua màn hình riêng', async () => {
  const E = setup();
  const r = await E.desk.handle({ cmd: 'who', agent: 'a3', vscreen: true });
  assert.equal(r.display, ':73');
});

test('mỗi màn hình riêng của bot chỉ một Chrome: giữ Chrome của bot (có cổng gỡ lỗi), đóng Chrome thừa; một Chrome thì không đụng', async () => {
  const E = setup();
  E.ps.out = [
    ' 101 /opt/google/chrome/chrome --user-data-dir=/var/lib/agentos-agents/a3/data/browser-profile --remote-debugging-port=40111 about:blank',
    ' 102 /opt/google/chrome/chrome --type=renderer --user-data-dir=/var/lib/agentos-agents/a3/data/browser-profile',
    ' 205 /opt/google/chrome/chrome --user-data-dir=/tmp/khac --no-first-run',
    ' 206 /opt/google/chrome/chrome --type=gpu-process --user-data-dir=/tmp/khac'].join('\n');
  await E.desk.handle({ cmd: 'who', agent: 'a3', vscreen: true });
  const k = E.calls.filter((c) => c.cmd === 'kill');
  assert.equal(k.length, 1); assert.deepEqual(k[0].args, ['-TERM', '205']);
  E.calls.length = 0; E.ps.out = ' 101 /opt/google/chrome/chrome --user-data-dir=/a --remote-debugging-port=1\n 102 /opt/google/chrome/chrome --type=renderer --user-data-dir=/a';
  await E.desk.handle({ cmd: 'who', agent: 'a3', vscreen: true });
  assert.equal(E.calls.some((c) => c.cmd === 'kill'), false);
});
