'use strict';
const fs = require('fs');
const path = require('path');
const { makeStore } = require('../../orchestrator/src/zalo');
const { REQ, RES, PNG, OPEN_REQ, OPEN_RES } = require('../../orchestrator/src/zaloLogin');

// ZALO CÁ NHÂN CỦA TỪNG BOT (Cài đặt → Zalo cá nhân). Mỗi bot (bot quản lý + mỗi bot phụ) là một tiến trình riêng với zalo.json, hồ sơ Chrome, hạn mức riêng = một tài khoản Zalo.
// Trang Cài đặt chạy bằng root nên đọc/ghi được tệp cấu hình Zalo của mọi bot; bot đọc lại tệp ở mỗi lần dùng nên đổi có hiệu lực ngay, không cần khởi động lại.
function createZaloAccounts(o) {
  o = o || {};
  const target = o.target;                                    // (key) -> { key, dataDir, owner }
  const now = o.now || Date.now;
  const chown = o.chown || (() => {});
  const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const store = (t) => makeStore(path.join(t.dataDir, 'zalo.json'), now);
  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };

  function loginView(t) {
    if (fs.existsSync(path.join(t.dataDir, REQ))) return { state: 'wait' };
    const r = readJson(path.join(t.dataDir, RES));
    if (!r) return { state: 'none' };
    return { state: r.state, at: r.at, n: r.n || 0, error: r.error || '', account: r.account || '' };
  }
  // Tài khoản Zalo đang đăng nhập: lấy nguồn MỚI hơn giữa lần bot canh Zalo (seenAt) và lần bấm Đăng nhập (login.at)
  function currentAccount(c, t) { const la = loginView(t); const fromLogin = la.state === 'loggedin' && la.account ? { a: la.account, at: la.at || 0 } : null; const fromSeen = c.seenAccount ? { a: c.seenAccount, at: c.seenAt || 0 } : null; if (fromLogin && fromSeen) return fromLogin.at > fromSeen.at ? fromLogin.a : fromSeen.a; return (fromLogin || fromSeen || { a: '' }).a; }
  // Lần đọc tên tài khoản gần nhất (bot canh Zalo hoặc đăng nhập QR) cách đây bao lâu
  function readAge(c, t) { const la = loginView(t); const at = Math.max(la.state === 'loggedin' && la.account ? (la.at || 0) : 0, c.seenAccount ? (c.seenAt || 0) : 0); return at ? now() - at : Infinity; }
  const FRESH_MS = 10 * 60000;
  function view(t, name) {
    const c = store(t).load(), tt = now();
    const h = (c.history || []).filter((x) => tt - x.at < 3600000).length, d = (c.history || []).filter((x) => tt - x.at < 86400000).length;
    return { key: t.key, name: name || t.key, enabled: !!c.enabled, mode: c.mode, watch: !!c.watch, watchAct: c.watchAct, from: hhmm(c.from), to: hhmm(c.to),
      account: c.account || '', seenAccount: currentAccount(c, t), perHour: c.perHour, perDay: c.perDay, sentHour: h, sentDay: d, blocked: (c.block || []).length, pending: (c.pending || []).filter((p) => p.state === 'cho').length, noApproval: !!c.noApproval, pwAuto: !!c.pwAuto, login: loginView(t) };
  }
  function list(bots) { return (bots || [{ key: 'main', name: 'Bot quản lý' }]).map((b) => view(target(b.key), b.name)); }

  const parseHour = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); if (!m) return null; const v = Number(m[1]) * 60 + Number(m[2]); return Number(m[1]) <= 24 && Number(m[2]) < 60 && v <= 1440 ? v : null; };
  function set(key, patch) {
    const t = target(key); patch = patch || {};
    fs.mkdirSync(t.dataDir, { recursive: true });
    // Chốt tài khoản: tên đang thấy có thể CŨ (bot chỉ đọc lại khi canh Zalo; chủ máy vừa đổi tài khoản thì tên cũ vẫn còn) → chốt nhầm tên cũ, bot chặn gửi tin.
    // Tên đọc quá 10 phút: KHÔNG chốt theo tên cũ, mà nhờ bot đọc lại ngay (đăng nhập Zalo) — đọc xong bot TỰ CHỐT đúng tên vừa đọc (zaloLogin onLoggedIn).
    if (patch.lockAccount && readAge(store(t).load(), t) > FRESH_MS) { requestLogin(key); return Object.assign(view(t, key), { pendingLock: true }); }
    store(t).mut((c) => {
      if (patch.enabled !== undefined) { c.enabled = !!patch.enabled; if (!c.enabled) c.grants = []; else if (!c.since) c.since = now(); }
      if (patch.mode !== undefined) { if (patch.mode !== 'tudong' && patch.mode !== 'nhap') throw new Error('Chế độ không hợp lệ'); c.mode = patch.mode; }
      if (patch.watch !== undefined) { const on = !!patch.watch; if (on && !c.watch) { c.watchSeen = {}; c.watchBase = false; } c.watch = on; }
      if (patch.watchAct !== undefined) { if (patch.watchAct !== 'ai' && patch.watchAct !== 'bao') throw new Error('Kiểu tự canh không hợp lệ'); c.watchAct = patch.watchAct; }
      if (patch.from !== undefined || patch.to !== undefined) {
        const a = patch.from !== undefined ? parseHour(patch.from) : c.from, b = patch.to !== undefined ? parseHour(patch.to) : c.to;
        if (a == null || b == null || a === b) throw new Error('Khung giờ trực không hợp lệ (giờ bắt đầu khác giờ kết thúc, dạng 07:00)');
        c.from = a; c.to = b;
      }
      if (patch.perHour !== undefined) { const n = Math.round(Number(patch.perHour)); if (!(n >= 1 && n <= 120)) throw new Error('Số tin mỗi giờ phải từ 1 đến 120'); c.perHour = n; if (c.perDay < n) c.perDay = n; }
      if (patch.perDay !== undefined) { const n = Math.round(Number(patch.perDay)); if (!(n >= c.perHour && n <= 1000)) throw new Error('Số tin mỗi ngày phải từ số tin mỗi giờ đến 1000'); c.perDay = n; }
      if (patch.lockAccount) { const a = currentAccount(c, t); if (!a) throw new Error('Chưa đọc được tên tài khoản Zalo đang đăng nhập — bấm Đăng nhập Zalo để bot kiểm tra trước.'); if (patch.expect !== undefined && String(patch.expect).trim().toLowerCase() !== a.toLowerCase()) throw new Error('Tài khoản Zalo đang đăng nhập vừa đổi thành "' + a + '" — tải lại trang rồi chốt lại.'); c.account = a; c.seenAccount = a; }
      if (patch.unlockAccount) c.account = '';
      if (patch.noApproval !== undefined) c.noApproval = !!patch.noApproval;   // chủ máy bật/tắt 'không duyệt' (zalo.js decide)
      c.autoMig = 2;
    });
    try { chown(path.join(t.dataDir, 'zalo.json'), t.owner); } catch (e) { /* bỏ qua */ }
    return view(t, key);
  }
  function requestLogin(key) {
    const t = target(key);
    fs.mkdirSync(t.dataDir, { recursive: true });
    for (const n of [RES, PNG]) { try { fs.unlinkSync(path.join(t.dataDir, n)); } catch (e) { /* chưa có */ } }
    const f = path.join(t.dataDir, REQ); fs.writeFileSync(f, JSON.stringify({ at: now() }), { mode: 0o644 });
    try { chown(f, t.owner); } catch (e) { /* bỏ qua */ }
    return { ok: true };
  }
  // "Mở Chrome của bot": thả tệp yêu cầu, bot tự đưa Chrome của chính nó (tab Zalo) lên màn hình thật
  function requestOpen(key) {
    const t = target(key);
    fs.mkdirSync(t.dataDir, { recursive: true });
    try { fs.unlinkSync(path.join(t.dataDir, OPEN_RES)); } catch (e) { /* chưa có */ }
    const f = path.join(t.dataDir, OPEN_REQ); fs.writeFileSync(f, JSON.stringify({ at: now() }), { mode: 0o644 });
    try { chown(f, t.owner); } catch (e) { /* bỏ qua */ }
    return { ok: true };
  }
  function openState(key) {
    const t = target(key);
    if (fs.existsSync(path.join(t.dataDir, OPEN_REQ))) return { state: 'wait' };
    const r = readJson(path.join(t.dataDir, OPEN_RES));
    return r ? { state: r.ok ? 'done' : 'error', shown: !!r.shown, error: r.error || '' } : { state: 'none' };
  }
  function loginState(key) {
    const t = target(key), v = loginView(t);
    let image = null;
    if (v.state === 'qr') { try { const b = fs.readFileSync(path.join(t.dataDir, PNG)); if (b.length < 3 * 1024 * 1024) image = 'data:image/png;base64,' + b.toString('base64'); } catch (e) { /* chưa có ảnh */ } }
    return Object.assign(v, { image });
  }
  return { list, set, requestLogin, loginState, requestOpen, openState, view };
}

module.exports = { createZaloAccounts };
