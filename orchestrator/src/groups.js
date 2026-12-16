'use strict';
// NHÓM TELEGRAM: bot làm việc trong các nhóm CHỦ MÁY thêm vào (hoặc chủ máy đã nhắn trong nhóm / đã duyệt bằng /nhom duyet).
// - Ghi lại tin gần đây của nhóm (kể cả tin của nhân viên không cần gọi bot) để bot "xem" được: đưa vào bối cảnh khi được hỏi, /nhom xem.
// - Bot trả lời trong nhóm khi được GỌI: nhắc @tên_bot, trả lời (reply) tin của bot, gõ lệnh /..., hoặc gọi tên "bot ..."/"em ơi ...".
// - Chủ máy gọi → việc chạy với quyền chủ máy; người khác trong nhóm gọi → việc thường (không có quyền chủ máy), tắt được bằng /nhom traloi <số> tat.
// - Chủ máy (hoặc AI theo lệnh chủ máy) gửi tin vào nhóm: /nhom gui <số|tên> | <nội dung>.
// Dữ liệu ở bảng kv: tggroups (danh sách nhóm), tggrp_log:<id> (tối đa LOG_MAX tin gần nhất).

const LOG_MAX = 80;
const noAcc = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
const isGroupChat = (chat) => !!chat && (chat.type === 'group' || chat.type === 'supergroup');
const isGroupId = (id) => /^-\d+$/.test(String(id));
const nameOf = (u) => (u ? [u.first_name, u.last_name].filter(Boolean).join(' ') || (u.username ? '@' + u.username : String(u.id)) : '?');
const fmt = (ts) => { const d = new Date(ts + 7 * 3600 * 1000); return d.toISOString().slice(5, 16).replace('T', ' ').replace(/^(\d\d)-(\d\d)/, '$2/$1'); };

