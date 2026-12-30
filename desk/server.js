#!/usr/bin/env node
'use strict';
// Trợ lý màn hình (deskd): dịch vụ chạy bằng root, nghe ở /run/agentos/desk.sock (chỉ nhóm `agentos` nối được), nhận một số LỆNH CỐ ĐỊNH
// để nhìn / điều khiển màn hình thật của người đang ngồi máy: chụp màn hình, mở/đóng ứng dụng, bấm chuột, gõ phím, chép chữ vào bộ nhớ tạm,
// khóa màn hình, khởi động lại / tắt máy. Bộ điều phối (chạy bằng `agentos`, bị systemd gia cố nên KHÔNG dùng được sudo) gọi qua socket này.
// Danh sách ứng dụng và lệnh là cố định ở đây; không có lệnh "chạy bất kỳ" nào.
const net = require('net');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const SOCK = process.env.DESK_SOCKET || '/run/agentos/desk.sock';
const OUT_DIR = process.env.DESK_OUT || '/run/agentos';

// Ứng dụng mở được. `match`: nhận diện tiến trình để đóng.
const APPS = {
  // Zalo của BOT: đúng hồ sơ Chrome mà bộ canh Zalo và AI dùng (không phải hồ sơ riêng của chủ máy) → đăng nhập MỘT lần ở đây là bot dùng được ngay. Hồ sơ riêng của chủ máy (nút Zalo ở thanh trên) là cái khác, bot không thấy.
  zalo: { runAs: 'agentos', label: 'Zalo của bot (đăng nhập một lần bằng mã QR)', argv: ['/usr/bin/google-chrome-stable', '--user-data-dir=/var/lib/agentos/data/browser-profile', '--password-store=basic', '--no-first-run', '--no-default-browser-check', '--lang=vi', 'https://chat.zalo.me/'], match: (c) => /(\/opt\/google\/chrome\/chrome|google-chrome)/.test(c) && /data\/browser-profile/.test(c) && !/playwright|--remote-debugging|--headless/.test(c) },
  // Zalo CÁ NHÂN của chủ máy (hồ sơ riêng trong thư mục của chủ máy, nút Zalo ở thanh trên): bot KHÔNG thấy đăng nhập này. Muốn bot dùng Zalo thì mở 'zalo' (của bot).
  zalocanhan: { label: 'Zalo cá nhân (của chủ máy)', argv: ['/usr/local/bin/agentos-app', 'zalo'], match: (c) => /agentos-app-zalo/.test(c) },
  deepseek: { label: 'DeepSeek', argv: ['/usr/local/bin/agentos-app', 'deepseek'], match: (c) => /agentos-app-deepseek/.test(c) },
  claudeweb: { label: 'Claude (web)', argv: ['/usr/local/bin/agentos-app', 'claudeweb'], match: (c) => /agentos-app-claudeweb/.test(c) },
  chatgpt: { label: 'ChatGPT', argv: ['/usr/local/bin/agentos-app', 'chatgpt'], match: (c) => /agentos-app-chatgpt/.test(c) },
  chrome: { label: 'Google Chrome', argv: ['/usr/bin/google-chrome-stable', '--password-store=basic'], match: (c) => /\/opt\/google\/chrome\/chrome/.test(c) && !/--app=|agentos-app-/.test(c) },
  // Trình duyệt CỦA BOT (cùng hồ sơ mà AI dùng để vào Messenger): mở một lần để chủ máy tự đăng nhập Facebook, rồi đóng lại (/dong fbbot). Bot không bao giờ tự nhập mật khẩu.
  fbbot: { runAs: 'agentos', label: 'Trình duyệt của bot (đăng nhập Facebook)', argv: ['/usr/bin/google-chrome-stable', '--user-data-dir=/var/lib/agentos/data/browser-profile', '--password-store=basic', '--no-first-run', '--no-default-browser-check', 'https://www.facebook.com/messages'], match: (c) => /(\/opt\/google\/chrome\/chrome|google-chrome)/.test(c) && /data\/browser-profile/.test(c) && !/playwright|--remote-debugging|--headless/.test(c) },
  // Cùng hồ sơ trình duyệt của bot nhưng không gắn trang nào: dùng để chủ máy tự đăng nhập BẤT KỲ trang nào mà AI cần (KiotViet, Zalo, ngân hàng...). Bot không bao giờ tự nhập mật khẩu.
  webbot: { runAs: 'agentos', label: 'Trình duyệt của bot (đăng nhập trang web)', argv: ['/usr/bin/google-chrome-stable', '--user-data-dir=/var/lib/agentos/data/browser-profile', '--password-store=basic', '--no-first-run', '--no-default-browser-check', 'https://www.google.com/'], match: (c) => /(\/opt\/google\/chrome\/chrome|google-chrome)/.test(c) && /data\/browser-profile/.test(c) && !/playwright|--remote-debugging|--headless/.test(c) },
  rustdesk: { label: 'RustDesk', argv: ['/usr/bin/rustdesk'], match: (c) => /\/usr\/share\/rustdesk\/rustdesk|^rustdesk|\/usr\/bin\/rustdesk/.test(c) && !/--service/.test(c) },
  claude: { label: 'Claude Code', argv: ['/usr/local/bin/agentos-ai', 'claude'], match: null },
  codex: { label: 'Codex', argv: ['/usr/local/bin/agentos-ai', 'codex'], match: null },
  gemini: { label: 'Gemini', argv: ['/usr/local/bin/agentos-ai', 'gemini'], match: null },
};
// BOT PHỤ (agent) cũng mở được trình duyệt đăng nhập, nhưng bằng HỒ SƠ RIÊNG của nó (/var/lib/agentos-agents/<mã>/data/browser-profile) và đúng người dùng của nó (agentos-<mã>): yêu cầu có trường "agent" (mã dạng a1, a2…).
// Bot phụ đã được cấp quyền xem/điều khiển màn hình (nhóm agentos-desk) nên không thêm quyền nào mới; trường này chỉ chọn đúng hồ sơ trình duyệt.
const AGENT_RE = /^a\d{1,3}$/;
function appFor(key, agent) {
  const base = APPS[key];
  if (!base || !agent || !AGENT_RE.test(String(agent)) || !/^(fbbot|webbot|zalo)$/.test(key)) return base;
  const MAIN = '/var/lib/agentos/data/browser-profile', prof = '/var/lib/agentos-agents/' + agent + '/data/browser-profile';
  return Object.assign({}, base, { runAs: 'agentos-' + agent, label: base.label + ' (bot ' + agent + ')', argv: base.argv.map((a) => a.split(MAIN).join(prof)), match: (c) => /(\/opt\/google\/chrome\/chrome|google-chrome)/.test(c) && c.includes(prof) && !/playwright|--remote-debugging|--headless/.test(c) });
}
const KEY_RE = /^[A-Za-z0-9_+\- ]{1,60}$/;      // tên phím xdotool: Return, ctrl+v, alt+F4...
const MAX_TYPE = 2000;
// Bỏ dấu + chữ thường để so khớp chữ trên màn hình (OCR hay sai dấu): "Gửi" khớp "gui"
const fold = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Đọc bảng TSV của tesseract -> các dòng chữ { words:[{t,l,t,w,h}] } rồi tìm cụm từ (nhiều từ liền nhau trong cùng một dòng)
function ocrFind(tsv, phrase) {
  const want = fold(phrase).split(' ').filter(Boolean); if (!want.length) return [];
  const lines = new Map();
  for (const row of String(tsv).split('\n').slice(1)) {
    const c = row.split('\t'); if (c.length < 12 || c[0] !== '5') continue;
    const txt = c.slice(11).join('\t').trim(); if (!txt) continue;
    const k = c[2] + '.' + c[3] + '.' + c[4];
    if (!lines.has(k)) lines.set(k, []);
    lines.get(k).push({ txt, f: fold(txt), l: Number(c[6]), t: Number(c[7]), w: Number(c[8]), h: Number(c[9]), conf: Number(c[10]) });
  }
  const out = [];
  for (const ws of lines.values()) {
    for (let i = 0; i + want.length <= ws.length; i++) {
      let ok = true;
      for (let j = 0; j < want.length; j++) { const f = ws[i + j].f; if (!(want.length === 1 ? f.includes(want[0]) : f === want[j])) { ok = false; break; } }
      if (!ok) continue;
      const seg = ws.slice(i, i + want.length);
      const l = Math.min(...seg.map((w) => w.l)), t = Math.min(...seg.map((w) => w.t)), r = Math.max(...seg.map((w) => w.l + w.w)), b = Math.max(...seg.map((w) => w.t + w.h));
      out.push({ text: seg.map((w) => w.txt).join(' '), x: l, y: t, w: r - l, h: b - t, cx: Math.round((l + r) / 2), cy: Math.round((t + b) / 2), conf: Math.round(seg.reduce((a, w) => a + w.conf, 0) / seg.length) });
    }
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x).slice(0, 10);
}
const point = (x, y) => { const a = Math.round(Number(x)), b = Math.round(Number(y)); return Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= 0 && a <= 20000 && b <= 20000 ? { x: a, y: b } : null; };

