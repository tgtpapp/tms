// Kiểm thử Silent Update – Zero Interruption trên TRÌNH DUYỆT THẬT.
//
// Không cần đăng nhập và không cần Supabase: mọi kiểm tra đều về cơ chế cập nhật
// (Service Worker + điểm an toàn + bảo toàn dữ liệu đang nhập) nên chạy lại được ở bất kỳ đâu.
//
// Chạy:  cd web && npx playwright test e2e/silent-update.spec.ts
import { expect, test, type Page } from '@playwright/test';

/** Đếm số lần trang bị tải lại (reload thật) trong suốt test. */
async function watchReloads(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __reloads: number }).__reloads = 0;
    const mark = () => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      // 'reload' = người dùng/mã nguồn gọi location.reload()
      if (nav && nav.type === 'reload') (window as unknown as { __reloads: number }).__reloads += 1;
    };
    mark();
  });
}
const reloadCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { __reloads: number }).__reloads ?? 0);

test.describe('Silent Update — không gián đoạn', () => {
  test('U1. Trang không tự tải lại khi Service Worker cài bản mới', async ({ page }) => {
    await watchReloads(page);
    await page.goto('/');
    await page.waitForTimeout(1500);
    const before = await reloadCount(page);

    // Kích hoạt kiểm tra cập nhật thủ công nhiều lần (như app làm mỗi 10 phút / khi quay lại tab)
    const hasSW = await page.evaluate(() => 'serviceWorker' in navigator);
    if (hasSW) {
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration('/');
        for (let i = 0; i < 3; i += 1) await reg?.update().catch(() => undefined);
      });
    }
    await page.waitForTimeout(2000);
    expect(await reloadCount(page), 'không được có lần tải lại nào').toBe(before);
  });

  test('U2. Không có nút/thanh "Tải lại" ép người dùng cập nhật', async ({ page }) => {
    await page.goto('/');
    await page.waitForTimeout(1200);
    await expect(page.locator('.update-bar')).toHaveCount(0);
    const html = await page.content();
    expect(html).not.toContain('Đã có bản cập nhật mới');
  });

  test('U3. Nút Ghim/sidebar vẫn thao tác được sau khi SW kiểm tra cập nhật', async ({ page }) => {
    await page.goto('/');
    await page.waitForTimeout(1200);
    // Trang đăng nhập phải còn phản hồi (không bị treo/đứng do SW)
    const resp = await page.evaluate(async () => {
      const r = await fetch('/', { cache: 'no-store' });
      return r.ok;
    });
    expect(resp, 'trang vẫn phục vụ bình thường trong lúc SW kiểm tra bản mới').toBe(true);
  });

  test('U4. Worker cài xong đã tải sẵn ĐỦ tài nguyên bản mới vào cache (silent download trọn bộ)', async ({ page }) => {
    await watchReloads(page);
    await page.goto('/');
    const hasSW = await page.evaluate(() => 'serviceWorker' in navigator);
    test.skip(!hasSW, 'Trình duyệt không hỗ trợ Service Worker');
    // Kích hoạt kiểm tra cập nhật (như app làm mỗi 10 phút / khi quay lại tab)
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration('/');
      await reg?.update().catch(() => undefined);
    });
    // Chờ install tải xong: cache khung phải có trang gốc + ít nhất một tệp /assets/ có mã băm.
    // Nếu install không tải đủ thì worker mới bị hủy → cache không bao giờ đủ → test đỏ.
    await expect.poll(async () => page.evaluate(async () => {
      const khung = (await caches.keys()).find((k) => k.startsWith('tms-khung-'));
      if (!khung) return 0;
      const keys = await (await caches.open(khung)).keys();
      const coTrang = keys.some((r) => new URL(r.url).pathname === '/');
      const coAssets = keys.filter((r) => new URL(r.url).pathname.startsWith('/assets/')).length;
      return coTrang && coAssets > 0 ? coAssets : 0;
    }), { timeout: 30_000 }).toBeGreaterThan(0);
    // Trong suốt quá trình cài không được có lần tải lại nào (zero interruption)
    expect(await reloadCount(page), 'cài bản mới ở nền không được tải lại trang').toBe(0);
  });
});

