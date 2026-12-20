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

const fold = (value: string): string => {
  let v = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  v = v.replace(/^(tinh|thanh pho|tp)\s+/, '');
  if (['hcm', 'ho chi minh', 'sai gon', 'tp hcm'].includes(v)) return 'ho chi minh';
  return v;
};

const dateOnly = (value: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value ? d : null;
};

export function researchWindow(now: Date, leadDays = 7, horizonDays = 14): { from: string; to: string } {
  const vn = new Date(now.getTime() + 7 * 3600_000);
  const day = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()));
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
  opts: {
    fetchFn?: (input: string, init: RequestInit) => Promise<Response>;
    timeoutMs?: number;
    /** Model Gemini miễn phí đã được Super Admin duyệt; rỗng = chưa cấu hình registry. */
    approvedModels?: readonly string[];
  } = {},
): Promise<EventResearchResult | null> {
  const fetchFn = opts.fetchFn ?? ((u, i) => fetch(u, i));
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const approved = opts.approvedModels ?? [];
  const window = researchWindow(now);
  const prompt = eventResearchPrompt(routes, window.from, window.to);
  const candidates = providers.filter((p) => p.type === 'gemini' && (p as Provider & { free?: boolean }).free === true).slice(0, 2);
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
    const usable = approved.length ? models.filter((m) => approved.includes(m)) : models;
    for (const model of [...new Set(usable)].slice(0, 2)) {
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
          events: validateGroundedEvents(parsed, sources, routes, now).slice(0, 5),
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


export interface EventPlanInput extends EventCandidate {
  route_names: string[];
}
export interface EventPlan {
  demand_analysis: string;
  post_idea: string;
  post_draft: string;
  banner_brief: string;
}
export interface EventPlansResult {
  plans: EventPlan[];
  provider: string;
}


const digits = (value: string): string[] => [...value.matchAll(/\d{2,}/g)].map((m) => m[0]);

function validEventPlans(value: unknown, events: EventPlanInput[], company: string, hotline: string | null): EventPlan[] | null {
  if (!Array.isArray(value) || value.length !== events.length) return null;
  const allowed = new Set(digits(JSON.stringify({ events, company, hotline })));
  const out: EventPlan[] = [];
  for (const item of value as Record<string, unknown>[]) {
    const fields = ['demand_analysis', 'post_idea', 'post_draft', 'banner_brief'] as const;
    if (!fields.every((k) => typeof item[k] === 'string')) return null;
    const plan: EventPlan = {
      demand_analysis: String(item.demand_analysis).trim(),
      post_idea: String(item.post_idea).trim(),
      post_draft: String(item.post_draft).trim(),
      banner_brief: String(item.banner_brief).trim(),
    };
    if (plan.demand_analysis.length < 40 || plan.demand_analysis.length > 900 ||
        plan.post_idea.length < 20 || plan.post_idea.length > 500 ||
        plan.post_draft.length < 40 || plan.post_draft.length > 1200 ||
        plan.banner_brief.length < 20 || plan.banner_brief.length > 500) return null;
    const text = Object.values(plan).join(' ');
    if (/https?:\/\/|www\.|\S+@\S+|[#*]/i.test(text)) return null;
    if (digits(text).some((n) => !allowed.has(n))) return null;
    if (hotline && !plan.post_draft.includes(hotline)) return null;
    out.push(plan);
  }
  return out;
}

/** Tạo phân tích cơ hội + ý tưởng bài từ sự kiện đã có nguồn; thử lần lượt các AI đã cấu hình. */
export async function writeEventPlans(
  providers: Provider[],
  company: string,
  hotline: string | null,
  events: EventPlanInput[],
  opts: {
    fetchFn?: (input: string, init: RequestInit) => Promise<Response>;
    timeoutMs?: number;
    /** Model Gemini miễn phí đã được Super Admin duyệt; rỗng = chưa cấu hình registry. */
    approvedModels?: readonly string[];
  } = {},
): Promise<EventPlansResult | null> {
  if (!events.length) return { plans: [], provider: 'none' };
  const fetchFn = opts.fetchFn ?? ((u, i) => fetch(u, i));
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const approved = opts.approvedModels ?? [];
  const prompt = [
    'Bạn là chuyên gia marketing cho doanh nghiệp vận tải hành khách tại Việt Nam.',
    'Dựa CHỈ trên dữ liệu sự kiện đã được tìm kiếm và có nguồn dưới đây, hãy trả về JSON array có đúng số phần tử, theo đúng thứ tự.',
    'Mỗi phần tử gồm demand_analysis, post_idea, post_draft, banner_brief.',
    'Phân tích cơ hội đi lại theo tuyến liên quan, nhưng không dự báo số khách/doanh thu nếu không có dữ liệu.',
    'Bài đăng ngắn, rõ ràng, không tự thêm giá vé, giờ chạy, khuyến mãi, số điện thoại hoặc cam kết dịch vụ.',
    'Nếu có hotline thì phải đưa đúng hotline vào post_draft. Không chèn URL, email, hashtag hay markdown.',
    'banner_brief chỉ là mô tả ý tưởng bằng chữ; KHÔNG tạo ảnh.',
    'Không bịa ngày, địa điểm, số liệu. Không có thông tin thì nói rõ chưa có dữ liệu.',
    'Doanh nghiệp: ' + company,
    'Hotline: ' + (hotline || 'không có'),
    'Dữ liệu sự kiện: ' + JSON.stringify(events),
  ].join('\n');
  for (const p of providers.filter((x) => (x as Provider & { free?: boolean }).free === true).slice(0, 3)) {
    const key = nextKey(p);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    // Model Gemini thật sự được gọi ở lượt này ("auto" → model miễn phí đã duyệt).
    let model = p.model;
    try {
      let response: Response;
      if (p.type === 'gemini') {
        const base = (p.base_url ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
        // "auto": dùng model miễn phí đã duyệt đầu tiên; registry rỗng giữ mặc định cũ.
        model = p.model === 'auto'
          ? (approved[0] ?? 'gemini-2.5-flash')
          : (approved.length && !approved.includes(p.model) ? approved[0] : p.model);
        if (!model) continue;
        response = await fetchFn(base + '/models/' + encodeURIComponent(model) + ':generateContent', {
          method: 'POST', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.35, maxOutputTokens: 4096 } }),
        });
      } else if (p.type === 'claude') {
        const base = (p.base_url ?? 'https://api.anthropic.com/v1').replace(/\/$/, '');
        response = await fetchFn(base + '/messages', {
          method: 'POST', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: p.model, max_tokens: 4096, temperature: 0.35, messages: [{ role: 'user', content: prompt }] }),
        });
      } else {
        const base = (p.base_url ?? 'https://api.openai.com/v1').replace(/\/$/, '');
        response = await fetchFn(base + '/chat/completions', {
          method: 'POST', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          body: JSON.stringify({ model: p.model, temperature: 0.35, max_tokens: 4096, messages: [{ role: 'user', content: prompt }] }),
        });
      }
      if (!response.ok) continue;
      const payload = await response.json() as Record<string, any>;
      const raw = p.type === 'gemini'
        ? (payload?.candidates?.[0]?.content?.parts ?? []).map((x: { text?: string }) => x.text ?? '').join('')
        : p.type === 'claude'
          ? (payload?.content ?? []).map((x: { text?: string }) => x.text ?? '').join('')
          : String(payload?.choices?.[0]?.message?.content ?? '');
      const fence = String.fromCharCode(96).repeat(3);
      const jsonText = raw.trim()
        .replace(new RegExp('^' + fence + '(?:json)?\\s*', 'i'), '')
        .replace(new RegExp('\\s*' + fence + '$'), '');
      const plans = validEventPlans(JSON.parse(jsonText), events, company, hotline);
      // Ghi lại đúng model đã chạy (Gemini "auto" → model miễn phí thật sự được gọi).
      if (plans) return { plans, provider: p.name ?? (p.type === 'gemini' ? `gemini:${model}` : p.model) };
    } catch {
      // Hết lượt, timeout hoặc nội dung không đạt kiểm tra: chuyển AI kế tiếp.
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
