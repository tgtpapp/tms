// Edge Function: trả về một ảnh chủ đề AI dùng chung cho toàn bộ người dùng trong ngày Việt Nam.
// Chỉ lưu URL + metadata ảnh (không lưu tệp ảnh); CDN Wikimedia phục vụ nội dung ảnh.
// Gateway JWT tắt để hàm tự xác thực phiên người dùng trước khi truy cập cache.
// Không phát sinh dịch vụ trả phí: nguồn ảnh là Wikimedia Commons (miễn phí, có ghi nguồn).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { getVietnamDayKey } from '../_shared/daily_ai_banner.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

const THEMES = [
  { query: 'futuristic artificial intelligence data center blue server room', label: 'AI Infrastructure' },
  { query: 'artificial intelligence neural network visualization blue', label: 'AI Intelligence' },
  { query: 'robotics automation industrial technology blue', label: 'AI Automation' },
  { query: 'digital collaboration connected people technology network', label: 'AI Collaboration' },
  { query: 'futuristic command center control room technology', label: 'AI Command Center' },
  { query: 'humanoid robot artificial intelligence future technology', label: 'AI Workforce' },
  { query: 'abstract digital cyber security network blue technology', label: 'AI Operations' },
] as const;

/** Chỉ chấp nhận ảnh phục vụ từ miền wikimedia.org — khớp ràng buộc CHECK trong database. */
const WIKIMEDIA_IMAGE = /^https:\/\/[a-z0-9.-]+\.wikimedia\.org\//i;

function hash(value: string): number {
  let n = 2166136261;
  for (let i = 0; i < value.length; i++) { n ^= value.charCodeAt(i); n = Math.imul(n, 16777619); }
  return n >>> 0;
}

function clean(value?: string): string {
  return (value ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&#160;/g, ' ').trim().slice(0, 300);
}

async function chooseImage(day: string) {
  const theme = THEMES[hash(day) % THEMES.length];
  const params = new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: theme.query, gsrnamespace: '6',
    gsrlimit: '30', prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '2000',
    format: 'json',
  });
  const response = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'TMS-AI-Daily-Banner/1.0 (https://github.com/tgtpapp/tms)' },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`Wikimedia Commons HTTP ${response.status}`);
  const payload = await response.json() as {
    query?: { pages?: Record<string, { title?: string; imageinfo?: Array<{ thumburl?: string; url?: string; extmetadata?: Record<string, { value?: string }> }> }> };
  };
  const pages = Object.values(payload.query?.pages ?? {})
    .filter((x) => x.title && (x.imageinfo?.[0]?.thumburl || x.imageinfo?.[0]?.url))
    .filter((x) => WIKIMEDIA_IMAGE.test(x.imageinfo?.[0]?.thumburl ?? x.imageinfo?.[0]?.url ?? ''))
    .sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''));
  if (!pages.length) throw new Error('Wikimedia Commons chưa có ảnh phù hợp cho chủ đề hôm nay');
  const page = pages[hash(`${day}:${theme.label}`) % pages.length];
  const info = page.imageinfo?.[0];
  const title = page.title ?? 'Wikimedia Commons image';
  return {
    day,
    image_url: info?.thumburl ?? info?.url ?? '',
    page_url: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
    image_title: title,
    artist: clean(info?.extmetadata?.Artist?.value) || 'Wikimedia Commons contributor',
    license: clean(info?.extmetadata?.LicenseShortName?.value) || 'See file license',
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ nhận POST' });

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return json(401, { error: 'Cần đăng nhập để xem banner' });
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const user = await userClient.auth.getUser();
  if (user.error || !user.data.user) return json(401, { error: 'Phiên đăng nhập không hợp lệ' });

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const day = getVietnamDayKey();

  const cached = await admin.from('ai_daily_banner_cache')
    .select('day, image_url, page_url, image_title, artist, license, created_at')
    .eq('day', day).maybeSingle();
  if (cached.error) return json(503, { error: 'Chưa đọc được bộ nhớ banner dùng chung' });
  if (cached.data) return json(200, { image: cached.data });

  try {
    const selected = await chooseImage(day);
    if (!WIKIMEDIA_IMAGE.test(selected.image_url)) throw new Error('Ảnh không thuộc miền wikimedia.org');
    // Khóa ngày là duy nhất: nếu nhiều người cùng mở app, bản ghi đầu tiên thắng.
    const inserted = await admin.from('ai_daily_banner_cache').upsert(selected, { onConflict: 'day', ignoreDuplicates: true });
    if (inserted.error) throw new Error(inserted.error.message);
    // Dọn metadata ngày cũ; không lưu ảnh và không giữ lịch sử nặng.
    await admin.from('ai_daily_banner_cache').delete().lt('day', day);
    const result = await admin.from('ai_daily_banner_cache')
      .select('day, image_url, page_url, image_title, artist, license, created_at')
      .eq('day', day).single();
    if (result.error || !result.data) throw new Error(result.error?.message ?? 'Không đọc lại được banner đã chọn');
    return json(200, { image: result.data });
  } catch (error) {
    console.error('daily-ai-banner:', error instanceof Error ? error.message : 'unknown');
    return json(503, { error: 'Chưa tìm được ảnh hôm nay; giữ ảnh đang hiển thị và thử lại sau' });
  }
});
