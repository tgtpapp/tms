import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ACCOUNT_ID = Deno.env.get('CLOUDFLARE_ACCOUNT_ID') ?? '';
const API_TOKEN = Deno.env.get('CLOUDFLARE_API_TOKEN') ?? Deno.env.get('CLOUDFLARE_AI_TOKEN') ?? '';
const MODEL = 'bria/rmbg-3.0';
const BUCKET = 'company-photos';
const MAX_BYTES = 12 * 1024 * 1024;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

const hits = new Map<string, number[]>();
function allow(uid: string) {
  const now = Date.now();
  const recent = (hits.get(uid) ?? []).filter((time) => now - time < 60_000);
  if (recent.length >= 3) { hits.set(uid, recent); return false; }
  recent.push(now);
  hits.set(uid, recent);
  return true;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ nhận POST.' });
  try {
    const authorization = req.headers.get('Authorization') ?? '';
    if (!authorization.startsWith('Bearer ')) return json(401, { error: 'Vui lòng đăng nhập.' });
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    const user = authData.user;
    if (authError || !user) return json(401, { error: 'Phiên đăng nhập không hợp lệ.' });
    const { data: permissions, error: permissionError } = await userClient.rpc('my_permissions');
    if (permissionError || !((permissions ?? []) as { permission_code?: string }[]).some((x) => x.permission_code === 'settings.edit')) {
      return json(403, { error: 'Bạn không có quyền xử lý ảnh nhà xe.' });
    }
    if (!allow(user.id)) return json(429, { error: 'Tối đa 3 ảnh/phút. Vui lòng chờ rồi thử lại.' });
    if (!ACCOUNT_ID || !API_TOKEN) return json(503, { error: 'Chưa cấu hình Cloudflare Workers AI.' });
    if (!SERVICE_KEY) return json(503, { error: 'Thiếu cấu hình dịch vụ lưu ảnh an toàn.' });

    const body = await req.json().catch(() => null) as { asset_id?: unknown } | null;
    const assetId = typeof body?.asset_id === 'string' ? body.asset_id : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(assetId)) {
      return json(400, { error: 'Mã ảnh không hợp lệ.' });
    }

    // RLS của người dùng phải cho phép nhìn thấy ảnh này trước khi service role được dùng.
    const { data: asset, error: assetError } = await userClient.from('company_photo_assets')
      .select('id,tenant_id,original_path,original_mime,original_size,processed_path')
      .eq('id', assetId).maybeSingle();
    if (assetError || !asset) return json(404, { error: 'Không tìm thấy ảnh hoặc ảnh không thuộc nhà xe của bạn.' });
    if (asset.original_size > MAX_BYTES) return json(413, { error: 'Ảnh vượt quá 12 MiB.' });

    const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: original, error: downloadError } = await admin.storage.from(BUCKET).download(asset.original_path);
    if (downloadError || !original) return json(404, { error: 'Không đọc được ảnh gốc.' });
    if (original.size > MAX_BYTES) return json(413, { error: 'Ảnh vượt quá 12 MiB.' });

    // Workers AI Bria RMBG nhận ảnh dưới dạng chuỗi base64 trong JSON,
    // sau đó trả URL PNG tạm thời (không trả trực tiếp bytes ảnh trong response).
    const imageBytes = new Uint8Array(await original.arrayBuffer());
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, input: { image: toBase64(imageBytes), preserve_alpha: true } }),
      signal: AbortSignal.timeout(90_000),
    });
    const payload = await response.json().catch(() => null) as {
      success?: boolean;
      result?: { image?: string };
      errors?: { message?: string }[];
      messages?: { message?: string }[];
      state?: string;
    } | null;
    if (!response.ok || !payload || typeof payload.result?.image !== 'string') {
      const detail = payload?.errors?.[0]?.message ?? payload?.messages?.[0]?.message;
      return json(response.status === 429 ? 429 : 502, {
        error: response.status === 429
          ? 'Cloudflare AI đã hết hạn mức hoặc đang giới hạn. Không phát sinh chuyển sang dịch vụ trả phí.'
          : `AI chưa xử lý được ảnh: ${(detail || response.statusText || 'Lỗi từ Cloudflare').slice(0, 220)}`,
      });
    }

    // Chỉ tải ảnh HTTPS từ miền Cloudflare do Workers AI trả về.
    let outputUrl: URL;
    try { outputUrl = new URL(payload.result.image); }
    catch { return json(502, { error: 'Cloudflare AI trả về địa chỉ ảnh không hợp lệ.' }); }
    const host = outputUrl.hostname.toLowerCase();
    if (outputUrl.protocol !== 'https:' ||
        !(host === 'cloudflare.com' || host.endsWith('.cloudflare.com') ||
          host === 'aig.cloudflare.com' || host.endsWith('.aig.cloudflare.com'))) {
      return json(502, { error: 'Địa chỉ ảnh kết quả không thuộc máy chủ Cloudflare được phép.' });
    }
    const imageResponse = await fetch(outputUrl, { signal: AbortSignal.timeout(60_000) });
    if (!imageResponse.ok) return json(502, { error: 'Không tải được PNG kết quả từ Cloudflare AI.' });
    const contentType = imageResponse.headers.get('Content-Type') ?? '';
    if (!contentType.toLowerCase().includes('image/png')) {
      return json(502, { error: 'Cloudflare AI không trả về ảnh PNG trong suốt hợp lệ.' });
    }
    const output = await imageResponse.arrayBuffer();
    if (!output.byteLength || output.byteLength > 25 * 1024 * 1024) {
      return json(502, { error: 'Ảnh AI trả về không hợp lệ hoặc vượt quá 25 MiB.' });
    }

    const processedPath = `${asset.tenant_id}/${asset.id}/processed-${Date.now()}.png`;
    const { error: uploadError } = await admin.storage.from(BUCKET).upload(processedPath, output, {
      contentType: 'image/png', upsert: false, cacheControl: '3600',
    });
    if (uploadError) return json(500, { error: 'Không lưu được ảnh AI; ảnh gốc vẫn an toàn.' });
    const { error: updateError } = await admin.from('company_photo_assets').update({
      processed_path: processedPath,
      processing_status: 'ready',
      processing_provider: 'Cloudflare Workers AI · Bria RMBG',
      processing_note: 'Đã tách nền bằng AI; ảnh gốc không thay đổi.',
    }).eq('id', asset.id).eq('tenant_id', asset.tenant_id);
    if (updateError) {
      await admin.storage.from(BUCKET).remove([processedPath]);
      return json(500, { error: 'Không cập nhật được trạng thái ảnh AI; ảnh gốc vẫn an toàn.' });
    }
    return json(200, { success: true, processed_path: processedPath, format: 'image/png', model: MODEL });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Không xử lý được ảnh.';
    return json(500, { error: message.slice(0, 240) });
  }
});
