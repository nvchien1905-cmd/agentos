'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createSettings, peerUid, sudoUids, CATALOG } = require('../settings/server');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-set-'));
const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
const KEY = { deepseekapi: 'sk-' + 'd'.repeat(32) };

async function boot(extra) {
  const dir = tmp();
  const envFile = path.join(dir, 'orchestrator.env');
  if (!(extra && extra.noEnv)) fs.writeFileSync(envFile, 'TELEGRAM_TOKEN=' + TOKEN + '\nALLOWED_USER_IDS=5\nADMIN_USER_IDS=5\nENGINE_ORDER=claude\nCLAUDE_ONLY=0\nFULL_ACCESS=0\n');
  fs.writeFileSync(path.join(dir, 'VERSION'), '2026.10.21.2\n');
  const calls = [], spawned = [];
  const run = async (cmd, args) => {
    calls.push([cmd].concat(args));
    const a = args.join(' ');
    if (cmd === 'systemctl' && args[0] === 'is-active') return { code: 0, out: 'active\n', err: '' };
    if (cmd === 'dpkg-query') return { code: 0, out: 'vlc ii \ngimp un \n', err: '' };
    if (cmd === 'apt-get' && args[0] === 'update') return { code: 0, out: 'ok', err: '' };
    if (cmd === 'apt-get' && args[0] === '-s') return { code: 0, out: 'Inst libfoo [1] (2)\nInst bar [1] (2)\nConf libfoo\n', err: '' };
    if (cmd === 'runuser' && a.includes('--version')) return { code: 1, out: '', err: '' };
    if (cmd === 'nmcli' && a === '-t -f CONNECTIVITY general') return { code: 0, out: 'full', err: '' };
    if (cmd === 'nmcli') return { code: 0, out: 'eth0:ethernet:connected', err: '' };
    return { code: 0, out: '', err: '' };
  };
  const spawn = (cmd, args) => {
    spawned.push([cmd].concat(args));
    const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {};
    setImmediate(() => { c.stdout.emit('data', 'dong 1\ndong 2\n'); if (cmd === 'false-cmd') { c.stderr.emit('data', 'hong\n'); c.emit('close', 3); } else c.emit('close', 0); });
    return c;
  };
  const apiFetch = async (url, init) => {
    if (/bot-api\.zaloplatforms\.com/.test(url)) { const bad = /BADTOKEN/.test(url); return { ok: true, status: bad ? 401 : 200, json: async () => (bad ? { ok: false, error_code: 401, description: 'Unauthorized' } : { ok: true, result: { id: 'zb1', display_name: 'Bot quản gia' } }) }; }
    if (/api\.telegram\.org/.test(url)) return { ok: true, status: 200, json: async () => ({ ok: true, result: { id: 9, username: 'bot_moi', first_name: 'Bot' } }) };
    return { status: String((init.headers || {})['x-api-key'] || (init.headers || {}).Authorization || '').includes('bad') ? 401 : 200 };
  };
  let uid = 1000;
  const s = createSettings(Object.assign({
    port: 0, host: '127.0.0.1', envFile, versionFile: path.join(dir, 'VERSION'), backupDir: path.join(dir, 'bk'), onedriveConf: path.join(dir, 'od'), onedriveDir: path.join(dir, 'odir'),
    run, spawn, fetch: apiFetch, peerUid: () => uid, allowedUids: () => new Set([1000, 0]), pageFile: path.join(__dirname, '..', 'settings', 'index.html'),
    updater: { check: async () => ({ installed: '2026.10.21.2', latest: '2026.10.22.1', newer: true, notes: 'moi' }) }, tsRun: async () => ({ code: 0, out: JSON.stringify({ BackendState: 'NeedsLogin' }), err: '' }),
    memFallback: path.join(dir, 'so-tay'), exit: () => {}, fullAccessPaths: { sudoers: path.join(dir, 'sudoers.d', '90-x'), dropin: path.join(dir, 'dropin', '10-x.conf') }, sleep: (ms) => new Promise((r) => setTimeout(r, 2)), odPollMs: 1, odSettleMs: 0,
  }, extra || {}));
  const port = await s.listen();
  const call = async (method, p, body, headers) => {
    const r = await fetch('http://127.0.0.1:' + port + '/api/' + p, { method, headers: Object.assign({ 'content-type': 'application/json', 'x-agentos-settings': '1' }, headers || {}), body: method === 'POST' ? JSON.stringify(body || {}) : undefined });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (e) { /* html */ }
    return { status: r.status, body: j, text };
  };
  return { s, port, call, calls, spawned, envFile, dir, setUid: (u) => { uid = u; }, env: () => fs.readFileSync(envFile, 'utf8') };
}
const waitJob = async (S, id) => { for (let i = 0; i < 100; i++) { const j = await S.call('GET', 'jobs/' + id); if (j.body.status !== 'running') return j.body; await new Promise((r) => setTimeout(r, 10)); } throw new Error('job không xong'); };

