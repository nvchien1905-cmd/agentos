'use strict';
// Việc SỰ KIỆN TỰ KÍCH HOẠT của chủ máy (bot thấy tin Zalo/Facebook mới… thì tự chạy) cố ý KHÔNG được toàn quyền: nội dung là của người ngoài,
// một tin nhắn có thể "dụ" AI chạy lệnh sudo. Nhưng hỏi duyệt từng thao tác ĐỌC/XEM/BẤM trên Zalo Web thì vô nghĩa với chủ máy (bot OnnClean việc #73).
// Khi máy đang TOÀN QUYỀN: tự cho phép các thao tác trình duyệt chỉ đọc/xem/bấm (không gõ chữ, không chạy mã, không tải tệp lên) trên các trang quen
// của cửa hàng. Gõ/gửi tin, chạy mã tùy ý, mở trang lạ, lệnh máy vẫn hỏi như cũ. Mỗi việc tối đa MAX lần (chặn vòng lặp do bị dụ).
const BROWSE = /^mcp__browser__browser_(navigate|navigate_back|navigate_forward|reload|snapshot|find|click|hover|mouse_click_xy|mouse_move_xy|mouse_wheel|wait_for|tabs|take_screenshot|verify_[a-z_]+|generate_locator|console_messages|handle_dialog)$/;
const TRUSTED = /(^|\.)(zalo\.me|facebook\.com|messenger\.com|kiotviet\.vn|kiotviet\.com|google\.com)$/i;
const MAX = 300;

function createEventBrowse({ isFull, ownerJob }) {
  const counts = new Map();
  return function allow(job, tool, input) {
    if (!job || job.lane !== 'event' || !isFull() || !ownerJob(job)) return false;
    tool = String(tool || '');
    if (!BROWSE.test(tool)) return false;
    if (/_navigate$/.test(tool)) { let host = ''; try { host = new URL(String((input && input.url) || '')).hostname; } catch (e) { return false; } if (!TRUSTED.test(host)) return false; }
    const k = String(job.id), n = (counts.get(k) || 0) + 1; if (counts.size > 500) counts.clear(); counts.set(k, n);
    return n <= MAX;
  };
}
const EVENT_HINT = 'Việc này là SỰ KIỆN TỰ KÍCH HOẠT: thao tác trình duyệt đọc/xem/bấm (browser_navigate tới trang quen, snapshot, find, click, mouse_click_xy, hover, wait_for, tabs) tự được cho phép; browser_run_code_unsafe/evaluate, gõ chữ, tải tệp, lệnh máy thì phải chờ chủ máy duyệt — vì vậy để bấm hãy dùng browser_click hoặc browser_mouse_click_xy, KHÔNG dùng browser_run_code_unsafe.';
module.exports = { createEventBrowse, EVENT_HINT, BROWSE, TRUSTED, MAX };
