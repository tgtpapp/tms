import { assertEquals } from 'jsr:@std/assert@1';
import {
  eventResearchPrompt, researchWindow, validateGroundedEvents, researchGroundedEvents, writeEventPlans,
  type EventCandidate, type ServedRoute, type EventPlanInput,
} from '../../functions/_shared/event_marketing.ts';
import type { Provider } from '../../functions/_shared/doc_reader.ts';

const now = new Date('2026-12-10T04:00:00.000Z');
const routes: ServedRoute[] = [
  { id: 'route-1', name: 'Biên Hòa – Đà Lạt', provinces: ['Đồng Nai', 'Lâm Đồng'] },
  { id: 'route-2', name: 'Biên Hòa – TP.HCM', provinces: ['Đồng Nai', 'TP. Hồ Chí Minh'] },
];
const source = { title: 'Cổng thông tin tỉnh', url: 'https://example.gov.vn/su-kien' };
const candidate = (patch: Partial<EventCandidate> = {}): EventCandidate => ({
  title: 'Lễ hội hoa Đà Lạt',
  summary: 'Chương trình văn hóa và du lịch tại địa phương.',
  start_date: '2026-12-20',
  end_date: '2026-12-21',
  province: 'Lâm Đồng',
  venue: 'Đà Lạt',
  source_name: 'Cổng thông tin tỉnh',
  source_url: source.url,
  ...patch,
});

Deno.test('Cửa sổ nghiên cứu bắt đầu trước sự kiện 7 ngày và giới hạn 14 ngày', () => {
  assertEquals(researchWindow(now), { from: '2026-12-17', to: '2026-12-24' });
});

Deno.test('Cửa sổ nghiên cứu dùng ngày Việt Nam khi máy chủ đã sang ngày UTC mới', () => {
  assertEquals(researchWindow(new Date('2026-12-10T20:00:00.000Z')), { from: '2026-12-18', to: '2026-12-25' });
});

Deno.test('Prompt chỉ đưa địa bàn từ các tuyến đang phục vụ', () => {
  const prompt = eventResearchPrompt(routes, '2026-12-17', '2026-12-24');
  assertEquals(prompt.includes('Đồng Nai, Lâm Đồng, TP. Hồ Chí Minh'), true);
  assertEquals(/không suy đoán/i.test(prompt), true);
});

Deno.test('Chỉ nhận sự kiện có nguồn grounding, đúng tỉnh và đúng khoảng ngày', () => {
  const accepted = validateGroundedEvents([candidate()], [source], routes, now);
  assertEquals(accepted.length, 1);
  assertEquals(accepted[0].route_ids, ['route-1']);
  assertEquals(accepted[0].research_due_on, '2026-12-13');
});

Deno.test('Loại sự kiện ngoài tuyến, ngoài cửa sổ, URL không được grounding hoặc ngày sai', () => {
  const results = validateGroundedEvents([
    candidate({ province: 'Hà Nội' }),
    candidate({ start_date: '2026-12-16', end_date: '2026-12-16' }),
    candidate({ source_url: 'https://unknown.example/event' }),
    candidate({ start_date: '2026-02-30' }),
  ], [source], routes, now);
  assertEquals(results.length, 0);
});

Deno.test('Chuẩn hóa tên tỉnh có tiền tố và bí danh TP.HCM', () => {
  const route = [{ id: 'r', name: 'Biên Hòa – TP.HCM', provinces: ['TP. Hồ Chí Minh'] }];
  const results = validateGroundedEvents([candidate({ province: 'TP.HCM' })], [source], route, now);
  assertEquals(results.length, 1);
});

Deno.test('Gộp sự kiện trùng và sắp theo ngày', () => {
  const results = validateGroundedEvents([
    candidate({ title: 'Sự kiện B', start_date: '2026-12-22', end_date: '2026-12-22' }),
    candidate({ title: 'Sự kiện A', start_date: '2026-12-18', end_date: '2026-12-18' }),
    candidate({ title: 'Sự kiện A', start_date: '2026-12-18', end_date: '2026-12-18' }),
  ], [source], routes, now);
  assertEquals(results.map((x) => x.title), ['Sự kiện A', 'Sự kiện B']);
});

Deno.test('Grounded search: parse JSON and accept only URL from search grounding', async () => {
  const provider = { type: 'gemini', model: 'gemini-2.5-flash', name: 'Gemini test', keys: ['test-key'], free: true } as Provider & { free: boolean };
  const fakeFetch = async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    assertEquals(body.tools?.[0]?.google_search !== undefined, true);
    return new Response(JSON.stringify({ candidates: [{
      content: { parts: [{ text: JSON.stringify([candidate()]) }] },
      groundingMetadata: {
        webSearchQueries: ['lễ hội Lâm Đồng tháng 12'],
        groundingChunks: [{ web: { uri: source.url, title: source.title } }],
      },
    }] }), { status: 200 });
  };
  const result = await researchGroundedEvents([provider], routes, now, { fetchFn: fakeFetch });
  assertEquals(result?.events.length, 1);
  assertEquals(result?.queries, ['lễ hội Lâm Đồng tháng 12']);
});