test('settings: chỉ nhận tài khoản quản trị (uid), Host cục bộ, tiêu đề bảo vệ cho POST; phục vụ trang', async () => {
  const S = await boot();
  try {
    const getPage = async () => { const r = await fetch('http://127.0.0.1:' + S.port + '/'); return { status: r.status, text: await r.text() }; };
    const page = await getPage();
    assert.equal(page.status, 200); assert.match(page.text, /Cài đặt AgentOS/);
    S.setUid(998);                                                              // ví dụ tài khoản agentos (AI)
    assert.equal((await S.call('GET', 'overview')).status, 403);
    assert.equal((await getPage()).status, 403);
    S.setUid(null); assert.equal((await S.call('GET', 'overview')).status, 403);
    S.setUid(1000);
    assert.equal((await S.call('POST', 'power', { action: 'reboot', confirm: true }, { 'x-agentos-settings': '0' })).status, 403);
    const evil = await new Promise((resolve) => require('http').request({ host: '127.0.0.1', port: S.port, path: '/api/overview', headers: { host: 'evil.example.com' } }, (res) => { res.resume(); resolve(res.statusCode); }).end());
    assert.equal(evil, 403);                                                    // DNS rebinding
    assert.equal((await S.call('GET', 'khong-co')).status, 404);
    const ov = await S.call('GET', 'overview');
    assert.equal(ov.body.version, '2026.10.21.2'); assert.equal(ov.body.configured, true); assert.equal(ov.body.services.deskd, 'active');
  } finally { await S.s.close(); }
});

test('settings: đọc uid người gọi từ bảng socket; danh sách uid = nhóm sudo (không gồm agentos)', () => {
  const f = path.join(tmp(), 'tcp');
  fs.writeFileSync(f, '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 0100007F:C350 0100007F:1F91 01 00000000:00000000 00:00000000 00000000  1000        0 12345 1\n   1: 0100007F:1F91 0100007F:C350 01 00000000:00000000 00:00000000 00000000     0        0 12346 1\n');
  assert.equal(peerUid({ remotePort: 0xC350 }, f), 1000);
  assert.equal(peerUid({ remotePort: 12345 }, f), null);
  const d = tmp(), g = path.join(d, 'group'), p = path.join(d, 'passwd');
  fs.writeFileSync(g, 'sudo:x:27:chien,agentos\nusers:x:100:\n');
  fs.writeFileSync(p, 'root:x:0:0::/root:/bin/sh\nchien:x:1000:1000::/home/chien:/bin/sh\nagentos:x:998:998::/var/lib/agentos:/bin/sh\nkhach:x:1001:1001::/home/khach:/bin/sh\n');
  assert.deepEqual([...sudoUids(g, p)].sort(), [0, 1000]);
});

test('settings: cập nhật AgentOS (kiểm + công việc nền có nhật ký) và hệ điều hành (apt update, đếm gói, nâng cấp không hỏi)', async () => {
  const S = await boot();
  try {
    const c = await S.call('POST', 'updates/agentos/check'); assert.equal(c.body.newer, true); assert.equal(c.body.latest, '2026.10.22.1');
    const a = await S.call('POST', 'updates/agentos/apply'); const j = await waitJob(S, a.body.job);
    assert.equal(j.status, 'done'); assert.ok(j.lines.some((l) => l.includes('agentos-update apply'))); assert.ok(j.lines.includes('dong 1'));
    const o = await S.call('POST', 'updates/os/check'); assert.deepEqual([o.body.upgradable, o.body.packages], [2, ['libfoo', 'bar']]);
    const u = await S.call('POST', 'updates/os/upgrade'); await waitJob(S, u.body.job);
    const cmds = S.spawned.map((x) => x.join(' '));
    assert.ok(cmds.some((x) => /^apt-get -y .*dist-upgrade$/.test(x) && x.includes('force-confold'))); assert.ok(cmds.some((x) => x === 'apt-get -y autoremove'));
    let exited = 0; // self-restart: chỉ khi rảnh
    assert.equal((await S.call('POST', 'self-restart')).body.ok, true);
    assert.equal((await S.call('POST', 'power', { action: 'reboot' })).status, 400);               // cần xác nhận
    assert.equal((await S.call('POST', 'power', { action: 'format', confirm: true })).status, 400);
  } finally { await S.s.close(); }
});

