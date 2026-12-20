'use strict';
const { LABEL } = require('./policy');

// Quản lý yêu cầu xin quyền qua Telegram (nút bấm). Mỗi yêu cầu chờ tối đa timeoutMs rồi tự TỪ CHỐI.
//   ask(chatId, text, buttons) -> Promise<messageId>     buttons: [[{text, data}]]
//   edit(chatId, messageId, text) -> Promise
//   isAdmin(userId) -> bool        người không phải admin không duyệt được lệnh/ghi file/công cụ lạ
function createApprovals({ db, ask, edit, isAdmin, timeoutMs, log, now, askChat, snapshotFile }) {
  log = log || (() => {});
  now = now || Date.now;
  isAdmin = isAdmin || (() => true);
  timeoutMs = timeoutMs || 300000;
  const pending = new Map();
  let seq = 0;
  // Ảnh chụp các yêu cầu đang chờ → trang Cài đặt (màn hình Việc AI) hiện và cho bấm duyệt ngay trên máy (qua control.js 'approval.answer')
  const list = () => [...pending.entries()].map(([id, p]) => ({ id, jobId: p.job.id, cls: p.d.cls, label: p.d.label || LABEL[p.d.cls] || 'Dùng công cụ', summary: String(p.d.summary || '').slice(0, 600), warn: p.d.warn || '', canRemember: !!p.d.canRemember, since: p.since }));
  const persist = () => { if (!snapshotFile) return; try { const f = require('fs'); const t = snapshotFile + '.tmp'; f.writeFileSync(t, JSON.stringify(list())); f.renameSync(t, snapshotFile); } catch (e) { /* bỏ qua */ } };

  const header = (job, d) => d.human ? '🙋 Việc #' + job.id + ' cần anh giúp một bước:\n' + d.summary + (d.human.code ? '\n\n👉 Anh GÕ MÃ trả lời ngay trong khung chat này (chỉ các chữ số), em tự nhập mã và làm tiếp. Tự nhập trên máy rồi thì bấm nút bên dưới.' : '') + (d.warn ? '\n\n' + d.warn : '') : '🔐 Việc #' + job.id + (job.lane === 'hook' ? ' (từ webhook)' : '') + ' xin quyền: ' + (d.label || LABEL[d.cls] || 'Dùng công cụ') + '\n' + d.summary +
    (d.warn ? '\n\n⚠️ ' + d.warn : '');

  async function finish(id, allowed, remember, source, by, label, code) {
    const p = pending.get(id);
    if (!p) return false;
    pending.delete(id); persist();
    clearTimeout(p.timer);
    try { db.addAudit({ jobId: p.job.id, tool: p.tool, cls: p.d.cls, decision: allowed ? 'allow' : 'deny', source, summary: p.d.summary }); } catch (e) { log('ghi nhật ký lỗi: ' + e.message); }
    if (p.msgId) edit(p.target, p.msgId, header(p.job, p.d) + '\n\n' + label).catch(() => {});
    p.resolve(code ? { allowed, remember: !!remember, source, by, code } : { allowed, remember: !!remember, source, by });
    return true;
  }

  return {
    // Gửi câu hỏi và chờ người dùng bấm. Luôn resolve (không bao giờ reject): lỗi gửi tin = từ chối.
    request(job, tool, d) {
      const id = String(++seq) + Math.random().toString(36).slice(2, 6);
      return new Promise((resolve) => {
        const p = { job, tool, d, resolve, msgId: null, timer: null, target: askChat ? askChat(job) : job.chat_id, since: now() };
        pending.set(id, p); persist();
        p.timer = setTimeout(() => finish(id, false, false, 'timeout', null, '⏱ Hết thời gian chờ, đã tự từ chối.'), d.human && d.human.timeoutMs ? d.human.timeoutMs : timeoutMs);
        const row = [{ text: d.human ? d.human.yes : '✅ Cho phép', data: 'ap:' + id + ':y' }];
        if (d.canRemember) row.push({ text: '✅ Cho phép cả việc này', data: 'ap:' + id + ':r' });
        row.push({ text: d.human ? d.human.no : '❌ Từ chối', data: 'ap:' + id + ':n' });
        Promise.resolve().then(() => ask(p.target, header(job, d) + (String(p.target) !== String(job.chat_id) ? '\n(việc của người dùng ' + job.chat_id + ')' : ''), [row])).then((mid) => { p.msgId = mid; }).catch((e) => {
          log('không gửi được câu hỏi duyệt: ' + e.message);
          finish(id, false, false, 'error', null, '⚠️ Không gửi được câu hỏi, đã tự từ chối.');
        });
      });
    },
    // Người dùng bấm nút. Trả { ok, text } để hiện lại cho người bấm.
    async answer(data, userId) {
      const m = /^ap:([\w]+):([yrn])$/.exec(String(data));
      if (!m) return { ok: false, text: 'Nút không hợp lệ.' };
      const p = pending.get(m[1]);
      if (!p) return { ok: false, text: 'Yêu cầu này đã hết hạn hoặc đã được trả lời.' };
      const risky = p.d.cls === 'exec' || p.d.cls === 'write' || p.d.cls === 'other';
      if (risky && !isAdmin(String(userId))) return { ok: false, text: 'Chỉ quản trị viên được duyệt việc này.' };
      if (m[2] === 'n') { await finish(m[1], false, false, 'user', userId, p.d.human ? '❌ Anh bỏ qua bước này.' : '❌ Đã từ chối.'); return { ok: true, text: p.d.human ? 'Đã bỏ qua.' : 'Đã từ chối.' }; }
      const remember = m[2] === 'r' && p.d.canRemember;
      await finish(m[1], true, remember, 'user', userId, p.d.human ? '✅ Anh đã làm xong, em làm tiếp.' : remember ? '✅ Đã cho phép (cả việc này).' : '✅ Đã cho phép.');
      return { ok: true, text: p.d.human ? 'Đã báo em làm tiếp.' : 'Đã cho phép.' };
    },
    // HỎI MÃ (OTP/mã xác thực): câu hỏi có d.human.code chờ chủ máy GÕ mã trả lời trong chat. Tin chữ của chủ máy chỉ gồm chữ số (3–10 số, cho phép cách/gạch)
    // → nhận làm mã cho câu hỏi đang chờ mới nhất của đúng chat đó, KHÔNG thành việc mới. Không có câu hỏi mã nào đang chờ → null (tin đi đường thường).
    answerText(chatId, userId, text) {
      const t = String(text || '').trim();
      if (!/^[0-9][0-9 .-]{1,14}[0-9]$/.test(t)) return null;
      const code = t.replace(/[^0-9]/g, '');
      if (code.length < 3 || code.length > 10) return null;
      let hit = null;
      for (const [id, p] of pending) if (p.d.human && p.d.human.code && String(p.target) === String(chatId)) hit = id;
      if (!hit) return null;
      if (!isAdmin(String(userId))) return { ok: false, text: 'Chỉ chủ máy được gửi mã.' };
      finish(hit, true, false, 'user', userId, '✅ Đã nhận mã, em đang nhập và làm tiếp.', code);
      return { ok: true, text: '✅ Em nhận mã rồi, đang nhập vào trang và làm tiếp.' };
    },
    hasCodeWait(chatId) { for (const p of pending.values()) if (p.d.human && p.d.human.code && String(p.target) === String(chatId)) return true; return false; },
    // Việc kết thúc/bị hủy: từ chối mọi câu hỏi còn treo của việc đó.
    cancelJob(jobId) {
      for (const [id, p] of [...pending]) if (p.job.id === jobId) finish(id, false, false, 'cancel', null, '🚫 Việc đã dừng.');
    },
    list,
    pendingCount() { return pending.size; },
    pendingJobIds() { return new Set([...pending.values()].map((p) => p.job.id)); },          // việc đang chờ chủ máy bấm duyệt (trạng thái "cần anh trả lời" của phiên)
    now,
  };
}

module.exports = { createApprovals };
