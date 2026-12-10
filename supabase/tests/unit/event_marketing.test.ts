import { assertEquals } from 'jsr:@std/assert@1';
import {
  eventResearchPrompt, researchWindow, validateGroundedEvents,
  type EventCandidate, type ServedRoute,
} from '../../functions/_shared/event_marketing.ts';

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

Deno.test('Prompt chỉ đưa địa bàn từ các tuyến đang phục vụ', () => {
  const prompt = eventResearchPrompt(routes, '2026-12-17', '2026-12-24');
  assertEquals(prompt.includes('Đồng Nai, Lâm Đồng, TP. Hồ Chí Minh'), true);
  assertEquals(prompt.includes('không suy đoán'), true);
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

Deno.test('Gộp sự kiện trùng và sắp theo ngày', () => {
  const results = validateGroundedEvents([
    candidate({ title: 'Sự kiện B', start_date: '2026-12-22', end_date: '2026-12-22' }),
    candidate({ title: 'Sự kiện A', start_date: '2026-12-18', end_date: '2026-12-18' }),
    candidate({ title: 'Sự kiện A', start_date: '2026-12-18', end_date: '2026-12-18' }),
  ], [source], routes, now);
  assertEquals(results.map((x) => x.title), ['Sự kiện A', 'Sự kiện B']);
});
