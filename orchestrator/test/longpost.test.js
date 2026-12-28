'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { longPost } = require('../src/longpost');

const SRC = path.join(__dirname, '..', 'src');

test('các máy chủ MCP / hook gọi cổng duyệt KHÔNG dùng fetch() (fetch tự cắt sau 5 phút, ask_human chờ chủ máy 12 phút)', () => {
  for (const f of ['cmd-mcp.js', 'gate-mcp.js', 'gate-hook.js']) {
    const s = fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\/\/[^\n]*/g, '');
    assert.ok(!/\bfetch\s*\(/.test(s), f + ' còn gọi fetch(');
    assert.match(s, /longPost\(/, f + ' phải dùng longPost');
  }
});

test('longPost: chờ phản hồi chậm, gửi đúng header/body, trả status + json; hết hạn thì báo lỗi', async () => {
  let got = null;
  const srv = http.createServer((q, r) => {
    const c = []; q.on('data', (x) => c.push(x)); q.on('end', () => {
      got = { url: q.url, tok: q.headers['x-gate-token'], body: Buffer.concat(c).toString() };
      const slow = q.url === '/slow' ? 1200 : 0;
      setTimeout(() => { r.writeHead(q.url === '/bad' ? 500 : 200, { 'content-type': 'application/json' }); r.end('{"ok":true,"text":"mã 123456"}'); }, slow);
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + srv.address().port;
  try {
    const r = await longPost(base + '/slow', { 'content-type': 'application/json', 'x-gate-token': 'T' }, JSON.stringify({ a: 1 }), 10000);
    assert.equal(r.ok, true); assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, text: 'mã 123456' });
    assert.deepEqual(got, { url: '/slow', tok: 'T', body: '{"a":1}' });
    const b = await longPost(base + '/bad', {}, '{}', 5000);
    assert.equal(b.ok, false); assert.equal(b.status, 500);
    await assert.rejects(longPost(base + '/slow', {}, '{}', 200), /giây chờ cổng/);
  } finally { srv.close(); }
});

test('cmd-mcp ask_human mặc định đi qua longPost và trả mã chủ máy gửi', async () => {
  const { createHandler } = require('../src/cmd-mcp');
  const srv = http.createServer((q, r) => { q.resume(); q.on('end', () => setTimeout(() => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ ok: true, done: true, code: '652952', text: 'Chủ máy gửi MÃ: 652952.' })); }, 500)); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  try {
    const call = createHandler({ url: 'http://127.0.0.1:' + srv.address().port, token: 'T', jobId: 58 });
    const out = await call('ask_human', { reason: 'mã WhatsApp đuôi 99', code: true });
    assert.equal(out.isError, false);
    assert.match(out.content[0].text, /652952/);
  } finally { srv.close(); }
});
