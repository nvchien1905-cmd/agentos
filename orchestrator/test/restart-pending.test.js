'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { createRestartWatch } = require('../src/restartPending');
const ctlLib = require('../src/agentctl');

test('khởi động lại khi rảnh: có dấu mà bot đang bận thì chờ; hết việc thì tự khởi động lại đúng 1 lần; không có dấu thì thôi; bận quá 12 giờ vẫn khởi động lại', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-')), file = path.join(d, '.restart-pending');
  let t = 1000, busy = true, n = 0;
  const W = createRestartWatch({ file, busy: () => busy, restart: () => { n++; }, now: () => t });
  assert.equal(W.check(), false); assert.equal(n, 0, 'không có dấu');
  const W0 = createRestartWatch({ file: path.join(d, 'x'), flag: path.join(d, '.restart-watch'), busy: () => false, restart: () => {} }); W0.check(); assert.ok(fs.existsSync(path.join(d, '.restart-watch')), 'bot ghi cờ khả năng lúc khởi động');
  fs.writeFileSync(file, JSON.stringify({ at: t }));
  assert.equal(W.check(), false); assert.equal(n, 0, 'đang bận thì chờ');
  busy = false; assert.equal(W.check(), true); assert.equal(n, 1); assert.ok(!fs.existsSync(file), 'xoá dấu');
  assert.equal(W.check(), false); assert.equal(n, 1, 'chỉ 1 lần');
  const file2 = path.join(d, 'b'); fs.writeFileSync(file2, JSON.stringify({ at: t })); let m = 0;
  const W2 = createRestartWatch({ file: file2, busy: () => true, restart: () => { m++; }, now: () => t });
  t += 11 * 3600000; assert.equal(W2.check(), false);
  t += 2 * 3600000; assert.equal(W2.check(), true); assert.equal(m, 1, 'quá 12 giờ vẫn khởi động lại');
});

test('agentctl: đổi cấu hình lúc bot đang có việc chạy → KHÔNG restart, để dấu .restart-pending; bot rảnh → restart như cũ', async () => {
  let Db; try { Db = require('better-sqlite3'); } catch (e) { return; }   // máy không có better-sqlite3 (Windows): bỏ qua
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-'));
  const paths = { ctl: path.join(d, 'ctl'), homes: path.join(d, 'homes'), mail: path.join(d, 'homes', '.mail'), bin: path.join(d, 'homes', '.bin'), etc: path.join(d, 'etc'), units: path.join(d, 'units'), mainEnv: path.join(d, 'etc', 'orchestrator.env'), mainHome: path.join(d, 'main'), appDir: path.join(__dirname, '..') };
  fs.mkdirSync(paths.etc, { recursive: true }); fs.mkdirSync(paths.units, { recursive: true });
  paths.poolFile = path.join(d, 'etc', 'pool.json'); fs.writeFileSync(paths.poolFile, JSON.stringify({ enabled: false })); paths.meminfo = path.join(d, 'meminfo'); fs.writeFileSync(paths.meminfo, 'MemTotal: 8388608 kB\n');
  fs.mkdirSync(paths.mainHome + '/.local/bin', { recursive: true }); fs.writeFileSync(paths.mainHome + '/.local/bin/claude', 'x');
  fs.writeFileSync(paths.mainEnv, 'TELEGRAM_TOKEN=555555555:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC\nALLOWED_USER_IDS=1\n');
  const cmds = []; const run = async (bin, args) => { cmds.push([bin].concat(args).join(' ')); return { code: bin === 'id' ? 1 : 0, out: '' }; };
  const ctl = ctlLib.createAgentCtl({ run, paths, now: () => 1800000000000 });
  const RID = 'a1b2c3d4e5f60718';
  assert.equal((await ctl.handle({ rid: RID, action: 'create', id: 'a1', token: '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', name: 'KT', owners: ['1'], ramMb: 1024, cpuPct: 100 })).ok, true);
  fs.mkdirSync(path.join(paths.homes, 'a1', 'data'), { recursive: true });
  const db = new Db(path.join(paths.homes, 'a1', 'data', 'agentos.db')); db.exec("CREATE TABLE jobs (id INTEGER PRIMARY KEY, status TEXT)"); db.prepare("INSERT INTO jobs (status) VALUES ('running')").run(); db.close();
  fs.writeFileSync(path.join(paths.homes, 'a1', '.restart-watch'), '1');   // bot đang chạy bản biết tự khởi động lại khi rảnh
  cmds.length = 0;
  const u = await ctl.handle({ rid: RID, action: 'update', id: 'a1', ramMb: 2048, cpuPct: 150, owners: ['1'], name: 'KT' });
  assert.equal(u.ok, true, u.msg); assert.match(u.msg, /tự khởi động lại .* khi xong việc/);
  assert.ok(!cmds.includes('systemctl restart agentos-agent-a1'), 'không cắt ngang');
  assert.ok(fs.existsSync(path.join(paths.homes, 'a1', '.restart-pending')));
  const db2 = new Db(path.join(paths.homes, 'a1', 'data', 'agentos.db')); db2.prepare("UPDATE jobs SET status = 'done'").run(); db2.close();
  cmds.length = 0;
  await ctl.handle({ rid: RID, action: 'update', id: 'a1', ramMb: 1024, cpuPct: 100, owners: ['1'], name: 'KT' });
  assert.ok(cmds.includes('systemctl restart agentos-agent-a1'), 'rảnh thì restart ngay'); assert.ok(!fs.existsSync(path.join(paths.homes, 'a1', '.restart-pending')));
});

test('index: bot tự kiểm dấu khởi động lại mỗi 10 giây', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
  assert.match(src, /createRestartWatch\(/); assert.match(src, /restartWatch\.check\(\), 10000/);
});
