// Kiểm thử AI soạn bài tuần Fanpage (không gọi AI thật): kiểm tra đầu ra, dự phòng, ngân sách thời gian.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { money } from '../../functions/_shared/fanpage.ts';
import { checkAiPost, postFacts, writeAiPost, type PostFacts } from '../../functions/_shared/fanpage_ai.ts';
import type { Provider } from '../../functions/_shared/doc_reader.ts';

const facts: PostFacts = {
  company: 'Thịnh Phát',
  routes: [{ name: 'Sài Gòn – Đà Lạt', price: 250000 }],
  times: [{ name: 'Sài Gòn – Đà Lạt', times: ['06:00', '14:30'] }],
  vehicleTypes: ['Xe 45 chỗ'],
  hotline: '0900000001',
};
const good = () => `Thịnh Phát chào quý khách!\nGiá vé Sài Gòn – Đà Lạt: ${money(250000)}.\nGiờ chạy: 06:00, 14:30.\nĐặt vé: 0900000001, nhắn tin để được tư vấn thêm.`;

Deno.test('Dữ liệu đưa cho AI: chỉ gồm giá, giờ, loại xe, hotline có trong app', () => {
  const t = postFacts(facts);
  assert(t.includes(money(250000)) && t.includes('06:00') && t.includes('Xe 45 chỗ') && t.includes('0900000001'));
  assert(!postFacts({ ...facts, hotline: null }).includes('Hotline'));
});

Deno.test('Kiểm đầu ra: bài đúng số liệu thật được nhận', () => {
  assertEquals(checkAiPost(good(), facts), null);
  assertEquals(checkAiPost(good().replace('**', ''), facts), null);
  assertEquals(checkAiPost(`**${good()}**`, facts), null);
});

Deno.test('Kiểm đầu ra: số bịa, thiếu hotline, link, markdown đều bị loại', () => {
  assert(checkAiPost(good().replace(money(250000), money(199000)), facts)?.startsWith('có số không có trong dữ liệu'));
  assertEquals(checkAiPost(good().replace('0900000001', '0900000002'), facts)?.startsWith('có số'), true);
  assertEquals(checkAiPost(good().replace('Đặt vé: 0900000001', 'Đặt vé ở đây'), facts), 'thiếu hotline');
  assertEquals(checkAiPost(good() + '\nxem https://example.com', facts), 'có đường link hoặc email');
  assertEquals(checkAiPost(good() + '\n# Tiêu đề', facts), 'còn ký hiệu markdown');
  assertEquals(checkAiPost('ngắn', facts), 'bài quá ngắn');
});

Deno.test('Kiểm đầu ra: không có hotline thì bài không được có số điện thoại', () => {
  const noHot = { ...facts, hotline: null };
  assertEquals(checkAiPost(good().replace('Đặt vé: 0900000001, nhắn tin để được tư vấn thêm.', 'Nhắn tin để được tư vấn thêm.'), noHot), null);
  assert(checkAiPost(good(), noHot)?.startsWith('có số không có trong dữ liệu'));
});

const provider = (name: string): Provider => ({ type: 'openai', model: name, keys: [`key-${name}`], name, base_url: 'https://ai.test/v1' });
function fakeFetch(answers: Record<string, string | 'error'>, seen: string[] = []) {
  return async (_url: string, init: RequestInit) => {
    const model = JSON.parse(String(init.body)).model as string;
    seen.push(model);
    const a = answers[model];
    if (!a || a === 'error') return new Response('{"error":"x"}', { status: 500 });
    return new Response(JSON.stringify({ choices: [{ message: { content: a } }] }), { status: 200 });
  };
}

Deno.test('Soạn bài: AI đầu sai số thì dùng AI kế tiếp', async () => {
  const seen: string[] = [];
  const bad = good().replace(money(250000), money(199000));
  const r = await writeAiPost([provider('a'), provider('b')], facts, 0, { fetchFn: fakeFetch({ a: bad, b: good() }, seen) });
  assertEquals(r?.provider, 'b');
  assertEquals(seen, ['a', 'b']);
});

Deno.test('Soạn bài: không AI nào đạt thì trả null (bên gọi dùng bài mẫu)', async () => {
  const r = await writeAiPost([provider('a'), provider('b')], facts, 1, { fetchFn: fakeFetch({ a: 'error', b: 'không phải bài' }) });
  assertEquals(r, null);
});

Deno.test('Soạn bài: hết ngân sách thời gian thì không gọi AI nào', async () => {
  const seen: string[] = [];
  let calls = 0;
  const now = () => (calls++ === 0 ? 0 : 10_000_000);
  const r = await writeAiPost([provider('a')], facts, 0, { fetchFn: fakeFetch({ a: good() }, seen), now, budgetMs: 50_000 });
  assertEquals(r, null);
  assertEquals(seen, []);
});

Deno.test('Soạn bài: Gemini chỉ dùng model miễn phí đã được duyệt', async () => {
  const seen: string[] = [];
  const gemini: Provider = { type: 'gemini', model: 'auto', keys: ['k'], base_url: 'https://g-approved.test' };
  const r = await writeAiPost([gemini], facts, 0, {
    approvedModels: ['gemini-3.6-flash-lite'],
    fetchFn: (async (u: string, init: RequestInit) => {
      if (u.includes('/models?')) {
        return new Response(JSON.stringify({ models: [
          { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.6-flash-lite', supportedGenerationMethods: ['generateContent'] },
        ] }), { status: 200 });
      }
      const model = /\/models\/([^:]+):generateContent/.exec(u)?.[1] ?? '';
      seen.push(model);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: good() }] } }] }), { status: 200 });
    }) as typeof fetch,
  });
  assertEquals(r?.provider, 'gemini:gemini-3.6-flash-lite');
  assertEquals(seen, ['gemini-3.6-flash-lite']);
});
