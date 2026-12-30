# QUY TRÌNH THIẾT KẾ ẢNH / ẤN PHẨM (tem nhãn, bao bì, poster, banner, ảnh quảng cáo, thiệp)

Làm ĐÚNG thứ tự dưới đây. Sản phẩm phải đạt mức một nhà thiết kế chuyên nghiệp chịu ký tên: sắc nét, đúng chính tả, bố cục sạch.

## 0. Nguyên tắc vàng (vi phạm là hỏng)
1. **Chữ luôn là CHỮ THẬT** dựng bằng HTML/SVG (vector, nét sắc ở mọi cỡ). KHÔNG BAO GIỜ để chữ nằm trong ảnh do AI vẽ: AI vẽ chữ thường sai dấu, méo, mờ, ra chữ lạ.
2. **KHÔNG vá, tẩy, xoá hay đè chữ lên ảnh bitmap** (ImageMagick, dán ô màu che chữ cũ…). Làm vậy là nguyên nhân của vết lem, viền xanh bẩn, chữ mờ. Cần đổi chữ: dựng lại trang HTML rồi xuất lại.
3. **Ảnh AI** chỉ dùng cho HÌNH: minh hoạ, nền, ảnh sản phẩm, cảnh vật. Tạo bằng công cụ `bot_command` lệnh `/anh <khung> <mô tả>` — máy dùng mô hình ảnh MỚI NHẤT của Google (Nano Banana) bằng khóa của chủ máy, ảnh 2K. Khung: `3:4` (tem, bao bì dọc), `4:5` (bài Facebook), `2:3` (poster), `1:1`, `4:3`, `3:2`, `ngang` (16:9). Kết quả báo đường dẫn tệp: CHÉP tệp vào cùng thư mục trang HTML rồi gọi bằng tên (`<img src="anh-nen.png">` hoặc `background-image`). Sửa ảnh vừa tạo: `/anh sua <chỉnh gì>`.
   - Mô tả ảnh bằng TIẾNG ANH chi tiết: chủ thể, góc chụp, ánh sáng, chất liệu, phong cách (VD "studio product photo, soft light, white background", "flat vector illustration"), màu chủ đạo, VÀ chỗ trống cho chữ ("empty space at top third for headline"). Luôn thêm "no text, no letters, no words, no logo, no watermark" — chữ sẽ dựng bằng HTML.
   - Không phóng ảnh to quá 1,5 lần; ảnh 2K (~2000 px) in được khổ tới khoảng 170 mm ở 300 ppi. Ảnh không đủ nét thì dùng làm nền mờ, hoặc thay bằng hình SVG.
   - Muốn ảnh SẢN PHẨM giống thật (chai, hộp của chủ máy): xin chủ máy ảnh chụp sản phẩm, gửi ảnh đó rồi `/anh sua` để đổi nền/ánh sáng; KHÔNG lấy ảnh sản phẩm của hãng khác trên mạng dán vào thiết kế (bản quyền, nhãn hiệu). Ảnh trên mạng chỉ để THAM KHẢO bố cục.
   - Máy chưa có khóa Google Gemini thì /anh trả lời "chưa có khóa" NGAY: đừng gọi lại, đừng chờ. Khi đó HÌNH lấy theo thứ tự: (a) ảnh chủ máy đã gửi / ảnh trong bản đã được duyệt; (b) **ẢNH CHỤP THẬT MIỄN PHÍ** từ Pexels (pexels.com), Unsplash (unsplash.com), Pixabay (pixabay.com) — giấy phép cho phép dùng thương mại, in bao bì, không cần ghi nguồn. Tìm bằng TIẾNG ANH ("orange slice isolated white background", "clean kitchen stove", "fresh mint leaves", "water splash blue"), tải bản LỚN nhất (≥ 2000 px) bằng curl về thư mục trang, ghi nguồn (link trang ảnh) vào tệp ghi-chu-anh.txt. Ảnh nền trắng thì ghép bằng `mix-blend-mode: multiply` hoặc cắt nền; ảnh cảnh dùng làm nền có lớp gradient phủ để chữ nổi. KHÔNG lấy ảnh có logo/nhãn hiệu/sản phẩm của hãng khác, KHÔNG lấy ảnh từ Google Images/Shopee/Freepik Premium (không rõ bản quyền); (c) chỉ khi không có ảnh hợp mới vẽ SVG — và chỉ vẽ hình trừu tượng (mảng màu, sóng, giọt nước, bọt, tia sáng, lá đơn giản).
   - **CẤM vẽ SVG kiểu clip-art**: chai/lọ/bình xịt, trái cây, bếp, nồi, nhà, người vẽ bằng vài hình khối đơn giản trông như tranh trẻ con — đây là lý do chính khiến chủ máy chê "xấu". Không có ảnh thật thì BỎ hình đó, làm bố cục chữ lớn + nền nhiều lớp thay vào.
