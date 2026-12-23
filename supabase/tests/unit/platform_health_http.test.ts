import { assertEquals } from 'jsr:@std/assert@1';
import { platformJson } from '../../functions/_shared/platform_http.ts';

Deno.test('platform-health OPTIONS returns valid empty 204 with CORS headers', async () => {
  const response = platformJson(204, {});
  assertEquals(response.status, 204);
  assertEquals(await response.text(), '');
  assertEquals(response.headers.get('Access-Control-Allow-Methods'), 'POST, OPTIONS');
  assertEquals(response.headers.get('Access-Control-Allow-Origin'), '*');
});

Deno.test('platform-health JSON responses retain their body', async () => {
  const response = platformJson(200, { backend: 'unknown' });
  assertEquals(response.status, 200);
  assertEquals(await response.json(), { backend: 'unknown' });
  assertEquals(response.headers.get('Content-Type'), 'application/json; charset=utf-8');
});
