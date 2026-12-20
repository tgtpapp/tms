// Adapter điều khiển giao diện VeXeRe bằng Chromium (Playwright).
// Nguyên tắc: không đoán ngày từ nội dung bảng; không click theo tọa độ; luôn xác minh ngày trên giao diện
// trước khi đọc dữ liệu; mọi bước thất bại trả mã lỗi cụ thể và không trả dữ liệu lệch ngày.
// Bộ chọn dưới đây là danh sách ứng viên theo thuộc tính ngữ nghĩa (aria-label, title, placeholder, input type=date).
// CHƯA được kiểm chứng trên giao diện VeXeRe thật trong sandbox; xem tài liệu kiểm thử.
import type { BrowserContext, Locator, Page } from 'playwright-core';
import { AgentError, ERROR_CODES } from './errors.js';
import { formatIsoDate, formatViDate, monthsBetween, parseMonthYear, parseViDate, type YMD } from './dates.js';
import { parseRows } from './tableParser.js';
import { validateSnapshot, type Snapshot } from './snapshot.js';

export const VEXERE_HOST = 'nhaxe.vexere.com';
export const VEXERE_PATH = '/bus-management-ver2';
export const VEXERE_URL = `https://${VEXERE_HOST}${VEXERE_PATH}`;

export const DATE_INPUT_CANDIDATES = [
  'input[type="date"]',
  'input[aria-label*="ngày" i]',
  'input[placeholder*="ngày" i]',
  '[role="combobox"][aria-label*="ngày" i]',
  'button[aria-label*="ngày" i]',
  '[title*="ngày" i]',
];

export const CALENDAR_POPUP = '[role="dialog"], .ant-picker-dropdown:not(.ant-picker-dropdown-hidden), [class*="calendar" i], [class*="datepicker" i]';
export const PREV_MONTH = 'button[aria-label*="trước" i], button[aria-label*="previous" i], [class*="prev" i][class*="month" i], [class*="prev-month" i]';
export const NEXT_MONTH = 'button[aria-label*="sau" i], button[aria-label*="next" i], [class*="next" i][class*="month" i], [class*="next-month" i]';
export const HEADER_TEXT = '[class*="header" i], [class*="title" i], [class*="month" i]';
export const LOADING = '[class*="loading" i], [class*="spinner" i], [aria-busy="true"]';
export const ALL_ROUTES_OPTION = /tất cả tuyến/i;

export interface AdapterOptions {
  dataTimeoutMs?: number;
  navigationTimeoutMs?: number;
  maxMonthSteps?: number;
  now?: () => Date;
  log?: (msg: string) => void;
  // Mặc định là trang VeXeRe thật. Chỉ kiểm thử đổi giá trị này để trỏ tới trang mô phỏng.
  baseUrl?: string;
}

export interface ReadResult {
  snapshot: Snapshot;
  skipped: number;
}

export interface DiagnosticReport {
  url: string; // đã bỏ query
  dateInputs: number;
  calendarVisible: boolean;
  tableFound: boolean;
  looksLoggedOut: boolean;
  candidatesHit: string[];
}

function stripQuery(url: string): { host: string; path: string } {
  const u = new URL(url);
  return { host: u.host, path: u.pathname };
}

export class VexereAdapter {
  private readonly opts: Required<Omit<AdapterOptions, 'log' | 'baseUrl'>> & { log: (m: string) => void };
  private readonly base: URL;

  constructor(
    private readonly context: BrowserContext,
    private readonly tenantId: string,
    options: AdapterOptions = {},
  ) {
    this.base = new URL(options.baseUrl ?? VEXERE_URL);
    this.opts = {
      dataTimeoutMs: options.dataTimeoutMs ?? 15_000,
      navigationTimeoutMs: options.navigationTimeoutMs ?? 30_000,
      maxMonthSteps: options.maxMonthSteps ?? 24,
      now: options.now ?? (() => new Date()),
      log: options.log ?? (() => undefined),
    };
  }

  // Tìm tab Điều hành xe đúng đường dẫn. Không đọc tab khác.
  findPage(): Page | undefined {
    return this.context.pages().find((p) => {
      try {
        const u = new URL(p.url());
        return u.host === this.base.host && (u.pathname === this.base.pathname || u.pathname.startsWith(this.base.pathname + '/'));
      } catch {
        return false;
      }
    });
  }

