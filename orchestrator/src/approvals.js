'use strict';
const { LABEL } = require('./policy');

// Quản lý yêu cầu xin quyền qua Telegram (nút bấm). Mỗi yêu cầu chờ tối đa timeoutMs rồi tự TỪ CHỐI.
//   ask(chatId, text, buttons) -> Promise<messageId>     buttons: [[{text, data}]]
//   edit(chatId, messageId, text) -> Promise
//   isAdmin(userId) -> bool        người không phải admin không duyệt được lệnh/ghi file/công cụ lạ
// Câu nhờ người nhắc tới mã OTP / mã xác thực / xác minh qua SMS → coi là cần MÃ (kể cả khi AI quên code=true)
const CODE_RE = /\b(otp|sms|m[ãa]\s*(x[áa]c\s*(th[ựu]c|minh)|otp|\d|s[ốo]|g[ửu]i|code)|verification|code|x[áa]c\s*minh\s*(s[ốo]\s*đi[ệe]n\s*tho[ạa]i|qua\s*(sms|tin\s*nh[ắa]n|đi[ệe]n\s*tho[ạa]i)))\b/i;
function createApprovals({ db, ask, edit, isAdmin, timeoutMs, log, now, askChat, snapshotFile, askInput, editText }) {
  log = log || (() => {});
  now = now || Date.now;
  isAdmin = isAdmin || (() => true);
  timeoutMs = timeoutMs || 300000;
  const pending = new Map();
  let seq = 0;
  // Ảnh chụp các yêu cầu đang chờ → trang Cài đặt (màn hình Việc AI) hiện và cho bấm duyệt ngay trên máy (qua control.js 'approval.answer')
  const list = () => [...pending.entries()].map(([id, p]) => ({ id, jobId: p.job.id, cls: p.d.cls, label: p.d.label || LABEL[p.d.cls] || 'Dùng công cụ', summary: String(p.d.summary || '').slice(0, 600), warn: p.d.warn || '', canRemember: !!p.d.canRemember, since: p.since }));
  const persist = () => { if (!snapshotFile) return; try { const f = require('fs'); const t = snapshotFile + '.tmp'; f.writeFileSync(t, JSON.stringify(list())); f.renameSync(t, snapshotFile); } catch (e) { /* bỏ qua */ } };

  const header = (job, d) => d.human ? '🙋 Việc #' + job.id + ' cần anh giúp một bước:\n' + d.summary + (wantsInput(d) ? '\n\n👉 Anh KHÔNG cần ra máy: chỉ cần NHẮN MÃ vào đây (gõ vào Ô NHẬP bên dưới, hoặc nhắn tin bình thường có mã, VD "663758"), em tự điền và làm tiếp. Lỡ tự nhập trên máy rồi thì bấm nút.' : '\n\n(Cần mã OTP thì anh chỉ cần nhắn mã vào đây; cần thông tin khác (số điện thoại, email...) thì TRẢ LỜI (reply) tin này — em tự điền.)') + (d.warn ? '\n\n' + d.warn : '') : '🔐 Việc #' + job.id + (job.lane === 'hook' ? ' (từ webhook)' : '') + ' xin quyền: ' + (d.label || LABEL[d.cls] || 'Dùng công cụ') + '\n' + d.summary +
    (d.warn ? '\n\n⚠️ ' + d.warn : '');

  // Câu nhờ người cần chủ máy ĐIỀN gì đó (mã OTP/mã xác thực...): AI bật code=true, hoặc nội dung nhắc tới mã/OTP → gửi kèm ô nhập Telegram
  const wantsInput = (d) => !!(d && d.human && (d.human.code || CODE_RE.test(String(d.summary || ''))));
  async function finish(id, allowed, remember, source, by, label, code) {
    const p = pending.get(id);
    if (!p) return false;
    pending.delete(id); persist();
    clearTimeout(p.timer);
    try { db.addAudit({ jobId: p.job.id, tool: p.tool, cls: p.d.cls, decision: allowed ? 'allow' : 'deny', source, summary: p.d.summary }); } catch (e) { log('ghi nhật ký lỗi: ' + e.message); }
    if (p.msgId) edit(p.target, p.msgId, header(p.job, p.d) + '\n\n' + label).catch(() => {});
    if (p.inputMsgId && editText) Promise.resolve().then(() => editText(p.target, p.inputMsgId, code ? '🔢 Đã nhận mã.' : '🔢 Ô nhập mã đã đóng.')).catch(() => {});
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
        Promise.resolve().then(() => ask(p.target, header(job, d) + (String(p.target) !== String(job.chat_id) ? '\n(việc của người dùng ' + job.chat_id + ')' : ''), [row])).then((mid) => {
          p.msgId = mid;
          if (askInput && wantsInput(d) && pending.has(id)) return Promise.resolve(askInput(p.target, '🔢 Việc #' + job.id + ': điền mã vào ô bên dưới rồi bấm gửi.', 'Nhập mã xác thực rồi bấm gửi')).then((im) => { if (pending.has(id)) p.inputMsgId = im; else if (editText) editText(p.target, im, '🔢 Ô nhập mã đã đóng.').catch(() => {}); }).catch((e) => log('không gửi được ô nhập mã: ' + e.message));
        }).catch((e) => {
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
    // HỎI MÃ (OTP/mã xác thực): MỌI câu nhờ người (d.human, kể cả khi AI quên code=true) nhận mã chủ máy GÕ trả lời trong chat. Tin chữ của chủ máy chỉ gồm chữ số (3–10 số, cho phép cách/gạch)
    // → nhận làm mã cho câu hỏi đang chờ mới nhất của đúng chat đó, KHÔNG thành việc mới. Không có câu hỏi mã nào đang chờ → null (tin đi đường thường).
    answerText(chatId, userId, text, replyTo) {
      const t = String(text || '').trim();
      if (replyTo) {                                            // trả lời đúng ô nhập mã của một câu đang chờ → nhận nguyên văn (mã có thể có chữ)
        for (const [id, p] of pending) if (p.d.human && String(p.target) === String(chatId) && ((p.inputMsgId && String(p.inputMsgId) === String(replyTo)) || (p.msgId && String(p.msgId) === String(replyTo)))) {
          if (!isAdmin(String(userId))) return { ok: false, text: 'Chỉ chủ máy được gửi mã.' };
          const isInput = p.inputMsgId && String(p.inputMsgId) === String(replyTo);
          const v = (isInput || wantsInput(p.d) ? t.replace(/\s+/g, '') : t.replace(/\s+/g, ' ')).slice(0, isInput || wantsInput(p.d) ? 64 : 500);
          if (!v || v.startsWith('/')) return { ok: false, text: 'Anh gõ mã vào ô rồi gửi lại giúp em.' };
          finish(id, true, false, 'user', userId, '✅ Đã nhận mã, em đang nhập và làm tiếp.', v);
          return { ok: true, text: '✅ Em nhận mã rồi, đang nhập vào trang và làm tiếp.' };
        }
      }
      // Tin chỉ có mã ("594 123") HOẶC câu ngắn có ĐÚNG MỘT dãy 4–8 số ("663758 em điền mã giúp anh") — số điện thoại 10 số không bị nhận nhầm
      let code = null;
      if (/^[0-9][0-9 .-]{1,14}[0-9]$/.test(t)) code = t.replace(/[^0-9]/g, '');
      else if (t.length <= 120 && !t.startsWith('/')) { const g = t.match(/(?<![0-9])[0-9]{4,8}(?![0-9])/g); if (g && g.length === 1 && !/[0-9]{9,}/.test(t)) code = g[0]; }
      if (!code) return null;
      if (code.length < 3 || code.length > 10) return null;
      let hit = null;
      for (const [id, p] of pending) if (p.d.human && String(p.target) === String(chatId)) hit = id;
      if (!hit) return null;
      if (!isAdmin(String(userId))) return { ok: false, text: 'Chỉ chủ máy được gửi mã.' };
      finish(hit, true, false, 'user', userId, '✅ Đã nhận mã, em đang nhập và làm tiếp.', code);
      return { ok: true, text: '✅ Em nhận mã rồi, đang nhập vào trang và làm tiếp.' };
    },
    hasCodeWait(chatId) { for (const p of pending.values()) if (p.d.human && String(p.target) === String(chatId)) return true; return false; },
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