test('settings: công việc lỗi báo mã thoát; chỉ một công việc nền tại một thời điểm', async () => {
  const S = await boot({ spawn: (cmd, args) => { const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); setTimeout(() => { c.stderr.emit('data', 'hong\n'); c.emit('close', 3); }, 50); return c; } });
  try {
    const a = await S.call('POST', 'updates/agentos/apply');
    assert.match((await S.call('POST', 'updates/os/upgrade')).body.error, /công việc khác đang chạy|công việc khác chạy/);
    const j = await waitJob(S, a.body.job); assert.equal(j.status, 'error'); assert.equal(j.code, 3); assert.ok(j.lines.includes('hong'));
  } finally { await S.s.close(); }
});

test('settings: ứng dụng — danh mục, cài/gỡ qua apt, tên gói không hợp lệ bị chặn (không qua shell)', async () => {
  const S = await boot();
  try {
    const l = await S.call('GET', 'apps'); assert.equal(l.body.apps.length, CATALOG.length);
    assert.equal(l.body.apps.find((x) => x.id === 'vlc').installed, true); assert.equal(l.body.apps.find((x) => x.id === 'gimp').installed, false);
    const i = await S.call('POST', 'apps/install', { id: 'gimp' }); await waitJob(S, i.body.job);
    assert.ok(S.spawned.some((x) => x.join(' ') === 'apt-get install -y --no-install-recommends gimp'));
    const c = await S.call('POST', 'apps/install', { package: 'Htop' }); await waitJob(S, c.body.job);
    assert.ok(S.spawned.some((x) => x.join(' ') === 'apt-get install -y --no-install-recommends htop'));        // tên gói chuẩn hóa chữ thường
    for (const bad of ['a; rm -rf /', '$(id)', '../x', '-oAPT::x=1', 'a b', '']) assert.equal((await S.call('POST', 'apps/install', { package: bad })).status, 400, bad);
    assert.equal((await S.call('POST', 'apps/install', { id: 'khong-co' })).status, 400);
    const r = await S.call('POST', 'apps/remove', { id: 'vlc' }); await waitJob(S, r.body.job);
    assert.ok(S.spawned.some((x) => x.join(' ') === 'apt-get remove -y vlc'));
  } finally { await S.s.close(); }
});

test('settings: khóa API — kiểm với hãng, lưu vào orchestrator.env (không lộ), bật AI, xóa; khóa sai bị từ chối; thứ tự AI', async () => {
  const S = await boot();
  try {
    const bad = await S.call('POST', 'ai/key', { engine: 'deepseekapi', key: 'sk-' + 'bad'.repeat(10) });
    assert.equal(bad.status, 400); assert.match(bad.body.error, /không đúng hoặc đã bị thu hồi/);
    assert.doesNotMatch(S.env(), /AGENTOS_KEY_DEEPSEEK/);
    const ok = await S.call('POST', 'ai/key', { engine: 'deepseekapi', key: KEY.deepseekapi });
    assert.equal(ok.status, 200); assert.equal(ok.body.masked, 'sk-dddd…dddd'); assert.ok(ok.body.job);                // chưa cài CLI -> có công việc cài
    assert.match(S.env(), /^AGENTOS_KEY_DEEPSEEK=sk-d+$/m); assert.match(S.env(), /^ENGINE_ORDER=claude,deepseekapi$/m);
    const ai = await S.call('GET', 'ai'); const e = ai.body.engines.find((x) => x.id === 'deepseekapi');
    assert.equal(e.key, 'sk-dddd…dddd'); assert.equal(e.enabled, true); assert.doesNotMatch(JSON.stringify(ai.body), new RegExp(KEY.deepseekapi));
    assert.ok(S.calls.some((c) => c[0] === 'systemctl' && c[1] === 'restart' && c[2] === 'agentos-orchestrator.service'));
    assert.equal((await S.call('POST', 'ai/order', { order: ['deepseekapi', 'claude'] })).status, 200); assert.match(S.env(), /^ENGINE_ORDER=deepseekapi,claude$/m);
    assert.equal((await S.call('POST', 'ai/order', { order: ['claude', 'claude'] })).status, 400); assert.equal((await S.call('POST', 'ai/order', { order: [] })).status, 400);
    assert.equal((await S.call('POST', 'ai/key/clear', { engine: 'deepseekapi' })).status, 200); assert.doesNotMatch(S.env(), /AGENTOS_KEY_DEEPSEEK/);
    assert.equal((await S.call('POST', 'ai/key', { engine: 'gpt5', key: 'x' })).status, 400);
    assert.equal((await S.call('POST', 'ai/login', { engine: 'deepseekapi' })).status, 400);
  } finally { await S.s.close(); }
});