  // Tab cùng host VeXeRe (bất kỳ đường dẫn). Dùng để phát hiện phiên hết hạn (trang đăng nhập cùng host).
  findHostPage(): Page | undefined {
    return this.context.pages().find((p) => {
      try {
        return new URL(p.url()).host === this.base.host;
      } catch {
        return false;
      }
    });
  }

  async openOrFocus(): Promise<Page> {
    const existing = this.findPage();
    if (existing) {
      await existing.bringToFront();
      return existing;
    }
    const page = await this.context.newPage();
    await page.goto(this.base.href, { waitUntil: 'domcontentloaded', timeout: this.opts.navigationTimeoutMs });
    return page;
  }

  // Detect login screen even when VeXeRe keeps the schedule URL. Never read credential values.
  private async looksLikeLoginPage(page: Page): Promise<boolean> {
    const u = new URL(page.url());
    if (/login|dang-nhap|signin/i.test(u.pathname) || u.host !== this.base.host) return true;
    return (await page.locator('input[type="password"]:visible').count().catch(() => 0)) > 0;
  }

  private async assertLoggedIn(page: Page): Promise<void> {
    if (await this.looksLikeLoginPage(page)) throw new AgentError(ERROR_CODES.VEXERE_SESSION_EXPIRED);
  }

  private async firstVisible(page: Page, selectors: string[]): Promise<{ loc: Locator; selector: string } | null> {
    for (const sel of selectors) {
      const matches = page.locator(sel);
      const count = await matches.count();
      for (let i = 0; i < count; i++) {
        const loc = matches.nth(i);
        if (await loc.isVisible().catch(() => false)) return { loc, selector: sel };
      }
    }
    return null;
  }

  // Đọc ngày đang hiển thị trên ô ngày (nếu có) để xác minh trước/sau khi chọn.
  async readDisplayedDate(page: Page): Promise<YMD | null> {
    const hit = await this.firstVisible(page, DATE_INPUT_CANDIDATES);
    if (!hit) return null;
    const value = (await hit.loc.inputValue().catch(() => '')) || (await hit.loc.innerText().catch(() => ''));
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (iso) return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
    return parseViDate(value);
  }

  // Chọn ngày và xác minh bằng trạng thái giao diện thực tế.
  async selectDate(page: Page, target: YMD): Promise<boolean> {
    const current = await this.readDisplayedDate(page);
    if (current && formatIsoDate(current) === formatIsoDate(target)) return false;

    const input = await this.firstVisible(page, DATE_INPUT_CANDIDATES);
    if (!input) throw new AgentError(ERROR_CODES.VEXERE_DATE_PICKER_NOT_FOUND);

    // Native input[type=date] có bộ chọn lịch nằm ngoài DOM; điền giá trị ISO trực tiếp thay vì chờ popup Playwright.
    const isNativeDateInput = await input.loc.evaluate((element) =>
      element instanceof HTMLInputElement && element.type === 'date',
    ).catch(() => false);
    if (isNativeDateInput) {
      await input.loc.fill(formatIsoDate(target));
      await page.waitForTimeout(200);
      const after = await this.readDisplayedDate(page);
      if (!after) throw new AgentError(ERROR_CODES.VEXERE_DATE_NOT_SELECTED, 'Không xác minh được ngày sau khi điền ô ngày.');
      if (formatIsoDate(after) !== formatIsoDate(target)) {
        throw new AgentError(ERROR_CODES.VEXERE_DATE_MISMATCH, `Ô ngày hiển thị ${formatViDate(after)}, yêu cầu ${formatViDate(target)}.`);
      }
      return true;
    }

    await input.loc.click();
    const visiblePopupSelector = CALENDAR_POPUP.split(',').map((selector) => selector.trim() + ':visible').join(', ');
    const popup = page.locator(visiblePopupSelector).first();
    await popup.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {
      throw new AgentError(ERROR_CODES.VEXERE_DATE_PICKER_NOT_FOUND, 'Đã bấm ô ngày nhưng lịch không mở.');
    });

