// Edge Function: Fanpage Facebook của nhà xe.
//   GET  ?hub.mode=subscribe&hub.verify_token=…   → Meta xác minh địa chỉ webhook (mã của nền tảng hoặc của một nhà xe)
//   GET  ?code=&state=                             → Meta chuyển về sau khi nhà xe cấp quyền → lưu danh sách Fanpage, quay lại app
//   POST (có X-Hub-Signature-256)                  → Meta gửi tin nhắn / bình luận mới (kiểm chữ ký bằng khóa của ứng dụng đã kết nối Fanpage)
//   POST {action: connect | pages | pick | disconnect | send_now | draft_week | send_direct} → nhân viên nhà xe (có phiên đăng nhập)
//   POST {action: app_status | app_save | app_clear}  → ứng dụng Meta riêng của nhà xe (cần quyền sửa cài đặt)
//   POST {action: cron, secret}                    → việc nền 5 phút/lần (gửi trả lời đã duyệt, đăng bài đến giờ, soạn bài tuần)
// Mã truy cập Fanpage chỉ đọc / ghi bằng service_role, không bao giờ trả về trình duyệt.
// Trả lời tự động chỉ cho: giá vé, hotline, địa chỉ (từ dữ liệu nhà xe) và câu mẫu đã duyệt. Còn lại vào hàng chờ.
// Bài tuần luôn vào hàng chờ duyệt; chỉ bài đã duyệt mới được đăng.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import {
  addressReply, bestQa, classify, fareReply, GRAPH, hotlineReply, parseWebhook, pickPhotos, postSlots, randomToken,
  safeEqual, validAppId, validAppSecret, verifySignature, weekKey, weeklyPostText, type InEvent, type QaRow, type RouteFare, type RouteTimes,
} from '../_shared/fanpage.ts';
import { driveCfg, readFile, unb64 } from '../_shared/file_store.ts';
import {
  parseProviders,
  ReaderError,
  restrictProvidersToApproved,
  type Provider,
} from '../_shared/doc_reader.ts';
import { loadApprovedFreeModels } from '../_shared/tenant_ai.ts';
import { writeAiPost, type PostFacts } from '../_shared/fanpage_ai.ts';
import { researchGroundedEvents, writeEventPlans, type ServedRoute } from '../_shared/event_marketing.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const APP_ID = Deno.env.get('FANPAGE_APP_ID') ?? '';
const APP_SECRET = Deno.env.get('FANPAGE_APP_SECRET') ?? '';
const VERIFY_TOKEN = Deno.env.get('FANPAGE_VERIFY_TOKEN') ?? '';
const REDIRECT_URI = Deno.env.get('FANPAGE_REDIRECT_URI') || `${SUPABASE_URL}/functions/v1/fanpage`;
// pages_manage_engagement: trả lời bình luận (cần App Review khi dùng cho Fanpage không thuộc app)
const OAUTH_SCOPES = 'pages_show_list,pages_messaging,pages_manage_metadata,pages_manage_posts,pages_read_engagement,pages_manage_engagement';
const STATE_TTL_MS = 15 * 60_000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-hub-signature-256',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

class FanError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

const db: SupabaseClient = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

// ------------------------------------------------------------------ gọi Facebook Graph
interface GraphOpts { method?: string; token?: string; params?: Record<string, string>; json?: unknown; body?: BodyInit }

/** Gọi Graph API. Lỗi trả ra không chứa mã truy cập. */
async function graph(path: string, o: GraphOpts = {}): Promise<Record<string, any>> {
  const u = new URL(GRAPH + path);
  for (const [k, v] of Object.entries(o.params ?? {})) u.searchParams.set(k, v);
  const headers: Record<string, string> = {};
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  let body = o.body;
  if (o.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(o.json); }
  const r = await fetch(u, { method: o.method ?? 'GET', headers, body, signal: AbortSignal.timeout(30_000) });
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  if (!r.ok || j.error) throw new FanError(502, String(j.error?.message ?? `Facebook trả lỗi ${r.status}`).slice(0, 300));
  return j;
}

interface Conn { page_id: string; page_name: string | null; page_token: string; app_id: string | null }

async function connOf(tenant: string): Promise<Conn | null> {
  const c = await db.from('fanpage_connections').select('page_id, page_name, page_token, app_id').eq('tenant_id', tenant).maybeSingle();
  return (c.data as Conn | null) ?? null;
}

// ------------------------------------------------------------------ ứng dụng Meta (của nền tảng hoặc riêng từng nhà xe)
interface OwnApp { app_id: string; app_secret: string; verify_token: string }
interface AppCred { app_id: string; secret: string; source: 'rieng' | 'nen_tang' }

async function ownApp(tenant: string): Promise<OwnApp | null> {
  const r = await db.from('fanpage_apps').select('app_id, app_secret, verify_token').eq('tenant_id', tenant).maybeSingle();
  return (r.data as OwnApp | null) ?? null;
}

/** Ứng dụng dùng để kết nối Fanpage của nhà xe: ứng dụng riêng nếu có, không thì ứng dụng của nền tảng. */
async function appFor(tenant: string): Promise<AppCred | null> {
  const own = await ownApp(tenant);
  if (own) return { app_id: own.app_id, secret: own.app_secret, source: 'rieng' };
  if (APP_ID && APP_SECRET) return { app_id: APP_ID, secret: APP_SECRET, source: 'nen_tang' };
  return null;
}