test('settings: token dài hạn Claude — kiểm dạng + thử thật, lưu vào env (không lộ), token hỏng bị từ chối', async () => {
  const TOK = 'sk-ant-oat01-' + 'Ab9_'.repeat(10);
  let seenEnv = null; const seen = [];
  const S = await boot({ run: async (cmd, args, opts) => {
    seen.push([cmd].concat(args));
    if (cmd === 'runuser' && args.join(' ').includes('--version')) return { code: 0, out: '2.1.0\n', err: '' };
    if (cmd === 'runuser' && args.join(' ').includes('--max-turns')) { seenEnv = opts && opts.env; return (opts.env.CLAUDE_CODE_OAUTH_TOKEN || '').includes('HONG') ? { code: 1, out: '', err: 'Not logged in · Please run /login' } : { code: 0, out: '{"result":"OK"}', err: '' }; }
    return { code: 0, out: '', err: '' };
  } });
  try {
    assert.equal((await S.call('POST', 'ai/claude-token', { token: 'khong-phai-token' })).status, 400);
    assert.doesNotMatch(S.env(), /CLAUDE_CODE_OAUTH_TOKEN/);
    const bad = await S.call('POST', 'ai/claude-token', { token: 'sk-ant-oat01-HONG' + 'x'.repeat(30) });
    assert.equal(bad.status, 400); assert.match(bad.body.error, /Token không dùng được/); assert.doesNotMatch(S.env(), /CLAUDE_CODE_OAUTH_TOKEN/);
    const ok = await S.call('POST', 'ai/claude-token', { token: TOK.slice(0, 20) + '\n  ' + TOK.slice(20) });      // dán bị xuống dòng/dấu cách vẫn nhận
    assert.equal(ok.status, 200); assert.equal(seenEnv.CLAUDE_CODE_OAUTH_TOKEN, TOK);
    assert.match(S.env(), new RegExp('^CLAUDE_CODE_OAUTH_TOKEN=' + TOK + '$', 'm'));
    assert.ok(seen.some((c) => c[0] === 'systemctl' && c[1] === 'restart' && c[2] === 'agentos-orchestrator.service'));
    const ai = await S.call('GET', 'ai'); assert.ok(ai.body.engines.find((x) => x.id === 'claude').longToken); assert.doesNotMatch(JSON.stringify(ai.body), new RegExp(TOK));
  } finally { await S.s.close(); }
});

test('settings: bot Telegram — đổi token (kiểm getMe), ID chủ máy, chế độ bảo vệ/toàn quyền; chưa cấu hình thì báo rõ', async () => {
  const S = await boot();
  try {
    const b = await S.call('GET', 'bot'); assert.equal(b.body.configured, true); assert.equal(b.body.bot.username, 'bot_moi'); assert.deepEqual(b.body.owners, ['5']);
    assert.doesNotMatch(JSON.stringify(b.body), new RegExp(TOKEN));
    assert.equal((await S.call('POST', 'bot/token', { token: 'sai' })).status, 400);
    const t = '987654321:' + 'B'.repeat(35); assert.equal((await S.call('POST', 'bot/token', { token: t })).status, 200); assert.match(S.env(), new RegExp('^TELEGRAM_TOKEN=' + t, 'm'));
    assert.equal((await S.call('POST', 'bot/owner', { ids: '7, 8' })).status, 200); assert.match(S.env(), /^ALLOWED_USER_IDS=7,8$/m); assert.match(S.env(), /^ADMIN_USER_IDS=7,8$/m);
    assert.equal((await S.call('POST', 'bot/owner', { ids: 'abc' })).status, 400);
    assert.equal((await S.call('POST', 'bot/mode', { full: true })).status, 200); assert.match(S.env(), /^FULL_ACCESS=1$/m); assert.match(S.env(), /^JOB_TIMEOUT_SEC=3600$/m);
    assert.ok(fs.existsSync(path.join(S.dir, 'sudoers.d', '90-x')));
    assert.equal((await S.call('POST', 'bot/mode', { full: false })).status, 200); assert.match(S.env(), /^FULL_ACCESS=0$/m); assert.ok(!fs.existsSync(path.join(S.dir, 'sudoers.d', '90-x')));
  } finally { await S.s.close(); }
  const N = await boot({ noEnv: true });
  try { assert.equal((await N.call('GET', 'bot')).body.configured, false); assert.match((await N.call('POST', 'bot/owner', { ids: '5' })).body.error, /chưa cấu hình xong/); } finally { await N.s.close(); }
});

