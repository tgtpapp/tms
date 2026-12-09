import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base64ToBytes, cloudflareUrl, extractCfImage, makeCloudflareProvider } from '../../../supabase/functions/_shared/provider_cloudflare.ts';

const b64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64');

test('extractCfImage: đọc cả dạng REST (result.image) và dạng binding (image)', () => {
  assert.equal(extractCfImage({ result: { image: b64 }, success: true }), b64);
  assert.equal(extractCfImage({ image: b64 }), b64);
  assert.throws(() => extractCfImage({ result: {} }), /không trả ảnh/);
});

test('base64ToBytes: giải mã đúng byte JPEG', () => {
  assert.deepEqual([...base64ToBytes(b64)], [0xff, 0xd8, 0xff, 0xe0]);
});

test('cloudflareUrl: đúng đường dẫn model theo tài khoản', () => {
  assert.equal(
    cloudflareUrl('abc123'),
    'https://api.cloudflare.com/client/v4/accounts/abc123/ai/run/@cf/black-forest-labs/flux-1-schnell',
  );
});

test('generate: gửi Bearer token, trả ảnh thật; thiếu cấu hình thì không gọi mạng', async () => {
  let seen: { url: string; auth: string | null; body: string } | null = null;
  const fake = (async (url: string, init: RequestInit) => {
    seen = { url, auth: (init.headers as Record<string, string>).Authorization, body: String(init.body) };
    return new Response(JSON.stringify({ result: { image: b64 }, success: true }), { status: 200 });
  }) as typeof fetch;
  const p = makeCloudflareProvider({ accountId: 'acc', token: 'tok' }, fake);
  const img = await p.generate('thử');
  assert.equal(img.mime, 'image/jpeg');
  assert.deepEqual([...img.bytes], [0xff, 0xd8, 0xff, 0xe0]);
  assert.equal(seen!.auth, 'Bearer tok');
  assert.match(seen!.url, /\/accounts\/acc\/ai\/run\//);
  assert.equal(JSON.parse(seen!.body).prompt, 'thử');

  let called = false;
  const none = makeCloudflareProvider({ accountId: '', token: '' }, (async () => { called = true; return new Response('{}'); }) as typeof fetch);
  await assert.rejects(none.generate('x'), /Thiếu CLOUDFLARE/);
  assert.equal(called, false);
});

test('generate: lỗi HTTP được báo, không trả ảnh giả', async () => {
  const p = makeCloudflareProvider({ accountId: 'a', token: 't' }, (async () => new Response('no', { status: 403 })) as typeof fetch);
  await assert.rejects(p.generate('x'), /HTTP 403/);
});