// Chạy lệnh (không qua shell). Trả { code, out, err }; không bao giờ ném lỗi.
function realRun(cmd, args, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    const fin = (r) => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
    let child;
    try { child = cp.spawn(cmd, args, { env: opts.env || process.env, stdio: ['pipe', opts.noPipes ? 'ignore' : 'pipe', opts.noPipes ? 'ignore' : 'pipe'] }); } catch (e) { return resolve({ code: -1, out: '', err: e.message }); }
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) { /* đã thoát */ } fin({ code: -2, out, err: err + ' (quá thời gian)' }); }, opts.timeoutMs || 15000);
    if (child.stdout) child.stdout.on('data', (d) => { out += d; });
    if (child.stderr) child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => fin({ code: -1, out, err: e.message }));
    child.on(opts.noPipes ? 'exit' : 'close', (code) => fin({ code, out, err }));
    child.stdin.on('error', () => {});
    child.stdin.end(opts.input === undefined ? undefined : opts.input);
  });
}

// Chạy một lệnh và để nó sống tiếp độc lập (mở ứng dụng).
function realDetach(cmd, args, env) {
  const c = cp.spawn(cmd, args, { env, detached: true, stdio: 'ignore' });
  c.on('error', () => {});
  c.unref();
  return c.pid;
}

const { AsyncLocalStorage } = require('async_hooks');

