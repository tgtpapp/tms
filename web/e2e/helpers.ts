// Tiện ích dùng chung cho các spec Playwright.
//
// Vì sao có tệp này: thanh tab dưới đáy render icon bằng phông ligature, tức là
// icon là *chữ* nằm trong <span class="tms-menu-icon">grid_view</span>, còn nhãn là
// một <span> khác. Vì vậy `filter({ hasText: /^Menu$/ })` không bao giờ khớp (textContent
// của nút là "grid_viewMenu") — đúng lỗi làm hai spec E2E đỏ khi bộ chọn spec được sửa
// để chạy đủ. Tương tự, Chrome mới trả màu dạng `color(srgb …)` thay cho `rgb(…)`, nên
// so sánh màu phải so theo kênh màu chứ không so chuỗi.
import { expect, type Locator, type Page } from '@playwright/test';

/** Nhãn của một tab: bỏ phần chữ của icon. */
export const MTAB_LABEL_SPAN = '.mtab-bar button.mtab > span:not(.tms-menu-icon)';

/** Nút trên thanh tab dưới đáy, chọn theo nhãn hiển thị (không phụ thuộc chuỗi icon). */
export function mtabButton(page: Page, label: string | RegExp): Locator {
  return page
    .locator('.mtab-bar button.mtab')
    .filter({ has: page.locator('span:not(.tms-menu-icon)', { hasText: label }) });
}

/** Danh sách nhãn tab đang hiển thị, đã bỏ chữ của icon. */
export async function mtabLabels(page: Page): Promise<string[]> {
  const texts = await page.locator(MTAB_LABEL_SPAN).allTextContents();
  return texts.map((text) => text.trim()).filter(Boolean);
}

/** `rgb(1, 2, 3)`, `rgba(1, 2, 3, .5)`, `color(srgb 0.1 0.2 0.3)` → [r, g, b] thang 0–255. */
export function colorChannels(value: string): [number, number, number] | null {
  const text = String(value ?? '').trim();
  const rgb = text.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])].map((n) => Math.round(n)) as [number, number, number];
  const srgb = text.match(/^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
  if (srgb) {
    return [Number(srgb[1]), Number(srgb[2]), Number(srgb[3])].map((n) => Math.round(n * 255)) as [number, number, number];
  }
  return null;
}

/**
 * So sánh màu đã tính với màu mong đợi, chấp nhận sai số 1 đơn vị mỗi kênh và mọi cách
 * serialize tương đương (`rgb(34, 197, 94)` ≡ `color(srgb 0.13 0.77 0.36)`).
 */
export async function expectColor(locator: Locator, expected: string, message?: string): Promise<void> {
  const want = colorChannels(expected);
  if (!want) throw new Error(`Màu mong đợi không đọc được: ${expected}`);
  let actual = '';
  try {
    await expect
      .poll(async () => {
        actual = await locator.evaluate((el) => getComputedStyle(el).color);
        const got = colorChannels(actual);
        return got ? got.every((channel, index) => Math.abs(channel - want[index]) <= 1) : false;
      })
      .toBe(true);
  } catch {
    // Thông báo phải đọc giá trị *sau* khi hết thời gian chờ, nếu không sẽ luôn in "?".
    throw new Error(`${message ?? 'màu không khớp'}: mong đợi ${expected} (${want.join(',')}), nhận ${actual || 'không đọc được màu'}`);
  }
}

/** Nút trên thanh bên, chọn theo `data-ten` (nhãn chức năng) thay vì textContent. */
export function sidebarButton(page: Page, label: string): Locator {
  return page.locator(`.side-nav button.side-link[data-ten=${JSON.stringify(label)}]`);
}

/** Nhãn các nút thanh bên, lấy từ `data-ten` — không dính chữ của icon ligature. */
export async function sidebarLabels(page: Page): Promise<string[]> {
  const labels = await page.locator('.side-nav button.side-link[data-ten]').evaluateAll((els) =>
    els.map((el) => (el as HTMLElement).dataset.ten ?? '')
  );
  return labels.map((label) => label.trim()).filter(Boolean);
}

/** So màu khi giá trị đã đọc sẵn dưới dạng chuỗi (ví dụ qua page.evaluate). */
export function expectColorValue(actualValue: string, expected: string, message?: string): void {
  const want = colorChannels(expected);
  const got = colorChannels(actualValue);
  if (!want || !got) {
    throw new Error(`${message ?? 'màu không khớp'}: không đọc được màu (mong đợi ${expected}, nhận ${actualValue})`);
  }
  const close = got.every((channel, index) => Math.abs(channel - want[index]) <= 1);
  expect(close, `${message ?? 'màu không khớp'}: mong đợi ${expected} (${want.join(',')}), nhận ${actualValue} (${got.join(',')})`).toBe(true);
}

/**
 * Màu nghiệp vụ của icon thanh bên: ứng dụng tô màu theo hai cơ chế tuỳ bộ icon / trải nghiệm —
 * nền ô icon (`background: var(--ic)`, bộ icon mặc định) hoặc màu nét (`color: var(--nav-icon)`,
 * Lucide/Premium). Khẳng định đúng điều người dùng thấy: màu đó có mặt trên icon, ở một trong hai.
 */
export async function expectIconColor(locator: Locator, expected: string, message?: string): Promise<void> {
  const want = colorChannels(expected);
  if (!want) throw new Error(`Màu mong đợi không đọc được: ${expected}`);
  let actual = { color: '', backgroundColor: '' };
  try {
    await expect
      .poll(async () => {
        actual = await locator.evaluate((el) => {
          const style = getComputedStyle(el);
          return { color: style.color, backgroundColor: style.backgroundColor };
        });
        return [actual.color, actual.backgroundColor].some((value) => {
          const got = colorChannels(value);
          return !!got && got.every((channel, index) => Math.abs(channel - want[index]) <= 1);
        });
      })
      .toBe(true);
  } catch {
    throw new Error(
      `${message ?? 'màu icon không khớp'}: mong đợi ${expected} ở color hoặc background-color, ` +
        `nhận color=${actual.color || '?'} background=${actual.backgroundColor || '?'}`
    );
  }
}

/**
 * Một trong nhiều màu hợp lệ. Dùng khi hợp đồng giao diện cho phép hai cách tô màu
 * (ví dụ icon thanh bên: theo currentColor của hàng, hoặc theo --nav-icon ở Premium)
 * — vẫn bắt được lỗi icon không được tô màu gì.
 */
export async function expectColorAny(locator: Locator, expected: string[], message?: string): Promise<void> {
  const wants = expected.map((value) => colorChannels(value)).filter((value): value is [number, number, number] => !!value);
  if (!wants.length) throw new Error(`Không đọc được màu mong đợi: ${expected.join(' | ')}`);
  const close = (got: [number, number, number] | null, want: [number, number, number]) =>
    !!got && got.every((channel, index) => Math.abs(channel - want[index]) <= 1);
  let actual = '';
  try {
    await expect
      .poll(async () => {
        actual = await locator.evaluate((el) => getComputedStyle(el).color);
        const got = colorChannels(actual);
        return wants.some((want) => close(got, want));
      })
      .toBe(true);
  } catch {
    throw new Error(`${message ?? 'màu không khớp'}: mong đợi một trong ${expected.join(' | ')}, nhận ${actual || '?'}`);
  }
}
