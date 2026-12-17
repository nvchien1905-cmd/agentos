'use strict';
// Việc kết thúc (xong hoặc lỗi giữa chừng, vd tiến trình AI bị tắt "Thoát với mã null") mà DANH SÁCH VIỆC của AI còn mục chưa xong
// → hệ thống TỰ GIAO phần còn dở, không phụ thuộc AI có nhớ chuyển thành /nhiemvu hay không (việc #29 bot POS: kế hoạch 8 phần, dừng ở phần 2).
// Không tự làm tiếp khi: chủ máy đã nhắn việc khác trong cùng cuộc trò chuyện, AI đang HỎI chủ máy, chủ máy hủy, việc hệ thống/nền/nhiệm vụ.
// Có trần: mỗi chuỗi tối đa MAX_CHAIN lần, mỗi ngày tối đa MAX_DAY lần (tránh chạy vòng vòng).
const { isQuietJob } = require('./quiet');

const MAX_CHAIN = 20;
const MAX_DAY = 30;
const KEY = 'autocont:pending';
const MARK_RE = /^Tự làm tiếp việc #(\d+)(?: \[lần (\d+)\])?/;
const ORIG = 'Yêu cầu gốc:\n';

const openOf = (todos) => (Array.isArray(todos) ? todos.filter((t) => t && t.s !== 'completed') : []);

// AI kết thúc bằng câu hỏi cho chủ máy → đang chờ trả lời, KHÔNG tự chạy tiếp
function asksOwner(text) {
  const tail = String(text || '').trim().slice(-600);
  return /\?\s*\**\s*$/.test(tail) || /\?[^\n]{0,80}$/.test(tail) || /(anh|chị|bạn)\s+(chọn|quyết|cho em biết|muốn em|xác nhận|duyệt)/i.test(tail);
}

