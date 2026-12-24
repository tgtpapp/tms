import { expect, test } from '@playwright/test';

test('Super Admin mở đúng cổng độc lập và hiển thị form đăng nhập', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Đăng nhập Super Admin', exact: true })).toBeVisible();
  await expect(page.getByLabel('Email Super Admin')).toBeVisible();
  await expect(page.getByLabel('Mật khẩu', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mã QR', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'OTP qua SMS', exact: true })).toBeVisible();

  // Kiểm tra validation ở phía giao diện; không gửi yêu cầu đăng nhập hay chạm tài khoản thật.
  await page.getByLabel('Email Super Admin').fill('khong-phai-email');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('123456');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('.error-text')).toContainText('Nhập email Super Admin');
});
