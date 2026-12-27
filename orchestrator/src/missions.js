'use strict';
const fs = require('fs');
const path = require('path');

// NHIỆM VỤ DÀI NGÀY (bot tự chủ): chủ máy giao MỘT mục tiêu lớn, bot tự lập kế hoạch, tự chia việc, tự xử lý vấn đề phát sinh
// và làm liên tục nhiều PHIÊN nối tiếp nhau (tối đa 100 ngày) tới khi xong; mỗi tối báo tiến độ, xong thì báo kết quả.
//   /nhiemvu <mục tiêu>          giao nhiệm vụ mới (AI cũng tự gọi lệnh này qua bot_command khi chủ máy giao việc lớn bằng lời)
//   /nhiemvu                     danh sách · /nhiemvu xem <số> (tiến độ ngay) · /nhiemvu dung <số> · /nhiemvu tiep <số> · /nhiemvu huy <số>
//   /nhiemvu tl <số> <trả lời>   trả lời câu hỏi khi bot bị chặn (cần tiền, mật khẩu, quyết định không đảo ngược được)
//   /nhiemvu baocao 20:00        đổi giờ báo tiến độ hằng ngày
// Trí nhớ của nhiệm vụ nằm trong TỆP (không phụ thuộc một phiên AI): <thư mục>/KE-HOACH.md, NHAT-KY.md, TRANG-THAI.json, KET-QUA/.
// Mỗi phiên là một việc làn 'bg' (chạy song song, chủ máy vẫn nhắn bot bình thường), câu lệnh bắt đầu bằng [NHIỆM VỤ #n] → hiện thẻ "Đang làm…" có tiêu đề nhiệm vụ, không gửi câu trả lời thô; xong mỗi phiên bộ điều phối đọc TRANG-THAI.json và báo tiến độ.
const KEY = 'missions';
const DAY = 86400000, MAX_DAYS = 100, GAP_MS = 60000, MAX_ROUNDS_PER_DAY = 48, MAX_ACTIVE = 10;
const MARK_RE = /^\[NHIỆM VỤ #(\d+)\]/;
const pad = (n) => String(n).padStart(2, '0');
const vn = (t) => new Date(t + 7 * 3600000);
const vnDay = (t) => { const d = vn(t); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
const vnHM = (t) => { const d = vn(t); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); };
const noAcc = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const cut = (s, n) => { s = String(s == null ? '' : s).trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const isMissionJob = (job) => MARK_RE.test(String((job && job.prompt) || ''));

function createMissions(o) {
  const db = o.db, log = o.log || (() => {}), now = o.now || Date.now;
  const notify = o.notify || (async () => {}), submit = o.submit, getJob = o.getJob, baseDir = o.baseDir;
  const load = () => { try { const j = JSON.parse(db.kvGet(KEY) || '{}'); return { seq: j.seq || 0, list: Array.isArray(j.list) ? j.list : [], reportAt: j.reportAt || o.reportAt || '20:00' }; } catch (e) { return { seq: 0, list: [], reportAt: o.reportAt || '20:00' }; } };
  const save = (s) => db.kvSet(KEY, JSON.stringify(s));
  const dayNo = (m, t) => Math.floor(((t || now()) - m.createdAt) / DAY) + 1;
  const readState = (m) => { try { const j = JSON.parse(fs.readFileSync(path.join(m.dir, 'TRANG-THAI.json'), 'utf8')); return j && typeof j === 'object' ? j : null; } catch (e) { return null; } };
  const tell = (m, text) => notify(m.chatId, text).catch((e) => log('nhiệm vụ #' + m.id + ': không gửi được tin: ' + e.message));

  function promptFor(m) {
    const t = now(), answers = (m.answers || []).slice(-5).map((a) => '- ' + vnDay(a.at) + ' ' + vnHM(a.at) + ': ' + a.text).join('\n');
    return '[NHIỆM VỤ #' + m.id + '] Ngày ' + dayNo(m, t) + '/' + MAX_DAYS + ', phiên thứ ' + ((m.rounds || 0) + 1) + '.\n' +
      'Bạn là AGENT TỰ CHỦ 100% đang thực hiện một NHIỆM VỤ DÀI NGÀY cho chủ máy. Chủ máy chỉ giao việc và nhận kết quả: bạn TỰ tư duy, lập kế hoạch, chia giai đoạn, chọn cách làm, ' +
      'tự xử lý mọi lỗi/vấn đề phát sinh (thử cách khác, tự tra cứu, tự sửa) và làm tới khi XONG. KHÔNG hỏi chủ máy những gì tự quyết được.\n' +
      'MỤC TIÊU:\n' + m.goal + '\n\n' +
      'THƯ MỤC NHIỆM VỤ (trí nhớ giữa các phiên, phiên trước không còn trong đầu bạn): ' + m.dir + '\n' +
      '- KE-HOACH.md: kế hoạch tổng (giai đoạn → việc nhỏ có ô [ ]/[x]). CHƯA có thì việc đầu tiên là phân tích mục tiêu và lập kế hoạch chi tiết, ước lượng thời gian.\n' +
      '- NHAT-KY.md: mỗi phiên thêm 1 mục "## <ngày giờ> — phiên N": đã làm gì, kết quả, vấn đề gặp + cách xử lý, việc tiếp theo.\n' +
      '- KET-QUA/: sản phẩm cuối (hoặc ghi rõ đường dẫn nơi sản phẩm nằm).\n' +
      'ĐẦU PHIÊN: đọc KE-HOACH.md, phần cuối NHAT-KY.md và TRANG-THAI.json, kiểm tra trạng thái thật (tệp, dịch vụ, mã nguồn) rồi làm tiếp phần CÒN DỞ, không làm lại việc đã xong.\n' +
      'TRONG PHIÊN: làm MỘT ĐỢT vừa phải rồi kết thúc phiên (mục tiêu ≤ 60–90 phút; VD làm video: 3–5 video mỗi phiên, dựng TỪNG VIDEO MỘT), lưu kết quả dọc đường, ghi tiến độ rồi dừng — bộ điều phối tự mở phiên sau sau 1 phút. Phiên ngắn: cập nhật/khởi động lại máy giữa chừng chỉ mất phần đợt đang dở, chủ máy thấy tiến độ đều. ' +
      'Việc nặng máy (dựng video hàng loạt) mà chủ máy không cần gấp: có thể xếp lịch chạy giờ máy rảnh (đêm) bằng status "sleep" + "until". Không khởi động lại dịch vụ agentos-* của bot.\n' +
      'CUỐI PHIÊN (bắt buộc): cập nhật KE-HOACH.md, NHAT-KY.md và GHI ĐÈ TRANG-THAI.json đúng dạng JSON:\n' +
      '{"status":"running|sleep|blocked|done","percent":0-100,"today":"hôm nay đã làm được gì (1-3 câu)","next":"bước tiếp theo","until":"ISO giờ VN khi status=sleep (phải chờ tới lúc đó, vd chờ dữ liệu ngày mai)","question":"câu hỏi khi status=blocked","result":"khi done: tóm tắt kết quả + đường dẫn sản phẩm"}\n' +
      '- running: còn việc, bộ điều phối tự mở phiên tiếp ngay. sleep: chưa làm tiếp được tới giờ "until". done: đã xong HẲN và đã tự kiểm tra kết quả.\n' +
      '- blocked: CHỈ khi thật sự cần chủ máy (trả tiền/mua, mật khẩu/đăng nhập, quyết định không đảo ngược được như xoá dữ liệu thật hay gửi tin cho khách). Trước khi blocked hãy làm hết những phần khác không phụ thuộc câu trả lời.\n' +
      (answers ? '\nCHỦ MÁY ĐÃ TRẢ LỜI:\n' + answers + '\n' : '') +
      (m.lastError ? '\nPhiên trước lỗi: ' + cut(m.lastError, 300) + ' — kiểm tra và tìm cách khác.\n' : '') +
      'Trả lời cuối phiên: 1-2 câu tóm tắt (chủ máy không đọc trực tiếp, tiến độ gửi từ TRANG-THAI.json).';
  }

  function create(chatId, goal) {
    const s = load();
    if (s.list.filter((m) => ['active', 'waiting'].includes(m.status)).length >= MAX_ACTIVE) return { error: 'Đang có ' + MAX_ACTIVE + ' nhiệm vụ chạy; dừng/huỷ bớt (/nhiemvu) rồi giao thêm.' };
    const id = ++s.seq, t = now();
    const dir = path.join(baseDir, 'nv-' + id);
    try { fs.mkdirSync(path.join(dir, 'KET-QUA'), { recursive: true }); fs.writeFileSync(path.join(dir, 'MUC-TIEU.md'), '# Nhiệm vụ #' + id + '\n\nGiao lúc ' + vnDay(t) + ' ' + vnHM(t) + '\n\n' + goal + '\n'); } catch (e) { return { error: 'Không tạo được thư mục nhiệm vụ: ' + e.message }; }
    const m = { id, chatId: String(chatId), goal: String(goal).slice(0, 8000), createdAt: t, status: 'active', dir, jobId: null, nextAt: t, rounds: 0, fails: 0, roundsDay: {}, answers: [], state: null };
    s.list.push(m); save(s); log('nhiệm vụ #' + id + ' mới: ' + cut(goal, 120));
    return { m };
  }

  function finishRound(m, job) {
    const t = now(); m.jobId = null;
    if (job.status === 'cancelled') { m.status = 'paused'; tell(m, '⏸ Nhiệm vụ #' + m.id + ' đã TẠM DỪNG vì phiên đang chạy bị huỷ. Gõ /nhiemvu tiep ' + m.id + ' để làm tiếp, /nhiemvu huy ' + m.id + ' để bỏ hẳn.'); return; }
    if (job.status === 'interrupted') { m.nextAt = t + 5000; return; }                                       // máy khởi động lại: mở phiên tiếp, tệp vẫn còn
    if (job.status !== 'done') {
      m.fails = (m.fails || 0) + 1; m.lastError = job.error || job.status;
      m.nextAt = t + Math.min(60, 5 * m.fails) * 60000;
      if (m.fails === 3 || m.fails % 10 === 0) tell(m, '⚠️ Nhiệm vụ #' + m.id + ': ' + m.fails + ' phiên liên tiếp bị lỗi (' + cut(m.lastError, 200) + '). Em vẫn tự thử lại sau ' + Math.min(60, 5 * m.fails) + ' phút.');
      return;
    }
    m.fails = 0; m.lastError = null;
    const st = readState(m);
    if (!st) { m.lastError = 'phiên trước KHÔNG ghi TRANG-THAI.json'; m.nextAt = t + GAP_MS; return; }
    m.state = { status: st.status, percent: Math.max(0, Math.min(100, Number(st.percent) || 0)), today: cut(st.today, 600), next: cut(st.next, 400), at: t };
    const s0 = String(st.status || 'running');
    if (s0 === 'done') {
      m.status = 'done'; m.doneAt = t;
      tell(m, '✅ NHIỆM VỤ #' + m.id + ' ĐÃ XONG (sau ' + dayNo(m, t) + ' ngày, ' + m.rounds + ' phiên)\n🎯 ' + cut(m.goal, 200) + '\n\n' + cut(st.result || st.today, 2500) + '\n\n📁 Hồ sơ: ' + m.dir);
    } else if (s0 === 'blocked') {
      m.status = 'waiting'; m.question = cut(st.question || st.next, 1500);
      tell(m, '❓ Nhiệm vụ #' + m.id + ' cần anh quyết:\n' + m.question + '\n\nTrả lời: /nhiemvu tl ' + m.id + ' <câu trả lời> (hoặc nhắn bình thường, em chuyển giúp).');
    } else if (s0 === 'sleep') {
      const u = Date.parse(st.until || ''); m.nextAt = Number.isFinite(u) && u > t ? Math.min(u, t + 3 * DAY) : t + 3600000;
      tell(m, roundMsg(m) + '\n💤 Nghỉ tới ' + vnDay(m.nextAt) + ' ' + vnHM(m.nextAt) + ' rồi làm tiếp.');
    } else {
      m.nextAt = t + GAP_MS;
      tell(m, roundMsg(m) + '\n⏭ Phiên sau bắt đầu sau 1 phút.');   // báo sau MỖI phiên (chủ máy muốn thấy bot đang chạy, không chạy ngầm)
    }
  }
  function roundMsg(m) {
    const st = m.state || {}, p = st.percent || 0, bar = '▓'.repeat(Math.round(p / 10)) + '░'.repeat(10 - Math.round(p / 10));
    return '📈 Nhiệm vụ #' + m.id + ' · xong phiên ' + (m.rounds || 0) + '\n' + bar + ' ' + p + '%' + (st.today ? '\n✔️ ' + st.today : '') + (st.next ? '\n➡️ Tiếp: ' + st.next : '');
  }

  function report(m, t) {
    const st = m.state || {}, d = vnDay(t), today = (m.roundsDay || {})[d] || 0;
    const bar = (p) => '▓'.repeat(Math.round(p / 10)) + '░'.repeat(10 - Math.round(p / 10));
    const label = { active: 'đang làm', waiting: 'chờ anh trả lời', paused: 'tạm dừng', done: 'xong', cancelled: 'đã huỷ', expired: 'hết hạn' }[m.status] || m.status;
    return '📊 Nhiệm vụ #' + m.id + ' — ngày ' + dayNo(m, t) + ' (' + label + ')\n🎯 ' + cut(m.goal, 160) + '\n' +
      bar(st.percent || 0) + ' ' + (st.percent || 0) + '%\n' +
      (st.today ? '✔️ Đã làm: ' + st.today + '\n' : '') + (st.next ? '➡️ Tiếp theo: ' + st.next + '\n' : '') +
      (m.status === 'waiting' ? '❓ Đang chờ anh: ' + cut(m.question, 400) + '\n' : '') +
      '🔁 Hôm nay ' + today + ' phiên · tổng ' + (m.rounds || 0) + ' phiên' + (m.fails ? ' · ' + m.fails + ' lỗi liên tiếp' : '');
  }

  async function tick() {
    const s = load(), t = now(), d = vnDay(t);
    let dirty = false;
    for (const m of s.list) {
      if (!['active', 'waiting', 'paused'].includes(m.status)) continue;
      if (m.jobId) {
        const j = getJob(m.jobId);
        if (!j) { m.jobId = null; m.nextAt = t; dirty = true; }
        else if (!['queued', 'running'].includes(j.status)) { finishRound(m, j); dirty = true; }
        else continue;
      }
      if (m.status === 'active' && t - m.createdAt > MAX_DAYS * DAY) {
        m.status = 'expired'; dirty = true; tell(m, '⌛ Nhiệm vụ #' + m.id + ' đã chạy đủ ' + MAX_DAYS + ' ngày nên em dừng lại.\n' + report(m, t) + '\nMuốn làm tiếp: /nhiemvu tiep ' + m.id);
        continue;
      }
      // báo tiến độ hằng ngày (không tốn AI: đọc từ TRANG-THAI.json)
      if (m.status !== 'paused' && vnHM(t) >= s.reportAt && m.lastReportDay !== d && t - m.createdAt > 3600000) { m.lastReportDay = d; dirty = true; tell(m, report(m, t)); }
      if (m.status !== 'active' || m.jobId || t < (m.nextAt || 0)) continue;
      m.roundsDay = m.roundsDay || {};
      if ((m.roundsDay[d] || 0) >= MAX_ROUNDS_PER_DAY) continue;
      try {
        m.jobId = submit(m.chatId, promptFor(m)); m.rounds = (m.rounds || 0) + 1;
        m.roundsDay = { [d]: (m.roundsDay[d] || 0) + 1 }; dirty = true;
        log('nhiệm vụ #' + m.id + ': mở phiên ' + m.rounds + ' (việc #' + m.jobId + ')');
      } catch (e) { m.nextAt = t + 5 * 60000; dirty = true; log('nhiệm vụ #' + m.id + ': không giao được phiên: ' + e.message); }
    }
    if (dirty) { const cur = load(); cur.list = s.list; cur.seq = Math.max(cur.seq, s.seq); save(cur); }
  }

  const find = (s, n) => s.list.find((m) => m.id === Number(n));
  function command(arg, ctx) {
    arg = String(arg || '').trim();
    const chatId = String((ctx && ctx.chatId) || '');
    const s = load(), mm = /^(\S+)\s*(\d+)?\s*([\s\S]*)$/.exec(arg) || [], w = noAcc(mm[1] || '');
    if (!arg || /^(ds|danhsach|list)$/.test(w)) {
      const live = s.list.filter((m) => !['cancelled'].includes(m.status)).slice(-15);
      if (!live.length) return '🎯 Chưa có nhiệm vụ dài ngày nào.\nGiao việc: /nhiemvu <mục tiêu> (vd: /nhiemvu Xây phần mềm bán hàng như KiotViet, chạy được trên web). Em tự lập kế hoạch, làm liên tục tới khi xong (tối đa ' + MAX_DAYS + ' ngày) và báo tiến độ mỗi ngày lúc ' + s.reportAt + '.';
      return '🎯 Nhiệm vụ dài ngày (báo tiến độ lúc ' + s.reportAt + ' mỗi ngày):\n' + live.map((m) => '#' + m.id + ' · ' + ({ active: '▶️', waiting: '❓', paused: '⏸', done: '✅', expired: '⌛' }[m.status] || '') + ' ' + ((m.state && m.state.percent) || 0) + '% · ngày ' + dayNo(m) + ' · ' + cut(m.goal, 70)).join('\n') +
        '\n\n/nhiemvu xem <số> · dung <số> · tiep <số> · huy <số> · tl <số> <trả lời> · baocao 20:00';
    }
    if (w === 'baocao') { const hm = /^(\d{1,2})(?:[:hH](\d{2})?)?$/.exec(arg.replace(/^\S+\s*/, '').trim()); const v = hm && Number(hm[1]) < 24 ? pad(Number(hm[1])) + ':' + pad(Number(hm[2] || 0)) : null; if (!v) return 'Cách dùng: /nhiemvu baocao 20:00'; s.reportAt = v; save(s); return '✅ Từ nay báo tiến độ nhiệm vụ lúc ' + v + ' mỗi ngày.'; }
    if (['xem', 'dung', 'tiep', 'huy', 'tl', 'traloi'].includes(w)) {
      const m = find(s, mm[2]); if (!m) return 'Không thấy nhiệm vụ #' + (mm[2] || '?') + '. Gõ /nhiemvu để xem danh sách.';
      const t = now();
      if (w === 'xem') return report(m, t) + '\n📁 ' + m.dir;
      if (w === 'dung') { if (!['active', 'waiting'].includes(m.status)) return 'Nhiệm vụ #' + m.id + ' không đang chạy.'; m.status = 'paused'; save(s); if (m.jobId && o.cancelJob) o.cancelJob(m.jobId); return '⏸ Đã tạm dừng nhiệm vụ #' + m.id + '. Làm tiếp: /nhiemvu tiep ' + m.id; }
      if (w === 'tiep') { if (m.status === 'done' || m.status === 'cancelled') return 'Nhiệm vụ #' + m.id + ' đã ' + (m.status === 'done' ? 'xong' : 'huỷ') + '. Giao việc mới: /nhiemvu <mục tiêu>'; if (m.status === 'expired') m.createdAt = t - (MAX_DAYS - 30) * DAY; m.status = 'active'; m.nextAt = t; m.fails = 0; save(s); return '▶️ Nhiệm vụ #' + m.id + ' làm tiếp ngay.'; }
      if (w === 'huy') { m.status = 'cancelled'; save(s); if (m.jobId && o.cancelJob) o.cancelJob(m.jobId); return '🗑 Đã huỷ nhiệm vụ #' + m.id + ' (hồ sơ vẫn giữ ở ' + m.dir + ').'; }
      const ans = String(mm[3] || '').trim(); if (!ans) return 'Cách dùng: /nhiemvu tl ' + m.id + ' <câu trả lời>';
      m.answers = (m.answers || []).concat([{ at: t, text: ans.slice(0, 3000) }]).slice(-20);
      try { fs.appendFileSync(path.join(m.dir, 'NHAT-KY.md'), '\n## ' + vnDay(t) + ' ' + vnHM(t) + ' — CHỦ MÁY TRẢ LỜI\n' + ans + '\n'); } catch (e) { /* bỏ qua */ }
      if (m.status === 'waiting' || m.status === 'paused') { m.status = 'active'; m.question = null; }
      m.nextAt = t; save(s); return '✅ Đã chuyển câu trả lời cho nhiệm vụ #' + m.id + ', em làm tiếp ngay.';
    }
    const r = create(chatId, arg);
    if (r.error) return '⚠️ ' + r.error;
    return '🎯 Đã nhận NHIỆM VỤ #' + r.m.id + '. Em tự lập kế hoạch, làm liên tục tới khi xong (tối đa ' + MAX_DAYS + ' ngày), chỉ hỏi anh khi thật sự cần (tiền, mật khẩu, việc không đảo ngược được).\n📊 Báo tiến độ mỗi ngày lúc ' + s.reportAt + ' · xem ngay: /nhiemvu xem ' + r.m.id + ' · dừng: /nhiemvu dung ' + r.m.id + '\n📁 Hồ sơ: ' + r.m.dir;
  }

  // Câu đang chờ chủ máy (để AI trò chuyện biết mà chuyển câu trả lời)
  const waitingText = (chatId) => load().list.filter((m) => m.status === 'waiting' && (!chatId || m.chatId === String(chatId))).map((m) => '#' + m.id + ': ' + cut(m.question, 200)).join(' | ');
  return { tick, command, create, list: () => load().list, waitingText, promptFor };
}

module.exports = { createMissions, isMissionJob, MARK_RE, MAX_DAYS };