// Dựng lời giao việc tiếp. Trả { prompt, round } hoặc null nếu đã quá trần.
function buildPrompt(job, todos, reason, killed) {
  let original = String(job.prompt || ''), round = 1, rootId = job.id;
  const m = MARK_RE.exec(original);
  if (m) { rootId = Number(m[1]); round = (Number(m[2]) || 1) + 1; }
  const k = original.indexOf(ORIG);
  if ((m || /^Tiếp tục việc #\d+/.test(original)) && k >= 0) original = original.slice(k + ORIG.length);
  if (round > MAX_CHAIN) return null;
  const open = openOf(todos);
  const list = (todos || []).slice(0, 25).map((t) => (t.s === 'completed' ? '✅ ' : t.s === 'in_progress' ? '▶️ ' : '⬜ ') + t.c).join('\n');
  const prompt = 'Tự làm tiếp việc #' + rootId + (round > 1 ? ' [lần ' + round + ']' : '') + ' — lần trước ' + reason + (todos.length ? ' khi kế hoạch còn ' + open.length + '/' + todos.length + ' mục chưa xong.\n' + 'Danh sách việc lần trước:\n' + list + '\n' : ' giữa chừng.\n') +
    (killed ? 'Lần trước TIẾN TRÌNH AI BỊ DỪNG ĐỘT NGỘT (bị gửi tín hiệu dừng). KHÔNG dùng pkill/killall/fuser -k theo mẫu rộng (node, claude, chrome, cổng…) — chỉ dừng/khởi động lại đúng dịch vụ hoặc đúng PID của mình. Trợ lý phụ lần trước có thể vẫn đang chạy: kiểm tra bằng subcli.js list trước khi giao lại.\n' : '') +
    'HÃY KIỂM TRA TRẠNG THÁI HIỆN TẠI (tệp, kết quả, trợ lý phụ còn chạy không) trước, chỉ làm phần CÒN DỞ, đừng làm lại phần đã xong. Lập lại danh sách việc (todo) cho phần còn lại và làm liên tục tới khi xong. ' +
    'Nếu thật sự cần chủ máy quyết điều gì thì hỏi ngắn gọn rồi dừng. Nếu việc cần nhiều giờ/nhiều ngày thì chuyển thành nhiệm vụ dài ngày bằng bot_command "/nhiemvu <mục tiêu đầy đủ>".\n' + ORIG + original;
  return { prompt, round, rootId };
}

function createAutoContinue({ db, log, now = Date.now, notify, submit, readTodos }) {
  const load = () => { try { return JSON.parse(db.kvGet(KEY) || '[]'); } catch (e) { return []; } };
  const save = (list) => db.kvSet(KEY, JSON.stringify(list.slice(-50)));
  const day = () => new Date(now() + 7 * 3600000).toISOString().slice(0, 10);

  function eligible(job) {
    if (!job || !job.prompt || job.council) return false;
    if ((job.lane || 'main') !== 'main') return false;
    if (String(job.chat_id).startsWith('sys:') || isQuietJob(job)) return false;
    return true;
  }

  return {
    // Gọi khi một việc kết thúc. outcome: 'done' | 'error' | 'stalled' | 'timedOut'
    consider(job, outcome, res) {
      if (!eligible(job) || !['done', 'error', 'stalled', 'timedOut'].includes(outcome)) return false;
      if (outcome === 'done' && asksOwner(res && res.text)) return false;
      const list = load().filter((p) => p.jobId !== job.id);
      const reason = outcome === 'done' ? 'kết thúc lượt làm' : outcome === 'stalled' ? 'bị ngắt do AI im lặng quá lâu (mạng chập chờn?)' : outcome === 'timedOut' ? 'chạm trần thời gian một việc' : 'dừng giữa chừng vì lỗi (' + String((res && res.error) || 'không rõ').slice(0, 80) + ')';
      const m = MARK_RE.exec(String(job.prompt)), round = m ? (Number(m[2]) || 1) + 1 : 1;
      const delay = outcome === 'done' ? 60000 : outcome === 'stalled' ? 10 * 60000 : Math.min(30, 2 * round) * 60000;
      const killed = outcome === 'error' && !!(res && (res.signal || /bị dừng đột ngột|Thoát với mã null/.test(String(res.error || ''))));
      list.push({ jobId: job.id, at: now() + (killed ? 30000 : delay), reason, killed });
      save(list);
      return true;
    },
    async tick() {
      const list = load();
      if (!list.length) return;
      const due = list.filter((p) => p.at <= now()), rest = list.filter((p) => p.at > now());
      if (!due.length) return;
      save(rest);
      for (const p of due) {
        const job = db.getJob(p.jobId);
        if (!job || !eligible(job)) continue;
        if (db.lastJobId(db.scopeOf(job)) !== job.id) { log('việc #' + job.id + ': có việc mới trong cuộc trò chuyện → không tự làm tiếp'); continue; }
        let todos = null; try { todos = await readTodos(job.id); } catch (e) { /* bỏ */ }
        const open = openOf(todos);
        if (!p.killed && (!todos || todos.length < 2 || !open.length)) continue;     // bị dừng đột ngột: làm tiếp kể cả khi AI chưa kịp lập danh sách việc
        if (p.killed && todos && todos.length && !open.length) continue;            // kế hoạch đã xong hết thì thôi
        todos = todos || [];
        const st = (() => { try { return JSON.parse(db.kvGet('autocont:day') || '{}'); } catch (e) { return {}; } })();
        const n = st.day === day() ? st.n || 0 : 0;
        if (n >= MAX_DAY) { log('tự làm tiếp: đã đủ ' + MAX_DAY + ' lần hôm nay, bỏ qua việc #' + job.id); continue; }
        const b = buildPrompt(job, todos, p.reason, p.killed);
        if (!b) { await notify(job.chat_id, '⏸️ Việc #' + job.id + ' đã tự làm tiếp ' + MAX_CHAIN + ' lần mà vẫn chưa xong' + (open.length ? ' (còn ' + open.length + ' mục)' : '') + '. Em dừng để anh xem lại; gõ "tiếp tục" nếu muốn em làm tiếp.').catch(() => {}); continue; }
        db.kvSet('autocont:day', JSON.stringify({ day: day(), n: n + 1 }));
        const id = submit(job, b.prompt);
        log('tự làm tiếp việc #' + b.rootId + ' lần ' + b.round + ' → việc #' + id + ' (còn ' + open.length + '/' + todos.length + ' mục)');
        await notify(job.chat_id, '🔁 Việc #' + job.id + ' ' + p.reason + (todos.length ? ' khi kế hoạch còn ' + open.length + '/' + todos.length + ' mục chưa xong' : '') + ' — em tự làm tiếp (việc #' + id + ').').catch(() => {});
      }
    },
  };
}

module.exports = { createAutoContinue, buildPrompt, asksOwner, MAX_CHAIN, MAX_DAY };