4. Hình khối, sóng nước, khung, biểu tượng (ngôi sao, khiên, ngôi nhà, giọt nước, lá…): **vẽ bằng SVG nội tuyến**, không dùng emoji, không dùng ảnh chụp màn hình.
5. Logo và ảnh do chủ máy đưa: dùng TỆP GỐC, bản lớn nhất (ưu tiên SVG/PDF/PNG lớn). Logo chỉ có ảnh nhỏ, mờ thì vẽ lại bằng SVG cho giống, rồi báo chủ máy là đã vẽ lại.
6. **Không bịa nội dung**: tên, địa chỉ, số điện thoại, mã vạch, số công bố, thành phần, giá phải lấy đúng nguyên văn chủ máy đưa (hoặc từ mẫu cũ). Thiếu thì để ô `[CẦN BỔ SUNG: …]` màu đỏ và báo rõ.

## 1. Hiểu đề trước khi vẽ
Ghi ra (trong đầu hoặc tệp ghi chú) đủ các mục:
- Mục đích và nơi dùng: in tem/decal/hộp/giấy, hay đăng Facebook/Zalo/màn hình.
- Kích thước THẬT: in thì mm, màn hình thì px. In cắt bế: hỏi hoặc mặc định tràn lề 2 mm.
- Số mặt (trước/sau), ngôn ngữ, chữ bắt buộc (chép nguyên văn), màu thương hiệu, logo, ảnh sản phẩm.
- Ảnh mẫu tham khảo (nếu có): phân tích bố cục (các vùng, tỉ lệ), màu (`agentos-design mau <ảnh>` lấy mã màu), kiểu chữ. Dựng LẠI bằng HTML theo tinh thần mẫu, không chỉnh sửa trực tiếp ảnh mẫu.
Thiếu thông tin quyết định (kích thước, chữ bắt buộc) thì hỏi MỘT lần, gom mọi câu hỏi vào một tin. Thiếu chi tiết nhỏ thì tự chọn hợp lý và ghi rõ đã chọn gì.

## 2. Kích thước chuẩn
- **In ấn**: khổ trang PDF = thành phẩm + tràn lề mỗi cạnh (VD tem 75×112 mm, tràn 2 mm ⇒ trang 79×116 mm). Nền và hình chạm mép phải kéo ra tới hết vùng tràn. Chữ và chi tiết quan trọng cách đường cắt ≥ 3 mm. Ảnh bitmap phải đạt ≥ 300 ppi ở cỡ in (tối thiểu 250).
- **Màn hình** (xuất PNG ×2): Facebook bài vuông 1080×1080, bài dọc 1080×1350, story/reels 1080×1920, ảnh chia sẻ link/banner 1200×628, ảnh bìa fanpage 1640×624, YouTube 1280×720, poster A4 210×297 mm (in) hoặc 1240×1754 px (màn hình).

## 3. Dựng trang bằng HTML
Bắt đầu nhanh: `agentos-design vidu .` chép 2 trang MẪU chuẩn (tem in 75×112 mm có tràn lề + vùng an toàn; bài Facebook 1080×1350) — mở ra xem cách dựng, rồi sửa theo đề bài thay vì viết từ con số 0.
Mỗi phiên bản là một tệp `ten-viec-v01.html` (tăng số khi sửa: v02, v03…). Ảnh dùng trong trang để CÙNG thư mục, gọi bằng đường dẫn tương đối.

