# CHUẨN LÀM VIDEO "THẬT ĐỈNH" — bắt buộc cho mọi video (YouTube dài, Shorts, Reels, Facebook)

Chủ máy chốt (01/01/2027): mỗi video ra phải THẬT CHẤT LƯỢNG. Video kiểu "slide phẳng + người que đứng yên + chữ hiện từng bước" trong 12 phút là KHÔNG ĐẠT (kênh Review bài học hay: 0–1 lượt xem/video). Làm đúng các mục dưới, rồi `agentos-video soat` phải ĐẠT mới được đăng.

## 0. Quy trình (không bỏ bước)
1. **Kịch bản** có móc câu (mục 1), chia chương rõ (mục 5), mỗi chương 1 ý chính + 1 ví dụ/câu chuyện cụ thể. Soát sự thật, không hứa làm giàu, số liệu giả định thì nói "giả định". Rồi `agentos-video noidung <kịch bản> --so <thư mục kịch bản các video trước>` phải ĐẠT (mục 12) và tự đối chiếu mọi câu 🔎 — TRƯỚC khi tạo giọng (sửa sau khi có giọng rất tốn công).
2. **Giọng đọc** (TTS) → `agentos-nghe <âm thanh> --kichban <kịch bản.txt>`: sửa chỗ sai/thiếu/nghe không rõ. Ghép/lọc giọng xong BẮT BUỘC `agentos-video giong <giọng đã xử lý.wav> --kichban <kịch bản>` phải ĐẠT (không rè/8-bit, nền ồn thấp, nhịp đọc 2,6–3,45 tiếng/giây tính cả chỗ nghỉ; chủ máy chốt ≈ 3,0) — TRƯỚC khi dựng hình (mục 7).
3. **Hình**: lên danh sách CẢNH theo từng câu lời đọc (mục 2) — mỗi cảnh 4–8 giây, có chuyển động.
4. **Dựng** (ffmpeg — từng video một), nhạc nền nhẹ (mục 7), màn cuối 20 giây (mục 4).
5. **Soát**: `agentos-video soat <video.mp4> --anh <bia.jpg> --mota <mo-ta.txt> [--so <thư mục ảnh bìa cũ>]` → sửa hết ⚠️ → soát lại tới khi **ĐẠT**. MỞ XEM các ảnh trong thư mục `_soat/` (TONG-HOP, MO-DAU, MAN-CUOI) bằng mắt.
6. **Tự chấm điểm** (mục 10) ≥ 8/10, 2 vòng.
7. **Đăng**: tiêu đề + mô tả có CHƯƠNG (mục 5, `agentos-video chuong`), ảnh bìa (mục 6), phụ đề .srt tải lên riêng, đặt Màn hình kết thúc khớp ô trống (mục 4). Báo chủ máy: điểm tự chấm + kết quả soát.

## 1. Mở đầu — 5 giây đầu quyết định người xem ở lại
- Câu ĐẦU TIÊN là MÓC: câu hỏi gây tò mò, con số bất ngờ, tình huống quen mà nghịch lý ("90% người chọn cổ phiếu thua một quỹ không cần người chọn — vì sao?"). KHÔNG mở bằng chào hỏi, giới thiệu kênh, "hôm nay chúng ta sẽ…".
- Trong 15 giây đầu: nói LỜI HỨA ("xem hết bạn sẽ biết 3 cách…"), hình đổi ít nhất 2–3 lần, chữ to theo lời đọc.
- Hình 5 giây đầu phải mạnh nhất cả video (ảnh/biểu đồ/chuyển động), không màn hình chờ, không im lặng quá 0,5 giây.
- Giới thiệu kênh/nhắc đăng ký: để giữa video (sau giá trị đầu tiên) hoặc cuối, ngắn.

## 2. Nhịp hình — không để hình đứng yên
- Đổi CẢNH hoặc có thay đổi thị giác rõ **mỗi 4–8 giây** (tối đa 10 giây). `soat` báo lỗi nếu hình gần như đứng yên ≥ 10 giây hoặc ít hơn 5 lần đổi cảnh/phút.
- MỌI cảnh có chuyển động, dùng ffmpeg (máy có sẵn):
  - Đẩy chậm/kéo ngang trên ảnh (Ken Burns): `-vf "scale=3840:-2,zoompan=z='min(zoom+0.0006,1.08)':d=<số khung>:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=1920x1080:fps=30"`
  - Chuyển cảnh mềm 0,3–0,5 giây: `xfade=transition=fade|slideleft|smoothup|circleopen:duration=0.4:offset=<giây>`
  - Chữ hiện theo lời đọc, mờ dần vào: `drawtext=...:alpha='if(lt(t,T0),0,min(1,(t-T0)/0.3))'` (phông có dấu tiếng Việt: `agentos-design fonts`).
  - Biểu đồ/sơ đồ vẽ dần theo bước (khung HTML → ảnh → ghép xfade), mũi tên/khoanh tròn nổi bật đúng chữ đang đọc.