Deno.test('Grounded search: không có nguồn web thì không trả sự kiện', async () => {
  const provider = { type: 'gemini', model: 'gemini-2.5-flash', keys: ['test-key'], free: true } as Provider & { free: boolean };
  const fakeFetch = async () => new Response(JSON.stringify({ candidates: [{
    content: { parts: [{ text: JSON.stringify([candidate()]) }] },
    groundingMetadata: { groundingChunks: [] },
  }] }), { status: 200 });
  const result = await researchGroundedEvents([provider], routes, now, { fetchFn: fakeFetch });
  assertEquals(result, null);
});

const eventPlanInput: EventPlanInput = { ...candidate(), route_names: ['Biên Hòa – Đà Lạt'] };
const validPlan = {
  demand_analysis: 'Sự kiện nằm trên địa bàn tuyến đang phục vụ, có thể tạo thêm nhu cầu tìm hiểu chuyến đi; hiện chưa có dữ liệu để ước tính lượng khách.',
  post_idea: 'Thông tin sự kiện địa phương và gợi ý khách chủ động xác nhận lịch xe trước chuyến đi.',
  post_draft: 'Nhà xe cập nhật sự kiện tại Lâm Đồng. Quý khách cần đi tuyến Biên Hòa – Đà Lạt vui lòng liên hệ để xác nhận lịch chạy và chỗ còn trống.',
  banner_brief: 'Banner giới thiệu sự kiện địa phương, làm rõ địa điểm và tuyến liên quan; giữ nguyên logo nhà xe.',
};

Deno.test('AI viết phân tích và bài đăng; provider lỗi thì chuyển AI tiếp theo', async () => {
  const providers: Provider[] = [
    { type: 'openai', model: 'model-a', name: 'AI A', keys: ['key-a'], base_url: 'https://ai.test/v1', free: true } as Provider & { free: boolean },
    { type: 'openai', model: 'model-b', name: 'AI B', keys: ['key-b'], base_url: 'https://ai.test/v1', free: true } as Provider & { free: boolean },
  ];
  const seen: string[] = [];
  const fakeFetch = async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    seen.push(body.model);
    if (body.model === 'model-a') return new Response('quota', { status: 429 });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify([validPlan]) } }] }), { status: 200 });
  };
  const result = await writeEventPlans(providers, 'Nhà xe', null, [eventPlanInput], { fetchFn: fakeFetch });
  assertEquals(result?.provider, 'AI B');
  assertEquals(result?.plans[0]?.post_draft, validPlan.post_draft);
  assertEquals(seen, ['model-a', 'model-b']);
});

Deno.test('AI marketing loại nội dung bịa số liệu hoặc thiếu hotline', async () => {
  const provider = { type: 'openai', model: 'model-a', keys: ['key-a'], base_url: 'https://ai.test/v1', free: true } as Provider & { free: boolean };
  const bad = { ...validPlan, post_draft: validPlan.post_draft + ' Giảm giá 50%.' };
  const fakeFetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify([bad]) } }] }), { status: 200 });
  const result = await writeEventPlans([provider], 'Nhà xe', null, [eventPlanInput], { fetchFn: fakeFetch });
  assertEquals(result, null);
});

Deno.test('Không gọi AI provider nếu không được đánh dấu free:true', async () => {
  const paidProvider: Provider = { type: 'gemini', model: 'gemini-2.5-flash', keys: ['key-paid'] };
  let calls = 0;
  const fakeFetch = async () => { calls++; return new Response('{}', { status: 200 }); };
  const search = await researchGroundedEvents([paidProvider], routes, now, { fetchFn: fakeFetch });
  const plan = await writeEventPlans([paidProvider], 'Nhà xe', null, [eventPlanInput], { fetchFn: fakeFetch });
  assertEquals(search, null);
  assertEquals(plan, null);
  assertEquals(calls, 0);
});

Deno.test('AI marketing: "auto" chỉ chạy trên model miễn phí đã được duyệt', async () => {
  const provider = { type: 'gemini', model: 'auto', keys: ['key-auto'], base_url: 'https://gemini.test/v1beta', free: true } as Provider & { free: boolean };
  const seen: string[] = [];
  const fakeFetch = async (url: string) => {
    const model = /\/models\/([^:]+):generateContent/.exec(url)?.[1] ?? '';
    seen.push(model);
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify([validPlan]) }] } }],
    }), { status: 200 });
  };
  const result = await writeEventPlans([provider], 'Nhà xe', null, [eventPlanInput], {
    fetchFn: fakeFetch,
    approvedModels: ['gemini-3.6-flash-lite'],
  });
  assertEquals(result?.provider, 'gemini:gemini-3.6-flash-lite');
  assertEquals(seen, ['gemini-3.6-flash-lite']);
});
