'use strict';
// agentos-video: chuẩn video + máy soát trước khi đăng (phần tính toán chạy không cần ffmpeg)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const CLI = path.join(__dirname, '..', '..', 'iso/config/includes.chroot/usr/local/bin/agentos-video');
const V = require(CLI);

const LOG = [
  '[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 0.2', '[freezedetect @ 0x1] lavfi.freezedetect.freeze_duration: 30', '[freezedetect @ 0x1] lavfi.freezedetect.freeze_end: 30.2',
  '[blackdetect @ 0x2] black_start:40 black_end:41.5 black_duration:1.5',
  '[Parsed_showinfo_5 @ 0x3] n:   0 pts:  150 pts_time:30.2 duration:1', '[Parsed_showinfo_5 @ 0x3] n:   1 pts:  151 pts_time:30.4 duration:1',
  '[silencedetect @ 0x4] silence_start: 50', '[silencedetect @ 0x4] silence_end: 53 | silence_duration: 3',
  '[silencedetect @ 0x4] silence_start: 85',
  '[Parsed_ebur128_1 @ 0x5] Summary:', '  Integrated loudness:', '    I:         -21.9 LUFS', '  True peak:', '    Peak:      -0.4 dBFS',
].join('\n');

test('parseLog đọc đứng yên, màn đen, đổi cảnh, im lặng, độ lớn, đỉnh', () => {
  const L = V.parseLog(LOG);
  assert.deepEqual(L.freezes, [[0.2, 30.2]]);
  assert.deepEqual(L.blacks, [[40, 41.5]]);
  assert.deepEqual(L.scenes, [30.2, 30.4]);
  assert.deepEqual(L.silences, [[50, 53]]);
  assert.equal(L.silenceOpen, 85);
  assert.equal(L.lufs, -21.9); assert.equal(L.peak, -0.4);
});

test('evaluate: video slide tĩnh bị bắt đủ lỗi', () => {
  const r = V.evaluate({ dur: 90, w: 1280, h: 720, fps: 30, hasAudio: true, loai: 'dai', log: V.parseLog(LOG) });
  const all = r.bad.join('\n');
  for (const k of ['1920×1080', 'LUFS', 'dễ vỡ tiếng', 'IM LẶNG', 'MÀN ĐEN', 'HÌNH ĐỨNG YÊN', 'đổi cảnh', '15 giây đầu', '5 giây ĐẦU', 'đuôi video im lặng']) assert.ok(all.includes(k), 'thiếu lỗi: ' + k + '\n' + all);
});

test('evaluate: video nhịp tốt thì đạt phần hình/tiếng', () => {
  const scenes = []; for (let t = 4; t < 60; t += 5) scenes.push(t);
  const r = V.evaluate({ dur: 80, w: 1920, h: 1080, fps: 30, hasAudio: true, loai: 'dai', log: { freezes: [[60.5, 80]], freezeOpen: null, silences: [], silenceOpen: null, blacks: [], scenes, lufs: -14.2, peak: -2 } });
  assert.deepEqual(r.bad, []);
});

test('evaluate: chuyển cảnh mềm nhiều khung liền chỉ tính 1 lần', () => {
  const r = V.evaluate({ dur: 80, w: 1920, h: 1080, fps: 30, hasAudio: false, loai: 'dai', log: { freezes: [], silences: [], blacks: [], scenes: [10, 10.2, 10.4, 10.6], lufs: null, peak: null } });
  assert.ok(r.bad.some((x) => /đổi cảnh 1\.0 lần\/phút/.test(x)), r.bad.join('\n'));
});

test('evaluate Shorts: cần dọc 1080×1920, ≤ 60 giây', () => {
  const r = V.evaluate({ dur: 75, w: 1920, h: 1080, fps: 30, hasAudio: true, loai: 'short', log: { freezes: [], silences: [], blacks: [], scenes: [], lufs: -14, peak: -2 } });
  const all = r.bad.join('\n');
  assert.match(all, /Shorts cần dọc/); assert.match(all, /tối đa 60 giây/);
});