- ĐA DẠNG loại cảnh trong một video: ảnh bìa sách thật, ảnh tác giả (ảnh có giấy phép, VD Wikimedia Commons — ghi nguồn ở mô tả), sơ đồ, con số lớn, trích dẫn, tình huống minh hoạ (ảnh/hình vẽ có biểu cảm, bối cảnh), so sánh trước–sau, danh sách kiểm. KHÔNG dùng mãi một khuôn "người que + bong bóng thoại".
- Ảnh AI chỉ làm minh hoạ KHÔNG CHỮ; chữ luôn dựng bằng HTML/drawtext (chữ thật, đúng dấu).
- Mỗi chương mở bằng một "thẻ chương" 1,5–2 giây (số chương + tên chương to) để người xem biết đang ở đâu.

## 3. Vùng an toàn chữ (phụ đề YouTube và nút điều khiển)
- KHÔNG đặt chữ quan trọng ở **15% dưới cùng** khung hình (vùng phụ đề YouTube và thanh điều khiển — người bật phụ đề sẽ bị che). Dòng chú thích/ý chính đặt ở khoảng 68–84% chiều cao.
- Cách lề trái/phải ≥ 5%; góc trên phải để trống (nút YouTube).
- Video dài: KHÔNG in cứng phụ đề lên hình — tải phụ đề .srt riêng lên YouTube (tốt cho tìm kiếm). Shorts/Reels: phụ đề in cứng, chữ to, đặt GIỮA màn hình (35–65% chiều cao).
- `soat` đọc chữ (OCR) ở dải 15% đáy trên nhiều khung; thấy chữ thường xuyên → ⚠️.

## 4. Màn cuối 20 giây (YouTube end screen)
- 20 giây cuối là MÀN CUỐI dựng sẵn theo bố cục cố định 1920×1080:
  - Tiêu đề nhỏ trên cùng giữa ("Xem tiếp" / tên cuốn tiếp theo), cao ≤ 14% khung.
  - HAI Ô TRỐNG 16:9 cho thẻ video: trái x 7–45%, y 30–72%; phải x 55–93%, y 30–72% (chỉ viền mờ hoặc nền, KHÔNG có chữ/hình quan trọng bên trong).
  - Vòng tròn nút Đăng ký giữa dưới (x 44–56%, y 76–92%) — để trống.
  - Nền chuyển động nhẹ + lời đọc mời xem video tiếp theo.
- Trong YouTube Studio: Màn hình kết thúc → đặt 2 video + nút đăng ký TRÙNG các ô trên. Không để thẻ đè lên tiêu đề hay chữ nội dung.
- `soat` kiểm 20 giây cuối: có đủ độ dài, không có chữ trong hai ô thẻ.

## 5. Chương (mục lục bấm được)
- Mô tả YouTube PHẢI có danh sách mốc thời gian để YouTube tạo chương: dòng đầu `0:00 …`, ≥ 3 chương, mỗi chương ≥ 10 giây, tăng dần.
- Tên chương gây tò mò, nói lợi ích ("Vì sao phí 1% ăn mất 1/3 tài sản"), KHÔNG chỉ "Phần 3".
- Tạo tự động từ độ dài các đoạn: `agentos-video chuong <tệp.json>` (mảng `[{"title":"…","dur":giây}]` hoặc `[{"title":"…","start":giây}]`) → in khối chương dán vào mô tả.
- 2 dòng đầu mô tả là câu hấp dẫn nhất (hiện trước "xem thêm"); hashtag ≤ 3.

