// Kiểm thử bộ đọc ảnh Workers AI (không gọi mạng thật): chấp nhận cả bytes ảnh và JSON base64,
// từ chối dữ liệu không phải ảnh, không làm hỏng ảnh gốc của nhà xe.
import { assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { imageMime, normalizeImageBase64, readAiImage } from '../../functions/_shared/ai_image.ts';

// Ảnh PNG giả: 8 byte chữ ký + dữ liệu đủ lớn để giống ảnh thật (bộ đọc từ chối chuỗi quá ngắn)
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 96 }, (_, i) => i % 256)]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const B64 = btoa(String.fromCharCode(...PNG));

Deno.test('Nhận dạng ảnh theo chữ ký nhị phân', () => {
  assertEquals(imageMime(PNG), 'image/png');
  assertEquals(imageMime(JPEG), 'image/jpeg');
  assertEquals(imageMime(new TextEncoder().encode('{"error":"x"}')), null);
});

Deno.test('Chuẩn hoá base64 và data URI, từ chối chuỗi rác', () => {
  assertEquals(normalizeImageBase64(B64), B64);
  assertEquals(normalizeImageBase64('data:image/png;base64,' + B64), B64);
  assertEquals(normalizeImageBase64('  ' + B64.slice(0, 40) + '  ' + B64.slice(40) + ' '), B64);
  assertEquals(normalizeImageBase64('không phải ảnh'), null);
  assertEquals(normalizeImageBase64(123), null);
});

Deno.test('Model trả thẳng bytes ảnh (FLUX.2 multipart): đọc được ảnh PNG', async () => {
  const res = new Response(PNG, { headers: { 'content-type': 'image/png' } });
  const image = await readAiImage(res);
  assertEquals(image, B64);
});

Deno.test('Model trả JSON result.image base64: đọc được, không đổi nội dung', async () => {
  const res = new Response(JSON.stringify({ success: true, result: { image: B64 } }), {
    headers: { 'content-type': 'application/json' },
  });
  assertEquals(await readAiImage(res), B64);
});

Deno.test('Phản hồi rỗng / lỗi / không phải ảnh: trả null để hàm báo lỗi rõ cho người dùng', async () => {
  assertEquals(await readAiImage(new Response('', { headers: { 'content-type': 'application/json' } })), null);
  assertEquals(await readAiImage(new Response(JSON.stringify({ success: false }), { headers: { 'content-type': 'application/json' } })), null);
  assertEquals(await readAiImage(new Response('<html>bad gateway</html>', { headers: { 'content-type': 'text/html' } })), null);
  // JSON có `image` nhưng là link http (không phải https) → không tải, trả null
  const notSecure = new Response(JSON.stringify({ success: true, result: { image: 'http://x/y.png' } }), { headers: { 'content-type': 'application/json' } });
  assertEquals(await readAiImage(notSecure), null);
  assertMatch(B64, /^[A-Za-z0-9+/]+={0,2}$/);
});
