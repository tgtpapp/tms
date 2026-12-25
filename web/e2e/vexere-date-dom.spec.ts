import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const dateUtilsScript = fileURLToPath(new URL('../../extension/vexere-tab-reader/date-utils.js', import.meta.url));
const contentScript = fileURLToPath(new URL('../../extension/vexere-tab-reader/content.js', import.meta.url));

async function openVexereFixture(page: Page, html: string) {
  await page.route('https://vexere.test/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><html><head><title>VeXeRe fixture</title></head><body></body></html>' }),
  );
  await page.goto('https://vexere.test/operations');
  await page.setContent(html);
  // Mọi fixture đọc thành công phải chứng minh đang ở chế độ tất cả tuyến.
  await page.evaluate(() => {
    if (document.querySelector('[data-test-all-routes]')) return;
    const chip = document.createElement('div');
    chip.dataset.testAllRoutes = 'true';
    chip.textContent = 'Tất cả tuyến đường';
    document.body.prepend(chip);
  });
  // Nạp đúng thứ tự như reader.js: content.js phụ thuộc __tmsDateUtils.
  await page.addScriptTag({ path: dateUtilsScript });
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


test.describe('VeXeRe schedule pagination', () => {
  test('đọc và ghép đủ các trang trước khi cho phép đồng bộ', async ({ page }) => {
    await openVexereFixture(page, `
      <main>
        <div id="service-date" role="button" style="margin-bottom:80px">15/12/2026</div>
        <table id="schedule"><tbody>
          <tr><td>BX Miền Đông - Đà Lạt</td></tr>
          <tr><td>2 Chuyến (0 Hủy)</td></tr>
          <tr><td>06:00</td><td>60F-004.05</td><td>Nguyễn Văn A</td></tr>
        </tbody></table>
        <nav class="pagination" aria-label="pagination">
          <span id="page-indicator">Trang 1 / 2</span>
          <button id="next-page" aria-label="Next page">Next</button>
        </nav>
      </main>
      <script>
        const next = document.querySelector('#next-page');
        next.addEventListener('click', () => {
          document.querySelector('#schedule tbody').innerHTML =
            '<tr><td>BX Miền Đông - Đà Lạt</td></tr>' +
            '<tr><td>2 Chuyến (0 Hủy)</td></tr>' +
            '<tr><td>07:00</td><td>60F-004.05</td><td>Nguyễn Văn B</td></tr>';
          document.querySelector('#page-indicator').textContent = 'Trang 2 / 2';
          next.disabled = true;
        });
      </script>
    `);

    const result = await readForDate(page, '2026-12-15');
    expect(result).toMatchObject({ complete: true, pageDate: '2026-12-15', allRoutesVerified: true, paginationDetected: true, pageCount: 2 });
    expect(result.text).toContain('06:00');
    expect(result.text).toContain('07:00');
    expect(result.text).toContain('Nguyễn Văn A');
    expect(result.text).toContain('Nguyễn Văn B');
  });

  test('từ chối đồng bộ nếu báo nhiều trang nhưng không xác định được nút trang tiếp', async ({ page }) => {
    await openVexereFixture(page, `
      <main>
        <div id="service-date" role="button" style="margin-bottom:80px">15/12/2026</div>
        <table><tbody>
          <tr><td>BX Miền Đông - Đà Lạt</td></tr>
          <tr><td>2 Chuyến (0 Hủy)</td></tr>
          <tr><td>06:00</td><td>60F-004.05</td><td>Nguyễn Văn A</td></tr>
        </tbody></table>
        <nav class="pagination" aria-label="pagination"><span>Trang 1 / 2</span></nav>
      </main>
    `);

    const result = await readForDate(page, '2026-12-15');
    expect(result).toMatchObject({ error: 'incomplete' });
  });

  test('đọc hết danh sách khi VeXeRe dùng nút Xem thêm', async ({ page }) => {
    await openVexereFixture(page, `
      <main>
        <div id="service-date" role="button" style="margin-bottom:80px">15/12/2026</div>
        <table id="schedule"><tbody>
          <tr><td>BX Miền Đông - Đà Lạt</td></tr>
          <tr><td>2 Chuyến (0 Hủy)</td></tr>
          <tr><td>06:00</td><td>60F-004.05</td><td>Nguyễn Văn A</td></tr>
        </tbody></table>
        <button id="load-more">Xem thêm</button>
      </main>
      <script>
        document.querySelector('#load-more').addEventListener('click', (event) => {
          const row = document.createElement('tr');
          row.innerHTML = '<td>07:00</td><td>60F-004.05</td><td>Nguyễn Văn B</td>';
          document.querySelector('#schedule tbody').appendChild(row);
          event.currentTarget.remove();
        });
      </script>
    `);

    const result = await readForDate(page, '2026-12-15');
    expect(result, 'load-more snapshot: ' + JSON.stringify(result)).toMatchObject({ complete: true, paginationDetected: true, pageCount: 2 });
    expect(result.text).toContain('06:00');
    expect(result.text).toContain('07:00');
    expect(result.text).toContain('Nguyễn Văn B');
  });

});

test.describe('VeXeRe pagination delayed-render regression', () => {
  test('không đánh dấu hoàn tất khi indicator đổi trước nhưng dữ liệu chuyến tải chậm', async ({ page }) => {
    await openVexereFixture(page, `
      <main>
        <div id="service-date" role="button" style="margin-bottom:80px">15/12/2026</div>
        <table id="schedule"><tbody>
          <tr><td>BX Miền Đông - Đà Lạt</td></tr>
          <tr><td>2 Chuyến (0 Hủy)</td></tr>
          <tr><td>06:00</td><td>60F-004.05</td><td>Nguyễn Văn A</td></tr>
        </tbody></table>
        <nav class="pagination" aria-label="pagination">
          <span id="page-indicator">Trang 1 / 2</span>
          <button id="next-page" aria-label="Next page">Next</button>
        </nav>
      </main>
      <script>
        document.querySelector('#next-page').addEventListener('click', () => {
          // Vexere có thể cập nhật số trang trước khi API trả về danh sách chuyến.
          document.querySelector('#page-indicator').textContent = 'Trang 2 / 2';
          document.querySelector('#next-page').disabled = true;
          setTimeout(() => {
            document.querySelector('#schedule tbody').innerHTML =
              '<tr><td>BX Miền Đông - Đà Lạt</td></tr>' +
              '<tr><td>2 Chuyến (0 Hủy)</td></tr>' +
              '<tr><td>07:00</td><td>60F-004.05</td><td>Nguyễn Văn B</td></tr>';
          }, 1500);
        });
      </script>
    `);

    const result = await readForDate(page, '2026-12-15');
    expect(result).toMatchObject({ complete: true, pageDate: '2026-12-15', pageCount: 2 });
    expect(result.text).toContain('06:00');
    expect(result.text).toContain('07:00');
    expect(result.text).toContain('Nguyễn Văn B');
  });
});