## 6. Ảnh bìa (thumbnail) — quyết định có ai bấm hay không
- 1280×720 (16:9), JPG/PNG ≤ 2 MB. Xem thử ở cỡ NHỎ 168×94 (cỡ trên điện thoại) — vẫn phải đọc được.
- ≤ 5 chữ, chữ TO (cao ≥ 12% ảnh), tương phản mạnh, viền/bóng chữ; một CHỦ THỂ lớn (mặt tác giả biểu cảm, vật thể, con số khủng) chiếm 40–60% ảnh.
- Chữ trên bìa là CÂU MÓC bổ sung cho tiêu đề (không lặp y tiêu đề, không lặp dòng chung kiểu "BÀI HỌC ĐÚC RÚT TỪ SÁCH" thật to ở mọi video).
- Cùng bộ nhận diện kênh (logo nhỏ, phông, màu chủ đạo) nhưng MỖI VIDEO KHÁC BỐ CỤC/MÀU/CHỦ THỂ — `soat --so <thư mục bìa cũ>` báo nếu bìa quá giống bìa khác.
- Làm bằng `agentos-design` (HTML, chữ thật) + `agentos-design kiemtra`.

## 7. Âm thanh
- Độ lớn tổng −14 LUFS (±2), đỉnh ≤ −1 dBTP; không vỡ tiếng.
- Nhạc nền nhẹ (thư viện nhạc miễn phí bản quyền, VD YouTube Audio Library), thấp hơn giọng 18–22 dB, ngắt/giảm khi chuyển chương cho có nhịp; KHÔNG để im lặng quá 1,5 giây giữa video.
- Giọng đọc có ngắt nghỉ tự nhiên, nhấn vào câu móc; tên nước ngoài phiên âm cho dễ đọc.

### Giọng RÈ RÈ "như nhiễu sóng" — bẫy đã gặp (video 116, 01/01/2027)
- Nguyên nhân: ghép câu bằng ffmpeg concat với khoảng lặng `-f lavfi -i anullsrc` — anullsrc ra **pcm_u8 (8-bit)** nên concat chọn 8-bit cho CẢ ĐOẠN → giọng còn ~225 mức, tiếng rè đi theo lời. File giọng gốc của TTS vẫn sạch; lọc khử nhiễu sau đó KHÔNG cứu được.
- Cách đúng: mọi nhánh trước concat thêm `aformat=sample_fmts=fltp:channel_layouts=mono` (cả nhánh giọng lẫn nhánh anullsrc), hoặc tạo khoảng lặng bằng `apad`/`adelay`. Xuất WAV `-c:a pcm_s16le`.
- Luôn đo `agentos-video giong <file>` sau MỖI bước xử lý tiếng; lỗi ở bước nào thì so với bước trước để khoanh vùng. Không tự nghe được thì tin số đo, đừng đoán.
- Bước cuối CHỈ `loudnorm` (có thể thêm `lowpass=f=12000`). KHÔNG thêm `acompressor` có makeup hay `alimiter` để "cho dày tiếng": chúng kéo tiếng ồn chỗ nghỉ và tiếng xì dải cao lên theo lời (video 116 ngày 02/01/2027: giọng trước bước cuối −48 dB, sau nén+giới hạn còn −42 → rè).
- Tốc độ: đo bằng `--kichban` (tiếng/giây tính CẢ chỗ nghỉ). Chủ máy CHỐT 02/01/2027: ≈ 3,0 tiếng/giây (3,85 vẫn "hơi nhanh", 4,3 nhanh).

### Giọng có NGỮ ĐIỆU, không "đọc như cái máy" (chủ máy chốt 02/01/2027)
- Kịch bản phải là **VĂN NÓI**: câu ngắn 8–14 từ, nói với "bạn", có câu hỏi tu từ ("Nghe đơn giản, đúng không?"), câu liệt kê tách thành câu hỏi ngắn ("Du lịch? Ăn ngon? Hay là sách?"), dấu phẩy ở chỗ cần ngừng. Văn viết câu dài 20–25 từ → giọng máy đọc đều đều. `agentos-video noidung` bắt lỗi này.
- Tạo giọng **TỪNG CÂU MỘT** (không gộp khúc 200 ký tự), cắt lặng đầu/đuôi mỗi câu, rồi chèn nghỉ: 0,55 giây sau câu thường, 0,75 giây sau câu hỏi/"…", 0,9–1 giây giữa chương. Cuối cùng `atempo=0.88` + loudnorm 1 lần.
- VieNeu: ngữ điệu nằm ở giọng mẫu → chọn giọng "kể chuyện"; temperature 0.95 cho lên xuống tự nhiên hơn mặc định 0.8.
- Kênh review sách (bot KT YTB): giọng **"Thanh Bình"** (VieNeu, nam Bắc, kể chuyện) — chủ máy nghe thử 4 giọng và chọn (02/01/2027).

