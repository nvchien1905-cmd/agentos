'use strict';
// Tạo ảnh Google: tự chọn mô hình ảnh tốt nhất khóa dùng được, ảnh 2K, khung 3:4..., bỏ ảnh "nháp", đổi mô hình khi hết hạn mức
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createImages, rankImageModels, RATIO_TO_SIZE } = require('../src/images');

const PNG = Buffer.alloc(400, 7).toString('base64');
function fakeFetch(models, behave) {
  const calls = [];
  const f = async (url, o) => {
    calls.push({ url, body: o && o.body ? JSON.parse(o.body) : null });
    const res = (status, json) => ({ ok: status < 300, status, json: async () => json });
    if (/\/models\?/.test(url)) return res(200, { models: models.map((n) => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) });
    const m = decodeURIComponent(/models\/([^:]+):generateContent/.exec(url)[1]);
    return behave(m, JSON.parse(o.body), res);
  };
  f.calls = calls; return f;
}

test('xếp hạng mô hình: Nano Banana mới + rẻ trước, Pro sau, bỏ imagen/mô hình chữ', () => {
  const r = rankImageModels(['gemini-2.5-flash', 'imagen-4.0-generate-001', 'gemini-2.5-flash-image', 'gemini-3-pro-image', 'gemini-nano-banana-3', 'gemini-3.1-flash-image']);
  assert.deepStrictEqual(r, ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'gemini-3-pro-image', 'gemini-2.5-flash-image']);
  assert.strictEqual(RATIO_TO_SIZE['3:4'], 'doc34'); assert.strictEqual(RATIO_TO_SIZE['4:5'], 'doc45');
});

test('tạo ảnh: dùng mô hình tốt nhất, gửi khung 3:4 + 2K, lấy ảnh cuối (bỏ ảnh nháp thought)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'img-'));
  const f = fakeFetch(['gemini-2.5-flash-image', 'gemini-nano-banana-3'], (m, b, res) => res(200, { candidates: [{ content: { parts: [{ thought: true, inlineData: { data: Buffer.alloc(300, 1).toString('base64'), mimeType: 'image/png' } }, { text: 'ok' }, { inlineData: { data: PNG, mimeType: 'image/png' } }] } }] }));
  const im = createImages({ keys: { gemini: 'k' }, fetch: f, dir });
  const r = await im.generate({ prompt: 'chai nước', size: 'doc34' });
  assert.ok(r.ok, r.error); assert.strictEqual(r.model, 'gemini-nano-banana-3');
  const gen = f.calls.find((c) => /generateContent/.test(c.url));
  assert.deepStrictEqual(gen.body.generationConfig.imageConfig, { aspectRatio: '3:4', imageSize: '2K' });
  assert.strictEqual(fs.readFileSync(r.file).length, 400);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('tạo ảnh: hết hạn mức (429) hoặc không có mô hình (404) → thử mô hình kế; mô hình cũ không gửi imageSize', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'img-'));
  const f = fakeFetch(['gemini-nano-banana-3', 'gemini-3-pro-image', 'gemini-2.5-flash-image'], (m, b, res) => {
    if (m === 'gemini-nano-banana-3') return res(429, { error: { message: 'quota' } });
    if (m === 'gemini-3-pro-image') return res(404, { error: { message: 'not found' } });
    assert.strictEqual(b.generationConfig.imageConfig.imageSize, undefined);
    return res(200, { candidates: [{ content: { parts: [{ inlineData: { data: PNG, mimeType: 'image/png' } }] } }] });
  });
  const r = await createImages({ keys: { gemini: 'k' }, fetch: f, dir }).generate({ prompt: 'x', size: 'vuong' });
  assert.ok(r.ok, r.error); assert.strictEqual(r.model, 'gemini-2.5-flash-image');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('tạo ảnh: mô hình từ chối imageConfig (400) → gửi lại không có cấu hình khung', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'img-'));
  let n = 0;
  const f = fakeFetch(['gemini-nano-banana-3'], (m, b, res) => { n++; if (b.generationConfig.imageConfig) return res(400, { error: { message: 'Invalid JSON payload received. Unknown name "imageConfig"' } }); return res(200, { candidates: [{ content: { parts: [{ inlineData: { data: PNG, mimeType: 'image/png' } }] } }] }); });
  const r = await createImages({ keys: { gemini: 'k' }, fetch: f, dir }).generate({ prompt: 'x', size: 'doc45' });
  assert.ok(r.ok, r.error); assert.strictEqual(n, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});
