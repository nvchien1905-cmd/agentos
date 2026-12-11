'use strict';
// CẤU HÌNH + HIỆU SUẤT MÁY cho trang Cài đặt (chỉ đọc, không đổi gì trên máy).
//  - info(): thông số cố định — hãng, tên máy (đời máy), BIOS (ngày BIOS ≈ năm sản xuất), CPU, RAM (từng thanh), ổ đĩa (+ sức khỏe SMART), card đồ họa, pin, hệ điều hành.
//  - live(): số liệu đang chạy — CPU %, RAM, swap, nhiệt độ, xung nhịp, ổ đĩa, mạng (tốc độ), pin, tiến trình nặng nhất.
// Mọi lệnh gọi qua deps.run (dễ thử); thiếu lệnh/quyền thì bỏ phần đó chứ không lỗi cả trang.
const fs = require('fs');
const os = require('os');

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : null; };
const gb = (b) => (b == null ? null : Math.round((b / 1073741824) * 10) / 10);

// ---------- bộ phân tích (thuần, có test) ----------
// dmidecode -t 1,2,3,0,17 → các khối "Tên\n\tKhóa: giá trị"
function parseDmi(text) {
  const blocks = [];
  String(text || '').split(/\n\s*\n/).forEach((chunk) => {
    const lines = chunk.split('\n').filter((l) => l.trim());
    if (!lines.length || !/^Handle /.test(lines[0])) return;
    const b = { type: (lines[1] || '').trim(), kv: {} };
    lines.slice(2).forEach((l) => { const m = /^\s+([^:]+):\s*(.*)$/.exec(l); if (m) b.kv[m[1].trim()] = m[2].trim(); });
    blocks.push(b);
  });
  return blocks;
}
const junk = (s) => !s || /^(to be filled|default string|not specified|not applicable|system (product|manufacturer|version)|o\.e\.m\.|none|unknown|0+$)/i.test(String(s).trim());
function pick(b, k) { const v = b && b.kv[k]; return junk(v) ? '' : v; }