    // Chuyển tháng đến khi tiêu đề khớp tháng/năm mục tiêu.
    for (let step = 0; step < this.opts.maxMonthSteps; step++) {
      const headerText = (await popup.locator(HEADER_TEXT).allInnerTexts().catch(() => [])).join(' ');
      const shown = parseMonthYear(headerText);
      if (!shown) throw new AgentError(ERROR_CODES.VEXERE_DATE_PICKER_NOT_FOUND, 'Không đọc được tháng/năm trên lịch.');
      const delta = monthsBetween(shown, target);
      if (delta === 0) break;
      const navSel = delta > 0 ? NEXT_MONTH : PREV_MONTH;
      const btn = popup.locator(navSel).first();
      if ((await btn.count()) === 0) throw new AgentError(ERROR_CODES.VEXERE_DATE_PICKER_NOT_FOUND, 'Không có nút chuyển tháng.');
      await btn.click();
      await page.waitForTimeout(150);
      if (step === this.opts.maxMonthSteps - 1) throw new AgentError(ERROR_CODES.VEXERE_DATE_NOT_SELECTED, 'Vượt số bước chuyển tháng.');
    }

    // Ô ngày: không bị vô hiệu hóa, không thuộc tháng khác, khớp đúng số ngày.
    const dayCells = popup.locator(`[role="gridcell"]:not([aria-disabled="true"]):not([class*="outside" i]):not([class*="disabled" i]), td:not([class*="outside" i]):not([class*="disabled" i]) button, button:not([disabled]):not([class*="outside" i])`);
    const cell = dayCells.filter({ hasText: new RegExp(`^\\s*${target.day}\\s*$`) }).first();
    if ((await cell.count()) === 0) throw new AgentError(ERROR_CODES.VEXERE_DATE_NOT_SELECTED, `Không tìm thấy ô ngày ${target.day} trong lịch.`);
    await cell.click();