test('settings: bot Zalo — danh sách ngang hàng: thêm (kiểm thật với Zalo), bot Telegram chủ, người được hỏi + công tắc RIÊNG từng bot, xóa; bản cũ tự chuyển; token không lộ', async () => {
  const mainDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'zbmain-'));
  const S = await boot({ boardMainDir: mainDir });
  try {
    const tk0 = '123456780:' + 'Y'.repeat(30);
    fs.appendFileSync(S.envFile, 'ZALOBOT_TOKEN=' + tk0 + '\nZALOBOT_OWNERS=6ede9afa66b88fe6d6a9\nZALOBOT_GROUP_OPEN=0\n');
    const g0 = await S.call('GET', 'zalobot'); assert.equal(g0.body.configured, true);
    assert.deepEqual(g0.body.bots.map((b) => [b.id, b.owner, b.owners.join(','), b.full, b.groupOpen]), [['z0', 'main', '6ede9afa66b88fe6d6a9', true, false]], 'bot cũ + cài đặt chung → bot z0 có cài đặt riêng');
    assert.doesNotMatch(S.env(), /^ZALOBOT_(TOKEN|OWNERS|GROUP_OPEN)=/m); assert.match(S.env(), /^ZALOBOT_LIST=/m);
    assert.equal((await S.call('POST', 'zalobot/add', { token: 'sai' })).status, 400);
    const bad = '123456789:BADTOKEN' + 'x'.repeat(20); assert.equal((await S.call('POST', 'zalobot/add', { token: bad })).status, 400);
    assert.equal((await S.call('POST', 'zalobot/add', { token: tk0 })).status, 400, 'token trùng');
    assert.equal((await S.call('POST', 'zalobot/add', { token: '123456789:' + 'Z'.repeat(30), owner: 'a9' })).status, 400, 'bot Telegram chủ không có');
    const tk = '123456789:' + 'Z'.repeat(30); S.calls.length = 0;
    const ok = await S.call('POST', 'zalobot/add', { token: tk, label: 'Phương Đình', branch: 'Phương Đình', owner: 'main' }); assert.equal(ok.status, 200, ok.text); assert.equal(ok.body.id, 'z1');
    assert.ok(S.calls.some((c) => c[0] === 'systemctl' && c[1] === 'restart' && c[2] === 'agentos-orchestrator.service'));
    assert.equal((await S.call('POST', 'zalobot/update', { id: 'z1', owners: 'xin chao!' })).status, 400);
    assert.equal((await S.call('POST', 'zalobot/update', { id: 'z1', owners: 'abc123def456, 99887766aabb', full: false, groupOpen: true })).status, 200);
    const g = await S.call('GET', 'zalobot'); const z1 = g.body.bots.find((b) => b.id === 'z1');
    assert.deepEqual([z1.label, z1.branch, z1.owners, z1.full, z1.groupOpen], ['Phương Đình', 'Phương Đình', ['abc123def456', '99887766aabb'], false, true]);
    assert.deepEqual(g.body.bots.find((b) => b.id === 'z0').owners, ['6ede9afa66b88fe6d6a9'], 'bot khác không đổi');
    assert.doesNotMatch(JSON.stringify(g.body), new RegExp(tk)); assert.doesNotMatch(JSON.stringify(g.body), new RegExp(tk0));
    assert.ok(g.body.owners_choices.some((x) => x.id === 'main'));
    assert.equal((await S.call('POST', 'zalobot/remove', { id: 'z0' })).status, 200);
    assert.deepEqual((await S.call('GET', 'zalobot')).body.bots.map((b) => b.id), ['z1']);
    // trí nhớ bot cũ còn (zalobot.json) mà không bot nào dùng → bot thêm tiếp cho bot quản lý nhận lại mã z0; bot sau đó thì không
    fs.writeFileSync(path.join(mainDir, 'zalobot.json'), '{"chats":{}}');
    const r2 = await S.call('POST', 'zalobot/add', { token: '123456782:' + 'W'.repeat(30) }); assert.equal(r2.status, 200, r2.text); assert.equal(r2.body.id, 'z0'); assert.equal(r2.body.reusedMemory, true);
    const r3 = await S.call('POST', 'zalobot/add', { token: '123456783:' + 'V'.repeat(30) }); assert.equal(r3.body.id, 'z2'); assert.equal(r3.body.reusedMemory, false);
    const page = await fetch('http://127.0.0.1:' + S.port + '/'); const html = await page.text(); assert.match(html, /Bot Telegram chủ/); assert.match(html, /zalobot\/add/);
  } finally { await S.s.close(); }
  const N = await boot({ noEnv: true });
  try { assert.equal((await N.call('GET', 'zalobot')).body.configured, false); } finally { await N.s.close(); }
});