/** App Secret của một ứng dụng. Ứng dụng riêng chỉ đọc được khi thuộc đúng nhà xe đó. */
async function secretOfApp(appId: string, tenant: string): Promise<string | null> {
  if (APP_ID && appId === APP_ID) return APP_SECRET || null;
  const r = await db.from('fanpage_apps').select('app_secret').eq('tenant_id', tenant).eq('app_id', appId).maybeSingle();
  return (r.data as { app_secret: string } | null)?.app_secret ?? null;
}

/** Mã xác minh webhook: của nền tảng, hoặc của một nhà xe đã cấu hình ứng dụng riêng. */
async function verifyTokenOk(token: string): Promise<boolean> {
  if (!token) return false;
  if (VERIFY_TOKEN && safeEqual(token, VERIFY_TOKEN)) return true;
  const r = await db.from('fanpage_apps').select('tenant_id').eq('verify_token', token).maybeSingle();
  return r.data !== null;
}

async function audit(tenant: string, actor: string | null, action: string, name: string | null) {
  await db.from('audit_logs').insert({ tenant_id: tenant, actor_id: actor, action, entity: 'fanpage_connections',
    entity_id: tenant, detail: { page_name: name } });
}

// ------------------------------------------------------------------ người dùng nhà xe
interface Me { userId: string; tenant: string | null; canView: boolean; canEdit: boolean }

async function who(req: Request): Promise<Me | null> {
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth) return null;
  const uc = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false, autoRefreshToken: false } });
  const u = await uc.auth.getUser();
  if (!u.data.user) return null;
  const t = await uc.rpc('my_tenant_id');
  const p = await uc.rpc('my_permissions');
  const codes = new Set(((p.data ?? []) as { permission_code: string }[]).map((x) => x.permission_code));
  return { userId: u.data.user.id, tenant: (t.data as string | null) ?? null, canView: codes.has('settings.view'), canEdit: codes.has('settings.edit') };
}

async function connect(me: Me, returnUrl: string) {
  const cred = await appFor(me.tenant!);
  if (!cred) throw new FanError(503, 'Chưa có ứng dụng Meta cho nhà xe. Nhập App ID và App Secret ở mục Ứng dụng Meta.');
  const state = randomToken();
  const ins = await db.from('fanpage_oauth_states').insert({ state, tenant_id: me.tenant, user_id: me.userId, return_url: returnUrl, app_id: cred.app_id });
  if (ins.error) throw new FanError(400, 'Địa chỉ quay lại không hợp lệ (phải bắt đầu bằng https://)');
  const u = new URL('https://www.facebook.com/v21.0/dialog/oauth');
  u.searchParams.set('client_id', cred.app_id);
  u.searchParams.set('redirect_uri', REDIRECT_URI);
  u.searchParams.set('state', state);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', OAUTH_SCOPES);
  return { url: u.toString() };
}

async function stateFor(me: Me, state: string) {
  const s = await db.from('fanpage_oauth_states').select('user_id, tenant_id, pages, created_at, app_id').eq('state', state).maybeSingle();
  const row = s.data as { user_id: string; tenant_id: string; pages: { id: string; name: string; token: string }[] | null; created_at: string; app_id: string | null } | null;
  if (!row || row.user_id !== me.userId || row.tenant_id !== me.tenant) throw new FanError(404, 'Phiên kết nối không còn hiệu lực');
  if (Date.now() - new Date(row.created_at).getTime() > STATE_TTL_MS) {
    await db.from('fanpage_oauth_states').delete().eq('state', state);
    throw new FanError(410, 'Phiên kết nối đã hết hạn, bấm Kết nối lại');
  }
  return row;
}

async function pagesOf(me: Me, state: string) {
  const row = await stateFor(me, state);
  return (row.pages ?? []).map((p) => ({ id: p.id, name: p.name }));
}