function createDesk(o) {
  o = o || {};
  const run = o.run || realRun;
  const detach = o.detach || realDetach;
  const outDir = o.outDir || OUT_DIR;
  const now = o.now || Date.now;
  const agentExists = o.agentExists || ((id) => { try { return require('fs').existsSync('/var/lib/agentos-agents/' + id); } catch (e) { return false; } });

  // Phiên đồ họa đang hoạt động (người đang đăng nhập ở màn hình chính).
  async function session() {
    const st = als.getStore(); if (st && st.agent) return ensureAgentScreen(st.agent);
    if (st && st.slot) return ensureSlot(st.slot);          // yêu cầu của ID thường: màn hình ảo riêng
    if (o.session) return o.session();
    const ls = await run('loginctl', ['list-sessions', '--no-legend'], { timeoutMs: 8000 });
    const cands = [];
    for (const line of String(ls.out).split('\n')) {
      const p = line.trim().split(/\s+/);
      if (p.length < 3 || !/^\d+$/.test(p[1])) continue;
      const sh = await run('loginctl', ['show-session', p[0], '-p', 'Type', '-p', 'Active', '-p', 'Display', '-p', 'Name', '-p', 'Class'], { timeoutMs: 8000 });
      const kv = {}; for (const l of String(sh.out).split('\n')) { const i = l.indexOf('='); if (i > 0) kv[l.slice(0, i)] = l.slice(i + 1).trim(); }
      // Phiên đồ họa của người dùng (không phải màn hình đăng nhập lightdm). "Active" có thể sai tạm thời khi vừa chuyển màn hình đăng nhập -> chỉ dùng để ưu tiên.
      if (kv.Class !== 'user' || !/^x11$/i.test(kv.Type || '') || !kv.Display) continue;
      cands.push({ id: p[0], uid: p[1], user: p[2], display: kv.Display, active: kv.Active === 'yes' });
    }
    cands.sort((x, y) => Number(y.active) - Number(x.active) || Number(y.id) - Number(x.id));
    if (cands.length) {
      const c = cands[0];
      const pw = await run('getent', ['passwd', c.user], { timeoutMs: 5000 });
      const home = String(pw.out).split(':')[5] || ('/home/' + c.user);
      const auth = path.join(home, '.Xauthority');
      return { id: c.id, uid: c.uid, user: c.user, display: c.display, home, active: c.active, xauth: fs.existsSync(auth) ? auth : '' };
    }
    return null;
  }
  // ---------- MÀN HÌNH ẢO RIÊNG TỪNG ID ("slot") ----------
  // Mỗi ID Telegram thường (không phải chủ máy) được giao màn hình riêng trên CÙNG máy này: một tài khoản Linux riêng (agv<n>, không đăng nhập được, thư mục riêng) chạy Xvfb + xfwm4 ở màn hình :<base+n>.
  // Ứng dụng, cửa sổ, hồ sơ trình duyệt, RustDesk của ID này nằm trong tài khoản đó nên hai ID dùng cùng lúc không đụng nhau và không thấy nhau. Chủ máy vẫn dùng màn hình thật.
  // Yêu cầu có trường "slot" (ID Telegram, chỉ số) thì mọi lệnh màn hình trong yêu cầu đó chạy ở màn hình ảo của slot; không có thì chạy ở màn hình thật như cũ.
  const als = new AsyncLocalStorage();
  const VD = Object.assign({ dir: '/var/lib/agentos-vd', runDir: '/run/agentos-vd', sockDir: '/tmp/.X11-unix', lockDir: '/tmp', base: 40, max: 8, geometry: '1366x768x24', prefix: 'agv', waitMs: 8000 }, o.vd || {});
  const slotFile = () => path.join(VD.dir, 'slots.json');
  const loadSlots = () => { try { const j = JSON.parse(fs.readFileSync(slotFile(), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } };
  const sleepMs = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const alive = async (user, name) => (await run('pgrep', ['-u', user, '-x', name], { timeoutMs: 5000 })).code === 0;
  const uidOf = async (user) => { const r = await run('id', ['-u', user], { timeoutMs: 5000 }); return r.code === 0 ? String(r.out).trim() : ''; };
  const slotParts = (n) => ({ user: VD.prefix + n, home: path.join(VD.dir, String(n)), runDir: path.join(VD.runDir, String(n)), display: ':' + (VD.base + n) });
  // KHÓA MÀN HÌNH ẢO BẰNG COOKIE: Xvfb không có -auth thì MỌI tài khoản trên máy nối được (kể cả qua ổ cắm trừu tượng @/tmp/.X11-unix, bỏ qua quyền tệp)
  // → bot này gõ/bấm/chụp được màn hình của bot khác (đã đo thật 13/12 trên mini PC). Nay mỗi màn hình ảo có tệp cookie riêng trong thư mục chạy 700 của đúng tài khoản đó.
  const newCookie = o.cookie || (() => require('crypto').randomBytes(16).toString('hex'));
  async function ensureCookie(user, runDir, display) {
    const file = path.join(runDir, 'Xauthority');
    if (!fs.existsSync(file)) await run('runuser', ['-u', user, '--', 'xauth', '-q', '-f', file, 'add', display, '.', newCookie()], { timeoutMs: 8000 });
    return file;
  }
  // Xvfb đang chạy KHÔNG có -auth (bản cũ) thì tắt hẳn (cùng trình quản lý cửa sổ, VNC) để dựng lại có khóa. Chrome trong đó tự mở lại; đăng nhập giữ nguyên trong hồ sơ.
  async function dropUnlockedXvfb(user) {
    const xv = (await listProcs({ user })).filter((p) => /(^|\/)Xvfb( |$)/.test(p.cmd));
    if (!xv.length || xv.some((p) => /\s-auth\s/.test(p.cmd + ' '))) return false;
    for (const name of ['Xvfb', 'xfwm4', 'x11vnc']) await run('pkill', ['-KILL', '-x', name, '-u', user], { timeoutMs: 8000 });
    return true;
  }

  async function ensureSlot(key) {
    key = String(key);
    if (!/^\d{3,15}$/.test(key)) throw new Error('Mã màn hình riêng không hợp lệ.');
    const map = loadSlots(); let n = Number(map[key]) || 0;
    if (!n) {
      const used = new Set(Object.values(map).map(Number));
      for (let i = 1; i <= VD.max && !n; i++) if (!used.has(i)) n = i;
      if (!n) throw new Error('Đã đủ ' + VD.max + ' màn hình riêng trên máy này. Chủ máy cần gỡ bớt (lệnh vdlist/vddrop) hoặc tăng giới hạn.');
      fs.mkdirSync(VD.dir, { recursive: true }); map[key] = n; fs.writeFileSync(slotFile(), JSON.stringify(map, null, 1), { mode: 0o600 });
    }
    const p = slotParts(n);
    let uid = await uidOf(p.user);
    if (!uid) {
      fs.mkdirSync(VD.dir, { recursive: true });
      const r = await run('useradd', ['--system', '--create-home', '--home-dir', p.home, '--shell', '/usr/sbin/nologin', '--user-group', p.user], { timeoutMs: 20000 });
      if (r.code !== 0) throw new Error('Không tạo được tài khoản màn hình riêng: ' + String(r.err || r.out).trim().slice(0, 160));
      uid = await uidOf(p.user);
    }
    fs.mkdirSync(VD.runDir, { recursive: true, mode: 0o755 }); try { fs.chmodSync(VD.runDir, 0o755); } catch (e) { /* bỏ */ }      // thư mục cha phải đi qua được (recursive+mode 700 từng làm tài khoản của bot không vào được thư mục con của chính nó)
    fs.mkdirSync(p.runDir, { recursive: true, mode: 0o700 });
    await run('chown', [p.user + ':' + p.user, p.runDir], { timeoutMs: 5000 }); await run('chmod', ['700', p.runDir], { timeoutMs: 5000 });
    const sock = path.join(VD.sockDir, 'X' + (VD.base + n));
    const xauth = await ensureCookie(p.user, p.runDir, p.display);
    await dropUnlockedXvfb(p.user);
    if (!(await alive(p.user, 'Xvfb'))) {
      for (const f of [sock, path.join(VD.lockDir, '.X' + (VD.base + n) + '-lock')]) { try { fs.rmSync(f, { force: true }); } catch (e) { /* chưa có */ } }   // ổ khóa/ổ cắm mồ côi của lần chạy trước
      detach('runuser', ['-u', p.user, '--', 'Xvfb', p.display, '-screen', '0', VD.geometry, '-s', '0', '-dpms', '-nolisten', 'tcp', '-auth', xauth], process.env);
      for (let t = 0; t < VD.waitMs && !fs.existsSync(sock); t += 200) await sleepMs(200);
      if (!fs.existsSync(sock)) throw new Error('Màn hình ảo ' + p.display + ' không khởi động được (Xvfb).');
    }
    if (!(await alive(p.user, 'xfwm4'))) {
      detach('runuser', ['-u', p.user, '--', 'env', 'DISPLAY=' + p.display, 'XAUTHORITY=' + xauth, 'HOME=' + p.home, 'XDG_RUNTIME_DIR=' + p.runDir, 'xfwm4', '--compositor=off'], process.env);
      await sleepMs(o.wmWaitMs === undefined ? 600 : o.wmWaitMs);
    }
    return { virtual: true, slot: key, n, id: 'v' + n, uid, user: p.user, display: p.display, home: p.home, runDir: p.runDir, active: true, xauth };
  }
  // ---------- MÀN HÌNH RIÊNG CỦA TỪNG BOT PHỤ (a1, a2…) ----------
  // Mỗi bot phụ có MỘT màn hình ảo riêng (Xvfb :70+N chạy bằng chính tài khoản agentos-aN + xfwm4). Chrome, Zalo, mọi thao tác chuột/phím của bot chỉ nằm trong màn hình này nên không thể
  // chạm vào cửa sổ của chủ máy hay của bot khác (lỗi thực tế 08/12: bot nhắn nhầm bằng Chrome đăng nhập Zalo của chủ máy). Chủ máy xem/điều khiển bằng VNC (lệnh agentvnc) từ trang Cài đặt.
  const AS = Object.assign({ base: 70, vncBase: 5970 }, o.agentScreen || {});
  const agentNum = (id) => Number(String(id).slice(1));
  async function ensureAgentScreen(id) {
    id = String(id); if (!AGENT_RE.test(id)) throw new Error('Mã bot không hợp lệ.');
    const n = agentNum(id); if (n < 1 || n > 99) throw new Error('Mã bot ngoài phạm vi.');
    const user = 'agentos-' + id, display = ':' + (AS.base + n), home = '/var/lib/agentos-agents/' + id, runDir = path.join(VD.runDir, 'agent-' + id);
    const uid = await uidOf(user); if (!uid) throw new Error('Bot ' + id + ' chưa tồn tại.');
    fs.mkdirSync(VD.runDir, { recursive: true, mode: 0o755 }); try { fs.chmodSync(VD.runDir, 0o755); } catch (e) { /* bỏ */ }      // thư mục cha phải đi qua được (recursive+mode 700 từng làm tài khoản của bot không vào được thư mục con của chính nó)
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    await run('chown', [user + ':' + user, runDir], { timeoutMs: 5000 }); await run('chmod', ['700', runDir], { timeoutMs: 5000 });
    const sock = path.join(VD.sockDir, 'X' + (AS.base + n));
    const xauth = await ensureCookie(user, runDir, display);
    await dropUnlockedXvfb(user);
    if (!(await alive(user, 'Xvfb'))) {
      for (const f of [sock, path.join(VD.lockDir, '.X' + (AS.base + n) + '-lock')]) { try { fs.rmSync(f, { force: true }); } catch (e) { /* chưa có */ } }
      detach('runuser', ['-u', user, '--', 'Xvfb', display, '-screen', '0', VD.geometry, '-s', '0', '-dpms', '-nolisten', 'tcp', '-auth', xauth], process.env);
      for (let t = 0; t < VD.waitMs && !fs.existsSync(sock); t += 200) await sleepMs(200);
      if (!fs.existsSync(sock)) throw new Error('Màn hình riêng của bot ' + id + ' (' + display + ') không khởi động được.');
    }
    if (!(await alive(user, 'xfwm4'))) {
      // Chạy trong phiên dbus riêng (xfwm4 cần dbus; tài khoản hệ thống của bot không có phiên người dùng) và ghi lỗi ra tệp để chẩn đoán.
      const script = '{ if command -v dbus-run-session >/dev/null 2>&1; then exec dbus-run-session -- xfwm4 --compositor=off; else exec xfwm4 --compositor=off; fi; } >>"$XDG_RUNTIME_DIR/xfwm4.log" 2>&1';
      detach('runuser', ['-u', user, '--', 'env', 'DISPLAY=' + display, 'XAUTHORITY=' + xauth, 'HOME=' + home, 'XDG_RUNTIME_DIR=' + runDir, 'sh', '-c', script], process.env);
      await sleepMs(o.wmWaitMs === undefined ? 900 : o.wmWaitMs);
    }
    // Tắt bảo vệ màn hình (mặc định X tự làm ĐEN màn hình sau 10 phút không có chuột/phím — vô ích với màn hình ảo, chỉ làm anh tưởng bot chết). Màn hình mới đã có '-s 0'; dòng này lo cho màn hình đang chạy.
    await run('runuser', ['-u', user, '--', 'env', 'DISPLAY=' + display, 'XAUTHORITY=' + xauth, 'xset', 's', 'off', 's', 'noblank', '-dpms'], { timeoutMs: 5000 })   // -dpms: tắt cả chế độ tiết kiệm điện (bot báo 'màn hình lại tắt' 30/12).catch(() => null);
    await limitChrome(user).catch(() => 0);
    return { virtual: true, slot: 'agent-' + id, n, id: 'g' + n, uid, user, display, home, runDir, active: true, xauth, agent: id };
  }
  const xenv = (s) => Object.assign({}, process.env, { DISPLAY: s.display }, s.xauth ? { XAUTHORITY: s.xauth } : {});
  const vEnv = (s) => ['DISPLAY=' + s.display, ...(s.xauth ? ['XAUTHORITY=' + s.xauth] : []), 'HOME=' + s.home, 'XDG_RUNTIME_DIR=' + s.runDir];
  // Chạy công cụ X (xdotool, scrot, xset) trên màn hình của phiên s: màn hình thật dùng môi trường người ngồi máy; màn hình ảo chạy bằng tài khoản riêng của slot.
  async function xrun(s, cmd, args, opts) {
    opts = opts || {};
    if (!s.virtual) return run(cmd, args, Object.assign({}, opts, { env: xenv(s) }));
    const wrap = (c, a) => run('runuser', ['-u', s.user, '--', 'env', ...vEnv(s), c, ...a], opts);
    if (cmd === 'scrot') {                                         // tài khoản slot không ghi được vào thư mục ảnh của deskd: chụp vào thư mục riêng rồi chép ra
      const i = args.indexOf('-o'), dest = args[i + 1], tmp = path.join(s.home, 'shot-' + now() + '.png');
      const r = await wrap('scrot', ['-o', tmp]);
      try { if (r.code === 0 && fs.existsSync(tmp)) fs.copyFileSync(tmp, dest); } finally { try { fs.rmSync(tmp, { force: true }); } catch (e) { /* bỏ qua */ } }
      return r;
    }
    return wrap(cmd, args);
  }
  const userArgs = (s, argv, extra) => s.virtual ? ['-u', s.user, '--', 'env', ...vEnv(s), ...(extra || []), ...argv] : ['-u', s.user, '--', 'env', 'DISPLAY=' + s.display, ...(s.xauth ? ['XAUTHORITY=' + s.xauth] : []),
    'XDG_RUNTIME_DIR=/run/user/' + s.uid, 'DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/' + s.uid + '/bus', 'HOME=' + s.home, ...(extra || []), ...argv];
  // Biến môi trường của phiên LightDM (light-locker cần XDG_SESSION_PATH...). Lấy từ tiến trình xfce4-session đang chạy của người dùng.
  async function sessionEnv(s) {
    try {
      const p = (await listProcs(s)).find((x) => /(^|\/)xfce4-session( |$)/.test(x.cmd));
      if (!p) return [];
      return fs.readFileSync('/proc/' + p.pid + '/environ', 'utf8').split('\0').filter((l) => /^(XDG_SESSION_PATH|XDG_SESSION_ID|XDG_SEAT|XDG_SEAT_PATH|XDG_VTNR|XDG_SESSION_CLASS|XDG_SESSION_TYPE|XDG_SESSION_DESKTOP|XDG_CURRENT_DESKTOP)=/.test(l));
    } catch (e) { return []; }
  }

  const fail = (msg) => ({ ok: false, error: msg });
  // Màn hình đang khóa / đang ở màn hình đăng nhập: phiên người dùng không "Active", màn hình hiện ra là màn hình đăng nhập nên ảnh chụp ra đen
  // và bấm/gõ phím sẽ rơi vào khoảng không. Báo rõ thay vì làm bừa.
  const LOCKED = 'Màn hình máy đang khóa (hoặc đang ở màn hình đăng nhập). Người ngồi máy cần mở khóa bằng mật khẩu.';
  const live = (s) => s.active !== false;

  async function listProcs(s) {
    const r = await run('ps', ['-u', s.user, '-o', 'pid=,args='], { timeoutMs: 8000 });
    return String(r.out).split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), cmd: l.slice(i + 1) }; });
  }

  // MỖI MÀN HÌNH RIÊNG CỦA BOT CHỈ CÓ MỘT CHROME: Chrome chính = tiến trình chrome không có --type=. Nếu có nhiều hơn một hồ sơ (--user-data-dir) thì giữ Chrome của bot (có --remote-debugging-port, do bộ điều phối mở), đóng các Chrome còn lại.
  async function limitChrome(user) {
    const procs = await listProcs({ user });
    const mains = procs.filter((p) => /(^|[/])(chrome|google-chrome|google-chrome-stable|chromium)$/.test(p.cmd.split(' ')[0]) && !/--type=/.test(p.cmd));
    const profOf = (c) => { const m = /--user-data-dir=(\S+)/.exec(c); return m ? m[1] : ''; };
    const groups = new Map(); for (const p of mains) { const k = profOf(p.cmd); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
    if (groups.size <= 1) return 0;
    // Ưu tiên giữ đúng hồ sơ chính của bot (…/data/browser-profile: Chrome đăng nhập Zalo/Facebook của bot) — trước đây giữ "Chrome đầu tiên có cổng gỡ lỗi", có thể giữ nhầm Chrome phụ và đóng Chrome Zalo
    const mainProf = /^agentos-(a\d{1,3})$/.test(user) ? '/var/lib/agentos-agents/' + user.slice(8) + '/data/browser-profile' : '';
    const keys = [...groups.keys()]; let keep = mainProf && groups.has(mainProf) ? mainProf : keys.find((k) => groups.get(k).some((p) => /--remote-debugging-port=/.test(p.cmd)));
    if (keep === undefined) keep = keys.sort((a, b) => Math.min(...groups.get(a).map((p) => p.pid)) - Math.min(...groups.get(b).map((p) => p.pid)))[0];
    const kill = []; for (const k of keys) if (k !== keep) for (const p of groups.get(k)) kill.push(String(p.pid));
    if (kill.length) await run('kill', ['-TERM', ...kill], { timeoutMs: 8000 });
    return kill.length;
  }
  // Quét mọi màn hình riêng của bot đang chạy (gọi định kỳ từ deskd)
  async function sweepChrome() {
    let n = 0; let ids = []; try { ids = fs.readdirSync('/var/lib/agentos-agents').filter((x) => AGENT_RE.test(x)); } catch (e) { /* chưa có bot phụ */ }
    for (const id of ids) { if (await alive('agentos-' + id, 'Xvfb').catch(() => false)) n += await limitChrome('agentos-' + id).catch(() => 0); }
    return n;
  }
  const cmds = {
    async who() { const s = await session(); return s ? { ok: true, user: s.user, display: s.display, locked: !live(s), ...(s.virtual ? { virtual: true } : {}) } : fail('Không có ai đang đăng nhập màn hình chính.'); },

    async screenshot() {
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính (máy ở màn hình đăng nhập hoặc chưa ai vào).');
      if (!live(s)) return fail(LOCKED);
      fs.mkdirSync(outDir, { recursive: true });
      const file = path.join(outDir, 'manhinh-' + now() + '.png');
      const r = await xrun(s, 'scrot', ['-o', file], { timeoutMs: 15000 });
      if (r.code !== 0 || !fs.existsSync(file)) return fail('Không chụp được màn hình: ' + String(r.err || r.out).trim().slice(0, 200));
      try { fs.chmodSync(file, 0o644); if (o.chownTo) fs.chownSync(file, ...o.chownTo); } catch (e) { /* thử nghiệm không có quyền chown */ }
      return { ok: true, file };
    },

    async windows() {
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      const r = await xrun(s, 'xdotool', ['search', '--onlyvisible', '--name', '.'], {  });
      const names = [];
      for (const id of String(r.out).split('\n').filter((x) => /^\d+$/.test(x)).slice(0, 40)) {
        const n = await xrun(s, 'xdotool', ['getwindowname', id], { timeoutMs: 4000 });
        const t = String(n.out).trim(); if (t) names.push(t);
      }
      return { ok: true, windows: [...new Set(names)] };
    },

    // Cho tài khoản của bot (bot chính hoặc bot phụ) vẽ cửa sổ Chrome lên màn hình thật của người ngồi máy; trả tên màn hình để bot mở Chrome của nó ở đó.
    async grantscreen(req) {
      const user = req.agent !== undefined && req.agent !== null && AGENT_RE.test(String(req.agent)) ? 'agentos-' + req.agent : 'agentos';
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (s.virtual) return { ok: true, display: s.display, user, ...(s.xauth ? { xauth: s.xauth } : {}) };
      if (!live(s)) return fail(LOCKED);
      await run('runuser', userArgs(s, ['xhost', '+SI:localuser:' + user]), { timeoutMs: 8000 });
      return { ok: true, display: s.display, user };
    },

    async open(req) {
      const app = appFor(String(req.app || '').toLowerCase(), req.agent);
      if (!app) return fail('Ứng dụng không có trong danh sách. Dùng: ' + Object.keys(APPS).join(', '));
      // CHROME PHẢI THUỘC VỀ MỘT BOT: Chrome trần của chủ máy (chrome, zalocanhan) không mở được qua bot; Chrome của bot (fbbot/webbot/zalo) chỉ mở khi bot đó TỒN TẠI (bot chính luôn có; bot phụ phải đã được tạo).
      const keyReq = String(req.app || '').toLowerCase();
      if (keyReq === 'chrome' || keyReq === 'zalocanhan') return fail('Chrome mở ra phải thuộc về một bot. Dùng /mo zalo, /mo webbot hoặc /mo fbbot (mở Chrome của bot). Muốn thêm bot mới: Cài đặt → Bot.');
      if (req.agent !== undefined && req.agent !== null && AGENT_RE.test(String(req.agent)) && /^(fbbot|webbot|zalo)$/.test(keyReq) && !agentExists(String(req.agent))) return fail('Bot ' + req.agent + ' chưa tồn tại nên không mở được Chrome. Hãy tạo bot trước (Cài đặt → Bot).');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      // ZALO: nếu trên màn hình ĐÃ có cửa sổ Zalo Web đang đăng nhập (tiêu đề "Zalo - <Tên>") thì đưa nó lên trước, KHÔNG mở thêm Chrome khác (Zalo chỉ cho một phiên, mở thêm sẽ đòi quét QR lại).
      if (String(req.app || '').toLowerCase() === 'zalo' && live(s)) {
        const f = await xrun(s, 'xdotool', ['search', '--onlyvisible', '--name', '^Zalo - '], { timeoutMs: 8000 });
        const id = String(f.out).split('\n').filter((x) => /^\d+$/.test(x))[0];
        if (id) {
          const nm = await xrun(s, 'xdotool', ['getwindowname', id], { timeoutMs: 5000 });
          const a = await xrun(s, 'xdotool', ['windowactivate', '--sync', id], { timeoutMs: 8000 });
          if (a.code === 0) return { ok: true, app: app.label, already: true, window: String(nm.out).trim().replace(/ - Google Chrome$/, '') };
        }
      }
      if (req.existing) return { ok: false, error: 'Chưa có cửa sổ Zalo nào đang đăng nhập trên màn hình.', none: true };
      if (app.runAs && !s.virtual) {
        // Ứng dụng phải chạy bằng người dùng KHÁC người ngồi máy (vd. trình duyệt của bot dùng hồ sơ thuộc `agentos`, quyền 700): cho người đó vẽ lên màn hình của người ngồi máy
        // (xhost chỉ cho đúng tài khoản cục bộ đó, gỡ khi đóng ứng dụng) rồi chạy bằng chính người đó.
        await run('runuser', userArgs(s, ['xhost', '+SI:localuser:' + app.runAs]), { timeoutMs: 8000 });
        const home = (() => { try { return require('child_process').execFileSync('getent', ['passwd', app.runAs], { encoding: 'utf8' }).split(':')[5] || ''; } catch (e) { return ''; } })() || '/var/lib/' + app.runAs;
        const pidx = detach('runuser', ['-u', app.runAs, '--', 'env', 'DISPLAY=' + s.display, 'HOME=' + home, ...app.argv], process.env);
        return { ok: true, app: app.label, pid: pidx };
      }
      // Màn hình riêng: hồ sơ Chrome của tài khoản slot còn trống nên bỏ hộp thoại "điều khoản/trình duyệt mặc định" lần đầu
      const argv = s.virtual && /google-chrome/.test(app.argv[0]) ? [...app.argv, '--no-first-run', '--no-default-browser-check'] : app.argv;
      const pid = detach('runuser', userArgs(s, argv), process.env);
      return { ok: true, app: app.label, pid };
    },

    // Mở RustDesk và nối thẳng tới một máy khác bằng ID + mật khẩu đã lưu (kho mật khẩu của máy này gửi tới, không qua AI).
    // Mật khẩu nằm trên dòng lệnh của tiến trình RustDesk trong lúc chạy (chỉ tài khoản trên máy này thấy), không ghi tệp/nhật ký.
    async rdconnect(req) {
      const id = String(req.id || '');
      if (!/^[A-Za-z0-9._@:-]{4,64}$/.test(id)) return fail('ID RustDesk không hợp lệ.');
      const pw = String(req.password || '');
      if (!pw || pw.length > 128 || /[\x00-\x1f]/.test(pw) || pw.startsWith('-')) return fail('Mật khẩu không hợp lệ.');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return fail(LOCKED);
      const pid = detach('runuser', userArgs(s, ['/usr/bin/rustdesk', '--connect', id, '--password', pw]), process.env);
      return { ok: true, app: 'RustDesk', pid };
    },

    async close(req) {
      const key = String(req.app || '').toLowerCase(); const app = appFor(key, req.agent);
      if (!app) return fail('Ứng dụng không có trong danh sách. Dùng: ' + Object.keys(APPS).join(', '));
      if (!app.match) return fail(app.label + ' chạy trong cửa sổ dòng lệnh, hãy tự đóng cửa sổ đó.');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      const hit = (await listProcs(app.runAs && !s.virtual ? { user: app.runAs } : s)).filter((p) => app.match(p.cmd));
      if (app.runAs && !s.virtual) await run('runuser', userArgs(s, ['xhost', '-SI:localuser:' + app.runAs]), { timeoutMs: 8000 }).catch(() => {});   // thu hồi quyền vẽ lên màn hình
      if (!hit.length) return { ok: true, app: app.label, closed: 0 };
      await run('kill', ['-TERM', ...hit.map((p) => String(p.pid))], { timeoutMs: 8000 });
      return { ok: true, app: app.label, closed: hit.length };
    },

    async click(req) {
      const x = Math.round(Number(req.x)), y = Math.round(Number(req.y));
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 20000 || y > 20000) return fail('Toạ độ không hợp lệ');
      const b = String(req.button || 1); if (!/^[1-5]$/.test(b)) return fail('Nút chuột không hợp lệ (1-5)');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return fail(LOCKED);
      const args = ['mousemove', String(x), String(y), 'click'].concat(req.double ? ['--repeat', '2', '--delay', '80'] : [], [b]);
      const r = await xrun(s, 'xdotool', args, {  });
      return r.code === 0 ? { ok: true } : fail(String(r.err).trim().slice(0, 200));
    },

    // Kích thước màn hình, cửa sổ đang chọn, vị trí chuột: để biết toạ độ trong ảnh chụp khớp với màn hình thật
    async info() {
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return fail(LOCKED);
      const g = await xrun(s, 'xdotool', ['getdisplaygeometry'], { timeoutMs: 5000 });
      const w = await xrun(s, 'xdotool', ['getactivewindow', 'getwindowname'], { timeoutMs: 5000 });
      const m = String(g.out).trim().split(/\s+/).map(Number);
      // Chủ của cửa sổ đang chọn (tài khoản hệ thống chạy tiến trình đó): để chặn bot thao tác nhầm cửa sổ Chrome của người khác (VD Chrome của chủ máy đăng nhập Zalo khác)
      let owner = null;
      try {
        const p = await xrun(s, 'xdotool', ['getactivewindow', 'getwindowpid'], { timeoutMs: 5000 });
        const pid = String(p.out).trim();
        if (/^\d+$/.test(pid)) { const u = await run('ps', ['-o', 'user=', '-p', pid], { timeoutMs: 5000 }); const name = String(u.out).trim(); if (name) owner = name; }
      } catch (e) { /* không biết chủ thì để null */ }
      return { ok: true, width: m[0] || null, height: m[1] || null, active: String(w.out).trim() || null, owner };
    },

    // Đưa cửa sổ có tên chứa <name> lên trước (nhận bàn phím)
    async focus(req) {
      const name = String(req.name || '').trim();
      if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name)) return fail('Tên cửa sổ phải dài 1-80 ký tự');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return fail(LOCKED);
      const f = await xrun(s, 'xdotool', ['search', '--onlyvisible', '--name', name], { timeoutMs: 8000 });
      const id = String(f.out).split('\n').filter((x) => /^\d+$/.test(x))[0];
      if (!id) return fail('Không thấy cửa sổ nào có tên chứa "' + name + '". Gõ /cuaso để xem danh sách.');
      const a = await xrun(s, 'xdotool', ['windowactivate', '--sync', id], { timeoutMs: 8000 });
      return a.code === 0 ? { ok: true } : fail('Không đưa được cửa sổ lên trước: ' + String(a.err).trim().slice(0, 150));
    },

    // Tìm chữ trên màn hình (OCR tesseract) -> toạ độ để bấm đúng nút/ô theo tên, không phải đoán toạ độ từ ảnh
    async findtext(req) {
      const text = String(req.text || '').trim();
      if (!text || text.length > 80) return fail('Chữ cần tìm phải dài 1-80 ký tự');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return fail(LOCKED);
      fs.mkdirSync(outDir, { recursive: true });
      const file = path.join(outDir, 'ocr-' + now() + '.png');
      const sc = await xrun(s, 'scrot', ['-o', file], { timeoutMs: 15000 });
      if (sc.code !== 0) return fail('Không chụp được màn hình: ' + String(sc.err || sc.out).trim().slice(0, 150));
      const oc = await run('tesseract', [file, 'stdout', '-l', 'vie+eng', '--psm', '11', 'tsv'], { timeoutMs: 60000 });
      if (oc.code !== 0) { try { fs.rmSync(file, { force: true }); } catch (e) { /* bỏ qua */ } return fail('Không đọc được chữ trên màn hình (tesseract): ' + String(oc.err).trim().slice(0, 150)); }
      let matches = ocrFind(oc.out, text);
      // Đo trên màn hình thật: chế độ rải rác (--psm 11) bỏ sót nút chữ trắng trên nền xanh ("Tiếp theo"), nhưng chế độ khối (--psm 6) đọc được.
      // Không thấy thì thử lần lượt: khối trên ảnh gốc, rồi khối trên ảnh ĐẢO MÀU (chữ sáng trên nền tối rất phổ biến).
      const ocr = async (img, psm) => { const r = await run('tesseract', [img, 'stdout', '-l', 'vie+eng', '--psm', psm, 'tsv'], { timeoutMs: 60000 }); return r.code === 0 ? ocrFind(r.out, text) : []; };
      if (!matches.length) matches = await ocr(file, '6');
      if (!matches.length) {
        const neg = file.replace(/\.png$/, '-dao.png');
        const cv = await run('convert', [file, '-negate', neg], { timeoutMs: 20000 });
        if (cv.code === 0) matches = await ocr(neg, '6');
        try { fs.rmSync(neg, { force: true }); } catch (e) { /* bỏ qua */ }
      }
      try { fs.rmSync(file, { force: true }); } catch (e) { /* bỏ qua */ }
      return { ok: true, matches };
    },

    // Bấm vào chữ tìm thấy (lần thứ n, mặc định 1)
    async clicktext(req) {
      const r = await cmds.findtext(req); if (!r.ok) return r;
      if (!r.matches.length) return fail('Không thấy chữ "' + req.text + '" trên màn hình.');
      const n = Math.max(1, Math.round(Number(req.nth) || 1));
      const m = r.matches[n - 1]; if (!m) return fail('Chỉ thấy ' + r.matches.length + ' chỗ có chữ "' + req.text + '", không có chỗ thứ ' + n + '.');
      const c = await cmds.click({ x: m.cx, y: m.cy, button: req.button || 1, double: !!req.double });
      return c.ok ? { ok: true, x: m.cx, y: m.cy, text: m.text, found: r.matches.length } : c;
    },

    // Đọc chữ đang ở bộ nhớ tạm của màn hình chính (để chuyển sang điện thoại)
    async clipget() {
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      const r = await xrun(s, 'xclip', ['-selection', 'clipboard', '-o'], { timeoutMs: 5000 });
      if (r.code !== 0) return { ok: true, text: '' };                      // bộ nhớ tạm trống cũng trả về mã lỗi
      return { ok: true, text: String(r.out).slice(0, 20000) };
    },

    // Mở khóa màn hình qua systemd-logind (không cần mật khẩu, deskd chạy bằng root); phụ thuộc bộ khóa có nghe tín hiệu Unlock.
    async unlock() {
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính (máy ở màn hình đăng nhập: cần nhập mật khẩu trực tiếp).');
      if (live(s)) return { ok: true, already: true };
      const r = await run('loginctl', ['unlock-sessions'], { timeoutMs: 8000 });
      if (r.code !== 0) return fail('Không mở khóa được: ' + String(r.err).trim().slice(0, 150));
      await new Promise((x) => setTimeout(x, 1200));
      const s2 = await session();
      return s2 && live(s2) ? { ok: true } : fail('Đã gửi lệnh mở khóa nhưng màn hình vẫn khóa (bộ khóa không nghe lệnh). Nhập mật khẩu trực tiếp trên máy.');
    },

    // Rê chuột tới một điểm (không bấm): mở menu rê chuột, xem gợi ý...
    async move(req) {
      const p = point(req.x, req.y); if (!p) return fail('Toạ độ không hợp lệ');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return fail(LOCKED);
      const r = await xrun(s, 'xdotool', ['mousemove', String(p.x), String(p.y)], {  });
      return r.code === 0 ? { ok: true } : fail(String(r.err).trim().slice(0, 200));
    },

    // Kéo thả: nhấn giữ nút chuột ở (x,y), kéo tới (x2,y2) rồi thả.
    async drag(req) {
      const a = point(req.x, req.y), b = point(req.x2, req.y2); if (!a || !b) return fail('Toạ độ không hợp lệ');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return fail(LOCKED);
      const args = ['mousemove', String(a.x), String(a.y), 'mousedown', '1', 'sleep', '0.15', 'mousemove_relative', '--', '1', '1',
        'sleep', '0.1', 'mousemove', String(b.x), String(b.y), 'sleep', '0.15', 'mouseup', '1'];
      const r = await xrun(s, 'xdotool', args, { timeoutMs: 20000 });
      return r.code === 0 ? { ok: true } : fail(String(r.err).trim().slice(0, 200));
    },

    // Cuộn chuột: hướng up|down|left|right, số nấc 1-50; có x,y thì rê chuột tới đó trước.
    async scroll(req) {
      const dir = String(req.dir || 'down').toLowerCase();
      const btn = { up: '4', down: '5', left: '6', right: '7' }[dir]; if (!btn) return fail('Hướng cuộn: up, down, left, right');
      const n = Math.round(Number(req.amount === undefined ? 5 : req.amount)); if (!Number.isFinite(n) || n < 1 || n > 50) return fail('Số nấc cuộn phải từ 1 đến 50');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return fail(LOCKED);
      const args = [];
      if (req.x !== undefined && req.y !== undefined) { const p = point(req.x, req.y); if (!p) return fail('Toạ độ không hợp lệ'); args.push('mousemove', String(p.x), String(p.y)); }
      args.push('click', '--repeat', String(n), '--delay', '30', btn);
      const r = await xrun(s, 'xdotool', args, {  });
      return r.code === 0 ? { ok: true } : fail(String(r.err).trim().slice(0, 200));
    },

    async type(req) {
      const text = String(req.text === undefined ? '' : req.text);
      if (!text || text.length > MAX_TYPE) return fail('Chữ cần gõ phải dài 1-' + MAX_TYPE + ' ký tự');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return fail(LOCKED);
      const r = await xrun(s, 'xdotool', ['type', '--delay', String(Math.min(250, Math.max(12, Math.round(Number(req.delay)) || 12))), '--', text], { timeoutMs: 60000 });
      return r.code === 0 ? { ok: true } : fail(String(r.err).trim().slice(0, 200));
    },

    async key(req) {
      const k = String(req.key || '');
      if (!KEY_RE.test(k)) return fail('Tên phím không hợp lệ (VD: Return, ctrl+v, alt+F4)');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return fail(LOCKED);
      const r = await xrun(s, 'xdotool', ['key', '--', ...k.split(' ').filter(Boolean)], {  });
      return r.code === 0 ? { ok: true } : fail(String(r.err).trim().slice(0, 200));
    },

    // Chép chữ vào bộ nhớ tạm của màn hình chính (để người dùng bấm Ctrl+V), VD chuẩn bị câu lệnh cho DeepSeek web.
    async clip(req) {
      const text = String(req.text === undefined ? '' : req.text);
      if (!text || text.length > 20000) return fail('Chữ cần chép phải dài 1-20000 ký tự');
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      // xclip ở lại nền giữ nội dung bộ nhớ tạm và giữ ống đầu ra mở: không chờ ống đóng (noPipes), chỉ chờ tiến trình cha thoát
      const r = await xrun(s, 'xclip', ['-selection', 'clipboard', '-i'], { input: text, timeoutMs: 8000, noPipes: true });
      return r.code === 0 ? { ok: true } : fail('Không chép được vào bộ nhớ tạm: ' + String(r.err).trim().slice(0, 200));
    },

    async lock() {
      const s = await session(); if (!s) return fail('Không có ai đang đăng nhập màn hình chính.');
      if (!live(s)) return { ok: true, already: true };
      // Máy này mặc định KHÔNG tự khóa khi nhàn rỗi (xem lệnh nolock); khóa theo yêu cầu bằng bộ khóa light-locker đang chạy sẵn trong phiên
      // (light-locker bắt buộc chạy BÊN TRONG phiên đăng nhập, không khởi động từ dịch vụ nền được: "session_id is not set").
      if (s.virtual) return fail('Màn hình riêng không có khóa màn hình.');
      const r = await run('runuser', userArgs(s, ['light-locker-command', '-l'], await sessionEnv(s)), { timeoutMs: 8000 });
      if (r.code === 0 && !/ServiceUnknown|error message from the locker/i.test(String(r.out) + String(r.err))) return { ok: true };
      return fail('Không khóa được màn hình (bộ khóa chưa chạy trong phiên). Hãy đăng xuất rồi đăng nhập lại máy một lần.');
    },

    // Giữ cho màn hình KHÔNG tự khóa/tối vì nhàn rỗi (trình bảo vệ màn hình của X làm light-locker khóa, khi đó /manhinh chụp ra ảnh đen).
    // deskd gọi lệnh này định kỳ vì xfce4-power-manager có thể đặt lại.
    async nolock() {
      const s = await session(); if (!s || !live(s)) return fail('Không có phiên đang mở.');
      await xrun(s, 'xset', ['s', 'off'], { timeoutMs: 5000 });
      await xrun(s, 'xset', ['s', 'noblank'], { timeoutMs: 5000 });
      return { ok: true };
    },

    // Màn hình ảo riêng: danh sách / đóng (tắt mọi ứng dụng + màn hình của slot, giải phóng bộ nhớ; lần sau dùng lại tự dựng lại)
    async vdlist() {
      const map = loadSlots(), out = [];
      for (const [key, n] of Object.entries(map)) { const p = slotParts(Number(n)); out.push({ slot: key, n: Number(n), user: p.user, display: p.display, running: await alive(p.user, 'Xvfb') }); }
      return { ok: true, slots: out, max: VD.max };
    },
    // Cho chủ máy xem/điều khiển màn hình riêng của bot bằng VNC (chỉ nghe 127.0.0.1; trang Cài đặt chuyển tiếp có xác thực). Trả cổng VNC.
    async agentvnc(req) {
      const id = String(req.agent || '');
      // Bot quản lý ('main') làm việc trên màn hình thật của chủ máy → VNC của phiên đang đăng nhập (cổng vncBase, riêng với VNC chủ máy tự bật)
      if (id === 'main') {
        const s = await session(); if (!s) return fail('Chưa có ai đăng nhập màn hình chính của máy.');
        const port = AS.vncBase;
        const up = (await run('pgrep', ['-u', s.user, '-f', 'x11vnc .*-rfbport ' + port + '( |$)'], { timeoutMs: 5000 })).code === 0;
        if (!up) {
          detach('runuser', userArgs(s, ['x11vnc', '-display', s.display, ...(s.xauth ? ['-auth', s.xauth] : []), '-localhost', '-nopw', '-forever', '-shared', '-noxdamage', '-rfbport', String(port)]), process.env);
          await sleepMs(o.wmWaitMs === undefined ? 800 : o.wmWaitMs);
        }
        return { ok: true, port, display: s.display, width: 1366, height: 768, wm: true, wmLog: '', main: true };
      }
      if (!AGENT_RE.test(id)) return fail('Mã bot không hợp lệ.');
      const s = await ensureAgentScreen(id);
      const port = AS.vncBase + s.n;
      // x11vnc của bản cũ (chưa vẽ con trỏ của bot) → tắt để bật lại đúng kiểu mới
      if ((await alive(s.user, 'x11vnc')) && (await run('pgrep', ['-u', s.user, '-f', 'x11vnc .*-cursorpos'], { timeoutMs: 5000 })).code !== 0) await run('pkill', ['-KILL', '-x', 'x11vnc', '-u', s.user], { timeoutMs: 8000 });
      if (!(await alive(s.user, 'x11vnc'))) {
        detach('runuser', ['-u', s.user, '--', 'x11vnc', '-display', s.display, ...(s.xauth ? ['-auth', s.xauth] : []), '-localhost', '-nopw', '-forever', '-shared', '-noxdamage', '-nocursorshape', '-cursorpos', '-rfbport', String(port)], process.env);   // vẽ CON TRỎ CỦA BOT vào hình: thấy chuột riêng của từng bot đang làm gì
        await sleepMs(o.wmWaitMs === undefined ? 800 : o.wmWaitMs);
      }
      const wm = await alive(s.user, 'xfwm4'); let wmLog = '';
      if (!wm) { try { wmLog = fs.readFileSync(path.join(s.runDir, 'xfwm4.log'), 'utf8').slice(-400); } catch (e) { /* chưa có */ } }
      return { ok: true, port, display: s.display, width: 1366, height: 768, wm, wmLog };
    },
    // Tắt mọi thứ trong màn hình riêng của bot (Chrome, Xvfb…); lần sau dùng lại tự dựng lại
    async agentclose(req) {
      const id = String(req.agent || '');
      if (id === 'main') { const s = await session(); if (s) await run('pkill', ['-u', s.user, '-f', 'x11vnc .*-rfbport ' + AS.vncBase + '( |$)'], { timeoutMs: 8000 }); return { ok: true, closed: true }; }
      if (!AGENT_RE.test(id)) return fail('Mã bot không hợp lệ.');
      const r = await run('pkill', ['-KILL', '-x', 'Xvfb', '-u', 'agentos-' + id], { timeoutMs: 8000 });
      await run('pkill', ['-KILL', '-x', 'x11vnc', '-u', 'agentos-' + id], { timeoutMs: 8000 });
      return { ok: true, closed: r.code === 0 };
    },
    async vdclose(req) {
      const key = String(req.slot || ''); const n = Number(loadSlots()[key]);
      if (!n) return { ok: true, closed: false };
      const p = slotParts(n);
      const r = await run('pkill', ['-KILL', '-u', p.user], { timeoutMs: 8000 });
      return { ok: true, closed: r.code === 0 };
    },

    // Khởi động lại / tắt máy sau vài giây để kịp trả lời Telegram.
    async reboot() { await run('systemd-run', ['--on-active=6', '--unit=agentos-desk-power', 'systemctl', 'reboot']); return { ok: true, after: 6 }; },
    async poweroff() { await run('systemd-run', ['--on-active=6', '--unit=agentos-desk-power', 'systemctl', 'poweroff']); return { ok: true, after: 6 }; },
  };

  return {
    apps: () => Object.keys(APPS),
    sweepChrome,
    // ctx.agent = yêu cầu đến từ Ổ CẮM RIÊNG của bot phụ đó (chỉ tài khoản agentos-<mã> nối được). DANH TÍNH LẤY TỪ Ổ CẮM, KHÔNG tin trường "agent"/"vscreen" trong yêu cầu:
    // trước đây bot nào cũng ghi agent:'a2' được (hoặc quên vscreen) là điều khiển màn hình của bot khác / màn hình thật của chủ máy.
    async handle(req, ctx) {
      if (!req || typeof req !== 'object' || typeof req.cmd !== 'string' || !Object.prototype.hasOwnProperty.call(cmds, req.cmd)) return fail('Lệnh không có');
      const bound = ctx && ctx.agent && AGENT_RE.test(String(ctx.agent)) ? String(ctx.agent) : '';
      if (bound) {
        if (['reboot', 'poweroff', 'nolock', 'lock', 'vdlist', 'vdclose', 'rdconnect'].includes(req.cmd)) return fail('Bot phụ chỉ điều khiển được màn hình riêng của chính nó; lệnh này dành cho bot quản lý.');
        if (!agentExists(bound)) return fail('Bot ' + bound + ' chưa tồn tại.');
        const r2 = Object.assign({}, req, { agent: bound, vscreen: true }); delete r2.slot;
        try { return await als.run({ slot: '', agent: bound }, () => cmds[req.cmd](r2)); } catch (e) { return fail('Lỗi: ' + e.message); }
      }
      // Ổ cắm chính (bot quản lý, trang Cài đặt): KHÔNG bao giờ vào màn hình của bot phụ, trừ xem/tắt màn hình bot (agentvnc/agentclose) cho chủ máy ở Cài đặt.
      if (req.agent != null && req.agent !== '' && !['agentvnc', 'agentclose'].includes(req.cmd)) return fail('Yêu cầu mang mã bot phụ phải đi qua ổ cắm riêng của bot đó (không dùng được ổ cắm chính).');
      const slot = req.slot == null || req.slot === '' ? '' : String(req.slot);
      if (slot && !/^\d{3,15}$/.test(slot)) return fail('Mã màn hình riêng không hợp lệ.');
      if (slot && ['reboot', 'poweroff', 'nolock', 'lock'].includes(req.cmd)) return fail('Lệnh này chỉ áp dụng cho màn hình thật của máy.');
      try { return await als.run({ slot, agent: '' }, () => cmds[req.cmd](req)); } catch (e) { return fail('Lỗi: ' + e.message); }
    },
  };
}