## 8. Tiêu đề
- ≤ 60 ký tự phần đầu là câu gây tò mò/lợi ích, sau đó `| tên sách`. Có từ khoá người ta tìm. Không giật tít sai sự thật.

## 9. Trung thực & bản quyền
- Không cam kết làm giàu, có câu "chỉ là tóm tắt/nhận xét, không phải lời khuyên đầu tư" ngắn gọn (không đặt ở 5 giây đầu).
- Ảnh/nhạc có giấy phép; ghi nguồn ở mô tả. Không dùng đoạn phim của người khác.

## 10. Tự chấm điểm (mỗi mục 0–10, trung bình ≥ 8 mới đăng; chấm 2 vòng, vòng 2 sau khi sửa)
| Mục | 10 điểm là |
|---|---|
| Móc câu | 5 giây đầu khiến chính mình muốn xem tiếp |
| Nhịp hình | Không cảnh nào đứng yên quá 8 giây, đa dạng loại cảnh |
| Rõ ràng | Mỗi chương 1 ý + ví dụ cụ thể, có thẻ chương |
| Thẩm mỹ | Như kênh lớn: màu hài hoà, chữ đẹp đúng dấu, không chồng/tràn |
| Âm thanh | Giọng rõ, −14 LUFS, nhạc nền đúng mức, không im lặng thừa |
| Ảnh bìa + tiêu đề | Nhìn ở cỡ nhỏ vẫn muốn bấm, khác hẳn các video trước |
Ghi điểm từng mục + chỗ đã sửa vào tệp `CHAM-DIEM.md` cạnh video và báo chủ máy.

## 11. Shorts / Reels dọc — kiểu "kể chuyện có chữ khoá" (mẫu chủ máy thích: kênh Lát Cắt, "Bó tre rừng thành cái máy bơm không cần điện")
Mẫu đó hay vì: **một câu chuyện tò mò** ("làm sao đưa nước lên ruộng mà không cần điện?") kể như giải đố → mỗi câu lời đọc có một **cảnh minh hoạ đúng câu đó** (cảnh thật/3D chuyển động, không có slide) → **chữ khoá TO giữa màn hình** nhảy theo từng từ đang đọc → **câu nhỏ phía trên** cho người tắt tiếng → cảnh đổi 2–4 giây, chuyển động liên tục suốt 2–3 phút.
- Khung 1080×1920, 30 khung/giây. Dài 45 giây–3 phút (trên 60 giây vẫn là Shorts nếu YouTube cho; Reels/TikTok tối đa 3 phút).
- **Kịch bản dạng chuyện**: câu 1 là câu đố/nghịch lý ("Nước dưới suối thấp hơn ruộng 3 mét — vậy ai đưa nó lên?"), rồi vấn đề → thử cách thường (thất bại) → bí quyết → cách làm từng bước → kết quả bất ngờ → câu chốt. Câu ngắn, 8–14 từ. Đánh dấu chữ khoá bằng `*từ*` (danh từ/động từ quan trọng, 1–2 từ mỗi câu).
- **Danh sách cảnh theo câu** (tệp cảnh: mỗi dòng = đoạn lời đọc → mô tả cảnh → nguồn). Cảnh phải ĐÚNG nghĩa câu đang đọc (nói "cái chạc" thì thấy cái chạc). Nguồn cảnh theo thứ tự ưu tiên: (1) đoạn phim/ảnh có giấy phép dùng lại (kho miễn phí bản quyền như Pexels, Pixabay, Wikimedia Commons — ghi nguồn), (2) cảnh tự dựng (HTML/SVG vẽ sơ đồ chuyển động, mặt cắt, mũi tên dòng nước), (3) ảnh chụp/quay của cửa hàng/chủ máy. KHÔNG lấy đoạn phim của kênh khác.
- Ảnh tĩnh nào cũng phải chuyển động (đẩy chậm/kéo ngang, mục 2); không cảnh nào đứng quá 4 giây.
- **Cảnh bằng AI tạo ảnh MIỄN PHÍ trên máy** (chủ máy chọn 01/01/2027 — không tốn phí, không giới hạn): viết danh sách cảnh, mỗi dòng 1 mô tả TIẾNG ANH cụ thể (chủ thể + hành động + bối cảnh + ánh sáng + góc máy, VD "giant bamboo water wheel turning in a rocky stream, water pouring from bamboo tubes, low angle") → `agentos-anh-ai loat canh.txt --ra anh --doc --kieu 3d` (~1–2 phút/ảnh, >5 ảnh thì chạy nền bằng agentos-nen). Giữ CÙNG phong cách cả video (cùng --kieu, lặp lại vài từ mô tả bối cảnh/màu). MỞ XEM từng ảnh: tay/mặt méo, vật thể vô lý, chữ vô nghĩa → tạo lại (đổi --seed, sửa mô tả). Ảnh AI không có chữ đọc được — chữ thêm bằng phụ đề .ass. Không tạo ảnh người thật/nhân vật có bản quyền/logo thương hiệu.
- **Ghép**: tệp cảnh.json `[{"anh":"anh/01.png","dur":3.2,"chuyen":"vao"}, …]` (chuyen: vao, ra, trai, phai, len, xuong — đổi liên tục, thời lượng theo câu lời đọc trong tệp .srt) → `agentos-video ghep canh.json --ra short.mp4 --giong giong.wav --phude giong.ass [--nhac nhac.mp3]` → `agentos-video soat short.mp4 --loai short --anh bia.jpg`.
- **Phụ đề**: `agentos-video phude <giọng đọc> --kichban kb.txt --loai short` → tệp .ass (chữ khoá giữa màn ở ~52% chiều cao, viền đen dày, chữ khoá đánh dấu tô vàng; câu nhỏ ở trên cùng) + .srt. In lên video: `ffmpeg -i v.mp4 -vf "ass=x.ass" -c:a copy ra.mp4`. Vùng dưới 20% (tên kênh, mô tả, nút của YouTube) và 10% trên cùng để trống phần nội dung quan trọng.
- Âm thanh: giọng kể có cảm xúc, nhạc nền nhẹ, tiếng động hợp cảnh (nước chảy, gõ tre…) từ kho âm thanh miễn phí bản quyền.
- Kết: câu chốt + gợi tò mò cho tập sau; KHÔNG kết bằng màn hình chờ.
- Soát: `agentos-video soat <short.mp4> --loai short --anh <bìa>` (cần ≥ 15 lần đổi cảnh/phút, không đoạn đứng yên ≥ 4 giây, chữ có ở giữa màn hình).

