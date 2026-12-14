'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTimeSync, agreedOffset } = require('../lib/timesync');

test('giờ máy: chỉ tin khi ≥ 2 nguồn khớp nhau', () => {
  assert.equal(agreedOffset([]), null);
  assert.equal(agreedOffset([25200000]), null);
  assert.equal(agreedOffset([-25200000, -25201000, 999999999]), -25200000);
  assert.equal(agreedOffset([0, 100000, 900000]), null);
});

test('giờ máy: lệch 7 tiếng → chỉnh bằng date rồi ghi đồng hồ phần cứng; lệch nhỏ thì để yên; không ai trả lời thì để yên', async () => {
  const runs = [];
  const run = async (cmd, args) => { runs.push([cmd].concat(args).join(' ')); return { ok: true, out: '', err: '' }; };
  let off = -7 * 3600000;
  const ts = createTimeSync({ run, log: () => {}, readRtc: () => null, sources: ['a', 'b', 'c'], ask: async (u) => ({ url: u, offset: off + (u === 'b' ? 800 : 0) }) });
  const r = await ts.check();
  assert.equal(r.fixed, true);
  assert.match(runs[0], /^date -u -s @\d+$/);
  const target = Number(runs[0].split('@')[1]) * 1000;
  assert.ok(Math.abs(target - (Date.now() - 7 * 3600000)) < 5000);
  assert.equal(runs[1], 'hwclock --systohc --utc');
  runs.length = 0; off = 20000;
  assert.equal((await ts.check()).fixed, false); assert.equal(runs.length, 0);
  const none = createTimeSync({ run, log: () => {}, readRtc: () => null, sources: ['a', 'b'], ask: async () => null });
  assert.equal((await none.check()).offset, null); assert.equal(runs.length, 0);
});

test("giờ máy: giờ hệ thống đúng nhưng đồng hồ phần cứng nhanh 7 tiếng → ghi lại RTC (không có hwclock thì dùng timedatectl)", async () => {
  const runs = [];
  const run = async (cmd, args) => { runs.push([cmd].concat(args).join(" ")); return cmd === "hwclock" ? { ok: false, out: "", err: "ENOENT" } : { ok: true, out: "", err: "" }; };
  const ts = createTimeSync({ run, log: () => {}, sources: ["a", "b"], ask: async (u) => ({ url: u, offset: 0 }), readRtc: () => Date.now() + 7 * 3600000 });
  const r = await ts.check();
  assert.equal(r.fixed, false); assert.equal(r.rtcFixed, true);
  assert.equal(runs[0], "hwclock --systohc --utc"); assert.match(runs[1], /timedatectl set-time/);
});