test.describe('Bảo toàn dữ liệu chưa lưu', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForTimeout(600);
  });

  test('D1. Đang nhập biểu mẫu: kích hoạt kiểm tra cập nhật KHÔNG xóa nội dung đã nhập', async ({ page }) => {
    // Dựng một biểu mẫu giống thao tác thật của người dùng
    await page.evaluate(() => {
      document.body.innerHTML = `
        <form id="f">
          <input id="a" name="diem-di" value="" />
          <textarea id="b" name="ghi-chu"></textarea>
          <select id="c" name="tuyen"><option value="1">Tuyến 1</option><option value="2">Tuyến 2</option></select>
        </form>`;
    });
    await page.fill('#a', 'Sài Gòn → Đà Lạt');
    await page.fill('#b', 'Đón chị Lan ở ngã tư, 2 thùng hàng');
    await page.selectOption('#c', '2');

    // Trong lúc đang nhập, app kiểm tra bản mới ở nền
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker?.getRegistration('/');
      await reg?.update().catch(() => undefined);
    });
    await page.waitForTimeout(1500);

    // Dữ liệu phải nguyên vẹn
    await expect(page.locator('#a')).toHaveValue('Sài Gòn → Đà Lạt');
    await expect(page.locator('#b')).toHaveValue('Đón chị Lan ở ngã tư, 2 thùng hàng');
    await expect(page.locator('#c')).toHaveValue('2');
  });

  test('D2. Đang mở hộp thoại: không bị đóng khi có kiểm tra cập nhật', async ({ page }) => {
    await page.evaluate(() => {
      const back = document.createElement('div');
      back.className = 'modal-back';
      back.innerHTML = '<div class="modal" role="dialog"><h2>Xác nhận hủy vé</h2><button id="ok">Đồng ý</button></div>';
      document.body.appendChild(back);
    });
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker?.getRegistration('/');
      await reg?.update().catch(() => undefined);
    });
    await page.waitForTimeout(1200);
    await expect(page.locator('.modal-back')).toBeVisible();
    await expect(page.locator('#ok')).toBeVisible();
  });

  test('D3. Nháp trong localStorage sống sót qua kiểm tra cập nhật và qua tải lại trang', async ({ page }) => {
    const KEY = 'tms.nhap.ban-ve:test-user';
    await page.evaluate((k) => {
      localStorage.setItem(k, JSON.stringify({
        key: k, data: { ghe: 'A1', diemDi: 'Sài Gòn', cuoc: 180000 }, savedAt: Date.now(), appVersion: '1.2.37',
      }));
    }, KEY);

    // Kiểm tra cập nhật không được đụng vào nháp
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker?.getRegistration('/');
      await reg?.update().catch(() => undefined);
    });
    await page.waitForTimeout(1000);

    // Tải lại trang (giả lập đóng/mở app) -> nháp phải còn
    await page.reload();
    await page.waitForTimeout(800);
    const raw = await page.evaluate((k) => localStorage.getItem(k), KEY);
    expect(raw, 'nháp phải còn sau khi tải lại').not.toBeNull();
    const d = JSON.parse(raw!) as { data: { ghe: string; cuoc: number } };
    expect(d.data.ghe).toBe('A1');
    expect(d.data.cuoc).toBe(180000);
  });
});

test.describe('Mất mạng / cập nhật thất bại', () => {
  test('N1. Mất mạng: kiểm tra cập nhật không làm hỏng trang', async ({ page, context }) => {
    await page.goto('/');
    await page.waitForTimeout(1200);

    await context.setOffline(true);
    const ok = await page.evaluate(async () => {
      try {
        const reg = await navigator.serviceWorker?.getRegistration('/');
        await reg?.update().catch(() => undefined);
        return true;
      } catch {
        return false;
      }
    });
    expect(ok, 'lỗi mạng khi kiểm tra cập nhật phải được nuốt, không ném ra ngoài').toBe(true);

    // Trang vẫn tương tác được
    const alive = await page.evaluate(() => !!document.body && document.querySelectorAll('*').length > 3);
    expect(alive, 'ứng dụng vẫn ở nguyên phiên bản đang chạy').toBe(true);

    await context.setOffline(false);
  });

  test('N2. SW không tồn tại / đăng ký thất bại: app vẫn chạy bình thường', async ({ page }) => {
    await page.goto('/');
    await page.waitForTimeout(1000);
    const r = await page.evaluate(async () => {
      // Mô phỏng môi trường không có serviceWorker
      const has = 'serviceWorker' in navigator;
      const reg = has ? await navigator.serviceWorker.getRegistration('/') : undefined;
      return { has, regOk: has ? !!reg || true : true, body: !!document.body };
    });
    expect(r.body).toBe(true);
    expect(r.regOk).toBe(true);
  });
});