test('chương: đọc từ mô tả, bắt lỗi thiếu/ngắn/không tăng, tạo từ độ dài đoạn', () => {
  assert.deepEqual(V.parseChapters('Mở đầu hay\n0:00 Câu hỏi\n1:05 - Tác giả\n(12:30) Kết').map((c) => c.t), [0, 65, 750]);
  assert.match(V.checkChapters([], 100).join(), /chưa có chương/);
  assert.match(V.checkChapters(V.parseChapters('0:05 a\n0:20 b\n0:40 c'), 100).join(), /0:00/);
  assert.match(V.checkChapters(V.parseChapters('0:00 a\n0:05 b\n0:40 c'), 100).join(), /ngắn hơn 10 giây/);
  assert.match(V.checkChapters(V.parseChapters('0:00 Phần 1\n0:20 Phần 2\n0:40 c'), 100).join(), /Phần N/);
  assert.deepEqual(V.checkChapters(V.parseChapters('0:00 Câu hỏi\n0:30 Tác giả\n1:10 Bẫy'), 200), []);
  assert.equal(V.chaptersFrom([{ title: 'Móc', dur: 15 }, { title: 'Ý 1', dur: 62 }, { title: 'Kết', dur: 30 }]), '0:00 Móc\n0:15 Ý 1\n1:17 Kết');
  assert.equal(V.fmtT(3725), '1:02:05');
});

test('ảnh bìa: aHash/hamming và lọc chữ OCR', () => {
  const a = V.aHash(Array.from({ length: 64 }, (_, i) => i)), b = V.aHash(Array.from({ length: 64 }, (_, i) => 63 - i));
  assert.equal(V.hamming(a, a), 0); assert.equal(V.hamming(a, b), 64);
  const tsv = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n5\t1\t1\t1\t1\t1\t10\t10\t300\t120\t91\t90%\n5\t1\t1\t1\t1\t2\t10\t10\t300\t120\t95\tTHUA\n5\t1\t1\t1\t1\t3\t1\t1\t5\t5\t20\tzz';
  assert.deepEqual(V.ocrWords(tsv).map((w) => w.text), ['THUA']);
});

test('CLI: cú pháp, sổ tay có đủ 6 chuẩn chủ máy duyệt, lệnh chuong', () => {
  assert.equal(cp.spawnSync(process.execPath, ['--check', CLI]).status, 0);
  assert.ok(fs.readFileSync(CLI, 'utf8').startsWith('#!/usr/bin/env node'));
  const g = cp.spawnSync(process.execPath, [CLI, 'huongdan'], { encoding: 'utf8' });
  assert.equal(g.status, 0);
  for (const k of ['15% dưới cùng', 'Màn cuối 20 giây', 'Chương', 'Nhịp hình', 'Ảnh bìa', 'MÓC']) assert.ok(g.stdout.includes(k), 'sổ tay thiếu: ' + k);
  const tmp = path.join(require('os').tmpdir(), 'ch-' + process.pid + '.json');
  fs.writeFileSync(tmp, JSON.stringify([{ title: 'Câu hỏi khiến ai cũng sai', dur: 20 }, { title: 'Tác giả', dur: 40 }, { title: 'Bẫy cần tránh', dur: 30 }]));
  const c = cp.spawnSync(process.execPath, [CLI, 'chuong', tmp], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr); assert.equal(c.stdout.trim(), '0:00 Câu hỏi khiến ai cũng sai\n0:20 Tác giả\n1:00 Bẫy cần tránh');
  fs.unlinkSync(tmp);
});

test('phụ đề: ghép chữ kịch bản đúng dấu vào mốc máy nghe, chữ khoá tô vàng, srt + ass dọc', () => {
  const heard = [['Neu', 0, 0.3], ['ban', 0.3, 0.5], ['ganh', 0.5, 0.8], ['nuoc', 0.8, 1.1], ['duoi', 1.1, 1.3], ['suoi', 1.3, 1.7], ['do', 2.6, 2.8], ['len', 2.8, 3.0], ['ruong', 3.0, 3.5]].map(([w, t, e]) => ({ w, t, e }));
  const sc = V.scriptTokens('# Tiêu đề\nNếu bạn gánh nước *dưới suối*. Đổ lên [nhạc] ruộng bậc thang!');
  assert.deepEqual(sc.filter((x) => x.key).map((x) => x.w), ['dưới', 'suối.']);
  const w = V.alignScript(heard, sc);
  assert.equal(w[0].w, 'Nếu'); assert.equal(w[4].t, 1.1); assert.equal(w[5].e, 1.7);
  assert.ok(w[w.length - 2].t >= 3.5 && Math.abs(w[w.length - 1].e - 4.1) < 1e-9, 'từ không nghe được: mỗi từ 0,3 giây sau từ cuối'); // "bậc thang!" không nghe được
  assert.equal(V.sentences(w).length, 2);
  const srt = V.buildSrt(w);
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:01,850\nNếu bạn gánh nước dưới suối\.\n\n2\n00:00:02,600/);
  const ass = V.buildAss(w);
  assert.match(ass, /PlayResY: 1920/);
  assert.match(ass, /Style: Key,Be Vietnam Pro,128/);
  assert.match(ass, /,Top,,0,0,0,,Nếu bạn gánh nước dưới suối\./);
  assert.match(ass, /\\c&H00E5FF&[^\n]*\}dưới suối\n/);   // chữ khoá đi cặp, tô vàng
  assert.match(ass, /\}Nếu bạn\n/);
});

