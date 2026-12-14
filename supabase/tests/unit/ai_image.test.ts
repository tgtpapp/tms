// Kiểm thử bộ đọc ảnh Workers AI; không gọi mạng thật và chặn tải response vượt giới hạn.
import { assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { imageMime, MAX_IMAGE_BYTES, normalizeImageBase64, readAiImage } from '../../functions/_shared/ai_image.ts';

// Ảnh PNG giả: chữ ký + dữ liệu đủ dài để kiểm thử chuẩn hoá.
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
  assertEquals(normalizeImageBase64('A'.repeat(64)), null); // base64 hợp lệ nhưng không có chữ ký ảnh
  assertEquals(normalizeImageBase64(123), null);
});

Deno.test('Model trả thẳng bytes ảnh: đọc được ảnh PNG', async () => {
  const res = new Response(PNG, { headers: { 'content-type': 'image/png' } });
  assertEquals(await readAiImage(res), B64);
});

Deno.test('Model trả JSON result.image base64: đọc được, không đổi nội dung', async () => {
  const res = new Response(JSON.stringify({ success: true, result: { image: B64 } }), {
    headers: { 'content-type': 'application/json' },
  });
  assertEquals(await readAiImage(res), B64);
});

Deno.test('Từ chối URL HTTPS trong payload và tuyệt đối không gọi fetch', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error('Network fetch must not occur');
  }) as typeof fetch;
  try {
    const response = new Response(JSON.stringify({
      success: true,
      result: { image: 'https://attacker.example/image.png' },
    }), { headers: { 'content-type': 'application/json' } });
    assertEquals(await readAiImage(response), null);
    assertEquals(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test('Từ chối Content-Length vượt giới hạn trước khi đọc body', async () => {
  const response = new Response(null, {
    headers: {
      'content-type': 'image/png',
      'content-length': String(MAX_IMAGE_BYTES + 1),
    },
  });
  assertEquals(await readAiImage(response), null);
});

Deno.test('Từ chối stream quá lớn dù không có Content-Length', async () => {
  const oversized = new Uint8Array(MAX_IMAGE_BYTES + 1);
  oversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(oversized);
      controller.close();
    },
  });
  const response = new Response(body, { headers: { 'content-type': 'image/png' } });
  assertEquals(await readAiImage(response), null);
});

Deno.test('Phản hồi rỗng / lỗi / không phải ảnh: trả null', async () => {
  assertEquals(await readAiImage(new Response('', { headers: { 'content-type': 'application/json' } })), null);
  assertEquals(await readAiImage(new Response(JSON.stringify({ success: false }), { headers: { 'content-type': 'application/json' } })), null);
  assertEquals(await readAiImage(new Response('<html>bad gateway</html>', { headers: { 'content-type': 'text/html' } })), null);
  assertEquals(await readAiImage(new Response(JSON.stringify({ result: { image: 'http://x/y.png' } }), {
    headers: { 'content-type': 'application/json' },
  })), null);
  assertMatch(B64, /^[A-Za-z0-9+/]+={0,2}$/);
});
