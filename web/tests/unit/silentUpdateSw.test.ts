// Kiểm thử TĨNH cơ chế Silent Update ở tầng Service Worker và điểm đăng ký.
//
// Vì sao kiểm tĩnh: đây là các bất biến an toàn phải đúng ở MỌI lần build, kể cả khi không có
// trình duyệt. Nếu ai đó thêm `skipWaiting()` / `clients.claim()` / `window.location.reload()`
// thì test này đỏ ngay — trước khi bản cập nhật kịp ra Production.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const swSrc = readFileSync(join(root, 'public', 'sw.js'), 'utf8');
const mainSrc = readFileSync(join(root, 'src', 'main.tsx'), 'utf8');

/** Bỏ chú thích để chỉ xét MÃ THỰC THI, không bắt nhầm nội dung giải thích. */
function codeOnly(src: string): string {
  // Chỉ bỏ dòng chú thích đứng riêng (bắt đầu bằng //).
  // KHÔNG dùng regex bỏ /* ... */ vì trong sw.js có chú thích chứa "/assets/*" — chuỗi đó
  // vô tình mở một "block comment" giả và nuốt toàn bộ phần mã phía sau.
  return src
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n');
}

const swCode = codeOnly(swSrc);
const mainCode = codeOnly(mainSrc);

test('SW1. sw.js KHÔNG gọi skipWaiting()', () => {
  assert.equal(/skipWaiting\s*\(/.test(swCode), false,
    'skipWaiting() sẽ ép worker mới chiếm tab đang làm việc -> cấm');
});

test('SW2. sw.js KHÔNG gọi clients.claim()', () => {
  assert.equal(/clients\s*\.\s*claim\s*\(/.test(swCode), false,
    'clients.claim() đổi worker giữa phiên -> cấm');
});

test('SW3. sw.js KHÔNG ép điều hướng / tải lại tab của người dùng', () => {
  assert.equal(/location\s*\.\s*reload\s*\(/.test(swCode), false);
  assert.equal(/clients\s*\.\s*navigate\s*\(/.test(swCode), false);
});

test('SW4. sw.js có BUILD_ID để mỗi bản build là một cache riêng', () => {
  assert.match(swSrc, /const BUILD_ID = '__BUILD_ID__'/);
  assert.match(swCode, /tms-khung-\$\{BUILD_ID\}/);
});

test('SW5. install luôn mở cache ở NỀN (không chặn, không chiếm quyền)', () => {
  assert.match(swCode, /addEventListener\(\s*'install'/);
  assert.match(swCode, /e\s*\.\s*waitUntil\s*\(/);
});

test('SW8. Không tải được app shell thì hủy worker mới, giữ worker cũ hoạt động', () => {
  assert.match(swCode, /\\.catch\\(async\\s*\\(error\\)\\s*=>\\s*\\{/);
  assert.match(swCode, /await\\s+caches\\.delete\\(CACHE\\)/);
  assert.match(swCode, /throw\\s+error/);
});
test('SW6. activate chỉ dọn cache cũ, không đổi worker của tab đang mở', () => {
  assert.match(swCode, /addEventListener\(\s*'activate'/);
  assert.match(swCode, /caches\s*\.\s*delete/);
  assert.equal(/clients\s*\.\s*claim/.test(swCode), false);
});

test('SW7. Điều hướng: ưu tiên mạng, mất mạng mới dùng bản lưu (không phục vụ bản cũ khi còn mạng)', () => {
  assert.match(swCode, /cache:\s*'no-store'/);
  assert.match(swCode, /\.catch\(\s*\(\)\s*=>\s*caches\.match\('\/'\)\s*\)/);
});

// ---------------------------------------------------------------------------
// Điểm đăng ký trong main.tsx
// ---------------------------------------------------------------------------
test('M1. main.tsx KHÔNG tự reload trang khi có bản mới', () => {
  assert.equal(/window\s*\.\s*location\s*\.\s*reload\s*\(/.test(mainCode), false,
    'tự reload = mất dữ liệu đang nhập -> cấm');
});

test('M2. main.tsx KHÔNG còn thanh "Đã có bản cập nhật mới / Tải lại"', () => {
  assert.equal(/update-bar/.test(mainCode), false);
  assert.equal(/Tải lại/.test(mainSrc), false);
});

test('M3. main.tsx KHÔNG ép kích hoạt worker mới', () => {
  assert.equal(/skipWaiting/.test(mainCode), false);
  assert.equal(/\.activate\s*\(\s*\)/.test(mainCode), false);
});

test('M4. Đăng ký SW dùng updateViaCache: "none" để luôn thấy bản mới', () => {
  assert.match(mainCode, /register\(\s*'\/sw\.js'\s*,\s*\{\s*updateViaCache:\s*'none'\s*\}/);
});

test('M5. Chỉ gọi reg.update() khi đang có mạng', () => {
  assert.match(mainCode, /if\s*\(\s*navigator\.onLine\s*\)/);
  assert.match(mainCode, /reg\s*\.\s*update\s*\(/);
});

test('M6. Có cơ chế kiểm tra định kỳ và khi quay lại foreground', () => {
  assert.match(mainCode, /setInterval\s*\(/);
  assert.match(mainCode, /visibilitychange/);
});

test('M7. Không còn tự động chuyển bản cũ -> mới theo thời gian chờ 30 giây', () => {
  // Cơ chế cũ: quay lại app sau >= 30s thì reload. Đã bị bỏ.
  assert.equal(/30000/.test(mainCode), false,
    'chuyển phiên bản theo thời gian chờ mà không xét trạng thái bận -> cấm');
});
