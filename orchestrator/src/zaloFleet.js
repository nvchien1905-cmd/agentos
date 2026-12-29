'use strict';
// ĐỘI BOT ZALO: 1 bot Zalo chính (ZALOBOT_TOKEN, như cũ) + nhiều bot Zalo PHỤ (ZALOBOT_EXTRA, JSON một dòng do Cài đặt → Bot Zalo ghi).
// Mỗi bot phụ ở 1 nhóm Zalo và gắn 1 chi nhánh KiotViet: [{ id:'z1', label:'Phương Đình', token:'123:abc', group:'<ID nhóm>'|'', branch:'<tên chi nhánh>' }].
// Nhóm: bot tự nhận nhóm đầu tiên có người @nhắc nó (báo Telegram); chủ máy có thể chọn lại ở Cài đặt (Zalo không cho bot đọc link nhóm → không dò được ID từ link).
// Chủ máy ra lệnh MỘT LẦN ở bot Telegram quản lý:
//   /zalobot dsbot                         — danh sách bot Zalo, nhóm, chi nhánh, tình trạng
//   /zalobot tatca | <nội dung>            — mọi bot phụ nhắn nội dung vào nhóm của mình
//   /zalobot gui <chi nhánh/tên bot> | …   — nhắn vào nhóm của bot có chi nhánh/tên đó
//   /zalobot lam <tatca|chi nhánh> | <việc> — AI của từng bot tự làm việc đó với dữ liệu chi nhánh của mình rồi đăng vào nhóm
//   /zalobot chidan|nho|sotay|quen|xem <tatca|chi nhánh> …  — như bot chính, áp cho nhóm của bot phụ
// Lệnh không nhắm tới bot phụ (số thứ tự nhóm, tên nhóm của bot chính…) chuyển nguyên cho bot Zalo chính.
const path = require('path');
const { createZaloBot } = require('./zaloBot');

const ID_RE = /^z\d{1,3}$/;
const noAccent = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();
const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function parseExtra(raw) {
  let a = []; try { a = JSON.parse(String(raw || '[]')); } catch (e) { a = []; }
  if (!Array.isArray(a)) return [];
  const seen = new Set();
  return a.map((b) => ({ id: String((b && b.id) || ''), label: clip(String((b && b.label) || '').trim(), 60), token: String((b && b.token) || '').trim(), group: String((b && b.group) || '').trim(), branch: clip(String((b && b.branch) || '').trim(), 80) }))
    .filter((b) => ID_RE.test(b.id) && b.token && !seen.has(b.id) && seen.add(b.id));
}

