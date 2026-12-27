// Kiểm thử background.js (ES module) với chrome giả. Chạy từ thư mục extension/vexere-tab-reader: node --experimental-default-type=module test/background.test.mjs
import assert from 'node:assert/strict';
const BG = new URL('../background.js', import.meta.url).href;
const APP = { url: 'https://thinhphat.pages.dev/?x=1' };
let listener = null;
function install(tabs, execImpl) {
  listener = null;
  globalThis.fetch = async () => { throw new Error('offline'); };
  globalThis.chrome = {
    runtime: { onMessageExternal: { addListener: (f) => { listener = f; } }, getManifest: () => ({ version: '1.1.0' }) },
    tabs: { query: async () => tabs },
    scripting: { executeScript: execImpl || (async (o) => (o.files ? [] : [{ result: { text: 'Tuyến\tGiờ\nA\t06:00', tables: 1, title: 't', url: 'u', complete: true, pageDate: TODAY_ISO, allRoutesVerified: true, paginationDetected: false, pageCount: 1 } }])) },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
    alarms: { create() {}, onAlarm: { addListener() {} } },
  };
}
let n = 0;
let requestedDate = null;
const TODAY_ISO = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
async function send(tabs, msg, sender, exec) {
  install(tabs, exec);
  await import(BG + '?case=' + (++n));
  return new Promise((resolve) => {
    const keep = listener(msg, sender, (r) => resolve(r));
    if (!keep) resolve(undefined);
  });
}
const cases = [
  ['forbidden sender', [], { type: 'read' }, { url: 'https://evil.example/' }],
  ['ping', [], { type: 'ping' }, APP],
  ['no tabs', [], { type: 'read' }, APP],
  ['only chrome tab', [{ id: 2, url: 'chrome://settings', title: 'Cài đặt', lastAccessed: 5 }], { type: 'read' }, { ...APP, tab: { id: 1 } }],
  ['app tab only excluded', [{ id: 1, url: 'https://thinhphat.pages.dev/', title: 'TMS' }], { type: 'read' }, { ...APP, tab: { id: 1 } }],
  ['vexere preferred', [
    { id: 1, url: 'https://thinhphat.pages.dev/', title: 'TMS', lastAccessed: 99 },
    { id: 3, url: 'https://news.example/', title: 'Tin', lastAccessed: 50 },
    { id: 4, url: 'https://vexere.com/dieu-hanh', title: 'Điều hành xe', lastAccessed: 10 },
  ], { type: 'read' }, { ...APP, tab: { id: 1 } }],
  ['most recent other', [
    { id: 1, url: 'https://thinhphat.pages.dev/', title: 'TMS', lastAccessed: 99 },
    { id: 3, url: 'https://news.example/', title: 'Tin', lastAccessed: 50 },
    { id: 5, url: 'https://other.example/', title: 'Khác', lastAccessed: 60 },
  ], { type: 'read' }, { ...APP, tab: { id: 1 } }],
  ['hint no match', [{ id: 3, url: 'https://news.example/', title: 'Tin', lastAccessed: 50 }], { type: 'read', hint: 'vexere' }, { ...APP, tab: { id: 1 } }],
  ['hint chrome', [{ id: 2, url: 'chrome://extensions', title: 'Tiện ích vexere', lastAccessed: 5 }], { type: 'read', hint: 'vexere' }, { ...APP, tab: { id: 1 } }],
  ['read ok', [{ id: 3, url: 'https://vexere.com/x', title: 'Vexere', lastAccessed: 5 }], { type: 'read' }, { ...APP, tab: { id: 1 } }],
  ['date forwarded', [{ id: 3, url: 'https://vexere.com/x', title: 'Vexere', lastAccessed: 5 }], { type: 'read', date: '2026-12-15' }, { ...APP, tab: { id: 1 } }, async (o) => { if (o.args) requestedDate = o.args[0]; return o.files ? [] : [{ result: { text: 'Tuyến\\tGiờ\\nA\\t06:00', tables: 1, title: 'Vexere', url: 'u', complete: true, pageDate: '2026-12-15', allRoutesVerified: true, paginationDetected: false, pageCount: 1 } }]; }],
  ['no table', [{ id: 3, url: 'https://vexere.com/x', title: 'Vexere', lastAccessed: 5 }], { type: 'read' }, { ...APP, tab: { id: 1 } }, async (o) => (o.files ? [] : [{ result: { text: 'Trang trống', tables: 0, title: '', url: '' } }])],
  ['no vexere tab: không đọc tab khác', [{ id: 3, url: 'https://news.example/', title: 'Tin', lastAccessed: 50 }], { type: 'read' }, { ...APP, tab: { id: 1 } }],
  ['vexere trống', [{ id: 3, url: 'https://vexere.com/x', title: 'Vexere', lastAccessed: 5 }], { type: 'read' }, { ...APP, tab: { id: 1 } }, async (o) => (o.files ? [] : [{ result: { text: '', tables: 0, title: '', url: '' } }])],
  ['pdf denied', [{ id: 3, url: 'https://x.example/a.pdf', title: 'pdf', lastAccessed: 5 }], { type: 'read' }, { ...APP, tab: { id: 1 } }, async () => { throw new Error('Cannot access contents'); }],
];

let pass = 0;
const seen = {};
for (const [name, tabs, msg, sender, exec] of cases) {
  const r = await send(tabs, msg, sender, exec);
  seen[name] = r;
  console.log(name.padEnd(24), JSON.stringify(r).slice(0, 150));
  pass++;
}
// Kiểm tra hành vi mới: không đọc nhầm tab khác; tab Vexere trống báo rõ cách xử lý
assert.equal(seen['read ok'].error, undefined, 'đọc VeXeRe có snapshot đã xác minh phải thành công');
assert.equal(requestedDate, '2026-12-15', 'background phải chuyển ngày TMS tới content script');
assert.equal(seen['date forwarded'].error, undefined);
assert.equal(seen['no vexere tab: không đọc tab khác'].error, 'no_tab');
assert.match(seen['no vexere tab: không đọc tab khác'].message, /Không thấy tab Vexere/);
assert.equal(seen['vexere trống'].error, 'no_table');
assert.match(seen['vexere trống'].message, /chưa hiện nội dung/);
console.log('ca đã chạy:', pass);
process.exit(0);
