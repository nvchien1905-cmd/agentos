#!/usr/bin/env node
'use strict';
// TRÌNH DUYỆT CHO AI — MỘT Chrome dùng chung (đã đăng nhập), MỖI AI MỘT TAB RIÊNG.
// Máy chủ MCP này thay cho playwright-mcp thường: nối vào Chrome đang chạy qua CDP, nhưng chỉ "thấy" các tab do CHÍNH tiến trình này mở (kể cả cửa sổ bật lên từ tab của nó).
// Nhiều AI/cuộc trò chuyện chạy song song, mỗi AI một tiến trình + một tab, dùng chung cookie/đăng nhập của Chrome nhưng không đè lên tab của nhau (playwright-mcp thường nối chung sẽ dùng chung MỘT tab).
// Tham số: --cdp <http://127.0.0.1:cổng>  --output-dir <thư mục>  [--images] (mặc định bỏ ảnh trong phản hồi như cấu hình cũ)
// Cần playwright-core (có sẵn trong /opt/agentos/tools); đặt AGENTOS_TOOLS_DIR nếu cài ở chỗ khác.
const TOOLS_DIR = process.env.AGENTOS_TOOLS_DIR || '/opt/agentos/tools';


// Bọc BrowserContext dùng chung thành "ngữ cảnh chỉ có các tab của mình". Tách riêng để thử nghiệm.
// Chrome phát sự kiện "tab mới" TRƯỚC khi newPage() trả về (lúc đó tab chưa được đánh dấu là của mình) nên tab do mình mở được báo lại cho các listener ngay khi newPage xong.
// DÙNG LẠI TAB CÓ SẴN: AI vào một trang mà Chrome đang có sẵn tab cùng trang (vd Zalo/Facebook chủ máy đã mở để đăng nhập) thì dùng luôn tab đó,
// không mở tab thứ hai (Zalo Web chỉ cho 1 tab hoạt động: tab mới bắt "Kích hoạt", tab cũ bị khóa). Tab đang do AI KHÁC (tiến trình còn sống) dùng thì không lấy.
// Tab mượn KHÔNG bị đóng khi AI xong việc (chỉ trả lại). claims: { claim(page), release(page), takenByOther(page) } — sổ đăng ký dùng chung giữa các tiến trình.
const sameSite = (a, b) => { try { const x = new URL(a), y = new URL(b); return /^https?:$/.test(x.protocol) && x.host === y.host; } catch (e) { return false; } };
const isBlank = (u) => !u || u === 'about:blank' || u.startsWith('chrome://newtab');
function scopeContext(base, claims) {
  claims = claims || { claim: async () => {}, release: async () => {}, takenByOther: async () => false };
  const own = new Set(), borrowed = new Set();
  const listeners = new Set();                                            // các hàm đã đăng ký nghe sự kiện 'page'
  const wrapped = new Map();                                              // hàm gốc -> bản bọc (để gỡ listener)
  const track = (page) => {
    if (own.has(page)) return false;
    own.add(page);
    page.once('close', () => { own.delete(page); borrowed.delete(page); Promise.resolve(claims.release(page)).catch(() => {}); });
    page.on('popup', (p) => track(p));                                   // cửa sổ bật lên từ tab của mình cũng là của mình
    Promise.resolve(claims.claim(page)).catch(() => {});
    hookGoto(page);
    return true;
  };
  const announce = (pg) => { for (const fn of [...listeners]) fn(pg); };
  // Trang trắng DUY NHẤT của AI sắp vào url: có tab sẵn cùng trang (không của AI khác) thì chuyển sang tab đó, đóng trang trắng
  async function findExisting(url) {
    for (const pg of base.pages()) {
      if (own.has(pg) || pg.isClosed() || !sameSite(pg.url(), url)) continue;
      if (await claims.takenByOther(pg)) continue;
      return pg;
    }
    return null;
  }
  function hookGoto(page) {
    if (!page || typeof page.goto !== 'function' || typeof page.url !== 'function') return;
    const orig = page.goto.bind(page);
    page.goto = async (url, opts) => {
      const mine = [...own].filter((x) => !x.isClosed());
      if (mine.length === 1 && mine[0] === page && isBlank(page.url())) {
        let ex = null; try { ex = await findExisting(url); } catch (e) { ex = null; }
        if (ex) {
          borrowed.add(ex); track(ex); announce(ex);
          try { await ex.bringToFront(); } catch (e) { /* bỏ qua */ }
          try { await page.close(); } catch (e) { /* đã đóng */ }
          const same = (() => { try { const a = new URL(url), b = new URL(ex.url()); return a.pathname === '/' && !a.search || (a.pathname === b.pathname && a.search === b.search); } catch (e) { return false; } })();
          if (!same) return ex.goto(url, opts);
          return null;
        }
      }
      return orig(url, opts);
    };
  }
  const wrap = (fn) => {
    if (wrapped.has(fn)) return wrapped.get(fn);
    const w = (page) => {
      if (own.has(page)) return fn(page);
      Promise.resolve(page.opener()).then((o) => { if (o && own.has(o)) { track(page); fn(page); } }).catch(() => {});   // tab của AI khác: bỏ qua
    };
    wrapped.set(fn, w); return w;
  };
  let scoped;
  const handler = {
    get(t, p) {
      if (p === 'pages') return () => [...own].filter((x) => !x.isClosed());
      if (p === 'newPage') return async (...a) => { const pg = await t.newPage(...a); if (track(pg)) for (const fn of [...listeners]) fn(pg); return pg; };
      if (p === 'on' || p === 'addListener' || p === 'prependListener') return (ev, fn) => { if (ev === 'page') { listeners.add(fn); t[p]('page', wrap(fn)); } else t[p](ev, fn); return scoped; };
      if (p === 'once') return (ev, fn) => { if (ev !== 'page') { t.once(ev, fn); return scoped; } const one = (pg) => { listeners.delete(one); t.off('page', wrap(one)); fn(pg); }; listeners.add(one); t.on('page', wrap(one)); return scoped; };
      if (p === 'off' || p === 'removeListener') return (ev, fn) => { if (ev === 'page') { listeners.delete(fn); t[p]('page', wrap(fn)); } else t[p](ev, fn); return scoped; };
      if (p === 'close' || p === 'closeOwn') return async () => { for (const pg of [...own]) { if (borrowed.has(pg)) { await Promise.resolve(claims.release(pg)).catch(() => {}); continue; } try { await pg.close(); } catch (e) { /* đã đóng */ } } };      // KHÔNG đóng Chrome/ngữ cảnh dùng chung, KHÔNG đóng tab mượn
      // XONG VIỆC: GIỮ tab đang có trang để chủ máy xem tiếp (trước đây đóng hết → chủ máy vừa mở là tab biến mất). Chỉ đóng tab trắng; tab giữ lại được AI sau dùng lại, quá nhiều thì đóng tab cũ nhất.
      if (p === 'leave') return async (max) => {
        for (const pg of [...own]) {
          if (borrowed.has(pg)) { await Promise.resolve(claims.release(pg)).catch(() => {}); continue; }
          let u = ''; try { u = pg.isClosed() ? '' : pg.url(); } catch (e) { u = ''; }
          if (isBlank(u) || !claims.keep) { try { await pg.close(); } catch (e) { /* đã đóng */ } continue; }
          await Promise.resolve(claims.keep(pg)).catch(() => {});
        }
        if (claims.trim) await Promise.resolve(claims.trim(max)).catch(() => {});
      };
      if (p === 'borrowedCount') return () => borrowed.size;
      if (p === 'ownCount') return () => own.size;
      const v = t[p]; return typeof v === 'function' ? v.bind(t) : v;
    },
  };
  scoped = new Proxy(base, handler);
  return scoped;
}

