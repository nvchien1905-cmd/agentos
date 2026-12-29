'use strict';
const fs = require('fs');
const path = require('path');
const net = require('net');
const http = require('http');
const cp = require('child_process');

// CHROME DÙNG CHUNG CHO AI. Bộ điều phối giữ MỘT Chrome sống lâu cho mỗi "danh tính":
//   "admin"        = Chrome của chủ máy (hồ sơ browser-profile, đã đăng nhập sẵn các trang chủ máy cần) — mọi cuộc trò chuyện của chủ máy dùng chung Chrome này
//   "id-<chat>"    = Chrome riêng của từng ID Telegram thường (hồ sơ riêng, KHÔNG thấy đăng nhập của chủ máy)
// Mỗi AI nối vào Chrome của danh tính mình qua CDP (cổng 127.0.0.1 ngẫu nhiên) bằng browser-mcp.js và chỉ điều khiển TAB do chính nó mở, nên nhiều cuộc trò chuyện chạy song song mà không đè lên nhau.
// Chrome chạy ngoài hộp cô lập của AI (do bộ điều phối khởi động), nên AI không đọc được tệp hồ sơ (cookie) — chỉ điều khiển qua CDP.
const probeDefault = (port, timeoutMs) => new Promise((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/json/version', timeout: timeoutMs || 1500 }, (r) => { r.resume(); resolve(r.statusCode === 200); });
  req.on('timeout', () => { req.destroy(); resolve(false); }); req.on('error', () => resolve(false));
});
const listDefault = (port) => new Promise((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/json/list', timeout: 2000 }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { resolve([]); } }); });
  req.on('timeout', () => { req.destroy(); resolve([]); }); req.on('error', () => resolve([]));
});
const closeDefault = (port, id) => new Promise((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/json/close/' + encodeURIComponent(id), timeout: 2000 }, (r) => { r.resume(); resolve(r.statusCode === 200); });
  req.on('timeout', () => { req.destroy(); resolve(false); }); req.on('error', () => resolve(false));
});
const httpDefault = (method, port, path) => new Promise((resolve) => {
  const req = http.request({ host: '127.0.0.1', port, path, method, timeout: 4000 }, (r) => { let b = ''; r.on('data', (x) => { b += x; }); r.on('end', () => resolve({ status: r.statusCode, body: b })); });
  req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: '' }); }); req.on('error', () => resolve({ status: 0, body: '' })); req.end();
});
const freePortDefault = () => new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const portFreeDefault = (port) => new Promise((resolve) => { const s = net.createServer(); s.on('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
// DẢI CỔNG CDP CỐ ĐỊNH của từng bot (bot quản lý = 0, bot phụ aN = N): deskd chặn bằng tường lửa để CHỈ tài khoản của bot đó nối được. PHẢI khớp desk/server.js cdpRange.
const CDP_BASE = 29000, CDP_SPAN = 20;
const cdpRange = (agentId) => { const n = /^a\d{1,3}$/.test(String(agentId || '')) ? Number(String(agentId).slice(1)) : 0; return [CDP_BASE + CDP_SPAN * n, CDP_BASE + CDP_SPAN * n + CDP_SPAN - 1]; };
// Chrome đang nghe ở cổng này có ĐÚNG là Chrome của bot này không (cùng tài khoản hệ thống, đúng hồ sơ)? Chrome chết, cổng bị Chrome của bot khác chiếm
// thì trước đây bot vẫn "dùng lại" cổng đó → điều khiển nhầm Chrome (Zalo) của bot khác. Đọc /proc (ai cũng đọc được dòng lệnh; uid ở /proc/<pid>/status).
function ownsDefault(port, profile) {
  if (process.platform !== 'linux') return true;
  const me = typeof process.getuid === 'function' ? process.getuid() : -1;
  let pids = []; try { pids = fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x)); } catch (e) { return true; }
  for (const pid of pids) {
    let cmd = ''; try { cmd = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0').join(' '); } catch (e) { continue; }
    if (!cmd.includes('--remote-debugging-port=' + port + ' ') && !cmd.endsWith('--remote-debugging-port=' + port)) continue;
    if (/--type=/.test(cmd)) continue;
    let uid = -2; try { const m = /^Uid:\s+(\d+)/m.exec(fs.readFileSync('/proc/' + pid + '/status', 'utf8')); uid = m ? Number(m[1]) : -2; } catch (e) { continue; }
    if (uid !== me) return false;
    return !profile || cmd.includes('--user-data-dir=' + profile + ' ') || cmd.endsWith('--user-data-dir=' + profile);
  }
  return false;                                                         // có thứ trả lời CDP ở cổng này nhưng không phải Chrome nào của mình
}

// Khóa hồ sơ Chrome còn sót sau khi máy TẮT ĐỘT NGỘT (mất điện/reset): SingletonLock -> "tên-máy-pid". Sau khởi động lại, pid đó có thể là
// một tiến trình KHÁC → Chrome tưởng hồ sơ đang được dùng và thoát ngay ("Không mở được Chrome dùng chung", việc #37/#40 bot POS).
// Chỉ gỡ khi KHÔNG có tiến trình Chrome chính nào đang dùng đúng hồ sơ này (cửa sổ đăng nhập /mo webbot dùng chung hồ sơ thì giữ nguyên).
function clearStaleLockDefault(profile) {
  if (process.platform !== 'linux' || !profile) return false;
  const lock = path.join(profile, 'SingletonLock');
  try { fs.readlinkSync(lock); } catch (e) { return false; }
  let pids = []; try { pids = fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x)); } catch (e) { return false; }
  for (const pid of pids) {
    let cmd = ''; try { cmd = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0').join(' '); } catch (e) { continue; }
    if (/--type=/.test(cmd)) continue;
    if (cmd.includes('--user-data-dir=' + profile + ' ') || cmd.endsWith('--user-data-dir=' + profile)) return false;
  }
  for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) { try { fs.unlinkSync(path.join(profile, f)); } catch (e) { /* không có */ } }
  return true;
}