function createGroups({ db, isAdmin, me, now, send, log }) {
  now = now || Date.now;
  log = log || (() => {});
  const self = () => (typeof me === 'function' ? me() : me) || {};

  function load() { try { return JSON.parse(db.kvGet('tggroups') || '{}') || {}; } catch (e) { return {}; } }
  function save(g) { db.kvSet('tggroups', JSON.stringify(g)); }
  function get(id) { return load()[String(id)] || null; }
  function approved(id) { const g = get(id); return !!(g && g.ok); }
  function list() { const g = load(); return Object.keys(g).map((id) => Object.assign({ id }, g[id])).sort((a, b) => (a.at || 0) - (b.at || 0)); }
  function upsert(chat, patch) {
    const all = load(); const id = String(chat.id);
    all[id] = Object.assign({ title: '', ok: false, members: true, at: now() }, all[id] || {}, chat.title ? { title: chat.title } : {}, patch || {});
    save(all); return all[id];
  }
  function remove(id) { const all = load(); if (!all[String(id)]) return false; delete all[String(id)]; save(all); db.kvSet('tggrp_log:' + id, '[]'); return true; }

  function readLog(id) { try { return JSON.parse(db.kvGet('tggrp_log:' + id) || '[]') || []; } catch (e) { return []; } }
  function pushLog(id, entry) { const l = readLog(id); l.push(entry); db.kvSet('tggrp_log:' + id, JSON.stringify(l.slice(-LOG_MAX))); }
  function textOf(msg) {
    let t = String(msg.text || msg.caption || '').trim();
    const kind = msg.photo ? '[ảnh]' : msg.video ? '[video]' : msg.voice ? '[tin thoại]' : msg.audio ? '[âm thanh]' : msg.document ? '[tệp ' + (msg.document.file_name || '') + ']' : msg.sticker ? '[nhãn dán ' + (msg.sticker.emoji || '') + ']' : '';
    if (kind) t = kind + (t ? ' ' + t : '');
    return t.slice(0, 1500);
  }
  // Ghi tin của người trong nhóm (gọi cho MỌI tin trong nhóm đã duyệt)
  function record(msg) {
    if (!isGroupChat(msg.chat)) return;
    const t = textOf(msg); if (!t) return;
    const reply = msg.reply_to_message ? { from: nameOf(msg.reply_to_message.from), text: String(msg.reply_to_message.text || msg.reply_to_message.caption || '').slice(0, 200) } : null;
    pushLog(String(msg.chat.id), { at: (msg.date ? msg.date * 1000 : now()), from: nameOf(msg.from), uid: msg.from ? String(msg.from.id) : '', owner: !!(msg.from && isAdmin(String(msg.from.id))), text: t, reply });
    // Ở chế độ riêng tư Telegram chỉ đưa tin lệnh / reply tin của bot. Nhận được tin KHÁC → bot đã đọc được mọi tin (đã là quản trị viên)
    const me0 = self(); const toBot = msg.reply_to_message && msg.reply_to_message.from && me0.id && String(msg.reply_to_message.from.id) === String(me0.id);
    if (!/^\//.test(String(msg.text || msg.caption || '')) && !toBot) { const g = get(msg.chat.id); if (g && !g.admin) upsert(msg.chat, { admin: true }); }
  }
  // Ghi tin BOT gửi vào nhóm (Telegram không gửi lại tin của chính bot) để bối cảnh đủ cả hai phía
  function recordOut(chatId, text) {
    if (!isGroupId(chatId) || !approved(chatId)) return;
    const t = String(text || '').trim(); if (!t) return;
    pushLog(String(chatId), { at: now(), from: 'BOT (em)', uid: 'bot', owner: false, bot: true, text: t.slice(0, 1500) });
  }

  // Bot có được GỌI trong tin này không (nhắc tên, trả lời tin của bot, lệnh)
  function addressed(msg) {
    const me0 = self(); const uname = String(me0.username || '').toLowerCase();
    const text = String(msg.text || msg.caption || '');
    const cmd = /^\/(\w+)(@(\w+))?/.exec(text);
    if (cmd) return !cmd[3] || cmd[3].toLowerCase() === uname;          // lệnh gửi cho bot khác (/x@botkhac) thì thôi
    if (msg.reply_to_message && msg.reply_to_message.from && me0.id && String(msg.reply_to_message.from.id) === String(me0.id)) return true;
    if (uname && text.toLowerCase().includes('@' + uname)) return true;
    for (const e of msg.entities || msg.caption_entities || []) if (e.type === 'text_mention' && e.user && me0.id && String(e.user.id) === String(me0.id)) return true;
    const t = noAcc(text).trim();
    return /^(bot|em oi|em bot|tro ly)\b[\s,:!]/.test(t + ' ');
  }
  // Bỏ phần @tên_bot khỏi câu (để AI nhận câu sạch); giữ lệnh /x@bot (bot.js tự hiểu)
  function clean(text) {
    const uname = String(self().username || '');
    let t = String(text || '');
    if (uname) t = t.replace(new RegExp('(^|\\s)@' + uname + '\\b', 'ig'), ' ');
    return t.replace(/\s+/g, ' ').trim();
  }

  // Bối cảnh gửi kèm việc: tin gần đây trong nhóm
  function context(chatId, n) {
    const g = get(chatId); if (!g) return '';
    const l = readLog(chatId).slice(-(n || 30));
    if (!l.length) return '';
    return '[Bối cảnh: đây là NHÓM Telegram "' + (g.title || chatId) + '". Tin gần đây trong nhóm (cũ → mới; "CHỦ MÁY" = anh chủ; "BOT (em)" = chính em đã gửi):\n' +
      l.map((e) => fmt(e.at) + ' ' + (e.owner ? 'CHỦ MÁY ' + e.from : e.from) + (e.reply ? ' (trả lời ' + e.reply.from + ': "' + e.reply.text.slice(0, 80) + '")' : '') + ': ' + e.text).join('\n') +
      ((self().can_read_all_group_messages || g.admin) ? '\nEm ĐÃ đọc được MỌI tin trong nhóm (đã là quản trị viên): mọi người cứ nhắn bình thường, KHÔNG cần reply tin của em.' : '') +
      '\nCâu trả lời của em sẽ được gửi THẲNG vào nhóm này: viết ngắn gọn, đúng việc, gọi tên người được hỏi nếu cần.]';
  }

  // Bot được thêm/bị xóa khỏi nhóm (update my_chat_member). Trả { chatId, text } để gửi, hoặc null.
  function onMember(u) {
    if (!u || !isGroupChat(u.chat)) return null;
    const st = u.new_chat_member && u.new_chat_member.status;
    const id = String(u.chat.id);
    if (st === 'left' || st === 'kicked') { remove(id); log('bot rời nhóm ' + (u.chat.title || id)); return null; }
    if (st !== 'member' && st !== 'administrator') return null;
    const byOwner = !!(u.from && isAdmin(String(u.from.id)));
    const wasOk = approved(id);
    const g = upsert(u.chat, Object.assign({ admin: st === 'administrator' }, byOwner ? { ok: true, by: String(u.from.id) } : {}));
    if (wasOk && g.ok) return null;                                     // chỉ đổi quyền (lên/xuống quản trị) → không chào lại
    if (g.ok) return { chatId: id, text: greet(g) };
    log('bot được ' + nameOf(u.from) + ' thêm vào nhóm ' + (u.chat.title || id) + ' (chưa duyệt)');
    return { owner: true, text: '👥 ' + nameOf(u.from) + ' vừa thêm bot vào nhóm "' + (u.chat.title || id) + '". Em CHƯA làm việc trong nhóm này. Muốn dùng: anh nhắn một tin trong nhóm, hoặc gõ /nhom duyet ' + id };
  }
  function readAllHint(g) {
    const canAll = self().can_read_all_group_messages;
    if (canAll || (g && g.admin)) return '';
    return '\n\n⚠️ Em CHƯA là quản trị viên nên Telegram chỉ đưa cho em tin TRẢ LỜI (reply) tin của em hoặc lệnh /lenh@' + (self().username || 'bot') + ' — tin chỉ nhắc @' + (self().username || 'bot') + ' em KHÔNG nhận được. Để em đọc và trả lời mọi tin: anh vào thông tin nhóm → Quản trị viên → Thêm quản trị viên → chọn em (không cần cho quyền gì thêm).';
  }
  function greet(g) {
    return '👋 Em đã vào nhóm. Gọi em bằng cách nhắc @' + (self().username || 'bot') + ', trả lời (reply) tin của em, hoặc bắt đầu bằng "bot ...". ' +
      (g.members ? 'Mọi người trong nhóm đều hỏi em được; việc cần quyền chủ máy thì chỉ anh chủ ra lệnh được.' : 'Chỉ anh chủ ra lệnh được cho em.') + readAllHint(g);
  }
  // Chủ máy nhắn trong nhóm chưa duyệt → coi như nhóm của anh (anh đang ở trong nhóm)
  function claimByOwner(msg) {
    const id = String(msg.chat.id);
    if (approved(id)) return null;
    const g = upsert(msg.chat, { ok: true, by: String(msg.from.id) });
    return greet(g);
  }
  function migrate(oldId, newId) { const all = load(); if (!all[String(oldId)]) return; all[String(newId)] = all[String(oldId)]; delete all[String(oldId)]; save(all); db.kvSet('tggrp_log:' + newId, db.kvGet('tggrp_log:' + oldId) || '[]'); }

  function find(key) {
    const k = String(key || '').trim(); if (!k) return null;
    const l = list();
    if (/^\d{1,2}$/.test(k)) return l[Number(k) - 1] || null;
    const byId = l.find((g) => g.id === k); if (byId) return byId;
    const nk = noAcc(k);
    return l.find((g) => noAcc(g.title) === nk) || l.find((g) => noAcc(g.title).includes(nk)) || null;
  }

  const USAGE = '👥 NHÓM TELEGRAM\n/nhom - danh sách nhóm\n/nhom xem <số|tên> [số tin] - xem tin gần đây trong nhóm\n/nhom gui <số|tên> | <nội dung> - em gửi tin vào nhóm\n/nhom traloi <số|tên> bat|tat - cho/không cho người khác trong nhóm hỏi em\n/nhom duyet <số|id> - cho em làm việc trong nhóm\n/nhom bo <số|tên> - em thôi làm việc trong nhóm';
  // Lệnh /nhom (chỉ chủ máy). Trả chữ hoặc Promise<chữ>.
  function command(arg, uid) {
    if (!isAdmin(String(uid))) return 'Chỉ chủ máy dùng được /nhom.';
    const a = String(arg || '').trim();
    const m = /^(\S+)\s*([\s\S]*)$/.exec(a);
    const sub = m ? noAcc(m[1]) : '';
    const rest = m ? m[2].trim() : '';
    if (!sub || sub === 'ds' || sub === 'danhsach') {
      const l = list();
      if (!l.length) return 'Em chưa ở nhóm nào. Anh thêm em (@' + (self().username || 'bot') + ') vào nhóm Telegram là em làm việc được ở đó.\n\n' + USAGE;
      return '👥 Nhóm của em:\n' + l.map((g, i) => (i + 1) + '. ' + (g.title || g.id) + (g.ok ? '' : ' (CHƯA duyệt: /nhom duyet ' + (i + 1) + ')') + (g.ok && !g.members ? ' · chỉ anh hỏi được' : '') + ' · ' + readLog(g.id).length + ' tin đã ghi').join('\n') +
        (self().can_read_all_group_messages ? '' : '\n(Nhóm nào em chưa là quản trị viên thì Telegram chỉ đưa em tin trả lời (reply) tin của em — nhắc @ không tới. Thêm em làm quản trị viên nhóm để em đọc mọi tin.)') + '\n\n' + USAGE;
    }
    if (sub === 'xem') {
      const mm = /^([\s\S]*?)(?:\s+(\d{1,3}))?$/.exec(rest);
      const g = find(mm[1]) || (list().length === 1 && !mm[1] ? list()[0] : null);
      if (!g) return 'Không thấy nhóm "' + rest + '". Gõ /nhom để xem danh sách.';
      const l = readLog(g.id).slice(-(Number(mm[2]) || 30));
      if (!l.length) return 'Chưa ghi được tin nào trong nhóm "' + (g.title || g.id) + '".' + readAllHint(g);
      return '💬 ' + (g.title || g.id) + ' (' + l.length + ' tin gần nhất):\n' + l.map((e) => fmt(e.at) + ' ' + e.from + ': ' + e.text).join('\n').slice(-3800);
    }
    if (sub === 'gui') {
      const p = rest.indexOf('|');
      if (p < 0) return 'Cách dùng: /nhom gui <số|tên nhóm> | <nội dung>';
      const key = rest.slice(0, p).trim(), body = rest.slice(p + 1).trim();
      const g = find(key) || (!key && list().filter((x) => x.ok).length === 1 ? list().filter((x) => x.ok)[0] : null);
      if (!g) return 'Không thấy nhóm "' + key + '". Gõ /nhom để xem danh sách.';
      if (!g.ok) return 'Nhóm "' + (g.title || g.id) + '" chưa được duyệt. Gõ /nhom duyet ' + g.id;
      if (!body) return 'Thiếu nội dung tin.';
      if (!send) return 'Máy này chưa gửi được tin vào nhóm.';
      return Promise.resolve(send(g.id, body)).then(() => '✅ Đã gửi vào nhóm "' + (g.title || g.id) + '".', (e) => '⚠️ Gửi vào nhóm "' + (g.title || g.id) + '" lỗi: ' + String(e && e.message || e).slice(0, 200));
    }
    if (sub === 'traloi') {
      const mm = /^([\s\S]*?)\s+(bat|tat|on|off)$/i.exec(rest);
      if (!mm) return 'Cách dùng: /nhom traloi <số|tên> bat|tat';
      const g = find(mm[1]); if (!g) return 'Không thấy nhóm "' + mm[1] + '".';
      const on = /^(bat|on)$/i.test(mm[2]);
      upsert({ id: g.id }, { members: on });
      return on ? '✅ Mọi người trong nhóm "' + (g.title || g.id) + '" hỏi em được (việc cần quyền chủ máy vẫn chỉ anh ra lệnh được).' : '✅ Trong nhóm "' + (g.title || g.id) + '" em chỉ làm theo lời anh; tin người khác em vẫn đọc và ghi lại.';
    }
    if (sub === 'duyet') {
      const g = find(rest) || (isGroupId(rest) ? { id: rest } : null);
      if (!g) return 'Không thấy nhóm "' + rest + '".';
      const n = upsert({ id: g.id }, { ok: true, by: String(uid) });
      if (send) Promise.resolve(send(g.id, greet(n))).catch(() => {});
      return '✅ Em sẽ làm việc trong nhóm "' + (n.title || g.id) + '".';
    }
    if (sub === 'bo' || sub === 'xoa') {
      const g = find(rest); if (!g) return 'Không thấy nhóm "' + rest + '".';
      remove(g.id);
      return '✅ Em thôi làm việc trong nhóm "' + (g.title || g.id) + '" (vẫn ở trong nhóm nhưng không đọc/trả lời). Muốn em rời hẳn: anh xóa em khỏi nhóm.';
    }
    return USAGE;
  }

  return { isGroupChat, isGroupId, approved, get, list, upsert, remove, record, recordOut, addressed, clean, context, onMember, claimByOwner, migrate, command, readLog, find };
}

module.exports = { createGroups, isGroupChat, isGroupId };