// CỔNG ĐIỀU KHIỂN CHROME (CDP) CỦA TỪNG BOT: bộ điều phối mở Chrome của bot ở dải cổng cố định (cdpRange) và tường lửa chỉ cho đúng tài khoản của bot đó (và root) nối vào.
// Trước đây cổng ngẫu nhiên + không chặn → bot nào cũng điều khiển được Chrome (Zalo/Facebook đã đăng nhập) của bot khác qua 127.0.0.1 (đã đo thật 13/12).
// Bot chính (agentos) = số 0, bot phụ aN = số N. PHẢI khớp orchestrator/src/browserHost.js cdpRange.
const CDP_BASE = 29000, CDP_SPAN = 20;
const cdpRange = (n) => [CDP_BASE + CDP_SPAN * n, CDP_BASE + CDP_SPAN * n + CDP_SPAN - 1];
const VNC_PORTS = [5900, 6069];         // x11vnc không mật khẩu (chỉ nghe 127.0.0.1): bot không được nối — chỉ root (trang Cài đặt chuyển tiếp) và người dùng thật
// Bộ luật nftables (bảng riêng, dựng lại nguyên khối mỗi lần): owners = [{ n, uid }], bots = mọi uid của bot (agentos, agentos-aN, agv<n>)
function guardRules(owners, bots) {
  const L = ['table inet agentos_guard', 'delete table inet agentos_guard', 'table inet agentos_guard {', ' chain out {', '  type filter hook output priority 0; policy accept;', '  oifname "lo" meta skuid 0 accept'];
  for (const w of owners) { const [a, b] = cdpRange(w.n); L.push('  oifname "lo" tcp dport ' + a + '-' + b + ' meta skuid != ' + Number(w.uid) + ' reject with tcp reset'); }
  if (bots.length) L.push('  oifname "lo" tcp dport ' + VNC_PORTS[0] + '-' + VNC_PORTS[1] + ' meta skuid { ' + [...new Set(bots.map(Number))].join(', ') + ' } reject with tcp reset');
  L.push(' }', '}');
  return L.join('\n') + '\n';
}

