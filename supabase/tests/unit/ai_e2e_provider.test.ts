import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { createWorkerAiFetch } from '../../functions/_shared/ai_e2e_provider.ts';

Deno.test('Worker E2E provider: mặc định không thay fetch thật', () => {
  assertEquals(createWorkerAiFetch(undefined, 'https://project.supabase.co'), fetch);
  assertEquals(createWorkerAiFetch('false', 'https://project.supabase.co'), fetch);
});

Deno.test('Worker E2E provider: từ chối mọi Supabase URL không phải local loopback/stack', async () => {
  for (const url of [
    'https://project.supabase.co',
    'http://project.supabase.co:8000',
    'http://host.docker.internal:8000',
    'http://kong:54321',
    'http://127.0.0.1:54322',
    'https://127.0.0.1:8000',
  ]) {
    await assertRejects(
      async () => createWorkerAiFetch('1', url),
      Error,
      'only the local Supabase stack is allowed',
    );
  }
});

Deno.test('Worker E2E provider: chấp nhận đúng hai dạng địa chỉ local của Supabase CLI', () => {
  assertEquals(typeof createWorkerAiFetch('1', 'http://kong:8000'), 'function');
  assertEquals(typeof createWorkerAiFetch('1', 'http://127.0.0.1:54321'), 'function');
});

Deno.test('Worker E2E provider: chỉ giả lập endpoint Gemini và phản hồi dựa trên prompt thực', async () => {
  const provider = createWorkerAiFetch('1', 'http://kong:8000');
  const response = await provider('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaLocalTestOnly0000000000' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: 'handoff-output-from-parent' }] },
      contents: [{ role: 'user', parts: [{ text: 'child-task-prompt' }] }],
    }),
  });
  assertEquals(response.status, 200);
  const body = await response.json();
  const reply = body.candidates[0].content.parts[0].text as string;
  assertEquals(reply.includes('handoff-output-from-parent'), true);
  assertEquals(reply.includes('child-task-prompt'), true);
  assertEquals(reply.startsWith('TMS_E2E_RESULT:'), true);
});

Deno.test('Worker E2E provider: từ chối đích đến khác Gemini hoặc payload thiếu', async () => {
  const provider = createWorkerAiFetch('1', 'http://127.0.0.1:54321');
  await assertRejects(
    () => provider('https://example.com/collect', { method: 'POST', body: '{}' }),
    Error,
    'unexpected outbound destination',
  );
  await assertRejects(
    () => provider('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
      method: 'POST',
      headers: { 'x-goog-api-key': 'test-key' },
      body: '{}',
    }),
    Error,
    'incomplete Gemini prompt',
  );
});
