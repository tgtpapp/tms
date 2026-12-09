// Edge Function: tạo ảnh banner bằng AI mỗi 24 giờ (nếu nhà xe bật), giữ 10 ảnh AI gần nhất, ghi nhật ký, có hạn mức tháng.
// - POST {action:'cron', secret}  → lịch trong DB (03:00 giờ VN). Chạy cho mọi nhà xe đang bật, bỏ qua nếu đã có ảnh trong 20 giờ.
// - POST {action:'manual'} + JWT  → nút "Tạo ảnh AI ngay" (cần settings.edit). Không bị giới hạn 20 giờ, vẫn tính vào hạn mức.
// Nhà cung cấp: đăng ký trong PROVIDERS khi đã chọn, lấy theo biến AI_IMAGE_PROVIDER. Chưa có nhà cung cấp thì KHÔNG tạo ảnh giả: ghi nhật ký lỗi.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { makeCloudflareProvider } from '../_shared/provider_cloudflare.ts';
import { aiToRetire, AI_PROMPT, budgetLeft, KEEP_AI, nextSlot, shouldRunCron, vnMonthStartIso } from '../_shared/banner_ai_logic.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const KHO = 'banner-kho';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
const db: SupabaseClient = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

export interface GenImage { bytes: Uint8Array; mime: 'image/webp' | 'image/png' | 'image/jpeg' }
export interface ImageProvider { name: string; generate(prompt: string): Promise<GenImage> }

// Đăng ký nhà cung cấp ở đây khi đã chọn (ví dụ: PROVIDERS.openai = {...}). Hiện chưa có nhà cung cấp nào.
const PROVIDERS: Record<string, ImageProvider> = {
  // Chỉ dùng khi AI_IMAGE_PROVIDER=cloudflare và đã đặt CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN (secret server)
  cloudflare: makeCloudflareProvider({
    accountId: Deno.env.get('CLOUDFLARE_ACCOUNT_ID') ?? '',
    token: Deno.env.get('CLOUDFLARE_API_TOKEN') ?? '',
  }),
};

function activeProvider(): { name: string; impl: ImageProvider | null } {
  const name = (Deno.env.get('AI_IMAGE_PROVIDER') ?? '').trim();
  return { name, impl: name && PROVIDERS[name] ? PROVIDERS[name] : null };
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function clip(s: string): string { return s.replace(/\s+/g, ' ').slice(0, 200); }

interface RunResult { status: 'ok' | 'skipped' | 'error'; reason?: string; slot?: number }

async function log(tenant: string, trigger: 'cron' | 'manual', r: RunResult, provider: string | null) {
  await db.from('banner_ai_log').insert({ tenant_id: tenant, run_by: trigger, status: r.status, slot: r.slot ?? null, provider, reason: r.reason ?? null });
}

async function usedThisMonth(tenant: string, now: Date): Promise<number> {
  const q = await db.from('banner_ai_log').select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenant).eq('status', 'ok').gte('created_at', vnMonthStartIso(now));
  return q.count ?? 0;
}

async function lastOkAt(tenant: string): Promise<Date | null> {
  const q = await db.from('banner_ai_log').select('created_at').eq('tenant_id', tenant).eq('status', 'ok')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  return q.data ? new Date((q.data as { created_at: string }).created_at) : null;
}

