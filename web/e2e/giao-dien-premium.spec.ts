// Kiểm thử giao diện Premium Enterprise (chỉ CSS): xác nhận lớp hoàn thiện giao diện được nạp,
// áp đúng ở 4 cỡ màn hình, không gây tràn ngang, tôn trọng chế độ sáng/tối và tắt được bằng cấu hình.
//
// Ghi chú: đây là kiểm thử giao diện — không kiểm tra nghiệp vụ, không kiểm tra dữ liệu.
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  { w: 390, h: 844, ten: 'điện thoại' },
  { w: 820, h: 1180, ten: 'máy tính bảng' },
  { w: 1366, h: 800, ten: 'máy tính' },
  { w: 1920, h: 1080, ten: 'màn hình lớn' },
];

/** Đo bố cục: bề rộng tài liệu có vượt màn hình không, và các phần tử tràn mép phải (bỏ qua khung cuộn ngang). */
async function measure(page: Page) {
  return page.evaluate(() => {
    const inScroller = (el: HTMLElement) => {
      for (let x: HTMLElement | null = el; x; x = x.parentElement) {
        const ox = getComputedStyle(x).overflowX;
        if (ox === 'auto' || ox === 'scroll') return true;
      }
      return false;
    };
    const skip = (el: HTMLElement) => inScroller(el)
      || !!el.closest('.lm-map, .bn, .lenh, .lenh-overlay, .print-stack, .toasts, .ai-panel, .modal-back');
    const overflow = [...document.querySelectorAll<HTMLElement>('.main *')]
      .filter((el) => !skip(el) && getComputedStyle(el).display !== 'none')
      .map((el) => ({ c: el.className || el.tagName, right: Math.round(el.getBoundingClientRect().right) }))
      .filter((x) => x.right > window.innerWidth + 2)
      .slice(0, 3);
    return {
      docWidth: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
      overflow,
    };
  });
}

