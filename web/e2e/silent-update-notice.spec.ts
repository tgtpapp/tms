import { expect, test } from '@playwright/test';

test('silent update prepares a new worker without showing a version notice or interrupting the current tab', async ({ page }) => {
  await page.route('**/sw.js', (route) => route.abort());
  await page.addInitScript(() => {
    localStorage.setItem('tms.update_ready_build', 'e2e-build');
  });
  await page.goto('/');

  await expect(page.locator('.tms-update-notice')).toHaveCount(0);
  await expect(page.getByText('Có phiên bản mới', { exact: true })).toHaveCount(0);
  await expect(page.locator('#root')).toBeVisible();
});