// Máy chủ socket: mỗi dòng là một yêu cầu JSON, trả một dòng JSON. ctx (vd { agent: 'a3' }) gắn danh tính theo Ổ CẮM — không lấy từ nội dung yêu cầu.
function serve(desk, sock, group, ctx) {
  try { fs.rmSync(sock, { force: true }); } catch (e) { /* chưa có */ }
  fs.mkdirSync(path.dirname(sock), { recursive: true });
  const srv = net.createServer((c) => {
    let buf = '';
    c.setEncoding('utf8'); c.setTimeout(120000, () => c.destroy());
    c.on('error', () => {});
    c.on('data', async (d) => {
      buf += d; if (buf.length > 100000) return c.destroy();
      const i = buf.indexOf('\n'); if (i < 0) return;
      let req; try { req = JSON.parse(buf.slice(0, i)); } catch (e) { c.end(JSON.stringify({ ok: false, error: 'JSON hỏng' }) + '\n'); return; }
      buf = '';
      c.end(JSON.stringify(await desk.handle(req, ctx)) + '\n');
    });
  });
  srv.listen(sock, () => {
    try { fs.chmodSync(sock, 0o660); } catch (e) { /* */ }
    if (group) { try { cp.execFileSync('chgrp', [group, sock]); } catch (e) { /* nhóm chưa có */ } }
  });
  return srv;
}