test('bộ điều phối dặn mọi việc video dùng chuẩn + soát; cập nhật cài lệnh với quyền chạy', () => {
  const idx = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  for (const k of ['agentos-video huongdan', 'agentos-video soat', 'agentos-video chuong', 'agentos-video phude', 'KHÔNG đăng']) assert.ok(idx.includes(k), 'thiếu lời dặn: ' + k);
  const apply = fs.readFileSync(path.join(__dirname, '..', '..', 'update', 'apply.sh'), 'utf8');
  assert.match(apply, /\/usr\/local\/bin\/agentos-video/);
});

test('ghép cảnh: chuyển động đổi lần lượt, cảnh cuối kéo cho hết giọng đọc', () => {
  const sc = V.planScenes([{ anh: 'a.png', dur: 3 }, { anh: 'b.png', dur: 3, chuyen: 'len' }, { anh: 'c.png', dur: 2 }], 10);
  assert.deepEqual(sc.map((x) => x.move), ['vao', 'len', 'ra']);
  assert.ok(Math.abs(sc[2].dur - 4.3) < 1e-9);
  assert.deepEqual(V.planScenes([{ anh: 'a' }, { anh: 'b' }], 8).map((x) => Math.round(x.dur * 100) / 100), [4, 4.3]);
  assert.throws(() => V.planScenes([{ dur: 2 }], 0), /anh/);
  assert.match(V.motion('phai', 90).x, /on\/90/);
  assert.match(V.motion('vao', 60).z, /^1\+0\.14\*on\/60$/);
});

test('AI tạo ảnh: thêm phong cách, đọc danh sách, khổ dọc 1080×1920', () => {
  const A = require(path.join(__dirname, '..', '..', 'iso/config/includes.chroot/usr/local/bin/agentos-anh-ai'));
  assert.match(A.withStyle('bamboo water wheel.', '3d'), /^bamboo water wheel, cinematic 3d render/);
  assert.equal(A.withStyle('x', 'khong'), 'x');
  assert.deepEqual(A.KHO.doc, [512, 912, 1080, 1920]);
  const tmp = path.join(require('os').tmpdir(), 'anh-' + process.pid + '.txt');
  fs.writeFileSync(tmp, '# ghi chú\nfirst scene\n\nsecond scene\n');
  const l = A.readList(tmp, '/out');
  assert.deepEqual(l.map((x) => x.prompt), ['first scene', 'second scene']);
  assert.equal(path.basename(l[1].out), '02.png');
  fs.unlinkSync(tmp);
  assert.equal(cp.spawnSync(process.execPath, ['--check', path.join(__dirname, '..', '..', 'iso/config/includes.chroot/usr/local/bin/agentos-anh-ai')]).status, 0);
  const apply = fs.readFileSync(path.join(__dirname, '..', '..', 'update', 'apply.sh'), 'utf8');
  assert.match(apply, /systemd-run --unit=agentos-anh-ai-caidat/); assert.match(apply, /ANH_AI_RAM.*-ge 12/s);
  const py = fs.readFileSync(path.join(__dirname, '..', 'src', 'anh_ai.py'), 'utf8');
  assert.match(py, /mkldnn\.enabled = False/);   // CPU chỉ có AVX: bật oneDNN chậm 37 lần
});

