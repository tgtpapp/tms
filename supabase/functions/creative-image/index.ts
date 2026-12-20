// Edge Function: tạo nền quảng cáo bằng Cloudflare Workers AI trong hạn mức miễn phí.
 // Không xử lý ảnh xe gốc: AI chỉ tạo BACKGROUND; Canvas ghép ảnh xe gốc lên trên.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { aiErrorDetail, readAiImage } from '../_shared/ai_image.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const ACCOUNT_ID = Deno.env.get('CLOUDFLARE_ACCOUNT_ID') ?? '';
// Support both secret names already used by TMS deployments; keep the token server-side.
const API_TOKEN = Deno.env.get('CLOUDFLARE_API_TOKEN') ?? Deno.env.get('CLOUDFLARE_AI_TOKEN') ?? '';
const MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

const WINDOW_MS = 60_000;
const MAX_PER_MINUTE = 3;
const hits = new Map<string, number[]>();
function allow(uid: string): boolean {
  const now = Date.now();
  const recent = (hits.get(uid) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_MINUTE) { hits.set(uid, recent); return false; }
  recent.push(now); hits.set(uid, recent);
  return true;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ nhận POST' });
  try {
    const auth = req.headers.get('Authorization') ?? '';
    if (!auth.startsWith('Bearer ')) return json(401, { error: 'Vui lòng đăng nhập.' });
    const client = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError || !userData.user) return json(401, { error: 'Phiên đăng nhập không hợp lệ.' });
    const { data: permissions, error: permissionError } = await client.rpc('my_permissions');
    if (permissionError) return json(403, { error: 'Không xác minh được quyền Creative Studio.' });
    const canEdit = ((permissions ?? []) as { permission_code?: string }[])
      .some((item) => item.permission_code === 'settings.edit');
    if (!canEdit) return json(403, { error: 'Chỉ người có quyền chỉnh sửa cài đặt nhà xe mới được tạo ảnh.' });
    if (!allow(userData.user.id)) return json(429, { error: 'Tối đa 3 lượt tạo ảnh/phút. Vui lòng chờ rồi thử lại.' });
    if (!ACCOUNT_ID || !API_TOKEN) return json(503, { error: 'Chưa cấu hình Cloudflare Workers AI. Cần quản trị viên cấu hình CLOUDFLARE_ACCOUNT_ID và CLOUDFLARE_API_TOKEN.' });

    const body = await req.json().catch(() => null) as { prompt?: unknown; aspect?: unknown } | null;
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 1600) : '';
    if (!prompt) return json(400, { error: 'Vui lòng nhập mô tả nền thiết kế.' });
    const aspectSizes: Record<string, [string, string]> = {
      '16:9': ['1024', '576'], '9:16': ['576', '1024'], '4:3': ['1024', '768'],
      '3:4': ['768', '1024'], '1:1': ['768', '768'],
    };
    const [width, height] = aspectSizes[String(body?.aspect)] ?? aspectSizes['16:9'];

    const form = new FormData();
    form.set('prompt', [
      'Create a premium professional advertising BACKGROUND PLATE only for a Vietnamese passenger transport company.',
      'Do not draw any bus, coach, car, vehicle, people, logo, brand name, license plate, letters, numbers, watermark or typography.',
      'Leave a clean visual area on the right for placing the real vehicle photo as a separate untouched layer.',
      'Leave negative space on the left for Vietnamese headline and route information.',
      'Elegant cinematic lighting, polished commercial art direction, realistic depth, clean composition.',
      'User art direction: ' + prompt,
    ].join(' '));
    form.set('width', width);
    form.set('height', height);

    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run/${MODEL}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_TOKEN}` },
      body: form,
      signal: AbortSignal.timeout(90_000),
    });
    // Workers AI có thể trả JSON (result.image base64/data URI) hoặc bytes ảnh trực tiếp.
    // Không tải URL ngoài do payload cung cấp để tránh SSRF; luôn chuẩn hoá base64 cho Canvas.
    const detail = response.ok ? null : aiErrorDetail(await response.clone().json().catch(() => null));
    const image = response.ok ? await readAiImage(response) : null;
    if (!image) {
      return json(response.status === 429 ? 429 : 502, {
        error: detail ? `Cloudflare AI: ${detail}` : 'Nhà cung cấp AI chưa tạo được ảnh. Ảnh xe gốc vẫn an toàn.',
      });
    }
    return json(200, { image, model: MODEL, composition: 'background-only' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Không tạo được ảnh nền.';
    return json(500, { error: message.slice(0, 240) });
  }
});
