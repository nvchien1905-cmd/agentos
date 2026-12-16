'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runProcess } = require('../src/engines/proc');
const run = (code, o) => runProcess(Object.assign({ bin: process.execPath, args: ['-e', code], cwd: __dirname, input: '' }, o)).done;
const TICK = 'let n=0;const t=setInterval(()=>{process.stdout.write(".");if(++n>=30){clearInterval(t);}},100)';

test('việc dài: hết hạn mà AI VẪN ĐANG LÀM (còn in ra) thì tự gia hạn, không cắt', async () => {
  const ext = [];
  const r = await run(TICK, { timeoutMs: 600, idleMs: 2000, maxMs: 60000, onExtend: (ran) => ext.push(ran) });
  assert.equal(r.killedBy, null, 'chạy tới khi xong'); assert.ok(ext.length >= 2, 'đã gia hạn ' + ext.length + ' lần');
});
test('việc dài: không có maxMs thì vẫn cắt đúng hạn như cũ', async () => {
  const r = await run(TICK, { timeoutMs: 600, idleMs: 2000 });
  assert.equal(r.killedBy, 'timeout');
});
test('việc dài: chạm trần an toàn maxMs thì cắt dù vẫn đang làm', async () => {
  const r = await run('setInterval(()=>process.stdout.write("."),50)', { timeoutMs: 300, idleMs: 1500, maxMs: 900 });
  assert.equal(r.killedBy, 'timeout');
});
test('việc dài: AI im lặng quá idleMs vẫn bị coi là kẹt (không gia hạn)', async () => {
  const r = await run('process.stdout.write(".");setTimeout(()=>{},5000)', { timeoutMs: 1000, idleMs: 200, maxMs: 60000 });
  assert.equal(r.killedBy, 'stalled');
});
test('index.js truyền maxMs (trần, mặc định 7 ngày) cho engine', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'index.js'), 'utf8');
  assert.ok((src.match(/maxMs: cfg\.jobMaxMs/g) || []).length >= 4);
  assert.match(require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'config.js'), 'utf8'), /jobMaxMs: \(Number\(env\.JOB_MAX_SEC\) \|\| 7 \* 24 \* 3600\)/);
});