async function pick(me: Me, state: string, pageId: string) {
  const row = await stateFor(me, state);
  const page = (row.pages ?? []).find((p) => p.id === pageId);
  if (!page) throw new FanError(404, 'Không tìm thấy Fanpage đã chọn');
  // 1) đăng ký nhận tin nhắn và bình luận của Fanpage này
  await graph(`/${page.id}/subscribed_apps`, { method: 'POST', token: page.token, params: { subscribed_fields: 'messages,feed' } });
  // 2) lưu kết nối (mỗi nhà xe một Fanpage; mỗi Fanpage chỉ thuộc một nhà xe)
  const up = await db.from('fanpage_connections').upsert({
    tenant_id: me.tenant, page_id: page.id, page_name: page.name, page_token: page.token,
    app_id: row.app_id, connected_by: me.userId, connected_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id' });
  if (up.error) throw new FanError(409, 'Fanpage này đã kết nối với nhà xe khác');
  await db.from('fanpage_oauth_states').delete().eq('state', state);
  await audit(me.tenant!, me.userId, 'fanpage_connect', page.name);
  return { ok: true, page_name: page.name };
}

async function disconnect(me: Me) {
  const c = await connOf(me.tenant!);
  if (!c) return { ok: true };
  // Bỏ đăng ký nhận sự kiện (không để máy chủ vẫn nhận tin sau khi ngắt); lỗi ở đây không chặn việc ngắt
  await graph(`/${c.page_id}/subscribed_apps`, { method: 'DELETE', token: c.page_token }).catch(() => undefined);
  await db.from('fanpage_connections').delete().eq('tenant_id', me.tenant!);
  await audit(me.tenant!, me.userId, 'fanpage_disconnect', c.page_name);
  return { ok: true };
}

/** Meta chuyển trình duyệt về đây sau khi nhà xe cấp quyền: lưu danh sách Fanpage rồi quay lại app. */
async function oauthCallback(url: URL): Promise<Response> {
  const state = url.searchParams.get('state') ?? '';
  const s = state
    ? ((await db.from('fanpage_oauth_states').select('state, return_url, created_at, app_id, tenant_id').eq('state', state).maybeSingle()).data as
      { state: string; return_url: string; created_at: string; app_id: string | null; tenant_id: string } | null)
    : null;
  if (!s) return new Response('Phiên kết nối không còn hiệu lực. Quay lại app và bấm Kết nối lại.', { status: 400 });
  const back = (q: string) => Response.redirect(`${s.return_url}${s.return_url.includes('?') ? '&' : '?'}${q}`, 302);
  if (Date.now() - new Date(s.created_at).getTime() > STATE_TTL_MS) {
    await db.from('fanpage_oauth_states').delete().eq('state', state);
    return back('fanpage=het_han');
  }
  const code = url.searchParams.get('code');
  if (url.searchParams.get('error') || !code) {
    await db.from('fanpage_oauth_states').delete().eq('state', state);
    return back('fanpage=huy');
  }
  try {
    const appId = s.app_id ?? APP_ID;
    const secret = await secretOfApp(appId, s.tenant_id);
    if (!secret) throw new FanError(503, 'Thiếu App Secret của ứng dụng Meta');
    const short = await graph('/oauth/access_token', { params: { client_id: appId, client_secret: secret, redirect_uri: REDIRECT_URI, code } });
    const long = await graph('/oauth/access_token', {
      params: { grant_type: 'fb_exchange_token', client_id: appId, client_secret: secret, fb_exchange_token: String(short.access_token) },
    });
    const accts = await graph('/me/accounts', { token: String(long.access_token), params: { fields: 'id,name,access_token', limit: '100' } });
    const pages = ((accts.data ?? []) as { id: string; name: string; access_token: string }[])
      .map((p) => ({ id: String(p.id), name: String(p.name ?? ''), token: String(p.access_token) }));
    if (pages.length === 0) {
      await db.from('fanpage_oauth_states').delete().eq('state', state);
      return back('fanpage=khong_co_trang');
    }
    await db.from('fanpage_oauth_states').update({ pages }).eq('state', state);
    return back(`fanpage=chon&fanpage_state=${encodeURIComponent(state)}`);
  } catch (e) {
    console.error('fanpage callback', e instanceof Error ? e.message : 'lỗi');
    return back('fanpage=loi');
  }
}

// ------------------------------------------------------------------ dữ liệu nhà xe (đọc để trả lời / soạn bài)
const vnYmd = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

async function tenantInfo(tenant: string) {
  const [t, s] = await Promise.all([
    db.from('tenants').select('name, legal_name, address, phone').eq('id', tenant).maybeSingle(),
    db.from('tenant_settings').select('value').eq('tenant_id', tenant).eq('key', 'cong_ty.hotline').maybeSingle(),
  ]);
  const x = (t.data ?? {}) as { name?: string; legal_name?: string | null; address?: string | null; phone?: string | null };
  const hot = String(s.data?.value ?? '').trim() || String(x.phone ?? '').trim();
  return { name: x.legal_name || x.name || '', address: x.address ? String(x.address) : null, hotline: hot || null };
}

/** Tuyến đang chạy có giá nguyên tuyến áp dụng hôm nay. */
async function loadFares(tenant: string): Promise<RouteFare[]> {
  const today = vnYmd(new Date());
  const [r, f] = await Promise.all([
    db.from('routes').select('id, name, code').eq('tenant_id', tenant).eq('is_active', true).order('code'),
    db.from('route_fares').select('route_id, price, effective_from').eq('tenant_id', tenant).is('from_stop_id', null)
      .lte('effective_from', today).order('effective_from', { ascending: false }),
  ]);
  const price = new Map<string, number>();
  for (const x of (f.data ?? []) as { route_id: string; price: number | null }[]) {
    if (!price.has(x.route_id) && x.price != null) price.set(x.route_id, Number(x.price));
  }
  return ((r.data ?? []) as { id: string; name: string }[])
    .filter((x) => price.has(x.id))
    .map((x) => ({ name: x.name, price: price.get(x.id)! }));
}

/** Giờ chạy đang hiệu lực hôm nay, nhóm theo tuyến (giờ đi trước). */
async function loadTimes(tenant: string): Promise<RouteTimes[]> {
  const today = vnYmd(new Date());
  const [r, s] = await Promise.all([
    db.from('routes').select('id, name').eq('tenant_id', tenant).eq('is_active', true),
    db.from('schedules').select('route_id, depart_time, valid_from, valid_to').eq('tenant_id', tenant)
      .eq('is_active', true).lte('valid_from', today).eq('direction', 'di').order('depart_time'),
  ]);
  const names = new Map(((r.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
  const byRoute = new Map<string, string[]>();
  for (const x of (s.data ?? []) as { route_id: string; depart_time: string; valid_to: string | null }[]) {
    if (!names.has(x.route_id) || (x.valid_to && x.valid_to < today)) continue;
    const t = String(x.depart_time).slice(0, 5);
    const list = byRoute.get(x.route_id) ?? [];
    if (!list.includes(t)) list.push(t);
    byRoute.set(x.route_id, list);
  }
  return [...byRoute].map(([id, times]) => ({ name: names.get(id)!, times }));
}

/** Loại xe của các xe đang hoạt động (không ghi biển số). */
async function loadVehicleTypes(tenant: string): Promise<string[]> {
  const v = await db.from('vehicles').select('vehicle_type_id').eq('tenant_id', tenant).eq('is_active', true);
  const ids = [...new Set(((v.data ?? []) as { vehicle_type_id: string }[]).map((x) => x.vehicle_type_id))];
  if (ids.length === 0) return [];
  const t = await db.from('vehicle_types').select('name').eq('tenant_id', tenant).in('id', ids).order('name');
  return ((t.data ?? []) as { name: string }[]).map((x) => x.name);
}

// ------------------------------------------------------------------ trả lời khách
/** Gửi các trả lời đã được xếp hàng (tự động hoặc nhân viên đã duyệt). */
async function sendPending(tenant: string): Promise<{ sent: number; failed: number }> {
  const c = await connOf(tenant);
  if (!c) return { sent: 0, failed: 0 };
  const rows = await db.from('fanpage_inbox').select('id, channel, ext_id, thread_id, reply').eq('tenant_id', tenant)
    .in('state', ['cho_gui', 'tu_dong_tra']).not('reply', 'is', null).order('received_at').limit(50);
  let sent = 0;
  let failed = 0;
  for (const r of (rows.data ?? []) as { id: string; channel: string; ext_id: string; thread_id: string | null; reply: string }[]) {
    try {
      if (r.channel === 'tin_nhan') {
        if (!r.thread_id) throw new FanError(400, 'Thiếu người nhận tin');
        await graph('/me/messages', { method: 'POST', token: c.page_token,
          json: { recipient: { id: r.thread_id }, messaging_type: 'RESPONSE', message: { text: r.reply } } });
      } else {
        await graph(`/${r.ext_id}/comments`, { method: 'POST', token: c.page_token, json: { message: r.reply } });
      }
      await db.from('fanpage_inbox').update({ state: 'da_tra', replied_at: new Date().toISOString(), reply_error: null })
        .eq('tenant_id', tenant).eq('id', r.id);
      sent++;
    } catch (e) {
      failed++;
      await db.from('fanpage_inbox').update({ state: 'loi', reply_error: (e instanceof Error ? e.message : 'Lỗi không rõ').slice(0, 500) })
        .eq('tenant_id', tenant).eq('id', r.id);
    }
  }
  return { sent, failed };
}

/** Gửi trực tiếp một tin nhắn Messenger tới khách (PSID) — dùng cho tab Messenger Fanpage khi tin không nằm trong hộp thư. */
async function sendDirect(me: Me, recipientId: string, text: string) {
  const c = await connOf(me.tenant!);
  if (!c) throw new FanError(400, 'Fanpage chưa kết nối');
  const rid = String(recipientId ?? '').trim();
  const msg = String(text ?? '').trim();
  if (!rid || rid.length > 200) throw new FanError(400, 'Thiếu mã khách (PSID)');
  if (!msg || msg.length > 2000) throw new FanError(400, 'Nội dung trả lời phải từ 1 đến 2000 ký tự');
  await graph('/me/messages', { method: 'POST', token: c.page_token,
    json: { recipient: { id: rid }, messaging_type: 'RESPONSE', message: { text: msg } } });
  await audit(me.tenant!, me.userId, 'fanpage_send_direct', c.page_name);
  return { ok: true };
}

/** Nhận tin mới: lưu (chống nhận trùng), trả tự động nếu đủ điều kiện, còn lại vào hàng chờ. */
async function ingest(tenant: string, events: InEvent[]) {
  const info = await tenantInfo(tenant);
  const bank = ((await db.from('fanpage_qa').select('id, question, answer, hits').eq('tenant_id', tenant).eq('status', 'da_duyet')).data ?? []) as
    (QaRow & { hits: number })[];
  let fares: RouteFare[] | null = null;
  let stored = 0;
  for (const ev of events) {
    const ins = await db.from('fanpage_inbox').upsert({
      tenant_id: tenant, channel: ev.channel, ext_id: ev.ext_id, thread_id: ev.thread_id,
      sender_name: ev.sender_name, message: ev.text,
    }, { onConflict: 'tenant_id,ext_id', ignoreDuplicates: true }).select('id');
    const id = (ins.data as { id: string }[] | null)?.[0]?.id;
    if (ins.error || !id) continue;               // trùng (Meta gửi lại) hoặc lỗi: bỏ qua
    stored++;

    const hit = bestQa(ev.text, bank);
    let reply: string | null = null;
    if (hit) {
      reply = hit.answer;
    } else {
      const intent = classify(ev.text);
      if (intent === 'gia_ve') { fares ??= await loadFares(tenant); reply = fareReply(fares, info.hotline); }
      else if (intent === 'hotline') reply = hotlineReply(info.hotline);
      else if (intent === 'dia_chi') reply = addressReply(info.name, info.address);
    }
    if (reply) {
      await db.from('fanpage_inbox').update({ state: 'tu_dong_tra', reply, qa_id: hit?.id ?? null })
        .eq('tenant_id', tenant).eq('id', id);
      if (hit) await db.from('fanpage_qa').update({ hits: hit.hits + 1 }).eq('tenant_id', tenant).eq('id', hit.id);
    }
  }
  if (stored > 0) await sendPending(tenant);
}

// ------------------------------------------------------------------ đăng bài
async function uploadPhoto(tenant: string, c: Conn, name: string): Promise<string> {
  const row = await db.from('file_store').select('name, drive_id, mime').eq('tenant_id', tenant).eq('name', name).maybeSingle();
  if (!row.data) throw new FanError(404, 'Thiếu ảnh xe trong app');
  const cfg = await driveCfg(db, tenant);
  const f = await readFile(db, cfg, row.data as { name: string; drive_id: string | null; mime: string | null });
  const form = new FormData();
  form.append('source', new Blob([new Uint8Array(unb64(f.data))], { type: f.mime || 'image/jpeg' }), 'anh.jpg');
  form.append('published', 'false');
  const j = await graph(`/${c.page_id}/photos`, { method: 'POST', token: c.page_token, body: form });
  return String(j.id);
}

/** Đăng các bài đã duyệt đến giờ (tối đa 3 bài mỗi lần). */
async function publishDue(tenant: string): Promise<{ published: number; failed: number }> {
  const c = await connOf(tenant);
  if (!c) return { published: 0, failed: 0 };
  const due = await db.from('fanpage_posts').select('id, content, photos').eq('tenant_id', tenant).eq('status', 'da_duyet')
    .lte('scheduled_for', new Date().toISOString()).order('scheduled_for').limit(3);
  let published = 0;
  let failed = 0;
  for (const p of (due.data ?? []) as { id: string; content: string; photos: string[] | null }[]) {
    try {
      const ids: string[] = [];
      for (const name of p.photos ?? []) ids.push(await uploadPhoto(tenant, c, name));
      const body = new URLSearchParams();
      body.set('message', p.content);
      ids.forEach((id, i) => body.set(`attached_media[${i}]`, JSON.stringify({ media_fbid: id })));
      const j = await graph(`/${c.page_id}/feed`, { method: 'POST', token: c.page_token, body });
      await db.from('fanpage_posts').update({ status: 'da_dang', fb_post_id: String(j.id ?? ''), published_at: new Date().toISOString(), error: null })
        .eq('tenant_id', tenant).eq('id', p.id);
      published++;
    } catch (e) {
      failed++;
      await db.from('fanpage_posts').update({ status: 'loi', error: (e instanceof Error ? e.message : 'Lỗi không rõ').slice(0, 500) })
        .eq('tenant_id', tenant).eq('id', p.id);
    }
  }
  return { published, failed };
}

/** Model Gemini miễn phí đã được Super Admin duyệt; lỗi/không có ⇒ [] (giữ nguyên cấu hình AI_PROVIDERS). */
async function approvedAiModels(): Promise<string[]> {
  return await loadApprovedFreeModels(
    SERVICE_KEY,
    'gemini',
    'text',
    async (provider, capability) =>
      await db.rpc('svc_platform_ai_approved_models', {
        p_provider: provider,
        p_capability: capability,
      }),
  );
}

/**
 * Cấu hình AI dùng chung với AI đọc giấy tờ (secret AI_PROVIDERS). Sai cấu hình thì coi như chưa có AI.
 * Có danh sách model miễn phí đã duyệt thì chỉ dùng các model đó (không tự khám phá model có thể tính phí).
 */
async function aiContext(): Promise<{ providers: Provider[]; approvedModels: string[] }> {
  let providers: Provider[] = [];
  try {
    providers = parseProviders(Deno.env.get('AI_PROVIDERS'));
  } catch (e) {
    if (!(e instanceof ReaderError)) throw e;
    console.error('fanpage: AI_PROVIDERS sai cấu hình');
    return { providers: [], approvedModels: [] };
  }
  if (!providers.length) return { providers: [], approvedModels: [] };
  const approvedModels = await approvedAiModels();
  return { providers: restrictProvidersToApproved(providers, approvedModels), approvedModels };
}

/** Soạn 2 bài cho tuần hiện tại (thứ Tư, thứ Bảy) từ giá vé thật. Bài vào hàng chờ duyệt. */
async function draftWeek(tenant: string, now = new Date()): Promise<{ made: number; reason?: string }> {
  const wk = weekKey(now);
  const exist = await db.from('fanpage_posts').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant).eq('week_key', wk);
  if ((exist.count ?? 0) > 0) return { made: 0, reason: 'Tuần này đã có bài soạn' };
  const slots = postSlots(now).filter((d) => d.getTime() > now.getTime());
  if (slots.length === 0) return { made: 0, reason: 'Đã hết thời gian của tuần này' };
  const info = await tenantInfo(tenant);
  const routes = await loadFares(tenant);
  const times = await loadTimes(tenant);
  const vehicleTypes = await loadVehicleTypes(tenant);
  // Ảnh xe đang hoạt động lưu trong app (tên: <mã nhà xe>/anh_xe/<mã xe>.jpg)
  const vs = await db.from('vehicles').select('id').eq('tenant_id', tenant).eq('is_active', true);
  const vnames = ((vs.data ?? []) as { id: string }[]).map((v) => `${tenant}/anh_xe/${v.id}.jpg`);
  const lib = vnames.length === 0 ? [] : (((await db.from('file_store').select('name').eq('tenant_id', tenant).in('name', vnames)).data ?? []) as { name: string }[])
    .map((x) => x.name);
  if (routes.length === 0) return { made: 0, reason: 'Chưa có tuyến nào có giá vé áp dụng để soạn bài' };
  const facts: PostFacts = { company: info.name, routes, times, vehicleTypes, hotline: info.hotline };
  const { providers, approvedModels } = await aiContext();
  const rows: Record<string, unknown>[] = [];
  const used: string[] = [];
  for (let i = 0; i < slots.length; i++) {
    // AI viết từ dữ liệu thật; không đạt (sai số, thiếu hotline, hết AI) thì dùng bài mẫu cố định
    const ai = providers.length ? await writeAiPost(providers, facts, i, { approvedModels }) : null;
    const text = ai?.text ?? weeklyPostText({ company: info.name, routes, times, vehicleTypes, hotline: info.hotline, variant: i });
    if (!text) return { made: 0, reason: 'Chưa có tuyến nào có giá vé áp dụng để soạn bài' };
    const photos = pickPhotos(lib, 2, used);
    used.push(...photos);
    rows.push({ tenant_id: tenant, kind: 'tuan', week_key: wk, status: 'nhap', content: text, photos,
      soan_boi: ai ? 'ai' : 'mau', scheduled_for: slots[i]!.toISOString() });
  }
  const ins = await db.from('fanpage_posts').insert(rows);
  if (ins.error) throw new FanError(500, 'Không lưu được bài soạn');
  return { made: rows.length };
}

/** Nạp địa bàn thật của các tuyến đang hoạt động; không suy ra tỉnh từ tên tuyến. */
async function servedRoutes(tenant: string): Promise<ServedRoute[]> {
  const rr = await db.from('routes').select('id, name').eq('tenant_id', tenant).eq('is_active', true);
  if (rr.error) throw new FanError(500, 'Không đọc được danh sách tuyến');
  const routeRows = (rr.data ?? []) as { id: string; name: string }[];
  if (!routeRows.length) return [];
  const stopsOnRoutes = await db.from('route_stops').select('route_id, stop_id').eq('tenant_id', tenant);
  if (stopsOnRoutes.error) throw new FanError(500, 'Không đọc được điểm dừng của tuyến');
  const stopIds = [...new Set(((stopsOnRoutes.data ?? []) as { stop_id: string }[]).map((x) => x.stop_id))];
  const stops = stopIds.length
    ? await db.from('stops').select('id, province').eq('tenant_id', tenant).in('id', stopIds)
    : { data: [], error: null };
  if (stops.error) throw new FanError(500, 'Không đọc được tỉnh/thành của điểm dừng');
  const provinceByStop = new Map(((stops.data ?? []) as { id: string; province: string | null }[])
    .filter((x) => x.province?.trim()).map((x) => [x.id, x.province!.trim()]));
  const stopsByRoute = new Map<string, string[]>();
  for (const row of (stopsOnRoutes.data ?? []) as { route_id: string; stop_id: string }[]) {
    const province = provinceByStop.get(row.stop_id);
    if (province) stopsByRoute.set(row.route_id, [...(stopsByRoute.get(row.route_id) ?? []), province]);
  }
  return routeRows.map((r) => ({ id: r.id, name: r.name, provinces: [...new Set(stopsByRoute.get(r.id) ?? [])] }))
    .filter((r) => r.provinces.length > 0);
}

function eventKey(title: string, date: string, province: string): string {
  const foldKey = (s: string) => s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/đ/gi, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${date}-${foldKey(province)}-${foldKey(title)}`.slice(0, 240);
}

/** Tìm sự kiện trước 7 ngày trên địa bàn tuyến; chỉ lưu ý tưởng chờ duyệt, không tự đăng bài/ảnh. */
async function researchMarketingEvents(tenant: string, now = new Date(), force = false): Promise<{ found: number; saved: number; reason?: string }> {
  const runDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now);
  if (force) {
    const prior = await db.from('marketing_event_runs').select('status').eq('tenant_id', tenant).eq('run_day', runDay).maybeSingle();
    if ((prior.data as { status?: string } | null)?.status === 'running') return { found: 0, saved: 0, reason: 'Lượt nghiên cứu hôm nay vẫn đang chạy' };
    if (prior.data) await db.from('marketing_event_runs').delete().eq('tenant_id', tenant).eq('run_day', runDay);
  }
  const claim = await db.from('marketing_event_runs')
    .insert({ tenant_id: tenant, run_day: runDay, status: 'running' }).select('id').maybeSingle();
  if (claim.error?.code === '23505') return { found: 0, saved: 0, reason: 'Hôm nay đã kiểm tra sự kiện rồi' };
  if (claim.error || !claim.data?.id) throw new FanError(500, 'Không tạo được lượt nghiên cứu sự kiện');
  const runId = claim.data.id as string;
  const finish = async (status: 'success' | 'no_events' | 'skipped' | 'error', found: number, saved: number, reason?: string) => {
    await db.from('marketing_event_runs').update({
      status, found_count: found, saved_count: saved, reason: reason?.slice(0, 500) ?? null, completed_at: new Date().toISOString(),
    }).eq('tenant_id', tenant).eq('id', runId);
  };
  try {
    const routes = await servedRoutes(tenant);
    if (!routes.length) {
      const reason = 'Chưa khai báo tỉnh/thành tại các điểm dừng của tuyến đang hoạt động';
      await finish('skipped', 0, 0, reason);
      return { found: 0, saved: 0, reason };
    }
    const ai = await aiContext();
    const result = await researchGroundedEvents(ai.providers, routes, now, {
      approvedModels: ai.approvedModels,
    });
    if (!result) {
      const reason = 'Chưa cấu hình Gemini Search grounding được đánh dấu free:true; không gọi nhà cung cấp có thể tính phí';
      await finish('error', 0, 0, reason);
      return { found: 0, saved: 0, reason };
    }
    if (!result.events.length) {
      const reason = 'Không tìm thấy sự kiện phù hợp có nguồn xác minh trong khoảng 7–14 ngày tới';
      await finish('no_events', 0, 0, reason);
      return { found: 0, saved: 0, reason };
    }
    const info = await tenantInfo(tenant);
    const plans = await writeEventPlans(ai.providers, info.name, info.hotline, result.events, {
      approvedModels: ai.approvedModels,
    });
    const rows = result.events.map((e, index) => {
      const plan = plans?.plans[index];
      const routeText = e.route_names.slice(0, 3).join(', ');
      const dateText = e.end_date && e.end_date !== e.start_date
        ? `từ ngày ${e.start_date} đến ${e.end_date}` : `ngày ${e.start_date}`;
      const hotline = info.hotline ? ` Hotline tư vấn: ${info.hotline}.` : '';
      return {
        tenant_id: tenant,
        event_key: eventKey(e.title, e.start_date, e.province),
        title: e.title,
        summary: e.summary,
        start_date: e.start_date,
        end_date: e.end_date,
        province: e.province,
        venue: e.venue,
        source_name: e.source_name,
        source_url: e.source_url,
        route_ids: e.route_ids,
        route_names: e.route_names,
        search_queries: result.queries,
        research_provider: result.provider,
        research_due_on: e.research_due_on,
        demand_analysis: plan?.demand_analysis ?? `Sự kiện diễn ra tại ${e.province}, trùng địa bàn phục vụ của ${e.route_names.length} tuyến: ${routeText}. Đây là cơ hội tiếp cận khách có nhu cầu di chuyển đến/khu vực sự kiện; chưa có dữ liệu lượng khách nên không dự báo số khách hoặc doanh thu.`,
        post_idea: plan?.post_idea ?? `Thông báo lịch sự kiện ${e.title}, gợi ý khách chủ động hỏi lịch xe trên tuyến ${routeText}; nhấn mạnh việc xác nhận giờ và chỗ với nhà xe trước khi đi.`,
        post_draft: plan?.post_draft ?? `${info.name} cập nhật: ${e.title} tại ${e.venue || e.province}, ${dateText}. Quý khách có nhu cầu di chuyển trên tuyến ${routeText} vui lòng liên hệ nhà xe để được tư vấn lịch chạy và chỗ còn trống trước khi khởi hành.${hotline}`,
        banner_brief: plan?.banner_brief ?? `Ý tưởng banner (chưa tạo ảnh): chủ đề ${e.title}; hình ảnh nhận diện địa phương ${e.province}; bố cục rõ ngày tổ chức ${e.start_date}, tuyến liên quan ${routeText}; giữ nguyên logo và thông tin thương hiệu của nhà xe.`,
        plan_provider: plan ? (plans?.provider ?? 'ai') : 'mau',
      };
    });
    const saved = await db.from('marketing_events').upsert(rows, { onConflict: 'tenant_id,event_key', ignoreDuplicates: true }).select('id');
    if (saved.error) throw new FanError(500, 'Không lưu được danh sách sự kiện marketing');
    const count = saved.data?.length ?? 0;
    await finish(count ? 'success' : 'no_events', result.events.length, count, count ? undefined : 'Các sự kiện đã có trong danh sách từ lần nghiên cứu trước');
    return { found: result.events.length, saved: count };
  } catch (e) {
    const reason = e instanceof Error ? e.message : 'Lỗi không xác định';
    await finish('error', 0, 0, reason);
    throw e;
  }
}

// ------------------------------------------------------------------ ứng dụng Meta riêng của nhà xe
/** Trạng thái để hiển thị. Không bao giờ trả App Secret; mã xác minh chỉ trả cho người có quyền sửa. */
async function appStatus(me: Me) {
  const own = await ownApp(me.tenant!);
  const c = await connOf(me.tenant!);
  return {
    source: own ? 'rieng' : (APP_ID && APP_SECRET ? 'nen_tang' : 'chua_co'),
    app_id: own?.app_id ?? (APP_ID || null),
    has_secret: own !== null,
    verify_token: own?.verify_token ?? null,
    callback_url: REDIRECT_URI,
    connected: c !== null,
    connected_app: c ? (c.app_id ?? APP_ID) : null,
  };
}

async function auditApp(tenant: string, actor: string, action: string, appId: string | null) {
  await db.from('audit_logs').insert({ tenant_id: tenant, actor_id: actor, action, entity: 'fanpage_apps', entity_id: tenant,
    detail: { app_id: appId } });
}

async function appSave(me: Me, body: Record<string, any>) {
  const appId = String(body.app_id ?? '').trim();
  const secret = String(body.app_secret ?? '').trim();
  if (!validAppId(appId)) throw new FanError(400, 'App ID phải là dãy chữ số');
  if (APP_ID && appId === APP_ID) throw new FanError(400, 'Đây là ứng dụng của nền tảng, không cần nhập');
  const own = await ownApp(me.tenant!);
  const c = await connOf(me.tenant!);
  // Fanpage đang kết nối bằng ứng dụng khác thì phải ngắt trước, tránh webhook của Fanpage không còn khớp khóa
  if (c && (c.app_id ?? APP_ID) !== appId) throw new FanError(409, 'Ngắt kết nối Fanpage hiện tại trước khi đổi ứng dụng Meta');
  if (secret && !validAppSecret(secret)) throw new FanError(400, 'App Secret không đúng định dạng');
  if (!secret && (!own || own.app_id !== appId)) throw new FanError(400, 'Nhập App Secret của ứng dụng');
  const up = await db.from('fanpage_apps').upsert({
    tenant_id: me.tenant, app_id: appId, app_secret: secret || own!.app_secret,
    verify_token: own?.verify_token ?? randomToken(24), updated_by: me.userId, updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id' });
  if (up.error) throw new FanError(500, 'Không lưu được ứng dụng Meta');
  await auditApp(me.tenant!, me.userId, 'fanpage_app_save', appId);
  return appStatus(me);
}

async function appClear(me: Me) {
  const c = await connOf(me.tenant!);
  if (c && (c.app_id ?? APP_ID) !== APP_ID) throw new FanError(409, 'Ngắt kết nối Fanpage trước khi bỏ ứng dụng riêng');
  await db.from('fanpage_apps').delete().eq('tenant_id', me.tenant!);
  await auditApp(me.tenant!, me.userId, 'fanpage_app_clear', null);
  return appStatus(me);
}

// ------------------------------------------------------------------ đầu vào
/** Nhận webhook: kiểm chữ ký bằng khóa của ứng dụng đang kết nối các Fanpage trong sự kiện. */
async function webhook(raw: string, sig: string | null): Promise<Response> {
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json(400, { error: 'Dữ liệu không hợp lệ' }); }
  const events = parseWebhook(body);
  const pageIds = [...new Set(events.map((e) => e.page_id))];
  const conns = (pageIds.length === 0 ? [] : ((await db.from('fanpage_connections').select('page_id, tenant_id, app_id').in('page_id', pageIds)).data ?? [])) as
    { page_id: string; tenant_id: string; app_id: string | null }[];
  // Khóa có thể dùng để kiểm chữ ký: ứng dụng của nền tảng và ứng dụng riêng của các nhà xe liên quan
  const keys = new Map<string, string>();   // App Secret → App ID
  if (APP_ID && APP_SECRET) keys.set(APP_SECRET, APP_ID);
  for (const c of conns) {
    const appId = c.app_id ?? APP_ID;
    const secret = appId ? await secretOfApp(appId, c.tenant_id) : null;
    if (secret) keys.set(secret, appId);
  }
  let appOk: string | null = null;
  for (const [secret, appId] of keys) {
    if (await verifySignature(secret, raw, sig)) { appOk = appId; break; }
  }
  if (appOk === null) return json(401, { error: 'Chữ ký không hợp lệ' });

  const byPage = new Map<string, InEvent[]>();
  for (const e of events) byPage.set(e.page_id, [...(byPage.get(e.page_id) ?? []), e]);
  for (const c of conns) {
    if ((c.app_id ?? APP_ID) !== appOk) continue;   // sự kiện của ứng dụng khác không được xử lý trong lần gọi này
    const evs = byPage.get(c.page_id);
    if (!evs) continue;
    try { await ingest(c.tenant_id, evs); }
    catch (e) { console.error('fanpage ingest', e instanceof Error ? e.message : 'lỗi'); }
  }
  return json(200, { ok: true });   // Meta cần 200 để không gửi lại
}

async function cron(body: Record<string, any>): Promise<Response> {
  // Khóa cron nằm trong fanpage_config (migration tạo), chỉ service_role đọc
  const cfg = await db.from('fanpage_config').select('cron_secret').eq('id', 1).maybeSingle();
  const secret = String((cfg.data as { cron_secret: string | null } | null)?.cron_secret ?? '');
  if (!secret || !safeEqual(String(body.secret ?? ''), secret)) return json(401, { error: 'Không có quyền' });
  const conns = await db.from('fanpage_connections').select('tenant_id');
  let tenants = 0;
  let errors = 0;
  for (const c of (conns.data ?? []) as { tenant_id: string }[]) {
    tenants++;
    try {
      await sendPending(c.tenant_id);
      await publishDue(c.tenant_id);
      await draftWeek(c.tenant_id);
      await researchMarketingEvents(c.tenant_id);
    } catch (e) {
      errors++;
      console.error('fanpage cron', e instanceof Error ? e.message : 'lỗi');
    }
  }
  return json(200, { ok: true, tenants, errors });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  try {
    const url = new URL(req.url);
    if (req.method === 'GET') {
      if (url.searchParams.get('hub.mode') === 'subscribe') {
        const ok = await verifyTokenOk(url.searchParams.get('hub.verify_token') ?? '');
        return ok ? new Response(url.searchParams.get('hub.challenge') ?? '', { status: 200 }) : new Response('Sai mã xác minh', { status: 403 });
      }
      if (url.searchParams.get('state')) return await oauthCallback(url);
      return json(404, { error: 'Không tìm thấy' });
    }
    if (req.method !== 'POST') return json(405, { error: 'Không hỗ trợ' });

    const raw = await req.text();
    const sig = req.headers.get('x-hub-signature-256');
    if (sig) return await webhook(raw, sig);
    let body: Record<string, any>;
    try { body = JSON.parse(raw); } catch { return json(400, { error: 'Dữ liệu không hợp lệ' }); }
    if (body.object === 'page') return json(401, { error: 'Thiếu chữ ký' });
    if (body.action === 'cron') return await cron(body);

    const me = await who(req);
    if (!me || !me.tenant) return json(401, { error: 'Chưa đăng nhập' });
    if (!me.canEdit && body.action !== 'pages') return json(403, { error: 'Không có quyền sửa Fanpage' });
    switch (body.action) {
      case 'connect': return json(200, await connect(me, String(body.return_url ?? '')));
      case 'pages': return json(200, await pagesOf(me, String(body.state ?? '')));
      case 'pick': return json(200, await pick(me, String(body.state ?? ''), String(body.page_id ?? '')));
      case 'disconnect': return json(200, await disconnect(me));
      case 'send_now': {
        const s = await sendPending(me.tenant);
        const p = await publishDue(me.tenant);
        return json(200, { ok: true, ...s, ...p });
      }
      case 'send_direct': return json(200, await sendDirect(me, String(body.recipient_id ?? ''), String(body.text ?? '')));
      case 'draft_week': return json(200, await draftWeek(me.tenant));
      case 'research_events': return json(200, await researchMarketingEvents(me.tenant, new Date(), true));
      case 'app_status': return json(200, await appStatus(me));
      case 'app_save': return json(200, await appSave(me, body));
      case 'app_clear': return json(200, await appClear(me));
      default: return json(400, { error: 'Thao tác không hợp lệ' });
    }
  } catch (e) {
    if (e instanceof FanError) return json(e.status, { error: e.message });
    console.error('fanpage', e instanceof Error ? e.message : 'lỗi');
    return json(500, { error: 'Lỗi máy chủ, thử lại sau' });
  }
});
