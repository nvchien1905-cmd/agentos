'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { gaveUp, parseShow } = require('../src/alert-lib');

test('cảnh báo "systemd bỏ cuộc" chỉ khi dịch vụ dừng hẳn, không khi nó đã tự chạy lại', () => {
  assert.equal(gaveUp(parseShow('ActiveState=active\nSubState=running\nNRestarts=1\n')), false);
  assert.equal(gaveUp(parseShow('ActiveState=activating\nSubState=auto-restart\n')), false);
  assert.equal(gaveUp(parseShow('ActiveState=failed\nSubState=failed\n')), true);
  assert.equal(gaveUp(parseShow('ActiveState=inactive\nSubState=dead\n')), true);
  assert.equal(gaveUp({}), true, 'không đọc được trạng thái thì vẫn báo');
});

test('agentos-alert@ truyền tên dịch vụ cho alert.js để kiểm tra trước khi báo', () => {
  const unit = fs.readFileSync(path.join(__dirname, '../../iso/config/includes.chroot/etc/systemd/system/agentos-alert@.service'), 'utf8');
  assert.match(unit, /alert-cli\.js --unit %i "/);
  assert.match(fs.readFileSync(path.join(__dirname, '../src/alert-cli.js'), 'utf8'), /gaveUp\(st\)/);
});