// "03/15/2021" hoặc "2021-03-15" → { iso, year }
function biosDate(s) {
  s = String(s || '').trim(); let m;
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) return { iso: m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0'), year: Number(m[3]) };
  if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return { iso: m[1] + '-' + m[2] + '-' + m[3], year: Number(m[1]) };
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(s))) { const y = 2000 + Number(m[3]); return { iso: y + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0'), year: y }; }
  return null;
}

function parseMachine(dmi) {
  const blocks = parseDmi(dmi), by = (t) => blocks.find((b) => b.type === t);
  const sys = by('System Information'), board = by('Base Board Information'), bios = by('BIOS Information'), chassis = by('Chassis Information');
  const bd = biosDate(pick(bios, 'Release Date'));
  const virt = /virtualbox|vmware|kvm|qemu|bochs|xen|hyper-v|microsoft corporation.*virtual/i.test([pick(sys, 'Manufacturer'), pick(sys, 'Product Name')].join(' '));
  const ram = blocks.filter((b) => b.type === 'Memory Device' && /^\d/.test(b.kv.Size || '') && !/No Module/i.test(b.kv.Size || '')).map((b) => {
    const m = /^(\d+)\s*(MB|GB)/i.exec(b.kv.Size); const mb = m ? Number(m[1]) * (/GB/i.test(m[2]) ? 1024 : 1) : null;
    return { slot: b.kv.Locator || '', sizeMb: mb, type: b.kv.Type || '', speed: b.kv['Configured Memory Speed'] || b.kv.Speed || '', maker: junk(b.kv.Manufacturer) ? '' : b.kv.Manufacturer, part: junk(b.kv['Part Number']) ? '' : b.kv['Part Number'] };
  });
  const slots = blocks.filter((b) => b.type === 'Memory Device').length;
  return {
    maker: pick(sys, 'Manufacturer') || pick(board, 'Manufacturer'),
    model: pick(sys, 'Product Name') || pick(board, 'Product Name'),
    version: pick(sys, 'Version'),
    serial: pick(sys, 'Serial Number') || pick(board, 'Serial Number'),
    board: pick(board, 'Product Name'),
    chassis: pick(chassis, 'Type'),
    biosVendor: pick(bios, 'Vendor'), biosVersion: pick(bios, 'Version'), biosDate: bd ? bd.iso : '', biosYear: bd ? bd.year : null,
    virtual: virt, ram, ramSlots: slots,
  };
}

function parseCpuinfo(text) {
  const t = String(text || ''), model = (/model name\s*:\s*(.+)/.exec(t) || [])[1] || '';
  const logical = (t.match(/^processor\s*:/gm) || []).length;
  const phys = new Set(); let pid = '', cid = '';
  t.split('\n').forEach((l) => { let m; if ((m = /^physical id\s*:\s*(\S+)/.exec(l))) pid = m[1]; else if ((m = /^core id\s*:\s*(\S+)/.exec(l))) { cid = m[1]; phys.add(pid + ':' + cid); } });
  const mhz = (t.match(/^cpu MHz\s*:\s*([\d.]+)/gm) || []).map((l) => Number(l.split(':')[1])).filter(Number.isFinite);
  return { model: model.replace(/\s+/g, ' ').trim(), threads: logical || os.cpus().length, cores: phys.size || null, mhz: mhz.length ? Math.round(mhz.reduce((a, b) => a + b, 0) / mhz.length) : null };
}

function parseMeminfo(text) {
  const g = (k) => { const m = new RegExp('^' + k + ':\\s+(\\d+)', 'm').exec(text || ''); return m ? Number(m[1]) * 1024 : null; };
  const total = g('MemTotal'), avail = g('MemAvailable'), st = g('SwapTotal'), sf = g('SwapFree');
  return { total, avail, used: total != null && avail != null ? total - avail : null, swapTotal: st, swapUsed: st != null && sf != null ? st - sf : null };
}

// /proc/stat dòng "cpu ..." → { idle, total }
function parseStat(text) {
  const l = String(text || '').split('\n').find((x) => /^cpu\s/.test(x)); if (!l) return null;
  const v = l.trim().split(/\s+/).slice(1).map(Number); const idle = (v[3] || 0) + (v[4] || 0);
  return { idle, total: v.reduce((a, b) => a + (b || 0), 0) };
}
const cpuPercent = (a, b) => (!a || !b || b.total <= a.total ? null : Math.max(0, Math.min(100, Math.round((1 - (b.idle - a.idle) / (b.total - a.total)) * 1000) / 10)));

// lsblk -J -b -o NAME,SIZE,TYPE,MODEL,ROTA,TRAN,MOUNTPOINT
function parseDisks(json) {
  let j; try { j = JSON.parse(json); } catch (e) { return []; }
  return (j.blockdevices || []).filter((d) => d.type === 'disk' && !/^(loop|ram|zram|sr)/.test(d.name)).map((d) => ({
    name: d.name, model: String(d.model || '').trim(), sizeGb: gb(num(d.size)), kind: /nvme/i.test(d.name) || /nvme/i.test(d.tran || '') ? 'NVMe SSD' : (d.rota === true || d.rota === '1' || d.rota === 1 ? 'HDD (ổ cứng quay)' : 'SSD'), tran: d.tran || '',
  }));
}
// smartctl -H -A: kết luận + nhiệt độ + giờ chạy + % hao mòn (NVMe)
function parseSmart(text) {
  const t = String(text || ''); if (!t.trim()) return null;
  const pass = /overall-health[^\n]*:\s*PASSED/i.test(t) || /SMART Health Status:\s*OK/i.test(t), bad = /overall-health[^\n]*:\s*FAILED/i.test(t) || /SMART Health Status:\s*(?!OK)\S/i.test(t);
  const hours = (/Power_On_Hours[^\n]*?(\d+)\s*(?:\(|$)/m.exec(t) || /Power On Hours:\s*([\d,]+)/i.exec(t) || [])[1];
  const temp = (/Temperature:\s*(\d+)\s*Celsius/i.exec(t) || /Temperature_Celsius[^\n]*?(\d+)(?:\s*\(|\s*$)/m.exec(t) || [])[1];
  const used = (/Percentage Used:\s*(\d+)%/i.exec(t) || [])[1];
  const realloc = (/Reallocated_Sector_Ct[^\n]*?(\d+)\s*$/m.exec(t) || [])[1];
  return { ok: bad ? false : (pass ? true : null), hours: hours ? Number(String(hours).replace(/,/g, '')) : null, tempC: temp ? Number(temp) : null, wearPct: used != null ? Number(used) : null, reallocated: realloc != null ? Number(realloc) : null };
}

function parseGpu(text) {
  return String(text || '').split('\n').filter((l) => /VGA|3D controller|Display controller/i.test(l)).map((l) => l.replace(/^\S+\s+[^:]+:\s*/, '').replace(/\s*\(rev [^)]*\)\s*$/, '').trim());
}

// df -P -B1 → ổ gắn thật
function parseDf(text) {
  return String(text || '').split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 6 && /^\/dev\//.test(p[0]) && !/^\/(snap|boot\/efi)/.test(p[5]) && !/loop/.test(p[0]))
    .map((p) => ({ dev: p[0], total: Number(p[1]), used: Number(p[2]), mount: p.slice(5).join(' ') })).filter((d) => d.total > 0);
}
function parsePs(text) {
  return String(text || '').split('\n').slice(1).map((l) => /^\s*(\d+)\s+([\d.]+)\s+([\d.]+)\s+(\S+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), cpu: Number(m[2]), mem: Number(m[3]), user: m[4], cmd: m[5].slice(0, 80) }));
}