if (require.main === module) {
  const desk = createDesk({ chownTo: (() => { try { const id = Number(cp.execFileSync('id', ['-u', 'agentos']).toString()); const g = Number(cp.execFileSync('id', ['-g', 'agentos']).toString()); return [id, g]; } catch (e) { return null; } })() });
  const dir = path.dirname(SOCK);
  fs.mkdirSync(dir, { recursive: true });
  // Nhóm `agentos-desk` (người dùng agentos của bot quản lý + mọi người dùng agentos-aN của bot phụ): chỉ có quyền vào ổ cắm màn hình, KHÔNG có quyền vào dữ liệu của nhau. Chưa có nhóm này (máy cũ) thì dùng nhóm agentos như trước.
  const has = (kind, name) => { try { cp.execFileSync('getent', [kind, name], { stdio: 'ignore' }); return true; } catch (e) { return false; } };
  const grp = has('group', 'agentos-desk') ? 'agentos-desk' : 'agentos';
  try { cp.execFileSync('chgrp', [grp, dir]); fs.chmodSync(dir, 0o750); } catch (e) { /* */ }      // thư mục: mọi bot đi qua được để tới ổ cắm CỦA MÌNH
  // Ổ cắm chính: CHỈ nhóm agentos (bot quản lý). Bot phụ không nối được nữa → không giả danh bot khác / không vào màn hình thật được.
  serve(desk, SOCK, has('group', 'agentos') ? 'agentos' : grp);
  // Mỗi bot phụ một ổ cắm riêng desk-<mã>.sock thuộc nhóm agentos-<mã> (chỉ chính tài khoản đó nối được); danh tính lấy từ ổ cắm.
  const agentSrv = new Map();
  const agentIds = () => { try { return fs.readdirSync('/var/lib/agentos-agents').filter((x) => AGENT_RE.test(x)); } catch (e) { return []; } };
  const syncAgentSockets = () => {
    const ids = agentIds();
    for (const id of ids) {
      if (agentSrv.has(id) || !has('group', 'agentos-' + id)) continue;
      agentSrv.set(id, serve(desk, path.join(dir, 'desk-' + id + '.sock'), 'agentos-' + id, { agent: id }));
    }
    for (const [id, srv] of agentSrv) if (!ids.includes(id)) { try { srv.close(); } catch (e) { /* */ } agentSrv.delete(id); try { fs.rmSync(path.join(dir, 'desk-' + id + '.sock'), { force: true }); } catch (e) { /* */ } }
  };
  syncAgentSockets(); setInterval(syncAgentSockets, 20000).unref();
  // Tường lửa cổng Chrome/VNC của bot (xem guardRules). Dựng lại khi danh sách bot đổi.
  let lastGuard = '';
  const applyGuard = () => {
    const uid = (u) => { try { return Number(cp.execFileSync('id', ['-u', u]).toString()); } catch (e) { return NaN; } };
    const owners = [], bots = [];
    const m = uid('agentos'); if (Number.isFinite(m)) { owners.push({ n: 0, uid: m }); bots.push(m); }
    for (const id of agentIds()) { const u = uid('agentos-' + id); if (Number.isFinite(u)) { owners.push({ n: Number(id.slice(1)), uid: u }); bots.push(u); } }
    try { for (const l of fs.readFileSync('/etc/passwd', 'utf8').split('\n')) { const p = l.split(':'); if (/^agv\d+$/.test(p[0])) bots.push(Number(p[2])); } } catch (e) { /* */ }
    const rules = guardRules(owners, bots);
    if (rules === lastGuard) return;
    try { cp.execFileSync('nft', ['-f', '-'], { input: rules, stdio: ['pipe', 'ignore', 'pipe'] }); lastGuard = rules; console.log('tường lửa cổng Chrome/VNC của bot: đã áp (' + owners.length + ' bot)'); } catch (e) { console.error('không áp được tường lửa cổng Chrome/VNC: ' + String(e.stderr || e.message).slice(0, 200)); }
  };
  applyGuard(); setInterval(applyGuard, 60000).unref();
  // Không để màn hình tự khóa khi nhàn rỗi (mỗi phút, tốn rất ít)
  setInterval(() => { desk.handle({ cmd: 'nolock' }).catch(() => {}); }, 60000).unref();
  setTimeout(() => { desk.handle({ cmd: 'nolock' }).catch(() => {}); }, 5000).unref();
  // Mỗi màn hình riêng của bot chỉ một Chrome: 20 giây quét một lần, đóng Chrome thừa
  setInterval(() => { desk.sweepChrome().catch(() => {}); }, 20000).unref();
  // Dọn ảnh chụp cũ (>10 phút)
  setInterval(() => { try { for (const f of fs.readdirSync(dir)) if (/^manhinh-\d+\.png$/.test(f) && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 600000) fs.rmSync(path.join(dir, f), { force: true }); } catch (e) { /* */ } }, 120000).unref();
  console.log('deskd nghe ở ' + SOCK);
}

module.exports = { createDesk, serve, APPS, appFor, ocrFind, fold, guardRules, cdpRange };
