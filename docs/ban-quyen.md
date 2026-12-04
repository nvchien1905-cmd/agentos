# Bản quyền AgentOS — bán và thu tiền hằng năm tự động (SePay)

**Giá (chủ dự án chốt):** 6 THÁNG đầu MIỄN PHÍ kể từ lần kích hoạt đầu · các năm sau 1.990.000đ/năm · trọn đời 15.990.000đ.

## Cách hoạt động
1. Mỗi máy có **mã máy** `AOS` + 10 ký tự (băm của `/etc/machine-id`). Máy gọi `POST /api/check` lên máy chủ cấp phép mỗi 6 giờ; lần đầu máy chủ tạo thiết bị và tặng 183 ngày (6 tháng).
2. Máy chủ trả **giấy phép có chữ ký Ed25519** (khóa riêng chỉ ở máy chủ) + hai mã QR SePay (1 năm / trọn đời) đã điền sẵn số tiền và nội dung = mã máy.
3. Còn ≤30 ngày: `/banquyen` báo sắp hết hạn. Quá hạn: còn **7 ngày ân hạn** (bot vẫn chạy). Sau đó **khóa**: bot ngừng nhận việc/tin/canh Zalo (chỉ trả lời tin nhắn bằng thông tin gia hạn) và trang Cài đặt phủ màn hình khóa chỉ có mã QR.
4. Khách quét QR trả tiền → SePay gọi `POST /api/sepay` (Authorization: `Apikey <khóa>`) → máy chủ thấy mã máy trong nội dung → cộng 1 năm (hoặc trọn đời nếu ≥15.990.000đ) → máy khách đang khóa hỏi lại mỗi 20 giây nên mở lại trong ít phút. Giao dịch trùng (SePay gửi lại) không cộng hai lần.
- Chưa kích hoạt được (mất mạng ngay từ đầu): chạy thử 14 ngày rồi khóa. Mất mạng sau khi đã kích hoạt: dùng giấy phép đã lưu.
- **Máy của chủ không bị khóa**: chỉ bật khi có `LICENSE_URL` trong `/etc/agentos/orchestrator.env` (và các tệp `/etc/agentos/agents/*.env`).

## Dựng máy chủ cấp phép (VPS của chủ dự án)
```
node license-server/keygen.js ~/.agentos-update/license-private.pem   # chỉ làm MỘT lần (đã làm; khóa công khai ở orchestrator/src/license-public.pem)
PRIVATE_KEY_FILE=/opt/license/license-private.pem SEPAY_API_KEY=... BANK_ACC=<số tài khoản> BANK_NAME=<tên ngân hàng SePay, vd MBBank> ADMIN_KEY=... PORT=3600 node license-server/server.js
```
Đặt sau nginx + HTTPS (vd `https://banquyen.<tên miền>`). Trong SePay: **Tích hợp Webhooks** → URL `https://banquyen.<tên miền>/api/sepay`, kiểu xác thực **API Key**, chỉ gửi giao dịch **tiền vào**.
Quản trị: `GET /admin/devices`, `POST /admin/grant {code, years|life|revoke|restore}` (tiêu đề `x-admin-key`).

## Bật cho máy bán ra
Thêm `LICENSE_URL=https://banquyen.<tên miền>` (và `LICENSE_NAME=<tên khách>` nếu muốn) vào `/etc/agentos/orchestrator.env`, khởi động lại bot. `/banquyen` xem tình trạng.

## Giới hạn cần biết
- Mã nguồn nằm trên máy khách nên người rành kỹ thuật có thể gỡ phần kiểm tra; giá trị thật nằm ở cập nhật, hỗ trợ và dịch vụ chạy trên máy chủ của chủ dự án.
- Cài lại hệ điều hành đổi mã máy → máy chủ tạo thiết bị mới và tặng lại 6 tháng đầu. Muốn chặn: chủ dự án đối chiếu thủ công (`/admin/devices`) hoặc gắn mã máy với số điện thoại/hợp đồng khách khi bán.
- Cần luật sư/kế toán: hợp đồng ghi rõ hết hạn thì khóa, hóa đơn điện tử, thuế.