    await page.waitForTimeout(200);
    const after = await this.readDisplayedDate(page);
    if (!after) throw new AgentError(ERROR_CODES.VEXERE_DATE_NOT_SELECTED, 'Không xác minh được ngày sau khi chọn.');
    if (formatIsoDate(after) !== formatIsoDate(target)) {
      throw new AgentError(ERROR_CODES.VEXERE_DATE_MISMATCH, `Giao diện hiển thị ${formatViDate(after)}, yêu cầu ${formatViDate(target)}.`);
    }
    return true;
  }

  async ensureAllRoutes(page: Page): Promise<boolean> {
    const filter = page.getByRole('combobox', { name: /tuyến/i }).first();
    if ((await filter.count()) === 0) {
      throw new AgentError(ERROR_CODES.SNAPSHOT_INCOMPLETE, 'Không tìm thấy bộ lọc tuyến; không thể xác nhận lịch đang hiển thị tất cả tuyến.');
    }

    const selectedText = async (): Promise<string> => filter.evaluate((element) => {
      if (element instanceof HTMLSelectElement) {
        return Array.from(element.selectedOptions).map((option) => option.textContent ?? '').join(' ');
      }
      const inputValue = 'value' in element ? String((element as HTMLInputElement).value ?? '') : '';
      return [element.textContent ?? '', inputValue, element.getAttribute('aria-valuetext') ?? ''].join(' ');
    }).catch(() => '');

    if (ALL_ROUTES_OPTION.test(await selectedText())) return true;

    // Chụp baseline và theo dõi bảng trước khi đổi bộ lọc. Không được chuyển sang chọn ngày
    // khi request lọc tuyến cũ còn treo, vì response muộn có thể ghi đè dữ liệu ngày mới.
    const baselineSignature = await this.readTableSignature(page);
    const mutationWatchArmed = await this.armTableMutationWatch(page);
    try {
      const isNativeSelect = await filter.evaluate((element) => element instanceof HTMLSelectElement).catch(() => false);
      if (isNativeSelect) {
        const options = filter.locator('option');
        const count = await options.count();
        let selected = false;
        for (let i = 0; i < count; i++) {
          const option = options.nth(i);
          const label = (await option.innerText().catch(() => '')).trim();
          if (!ALL_ROUTES_OPTION.test(label)) continue;
          const value = await option.getAttribute('value');
          if (value !== null) await filter.selectOption(value);
          else await filter.selectOption({ label });
          selected = true;
          break;
        }
        if (!selected) {
          throw new AgentError(ERROR_CODES.SNAPSHOT_INCOMPLETE, 'Bộ lọc tuyến không có lựa chọn Tất cả tuyến.');
        }
      } else {
        await filter.click();
        const option = page.getByRole('option', { name: ALL_ROUTES_OPTION }).first();
        if ((await option.count()) === 0) {
          throw new AgentError(ERROR_CODES.SNAPSHOT_INCOMPLETE, 'Không tìm thấy lựa chọn Tất cả tuyến trong bộ lọc.');
        }
        await option.click();
      }
      await this.waitForStableTable(page, baselineSignature, mutationWatchArmed);
      if (!ALL_ROUTES_OPTION.test(await selectedText())) {
        throw new AgentError(ERROR_CODES.SNAPSHOT_INCOMPLETE, 'Không xác minh được bộ lọc Tất cả tuyến sau khi chọn.');
      }
      return true;
    } finally {
      if (mutationWatchArmed) await this.disarmTableMutationWatch(page).catch(() => undefined);
    }
  }

  // Chọn đúng bảng lịch đang hiển thị bằng các cột bắt buộc, không lấy nhầm bảng phụ hoặc bảng ẩn.
  private async findScheduleTable(page: Page): Promise<Locator | null> {
    const tables = page.locator('table:visible:has(thead)');
    const count = await tables.count();
    for (let i = 0; i < count; i++) {
      const table = tables.nth(i);
      const headers = await table.locator('thead th:visible').allInnerTexts();
      try {
        parseRows(headers, []);
        return table;
      } catch {
        // Bảng hiển thị này không có cấu trúc lịch chuyến; thử bảng kế tiếp.
      }
    }
    return null;
  }

  private async readTableSignature(page: Page): Promise<string | null> {
    const table = await this.findScheduleTable(page);
    if (!table) return null;
    const rows = await table.locator('tbody tr:visible').allInnerTexts();
    return rows.map((row) => row.replace(/\s+/g, ' ').trim()).join('\u001f');
  }

  // Chờ bảng hiển thị và nội dung các dòng ổn định, không chỉ so sánh số dòng.
  // Nếu vừa đổi ngày, phải thấy bảng thay đổi hoặc thấy chu kỳ loading; nếu không, không đọc lại bảng cũ.
  async waitForStableTable(page: Page, baselineSignature?: string | null, mutationWatchArmed = false): Promise<void> {
    const deadline = Date.now() + this.opts.dataTimeoutMs;
    let previousSignature: string | null = null;
    let stableHits = 0;
    let refreshObserved = baselineSignature === undefined;
    let sawLoading = false;
    while (Date.now() < deadline) {
      const loading = await page.locator(LOADING).evaluateAll((elements) =>
        elements.some((element) => {
          const style = window.getComputedStyle(element);
          return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0;
        }),
      );
      if (loading) sawLoading = true;
      const scheduleTable = await this.findScheduleTable(page);
      const table = scheduleTable ?? page.locator('table:visible:has(thead)').first();
      if (!(await table.isVisible().catch(() => false))) throw new AgentError(ERROR_CODES.VEXERE_TABLE_NOT_FOUND);
      const rowTexts = await table.locator('tbody tr:visible').allInnerTexts();
      const signature = rowTexts.map((row) => row.replace(/\s+/g, ' ').trim()).join('\u001f');
      // Bảng rỗng không đồng nghĩa lịch đã tải xong: chỉ chấp nhận nếu VeXeRe hiển thị
      // trạng thái rỗng rõ ràng trong bảng/vùng chứa bảng. Tránh snapshot 0 chuyến giả.
      let explicitEmpty = false;
      if (rowTexts.length === 0) {
        const nearbyText = await table.locator('xpath=..').innerText().catch(() => '');
        explicitEmpty = /không\s+có\s+(dữ\s+liệu|chuyến)|chưa\s+có\s+chuyến|no\s+(data|records)/i.test(nearbyText);
      } else {
        explicitEmpty = rowTexts.some((row) =>
          /không\s+có\s+(dữ\s+liệu|chuyến)|chưa\s+có\s+chuyến|no\s+(data|records)/i.test(row),
        );
      }
      const hasRows = rowTexts.length > 0;
      const tableMutationObserved = mutationWatchArmed
        ? (await page.locator('html').getAttribute('data-tms-refresh-seen')) === 'true'
        : false;
      if (baselineSignature !== undefined && (signature !== baselineSignature || sawLoading || tableMutationObserved)) refreshObserved = true;
      if (!loading && refreshObserved && (hasRows || explicitEmpty) && signature === previousSignature) {
        stableHits += 1;
        if (stableHits >= 2) return;
      } else {
        stableHits = 0;
      }
      previousSignature = signature;
      await page.waitForTimeout(400);
    }
    throw new AgentError(ERROR_CODES.VEXERE_DATA_NOT_LOADED);
  }

  async readTable(page: Page): Promise<{ headers: string[]; rows: string[][] }> {
    const scheduleTable = await this.findScheduleTable(page);
    const table = scheduleTable ?? page.locator('table:visible:has(thead)').first();
    if ((await table.count()) === 0 || !(await table.isVisible().catch(() => false))) {
      throw new AgentError(ERROR_CODES.VEXERE_TABLE_NOT_FOUND);
    }
    const headers = await table.locator('thead th:visible').allInnerTexts();
    const rowLoc = table.locator('tbody tr:visible');
    const rowCount = await rowLoc.count();
    const rows: string[][] = [];
    for (let i = 0; i < rowCount; i++) {
      rows.push(await rowLoc.nth(i).locator('td:visible').allInnerTexts());
    }
    return { headers, rows };
  }

  // Không được coi trang đầu là toàn bộ lịch. Giai đoạn này chưa tự chuyển trang nên phải chặn nếu còn trang kế tiếp.
  async assertNoAdditionalPages(page: Page): Promise<void> {
    const selectors = [
      'button[aria-label*="next page" i]',
      'button[aria-label*="go to next page" i]',
      'button[aria-label*="trang sau" i]',
      'button[title*="next page" i]',
      'a[aria-label*="next page" i]',
      '[class*="pagination-next" i]',
    ];
    for (const selector of selectors) {
      const candidates = page.locator(selector);
      const count = await candidates.count();
      for (let i = 0; i < count; i++) {
        const control = candidates.nth(i);
        if (!(await control.isVisible().catch(() => false))) continue;
        const ariaDisabled = await control.getAttribute('aria-disabled');
        const disabledAttr = await control.getAttribute('disabled');
        const className = await control.getAttribute('class') ?? '';
        const disabled = (await control.isDisabled().catch(() => false))
          || ariaDisabled === 'true'
          || disabledAttr !== null
          || /disabled/i.test(className);
        if (!disabled) {
          throw new AgentError(ERROR_CODES.SNAPSHOT_INCOMPLETE, 'Lịch VeXeRe còn trang tiếp theo; phiên bản này chưa đọc hết phân trang nên đã dừng để tránh thiếu chuyến.');
        }
      }
    }
  }

  // Luồng đọc đầy đủ: mở trang → kiểm tra phiên → chọn ngày → xác minh → chờ dữ liệu → đọc → kiểm tra.
  // Theo dõi thay đổi DOM của bảng trước khi đổi ngày. Cần thiết khi hai ngày đều rỗng
  // hoặc có nội dung giống hệt nhau: so sánh chữ ký đơn thuần không chứng minh được lần tải mới.
  private async armTableMutationWatch(page: Page): Promise<boolean> {
    const table = await this.findScheduleTable(page);
    if (!table) return false;
    await table.evaluate((element) => {
      const root = document.documentElement as HTMLElement & { __tmsRefreshObserver?: MutationObserver };
      root.__tmsRefreshObserver?.disconnect();
      root.setAttribute('data-tms-refresh-seen', 'false');
      // Quan sát body thay vì chính table: VeXeRe có thể thay toàn bộ node table khi đổi ngày.
      // Chỉ đánh dấu khi node cũ/bên trong nó (hoặc wrapper chứa nó) thực sự bị thay đổi.
      const observer = new MutationObserver((records) => {
        const changed = records.some((record) => {
          if (record.target === element || element.contains(record.target)) return true;
          if (record.type !== 'childList') return false;
          return Array.from(record.removedNodes).some((node) =>
            node === element || (node instanceof Element && node.contains(element)),
          );
        });
        if (changed) root.setAttribute('data-tms-refresh-seen', 'true');
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      root.__tmsRefreshObserver = observer;
    });
    return true;
  }

  private async disarmTableMutationWatch(page: Page): Promise<void> {
    await page.evaluate(() => {
      const root = document.documentElement as HTMLElement & { __tmsRefreshObserver?: MutationObserver };
      root.__tmsRefreshObserver?.disconnect();
      delete root.__tmsRefreshObserver;
      root.removeAttribute('data-tms-refresh-seen');
    });
  }

  async readCalendar(tenantId: string, target: YMD): Promise<ReadResult> {
    if (tenantId !== this.tenantId) throw new AgentError(ERROR_CODES.VEXERE_NOT_OPEN, 'Không tìm thấy phiên của nhà xe này.');
    let page = this.findPage();
    if (!page) {
      const hostPage = this.findHostPage();
      if (!hostPage) throw new AgentError(ERROR_CODES.VEXERE_NOT_OPEN);
      // Cùng host nhưng sai trang: nếu là trang đăng nhập thì báo hết phiên, còn lại chuyển đúng trang.
      await this.assertLoggedIn(hostPage);
      await hostPage.goto(this.base.href, { waitUntil: 'domcontentloaded', timeout: this.opts.navigationTimeoutMs });
      page = hostPage;
    }
    await this.assertLoggedIn(page);
    // Đưa bộ lọc về tất cả tuyến trước khi chụp baseline; thay đổi bộ lọc không được
    // nhầm thành tín hiệu bảng đã làm mới theo ngày mục tiêu.
    const allRoutes = await this.ensureAllRoutes(page);
    // Bộ lọc tuyến có thể tải lại bảng bất đồng bộ; chờ bảng ổn định trước khi chụp baseline
    // để thay đổi muộn của bộ lọc không bị nhận nhầm là lần tải theo ngày.
    await this.waitForStableTable(page);
    const initialDate = await this.readDisplayedDate(page);
    const dateAlreadySelected = Boolean(initialDate && formatIsoDate(initialDate) === formatIsoDate(target));
    const baselineSignature = dateAlreadySelected ? undefined : await this.readTableSignature(page);
    const mutationWatchArmed = dateAlreadySelected ? false : await this.armTableMutationWatch(page);
    try {
      await this.selectDate(page, target);
      await this.waitForStableTable(page, baselineSignature, mutationWatchArmed);
    } finally {
      // Trang có thể đóng/điều hướng giữa lúc đọc; lỗi dọn observer không được che lỗi gốc.
      if (mutationWatchArmed) await this.disarmTableMutationWatch(page).catch(() => undefined);
    }
    await this.assertNoAdditionalPages(page);
    // Kiểm tra lại ngày sau khi bảng tải xong: tránh trả dữ liệu cũ gắn ngày mới.
    const confirm = await this.readDisplayedDate(page);
    if (!confirm || formatIsoDate(confirm) !== formatIsoDate(target)) {
      throw new AgentError(ERROR_CODES.VEXERE_DATE_MISMATCH, 'Ngày đổi trong lúc đọc dữ liệu.');
    }
    const { headers, rows } = await this.readTable(page);
    const { trips, skipped } = parseRows(headers, rows);
    const src = stripQuery(page.url());
    const snapshot: Snapshot = {
      tenantId,
      date: formatIsoDate(target),
      readAt: this.opts.now().toISOString(),
      source: src,
      allRoutes,
      pagesRead: 1,
      trips,
    };
    // Không trả snapshot trùng mã hoặc thiếu trường: lỗi được báo, không gửi dữ liệu lệch đi.
    validateSnapshot(snapshot, tenantId, formatIsoDate(target));
    return { snapshot, skipped };
  }

  // Chẩn đoán khi không tìm thấy phần tử: không chứa cookie, không chứa nội dung bảng.
  async diagnose(): Promise<DiagnosticReport> {
    // Khi VeXeRe chuyển sang URL đăng nhập, trang không còn khớp đường dẫn Điều hành.
    // Vẫn phải tìm tab cùng host để báo phiên hết hạn thay vì kết luận "chưa mở VeXeRe".
    const page = this.findPage() ?? this.findHostPage();
    if (!page) {
      return { url: '', dateInputs: 0, calendarVisible: false, tableFound: false, looksLoggedOut: false, candidatesHit: [] };
    }
    const hits: string[] = [];
    for (const sel of DATE_INPUT_CANDIDATES) {
      if ((await page.locator(sel).count()) > 0) hits.push(sel);
    }
    const u = new URL(page.url());
    return {
      url: `${u.origin}${u.pathname}`,
      dateInputs: await page.locator(DATE_INPUT_CANDIDATES.join(', ')).count(),
      calendarVisible: await page.locator(CALENDAR_POPUP).first().isVisible().catch(() => false),
      tableFound: (await this.findScheduleTable(page)) !== null,
      looksLoggedOut: await this.looksLikeLoginPage(page),
      candidatesHit: hits,
    };
  }
}
