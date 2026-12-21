'use strict';
// Chủ máy xem việc gần đây + tệp bot vừa tạo (agentctl jobs/file): chỉ đọc, không ra ngoài thư mục kết quả, che token
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAgentCtl, validate } = require('../src/agentctl');
let Database = null; try { Database = require('better-sqlite3'); } catch (e) { /* Windows dev */ }
const RID = 'a1b2c3d4e5f60718';

test('validate: jobs/file — tên tệp phải nằm trong out/ hoặc studio/, không có ..', () => {
  assert.equal(validate({ rid: RID, action: 'jobs', id: 'a1', lines: 999 }).lines, 50);
  assert.equal(validate({ rid: RID, action: 'file', id: 'a1', name: 'out/6779/anh.png' }).name, 'out/6779/anh.png');
  for (const n of ['../etc/passwd', 'out/../../x', 'data/agentos.db', '/etc/passwd', 'out//x', 'studio/../.env']) assert.throws(() => validate({ rid: RID, action: 'file', id: 'a1', name: n }), /Tên tệp sai/, n);
});

test('jobs + file: đọc việc gần đây (che token) và tệp mới nhất; tệp ngoài thư mục bị chặn', { skip: !Database && 'thiếu better-sqlite3' }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'agj-'));
  const p = { ctl: d + '/ctl', homes: d + '/homes', etc: d + '/etc', units: d + '/units', mainEnv: d + '/etc/o.env', mainHome: d + '/main', appDir: path.join(__dirname, '..'), poolFile: d + '/etc/pool.json', meminfo: d + '/meminfo' };
  fs.mkdirSync(p.etc + '/agents', { recursive: true }); fs.writeFileSync(p.etc + '/agents/a1.meta.json', '{"name":"OnnClean"}');
  const home = p.homes + '/a1'; fs.mkdirSync(home + '/data/studio', { recursive: true }); fs.mkdirSync(home + '/work/out/111', { recursive: true });
  const db = new Database(home + '/data/agentos.db');
  db.exec('CREATE TABLE jobs (id INTEGER PRIMARY KEY, chat_id TEXT, prompt TEXT, status TEXT, engine TEXT, result TEXT, error TEXT, cost_usd REAL, created_at INTEGER, started_at INTEGER, finished_at INTEGER)');
  for (let i = 1; i <= 5; i++) db.prepare('INSERT INTO jobs (chat_id, prompt, status, result, created_at) VALUES (?,?,?,?,?)').run('111', 'thiết kế tem ' + i + ' token 123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'done', 'xong ' + i, i);
  db.close();
  fs.writeFileSync(home + '/work/out/111/tem.png', 'PNG1'); fs.writeFileSync(home + '/data/studio/anh-1.png', 'PNG2'); fs.writeFileSync(home + '/data/bimat.txt', 'X');
  const ctl = createAgentCtl({ run: async () => ({ code: 0, out: '' }), paths: p });
  const r = await ctl.handle({ rid: RID, action: 'jobs', id: 'a1', lines: 3 });
  assert.ok(r.ok, r.msg); assert.deepEqual(r.jobs.map((j) => j.id), [5, 4, 3]);
  assert.ok(!JSON.stringify(r.jobs).includes('AAAAAAAAAAAA')); assert.match(r.jobs[0].prompt, /\[token\]/);
  assert.deepEqual(r.files.map((f) => f.name).sort(), ['out/111/tem.png', 'studio/anh-1.png']);
  const f = await ctl.handle({ rid: RID, action: 'file', id: 'a1', name: 'out/111/tem.png' });
  assert.ok(f.ok); assert.equal(Buffer.from(f.b64, 'base64').toString(), 'PNG1');
  fs.symlinkSync(home + '/data/bimat.txt', home + '/work/out/link.txt');
  const s = await ctl.handle({ rid: RID, action: 'file', id: 'a1', name: 'out/link.txt' }); assert.equal(s.ok, false);
  assert.equal((await ctl.handle({ rid: RID, action: 'jobs', id: 'a9' })).ok, false);
});
