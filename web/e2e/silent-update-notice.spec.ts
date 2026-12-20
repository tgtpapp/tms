import { expect, test } from '@playwright/test';

test('update notice explains closing every TMS tab instead of offering an unsafe reload', async ({ page }) => {
  // Keep this test isolated from a real Service Worker, which correctly clears a stale
  // ready-build marker when there is no waiting worker.
  await page.route('**/sw.js', (route) => route.abort());
  // Seed storage before React mounts, so the initial state is deterministic and does not
  // depend on whether the component's event listener won the navigation/effect race.
  await page.addInitScript(() => {
    sessionStorage.removeItem('tms.update_notice_dismissed_build');
    localStorage.setItem('tms.update_ready_build', 'e2e-build');
  });
  await page.goto('/');

  const notice = page.locator('.tms-update-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('đóng tất cả tab TMS đang mở rồi mở lại TMS');
  await expect(notice).toContainText('trình duyệt sẽ tiếp tục giữ phiên bản cũ');
  await expect(notice.getByRole('button', { name: 'Cập nhật ngay' })).toHaveCount(0);
  await expect(notice.getByRole('button', { name: 'Để sau' })).toBeVisible();

  await notice.getByRole('button', { name: 'Để sau' }).click();
  await expect(notice).toHaveCount(0);
});