function createZaloFleet(o) {
  const env = () => o.env || process.env;
  const main = o.main;                                       // bot Zalo chính (có thể không có token)
  const list = parseExtra(env().ZALOBOT_EXTRA);
  const extras = list.map((cfg) => ({ cfg, bot: (o.make || createZaloBot)(Object.assign({}, o.common, {
    extra: true, token: () => cfg.token, bind: () => cfg,
    file: path.join(o.dataDir || '.', 'zalobot-' + cfg.id + '.json'),
    log: (m) => (o.common && o.common.log ? o.common.log('[' + cfg.id + '] ' + m) : null),
  })) }));
  const nameOf = (e) => e.cfg.label || e.cfg.branch || e.cfg.id;

  // Chọn bot phụ theo "tatca" / chi nhánh / tên bot / mã z1. Trả mảng (rỗng = không khớp bot phụ nào).
  function pick(ref) {
    const q = noAccent(ref); if (!q) return [];
    if (/^(tat ca|tatca|all|ca|moi nhom|moi chi nhanh|tat ca chi nhanh|tat ca nhom)$/.test(q)) return extras.slice();
    const exact = extras.filter((e) => e.cfg.id === q || noAccent(e.cfg.label) === q || noAccent(e.cfg.branch) === q);
    if (exact.length) return exact;
    return extras.filter((e) => (e.cfg.label && noAccent(e.cfg.label).includes(q)) || (e.cfg.branch && noAccent(e.cfg.branch).includes(q)));
  }
  function line(e) {
    const s = e.bot.status(), g = e.bot.homeGroup();
    return '• ' + nameOf(e) + ' (' + e.cfg.id + ')' + ' · chi nhánh: ' + (e.cfg.branch || 'CHƯA CHỌN') + ' · nhóm: ' + (g ? g.slice(0, 10) + '…' + (e.cfg.group ? '' : ' (tự nhận)') : 'CHƯA CÓ — vào nhóm @nhắc bot một câu') + (s.lastErr ? ' · lỗi: ' + clip(s.lastErr, 60) : '');
  }

  async function command(arg) {
    arg = String(arg || '').trim();
    const m = /^(\S+)\s*([\s\S]*)$/.exec(arg), sub = noAccent(m ? m[1] : ''), rest = m ? m[2].trim() : '';
    const two = /^([^|]+)\|([\s\S]*)$/.exec(rest);
    if (sub === 'dsbot' || sub === 'bot' || sub === 'doibot') {
      if (!extras.length) return 'Chưa có bot Zalo phụ nào. Thêm ở Cài đặt → Bot Zalo → "Bot Zalo phụ (mỗi bot 1 nhóm/chi nhánh)".';
      return '🟦 Các bot Zalo phụ (' + extras.length + '):\n' + extras.map(line).join('\n') + '\nLệnh: tatca | <nội dung> · gui <chi nhánh> | <nội dung> · lam <tatca|chi nhánh> | <việc> · chidan <tatca|chi nhánh> | <chỉ dẫn>';
    }
    if (sub === 'tatca' || sub === 'all') {
      const t = (rest.replace(/^\|/, '')).trim();
      if (!extras.length) return 'Chưa có bot Zalo phụ nào (Cài đặt → Bot Zalo).';
      if (!t) return 'Cách dùng: /zalobot tatca | <nội dung>';
      return broadcast(extras, t);
    }
    if (sub === 'lam') {
      if (!two) return 'Cách dùng: /zalobot lam <tatca|chi nhánh> | <việc cần làm>  (VD: lam tatca | báo doanh số hôm nay của chi nhánh vào nhóm)';
      const targets = pick(two[1]); if (!targets.length) return 'Không thấy bot Zalo phụ nào khớp "' + two[1].trim() + '". Xem /zalobot dsbot.';
      const req = two[2].trim(); if (!req) return 'TỪ CHỐI: việc cần làm trống.';
      const res = await Promise.all(targets.map(async (e) => { const g = e.bot.homeGroup(); if (!g) return '• ' + nameOf(e) + ': ✗ chưa có nhóm'; const r = await e.bot.task(g, req); return '• ' + nameOf(e) + ': ' + (r.ok ? '✓ đã đăng (' + r.text.length + ' ký tự): ' + clip(r.text.replace(/\s+/g, ' '), 140) : '✗ ' + clip(r.error, 120)); }));
      return '🟦 Kết quả giao việc cho ' + targets.length + ' bot Zalo:\n' + res.join('\n');
    }
    // Lệnh nhắm nhóm: nếu tham chiếu là bot phụ (tatca/chi nhánh/tên) thì làm trên nhóm của bot đó, không thì chuyển cho bot chính
    if (['gui', 'chidan', 'nho', 'quen', 'sotay', 'xem'].includes(sub) && extras.length) {
      const ref = two ? two[1] : rest, targets = pick(ref);
      if (targets.length) {
        if (sub === 'gui') { const t = two ? two[2].trim() : ''; if (!t) return 'TỪ CHỐI: nội dung trống.'; return broadcast(targets, t); }
        const out = [];
        for (const e of targets) {
          const g = e.bot.homeGroup(); if (!g) { out.push('• ' + nameOf(e) + ': ✗ chưa có nhóm'); continue; }
          const r = await e.bot.command(sub + ' ' + g + (two ? ' | ' + two[2] : ''));
          out.push((targets.length > 1 ? '• ' + nameOf(e) + ': ' : '') + r);
        }
        return out.join('\n');
      }
    }
    if (main && main.status().enabled) return main.command(arg);
    if (!extras.length) return 'Chưa có token bot Zalo (Cài đặt → Bot Zalo).';
    return 'Lệnh cho bot Zalo phụ: /zalobot dsbot · tatca | <nội dung> · gui <chi nhánh> | <nội dung> · lam <tatca|chi nhánh> | <việc> · chidan <tatca|chi nhánh> | <chỉ dẫn> · nho/sotay/quen/xem <chi nhánh>';
  }

  async function broadcast(targets, text) {
    if (text.length > 4000) return 'TỪ CHỐI: nội dung dài quá (tối đa 4000 ký tự).';
    const res = await Promise.all(targets.map(async (e) => {
      const g = e.bot.homeGroup(); if (!g) return '• ' + nameOf(e) + ': ✗ chưa có nhóm (vào nhóm @nhắc bot một câu)';
      try { await e.bot.send(g, text); e.bot.record(g, 'Bot', text, 'bot'); return '• ' + nameOf(e) + ': ✓'; } catch (er) { return '• ' + nameOf(e) + ': ✗ ' + clip(er.message, 120); }
    }));
    return '🟦 Đã gửi tới ' + res.filter((x) => x.endsWith('✓')).length + '/' + targets.length + ' nhóm:\n' + res.join('\n');
  }

  return {
    extras, command, pick,
    start() { for (const e of extras) e.bot.start(); },
    stop() { for (const e of extras) e.bot.stop(); },
    status() { return extras.map((e) => Object.assign({ id: e.cfg.id }, e.bot.status())); },
    rule() {
      if (!extras.length) return '';
      return 'ĐỘI BOT ZALO PHỤ (' + extras.length + ' bot, mỗi bot 1 nhóm Zalo của 1 chi nhánh KiotViet: ' + extras.map((e) => nameOf(e) + (e.cfg.branch ? ' = ' + e.cfg.branch : '')).join(', ') + '): khi chủ máy bảo "các bot/các nhóm/tất cả chi nhánh làm/nhắn…" dùng bot_command "/zalobot tatca | <nội dung>" (gửi nguyên văn vào mọi nhóm), "/zalobot gui <chi nhánh> | <nội dung>", "/zalobot lam <tatca|chi nhánh> | <việc>" (AI của TỪNG bot tự làm với số liệu chi nhánh của nhóm đó, VD báo doanh số/tồn kho riêng từng chi nhánh, rồi đăng vào nhóm), "/zalobot chidan <tatca|chi nhánh> | <chỉ dẫn lâu dài>", "/zalobot dsbot" (xem bot). ';
    },
  };
}

module.exports = { createZaloFleet, parseExtra, ID_RE };
