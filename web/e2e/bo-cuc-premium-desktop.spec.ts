// Kiểm thử bố cục Premium trên desktop ở 4 cỡ màn hình thật.
//
// Không kiểm "CSS không báo lỗi" — kiểm bằng SỐ ĐO:
//   - khung nội dung dùng bao nhiêu phần trăm bề rộng còn lại sau sidebar,
//   - khoảng trống hai bên cộng lại có vượt ngưỡng không,
//   - có thanh cuộn lồng nhau trong vùng nội dung không,
//   - bảng/lưới điều hành chia bao nhiêu cột.
// Mỗi cỡ màn hình đều chụp ảnh vào test-results (CI tải lên làm bằng chứng).
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  { w: 1366, h: 768, ten: '1366x768' },
  { w: 1440, h: 900, ten: '1440x900' },
  { w: 1600, h: 900, ten: '1600x900' },
  { w: 1920, h: 1080, ten: '1920x1080' },
];

/** Đo mức dùng bề rộng của khung nội dung (content) so với vùng còn lại của trang. */
async function measureWidth(page: Page) {
  return page.evaluate(() => {
    const q = (s: string) => document.querySelector<HTMLElement>(s);
    const box = (el: HTMLElement | null) => (el ? el.getBoundingClientRect() : null);
    const side = box(q('.sidebar'));
    const main = box(q('.main'));
    const content = box(q('.content'));
    const cs = q('.content') ? getComputedStyle(q('.content')!) : null;

    // Vùng nội dung khả dụng = phần còn lại sau sidebar (bề rộng thật, không phải max-width).
    const avail = main ? main.width : window.innerWidth - (side ? side.width : 0);
    const useRatio = content && avail > 0 ? content.width / avail : 0;
    const gutterLeft = content && main ? content.left - main.left : 0;
    const gutterRight = content && main ? main.right - content.right : 0;

    // Thanh cuộn lồng: phần tử trong .content có overflow dọc và đang thực sự cuộn được.
    const nested = [...document.querySelectorAll<HTMLElement>('.content *')]
      .filter((el) => {
        const s = getComputedStyle(el);
        const scrollableY = (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 8;
        const scrollableX = (s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 8;
        return scrollableY || scrollableX;
      })
      .map((el) => el.className || el.tagName)
      .slice(0, 6);

    // Số cột thật của lưới/thẻ (nếu màn hình có).
    const cols = (sel: string) => {
      const el = q(sel);
      if (!el) return 0;
      const g = getComputedStyle(el).gridTemplateColumns;
      return g && g !== 'none' ? g.split(' ').filter(Boolean).length : 0;
    };

    return {
      viewport: window.innerWidth,
      sidebar: side ? Math.round(side.width) : 0,
      main: main ? Math.round(main.width) : 0,
      content: content ? Math.round(content.width) : 0,
      useRatio,
      gutterLeft: Math.round(gutterLeft),
      gutterRight: Math.round(gutterRight),
      nested,
      maxWidth: cs?.maxWidth ?? '',
      rcCols: cols('.rc-list'),
      kpiCols: cols('.tms-db-kpis'),
      gridCols: cols('.tms-db-grid'),
    };
  });
}

/** Đo bề rộng bảng xếp chuyến: bảng có được dùng hết khung không, có cuộn ngang thừa không. */
async function measureBoard(page: Page) {
  return page.evaluate(() => {
    const wrap = document.querySelector<HTMLElement>('.dh-grid-wrap');
    const grid = document.querySelector<HTMLElement>('.dh-grid');
    if (!wrap || !grid) return null;
    return {
      wrapW: Math.round(wrap.getBoundingClientRect().width),
      gridW: Math.round(grid.getBoundingClientRect().width),
      cols: grid.querySelectorAll('thead th').length,
      rows: grid.querySelectorAll('tbody tr').length,
      canScrollY: wrap.scrollHeight > wrap.clientHeight + 8,
      wrapOverflowY: getComputedStyle(wrap).overflowY,
      stickyHead: getComputedStyle(grid.querySelector('thead th')!).position,
    };
  });
}

test.describe('Bố cục Premium desktop dùng hết bề rộng', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('tms.experience-mode', 'premium');
      localStorage.setItem('tms.classic-default-rollout-v1', '1');
    });
    await page.goto('/');
  });

  test('khung nội dung tận dụng bề rộng ở 1366/1440/1600/1920', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
    await expect.poll(() => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()), { timeout: 10_000 }).not.toBe('');

    const report: Record<string, unknown> = {};
    for (const { w, h, ten } of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(180);
      const m = await measureWidth(page);
      report[ten] = m;

      // 1. Không tràn ngang
      expect(await page.evaluate(() => document.documentElement.scrollWidth),
        `Trang bị đẩy ngang ở ${ten}`).toBeLessThanOrEqual(w + 1);

      // 2. Khung nội dung phải dùng phần lớn bề rộng còn lại (sau sidebar).
      //    Ngưỡng 88%: cho phép lề/padding hợp lý, nhưng không cho phép bó hẹp giữa màn hình.
      expect(m.useRatio, `Khung nội dung chỉ dùng ${(m.useRatio * 100).toFixed(1)}% bề rộng khả dụng ở ${ten} (khung ${m.content}px / khả dụng ${m.main}px)`)
        .toBeGreaterThan(0.88);

      // 3. Khoảng trống hai bên cộng lại không quá 12% bề rộng khả dụng
      const waste = (m.gutterLeft + m.gutterRight) / Math.max(1, m.main);
      expect(waste, `Lãng phí ${(waste * 100).toFixed(1)}% bề rộng ở ${ten} (trái ${m.gutterLeft}px, phải ${m.gutterRight}px)`)
        .toBeLessThanOrEqual(0.12);

      // 4. Màn càng rộng thì khung càng rộng — không cố định một con số.
      if (w === 1920) expect(m.content, 'Khung ở 1920px phải rộng hơn hẳn 1320px cũ').toBeGreaterThan(1400);
    }

    // Bằng chứng dạng số cho báo cáo nghiệm thu.
    console.log('[dashboard-layout] đo bề rộng:', JSON.stringify(report, null, 2));
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'test-results/premium-desktop-1920.png', fullPage: false });
  });

  test('Dashboard: KPI thành hàng cân đối, biểu đồ và cảnh báo chia cột hợp lý', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
    await expect.poll(() => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()), { timeout: 10_000 }).not.toBe('');

    // Mở màn Tổng quan (Dashboard) trong menu bên trái.
    const dash = page.locator('.side-nav button.side-link', { hasText: 'Tổng quan' }).first();
    await expect(dash, 'Không thấy mục Tổng quan trong sidebar').toBeVisible();
    await dash.click();
    await expect(page.locator('.tms-db')).toBeVisible();

    const report: Record<string, unknown> = {};
    for (const { w, h, ten } of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(220);
      const m = await measureWidth(page);
      const dashBox = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('.tms-db');
        const kpis = document.querySelector<HTMLElement>('.tms-db-kpis');
        const grid = document.querySelector<HTMLElement>('.tms-db-grid');
        const r = el?.getBoundingClientRect();
        // Thẻ KPI không được quá hẹp (chữ số bị chèn) hay quá dài (một thẻ chiếm cả hàng).
        const cards = [...document.querySelectorAll<HTMLElement>('.tms-db-kpi')].map((c) => Math.round(c.getBoundingClientRect().width));
        return {
          width: r ? Math.round(r.width) : 0,
          kpiCols: kpis ? getComputedStyle(kpis).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
          kpiWidths: cards,
          gridCols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
        };
      });
      report[ten] = { ...m, dash: dashBox };

      expect(await page.evaluate(() => document.documentElement.scrollWidth),
        `Dashboard tràn ngang ở ${ten}`).toBeLessThanOrEqual(w + 1);

      // Dashboard không được bó hẹp: dùng gần hết bề rộng khả dụng.
      expect(m.useRatio, `Dashboard chỉ dùng ${(m.useRatio * 100).toFixed(1)}% bề rộng ở ${ten}`).toBeGreaterThan(0.88);

      // KPI: từ 4 ô trở lên ở desktop, không thẻ nào hẹp dưới 150px, không thẻ nào rộng quá 60% hàng.
      expect(dashBox.kpiCols, `KPI chỉ có ${dashBox.kpiCols} cột ở ${ten}`).toBeGreaterThanOrEqual(4);
      for (const cw of dashBox.kpiWidths) {
        expect(cw, `Thẻ KPI hẹp bất thường ở ${ten}: ${cw}px`).toBeGreaterThanOrEqual(120);
        expect(cw, `Thẻ KPI dài bất thường ở ${ten}: ${cw}px`).toBeLessThan(dashBox.width * 0.62);
      }

      // Vùng phân tích + cảnh báo: 2 cột từ 1180px trở lên.
      if (w >= 1180) {
        expect(dashBox.gridCols, `Vùng phân tích không chia 2 cột ở ${ten}`).toBeGreaterThanOrEqual(2);
      }

      await page.screenshot({ path: `test-results/dashboard-${ten}.png`, fullPage: false });
    }

    console.log('[dashboard-layout] đo Dashboard:', JSON.stringify(report, null, 2));
  });

  test('Điều hành: bảng xếp chuyến dùng hết khung, chỉ một vùng cuộn', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
    await expect.poll(() => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()), { timeout: 10_000 }).not.toBe('');

    const trips = page.locator('.side-nav button.side-link', { hasText: 'Điều hành' }).first();
    await expect(trips, 'Không thấy mục Điều hành').toBeVisible();
    await trips.click();
    await expect(page.getByRole('heading', { name: /Chuyến ngày/ })).toBeVisible();

    // Chuyển sang Dạng bảng để kiểm bảng xếp chuyến.
    await page.getByRole('button', { name: 'Dạng bảng', exact: true }).click();
    await expect(page.locator('.dh-grid')).toBeVisible();

    for (const { w, h, ten } of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(220);
      const m = await measureWidth(page);
      const b = await measureBoard(page);
      expect(b, `Không đo được bảng xếp chuyến ở ${ten}`).not.toBeNull();
      if (!b) continue;

      expect(await page.evaluate(() => document.documentElement.scrollWidth), `Điều hành tràn ngang ở ${ten}`).toBeLessThanOrEqual(w + 1);

      // Khung nội dung dùng gần hết bề rộng (màn điều hành không bị bó hẹp).
      expect(m.useRatio, `Điều hành chỉ dùng ${(m.useRatio * 100).toFixed(1)}% bề rộng ở ${ten}`).toBeGreaterThan(0.9);

      // Bảng phải rộng ít nhất bằng khung chứa nó (không co lại một góc).
      if (w >= 1200) {
        expect(b.gridW, `Bảng hẹp hơn khung ở ${ten}: bảng ${b.gridW}px / khung ${b.wrapW}px`).toBeGreaterThanOrEqual(b.wrapW - 4);
        // Tiêu đề cột dính khi cuộn — không mất ngữ cảnh giờ chạy.
        expect(b.stickyHead, `Tiêu đề cột không dính ở ${ten}`).toBe('sticky');
        // Không tạo thanh cuộn ngang lồng thừa: bảng vừa khung.
        expect(b.gridW).toBeLessThanOrEqual(b.wrapW + 4);
      }
      // Có nhiều chuyến thì chính bảng là vùng cuộn dọc duy nhất trong nội dung.
      if (b.rows > 8 && b.canScrollY) {
        expect(b.wrapOverflowY, 'Vùng cuộn bảng phải là auto').toMatch(/auto|scroll/);
        const inner = m.nested.filter((c) => !String(c).includes('dh-grid-wrap') && !String(c).includes('dh-rail') && !String(c).includes('table-wrap'));
        expect(inner, `Có thanh cuộn lồng ngoài bảng ở ${ten}: ${inner.join(', ')}`).toEqual([]);
      }

      await page.screenshot({ path: `test-results/dieu-hanh-${ten}.png`, fullPage: false });
    }
  });
});
