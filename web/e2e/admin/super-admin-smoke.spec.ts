import { test, expect } from '@playwright/test';

test('Super Admin entrypoint renders its own login screen independently', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
  await expect(page).toHaveTitle('TMS AI – Trung tâm quản trị nền tảng');
  await expect(page.locator('input[type="email"]')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toBeVisible();
  expect(pageErrors).toEqual([]);
});