## 12. Chất lượng NỘI DUNG (chủ máy chốt 01/01/2027 — soát trước khi tạo giọng)
- **Mở bài:** câu đầu là câu hỏi/tình huống đời thường/con số bất ngờ. KHÔNG đọc năm xuất bản, tên gốc, tiểu sử tác giả trong 35 giây đầu — đưa lên màn hình hoặc để sau khi đã nêu giá trị.
- **Không lặp khuôn giữa các video:** 43 video cũ của kênh Review bài học hay đều 16 đoạn với cùng tên đoạn "Những sai lầm hay gặp", "Ví dụ giả định", "Kế hoạch 30 ngày", "Điểm cần cân nhắc" → YouTube coi là nội dung sản xuất hàng loạt (hạn chế kiếm tiền, ít đề xuất). Mỗi video: số đoạn, thứ tự, kiểu mở bài khác nhau; tên đoạn nói đúng ý riêng của sách (VD "Sai lầm: chờ hoàn hảo mới bắt đầu").
- **Kể chuyện, không giảng bài:** mỗi đoạn có 1 ví dụ/câu chuyện/con số cụ thể; tạo tò mò nối đoạn ("nhưng có một chỗ tác giả đã sai…"); có 1–2 điểm cao trào/bất ngờ.
- **Nói thẳng:** chỉ 1 câu miễn trừ ngắn ở cuối (sách tiền bạc: "chỉ là tóm tắt, không phải lời khuyên tài chính"), không rào đón "tuy nhiên/lưu ý/tự tìm hiểu kỹ" ở mọi đoạn.
- **Sự thật:** mọi tên sách, tác giả, năm, con số, trích dẫn phải đúng — đối chiếu từng câu `agentos-video noidung` liệt kê 🔎; không chắc thì bỏ câu đó.
- Câu ≤ 30–45 từ (giọng máy đọc câu dài rất mệt tai); video dài 8–12 phút lời đọc, Shorts ≤ 60–90 giây.