test('agentos-video noidung: bắt mở bài đọc thông tin sách, lặp khuôn, thiếu miễn trừ; kịch bản tốt thì đạt', () => {
  const V = require('../../iso/config/includes.chroot/usr/local/bin/agentos-video');
  const mk = (first, heads) => ({ segments: heads.map((h, i) => ({ head: h, voice: i === 0 ? first : 'Đoạn ' + h + ' nói về đầu tư dài hạn, chẳng hạn một người để dành hai triệu mỗi tháng. Đây chỉ là tóm tắt, không phải lời khuyên tài chính.' })) });
  const khuon = ['Mở đầu: sách X', 'Những sai lầm hay gặp', 'Ví dụ giả định', 'Kế hoạch ba mươi ngày thử áp dụng', 'Tóm lại và cuốn tiếp theo'];
  const old = [1, 2, 3].map((n) => V.readScript(JSON.stringify({ segments: khuon.map((h) => ({ head: h, voice: 'Video cũ số ' + n + ' kể chuyện khác hẳn về ' + h + ' với ví dụ ' + n + ' quyển vở.' })) })));
  const bad = V.contentCheck(V.readScript(JSON.stringify(mk('Cuốn sách của tác giả A, xuất bản năm 2009, tên gốc là B.' + ' Nó nói về tiền.'.repeat(12), khuon))), old, 'dai');
  assert.ok(bad.warn.some((w) => /THÔNG TIN SÁCH/.test(w)));
  assert.ok(bad.warn.some((w) => /LẶP KHUÔN/.test(w)));
  assert.ok(bad.warn.some((w) => /móc câu/.test(w)));
  assert.ok(bad.facts.some((f) => /2009/.test(f)));
  const good = V.contentCheck(V.readScript(JSON.stringify(mk('Vì sao hai người cùng lương mà mười năm sau một người dư dả?', ['Câu hỏi hai người bạn', 'Tiền tự chạy khi lương về', 'Chỗ sách chưa hợp người Việt']))), old, 'dai');
  assert.deepStrictEqual(good.warn.filter((w) => !/cấu trúc/.test(w)), []);
  const noDisc = V.contentCheck(V.readScript('## A\nVì sao đầu tư cổ phiếu lại lãi? Ví dụ một người mua 10 cổ phiếu.'), [], 'dai');
  assert.ok(noDisc.warn.some((w) => /lời khuyên tài chính/.test(w)));
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/index.js'), 'utf8');
  assert.match(src, /agentos-video noidung/);
  assert.match(require('fs').readFileSync(require('path').join(__dirname, '../src/video-guide.md'), 'utf8'), /## 12\. Chất lượng NỘI DUNG/);
});

test('agentos-video: đếm điểm ảnh khác để loại đổi cảnh giả', () => {
  const V = require('../../iso/config/includes.chroot/usr/local/bin/agentos-video');
  const a = Buffer.alloc(576, 40), b = Buffer.from(a); b[3] = 45;
  assert.strictEqual(V.diffPixels(a, b), 0);
  const c = Buffer.from(a); for (let i = 0; i < 30; i++) c[i * 10] = 200;
  assert.strictEqual(V.diffPixels(a, c), 30);
  assert.strictEqual(V.diffPixels(a, null), Infinity);
});

test('voiceCheck: bắt giọng bị hạ 8-bit, nền ồn cao, đọc nhanh; giọng sạch thì đạt', () => {
  const sr = 8000, N = sr * 6;
  const mk = (q, noise) => { const s = new Int16Array(N); let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
    for (let i = 0; i < N; i++) { const t = i / sr, on = Math.floor(t * 2) % 2 === 0; let v = on ? 8000 * Math.sin(2 * Math.PI * 180 * t) : 0; v += noise * rnd() * (on ? 1 : 1); if (q) v = Math.round(v / 256) * 256; s[i] = Math.max(-32768, Math.min(32767, Math.round(v))); } return s; };
  const bad = V.voiceCheck(mk(true, 1200), sr, { syllables: 30 });
  const all = bad.warn.join('\n');
  assert.ok(/HẠ 8-BIT/.test(all), all); assert.ok(/nền ồn/.test(all), all); assert.ok(/đọc NHANH/.test(all), all);
  const good = V.voiceCheck(mk(false, 20), sr, { syllables: 16, hfRel: -60 });
  assert.deepEqual(good.warn, [], good.warn.join('\n'));
  assert.ok(V.voiceCheck(mk(false, 20), sr, { lossy: true }).ok.every((x) => !/mức/.test(x)));
  assert.ok(/XÌ/.test(V.voiceCheck(mk(false, 20), 48000, { hfRel: -35 }).warn.join()));
});

test('noidung: bắt VĂN VIẾT câu dài, ít câu hỏi; văn nói thì đạt mục này', () => {
  const viet = V.readScript(Array.from({ length: 6 }, (_, i) => '## Đoạn ' + i + '\nTác phẩm này trình bày một cách hệ thống những nguyên tắc quản lý tài chính cá nhân mà theo tác giả thì bất kỳ ai cũng có thể áp dụng được trong cuộc sống hằng ngày của mình. Ví dụ một người có thu nhập mười triệu thì nên phân bổ số tiền đó theo các nhóm chi tiêu khác nhau một cách hợp lý.').join('\n\n'));
  const w1 = V.contentCheck(viet, [], 'dai').warn.join('\n');
  assert.ok(/VĂN VIẾT/.test(w1), w1); assert.ok(/câu hỏi/.test(w1), w1);
  const noi = V.readScript('## A\nBạn có bao giờ hết tiền giữa tháng? Mình thì có. Nghe quen, đúng không? Ví dụ lương mười triệu. Tiêu thế nào cho đủ? Du lịch? Ăn ngon? Hay là sách? Chọn một thứ thôi.');
  const w2 = V.contentCheck(noi, [], 'dai').warn.join('\n');
  assert.ok(!/VĂN VIẾT/.test(w2) && !/câu hỏi trong/.test(w2), w2);
});