/** Chạy một lượt cho một nhà xe. Mọi kết quả (trừ bỏ qua lúc cron) đều ghi nhật ký. */
async function runTenant(tenant: string, trigger: 'cron' | 'manual'): Promise<RunResult> {
  const now = new Date();
  const st = await db.from('banner_settings').select('ai_enabled, ai_monthly_cap').eq('tenant_id', tenant).maybeSingle();
  const enabled = !!(st.data as { ai_enabled?: boolean } | null)?.ai_enabled;
  const cap = Number((st.data as { ai_monthly_cap?: number } | null)?.ai_monthly_cap ?? 30);
  const prov = activeProvider();

  if (!enabled) {
    if (trigger === 'manual') return { status: 'skipped', reason: 'Chưa bật tạo ảnh AI' };
    return { status: 'skipped' };
  }
  if (trigger === 'cron' && !shouldRunCron(await lastOkAt(tenant), now)) return { status: 'skipped' };

  const left = budgetLeft(cap, await usedThisMonth(tenant, now));
  if (left <= 0) {
    const r = { status: 'skipped', reason: `Đã đủ hạn mức ${cap} ảnh trong tháng` } as RunResult;
    await log(tenant, trigger, r, prov.name || null);
    return r;
  }
  if (!prov.impl) {
    const r = { status: 'error', reason: 'Chưa cấu hình nhà cung cấp AI (AI_IMAGE_PROVIDER)' } as RunResult;
    await log(tenant, trigger, r, prov.name || null);
    return r;
  }

  let img: GenImage;
  try {
    img = await prov.impl.generate(AI_PROMPT);
  } catch (e) {
    const r = { status: 'error', reason: clip(e instanceof Error ? e.message : 'Lỗi không rõ') } as RunResult;
    await log(tenant, trigger, r, prov.name);
    return r;
  }

  try {
    const top = await db.from('banner_kho').select('slot').eq('tenant_id', tenant).order('slot', { ascending: false }).limit(1).maybeSingle();
    const slot = nextSlot((top.data as { slot?: number } | null)?.slot);
    const ext = img.mime === 'image/png' ? 'png' : img.mime === 'image/jpeg' ? 'jpg' : 'webp';
    const path = `${tenant}/${slot}.${ext}`;
    const up = await db.storage.from(KHO).upload(path, img.bytes, { contentType: img.mime, upsert: false });
    if (up.error) throw up.error;
    const ins = await db.from('banner_kho').insert({ tenant_id: tenant, slot, storage_path: path, is_active: true, removed: false, source: 'ai' });
    if (ins.error) throw ins.error;

    let note: string | undefined;
    try {
      const rows = await db.from('banner_kho').select('slot, source, removed').eq('tenant_id', tenant).eq('source', 'ai');
      const gone = aiToRetire((rows.data ?? []) as { slot: number; source: string; removed: boolean }[], KEEP_AI);
      for (const g of gone) {
        const cur = await db.from('banner_kho').select('storage_path').eq('tenant_id', tenant).eq('slot', g).maybeSingle();
        const p = (cur.data as { storage_path: string | null } | null)?.storage_path;
        const upd = await db.from('banner_kho').update({ removed: true, is_active: false }).eq('tenant_id', tenant).eq('slot', g);
        if (upd.error) throw upd.error;
        if (p) await db.storage.from(KHO).remove([p]);
      }
    } catch (e) {
      note = `Ảnh đã tạo nhưng chưa dọn được ảnh AI cũ: ${clip(e instanceof Error ? e.message : 'lỗi')}`;
    }
    const r: RunResult = { status: 'ok', slot, reason: note };
    await log(tenant, trigger, r, prov.name);
    return r;
  } catch (e) {
    const r = { status: 'error', reason: clip(e instanceof Error ? e.message : 'Lưu ảnh thất bại') } as RunResult;
    await log(tenant, trigger, r, prov.name);
    return r;
  }
}

async function who(req: Request): Promise<{ tenant: string | null; canEdit: boolean } | null> {
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth) return null;
  const uc = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false, autoRefreshToken: false } });
  const u = await uc.auth.getUser();
  if (!u.data.user) return null;
  const t = await uc.rpc('my_tenant_id');
  const p = await uc.rpc('my_permissions');
  const codes = new Set(((p.data ?? []) as { permission_code: string }[]).map((x) => x.permission_code));
  return { tenant: (t.data as string | null) ?? null, canEdit: codes.has('settings.edit') };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ nhận POST' });
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    if (body.action === 'cron') {
      const cfg = await db.from('banner_ai_secret').select('cron_secret').eq('id', 1).maybeSingle();
      const secret = String((cfg.data as { cron_secret: string | null } | null)?.cron_secret ?? '');
      if (!secret || !safeEqual(String(body.secret ?? ''), secret)) return json(401, { error: 'Không có quyền' });
      const on = await db.from('banner_settings').select('tenant_id').eq('ai_enabled', true);
      let ran = 0, errors = 0;
      for (const t of (on.data ?? []) as { tenant_id: string }[]) {
        try {
          const r = await runTenant(t.tenant_id, 'cron');
          if (r.status !== 'skipped') ran++;
        } catch (e) {
          errors++;
          console.error('banner-ai cron', e instanceof Error ? e.message : 'lỗi');
        }
      }
      return json(200, { ok: true, tenants: (on.data ?? []).length, ran, errors });
    }

    if (body.action === 'manual') {
      const me = await who(req);
      if (!me) return json(401, { error: 'Cần đăng nhập' });
      if (!me.canEdit) return json(403, { error: 'Cần quyền cấu hình nhà xe' });
      if (!me.tenant) return json(400, { error: 'Không xác định được nhà xe' });
      const r = await runTenant(me.tenant, 'manual');
      return json(200, r);
    }

    return json(400, { error: 'Thao tác không hợp lệ' });
  } catch (e) {
    console.error('banner-ai', e instanceof Error ? e.message : 'lỗi');
    return json(500, { error: 'Lỗi máy chủ' });
  }
});