Khung cho bản IN (ví dụ tem 75×112 mm, tràn 2 mm):
```html
<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
@page { size: 79mm 116mm; margin: 0 }
html, body { margin: 0; padding: 0 }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact }
.page { width: 79mm; height: 116mm; position: relative; overflow: hidden; font-family: 'Be Vietnam Pro', sans-serif }
.bg   { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }      /* nền: SVG/ảnh, phủ cả vùng tràn */
.safe { position: absolute; left: 5mm; top: 5mm; right: 5mm; bottom: 5mm; }     /* 2 mm tràn + 3 mm an toàn: mọi chữ nằm trong đây */
</style></head><body><div class="page"> … </div></body></html>
```
Khung cho MÀN HÌNH: `.page { width: 1080px; height: 1350px; … }`, không cần `@page`.
- Dùng `position:absolute` hoặc flex/grid có kích thước rõ ràng; đơn vị mm cho bản in, px cho màn hình.
- Chữ trên nền ảnh: thêm lớp nền bán trong suốt, dải màu, hoặc `text-shadow`/viền chữ (`-webkit-text-stroke`, `paint-order: stroke`) để luôn đọc rõ.
- Hiệu ứng chữ tiêu đề (viền trắng, bóng, chữ nghiêng nhẹ, dải màu): làm bằng CSS/SVG (`text-shadow`, `-webkit-text-stroke`, `background-clip:text`, `<textPath>`), KHÔNG vẽ bằng AI.

## 4. Phông chữ
Chạy `agentos-design fonts` để xem các phông có sẵn. Các phông dưới đây có đủ dấu tiếng Việt:
- **Be Vietnam Pro** (100–900): mặc định cho cả tiêu đề lẫn thân chữ tiếng Việt, dấu đẹp nhất.
- **Montserrat**, **Oswald** (hẹp, cao): tiêu đề lớn, giá tiền, con số, khuyến mại.
- **Nunito**, **Baloo 2** (tròn, mềm): mẹ và bé, đồ gia dụng thân thiện, đồ ăn.
- **Playfair Display**, **Lora** (có chân): sang trọng, mỹ phẩm, thiệp, quà tặng.
- **Dancing Script**: chữ viết tay làm điểm nhấn ngắn, không dùng cho đoạn dài.
- Tiếng Thái: `Noto Sans Thai`. Tiếng Trung/Nhật/Hàn: `Noto Sans CJK SC` (nếu máy có) hoặc `Droid Sans Fallback`.
Tối đa 2 họ phông + 1 phông điểm nhấn trong một thiết kế.

## 5. Nguyên tắc trình bày
- **Một điểm nhấn chính** (tên sản phẩm hoặc ưu đãi) to và đậm nhất; có 3 cấp chữ rõ ràng: tiêu đề → phụ đề → thân. Mỗi cấp lớn hơn cấp dưới khoảng 1,5–2 lần.
- Cỡ chữ in tối thiểu khoảng 6 pt (≈ 2,1 mm); chữ nhỏ chỉ dùng cho thông tin phụ, nhưng vẫn phải đọc được khi in.
- **Lưới và khoảng trắng**: căn lề thẳng hàng, khoảng cách giữa các khối đều nhau, không nhồi kín. Biểu tượng cùng hàng phải cùng cỡ, cùng kiểu.
- **Màu**: 1 màu chính + 1 màu phụ + 1 màu nhấn, giữ đúng màu thương hiệu. Chữ và nền phải tương phản mạnh.
- **Song ngữ**: ngôn ngữ chính to hơn, ngôn ngữ phụ khoảng 60–70% cỡ chữ, đặt ngay dưới, màu nhạt hơn một bậc. Không để ngôn ngữ phụ chồng lên hình.
- Học bố cục từ bao bì thật trên thị trường cùng loại sản phẩm (tìm ảnh trên mạng nếu cần) để thiết kế không bị nghiệp dư.