// KHÔNG MỞ LẠI TAB CŨ: Chrome bị tắt ngang (bot khởi động lại, máy sập) thì lần mở sau tự khôi phục MỌI tab của phiên trước — bot KT YTB từng
// mở lại 37 tab YouTube/Facebook cùng phát video → máy quá tải (29/12/2026). Xóa tệp phiên (không đụng cookie/đăng nhập) và đặt "mở trang mới" khi khởi động.
function forgetSessionDefault(profile) {
  if (!profile) return 0;
  let n = 0; const dir = path.join(profile, 'Default');
  try { for (const f of fs.readdirSync(path.join(dir, 'Sessions'))) { try { fs.unlinkSync(path.join(dir, 'Sessions', f)); n++; } catch (e) { /* bỏ qua */ } } } catch (e) { /* chưa có */ }
  for (const f of ['Current Session', 'Current Tabs', 'Last Session', 'Last Tabs']) { try { fs.unlinkSync(path.join(dir, f)); n++; } catch (e) { /* không có */ } }
  const pf = path.join(dir, 'Preferences');
  try {
    const j = JSON.parse(fs.readFileSync(pf, 'utf8')); let ch = false;
    j.session = j.session || {}; if (j.session.restore_on_startup !== 5) { j.session.restore_on_startup = 5; ch = true; }
    j.profile = j.profile || {}; if (j.profile.exit_type && j.profile.exit_type !== 'Normal') { j.profile.exit_type = 'Normal'; ch = true; }
    if (ch) fs.writeFileSync(pf, JSON.stringify(j));
  } catch (e) { /* chưa có hồ sơ */ }
  return n;
}

// CỬA SỔ ĐĂNG NHẬP giữ hồ sơ: chủ máy mở Zalo/Facebook của bot (/mo zalo, màn hình bot) bằng CÙNG hồ sơ nhưng KHÔNG có cổng điều khiển → Chrome làm việc
// của bot không mở được (Chrome mới chỉ chuyển "about:blank" sang cửa sổ đó rồi thoát) — việc #629/#630 bot OnnClean lỗi 29/12/2026. Trả pid Chrome chính đang giữ hồ sơ.
function holderDefault(profile) {
  if (process.platform !== 'linux' || !profile) return 0;
  const me = typeof process.getuid === 'function' ? process.getuid() : -1;
  let pids = []; try { pids = fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x)); } catch (e) { return 0; }
  for (const pid of pids) {
    let cmd = ''; try { cmd = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0').join(' '); } catch (e) { continue; }
    if (/--type=|--remote-debugging-port/.test(cmd) || !/(\/opt\/google\/chrome\/chrome|google-chrome)/.test(cmd.split(' ')[0])) continue;
    if (!(cmd.includes('--user-data-dir=' + profile + ' ') || cmd.endsWith('--user-data-dir=' + profile))) continue;
    try { const m = /^Uid:\s+(\d+)/m.exec(fs.readFileSync('/proc/' + pid + '/status', 'utf8')); if (!m || Number(m[1]) !== me) continue; } catch (e) { continue; }
    return Number(pid);
  }
  return 0;
}

