import { expect, test } from '@playwright/test';

type WinWithTms = Window & {
  __tmsActiveTab?: { key: string; uid: string; tid: string } | null;
  __tmsSilentUpdate?: { safe: () => boolean };
};

test.describe('Khôi phục chunk lazy và bảo toàn tab khi tự tải lại', () => {
  test('tai-lai.js tải lại tối đa 1 lần mỗi build, giữ tab đang mở và chặn lặp khi cùng build lỗi', async ({ page }) => {
    await page.route('**/sw.js', (route) => route.abort());
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => (window as WinWithTms).__tmsSilentUpdate?.safe())).toBe(true);

    const build = await page.evaluate(() => document.querySelector('meta[name="tms-build"]')?.getAttribute('content') ?? '');
    expect(build, 'Bản build phải có meta tms-build').not.toBe('');

    const navWait = page.waitForEvent('load');
    await page.evaluate(() => {
      (window as WinWithTms).__tmsActiveTab = { key: 'routes', uid: 'e2e-u1', tid: 'e2e-t1' };
      const el = document.createElement('script');
      el.src = '/assets/Routes-stale-e2e.js';
      el.dispatchEvent(new Event('error', { bubbles: false }));
      // Chèn thật vào DOM để capture-phase error listener trên window nhận sự kiện của phần tử SCRIPT.
      document.head.appendChild(el);
    });
    await navWait;

    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('tms.tai_lai_ban_moi'))).toBe(build);
    const savedTab = await page.evaluate(() => JSON.parse(sessionStorage.getItem('tms.tai_lai_tab') ?? 'null'));
    expect(savedTab).toEqual({ key: 'routes', uid: 'e2e-u1', tid: 'e2e-t1' });

    // Phát lỗi lần 2 trên cùng bản build: KHÔNG được reload lặp lại.
    let extraLoad = false;
    const onLoad = () => { extraLoad = true; };
    page.on('load', onLoad);
    await expect.poll(() => page.evaluate(() => (window as WinWithTms).__tmsSilentUpdate?.safe())).toBe(true);
    await page.evaluate(() => {
      const el = document.createElement('script');
      el.src = '/assets/Routes-stale-e2e-2.js';
      document.head.appendChild(el);
    });
    await page.waitForTimeout(600);
    page.off('load', onLoad);
    expect(extraLoad, 'Không được lặp reload khi cùng bản build').toBe(false);
  });

  test('main.tsx xóa cờ tai_lai_ban_moi khi đã nạp bản build mới', async ({ page }) => {
    await page.route('**/sw.js', (route) => route.abort());
    await page.addInitScript(() => {
      sessionStorage.setItem('tms.tai_lai_ban_moi', 'build-cu-e2e');
    });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('tms.tai_lai_ban_moi'))).toBeNull();
  });

  test('vite:preloadError không preventDefault, tải lại 1 lần/build và giữ tab đang mở', async ({ page }) => {
    await page.route('**/sw.js', (route) => route.abort());
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => (window as WinWithTms).__tmsSilentUpdate?.safe())).toBe(true);
    const build = await page.evaluate(() => document.querySelector('meta[name="tms-build"]')?.getAttribute('content') ?? '');

    // Đã reload trên build hiện tại -> không reload thêm và không chặn lỗi rơi vào ScreenGuard.
    await page.evaluate((b) => sessionStorage.setItem('tms.tai_lai_ban_moi', b), build);
    let extraLoad = false;
    const onLoad = () => { extraLoad = true; };
    page.on('load', onLoad);
    const preventedSame = await page.evaluate(() => {
      const ev = new Event('vite:preloadError', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    await page.waitForTimeout(400);
    page.off('load', onLoad);
    expect(preventedSame).toBe(false);
    expect(extraLoad).toBe(false);

    // Chưa reload trên build hiện tại -> tải lại 1 lần và lưu tab.
    await page.evaluate(() => {
      sessionStorage.removeItem('tms.tai_lai_ban_moi');
      (window as WinWithTms).__tmsActiveTab = { key: 'users', uid: 'e2e-u2', tid: 'e2e-t2' };
    });
    const navWait = page.waitForEvent('load');
    const preventedFresh = await page.evaluate(() => {
      const ev = new Event('vite:preloadError', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(preventedFresh).toBe(false);
    await navWait;
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('tms.tai_lai_ban_moi'))).toBe(build);
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('tms.tai_lai_tab') ?? 'null'))).toEqual({
      key: 'users',
      uid: 'e2e-u2',
      tid: 'e2e-t2',
    });
  });

  test('offline: lỗi /assets/ không xóa cờ/reload', async ({ page, context }) => {
    await page.route('**/sw.js', (route) => route.abort());
    await page.route('**/assets/*-stale-e2e*.js', (route) => route.fulfill({ status: 404, contentType: 'text/javascript', body: '' }));
    await page.goto('/');
    await expect(page.locator('#root')).toBeVisible();
    await context.setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    let loaded = false;
    const onLoad = () => { loaded = true; };
    page.on('load', onLoad);
    await page.evaluate(() => {
      const el = document.createElement('script');
      el.src = '/assets/Offline-stale-e2e.js';
      document.head.appendChild(el);
    });
    await page.waitForTimeout(500);
    page.off('load', onLoad);
    expect(loaded).toBe(false);
    expect(await page.evaluate(() => sessionStorage.getItem('tms.tai_lai_ban_moi'))).toBeNull();
    await context.setOffline(false);
  });
});
