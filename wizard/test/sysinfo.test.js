'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const S = require('../lib/sysinfo');

const DMI = `Handle 0x0000, DMI type 0, 24 bytes
BIOS Information
\tVendor: American Megatrends Inc.
\tVersion: F.55
\tRelease Date: 03/15/2018

Handle 0x0001, DMI type 1, 27 bytes
System Information
\tManufacturer: HP
\tProduct Name: ProDesk 400 G4
\tVersion: To Be Filled By O.E.M.
\tSerial Number: ABC123

Handle 0x0002, DMI type 2, 15 bytes
Base Board Information
\tManufacturer: HP
\tProduct Name: 82B2

Handle 0x0010, DMI type 17, 40 bytes
Memory Device
\tSize: 8192 MB
\tLocator: DIMM1
\tType: DDR4
\tSpeed: 2400 MT/s
\tManufacturer: Samsung
\tPart Number: M471A1K43

Handle 0x0011, DMI type 17, 40 bytes
Memory Device
\tSize: No Module Installed
\tLocator: DIMM2
`;

test('đọc hãng/đời máy/BIOS/RAM từ dmidecode, bỏ chữ rác của nhà sản xuất', () => {
  const m = S.parseMachine(DMI);
  assert.equal(m.maker, 'HP'); assert.equal(m.model, 'ProDesk 400 G4'); assert.equal(m.version, '');
  assert.equal(m.biosDate, '2018-03-15'); assert.equal(m.biosYear, 2018);
  assert.equal(m.ram.length, 1); assert.equal(m.ram[0].sizeMb, 8192); assert.equal(m.ramSlots, 2);
  assert.equal(m.virtual, false);
  assert.equal(S.parseMachine('Handle 0x1, DMI type 1, 1 bytes\nSystem Information\n\tManufacturer: innotek GmbH\n\tProduct Name: VirtualBox\n').virtual, true);
});

test('CPU %, RAM, ổ đĩa, SMART, df, ps', () => {
  const a = S.parseStat('cpu  100 0 100 800 0 0 0 0 0 0\n'), b = S.parseStat('cpu  150 0 150 900 0 0 0 0 0 0\n');
  assert.equal(S.cpuPercent(a, b), 50); assert.equal(S.cpuPercent(null, b), null);
  const mem = S.parseMeminfo('MemTotal: 8000000 kB\nMemAvailable: 2000000 kB\nSwapTotal: 1000 kB\nSwapFree: 400 kB\n');
  assert.equal(mem.used, 6000000 * 1024); assert.equal(mem.swapUsed, 600 * 1024);
  const d = S.parseDisks(JSON.stringify({ blockdevices: [{ name: 'sda', size: '256060514304', type: 'disk', model: 'JIOONE M.2 ', rota: false, tran: 'sata' }, { name: 'loop0', type: 'loop' }, { name: 'nvme0n1', type: 'disk', size: 512110190592, rota: false, tran: 'nvme' }] }));
  assert.equal(d.length, 2); assert.equal(d[0].kind, 'SSD'); assert.equal(d[0].sizeGb, 238.5); assert.equal(d[1].kind, 'NVMe SSD');
  assert.deepEqual(S.parseDisks('lỗi'), []);
  const sm = S.parseSmart('SMART overall-health self-assessment test result: PASSED\n  9 Power_On_Hours          0x0032   090   090   000    Old_age   Always       -       12345\n194 Temperature_Celsius     0x0022   064   050   000    Old_age   Always       -       36\n  5 Reallocated_Sector_Ct   0x0033   100   100   010    Pre-fail  Always       -       0\n');
  assert.equal(sm.ok, true); assert.equal(sm.hours, 12345); assert.equal(sm.tempC, 36); assert.equal(sm.reallocated, 0);
  assert.equal(S.parseSmart('SMART overall-health self-assessment test result: FAILED!').ok, false);
  assert.equal(S.parseSmart(''), null);
  const df = S.parseDf('Filesystem 1-blocks Used Available Capacity Mounted on\n/dev/sda2 1000 400 600 40% /\ntmpfs 5 0 5 0% /run\n/dev/loop1 10 10 0 100% /snap/x\n');
  assert.deepEqual(df, [{ dev: '/dev/sda2', total: 1000, used: 400, mount: '/' }]);
  const ps = S.parsePs('  PID %CPU %MEM USER COMMAND\n 12 55.5 3.2 root node\n 13 1.0 0.1 agentos chrome\n');
  assert.equal(ps[0].cpu, 55.5); assert.equal(ps[1].cmd, 'chrome');
  assert.deepEqual(S.parseGpu('00:02.0 VGA compatible controller: Intel Corporation UHD Graphics 630 (rev 02)\n00:1f.3 Audio device: x\n'), ['Intel Corporation UHD Graphics 630']);
});

test('info()/live() ghép từ lệnh của máy; thiếu lệnh thì bỏ phần đó, không lỗi; đánh giá nêu máy cũ + ổ báo hỏng', async () => {
  const run = async (cmd) => {
    if (cmd === 'dmidecode') return { code: 0, out: DMI };
    if (cmd === 'lsblk') return { code: 0, out: JSON.stringify({ blockdevices: [{ name: 'sda', size: 256060514304, type: 'disk', model: 'X', rota: true }] }) };
    if (cmd === 'smartctl') return { code: 0, out: 'SMART overall-health self-assessment test result: FAILED!' };
    return { code: 1, out: '' };
  };
  const t = { v: 1e12 };
  const L = S.createSysInfo({ run, now: () => t.v, read: (f) => (f === '/proc/cpuinfo' ? 'processor : 0\nmodel name : Intel(R) Core(TM) i5\ncpu MHz : 2400.0\n' : (f === '/proc/meminfo' ? 'MemTotal: 4194304 kB\nMemAvailable: 1048576 kB\n' : (f === '/proc/stat' ? 'cpu 10 0 10 80 0\n' : ''))), ls: () => [] });
  const info = await L.info();
  assert.equal(info.machine.model, 'ProDesk 400 G4'); assert.equal(info.cpu.model, 'Intel(R) Core(TM) i5'); assert.equal(info.ram.totalGb, 4); assert.equal(info.disks[0].kind, 'HDD (ổ cứng quay)');
  const live = await L.live(); assert.equal(live.cpuPercent, null); assert.equal(live.mem.percent, 75);
  const v = S.verdict(Object.assign({}, info, { bios: Object.assign({}, info.bios, { ageYears: 10 }) }), live);
  assert.ok(v.some((x) => x.name === 'Đời máy' && x.status === 'warn')); assert.ok(v.some((x) => /Báo hỏng/.test(x.detail) && x.status === 'fail')); assert.ok(v.some((x) => x.name === 'Bộ nhớ RAM' && x.status === 'warn'));
  const empty = S.createSysInfo({ run: async () => { throw new Error('không có lệnh'); }, read: () => '', ls: () => [] });
  const e = await empty.info(); assert.ok(e.notes.length >= 1); assert.deepEqual(e.disks, []);
});

test('trang Cài đặt có tab "Cấu hình và hiệu suất" + đường API', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'settings', 'index.html'), 'utf8'), srv = fs.readFileSync(path.join(__dirname, '..', 'settings', 'server.js'), 'utf8');
  assert.match(html, /\['hw', '📈'/); assert.match(html, /hw: function \(\)/); assert.match(srv, /'GET \/api\/sysinfo'/); assert.match(srv, /'GET \/api\/sysinfo\/live'/);
  const m = /<script>([\s\S]*)<\/script>/.exec(html); assert.doesNotThrow(() => new Function(m[1]));
});