function createBrowserHost(o) {
  o = o || {};
  const chromeBin = o.chromeBin || '/usr/bin/google-chrome-stable', getDisplay = typeof o.display === 'function' ? o.display : () => o.display || ':99';
  const log = o.log || (() => {}), now = o.now || Date.now, stateFile = o.stateFile || '';
  const httpReq = o.httpReq || httpDefault, probe0 = o.probe || probeDefault, listPages = o.listPages || listDefault, closeTab = o.closeTab || closeDefault;
  const owns = o.owns || (o.probe ? (() => true) : ownsDefault), portFree = o.portFree || portFreeDefault;
  // Chỉ coi là "Chrome của mình" khi cổng trả lời VÀ đúng tiến trình của mình (xem ownsDefault)
  const probe = async (port, t, profile) => (await probe0(port, t)) && (await owns(port, profile));
  const inUse = (port) => [...hosts.values()].some((h) => h.port === port);
  const freePort = o.freePort || (o.portRange ? async () => {
    const [lo, hi] = o.portRange;
    for (let p = lo; p <= hi; p++) if (!inUse(p) && await portFree(p) && !(await probe0(p, 300))) return p;
    log('trình duyệt dùng chung: hết cổng trong dải ' + lo + '-' + hi + ' — dùng cổng ngẫu nhiên (không được tường lửa bảo vệ)');
    return freePortDefault();
  } : freePortDefault);
  const spawn = o.spawn || ((cmd, args, opts) => { const c = cp.spawn(cmd, args, opts); c.on('error', () => {}); c.unref(); return c; });
  const kill = o.kill || ((pid, sig) => { try { process.kill(-pid, sig); } catch (e) { try { process.kill(pid, sig); } catch (e2) { /* đã thoát */ } } });
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const waitMs = o.waitMs === undefined ? 20000 : o.waitMs;
  const clearStaleLock = o.clearStaleLock || (o.spawn ? (() => false) : clearStaleLockDefault);
  const forgetSession = o.forgetSession || (o.spawn ? (() => 0) : forgetSessionDefault);
  const holder = o.holder || (o.spawn ? (() => 0) : holderDefault), alive = o.alive || ((pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } });
  const startTries = o.startTries || 3, retryMs = o.startRetryMs === undefined ? 15000 : o.startRetryMs;   // ngay sau khởi động máy màn hình riêng/ổ đĩa có thể chưa sẵn sàng → thử lại vài lần trước khi báo lỗi
  const hosts = new Map();                                              // key -> { key, port, profile, pid, lastUse, starting }

  const loadState = () => { try { const j = JSON.parse(fs.readFileSync(stateFile, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } };
  const saveState = () => {
    if (!stateFile) return;
    const out = {}; for (const [k, h] of hosts) out[k] = { port: h.port, profile: h.profile, pid: h.pid || 0, display: h.display || '' };
    try { fs.mkdirSync(path.dirname(stateFile), { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(out, null, 1), { mode: 0o600 }); } catch (e) { /* bỏ qua */ }
  };
  const endpoint = (port) => 'http://127.0.0.1:' + port;

  async function launch(h, noSandbox) {
    fs.mkdirSync(h.profile, { recursive: true, mode: 0o700 });
    if (h.restore) { try { const pf = path.join(h.profile, 'Default', 'Preferences'), j = JSON.parse(fs.readFileSync(pf, 'utf8')); j.session = j.session || {}; j.session.restore_on_startup = 1; fs.writeFileSync(pf, JSON.stringify(j)); } catch (e) { /* bỏ qua */ } }
    const args = ['--user-data-dir=' + h.profile, '--remote-debugging-port=' + h.port, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--disable-session-crashed-bubble', '--hide-crash-restore-bubble'];
    if (noSandbox) args.push('--no-sandbox');
    if (o.headless) args.push('--headless=new');                          // chỉ dùng khi thử nghiệm (không có màn hình)
    args.push('about:blank');
    const display = getDisplay();
    if (!display) throw new Error('Chưa có màn hình cho Chrome của bot này (màn hình riêng của bot chưa dựng được) — không mở Chrome ở màn hình khác.');
    const xauth = typeof o.xauth === 'function' ? o.xauth() : '';
    const env = Object.assign({}, process.env, { DISPLAY: (h.display = display) }); if (xauth) env.XAUTHORITY = xauth;
    const child = spawn(chromeBin, args, { env, detached: true, stdio: 'ignore' });
    h.pid = child && child.pid;
    for (let t = 0; t < waitMs; t += 250) { if (await probe(h.port, undefined, h.profile)) return true; await sleep(250); }
    if (h.pid) kill(h.pid, 'SIGKILL');
    return false;
  }
  async function start(h) {
    if (typeof o.beforeLaunch === 'function') await o.beforeLaunch(h.key);       // bot phụ: dựng/xin màn hình riêng TRƯỚC, lỗi thì không mở Chrome
    for (let n = 1; n <= startTries; n++) {
      if (n > 1) { log('trình duyệt dùng chung "' + h.key + '": mở Chrome chưa được, thử lại lần ' + n + '/' + startTries); await sleep(retryMs); }
      try { if (clearStaleLock(h.profile)) log('trình duyệt dùng chung "' + h.key + '": gỡ khóa hồ sơ Chrome còn sót (máy tắt đột ngột)'); } catch (e) { /* bỏ qua */ }
      let took = false;
      try {
        const hp = holder(h.profile);
        if (hp) {
          // Đóng nhẹ nhàng (SIGTERM: Chrome lưu phiên + đăng nhập) rồi mở Chrome làm việc, MỞ LẠI các trang của cửa sổ đó (không xóa phiên lần này)
          log('trình duyệt dùng chung "' + h.key + '": cửa sổ Chrome đăng nhập (pid ' + hp + ') đang giữ hồ sơ → đóng nó, mở Chrome làm việc và giữ lại các trang đang mở');
          kill(hp, 'SIGTERM'); for (let t = 0; t < 15000 && alive(hp); t += 250) await sleep(250);
          if (alive(hp)) kill(hp, 'SIGKILL');
          took = true;
        }
      } catch (e) { /* bỏ qua */ }
      if (!took) try { if (forgetSession(h.profile)) log('trình duyệt dùng chung "' + h.key + '": bỏ các tab của phiên trước (không mở lại tab cũ)'); } catch (e) { /* bỏ qua */ }
      log('trình duyệt dùng chung "' + h.key + '": khởi động Chrome (cổng ' + h.port + ')');
      h.restore = took;
      if (await launch(h, !!o.noSandbox)) return true;
      if (!o.noSandbox && await launch(h, true)) { log('trình duyệt dùng chung "' + h.key + '": phải chạy với --no-sandbox'); return true; }
    }
    return false;
  }

  // Bảo đảm Chrome của danh tính `key` đang chạy; trả địa chỉ CDP (http://127.0.0.1:cổng). Hai việc đòi cùng lúc thì dùng chung một lần khởi động.
  const inflight = new Map();                                          // key -> Promise: hai việc cùng xin Chrome một lúc thì chỉ khởi động MỘT lần
  function ensure(key, profile) {
    if (inflight.has(key)) return inflight.get(key);
    const p = ensureOnce(key, profile).finally(() => inflight.delete(key));
    inflight.set(key, p); return p;
  }
  async function ensureOnce(key, profile) {
    let h = hosts.get(key);
    if (!h) { const st = loadState()[key]; if (st && st.port && st.profile === profile) { h = { key, port: st.port, profile, pid: st.pid, lastUse: now(), display: st.display || '' }; hosts.set(key, h); } }
    if (h && h.starting) { await h.starting; return endpoint(h.port); }
    if (h && await probe(h.port, undefined, profile)) {
      const out = o.portRange && (h.port < o.portRange[0] || h.port > o.portRange[1]);
      if (!out) { h.lastUse = now(); return endpoint(h.port); }
      log('trình duyệt dùng chung "' + key + '": Chrome đang ở cổng ' + h.port + ' ngoài dải được tường lửa bảo vệ — mở lại ở dải ' + o.portRange.join('-') + ' (giữ đăng nhập)');
      await stop(key); h = null;
    }
    if (h && await probe0(h.port, 800)) log('trình duyệt dùng chung "' + key + '": cổng ' + h.port + ' đang là Chrome KHÁC (không phải của bot này) — không dùng, mở Chrome của bot ở cổng mới');
    hosts.delete(key);
    const port = await freePort();
    h = { key, port, profile, pid: 0, lastUse: now(), starting: null };
    hosts.set(key, h);
    h.starting = start(h).then((ok) => { h.starting = null; if (!ok) { hosts.delete(key); throw new Error('Không mở được Chrome dùng chung cho AI (hồ sơ ' + profile + '). Nếu trình duyệt của bot đang mở để đăng nhập thì đóng lại (/dong webbot) rồi thử lại.'); } saveState(); },
      (e) => { h.starting = null; hosts.delete(key); throw e; });
    await h.starting;
    return endpoint(h.port);
  }

  // Dừng Chrome của một danh tính (vd để chủ máy mở cửa sổ đăng nhập cùng hồ sơ) — lần sau ensure() tự mở lại
  async function stop(key) {
    const h = hosts.get(key) || (() => { const st = loadState()[key]; return st ? { key, port: st.port, pid: st.pid } : null; })();
    if (!h) return false;
    if (h.starting) { try { await h.starting; } catch (e) { /* bỏ qua */ } }
    if (h.pid) kill(h.pid, 'SIGTERM');
    for (let t = 0; t < 4000 && await probe(h.port, 500); t += 250) await sleep(250);
    if (h.pid && await probe(h.port, 500)) kill(h.pid, 'SIGKILL');
    hosts.delete(key); saveState();
    return true;
  }
  async function stopAll() { let n = 0; for (const k of [...hosts.keys()]) if (await stop(k)) n++; return n; }

  // Dọn Chrome của ID thường nhàn rỗi (không còn tab nào ngoài about:blank và quá hạn); Chrome của chủ máy giữ nguyên. Trả số Chrome đã dừng.
  async function reap(maxIdleMs) {
    let n = 0;
    for (const [key, h] of [...hosts]) {
      if (key === 'admin' || h.starting || now() - h.lastUse < maxIdleMs) continue;
      const pages = (await listPages(h.port)).filter((t) => t.type === 'page' && t.url !== 'about:blank');
      if (pages.length) { h.lastUse = now(); continue; }
      if (await stop(key)) n++;
    }
    return n;
  }
  // DỌN TAB TRẮNG (about:blank) mồ côi: mỗi việc của AI mở một tiến trình trình duyệt riêng, chết đột ngột thì tab của nó bị bỏ lại → chất đống tab trắng trên màn hình chủ máy.
  // Tab trắng thấy ở HAI lần quét liên tiếp (cách nhau ≥ minGapMs) thì đóng; luôn chừa lại 1 tab để Chrome không tự thoát.
  const blankSeen = new Map();                                         // id tab -> lần đầu thấy trắng
  async function sweepBlank(minGapMs) {
    let n = 0; const t = now();
    // Gồm cả Chrome còn sống từ TRƯỚC khi bot khởi động lại (chỉ có trong tệp trạng thái, chưa việc nào gọi ensure) — trước đây bộ dọn bỏ sót, tab trắng nằm mãi.
    const list = [...hosts.values()], seenPort = new Set(list.map((h) => h.port));
    for (const [key, st] of Object.entries(loadState())) if (st && st.port && !seenPort.has(st.port) && await probe(st.port, 800, st.profile)) { seenPort.add(st.port); list.push({ key, port: st.port }); }
    for (const h of list) {
      if (h.starting) continue;
      const all = (await listPages(h.port)).filter((x) => x.type === 'page');
      const blank = all.filter((x) => x.url === 'about:blank' || x.url === 'chrome://newtab/' || x.url === '');
      const ids = new Set(blank.map((x) => x.id));
      for (const id of [...blankSeen.keys()]) if (!ids.has(id) && all.every((x) => x.id !== id)) blankSeen.delete(id);
      let left = all.length;
      for (const x of blank) {
        if (!blankSeen.has(x.id)) { blankSeen.set(x.id, t); continue; }
        if (t - blankSeen.get(x.id) < minGapMs || left <= 1) continue;
        if (await closeTab(h.port, x.id)) { n++; left--; blankSeen.delete(x.id); }
      }
    }
    return n;
  }
  // GIỚI HẠN SỐ TAB: mỗi tab (YouTube, Facebook...) là một tiến trình ngốn CPU/RAM, AI hay mở mà quên đóng. Quá `max` tab thì đóng tab THẤY SỚM NHẤT
  // (cũ nhất) cho tới còn `max`; tab mới mở (< youngMs) không đóng để không cắt ngang việc đang làm. Trả số tab đã đóng.
  const firstSeen = new Map();                                         // cổng:id tab -> lần đầu thấy
  async function capTabs(max, youngMs) {
    let n = 0; const t = now(), alive = new Set();
    const list = [...hosts.values()], seenPort = new Set(list.map((h) => h.port));
    for (const [key, st] of Object.entries(loadState())) if (st && st.port && !seenPort.has(st.port) && await probe(st.port, 800, st.profile)) { seenPort.add(st.port); list.push({ key, port: st.port }); }
    for (const h of list) {
      if (h.starting) continue;
      const pages = (await listPages(h.port)).filter((x) => x.type === 'page');
      pages.forEach((x) => { const k = h.port + ':' + x.id; alive.add(k); if (!firstSeen.has(k)) firstSeen.set(k, t); });
      if (pages.length <= max) continue;
      const old = pages.map((x) => ({ x, at: firstSeen.get(h.port + ':' + x.id) })).filter((e) => t - e.at >= (youngMs || 0)).sort((a, b) => a.at - b.at);
      let left = pages.length;
      for (const e of old) { if (left <= max) break; if (await closeTab(h.port, e.x.id)) { n++; left--; } }
    }
    for (const k of [...firstSeen.keys()]) if (!alive.has(k)) firstSeen.delete(k);
    return n;
  }
  // Chrome của bot có đang chạy trên màn hình khác với màn hình đang muốn dùng không (vd. đang ở màn hình ảo :99 mà nay muốn hiện trên màn hình thật :0)?
  async function relocate(key, profile) {
    const h = hosts.get(key) || (() => { const st = loadState()[key]; return st && st.port ? { key, port: st.port, display: st.display || '' } : null; })();
    if (!h || !(await probe(h.port, 800))) return false;
    if (!getDisplay() || (h.display && h.display === getDisplay())) return false;
    await stop(key); return true;                                      // dừng nhẹ nhàng (SIGTERM giữ đăng nhập); ensure() mở lại đúng màn hình
  }
  // Mở (hoặc đưa lên trước) một TAB trong Chrome của bot. KHÔNG bao giờ mở Chrome thứ hai: cùng một Chrome, cùng một hồ sơ.
  async function openTab(key, profile, url, reuse) {
    const ep = await ensure(key, profile), port = Number(String(ep).split(':').pop());
    const tabs = (await listPages(port)).filter((t) => t.type === 'page');
    const ex = reuse ? tabs.find((t) => reuse.test(t.url || '')) : null;
    if (ex) { await httpReq('GET', port, '/json/activate/' + encodeURIComponent(ex.id)); return { ok: true, id: ex.id, reused: true, port }; }
    let r = await httpReq('PUT', port, '/json/new?' + url);
    if (r.status !== 200) r = await httpReq('GET', port, '/json/new?' + url);
    let id = ''; try { id = JSON.parse(r.body).id || ''; } catch (e) { /* bỏ qua */ }
    if (!id) return { ok: false, error: 'Chrome của bot không mở được tab mới.' };
    await httpReq('GET', port, '/json/activate/' + encodeURIComponent(id));
    return { ok: true, id, reused: false, port };
  }
  // Đóng các tab khớp (giữ Chrome sống: nếu sẽ đóng hết tab thì mở trước một tab trắng).
  async function closeTabs(key, test) {
    const h = hosts.get(key) || (() => { const st = loadState()[key]; return st && st.port ? { key, port: st.port } : null; })();
    if (!h || !(await probe(h.port, 800))) return 0;
    const tabs = (await listPages(h.port)).filter((t) => t.type === 'page'), hit = tabs.filter((t) => test.test(t.url || ''));
    if (!hit.length) return 0;
    if (hit.length === tabs.length) await httpReq('PUT', h.port, '/json/new?about:blank');
    let n = 0; for (const t of hit) if (await closeTab(h.port, t.id)) n++;
    return n;
  }
  const status = () => [...hosts.values()].map((h) => ({ key: h.key, port: h.port, profile: h.profile, pid: h.pid, idleMs: now() - h.lastUse, starting: !!h.starting }));

  return { ensure, stop, stopAll, reap, sweepBlank, capTabs, status, endpoint, openTab, closeTabs, relocate };
}

module.exports = { clearStaleLockDefault, forgetSessionDefault, holderDefault, createBrowserHost, cdpRange, ownsDefault };