// ---------- đọc từ máy ----------
function createSysInfo(deps) {
  deps = deps || {};
  const read = deps.read || ((f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } });
  const run = deps.run || (async () => ({ code: 1, out: '', err: '' }));
  const now = deps.now || Date.now;
  const sh = async (cmd, args, timeout) => { try { const r = await run(cmd, args, { timeout: timeout || 8000 }); return r && r.out != null ? String(r.out) : ''; } catch (e) { return ''; } };
  const ls = deps.ls || ((d) => { try { return fs.readdirSync(d); } catch (e) { return []; } });
  let prevStat = null, prevNet = null, cache = null;

  function battery() {
    const base = '/sys/class/power_supply/'; const out = [];
    ls(base).filter((n) => /^BAT/i.test(n)).forEach((n) => {
      const r = (k) => read(base + n + '/' + k).trim();
      const full = num(r('energy_full') || r('charge_full')), design = num(r('energy_full_design') || r('charge_full_design')), cap = num(r('capacity'));
      out.push({ name: n, percent: cap, status: r('status'), healthPct: full && design ? Math.round((full / design) * 100) : null, cycles: num(r('cycle_count')) });
    });
    return out;
  }
  function temps() {
    const out = [];
    ls('/sys/class/thermal').filter((n) => /^thermal_zone/.test(n)).forEach((n) => {
      const t = num(read('/sys/class/thermal/' + n + '/temp').trim()); const ty = read('/sys/class/thermal/' + n + '/type').trim();
      if (t != null && t > 0) out.push({ name: ty || n, c: Math.round(t / 100) / 10 });
    });
    ls('/sys/class/hwmon').forEach((h) => {
      const name = read('/sys/class/hwmon/' + h + '/name').trim();
      ls('/sys/class/hwmon/' + h).filter((f) => /^temp\d+_input$/.test(f)).forEach((f) => {
        const t = num(read('/sys/class/hwmon/' + h + '/' + f).trim()); const lab = read('/sys/class/hwmon/' + h + '/' + f.replace('_input', '_label')).trim();
        if (t != null && t > 0) out.push({ name: (name + ' ' + lab).trim(), c: Math.round(t / 100) / 10 });
      });
    });
    const seen = new Set(); return out.filter((x) => { const k = x.name + x.c; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
  }
  function netRates() {
    const t = read('/proc/net/dev'), at = now(); const cur = {};
    t.split('\n').slice(2).forEach((l) => { const m = /^\s*([^:\s]+):\s*(\d+)(?:\s+\d+){7}\s+(\d+)/.exec(l); if (m && m[1] !== 'lo' && !/^(veth|docker|br-)/.test(m[1])) cur[m[1]] = { rx: Number(m[2]), tx: Number(m[3]) }; });
    const res = Object.keys(cur).map((k) => {
      let rxs = null, txs = null;
      if (prevNet && prevNet.v[k] && at > prevNet.at) { const dt = (at - prevNet.at) / 1000; rxs = Math.max(0, Math.round((cur[k].rx - prevNet.v[k].rx) / dt)); txs = Math.max(0, Math.round((cur[k].tx - prevNet.v[k].tx) / dt)); }
      return { name: k, rxBytes: cur[k].rx, txBytes: cur[k].tx, rxPerSec: rxs, txPerSec: txs };
    });
    prevNet = { at, v: cur }; return res;
  }

  // Thông số cố định: nhớ 10 phút (lspci/smartctl/dmidecode chậm)
  async function info(force) {
    if (cache && !force && now() - cache.at < 600000) return cache.v;
    const [dmi, lsblk, lspci] = await Promise.all([sh('dmidecode', ['-t', '0,1,2,3,17']), sh('lsblk', ['-J', '-b', '-d', '-o', 'NAME,SIZE,TYPE,MODEL,ROTA,TRAN']), sh('lspci', [])]);
    const m = parseMachine(dmi), disks = parseDisks(lsblk);
    for (const d of disks) { const sm = parseSmart(await sh('smartctl', ['-H', '-A', '/dev/' + d.name], 15000)); d.smart = sm; }
    const osr = read('/etc/os-release'), pretty = (/PRETTY_NAME="?([^"\n]+)/.exec(osr) || [])[1] || '';
    const cpu = parseCpuinfo(read('/proc/cpuinfo')), mem = parseMeminfo(read('/proc/meminfo'));
    const age = m.biosYear && !m.virtual ? new Date(now()).getFullYear() - m.biosYear : null;
    const v = {
      machine: { maker: m.maker, model: m.model, version: m.version, serial: m.serial, board: m.board, chassis: m.chassis, virtual: m.virtual, hasDmi: !!dmi.trim() },
      bios: { vendor: m.biosVendor, version: m.biosVersion, date: m.biosDate, year: m.biosYear, ageYears: age },
      cpu, ram: { totalGb: gb(mem.total), slots: m.ramSlots, modules: m.ram.map((r) => Object.assign({}, r, { sizeGb: r.sizeMb != null ? r.sizeMb / 1024 : null })) },
      disks, gpus: parseGpu(lspci), battery: battery(), os: { name: pretty, kernel: os.release(), arch: os.arch(), host: os.hostname() },
      notes: [].concat(dmi.trim() ? [] : ['Không đọc được thông tin hãng/đời máy (cần quyền root hoặc máy không công bố).'], m.virtual ? ['Đây là máy ảo, không phải máy thật.'] : [], lsblk.trim() ? [] : ['Không đọc được danh sách ổ đĩa.']),
    };
    cache = { at: now(), v }; return v;
  }

  // Số liệu đang chạy: gọi mỗi 2–3 giây; CPU % tính từ lần gọi trước
  async function live() {
    const st = parseStat(read('/proc/stat')); const cpuPct = cpuPercent(prevStat, st); prevStat = st;
    const mem = parseMeminfo(read('/proc/meminfo'));
    const [df, ps] = await Promise.all([sh('df', ['-P', '-B1']), sh('ps', ['-eo', 'pid,pcpu,pmem,user,comm', '--sort=-pcpu'])]);
    const freqs = ls('/sys/devices/system/cpu').filter((n) => /^cpu\d+$/.test(n)).map((n) => num(read('/sys/devices/system/cpu/' + n + '/cpufreq/scaling_cur_freq').trim())).filter((x) => x != null);
    const la = os.loadavg();
    return {
      at: now(), cpuPercent: cpuPct, load: la.map((x) => Math.round(x * 100) / 100), threads: os.cpus().length,
      cpuMhz: freqs.length && freqs.some((x) => x > 0) ? Math.round(freqs.reduce((a, b) => a + b, 0) / freqs.length / 1000) : null,
      mem: { total: mem.total, used: mem.used, percent: mem.total ? Math.round((mem.used / mem.total) * 1000) / 10 : null, swapTotal: mem.swapTotal, swapUsed: mem.swapUsed },
      temps: temps(), disks: parseDf(df).map((d) => Object.assign(d, { percent: Math.round((d.used / d.total) * 1000) / 10 })), net: netRates(), battery: battery(),
      top: parsePs(ps).slice(0, 6), uptimeSec: Math.floor(os.uptime()),
    };
  }
  return { info, live };
}