test('settings: OneDrive — lấy đường dẫn đăng nhập, từ chối địa chỉ lạ, hoàn tất khi có token; Tailscale/mạng/dịch vụ/nhật ký/sao lưu', async () => {
  const dir = tmp(); const conf = path.join(dir, 'od'); fs.mkdirSync(conf, { recursive: true });
  const S = await boot({ onedriveConf: conf, onedriveDir: path.join(dir, 'odir'), spawn: (cmd, args) => {
    const c = new EventEmitter(); c.kill = () => {}; c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
    if (!(cmd === 'runuser' && args.includes('onedrive'))) setImmediate(() => c.emit('close', 0));
    if (cmd === 'runuser' && args.includes('onedrive')) {
      fs.writeFileSync(path.join(conf, 'auth-url.txt'), 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=x\n');
      const t = setInterval(() => { if (fs.existsSync(path.join(conf, 'auth-response.txt'))) { fs.writeFileSync(path.join(conf, 'refresh_token'), 'rt'); clearInterval(t); } }, 5);
    }
    return c;
  } });
  try {
    assert.equal((await S.call('GET', 'onedrive')).body.connected, false);
    const st = await S.call('POST', 'onedrive/start'); assert.match(st.body.url, /^https:\/\/login\.microsoftonline\.com\//);
    assert.equal((await S.call('POST', 'onedrive/finish', { response: 'https://evil.example/?code=1' })).status, 400);
    const fin = await S.call('POST', 'onedrive/finish', { response: 'https://login.microsoftonline.com/common/oauth2/nativeclient?code=M.C509.abc' });
    assert.equal(fin.body.connected, true); assert.equal((await S.call('GET', 'onedrive')).body.connected, true);
    assert.equal((await S.call('POST', 'onedrive/disconnect', {})).status, 400);                    // cần xác nhận
    assert.equal((await S.call('POST', 'onedrive/disconnect', { confirm: true })).body.connected, false);
    assert.equal((await S.call('GET', 'tailscale')).body.state, 'NeedsLogin');
    assert.equal((await S.call('GET', 'net')).body.status.online, true);
    const sv = await S.call('GET', 'services'); assert.ok(sv.body.restartable.includes('orchestrator'));
    assert.equal((await S.call('POST', 'services/restart', { name: 'ssh' })).status, 400);
    assert.equal((await S.call('POST', 'services/restart', { name: 'orchestrator' })).status, 200);
    assert.equal((await S.call('GET', 'logs?unit=khong-co')).status, 400);
    assert.equal((await S.call('GET', 'backup')).body.files.length, 0);
    const bk = await S.call('POST', 'backup/run'); assert.equal((await waitJob(S, bk.body.job)).status, 'done');
  } finally { await S.s.close(); }
});

test('settings: sổ tay — thêm ghi chú vào chương, sửa/xóa chương (chặn bí mật, lưu lịch sử), cấu hình nén/định tuyến vào env và khởi động lại bot', async () => {
  const S = await boot();
  try {
    const m0 = await S.call('GET', 'memory');
    assert.deepEqual([m0.body.config.enabled, m0.body.config.route, m0.body.config.provider, m0.body.config.rotateAfter, m0.body.summarizer.gemini, m0.body.chapters.length], [true, true, 'auto', 25, false, 0]);
    const n1 = await S.call('POST', 'memory/note', { text: 'Phí giao hàng ngoại thành 30 nghìn' }); assert.equal(n1.body.chapter, 'Ghi nhớ chung');
    const ch = (await S.call('GET', 'memory')).body.chapters[0]; assert.deepEqual([ch.slug, ch.entries], ['ghi-nho-chung', 1]); assert.match(ch.text, /^# Ghi nhớ chung\n> Số: \d\.\d+\n> Tóm tắt:/);
    const edit = ch.text.replace('30 nghìn', '35 nghìn') + '- [2026-10-21] Nghỉ chủ nhật\n';
    assert.equal((await S.call('POST', 'memory/chapter', { slug: ch.slug, text: edit })).body.entries, 2);
    assert.match((await S.call('GET', 'memory')).body.chapters[0].text, /35 nghìn[\s\S]*Nghỉ chủ nhật/);
    assert.ok(fs.existsSync(path.join(S.dir, 'so-tay', 'MUC-LUC.md')));
    for (const bad of ['# X\n- [2026-10-21] mật khẩu: abc', '# X\n- [2026-10-21] api key = sk-abcdefghijklmnopqrstuv', '# X\n- [2026-10-21] Mật khẩu wifi là nhà-minh'])
      assert.equal((await S.call('POST', 'memory/chapter', { text: bad })).status, 400, bad);
    assert.equal((await S.call('POST', 'memory/chapter', { text: 'không có tiêu đề' })).status, 400);
    assert.equal((await S.call('POST', 'memory/note', { text: 'mật khẩu: abc' })).status, 400);
    assert.equal((await S.call('POST', 'memory/chapter/delete', { slug: ch.slug })).status, 400);                       // cần xác nhận
    assert.equal((await S.call('POST', 'memory/chapter/delete', { slug: ch.slug, confirm: true })).body.deleted, true);
    assert.equal((await S.call('GET', 'memory')).body.chapters.length, 0);
    assert.ok(fs.readdirSync(path.join(S.dir, 'so-tay', '.lichsu')).some((n) => /da-xoa/.test(n)));
    assert.match((await S.call('POST', 'memory/test')).body.error, /Chưa có khóa Gemini hoặc DeepSeek/);
    assert.equal((await S.call('POST', 'memory/config', { enabled: false, route: false, provider: 'gemini', rotateAfter: 40 })).status, 200);
    assert.match(S.env(), /^MEMORY_ENABLED=false$/m); assert.match(S.env(), /^ROUTE_BY_DIFFICULTY=false$/m); assert.match(S.env(), /^SUMMARY_PROVIDER=gemini$/m); assert.match(S.env(), /^MEMORY_ROTATE_AFTER=40$/m);
    assert.ok(S.calls.some((x) => x[0] === 'systemctl' && x[1] === 'restart' && x[2] === 'agentos-orchestrator.service'));
    assert.equal((await S.call('POST', 'memory/config', { provider: 'khac' })).status, 400); assert.equal((await S.call('POST', 'memory/config', { rotateAfter: 2 })).status, 400);
    const g = await S.call('GET', 'memory'); assert.deepEqual([g.body.config.enabled, g.body.config.route, g.body.config.provider], [false, false, 'gemini']);
  } finally { await S.s.close(); }
});

test('Máy từ xa: lưu ID + mật khẩu vào kho mã hóa, danh sách không lộ mật khẩu, sửa/xóa; tab có trong trang', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlt-'));
  const S = await boot({ vaultFile: path.join(dir, 'd', 'vault.enc'), vaultKey: path.join(dir, 'vault.key') });
  try {
    assert.deepEqual((await S.call('GET', 'vault')).body.machines, []);
    const r = await S.call('POST', 'vault/save', { name: 'Máy văn phòng', id: '264372510', password: 'Bí mật 1', note: 'tầng 2' });
    assert.equal(r.body.saved, true);
    const l = await S.call('GET', 'vault');
    assert.deepEqual(l.body.machines.map((m) => [m.name, m.id, m.hasPassword]), [['Máy văn phòng', '264372510', true]]);
    assert.ok(!l.text.includes('Bí mật'));
    assert.ok(!fs.readFileSync(path.join(dir, 'd', 'vault.enc')).includes('Bí mật'));
    assert.equal((await S.call('POST', 'vault/save', { name: 'Máy văn phòng', id: '264372511', password: '' })).body.saved, true);   // giữ mật khẩu cũ
    assert.equal((await S.call('POST', 'vault/save', { name: 'X', id: 'a b', password: 'p' })).status >= 400, true);
    assert.equal((await S.call('POST', 'vault/delete', { name: 'máy văn phòng' })).body.deleted, true);
    assert.equal((await S.call('POST', 'vault/delete', { name: 'khong co' })).status >= 400, true);
    const page = await fetch('http://127.0.0.1:' + S.port + '/'); assert.match(await page.text(), /Máy từ xa/);
  } finally { await S.s.close(); }
});

test('settings: CLAUDE_ONLY=1 → trang AI ẩn Codex/Gemini/DeepSeek; mặc định / CLAUDE_ONLY=0 thì hiện đủ', async () => {
  const S = await boot();
  try {
    fs.writeFileSync(S.envFile, fs.readFileSync(S.envFile, 'utf8').replace('CLAUDE_ONLY=0\n', 'CLAUDE_ONLY=1\n'));
    const r = await S.call('GET', 'ai');
    assert.equal(r.body.claudeOnly, true); assert.deepEqual(r.body.engines.map((e) => e.id), ['claude']); assert.deepEqual(r.body.order, ['claude']);
    fs.writeFileSync(S.envFile, fs.readFileSync(S.envFile, 'utf8').replace('CLAUDE_ONLY=1\n', 'CLAUDE_ONLY=0\n'));
    const r2 = await S.call('GET', 'ai'); assert.equal(r2.body.claudeOnly, false); assert.ok(r2.body.engines.length >= 3);
  } finally { await S.s.close(); }
});

test('settings: nút bật/tắt "chỉ dùng Claude" trên trang AI ghi CLAUDE_ONLY và hiện/ẩn các AI khác', async () => {
  const S = await boot();
  try {
    const a = await S.call('POST', 'ai/claude-only', { on: true });
    assert.equal(a.body.claudeOnly, true);
    assert.deepEqual((await S.call('GET', 'ai')).body.engines.map((e) => e.id), ['claude']);
    const b = await S.call('POST', 'ai/claude-only', { on: false });
    assert.equal(b.body.claudeOnly, false);
    assert.ok((await S.call('GET', 'ai')).body.engines.length >= 3);
  } finally { await S.s.close(); }
});

test('settings: NÚT "Đăng nhập lâu dài" — bắt đầu setup-token, dán mã, máy tự lấy token → kiểm thật → lưu vào env cho mọi bot; chưa xong thì không lưu', async () => {
  const { createLogin } = require('../lib/login');
  const FAKE = path.join(__dirname, 'fake-login.js'), GOOD = 'sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWx_yz-0123456789';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn) => { for (let i = 0; i < 160; i++) { const v = await fn(); if (v) return v; await sleep(25); } return null; };
  let seenTok = null; const seen = [];
  const login = createLogin({ wrap: (argv) => ({ cmd: process.execPath, args: [FAKE, argv[1] === 'setup-token' ? 'claude-token' : 'fail'] }) });
  const S = await boot({ login, run: async (cmd, args, opts) => {
    seen.push([cmd].concat(args));
    if (cmd === 'runuser' && args.join(' ').includes('--version')) return { code: 0, out: '2.1.0\n', err: '' };
    if (cmd === 'runuser' && args.join(' ').includes('--max-turns')) { seenTok = opts && opts.env && opts.env.CLAUDE_CODE_OAUTH_TOKEN; return { code: 0, out: '{"result":"OK"}', err: '' }; }
    return { code: 0, out: '', err: '' };
  } });
  try {
    assert.equal((await S.call('POST', 'ai/claude-longlogin/apply')).status, 400);                       // chưa đăng nhập: không lưu gì
    assert.equal((await S.call('POST', 'ai/login/start', { engine: 'claudelong' })).status, 200);
    assert.equal((await S.call('POST', 'ai/claude-longlogin/apply')).status, 400);                       // đang chạy, chưa nhập mã: vẫn không lưu
    await until(async () => (await S.call('GET', 'ai/login/state')).body.url);
    assert.equal((await S.call('POST', 'ai/login/input', { text: 'MA-DUNG' })).status, 200);
    await until(async () => (await S.call('GET', 'ai/login/state')).body.status === 'done');
    const st = (await S.call('GET', 'ai/login/state')).body; assert.equal(st.engine, 'claudelong'); assert.doesNotMatch(JSON.stringify(st), /AbCdEfGhIjKl/);   // token không lộ qua API
    const ap = await S.call('POST', 'ai/claude-longlogin/apply');
    assert.equal(ap.status, 200); assert.equal(ap.body.saved, true); assert.equal(seenTok, GOOD, 'đã hỏi thử Claude bằng đúng token vừa lấy');
    assert.match(S.env(), new RegExp('^CLAUDE_CODE_OAUTH_TOKEN=' + GOOD + '$', 'm'));
    assert.doesNotMatch(JSON.stringify(ap.body), /AbCdEfGhIjKl/);
    assert.ok(seen.some((c) => c[0] === 'systemctl' && c[1] === 'restart' && c[2] === 'agentos-orchestrator.service'));
  } finally { await S.s.close(); }
});

test('settings: cập nhật lên bản mới → Cài đặt TỰ thoát để systemd dựng lại bằng mã mới (không thoát khi cùng bản, hoặc đang có việc nền chạy)', async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let exits = 0;
  const S = await boot({ exit: () => { exits++; }, versionWatchMs: 15, versionRestartDelayMs: 40 });
  try {
    await sleep(120); assert.equal(exits, 0, 'cùng bản thì không thoát');
    fs.writeFileSync(path.join(S.dir, 'VERSION'), '2026.10.21.3\n');                 // vừa cập nhật
    for (let i = 0; i < 60 && !exits; i++) await sleep(20);
    assert.equal(exits, 1, 'bản đổi → thoát đúng 1 lần để dựng lại');
    await sleep(120); assert.equal(exits, 1, 'không thoát lặp lại');
  } finally { await S.s.close(); }
  // tắt theo dõi
  let ex2 = 0; const S2 = await boot({ exit: () => { ex2++; }, versionWatchMs: 0 });
  try { fs.writeFileSync(path.join(S2.dir, 'VERSION'), '9.9.9\n'); await sleep(150); assert.equal(ex2, 0); } finally { await S2.s.close(); }
});
