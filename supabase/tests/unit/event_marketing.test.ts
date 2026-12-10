import { nextKey, type Provider } from './doc_reader.ts';
// AI Marketing: kiểm tra và xếp hạng sự kiện theo địa bàn tuyến xe.
// Không coi nội dung AI tự viết là nguồn xác thực: URL phải xuất hiện trong metadata nguồn tìm kiếm.
export interface ServedRoute {
  id: string;
  name: string;
  provinces: string[];
}
export interface GroundedSource {
  title: string;
  url: string;
}
export interface EventCandidate {
  title: string;
  summary: string;
  start_date: string;
  end_date: string | null;
  province: string;
  venue: string | null;
  source_name: string;
  source_url: string;
}
export interface MatchedEvent extends EventCandidate {
  route_ids: string[];
  route_names: string[];
  research_due_on: string;
}

const fold = (value: string): string => value.normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();

const dateOnly = (value: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value ? d : null;
};

export function researchWindow(now: Date, leadDays = 7, horizonDays = 14): { from: string; to: string } {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const from = new Date(day); from.setUTCDate(from.getUTCDate() + leadDays);
  const to = new Date(day); to.setUTCDate(to.getUTCDate() + horizonDays);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

export function eventResearchPrompt(routes: ServedRoute[], from: string, to: string): string {
  const regions = [...new Set(routes.flatMap((r) => r.provinces).map((x) => x.trim()).filter(Boolean))];
  return [
    'Tìm kiếm trên web các lễ hội, sự kiện công khai có lịch tổ chức xác nhận tại Việt Nam.',
    `Chỉ lấy sự kiện có ngày bắt đầu từ ${from} đến ${to} (bao gồm hai ngày).`,
    `Địa bàn cần quan tâm: ${regions.join(', ') || 'chưa xác định'}.`,
    'Ưu tiên nguồn chính thức: UBND, Sở Văn hóa/ Du lịch, ban tổ chức, cổng thông tin địa phương.',
    'Không suy đoán ngày, địa điểm hoặc quy mô. Không có nguồn xác minh thì bỏ sự kiện.',
    'Trả về JSON array, mỗi phần tử gồm: title, summary, start_date (YYYY-MM-DD), end_date (YYYY-MM-DD hoặc null), province, venue (hoặc null), source_name, source_url.',
    'Chỉ đưa sự kiện có ích cho nhu cầu đi lại của khách trên các tuyến đã cung cấp.',
    'CÁC TUYẾN VÀ ĐỊA BÀN NHÀ XE:',
    ...routes.map((r) => `- ${r.name}: ${r.provinces.join(', ')}`),
  ].join('\n');
}

/** Chỉ nhận sự kiện có URL https thực sự nằm trong danh sách grounding do công cụ tìm kiếm trả về. */
export function validateGroundedEvents(
  candidates: EventCandidate[],
  sources: GroundedSource[],
  routes: ServedRoute[],
  now: Date,
  leadDays = 7,
  horizonDays = 14,
): MatchedEvent[] {
  const window = researchWindow(now, leadDays, horizonDays);
  const allowedUrls = new Set(sources.map((s) => s.url).filter((u) => {
    try { return new URL(u).protocol === 'https:'; } catch { return false; }
  }));
  const normalizedRoutes = routes.map((r) => ({
    ...r,
    regions: new Set(r.provinces.map(fold).filter(Boolean)),
  }));
  const out: MatchedEvent[] = [];
  const seen = new Set<string>();

  for (const e of candidates) {
    const start = dateOnly(e.start_date);
    const end = e.end_date ? dateOnly(e.end_date) : start;
    if (!e.title?.trim() || !e.summary?.trim() || !e.province?.trim() || !e.source_name?.trim()) continue;
    if (!start || !end || end < start || e.start_date < window.from || e.start_date > window.to) continue;
    if (!allowedUrls.has(e.source_url)) continue;
    const province = fold(e.province);
    const matched = normalizedRoutes.filter((r) => r.regions.has(province));
    if (!matched.length) continue;
    const key = `${fold(e.title)}|${e.start_date}|${province}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const due = new Date(start); due.setUTCDate(due.getUTCDate() - leadDays);
    out.push({
      ...e,
      title: e.title.trim().slice(0, 180),
      summary: e.summary.trim().slice(0, 1200),
      province: e.province.trim(),
      venue: e.venue?.trim().slice(0, 180) || null,
      source_name: e.source_name.trim().slice(0, 160),
      route_ids: matched.map((r) => r.id),
      route_names: matched.map((r) => r.name),
      research_due_on: due.toISOString().slice(0, 10),
    });
  }
  return out.sort((a, b) => a.start_date.localeCompare(b.start_date) || a.province.localeCompare(b.province));
}


export interface EventResearchResult {
  events: MatchedEvent[];
  provider: string;
  queries: string[];
}

/** Gemini Google Search grounding: sự kiện chỉ được nhận nếu nguồn URL có trong groundingChunks. */
export async function researchGroundedEvents(
  providers: Provider[],
  routes: ServedRoute[],
  now: Date,
  opts: { fetchFn?: (input: string, init: RequestInit) => Promise<Response>; timeoutMs?: number } = {},
): Promise<EventResearchResult | null> {
  const fetchFn = opts.fetchFn ?? ((u, i) => fetch(u, i));
  const timeoutMs = opts.timeoutMs ?? 45_000;
  const window = researchWindow(now);
  const prompt = eventResearchPrompt(routes, window.from, window.to);
  const candidates = providers.filter((p) => p.type === 'gemini');
  for (const p of candidates) {
    const key = nextKey(p);
    const models: string[] = [];
    if (p.model !== 'auto') models.push(p.model);
    else {
      try {
        const mr = await fetchFn(`${(p.base_url ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '')}/models?pageSize=100`, {
          method: 'GET', headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(timeoutMs),
        });
        if (mr.ok) {
          const mj = await mr.json() as { models?: { name?: string; supportedGenerationMethods?: string[] }[] };
          for (const m of mj.models ?? []) {
            if (m.name && m.supportedGenerationMethods?.includes('generateContent') &&
                /gemini-(2\.5|2\.0)-flash/i.test(m.name)) models.push(m.name.replace(/^models\//, ''));
          }
        }
      } catch { /* chuyển provider tiếp theo */ }
    }
    for (const model of [...new Set(models)].slice(0, 3)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const base = (p.base_url ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
        const response = await fetchFn(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            tools: [{ google_search: {} }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 4096 },
          }),
        });
        if (!response.ok) continue;
        const payload = await response.json() as {
          candidates?: { content?: { parts?: { text?: string }[] }; groundingMetadata?: {
            webSearchQueries?: string[];
            groundingChunks?: { web?: { uri?: string; title?: string } }[];
          } }[];
        };
        const candidate = payload.candidates?.[0];
        const raw = (candidate?.content?.parts ?? []).map((x) => x.text ?? '').join('').trim();
        const grounding = candidate?.groundingMetadata;
        if (!raw || !grounding?.groundingChunks?.length) continue;
        const parsedText = raw.replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, '');
        const parsed = JSON.parse(parsedText) as EventCandidate[];
        if (!Array.isArray(parsed)) continue;
        const sources = grounding.groundingChunks.flatMap((x) => x.web?.uri ? [{ title: x.web.title ?? x.web.uri, url: x.web.uri }] : []);
        return {
          events: validateGroundedEvents(parsed, sources, routes, now),
          provider: p.name ?? `gemini:${model}`,
          queries: grounding.webSearchQueries ?? [],
        };
      } catch {
        // Hết lượt, timeout hoặc đầu ra không hợp lệ: thử model/provider kế tiếp.
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return null;
}


Deno.test('Grounded search: parse JSON and accept only URL from search grounding', async () => {
  const provider: Provider = { type: 'gemini', model: 'gemini-2.5-flash', name: 'Gemini test', keys: ['test-key'] };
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
  const provider: Provider = { type: 'gemini', model: 'gemini-2.5-flash', keys: ['test-key'] };
  const fakeFetch = async () => new Response(JSON.stringify({ candidates: [{
    content: { parts: [{ text: JSON.stringify([candidate()]) }] },
    groundingMetadata: { groundingChunks: [] },
  }] }), { status: 200 });
  const result = await researchGroundedEvents([provider], routes, now, { fetchFn: fakeFetch });
  assertEquals(result, null);
});