test.describe('Giao diện Premium Enterprise', () => {
  test('nạp lớp giao diện, không tràn ngang ở 4 cỡ màn hình', async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem('tms.experience-mode', 'premium'); localStorage.setItem('tms.premium-default-v1', '1'); });
    await page.goto('/');
    // Lớp hoàn thiện giao diện tự bật (mặc định), tắt được bằng VITE_UI_PREMIUM=0
    await expect(page.locator('html')).toHaveAttribute('data-ui', 'premium');
    // Bằng chứng tệp CSS premium đã tải và áp dụng: biến riêng --pe-shadow-2 chỉ có trong styles.premium.css
    // (chờ tối đa 10 giây vì tệp CSS được nạp động sau khi ứng dụng khởi động)
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()), { timeout: 10_000 })
      .not.toBe('');

    for (const { w, h, ten } of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(150);
      const r = await measure(page);
      expect(r.docWidth, `Trang bị đẩy ngang ở ${w}px (${ten})`).toBeLessThanOrEqual(w + 1);
      expect(r.overflow, `Phần tử tràn mép phải ở ${w}px (${ten})`).toEqual([]);
    }
  });

  test('sidebar dùng màu icon theo nghiệp vụ và giữ kích thước phù hợp trên mobile/tablet/desktop', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
      const shell = document.createElement('div');
      shell.className = 'shell';
      shell.innerHTML = '<aside class="sidebar"><nav class="side-nav"><button class="side-link" style="--ic:#22c55e" title="Bán vé"><span class="tms-menu-icon" aria-hidden="true">ticket</span><span>Bán vé</span></button></nav></aside>';
      document.body.append(shell);
      const bottom = document.createElement('nav');
      bottom.className = 'mtab-bar';
      bottom.innerHTML = '<button class="mtab"><span class="tms-menu-icon"><svg width="40" height="40" viewBox="0 0 24 24" aria-hidden="true"></svg></span><span>Vị trí xe</span></button>';
      document.body.append(bottom);
    });

    for (const mode of ['classic', 'premium'] as const) {
      await page.locator('html').evaluate((el, value) => { (el as HTMLElement).dataset.experience = value; }, mode);
      for (const { w, h, ten } of SIZES.slice(0, 3)) {
        await page.setViewportSize({ width: w, height: h });
        const icon = page.locator('.shell .side-link .tms-menu-icon');
        await expect.poll(() => icon.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(34, 197, 94)');
        const iconSizes = await page.evaluate(() => {
          const side = document.querySelector<HTMLElement>('.shell .side-link .tms-menu-icon')!;
          const bottom = document.querySelector<HTMLElement>('.mtab .tms-menu-icon')!;
          const sideStyle = getComputedStyle(side);
          const bottomStyle = getComputedStyle(bottom);
          return {
            sideWidth: Number.parseFloat(sideStyle.width),
            sideHeight: Number.parseFloat(sideStyle.height),
            bottomWidth: Number.parseFloat(bottomStyle.width),
            bottomHeight: Number.parseFloat(bottomStyle.height),
            bottomArtworkWidth: Number.parseFloat(getComputedStyle(bottom.querySelector('svg')!).width),
            bottomArtworkHeight: Number.parseFloat(getComputedStyle(bottom.querySelector('svg')!).height),
            bottomNavDisplay: getComputedStyle(bottom.closest<HTMLElement>('.mtab-bar')!).display,
          };
        });
        const expectedSideSize = w <= 899 ? 32 : 36;
        expect(iconSizes.sideWidth, `${ten}: sidebar icon width`).toBe(expectedSideSize);
        expect(iconSizes.sideHeight, `${ten}: sidebar icon height`).toBe(expectedSideSize);
        if (w < 720) {
          expect(iconSizes.bottomNavDisplay, `${ten}: bottom navigation must be visible`).not.toBe('none');
          expect(iconSizes.bottomWidth, `${ten}: bottom-nav icon width`).toBe(40);
          expect(iconSizes.bottomHeight, `${ten}: bottom-nav icon height`).toBe(40);
          expect(iconSizes.bottomArtworkWidth, `${ten}: bottom-nav artwork width`).toBe(40);
          expect(iconSizes.bottomArtworkHeight, `${ten}: bottom-nav artwork height`).toBe(40);
        } else {
          expect(iconSizes.bottomNavDisplay, `${ten}: bottom navigation must be hidden`).toBe('none');
        }
        const minHeight = await page.locator('.shell .side-link').evaluate((el) => getComputedStyle(el).minHeight);
        if (w <= 480) expect(minHeight, ten).toBe('50px');
        else if (w <= 899) expect(minHeight, ten).toBe('62px');
        else expect(minHeight, ten).toBe('42px');
      }
    }
  });

  test('chế độ tối giữ nguyên cơ chế theme hiện có và vẫn đọc được', async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem('tms.experience-mode', 'premium'); localStorage.setItem('tms.premium-default-v1', '1'); });
    await page.goto('/');
    // Đặt chế độ tối bằng đúng cơ chế của ứng dụng (localStorage 'tms-giao-dien-2' + data-mode).
    await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('tms-giao-dien-2') ?? '{}');
      localStorage.setItem('tms-giao-dien-2', JSON.stringify({ ...raw, mode: 'dark' }));
    });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-ui', 'premium');

    // Nền trang tối: độ sáng thấp và chữ sáng — đảm bảo lớp CSS không ghi đè về nền trắng
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const [, r, g, b] = /rgba?\((\d+), (\d+), (\d+)/.exec(bg) ?? [];
    if (r) expect(Number(r) + Number(g) + Number(b)).toBeLessThan(200);

    for (const { w, h, ten } of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(100);
      const r = await measure(page);
      expect(r.docWidth, `Chế độ tối bị tràn ngang ở ${w}px (${ten})`).toBeLessThanOrEqual(w + 1);
    }
  });
  
  test('thiết bị đã lưu Premium từ phiên bản cũ giữ nguyên Premium khi lần đầu chạy bản Premium mặc định', async ({ page }) => {
    // Premium Enterprise là mặc định: lựa chọn Premium đã lưu được tôn trọng, không reset về Classic;
    // lần đầu mở bản mới thì đánh dấu premium-default-v1 để các lựa chọn sau của người dùng luôn thắng.
    await page.addInitScript(() => {
      localStorage.setItem('tms.experience-mode', 'premium');
      localStorage.removeItem('tms.premium-default-v1');
    });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('tms.experience-mode'))).toBe('premium');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('tms.premium-default-v1'))).toBe('1');
  });

  test('Classic desktop không nhận Premium CSS; chuyển mode và tải lại vẫn đúng', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('tms.experience-mode', 'classic'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-experience', 'classic');
    await expect.poll(() => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()
    )).toBe('');

    // Chuyển thuộc tính experience mô phỏng hành vi setExperienceMode; Premium chỉ bật khi đúng mode.
    await page.locator('html').evaluate((el) => { (el as HTMLElement).dataset.experience = 'premium'; });
    await expect.poll(() => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()
    )).not.toBe('');

    await page.locator('html').evaluate((el) => { (el as HTMLElement).dataset.experience = 'classic'; });
    await expect.poll(() => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()
    )).toBe('');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-experience', 'classic');
    await expect.poll(() => page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()
    )).toBe('');
    await expect(page.locator('html')).toHaveAttribute('data-ui', 'premium');
  });

  test('tùy chọn chuyển động tôn trọng thiết bị và cho phép ghi đè', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      if (sessionStorage.getItem('tms.motion-seeded')) return;
      localStorage.setItem('tms-giao-dien-2', JSON.stringify({ motion: 'system' }));
      sessionStorage.setItem('tms.motion-seeded', '1');
    });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');

    await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('tms-giao-dien-2') ?? '{}');
      localStorage.setItem('tms-giao-dien-2', JSON.stringify({ ...raw, motion: 'full' }));
    });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'full');

    await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('tms-giao-dien-2') ?? '{}');
      localStorage.setItem('tms-giao-dien-2', JSON.stringify({ ...raw, motion: 'off' }));
      const probe = document.createElement('div');
      probe.id = 'motion-off-probe';
      probe.style.animation = 'pulse 1s infinite';
      document.body.append(probe);
    });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
    const animationName = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.animation = 'pulse 1s infinite';
      document.body.append(probe);
      const name = getComputedStyle(probe).animationName;
      probe.remove();
      return name;
    });
    expect(animationName).toBe('none');
  });
});
