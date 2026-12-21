'use strict';
// Bot không bỏ cuộc khi mất mạng lúc khởi động (sự cố 21/12/2026: bot kế toán x79 dừng hẳn 11 tiếng)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { waitForTelegram } = require('../src/telegram');
const ROOT = path.join(__dirname, '..', '..');

test('chờ Telegram: lỗi mạng / chứng chỉ lạ / 5xx → thử lại, giãn dần tới trần, rồi chạy tiếp khi có mạng', async () => {
  const errs = [new Error('fetch failed (DEPTH_ZERO_SELF_SIGNED_CERT)'), new Error('fetch failed (ENETUNREACH)'), Object.assign(new Error('Telegram getMe: Bad Gateway'), { code: 502 }), Object.assign(new Error('Too Many Requests'), { code: 429 }), new Error('fetch failed'), new Error('fetch failed')];
  let i = 0; const waits = [];
  const tg = { getMe: async () => { if (i < errs.length) throw errs[i++]; return { username: 'ok_bot' }; } };
  const me = await waitForTelegram(tg, { sleep: async () => {}, onWait: (n, sec) => waits.push(sec), maxDelayMs: 300000 });
  assert.strictEqual(me.username, 'ok_bot');
  assert.deepStrictEqual(waits, [10, 20, 40, 80, 160, 300]);
});

test('chờ Telegram: token sai (401/404) thì thoát ngay, không chờ vô ích', async () => {
  for (const code of [401, 404]) {
    const tg = { getMe: async () => { throw Object.assign(new Error('Unauthorized'), { code }); } };
    let waited = 0;
    await assert.rejects(waitForTelegram(tg, { sleep: async () => {}, onWait: () => waited++ }), /Unauthorized/);
    assert.strictEqual(waited, 0);
  }
});

test('khởi động bộ điều phối dùng waitForTelegram và gia hạn thời gian khởi động cho systemd', () => {
  const s = fs.readFileSync(path.join(ROOT, 'orchestrator/src/index.js'), 'utf8');
  assert.match(s, /const me = await waitForTelegram\(tg,/);
  assert.match(s, /EXTEND_TIMEOUT_USEC=/);
  assert.doesNotMatch(s, /const me = await tg\.getMe\(\)/);
});

test('hồi sinh: tệp lệnh + bộ hẹn giờ có trong gói, apply.sh và ISO bật bộ hẹn giờ', () => {
  const I = path.join(ROOT, 'iso/config/includes.chroot');
  const sh = fs.readFileSync(path.join(I, 'usr/local/sbin/agentos-hoisinh'), 'utf8');
  assert.match(sh, /reset-failed/); assert.match(sh, /is-enabled/); assert.match(sh, /14400/);
  assert.match(fs.readFileSync(path.join(I, 'etc/systemd/system/agentos-hoisinh.timer'), 'utf8'), /OnUnitActiveSec=10min/);
  assert.match(fs.readFileSync(path.join(ROOT, 'update/apply.sh'), 'utf8'), /systemctl enable --now agentos-hoisinh\.timer/);
  assert.match(fs.readFileSync(path.join(ROOT, 'iso/config/hooks/normal/0280-extras.hook.chroot'), 'utf8'), /systemctl enable agentos-hoisinh\.timer/);
});
