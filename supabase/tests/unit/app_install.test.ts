// Kiểm thử hàm app-install: chỉ nhận địa chỉ app an toàn, tệp cài app đúng tên ngắn, biểu tượng app ưu tiên logo công ty.
import { assertEquals } from 'jsr:@std/assert@1';
import { manifestOf, pickIconRows, safeOrigin } from '../../functions/_shared/app_install.ts';

Deno.test('safeOrigin: https, máy thử; chặn địa chỉ lạ', () => {
  assertEquals(safeOrigin('https://thinhphat.pages.dev/abc'), 'https://thinhphat.pages.dev');
  assertEquals(safeOrigin('http://127.0.0.1:4173'), 'http://127.0.0.1:4173');
  assertEquals(safeOrigin('http://evil.com'), null);
  assertEquals(safeOrigin('javascript:alert(1)'), null);
  assertEquals(safeOrigin(null), null);
});

Deno.test('manifestOf: tên ngắn bỏ "Nhà xe", icon trỏ app-install + phiên bản ảnh + safe area', () => {
  const m = manifestOf('https://a.dev', 'Nhà Xe Thịnh Phát', 'https://x/functions/v1/app-install', 't1', 's1', '9');
  assertEquals(m.short_name, 'Thịnh Phát');
  assertEquals(m.start_url, 'https://a.dev/');
  // k=4: đổi cách hiển thị logo (giữ nguyên tỷ lệ, thu nhỏ, chừa safe area) → máy đã cài lấy lại ảnh mới
  assertEquals(m.icons[0]!.src, 'https://x/functions/v1/app-install?t=t1&s=s1&z=192&v=9&k=4');
  assertEquals(m.icons[2]!.purpose, 'maskable');
});

Deno.test('pickIconRows: logo công ty đứng trước — icon cài app là logo nhà xe (desktop, điện thoại, máy tính bảng)', () => {
  assertEquals(
    pickIconRows([{ name: 't1/anh_dai_dien/s1.jpg' }, { name: 't1/cong_ty/logo.png' }]).map((r) => r.name),
    ['t1/cong_ty/logo.png', 't1/anh_dai_dien/s1.jpg'],
  );
  // nhà xe chưa có logo → vẫn lấy ảnh đại diện người cài; không có ảnh nào → trả rỗng (app dùng biểu tượng chung)
  assertEquals(pickIconRows([{ name: 't1/anh_dai_dien/s1.jpg' }]).map((r) => r.name), ['t1/anh_dai_dien/s1.jpg']);
  assertEquals(pickIconRows<{ name: string }>([]), []);
});
