'use strict';
// POST JSON tới cổng duyệt (HTTP 127.0.0.1) và CHỜ LÂU được.
// KHÔNG dùng fetch() cho các lệnh chờ người trả lời: fetch của Node (undici) tự cắt sau 300 giây chưa có phản hồi
// ("fetch failed" / HeadersTimeoutError) — 28/12/2026 ask_human chờ mã OTP tới 12 phút bị cắt ở phút thứ 5, bot báo "lỗi kết nối" và bỏ việc.
// Trả { ok, status, json() } giống Response đủ dùng cho các máy chủ MCP / hook của AgentOS.
const http = require('http');

function longPost(url, headers, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(new Error('địa chỉ cổng sai')); return; }
    const data = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: 'POST', headers: Object.assign({ 'content-length': data.length }, headers || {}) }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json: async () => JSON.parse(text), text: async () => text });
      });
      res.on('error', reject);
    });
    const ms = Number(timeoutMs) || 0;
    if (ms > 0) req.setTimeout(ms, () => req.destroy(new Error('hết ' + Math.round(ms / 1000) + ' giây chờ cổng')));
    req.on('error', reject);
    req.end(data);
  });
}

module.exports = { longPost };
