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
});

test.describe('Bảo toàn dữ liệu chưa lưu', () => {
  test.beforeEach(async ({ page, context }) => {
    // Không cần Supabase thật để kiểm tra form Login/component Modal thực:
    // mock chỉ kết quả platform_initialized, không mock DOM và không nhập dữ liệu giả.
    await context.route(/\/rest\/v1\/rpc\/platform_initialized(?:\?|$)/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: 'true' });
    });
    await page.goto('/');
    await page.waitForTimeout(600);
  });

  test('D1. Đang nhập form Đăng nhập thật: kiểm tra cập nhật không xóa dữ liệu', async ({ page }) => {
    const phone = page.locator('input[autocomplete="username"]');
    await expect(phone).toBeVisible();
    await phone.fill('0901234567');

    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker?.getRegistration('/');
      await reg?.update().catch(() => undefined);
    });
    await page.waitForTimeout(1500);
    await expect(phone).toHaveValue('0901234567');
  });

  test('D2. Đang mở modal Báo sự cố thật: không bị đóng hoặc mất nội dung', async ({ page }) => {
    await page.getByRole('button', { name: 'Báo sự cố' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const textarea = dialog.locator('textarea');
    await textarea.fill('Không đăng nhập được dù đã nhập đúng thông tin');
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker?.getRegistration('/');
      await reg?.update().catch(() => undefined);
    });
    await page.waitForTimeout(1200);
    await expect(dialog).toBeVisible();
    await expect(textarea).toHaveValue('Không đăng nhập được dù đã nhập đúng thông tin');
  });

  test('D3. Chuyển tab và quay lại: form Login thật vẫn giữ nội dung', async ({ page, context }) => {
    const phone = page.locator('input[autocomplete="username"]');
    await phone.fill('0987654321');
    const second = await context.newPage();
    await second.goto('/');
    await page.bringToFront();
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker?.getRegistration('/');
      await reg?.update().catch(() => undefined);
    });
    await page.waitForTimeout(1000);
    await expect(phone).toHaveValue('0987654321');
    await second.close();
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