// Đánh giá dễ hiểu cho khách: tuổi máy, RAM, ổ đĩa, nhiệt độ (chỉ đưa ra khi có dữ liệu)
function verdict(info, live) {
  const out = [];
  if (info.bios && info.bios.ageYears != null) {
    const a = info.bios.ageYears;
    out.push({ status: a >= 9 ? 'warn' : 'ok', name: 'Đời máy', detail: 'BIOS ghi năm ' + info.bios.year + ' (khoảng ' + a + ' năm tuổi)' + (a >= 9 ? ' — máy khá cũ, nên theo dõi ổ đĩa và quạt.' : '.') });
  }
  if (info.ram && info.ram.totalGb != null) out.push({ status: info.ram.totalGb < 8 ? 'warn' : 'ok', name: 'Bộ nhớ RAM', detail: info.ram.totalGb + ' GB' + (info.ram.totalGb < 8 ? ' — hơi ít, nên có từ 8 GB để chạy nhiều bot và trình duyệt.' : '.') });
  (info.disks || []).forEach((d) => {
    if (d.smart && d.smart.ok === false) out.push({ status: 'fail', name: 'Ổ ' + d.name, detail: 'Báo hỏng (SMART FAILED) — sao lưu dữ liệu và thay ổ ngay.' });
    else if (d.smart && d.smart.wearPct != null && d.smart.wearPct >= 80) out.push({ status: 'warn', name: 'Ổ ' + d.name, detail: 'Đã hao mòn ' + d.smart.wearPct + '% — sắp hết tuổi thọ.' });
    else if (d.smart && d.smart.reallocated > 0) out.push({ status: 'warn', name: 'Ổ ' + d.name, detail: 'Có ' + d.smart.reallocated + ' sector hỏng đã được thay thế — nên sao lưu.' });
    else if (d.smart && d.smart.ok) out.push({ status: 'ok', name: 'Ổ ' + d.name, detail: 'Sức khỏe tốt (SMART đạt).' });
  });
  if (live) {
    const hot = (live.temps || []).reduce((m, t) => Math.max(m, t.c), 0);
    if (hot >= 85) out.push({ status: 'fail', name: 'Nhiệt độ', detail: hot + '°C — quá nóng, kiểm tra quạt/bụi.' }); else if (hot >= 75) out.push({ status: 'warn', name: 'Nhiệt độ', detail: hot + '°C — hơi nóng.' });
    (live.disks || []).forEach((d) => { if (d.percent >= 90) out.push({ status: 'warn', name: 'Ổ ' + d.mount, detail: 'Đã đầy ' + d.percent + '%.' }); });
    if (live.mem && live.mem.percent >= 90) out.push({ status: 'warn', name: 'RAM đang dùng', detail: live.mem.percent + '% — gần hết bộ nhớ.' });
  }
  const bat = (info.battery || [])[0]; if (bat && bat.healthPct != null) out.push({ status: bat.healthPct < 60 ? 'warn' : 'ok', name: 'Pin', detail: 'Còn ' + bat.healthPct + '% dung lượng thiết kế.' });
  return out;
}

module.exports = { createSysInfo, verdict, parseDmi, parseMachine, parseCpuinfo, parseMeminfo, parseStat, cpuPercent, parseDisks, parseSmart, parseGpu, parseDf, parsePs, biosDate };
