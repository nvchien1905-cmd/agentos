'use strict';
const fs = require('fs');
const path = require('path');

// TẠO ẢNH (như app Claude/ChatGPT): gọi API tạo ảnh bằng KHÓA API của chủ máy (đặt ở Cài đặt → AI):
//   gemini  Google (mô hình ảnh "Nano Banana" của Gemini): tạo ảnh MỚI và SỬA ảnh đã có theo lời nhắn. TỰ CHỌN mô hình ảnh TỐT NHẤT mà khóa của chủ máy
//           dùng được (hỏi danh sách mô hình của Google, ưu tiên theo IMAGE_MODEL_PREF; Google đổi tên mô hình liên tục nên không ghi cứng một tên),
//           xuất ảnh 2K (mô hình đời mới), nhiều khung (1:1, 3:4, 4:5, 16:9…). Đặt cứng được bằng GEMINI_IMAGE_MODEL.
//   openai  OpenAI (gpt-image-1) bằng khóa của Codex: tạo ảnh mới (sửa = tạo lại theo mô tả đã ghép)
// Không có khóa nào thì dùng `/ve` (AI vẽ bằng mã SVG/HTML rồi chụp thành ảnh, không cần khóa) — xem creative.js.
// fetch được tiêm vào để test không cần mạng. Khóa không bao giờ ghi vào nhật ký.
const SIZES = {
  vuong: { label: 'Vuông 1:1', openai: '1024x1024', ratio: '1:1' },
  ngang: { label: 'Ngang 16:9', openai: '1536x1024', ratio: '16:9' },
  doc: { label: 'Dọc 9:16', openai: '1024x1536', ratio: '9:16' },
  doc34: { label: 'Dọc 3:4 (tem, bao bì)', openai: '1024x1536', ratio: '3:4' },
  doc45: { label: 'Dọc 4:5 (bài Facebook)', openai: '1024x1536', ratio: '4:5' },
  doc23: { label: 'Dọc 2:3 (poster)', openai: '1024x1536', ratio: '2:3' },
  ngang43: { label: 'Ngang 4:3', openai: '1536x1024', ratio: '4:3' },
  ngang32: { label: 'Ngang 3:2', openai: '1536x1024', ratio: '3:2' },
};
// Khung theo tỉ lệ gõ tay (/anh 3:4 ...)
const RATIO_TO_SIZE = Object.keys(SIZES).reduce((m, k) => { m[SIZES[k].ratio] = k; return m; }, {});
// Thứ tự ưu tiên mô hình ảnh của Google: MỚI + RẺ trước (Nano Banana 3 / 2.1 ~0,03–0,05 USD/ảnh), bản Pro đắt (~0,13 USD) xếp sau; hết hạn mức (429) ở mô hình này thì thử mô hình kế. Tên lạ chưa có trong danh sách nhưng có chữ "image"/"nano-banana" vẫn dùng được, xếp sau.
const IMAGE_MODEL_PREF = ['gemini-nano-banana-3', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3.1-flash-image-preview', 'gemini-3-pro-image', 'gemini-3-pro-image-preview', 'gemini-2.5-flash-image', 'gemini-2.5-flash-image-preview', 'gemini-3.1-flash-lite-image'];
const LEGACY_IMAGE = /^gemini-2\.[05]-flash-image/;            // đời cũ: không nhận imageSize (2K)
function rankImageModels(names) {
  const ok = names.filter((n) => /(image|nano-banana)/i.test(n) && !/^imagen|embedding|edit-only/i.test(n));
  const score = (n) => { const i = IMAGE_MODEL_PREF.indexOf(n); return i >= 0 ? i : (/nano-banana-\d|gemini-[3-9]/.test(n) ? IMAGE_MODEL_PREF.length : IMAGE_MODEL_PREF.length + 10); };
  return ok.sort((a, b) => score(a) - score(b) || b.localeCompare(a));
}
const MAX_PROMPT = 2000, MAX_EDIT_IMAGE = 8 * 1024 * 1024;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

function createImages(o) {
  o = o || {};
  const keys = o.keys || {};
  const doFetch = o.fetch || ((...a) => fetch(...a));
  const now = o.now || Date.now;
  const log = o.log || (() => {});
  const models = Object.assign({ gemini: process.env.GEMINI_IMAGE_MODEL || '', openai: 'gpt-image-1' }, o.models || {});   // gemini trống = tự chọn
  const pinned = !!models.gemini;
  let picked = null, pickedAt = 0;                         // { list: [mô hình theo thứ tự ưu tiên] } lấy từ Google, nhớ 12 giờ
  const timeoutMs = o.timeoutMs || 120000;

  const providers = () => [
    { id: 'gemini', label: 'Google Gemini (' + (models.gemini || (picked && picked.list[0]) || 'tự chọn mô hình ảnh tốt nhất') + ')', ready: !!keys.gemini, edit: true },
    { id: 'openai', label: 'OpenAI (' + models.openai + ')', ready: !!keys.codex, edit: false },
  ];
  const ready = () => providers().filter((p) => p.ready);

  async function post(url, headers, body) {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await doFetch(url, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers), body: JSON.stringify(body), signal: ac.signal });
      let j = null; try { j = await r.json(); } catch (e) { j = null; }
      return { ok: r.ok, status: r.status, json: j };
    } catch (e) { return { ok: false, status: 0, json: null, error: e.name === 'AbortError' ? 'quá ' + Math.round(timeoutMs / 1000) + ' giây' : e.message }; }
    finally { clearTimeout(t); }
  }
  const apiError = (r) => {
    const m = r.json && r.json.error && (r.json.error.message || r.json.error.status) || r.error || ('HTTP ' + r.status);
    if (r.status === 401 || r.status === 403) return 'khóa API bị từ chối (kiểm khóa ở Cài đặt → AI)';
    if (r.status === 429) return 'hết hạn mức gọi API tạo ảnh, thử lại sau';
    return String(m).slice(0, 200);
  };

  // Danh sách mô hình ảnh khóa này dùng được, tốt nhất trước (GET /v1beta/models). Lỗi → dùng thứ tự ưu tiên có sẵn, thử lần lượt.
  async function candidates() {
    if (pinned) return [models.gemini];
    if (picked && now() - pickedAt < 12 * 3600 * 1000) return picked.list;
    const names = [];
    try {
      let tok = '';
      for (let page = 0; page < 5; page++) {
        const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 20000);
        let j = null;
        try {
          const r = await doFetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000' + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''), { headers: { 'x-goog-api-key': keys.gemini }, signal: ac.signal });
          j = r.ok ? await r.json() : null;
        } finally { clearTimeout(t); }
        if (!j) break;
        for (const m of j.models || []) if (!m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')) names.push(String(m.name || '').replace(/^models\//, ''));
        if (!j.nextPageToken) break; tok = j.nextPageToken;
      }
    } catch (e) { /* mạng lỗi: dùng danh sách có sẵn */ }
    const list = rankImageModels(names);
    if (list.length) { picked = { list }; pickedAt = now(); log('tạo ảnh: mô hình Google tốt nhất khóa này dùng được = ' + list[0]); return list; }
    return IMAGE_MODEL_PREF.slice();
  }
  async function geminiCall(model, prompt, size, base, withCfg) {
    const parts = [{ text: prompt + (base || withCfg ? '' : '\n\nTỉ lệ khung hình ' + SIZES[size].ratio + '.') }];
    if (base) parts.push({ inline_data: { mime_type: base.mime, data: base.b64 } });
    const gc = { responseModalities: ['TEXT', 'IMAGE'] };
    if (withCfg) { gc.imageConfig = { aspectRatio: SIZES[size].ratio }; if (!LEGACY_IMAGE.test(model)) gc.imageConfig.imageSize = '2K'; }
    return post('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', { 'x-goog-api-key': keys.gemini },
      { contents: [{ parts }], generationConfig: gc });
  }
  async function gemini(prompt, size, base) {
    const list = await candidates();
    let r = null, model = null;
    for (const m of list.slice(0, 4)) {
      model = m;
      r = await geminiCall(m, prompt, size, base, true);
      if (!r.ok && r.status === 400 && /image_?config|image_?size|aspect|unknown name|invalid json payload/i.test(JSON.stringify(r.json || ''))) r = await geminiCall(m, prompt, size, base, false);   // mô hình chưa nhận cấu hình khung/độ nét
      if (r.ok || !(r.status === 404 || r.status === 429 || (r.status === 400 && /not (found|supported)|does not support|response modalit/i.test(JSON.stringify(r.json || ''))))) break;   // chỉ đổi mô hình khi mô hình này không có/không tạo ảnh
      if (picked) { picked.list = picked.list.filter((x) => x !== m); }
    }
    if (!r || !r.ok) return { ok: false, error: apiError(r || { status: 0 }) };
    const cand = r.json && r.json.candidates && r.json.candidates[0];
    const ps = (cand && cand.content && cand.content.parts) || [];
    const imgs = ps.filter((p) => !p.thought).map((p) => p.inlineData || p.inline_data).filter((x) => x && x.data);   // bỏ ảnh "nháp" lúc mô hình suy nghĩ
    const img = imgs[imgs.length - 1];
    if (!img) {
      const said = ps.map((p) => p.text).filter(Boolean).join(' ').slice(0, 200);
      return { ok: false, error: said ? 'Gemini không tạo ảnh: ' + said : 'Gemini không trả ảnh (có thể bị chặn vì nội dung). Thử mô tả khác.' };
    }
    return { ok: true, b64: img.data, mime: img.mimeType || img.mime_type || 'image/png', model };
  }
  async function openai(prompt, size) {
    const r = await post('https://api.openai.com/v1/images/generations', { authorization: 'Bearer ' + keys.codex }, { model: models.openai, prompt, size: SIZES[size].openai, n: 1 });
    if (!r.ok) return { ok: false, error: apiError(r) };
    const d = r.json && r.json.data && r.json.data[0];
    if (!d || !d.b64_json) return { ok: false, error: 'OpenAI không trả ảnh.' };
    return { ok: true, b64: d.b64_json, mime: 'image/png' };
  }

  // opts: { prompt, provider ('auto'|'gemini'|'openai'), size ('vuong'|'ngang'|'doc'), editOf (đường dẫn ảnh cần sửa), dir }
  async function generate(opts) {
    opts = opts || {};
    const prompt = String(opts.prompt || '').trim();
    if (!prompt) return { ok: false, error: 'Chưa có mô tả ảnh.' };
    if (prompt.length > MAX_PROMPT) return { ok: false, error: 'Mô tả dài quá ' + MAX_PROMPT + ' ký tự.' };
    const size = SIZES[opts.size] ? opts.size : 'vuong';
    const rdy = ready();
    if (!rdy.length) return { ok: false, noKey: true, error: 'Chưa có khóa API tạo ảnh (Google Gemini hoặc OpenAI). Thêm ở Cài đặt → AI, hoặc dùng /ve để AI vẽ bằng mã (không cần khóa).' };
    let pid = opts.provider && opts.provider !== 'auto' ? opts.provider : null;
    if (pid && !rdy.some((p) => p.id === pid)) return { ok: false, error: 'Nhà cung cấp "' + pid + '" chưa có khóa API.' };
    let base = null;
    if (opts.editOf) {
      try {
        const st = fs.statSync(opts.editOf);
        if (st.size > MAX_EDIT_IMAGE) return { ok: false, error: 'Ảnh cần sửa lớn quá (> 8 MB).' };
        const ext = path.extname(opts.editOf).slice(1).toLowerCase();
        if (!MIME[ext]) return { ok: false, error: 'Chỉ sửa được ảnh png/jpg/webp.' };
        base = { mime: MIME[ext], b64: fs.readFileSync(opts.editOf).toString('base64') };
      } catch (e) { return { ok: false, error: 'Không đọc được ảnh cần sửa.' }; }
      if (!pid) pid = rdy.find((p) => p.edit) ? 'gemini' : null;
      if (pid !== 'gemini') return { ok: false, error: 'Sửa ảnh theo lời nhắn cần khóa Google Gemini. Hãy mô tả ảnh mới đầy đủ để tạo lại.' };
    }
    pid = pid || rdy[0].id;
    const res = pid === 'gemini' ? await gemini(prompt, size, base) : await openai(prompt, size);
    if (!res.ok) { log('tạo ảnh (' + pid + ') lỗi: ' + res.error); return { ok: false, error: res.error, provider: pid }; }
    const buf = Buffer.from(res.b64, 'base64');
    if (buf.length < 200) return { ok: false, error: 'Ảnh nhận về rỗng.', provider: pid };
    const dir = opts.dir || o.dir;
    if (!dir) return { ok: false, error: 'Chưa có thư mục lưu ảnh.' };
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'anh-' + now() + '-' + pid + '.' + (EXT[res.mime] || 'png'));
    fs.writeFileSync(file, buf);
    return { ok: true, file, provider: pid, model: res.model || (pid === 'openai' ? models.openai : null), bytes: buf.length, prompt, size, edited: !!base };
  }

  return { generate, providers, ready, SIZES };
}

module.exports = { createImages, SIZES, RATIO_TO_SIZE, rankImageModels, IMAGE_MODEL_PREF };