## 5b. Làm cho XỊN (không thô, không nghiệp dư)
Thiết kế thô thường do: màu phẳng một lớp, hình vẽ đơn giản như clip-art, chữ to đều nhau, thiếu chiều sâu. Khắc phục:
- **Chiều sâu nhiều lớp**: nền = dải màu (linear/radial-gradient) + mảng sáng mờ (radial-gradient trắng 20–40% ở góc chiếu sáng) + hoạ tiết rất nhẹ (SVG `feTurbulence` opacity 3–6% hoặc chấm/sóng lặp). Không để nền một màu đặc.
- **Ánh sáng thống nhất**: chọn MỘT hướng sáng (VD trên-trái). Mọi bóng đổ ngược hướng đó; khối có điểm sáng (highlight) phía nguồn sáng. Bóng mềm nhiều lớp: `box-shadow: 0 2px 4px rgba(0,0,0,.08), 0 12px 32px rgba(0,0,0,.12)`; bóng tiếp đất dưới vật = ellipse mờ (`filter: blur()`).
- **Vẽ vật bằng SVG cho thật**: chai/lọ = thân dùng linearGradient ngang 5–7 điểm dừng (tối mép → sáng giữa → dải phản chiếu trắng hẹp → tối mép) để ra khối trụ; nhựa/kính trong suốt = fill opacity 0.25–0.5 + viền sáng 1px + dải phản chiếu; chất lỏng = gradient đậm hơn ở đáy; giọt nước = radial-gradient + chấm sáng nhỏ lệch tâm; lá = path cong + gân lá + gradient 2 tông xanh. Vẽ chi tiết (nắp, vòi xịt, nhãn) bằng nhiều path, không dùng hình chữ nhật thô.
- **Chữ tiêu đề có chất**: gradient trong chữ (`background-clip:text`), viền trắng (`-webkit-text-stroke` + `paint-order: stroke fill`), bóng 2 lớp (bóng cứng lệch 1–2px màu đậm + bóng mềm), giãn chữ hợp lý (`letter-spacing` âm cho chữ đậm lớn). Phân cấp rõ: tiêu đề ≥ 3 lần cỡ thân chữ.
- **Bảng màu tinh**: 1 màu chủ đạo + các sắc độ của nó (đậm/nhạt), 1 màu nhấn tương phản dùng ÍT (≤10% diện tích). Tránh màu "mặc định" (#0000ff, #00ff00, đỏ tươi thuần); dùng màu đã pha (VD xanh #0B4FB0, #1C7BE0, #E8F4FF; xanh lá #2E9B3A → #65C247).
- **Chi tiết hoàn thiện**: biểu tượng cùng một bộ (cùng nét, cùng góc bo), góc bo đồng nhất, khoảng cách theo bội số 4px/1mm, căn hàng chính xác, nhãn/huy hiệu (badge "MỚI", "-30%") có bóng và viền.
- **Học mẫu thật**: trước khi vẽ, tìm 3–5 bao bì/poster cùng loại của thương hiệu lớn trên mạng (chỉ để học bố cục, màu, cách phân cấp chữ — không sao chép). Ghi ra 3 điều sẽ học theo.

- **BỘ SẢN PHẨM phải đồng bộ với bản ĐẸP NHẤT đã duyệt**: làm nhiều tem cùng thương hiệu thì lấy tem đã được chủ máy duyệt (bản tốt nhất) làm KHUNG CHUẨN: cùng kiểu nền ảnh thật, cùng cách xếp tiêu đề, huy hiệu, dải hương, khối thể tích; chỉ thay màu nhấn, ảnh minh hoạ và nội dung theo từng sản phẩm. TUYỆT ĐỐI không dựng nhanh các tem còn lại bằng một khuôn phẳng sơ sài (nền một màu, ô lưới, hình vẽ đơn giản) — mỗi tem phải đạt cùng mức với tem chuẩn. Làm tem thứ nhất, gửi chủ máy xem, được khen mới làm tiếp hàng loạt.
- **Không để khoảng trống chết**: mặt trước không được có mảng trống lớn vô nghĩa (VD 3 dòng lợi ích cách nhau xa ở nửa trái, nửa phải trống). Lấp bằng ảnh sản phẩm/ảnh minh hoạ lớn, hoặc thu gọn bố cục cho chặt.

## 5c. VÒNG TỰ CHẤM ĐIỂM (bắt buộc, ít nhất 2 vòng)
Sau mỗi lần xuất, mở ảnh xem trước và tự chấm thang 10 theo 6 tiêu chí: (1) bố cục & phân cấp, (2) màu & ánh sáng, (3) chữ (phông, cỡ, dấu, chính tả), (4) độ hoàn thiện chi tiết, (5) đúng đề bài/thông tin bắt buộc, (6) cảm giác "hàng hiệu" so với bao bì thật trên kệ siêu thị. Chấm (6) bằng cách ĐẶT CẠNH ảnh một bao bì thật cùng loại (Sunlight, Gift, Mr Muscle, Vim… tải về chỉ để so, không dùng trong thiết kế) trong cùng một ảnh so sánh rồi xem: còn trông nghiệp dư hơn là chưa đạt. Có hình vẽ clip-art là (6) tối đa 5 điểm.
Ghi điểm từng tiêu chí + 3 điểm yếu nhất, sửa đúng 3 điểm đó, xuất lại. Chỉ gửi khi mọi tiêu chí ≥ 8 và `agentos-design` không còn cảnh báo. Nếu sau 4 vòng vẫn dưới 8 ở tiêu chí nào thì gửi kèm lời nói thật: còn yếu ở đâu và cần gì (VD ảnh sản phẩm thật, khóa Google để tạo ảnh chụp).

## 6. Xuất tệp
- `agentos-design pdf ten-v01.html` → `ten-v01.pdf` (chữ vector, đúng khổ `@page`) + `ten-v01.png` xem trước 300 dpi, rồi TỰ KIỂM TRA (mục 7). Lệnh tự báo **CHỮ CHỒNG NHAU**, chữ **sát mép cắt / ra ngoài trang**, phông bị thiếu: còn cảnh báo nào là PHẢI sửa HTML và xuất lại (mã thoát 3 = còn lỗi).
- `agentos-design png ten-v01.html [--scale 2]` → ảnh PNG cho màn hình, kích thước theo phần tử `.page`.
- Mở trang có ảnh lớn hoặc nhiều SVG mà chụp thiếu: thêm `--wait 3000`.

## 7. KIỂM TRA TRƯỚC KHI GỬI (bắt buộc, không bỏ qua)
1. `agentos-design kiemtra ten-v01.pdf --size 75x112mm` (hoặc tệp `.png`): báo khổ thật, phông đã nhúng chưa, ảnh nào thiếu độ phân giải, chữ trích ra từ PDF, và cắt ảnh thành 6 ô phóng to trong thư mục `_kiemtra/`.
2. **MỞ XEM TỪNG Ô PHÓNG TO** bằng công cụ đọc ảnh, không chỉ nhìn ảnh thu nhỏ. Soát:
   - chính tả và dấu tiếng Việt TỪNG CHỮ (đối chiếu với phần chữ trích ra);
   - chữ đè nhau, bị cắt, sát mép cắt, tràn khung;
   - viền lem, mảng màu bẩn, vết của chữ cũ, ảnh vỡ hạt, răng cưa;
   - đủ và đúng nguyên văn mọi thông tin bắt buộc.
3. Đối chiếu lại từng mục của đề bài và từng góp ý của chủ máy. Còn lỗi: sửa trong HTML, xuất lại, kiểm lại TOÀN BỘ (không chỉ chỗ vừa sửa).
4. Khi gửi: gửi PDF (để in) + PNG (để xem), ghi rõ kích thước, phiên bản, đã kiểm những gì, còn thiếu thông tin gì. Không nói "đã kiểm kỹ" nếu chưa mở xem từng ô.
5. **SOÁT CẢ BỘ NGAY TRƯỚC KHI GỬI**: gom đúng các tệp SẼ GỬI vào MỘT thư mục riêng (chỉ bản chốt, không để lẫn bản cũ), chạy `agentos-design soat <thư mục> --size <khổ>`. Lệnh báo: tệp hỏng, sai khổ, trang trắng, ẢNH TRONG SUỐT (iPhone/Zalo hay vẽ thành ô tối — sửa CSS bỏ opacity/box-shadow/filter/ảnh PNG nền trong, hoặc `agentos-design phang <tệp.pdf>`), nội dung lệch, khung thừa, LẪN PHIÊN BẢN (r3 lẫn r4), trùng tem. Còn ⚠️ thì KHÔNG gửi. Rồi MỞ XEM từng ảnh `TONG-HOP-*.png` như người nhận xem trên điện thoại.
6. Gửi/thu hồi tệp trên Zalo: dùng `agentos-zalo` (xem `agentos-zalo` không tham số), KHÔNG bấm tay từng tệp.

## 8. Tem nhãn hàng hoá bán tại Việt Nam
Nội dung bắt buộc thường gồm (NĐ 43/2017/NĐ-CP, sửa đổi bởi NĐ 111/2021/NĐ-CP; hãy nhắc chủ máy tự đối chiếu cho từng loại hàng):
tên hàng hoá; tên và địa chỉ tổ chức/cá nhân chịu trách nhiệm về hàng hoá; xuất xứ; định lượng (thể tích/khối lượng thực); ngày sản xuất và hạn sử dụng (hoặc ghi rõ vị trí in); thành phần hoặc thành phần định lượng; thông tin, cảnh báo an toàn; hướng dẫn sử dụng, bảo quản. Hàng nhập khẩu phải có nhãn phụ tiếng Việt.
Chất tẩy rửa, hoá chất gia dụng: thêm cảnh báo (tránh xa tầm tay trẻ em, không uống, rửa sạch khi dính mắt…) và hướng dẫn sơ cứu. Không tự bịa số công bố, mã vạch, địa chỉ.

## 9. Khi chủ máy góp ý "chưa đẹp", "mờ", "sai"
- Liệt kê lại từng điểm góp ý, sửa đúng từng điểm trong HTML, tăng số phiên bản.
- Nếu bản trước làm bằng cách sửa ảnh bitmap: BỎ cách đó, dựng lại từ đầu bằng HTML theo quy trình này.
- **Quy tắc 2 lần**: cùng một lỗi (vệt, mờ, lem, răng cưa) chủ máy báo lần thứ 2 mà vẫn còn → DỪNG vá. Dựng lại sạch cả vùng đó (hoặc cả mặt tem) bằng HTML/SVG: nền gradient mới, chữ vector mới, hình mới. Đã từng vá 10 lần liền (v20→v29) vẫn còn vết — vá ảnh không bao giờ sạch hẳn.
- **Logo khách đưa là ảnh nhỏ/mờ**: dựng lại logo dạng vector (gõ chữ bằng phông gần giống nhất + vẽ chi tiết trang trí bằng SVG path), đặt cạnh logo gốc phóng to để so, sửa tới khi giống. Báo chủ máy là logo đã được vẽ lại và nên xin file vector gốc (.ai/.svg/.pdf) để đối chiếu.
- **Cảnh có ảnh thật** (cửa sổ, phòng tắm, người): nếu không tạo được ảnh AI (/anh báo chưa có khóa) thì KHÔNG cố vẽ bằng SVG thành hình thô. Đổi ý tưởng: dùng chai/sản phẩm cách điệu, mảng màu, giọt nước, bọt, tia sáng, hoạ tiết hình học — đẹp và sạch hơn một bức vẽ tay người méo.
- Báo ngắn: đã sửa điểm nào, xem ở tệp nào, còn gì cần chủ máy quyết.
