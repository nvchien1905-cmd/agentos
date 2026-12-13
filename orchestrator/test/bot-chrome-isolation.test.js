'use strict';
// Mỗi bot một Chrome, ở đúng màn hình của nó, ở dải cổng riêng; không bao giờ dùng nhầm Chrome của bot khác.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createBrowserHost, cdpRange } = require('../src/browserHost');

const prof = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bci-'));
function host(extra) {
  const live = new Set(), spawned = [];
  const o = Object.assign({
    probe: async (p) => live.has(p), listPages: async () => [], closeTab: async () => true, httpReq: async () => ({ status: 200, body: '{}' }),
    spawn: (cmd, args, opts) => { const port = Number(args.find((a) => a.startsWith('--remote-debugging-port=')).split('=')[1]); live.add(port); spawned.push({ args, env: opts.env, port }); return { pid: 100 + spawned.length }; },
    kill: () => {}, sleep: async () => {}, waitMs: 1000, portFree: async () => true,
  }, extra || {});
  return { bh: createBrowserHost(o), live, spawned };
}

test('dải cổng: bot quản lý 29000-29019, bot phụ aN riêng (a3 = 29060-29079); Chrome mở trong đúng dải', async () => {
  assert.deepEqual(cdpRange(''), [29000, 29019]); assert.deepEqual(cdpRange('a3'), [29060, 29079]); assert.deepEqual(cdpRange('x'), [29000, 29019]);
  const { bh, spawned } = host({ portRange: cdpRange('a3'), display: () => ':73' });
  await bh.ensure('admin', prof());
  assert.equal(spawned[0].port, 29060);
});

test('cổng còn sống nhưng KHÔNG phải Chrome của bot này (bot khác chiếm) → không dùng lại, mở Chrome của mình ở cổng khác', async () => {
  const P = prof(), state = path.join(prof(), 'st.json');
  fs.writeFileSync(state, JSON.stringify({ admin: { port: 29060, profile: P, pid: 1 } }));
  const { bh, spawned, live } = host({ portRange: cdpRange('a3'), display: () => ':73', stateFile: state, owns: async (port) => port !== 29060 });
  live.add(29060);                                                    // Chrome lạ đang nghe ở cổng cũ của bot
  const ep = await bh.ensure('admin', P);
  assert.equal(spawned.length, 1, 'mở Chrome của mình');
  assert.notEqual(ep, 'http://127.0.0.1:29060');
  assert.equal(spawned[0].port, 29061);
});

test('Chrome của mình ở cổng ngoài dải (bản cũ, cổng ngẫu nhiên) → mở lại trong dải được tường lửa bảo vệ', async () => {
  const P = prof(), state = path.join(prof(), 'st.json');
  fs.writeFileSync(state, JSON.stringify({ admin: { port: 43067, profile: P, pid: 7 } }));
  const { bh, spawned, live } = host({ portRange: cdpRange('a3'), display: () => ':73', stateFile: state, kill: (pid) => { if (pid === 7) live.delete(43067); } });
  live.add(43067);
  const ep = await bh.ensure('admin', P);
  assert.equal(ep, 'http://127.0.0.1:29060'); assert.equal(spawned.length, 1);
});

test('bot phụ chưa có màn hình riêng → KHÔNG mở Chrome ở màn hình khác (:99 của bot quản lý); có màn hình thì kèm XAUTHORITY', async () => {
  let disp = '';
  const { bh, spawned } = host({ portRange: cdpRange('a3'), display: () => disp, xauth: () => '/run/agentos-vd/agent-a3/Xauthority', beforeLaunch: async () => { throw new Error('Màn hình riêng của bot a3 chưa sẵn sàng'); } });
  await assert.rejects(bh.ensure('admin', prof()), /chưa sẵn sàng/);
  assert.equal(spawned.length, 0);
  disp = ':73';
  const { bh: bh2, spawned: sp2 } = host({ portRange: cdpRange('a3'), display: () => disp, xauth: () => '/run/agentos-vd/agent-a3/Xauthority', beforeLaunch: async () => {} });
  await bh2.ensure('admin', prof());
  assert.equal(sp2[0].env.DISPLAY, ':73'); assert.equal(sp2[0].env.XAUTHORITY, '/run/agentos-vd/agent-a3/Xauthority');
  const { bh: bh3, spawned: sp3 } = host({ display: () => '' });
  await assert.rejects(bh3.ensure('admin', prof()), /Chưa có màn hình/); assert.equal(sp3.length, 0);
});

test('máy khách màn hình: bot phụ nối ổ cắm RIÊNG desk-<mã>.sock, bot quản lý nối ổ cắm chính', () => {
  const { createDeskClient, socketFor } = require('../src/desk');
  assert.equal(socketFor('a3'), '/run/agentos/desk-a3.sock'); assert.equal(socketFor(''), '/run/agentos/desk.sock'); assert.equal(socketFor('../x'), '/run/agentos/desk.sock');
  const old = process.env.DESK_SOCKET; delete process.env.DESK_SOCKET;
  try {
    assert.equal(createDeskClient('', { agent: 'a3' }).path, '/run/agentos/desk-a3.sock');
    assert.equal(createDeskClient('', { agent: '' }).path, process.env.AGENT_ID ? socketFor(process.env.AGENT_ID) : '/run/agentos/desk.sock');
  } finally { if (old !== undefined) process.env.DESK_SOCKET = old; }
});
