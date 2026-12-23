// Kiểm thử adapter trên Chromium thật với trang MÔ PHỎNG cấu trúc Điều hành xe.
// Đây KHÔNG phải trang VeXeRe thật: chỉ chứng minh logic chọn/xác minh ngày, chuyển tháng, chờ dữ liệu
// và các nhánh lỗi. Kiểm thử trên tài khoản VeXeRe thật phải làm trên máy văn phòng (xem tài liệu).
// Chạy: TMS_CHROMIUM_PATH=/đường/dẫn/chromium npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http, { type Server } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, type BrowserContext } from 'playwright-core';
import { VexereAdapter } from '../../src/vexereAdapter.js';
import { AgentError } from '../../src/errors.js';
import { parseIsoDate } from '../../src/dates.js';

const CHROMIUM = process.env.TMS_CHROMIUM_PATH;
const SKIP = CHROMIUM ? false : 'Đặt TMS_CHROMIUM_PATH để chạy kiểm thử DOM';
const TENANT = '11111111-1111-4111-8111-111111111111';
const DEFAULT_HEADERS = ['Mã chuyến', 'Tuyến', 'Giờ chạy', 'Biển số', 'Lái xe', 'Trạng thái'];

interface MockOpts {
  rows?: Record<string, string[][]>;
  loadDelayMs?: number;
  noPicker?: boolean;
  nativeDateInput?: boolean;
  wrongEcho?: boolean;
  noTable?: boolean;
  noRouteFilter?: boolean;
  unrelatedTable?: boolean;
  hasNextPage?: boolean;
  nextPageDisabled?: boolean;
  routeSelected?: string;
  routeFilterDelayMs?: number;
  headers?: string[];
  emptyWithoutMarker?: boolean;
  deferRefreshMs?: number;
  loginForm?: boolean;
  replaceTableOnRefresh?: boolean;
  hiddenRow?: boolean;
}

const ROWS_1219 = [
  ['VX-1001', 'Biên Hòa - Đà Lạt', '06:30', '60B-123.45', 'Nguyễn Văn A', 'Đang chạy'],
  ['VX-1002', 'Biên Hòa - Nha Trang', '07:00', '', '', 'Chưa gán'],
  ['VX-1003', 'Biên Hòa - Vũng Tàu', '08:15', '60B-987.65', 'Trần Văn B', 'Đang chạy'],
];

