'use strict';
// VIỆC CHẠY NỀN HIỆN RÕ CHO CHỦ MÁY
// AI hay để việc dài chạy tiếp SAU khi đã trả lời (nohup/setsid: dựng hàng chục video, script hẹn giờ đăng bài, máy chủ tạm...). Các tiến trình đó
// mồ côi (cha = 1), thẻ "Đang làm…" đã tắt nên chủ máy không biết bot còn làm gì. Mô-đun này:
//  - mỗi phút đọc /proc: tiến trình CỦA CHÍNH TÀI KHOẢN BOT, không thuộc cây của bộ điều phối (việc đang chạy đã có thẻ riêng), không phải tiến trình
//    hệ thống (màn hình ảo, Chrome, dbus...) → mỗi gốc là một "việc chạy nền";
//  - ghép với sổ ~/.agentos-nen/<mã>.json do lệnh `agentos-nen` ghi (tiêu đề dễ hiểu, tổng số phần, đã xong mấy phần, ghi chú);
//  - giữ MỘT thẻ "🔄 Việc chạy nền" trong Telegram của chủ máy, sửa tại chỗ mỗi phút; bị tin khác đẩy lên thì đăng lại xuống cuối;
//  - việc kết thúc → nhắn "✅ Xong việc chạy nền …" (hoặc ❌ nếu agentos-nen ghi mã lỗi); hết việc → xóa thẻ.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { esc } = require('./tgFormat');

const SYS_COMM = /^(Xvfb|Xorg|Xwayland|x11vnc|xfwm4|xfce4-.*|dbus-.*|at-spi.*|gvfs.*|chrome.*|google-chrome.*|chromium.*|cat|pulseaudio|pipewire.*|wireplumber|systemd|\(sd-pam\)|ssh-agent|gpg-agent|xdg-.*|dconf-service|ibus.*|fcitx.*|agent|claude|node-MainThread|playwright.*|ms-playwright.*|mcp-server.*)$/;
const SHELL = /^(ba|da|z|)sh$/;
const HZ = 100;

function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return sec + ' giây';
  const m = Math.floor(sec / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d) return d + ' ngày ' + (h % 24) + ' giờ';
  if (h) return h + ' giờ ' + String(m % 60).padStart(2, '0') + ' phút';
  return m + ' phút';
}

// Đọc toàn bộ tiến trình (Linux). Trả [{pid, ppid, pgid, uid, comm, args, start(giây từ lúc bật máy), cpu(tick)}]
function readProcs() {
  let up = 0; try { up = parseFloat(fs.readFileSync('/proc/uptime', 'utf8')); } catch (e) { return []; }
  const out = [];
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = fs.readFileSync('/proc/' + d + '/stat', 'utf8');
      const r = stat.lastIndexOf(')');
      const comm = stat.slice(stat.indexOf('(') + 1, r);
      const f = stat.slice(r + 2).split(' ');           // f[0]=state f[1]=ppid f[2]=pgrp f[11]=utime f[12]=stime f[19]=starttime
      if (f[0] === 'Z') continue;
      const st = fs.readFileSync('/proc/' + d + '/status', 'utf8');
      const uid = Number((/^Uid:\s+(\d+)/m.exec(st) || [])[1]);
      const args = fs.readFileSync('/proc/' + d + '/cmdline', 'utf8').split('\0').filter(Boolean).join(' ');
      let cg = ''; try { cg = fs.readFileSync('/proc/' + d + '/cgroup', 'utf8').trim().split('\n').pop().replace(/^[^:]*:[^:]*:/, ''); } catch (e) { /* bỏ qua */ }
      out.push({ pid: Number(d), ppid: Number(f[1]), pgid: Number(f[2]), uid, cg, comm, args: args || comm, start: Number(f[19]) / HZ, cpu: Number(f[11]) + Number(f[12]), up });
    } catch (e) { /* tiến trình vừa thoát */ }
  }
  return out;
}