// Sổ đăng ký tab đang dùng: mỗi tab (targetId) một tệp chứa pid tiến trình AI đang giữ. Pid đã chết = tab tự do.
function fileClaims(base, dir) {
  const fsx = require('fs'), path = require('path');
  try { fsx.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e) { /* bỏ qua */ }
  const ids = new WeakMap();
  const idOf = async (page) => { if (ids.has(page)) return ids.get(page); const s = await base.newCDPSession(page); try { const r = await s.send('Target.getTargetInfo'); ids.set(page, r.targetInfo.targetId); return r.targetInfo.targetId; } finally { s.detach().catch(() => {}); } };
  const f = (id) => path.join(dir, String(id).replace(/[^A-Za-z0-9]/g, ''));
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  return {
    async claim(page) { fsx.writeFileSync(f(await idOf(page)), String(process.pid)); },
    async release(page) { const id = ids.get(page); if (!id) return; try { if (fsx.readFileSync(f(id), 'utf8').trim() === String(process.pid)) fsx.unlinkSync(f(id)); } catch (e) { /* không có */ } },
    async keep(page) { const id = await idOf(page); fsx.writeFileSync(f(id), 'kept:' + Date.now()); },          // tab giữ lại sau việc: không ai giữ (AI sau dùng lại được)
    async trim(max) {                                                     // giữ tối đa `max` tab; dọn sổ của tab đã đóng
      max = Number(max) > 0 ? Number(max) : 6;
      const live = new Map(); for (const pg of base.pages()) { try { if (!pg.isClosed()) live.set(f(await idOf(pg)), pg); } catch (e) { /* bỏ qua */ } }
      const kept = [];
      for (const name of fsx.readdirSync(dir)) {
        const file = path.join(dir, name); let v = ''; try { v = fsx.readFileSync(file, 'utf8').trim(); } catch (e) { continue; }
        const pg = live.get(file);
        if (!pg) { const pid = Number(v); if (!(pid > 0 && alive(pid))) { try { fsx.unlinkSync(file); } catch (e) { /* bỏ qua */ } } continue; }
        if (v.startsWith('kept:')) kept.push({ t: Number(v.slice(5)) || 0, page: pg, file });
      }
      kept.sort((a, b) => a.t - b.t);
      while (kept.length > max) { const k = kept.shift(); try { await k.page.close(); } catch (e) { /* đã đóng */ } try { fsx.unlinkSync(k.file); } catch (e) { /* bỏ qua */ } }
    },
    async takenByOther(page) { let pid = 0; try { pid = Number(fsx.readFileSync(f(await idOf(page)), 'utf8')); } catch (e) { return false; } return pid > 0 && pid !== process.pid && alive(pid); },
  };
}

