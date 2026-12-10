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