// Rút gọn dòng lệnh cho dễ đọc: bỏ đường dẫn trình thông dịch/venv, giữ tên script + tham số ngắn
function shortCmd(args) {
  const parts = String(args || '').split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  const first = path.basename(parts[0]);
  if (/^(ffmpeg(\.real)?|agentos-ffmpeg-gate)$/.test(first)) { const outF = parts.slice(1).reverse().find((x) => !x.startsWith('-')); return 'ffmpeg → ' + (outF ? path.basename(outF) : '…'); }
  let rest = parts.slice(1);
  if (/^(python[\d.]*|node|bash|sh|dash|perl|ruby|php)$/.test(first)) {
    rest = rest.filter((x, i) => !(i === 0 && /^-[uEsBO]+$/.test(x)));
    if (rest[0] === '-m' || rest[0] === '-c' || rest[0] === '-e') return [first].concat(rest).join(' ').slice(0, 80);
    return (rest.length ? rest.map((x, i) => (i === 0 && x.includes('/') ? x.split('/').slice(-2).join('/') : x)).join(' ') : first).slice(0, 80);
  }
  return [first].concat(rest).join(' ').slice(0, 80);
}

function createBgTasks(o) {
  const tg = o.tg, log = o.log || (() => {});
  const myUid = o.uid !== undefined ? o.uid : (process.getuid ? process.getuid() : -1);
  const myPid = o.pid || process.pid;
  const procs = o.readProcs || readProcs;
  const now = o.now || Date.now;
  const nenDir = o.nenDir || path.join(os.homedir(), '.agentos-nen');
  const stateFile = o.stateFile || null;
  const chatOf = o.chat || (() => null);              // () -> chat của chủ máy
  const minAgeSec = o.minAgeSec === undefined ? 60 : o.minAgeSec;
  const repostGapMs = o.repostGapMs === undefined ? 120000 : o.repostGapMs;
  let st = { msgId: null, chat: null, known: {} };
  try { if (stateFile) st = Object.assign(st, JSON.parse(fs.readFileSync(stateFile, 'utf8'))); } catch (e) { /* lần đầu */ }
  let buried = false, lastPost = 0, prevCpu = new Map(), prevT = 0, last = [], busy = false;
  const save = () => { if (!stateFile) return; try { fs.writeFileSync(stateFile, JSON.stringify(st)); } catch (e) { log('bgtasks: không ghi được trạng thái: ' + e.message); } };

  function readNen() {
    const m = new Map();
    let files = []; try { files = fs.readdirSync(nenDir).filter((f) => f.endsWith('.json')); } catch (e) { return m; }
    for (const f of files) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(nenDir, f), 'utf8'));
        if (j.end && now() - j.end > 7 * 86400000) { try { fs.unlinkSync(path.join(nenDir, f)); } catch (e) { /* bỏ qua */ } continue; }
        j.id = j.id || f.replace(/\.json$/, '');
        m.set(j.id, j);
      } catch (e) { /* tệp đang ghi dở */ }
    }
    return m;
  }

  // Quét: trả danh sách việc chạy nền [{key, pid, label, titled, total, done, note, age, cpuPct, doing[], wait, kind}]
  function scan() {
    const all = procs();
    const by = new Map(all.map((p) => [p.pid, p]));
    const kids = new Map();
    for (const p of all) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); }
    const underMe = (p) => { for (let q = p, n = 0; q && n < 64; q = by.get(q.ppid), n++) if (q.pid === myPid) return true; return false; };
    // Chỉ tiến trình CÙNG nhóm dịch vụ (cgroup) với bộ điều phối: việc AI để chạy nền vẫn ở trong dịch vụ của bot; chương trình màn hình chính/SSH ở nhóm khác
    const meP = by.get(myPid); const myCg = o.cgroup !== undefined ? o.cgroup : (meP && meP.cg && /\.service$/.test(meP.cg) ? meP.cg : null);
    const mine = all.filter((p) => p.uid === myUid && p.pid !== myPid && (!myCg || p.cg === myCg));
    const nen = readNen();
    const nenByPid = new Map(); for (const j of nen.values()) if (j.pid && !j.end) nenByPid.set(Number(j.pid), j);
    const roots = mine.filter((p) => {
      if (underMe(p) || SYS_COMM.test(p.comm)) return false;
      const par = by.get(p.ppid);
      return !par || par.pid === 1 || par.uid !== myUid || SYS_COMM.test(par.comm);
    });
    const tasks = [];
    const nextCpu = new Map();
    for (const r of roots) {
      const pk0 = r.pid + ':' + Math.round(r.start), pv0 = prevCpu.get(pk0);
      if (/^(bash|sh|dash)$/.test(r.comm) && !(kids.get(r.pid) || []).length && !nenByPid.has(r.pid) && !(pv0 !== undefined && r.cpu - pv0 > 3)) continue;   // vỏ shell trống (trừ khi tự nó đang ngốn CPU)
      const tree = []; const stack = [r];
      while (stack.length && tree.length < 400) { const p = stack.pop(); tree.push(p); for (const k of kids.get(p.pid) || []) if (k.uid === myUid) stack.push(k); }
      const key = r.pid + ':' + Math.round(r.start);
      // CPU theo TỪNG tiến trình (tiến trình con xong giữa hai lần quét không làm số âm)
      let dcpu = 0;
      for (const p of tree) { const pk = p.pid + ':' + Math.round(p.start); const pv = prevCpu.get(pk); dcpu += pv !== undefined ? Math.max(0, p.cpu - pv) : (prevT ? p.cpu : 0); nextCpu.set(pk, p.cpu); }
      const cpuPct = prevT && prevCpu.has(key) ? Math.round((dcpu / HZ) / Math.max(1, (now() - prevT) / 1000) * 100) : null;
      const age = r.up - r.start;
      if (age < minAgeSec) continue;
      const work = tree.filter((p) => !SHELL.test(p.comm) && p.comm !== 'sleep' && p.comm !== 'timeout' && p.comm !== 'nohup' && p.comm !== 'setsid' && p !== r);
      const leaves = work.filter((p) => !(kids.get(p.pid) || []).some((k) => work.includes(k)));
      const doing = [...new Set((leaves.length ? leaves : (SHELL.test(r.comm) || /agentos-nen/.test(r.args) ? [] : [r])).map((p) => shortCmd(p.args)).filter(Boolean))].slice(0, 4);
      const sl = tree.find((p) => p.comm === 'sleep');
      let wait = null;
      if (sl && !leaves.length) { const n = Number((/sleep\s+(\d+(?:\.\d+)?)([smhd]?)/.exec(sl.args) || [])[1]); const u = (/sleep\s+\d+(?:\.\d+)?([smhd]?)/.exec(sl.args) || [])[1]; if (n) wait = Math.max(0, n * ({ m: 60, h: 3600, d: 86400 }[u] || 1) - (r.up - sl.start)); }
      // Ngồi chờ, không còn tiến trình làm việc nào bên dưới (máy chủ http mở sẵn...)
      const j = nenByPid.get(r.pid) || null;
      const kind = (cpuPct !== null && cpuPct >= 3) || (leaves.length && (kids.get(r.pid) || []).length) ? 'work' : (wait !== null || sl ? 'wait' : (j ? 'work' : 'idle'));
      tasks.push({ key, pid: r.pid, pgid: r.pgid, label: j && j.title ? j.title : shortCmd(r.args), titled: !!(j && j.title), total: j ? Number(j.total) || 0 : 0, done: j ? Number(j.done) || 0 : 0, note: j ? j.note || '' : '', nenId: j ? j.id : null, age, cpuPct, doing, wait, kind });
    }
    prevCpu = nextCpu; prevT = now();
    tasks.sort((a, b) => ({ work: 0, wait: 1, idle: 2 }[a.kind] - { work: 0, wait: 1, idle: 2 }[b.kind]) || b.age - a.age);
    return { tasks, nen };
  }

  function render(tasks) {
    const t = new Date(now());
    const hhmm = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
    const live = tasks.filter((x) => x.kind !== 'idle'), idle = tasks.filter((x) => x.kind === 'idle');
    const rows = live.map((x, i) => {
      const ico = x.kind === 'work' ? '⚙️' : '⏰';
      const prog = x.total ? ' — <b>' + Math.min(x.done, x.total) + '/' + x.total + '</b> (' + Math.round(Math.min(x.done, x.total) / x.total * 100) + '%)' : (x.done ? ' — đã xong ' + x.done + ' phần' : '');
      const what = x.kind === 'wait'
        ? (x.wait !== null ? 'đang chờ, chạy tiếp sau ' + fmtDur(x.wait) : 'đang chờ')
        : (x.doing.length ? 'đang: ' + x.doing.map(esc).join(', ') : 'đang làm');
      return (i + 1) + '. ' + ico + ' <b>' + esc(x.label) + '</b>' + prog + '\n    ' + what + (x.note ? ' · <i>' + esc(x.note) + '</i>' : '') +
        (x.cpuPct !== null && x.kind === 'work' ? ' · CPU ' + x.cpuPct + '%' : '') + ' · đã chạy ' + fmtDur(x.age);
    });
    const idleLine = idle.length ? '\n💤 <i>Mở sẵn, không làm gì: ' + idle.map((x) => esc(x.label)).slice(0, 3).join('; ') + (idle.length > 3 ? '…' : '') + '</i>' : '';
    return '🔄 <b>Việc chạy nền</b> · ' + live.length + ' việc · cập nhật ' + hhmm + '\n' + rows.join('\n') + idleLine + '\n<i>/chaynen xem lại · /chaynen dung &lt;số&gt; để dừng</i>';
  }

  async function dropCard() {
    if (st.msgId && st.chat) { try { await tg.deleteMessage(st.chat, st.msgId); } catch (e) { /* đã xóa */ } }
    st.msgId = null; save();
  }
  async function postCard(chat, html) {
    if (st.msgId && st.chat) { try { await tg.deleteMessage(st.chat, st.msgId); } catch (e) { /* bỏ qua */ } }
    st.msgId = await tg.sendHtml(chat, html, { disable_notification: true }); st.chat = chat; lastPost = now(); buried = false; save();
  }

  async function tick() {
    if (busy) return; busy = true;
    try {
      const chat = chatOf(); if (!chat) return;
      const { tasks, nen } = scan();
      last = tasks;
      const live = tasks.filter((x) => x.kind !== 'idle');
      // Việc đã kết thúc (có trong danh sách lần trước, nay không còn)
      const cur = new Set(tasks.map((x) => x.key));
      for (const [key, k] of Object.entries(st.known)) {
        if (cur.has(key)) continue;
        delete st.known[key];
        if (!k.shown) continue;
        const j = k.nenId ? nen.get(k.nenId) : null;
        const bad = j && j.end && j.exit !== undefined && j.exit !== 0;
        const prog = j && j.total ? ' (' + Math.min(Number(j.done) || 0, j.total) + '/' + j.total + ')' : '';
        const msg = (bad ? '❌ <b>Việc chạy nền dừng vì lỗi</b> (mã ' + j.exit + '): ' : '✅ <b>Xong việc chạy nền:</b> ') + esc(k.label) + prog + ' · chạy ' + fmtDur((now() - k.firstSeen) / 1000 + (k.ageAtFirst || 0)) +
          (bad && j.log ? '\nNhật ký: <code>' + esc(j.log) + '</code>' : '');
        try { await tg.sendHtml(chat, msg); buried = true; } catch (e) { log('bgtasks: báo xong lỗi: ' + e.message); }
      }
      for (const x of tasks) {
        const k = st.known[x.key] || (st.known[x.key] = { label: x.label, firstSeen: now(), ageAtFirst: x.age, shown: false, nenId: x.nenId });
        k.label = x.label; k.nenId = x.nenId || k.nenId;
        if (x.kind !== 'idle') k.shown = true;
      }
      save();
      if (!live.length) { if (st.msgId) await dropCard(); return; }
      const html = render(tasks);
      if (!st.msgId || st.chat !== chat || (buried && now() - lastPost >= repostGapMs)) await postCard(chat, html);
      else { try { await tg.editHtml(st.chat, st.msgId, html); } catch (e) { if (!/not modified/i.test(e.message)) await postCard(chat, html); } }
    } catch (e) { log('bgtasks: ' + e.message); } finally { busy = false; }
  }

  return {
    scan, render, tick,
    // Đang có việc nền THẬT SỰ làm (dựng video…) → khởi động lại bot (cập nhật/đổi cấu hình) sẽ giết nó (cùng cgroup dịch vụ) → coi là bận.
    // Việc chỉ ngồi chờ hẹn giờ / máy chủ mở sẵn không tính (không thì chờ mãi).
    busy() { const l = last.length ? last : scan().tasks; return l.some((x) => x.kind === 'work' || x.titled); },   // việc đăng ký bằng agentos-nen luôn tính là bận
    // Có tin khác gửi vào chat của chủ máy → thẻ bị đẩy lên, lần sau đăng lại xuống cuối
    noteOutgoing(chat) { if (st.msgId && String(chat) === String(st.chat)) buried = true; },
    start(ms) { const t = setInterval(tick, ms || 60000); if (t.unref) t.unref(); const t0 = setTimeout(tick, 15000); if (t0.unref) t0.unref(); return t; },
    // Lệnh /chaynen: xem ngay, hoặc dừng việc số n
    async command(arg) {
      const a = String(arg || '').trim();
      const m = /^(dung|dừng|stop)\s+(\d+)$/i.exec(a);
      if (m) {
        const live = (last.length ? last : scan().tasks).filter((x) => x.kind !== 'idle');
        const x = live[Number(m[2]) - 1];
        if (!x) return 'Không có việc chạy nền số ' + m[2] + '. Gõ /chaynen để xem danh sách.';
        try { if (x.pgid === x.pid) process.kill(-x.pgid, 'SIGTERM'); else process.kill(x.pid, 'SIGTERM'); } catch (e) { return '⚠️ Không dừng được: ' + e.message; }
        return '⏹️ Đã dừng việc chạy nền: ' + x.label;
      }
      const { tasks } = scan(); last = tasks;
      if (!tasks.filter((x) => x.kind !== 'idle').length) return 'Không có việc nào đang chạy nền.' + (tasks.length ? ' (Có ' + tasks.length + ' tiến trình mở sẵn, không làm gì.)' : '');
      const chat = chatOf();
      if (chat) { await postCard(chat, render(tasks)); return null; }
      return render(tasks).replace(/<[^>]+>/g, '');
    },
  };
}

// Bọc bộ gửi tin: mọi tin gửi đi (trừ "đang gõ" và chính thẻ việc nền) báo cho bgtasks biết thẻ đã bị đẩy lên
function wrapTg(tg, onSend) {
  return new Proxy(tg, {
    get(t, k) {
      const v = t[k];
      if (typeof v !== 'function' || typeof k !== 'string' || !/^send/.test(k) || k === 'sendChatAction') return v;
      return function (chat, ...rest) {
        const isCard = k === 'sendHtml' && typeof rest[0] === 'string' && rest[0].startsWith('🔄 <b>Việc chạy nền</b>');
        if (!isCard) { try { onSend(chat); } catch (e) { /* bỏ qua */ } }
        return v.apply(t, [chat, ...rest]);
      };
    },
  });
}

module.exports = { createBgTasks, wrapTg, readProcs, shortCmd, fmtDur };
