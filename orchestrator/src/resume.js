'use strict';
// Việc đang chạy bị ngắt khi tắt dịch vụ (cập nhật AgentOS / hệ điều hành, khởi động lại máy) → khởi động lại thì TỰ LÀM TIẾP.
// Trả { prompt, round } nếu nên tự làm tiếp, null nếu không.
const MAX_ROUNDS = 3;            // tắt ĐỘT NGỘT (treo/mất điện): tự làm tiếp tối đa 3 lần (tránh vòng lặp nếu chính việc đó làm dịch vụ sập)
const MAX_ROUNDS_GRACEFUL = 12;  // tắt ÊM (cập nhật/khởi động lại máy): một lần cập nhật đã khởi động lại 2–3 lần liền nên 3 lần là quá ít (việc #17 bị bỏ dở) — vẫn có trần để không lặp vô hạn
const GRACE_MS = 6 * 3600000;    // tắt êm (có ghi stopped_at) và bật lại trong 6 giờ → làm tiếp dù việc đã chạy lâu
const FRESH_MS = 2 * 3600000;    // tắt đột ngột (mất điện, treo): chỉ làm tiếp việc mới tạo trong 2 giờ
const MAX_JOBS = 5;

function resumePlan(j, { stoppedAt, now, count }) {
  if (!j || !j.prompt || String(j.chat_id).startsWith('sys:') || (j.lane || 'main') !== 'main') return null;
  if (count > MAX_JOBS) return null;
  const graceful = stoppedAt && now - stoppedAt < GRACE_MS;
  const fresh = j.created_at && now - Number(j.created_at) < FRESH_MS;
  if (!graceful && !fresh) return null;
  let original = String(j.prompt), round = 1;
  const m = /^Tiếp tục việc #\d+(?: \[lần (\d+)\])?/.exec(original);
  if (m) {
    round = (Number(m[1]) || 1) + 1;
    const k = original.indexOf('Yêu cầu gốc:\n');
    if (k >= 0) original = original.slice(k + 'Yêu cầu gốc:\n'.length);
  }
  if (round > (graceful ? MAX_ROUNDS_GRACEFUL : MAX_ROUNDS)) return null;
  const prompt = 'Tiếp tục việc #' + j.id + (round > 1 ? ' [lần ' + round + ']' : '') + ' (trước đó bị ngắt do máy/dịch vụ khởi động lại, vd cập nhật hệ thống). HÃY KIỂM TRA TRẠNG THÁI HIỆN TẠI (tệp đã tạo, việc đã làm) trước, chỉ làm phần CÒN DỞ, đừng lặp lại việc đã xong hay làm hai lần. ĐỪNG khởi động lại dịch vụ agentos-orchestrator trong lúc làm (sẽ ngắt chính việc này); cần khởi động lại thì làm ở bước cuối, sau khi đã trả lời xong.\nYêu cầu gốc:\n' + original;
  return { prompt, round };
}
module.exports = { resumePlan, MAX_ROUNDS, MAX_ROUNDS_GRACEFUL };
