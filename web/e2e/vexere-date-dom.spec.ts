import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const contentScript = fileURLToPath(new URL('../../extension/vexere-tab-reader/content.js', import.meta.url));

async function openVexereFixture(page: Page, html: string) {
  await page.route('https://vexere.test/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><html><head><title>VeXeRe fixture</title></head><body></body></html>' }),
  );
  await page.goto('https://vexere.test/operations');
  await page.setContent(html);
  await page.addScriptTag({ path: contentScript });
}

async function readForDate(page: Page, iso: string) {
  return page.evaluate((date) => (window as any).__tmsTabRead(date), iso);
}

test.describe('VeXeRe date reader — DOM regression fixtures', () => {
  test('nhận diện input type=date readonly đang hiển thị', async ({ page }) => {
    await openVexereFixture(page, `
      <main>
        <label for="service-date">Ngày chạy</label>
        <input id="service-date" name="serviceDate" type="date" value="2026-12-09" readonly>
        <table style="margin-top:100px"><tbody><tr><td>Chuyến 09/12/2026</td></tr></tbody></table>
      </main>
    `);

    const result = await readForDate(page, '2026-12-09');
    expect(result).not.toHaveProperty('error');
    await expect(page.locator('#service-date')).toHaveValue('2026-12-09');
  });

  test('đọc ngày từ khối hiển thị phía trên bảng, không nhặt ngày trong bảng chuyến', async ({ page }) => {
    await openVexereFixture(page, `
      <main>
        <div id="service-date" role="button" style="margin-bottom:80px">09/12/2026</div>
        <table style="margin-top:20px"><tbody><tr><td>Chuyến 10/12/2026</td></tr></tbody></table>
      </main>
    `);

    const result = await readForDate(page, '2026-12-09');
    expect(result).not.toHaveProperty('error');
    await expect(page.locator('#service-date')).toHaveText('09/12/2026');
  });

  test('mở popup lịch và chọn đúng ngày trên DOM thực tế', async ({ page }) => {
    await openVexereFixture(page, `
      <main>
        <div id="service-date" role="button" tabindex="0" style="margin-bottom:80px">09/12/2026</div>
        <table style="margin-top:20px"><tbody><tr><td>Chuyến đang bán</td></tr></tbody></table>
      </main>
      <script>
        const display = document.querySelector('#service-date');
        display.addEventListener('click', () => {
          if (document.querySelector('#calendar-fixture')) return;
          const popup = document.createElement('section');
          popup.id = 'calendar-fixture';
          popup.innerHTML = '<h2>Tháng 12 2026</h2><table><tbody><tr>' +
            Array.from({ length: 31 }, (_, i) => '<td><a href="#">' + (i + 1) + '</a></td>').join('') +
            '</tr></tbody></table>';
          popup.querySelectorAll('a').forEach((cell) => cell.addEventListener('click', (event) => {
            event.preventDefault();
            display.textContent = String(cell.textContent).padStart(2, '0') + '/12/2026';
            popup.remove();
          }));
          document.body.appendChild(popup);
        });
      </script>
    `);

    const result = await readForDate(page, '2026-12-10');
    expect(result).not.toHaveProperty('error');
    await expect(page.locator('#service-date')).toHaveText('10/12/2026');
    await expect(page.locator('#calendar-fixture')).toHaveCount(0);
  });

  test('không nhận nhầm ngày trong bảng chuyến thành bộ chọn ngày', async ({ page }) => {
    await openVexereFixture(page, `
      <main>
        <table><tbody><tr><td>Chuyến 09/12/2026</td></tr></tbody></table>
      </main>
    `);

    const result = await readForDate(page, '2026-12-09');
    expect(result).toMatchObject({ error: 'date_failed' });
  });
});