function mockHtml(o: MockOpts): string {
  const headers = o.headers ?? DEFAULT_HEADERS;
  const script = `
const DATA = ${JSON.stringify(o.rows ?? { '2026-12-18': [], '2026-12-19': ROWS_1219 })};
const OPTS = ${JSON.stringify({ loadDelayMs: o.loadDelayMs ?? 0, wrongEcho: !!o.wrongEcho, emptyWithoutMarker: !!o.emptyWithoutMarker, deferRefreshMs: o.deferRefreshMs ?? 0, replaceTableOnRefresh: !!o.replaceTableOnRefresh, routeFilterDelayMs: o.routeFilterDelayMs ?? 0, hiddenRow: !!o.hiddenRow })};
let activeDate = '2026-12-18';
const pick = document.getElementById('pick');
const cal = document.getElementById('cal');
const mlabel = document.getElementById('mlabel');
const days = document.getElementById('days');
let rowsEl = document.getElementById('rows');
const slot = document.getElementById('slot');
let view = { y: 2026, m: 12 };
function pad(n) { return String(n).padStart(2, '0'); }
function iso(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
function renderCal() {
  mlabel.textContent = 'Tháng ' + view.m + ' ' + view.y;
  days.innerHTML = '';
  const n = new Date(Date.UTC(view.y, view.m, 0)).getUTCDate();
  let tr = document.createElement('tr');
  for (let d = 1; d <= n; d++) {
    const td = document.createElement('td');
    td.setAttribute('role', 'gridcell');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = String(d);
    const day = d;
    b.addEventListener('click', () => choose(iso(view.y, view.m, day)));
    td.appendChild(b);
    tr.appendChild(td);
    if (new Date(Date.UTC(view.y, view.m - 1, d)).getUTCDay() === 6) { days.appendChild(tr); tr = document.createElement('tr'); }
  }
  days.appendChild(tr);
}
function choose(value) {
  activeDate = value;
  cal.hidden = true;
  const parts = value.split('-').map(Number);
  pick.value = OPTS.wrongEcho ? iso(parts[0], parts[1], Math.max(1, parts[2] - 1)) : value;
  if (OPTS.deferRefreshMs > 0) setTimeout(() => loadRows(value), OPTS.deferRefreshMs);
  else loadRows(value);
}
function loadRows(value) {
  if (OPTS.replaceTableOnRefresh) {
    const oldTable = rowsEl.closest('table');
    if (oldTable) {
      oldTable.outerHTML = oldTable.outerHTML;
      rowsEl = document.getElementById('rows');
    }
  }
  rowsEl.innerHTML = '';
  const div = document.createElement('div');
  div.className = 'loading';
  div.textContent = 'Đang tải…';
  slot.appendChild(div);
  setTimeout(() => { div.remove(); renderRows(value); }, OPTS.loadDelayMs);
}
function renderRows(value) {
  rowsEl.innerHTML = '';
  const data = DATA[value] || [];
  for (const cells of data) {
    const tr = document.createElement('tr');
    for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); }
    rowsEl.appendChild(tr);
  }
  if (OPTS.hiddenRow) {
    const hidden = document.createElement('tr');
    hidden.style.display = 'none';
    for (const value of ['VX-HIDDEN', 'Tuyến ẩn', '00:01', '', '', 'Ẩn']) {
      const td = document.createElement('td'); td.textContent = value; hidden.appendChild(td);
    }
    rowsEl.appendChild(hidden);
  }
  if (data.length === 0 && !OPTS.emptyWithoutMarker) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.textContent = 'Không có dữ liệu';
    tr.appendChild(td);
    rowsEl.appendChild(tr);
  }
}
const routeFilter = document.getElementById('route');
if (routeFilter) routeFilter.addEventListener('change', () => {
  const capturedDate = activeDate;
  if (OPTS.routeFilterDelayMs > 0) setTimeout(() => loadRows(capturedDate), OPTS.routeFilterDelayMs);
  else loadRows(capturedDate);
});
if (pick) {
  if (pick.type === 'date') {
    pick.addEventListener('input', () => choose(pick.value));
  } else {
    pick.addEventListener('click', () => {
      const parts = (pick.value || '2026-12-18').split('-').map(Number);
      view = { y: parts[0], m: parts[1] };
      renderCal();
      cal.hidden = false;
    });
  }
}
document.getElementById('prev').addEventListener('click', () => { view.m--; if (view.m < 1) { view.m = 12; view.y--; } renderCal(); });
document.getElementById('next').addEventListener('click', () => { view.m++; if (view.m > 12) { view.m = 1; view.y++; } renderCal(); });
renderRows('2026-12-18');
`;
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Điều hành xe</title></head>
<body>
<div class="filters">
  ${o.loginForm ? '<form><h2>Đăng nhập</h2><input name="email" autocomplete="username"><input type="password" autocomplete="current-password"></form>' : ''}
  ${o.noPicker ? '' : `<input type="${o.nativeDateInput ? 'date' : 'text'}" id="pick" aria-label="Chọn ngày" value="2026-12-18">`}
  ${o.noRouteFilter ? '' : `<label>Tuyến <select id="route" aria-label="Tuyến"><option value="all" ${(o.routeSelected ?? 'Tất cả tuyến') === 'Tất cả tuyến' ? 'selected' : ''}>Tất cả tuyến</option><option value="bh-vt" ${o.routeSelected === 'Biên Hòa - Vũng Tàu' ? 'selected' : ''}>Biên Hòa - Vũng Tàu</option></select></label>`}
</div>
<div id="cal" role="dialog" hidden>
  <div class="cal-header"><span id="mlabel"></span></div>
  <button type="button" aria-label="Tháng trước" id="prev">‹</button>
  <button type="button" aria-label="Tháng sau" id="next">›</button>
  <table><tbody id="days"></tbody></table>
</div>
<div id="slot"></div>
${o.unrelatedTable ? '<table><thead><tr><th>Ngày</th><th>Tổng số</th></tr></thead><tbody><tr><td>19/12/2026</td><td>3</td></tr></tbody></table>' : ''}
${o.hasNextPage ? `<nav class="pagination"><button type="button" aria-label="Next page" ${o.nextPageDisabled ? 'disabled' : ''}>›</button></nav>` : ''}
${o.noTable ? '<p>Không có bảng</p>' : `<table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody id="rows"></tbody></table>`}
<script>${script}</script>
</body></html>`;
}

let current: MockOpts = {};
let server: Server;
let base = '';
let tmpRoot = '';

before(async () => {
  if (SKIP) return;
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-dom-'));
  server = http.createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0];
    if (p === '/bus-management-ver2') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(mockHtml(current));
    } else if (p === '/dang-nhap') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<html><body>Đăng nhập VeXeRe</body></html>');
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (SKIP) return;
  await new Promise<void>((r) => server.close(() => r()));
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

async function newContext(open: boolean): Promise<{ ctx: BrowserContext; adapter: VexereAdapter }> {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'profile-'));
  const ctx = await chromium.launchPersistentContext(dir, {
    executablePath: CHROMIUM,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const adapter = new VexereAdapter(ctx, TENANT, {
    baseUrl: `${base}/bus-management-ver2`,
    dataTimeoutMs: 4_000,
    navigationTimeoutMs: 15_000,
    now: () => new Date('2026-12-19T03:00:00Z'),
  });
  if (open) await adapter.openOrFocus();
  return { ctx, adapter };
}

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (e) {
    return e instanceof AgentError ? e.code : `OTHER:${(e as Error).message}`;
  }
}

test('chọn đúng ngày 19/12/2026, xác minh và đọc đủ chuyến', { skip: SKIP, timeout: 60_000 }, async () => {
  current = {};
  const { ctx, adapter } = await newContext(true);
  try {
    const { snapshot, skipped } = await adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'));
    assert.equal(snapshot.date, '2026-12-19');
    assert.equal(snapshot.tenantId, TENANT);
    assert.equal(snapshot.trips.length, 3);
    assert.equal(skipped, 0);
    assert.equal(snapshot.trips[0]!.tripCode, 'VX-1001');
    assert.equal(snapshot.trips[1]!.vehicle, null);
    assert.equal(snapshot.allRoutes, true);
    assert.equal(snapshot.source.path, '/bus-management-ver2');
    assert.ok(!snapshot.source.host.includes('?'));
  } finally {
    await ctx.close();
  }
});

test('bỏ qua dòng chuyến bị ẩn trong DOM, không nhập vào snapshot', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { hiddenRow: true };
  const { ctx, adapter } = await newContext(true);
  try {
    const { snapshot } = await adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'));
    assert.equal(snapshot.trips.length, 3);
    assert.equal(snapshot.trips.some((trip) => trip.tripCode === 'VX-HIDDEN'), false);
  } finally {
    await ctx.close();
  }
});

test('còn trang kế tiếp thì chặn snapshot để không báo thiếu chuyến là đầy đủ', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { hasNextPage: true };
  const { ctx, adapter } = await newContext(true);
  try {
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'SNAPSHOT_INCOMPLETE');
  } finally {
    await ctx.close();
  }
});

test('nút trang kế tiếp bị vô hiệu hóa thì chấp nhận trang cuối', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { hasNextPage: true, nextPageDisabled: true };
  const { ctx, adapter } = await newContext(true);
  try {
    const { snapshot } = await adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'));
    assert.equal(snapshot.trips.length, 3);
  } finally {
    await ctx.close();
  }
});

test('bỏ qua bảng phụ không có cột lịch và đọc đúng bảng chuyến', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { unrelatedTable: true };
  const { ctx, adapter } = await newContext(true);
  try {
    const { snapshot } = await adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'));
    assert.equal(snapshot.trips.length, 3);
    assert.equal(snapshot.trips[0]!.tripCode, 'VX-1001');
  } finally {
    await ctx.close();
  }
});

test('không có bộ lọc tuyến thì không giả định dữ liệu là tất cả tuyến', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { noRouteFilter: true };
  const { ctx, adapter } = await newContext(true);
  try {
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'SNAPSHOT_INCOMPLETE');
  } finally {
    await ctx.close();
  }
});

test('bộ lọc tuyến đang ở một tuyến riêng thì phải chuyển và xác minh Tất cả tuyến', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { routeSelected: 'Biên Hòa - Vũng Tàu' };
  const { ctx, adapter } = await newContext(true);
  try {
    const { snapshot } = await adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'));
    assert.equal(snapshot.allRoutes, true);
    assert.equal(snapshot.trips.length, 3);
  } finally {
    await ctx.close();
  }
});

test('chờ request đổi Tất cả tuyến trước khi đổi ngày để response cũ không ghi đè lịch mới', { skip: SKIP, timeout: 60_000 }, async () => {
  current = {
    routeSelected: 'Biên Hòa - Vũng Tàu',
    routeFilterDelayMs: 1_500,
    rows: {
      '2026-12-18': [['VX-OLD', 'Biên Hòa - Vũng Tàu', '05:00', '', '', '']],
      '2026-12-19': [['VX-NEW', 'Biên Hòa - Vũng Tàu', '06:00', '', '', '']],
    },
  };
  const { ctx, adapter } = await newContext(true);
  try {
    const { snapshot } = await adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'));
    assert.equal(snapshot.date, '2026-12-19');
    assert.equal(snapshot.trips.length, 1);
    assert.equal(snapshot.trips[0]!.tripCode, 'VX-NEW');
  } finally {
    await ctx.close();
  }
});

test('chuyển sang tháng sau (5/1/2027) và tháng trước nhiều bước (10/9/2026)', { skip: SKIP, timeout: 90_000 }, async () => {
  current = { rows: { '2027-01-05': [['VX-2001', 'Biên Hòa - Cần Thơ', '05:45', '', '', '']], '2026-09-10': [] } };
  const { ctx, adapter } = await newContext(true);
  try {
    const next = await adapter.readCalendar(TENANT, parseIsoDate('2027-01-05'));
    assert.equal(next.snapshot.date, '2027-01-05');
    assert.equal(next.snapshot.trips[0]!.tripCode, 'VX-2001');
    const prev = await adapter.readCalendar(TENANT, parseIsoDate('2026-09-10'));
    assert.equal(prev.snapshot.date, '2026-09-10');
    assert.equal(prev.snapshot.trips.length, 0);
  } finally {
    await ctx.close();
  }
});

test('native input type=date được điền ISO và xác minh mà không cần popup trình duyệt', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { nativeDateInput: true };
  const { ctx, adapter } = await newContext(true);
  try {
    const { snapshot } = await adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'));
    assert.equal(snapshot.date, '2026-12-19');
    assert.equal(snapshot.trips.length, 3);
  } finally {
    await ctx.close();
  }
});

test('không có bộ chọn ngày thì báo VEXERE_DATE_PICKER_NOT_FOUND', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { noPicker: true };
  const { ctx, adapter } = await newContext(true);
  try {
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'VEXERE_DATE_PICKER_NOT_FOUND');
  } finally {
    await ctx.close();
  }
});

test('giao diện hiển thị ngày khác sau khi chọn thì dừng, không trả dữ liệu', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { wrongEcho: true };
  const { ctx, adapter } = await newContext(true);
  try {
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'VEXERE_DATE_MISMATCH');
  } finally {
    await ctx.close();
  }
});

test('đợi bảng thực sự làm mới sau khi đổi ngày, không đọc lại các dòng của ngày cũ', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { deferRefreshMs: 2_500 };
  const { ctx, adapter } = await newContext(true);
  try {
    const { snapshot } = await adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'));
    assert.equal(snapshot.date, '2026-12-19');
    assert.equal(snapshot.trips.length, 3);
    assert.equal(snapshot.trips[0]!.tripCode, 'VX-1001');
  } finally {
    await ctx.close();
  }
});

test('dữ liệu tải chậm hơn thời gian chờ thì báo VEXERE_DATA_NOT_LOADED', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { loadDelayMs: 9_000 };
  const { ctx, adapter } = await newContext(true);
  try {
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'VEXERE_DATA_NOT_LOADED');
  } finally {
    await ctx.close();
  }
});

test('thiếu bảng lịch thì báo VEXERE_TABLE_NOT_FOUND', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { noTable: true };
  const { ctx, adapter } = await newContext(true);
  try {
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'VEXERE_TABLE_NOT_FOUND');
  } finally {
    await ctx.close();
  }
});

test('bảng đổi cấu trúc (mất cột Mã chuyến) thì báo SNAPSHOT_INCOMPLETE, không đoán', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { headers: ['Tuyến', 'Giờ chạy', 'Biển số'] };
  const { ctx, adapter } = await newContext(true);
  try {
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'SNAPSHOT_INCOMPLETE');
  } finally {
    await ctx.close();
  }
});

test('trùng mã chuyến trên trang thì báo SNAPSHOT_DUPLICATE', { skip: SKIP, timeout: 60_000 }, async () => {
  current = {
    rows: {
      '2026-12-19': [
        ['VX-1', 'Biên Hòa - Đà Lạt', '06:30', '', '', ''],
        ['VX-1', 'Biên Hòa - Đà Lạt', '06:30', '', '', ''],
      ],
    },
  };
  const { ctx, adapter } = await newContext(true);
  try {
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'SNAPSHOT_DUPLICATE');
  } finally {
    await ctx.close();
  }
});

test('phiên hết hạn (chuyển sang trang đăng nhập cùng máy chủ) được chẩn đoán và chặn đọc lịch', { skip: SKIP, timeout: 60_000 }, async () => {
  current = {};
  const { ctx, adapter } = await newContext(false);
  try {
    const page = await ctx.newPage();
    await page.goto(`${base}/dang-nhap`);
    const report = await adapter.diagnose();
    assert.equal(report.looksLoggedOut, true);
    assert.ok(report.url.endsWith('/dang-nhap'));
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'VEXERE_SESSION_EXPIRED');
  } finally {
    await ctx.close();
  }
});

test('chưa mở tab VeXeRe nào thì báo VEXERE_NOT_OPEN', { skip: SKIP, timeout: 60_000 }, async () => {
  const { ctx, adapter } = await newContext(false);
  try {
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'VEXERE_NOT_OPEN');
  } finally {
    await ctx.close();
  }
});

test('nhà xe khác không dùng được phiên của nhà xe này', { skip: SKIP, timeout: 60_000 }, async () => {
  current = {};
  const { ctx, adapter } = await newContext(true);
  try {
    const other = '22222222-2222-4222-8222-222222222222';
    assert.equal(await codeOf(adapter.readCalendar(other, parseIsoDate('2026-12-19'))), 'VEXERE_NOT_OPEN');
  } finally {
    await ctx.close();
  }
});

test('bảng trống không có thông báo rỗng rõ ràng thì không được coi là lịch 0 chuyến đã tải xong', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { rows: { '2026-12-19': [] }, emptyWithoutMarker: true };
  const { ctx, adapter } = await newContext(true);
  try {
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'VEXERE_DATA_NOT_LOADED');
  } finally {
    await ctx.close();
  }
});

test('nhận ra VeXeRe thay toàn bộ table dù hai ngày có dữ liệu giống hệt nhau', { skip: SKIP, timeout: 60_000 }, async () => {
  const sameRows = ROWS_1219.map((row) => [...row]);
  current = {
    rows: { '2026-12-18': sameRows, '2026-12-19': sameRows },
    replaceTableOnRefresh: true,
  };
  const { ctx, adapter } = await newContext(true);
  try {
    const { snapshot } = await adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'));
    assert.equal(snapshot.date, '2026-12-19');
    assert.equal(snapshot.trips.length, 3);
    assert.equal(snapshot.trips[0]!.tripCode, 'VX-1001');
  } finally {
    await ctx.close();
  }
});

test('ngày không có chuyến vẫn trả snapshot rỗng đúng ngày (không phải lỗi)', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { rows: { '2026-12-25': [] } };
  const { ctx, adapter } = await newContext(true);
  try {
    const { snapshot } = await adapter.readCalendar(TENANT, parseIsoDate('2026-12-25'));
    assert.equal(snapshot.date, '2026-12-25');
    assert.equal(snapshot.trips.length, 0);
  } finally {
    await ctx.close();
  }
});


test('detect login form even when VeXeRe keeps schedule URL', { skip: SKIP, timeout: 60_000 }, async () => {
  current = { loginForm: true };
  const { ctx, adapter } = await newContext(true);
  try {
    assert.equal((await adapter.diagnose()).looksLoggedOut, true);
    assert.equal(await codeOf(adapter.readCalendar(TENANT, parseIsoDate('2026-12-19'))), 'VEXERE_SESSION_EXPIRED');
  } finally {
    await ctx.close();
  }
});