async function main() {
  const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
  const cdp = opt('--cdp', process.env.AGENTOS_CDP || '');
  if (!cdp) { process.stderr.write('Thiếu --cdp <địa chỉ Chrome>\n'); process.exit(2); }
  const req = (m) => require(require.resolve(m, { paths: [TOOLS_DIR] }));
  const { chromium } = req('playwright-core');
  const { tools } = req('playwright-core/lib/coreBundle');
  const { StdioServerTransport } = req('playwright-core/lib/utilsBundle');

  const browser = await chromium.connectOverCDP(cdp, { timeout: 30000 });
  const base = browser.contexts()[0] || await browser.newContext();       // ngữ cảnh mặc định của Chrome = hồ sơ đã đăng nhập
  const claimDir = process.env.AGENTOS_TAB_CLAIMS || require('path').join(require('os').tmpdir(), 'agentos-tab-claims-' + (typeof process.getuid === 'function' ? process.getuid() : 'u'));
  const scoped = scopeContext(base, fileClaims(base, claimDir));
  const config = { outputDir: opt('--output-dir', undefined), imageResponses: args.includes('--images') ? 'allow' : 'omit' };
  if (!config.outputDir) delete config.outputDir;
  const server = await tools.createConnection(config, async () => scoped);

  let closing = false;
  const bye = async () => { if (closing) return; closing = true; try { await scoped.leave(Number(process.env.AGENTOS_KEEP_TABS) || 6); } catch (e) { /* bỏ qua */ } try { await browser.close(); } catch (e) { /* chỉ ngắt kết nối */ } process.exit(0); };
  process.on('SIGTERM', bye); process.on('SIGINT', bye); process.stdin.on('end', bye); process.stdin.on('close', bye);
  await server.connect(new StdioServerTransport());
}

if (require.main === module) main().catch((e) => { process.stderr.write('Lỗi trình duyệt MCP: ' + (e && e.stack || e) + '\n'); process.exit(1); });
module.exports = { scopeContext };
