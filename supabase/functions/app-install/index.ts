// Edge Function: tệp cài app (manifest) + biểu tượng app = logo công ty của nhà xe (desktop, điện thoại, máy tính bảng);
// thiếu logo mới lấy ảnh đại diện người cài, không có nữa thì biểu tượng chung.
// Chrome trên Android dựng app (WebAPK) trên máy chủ Google nên tệp cài app và biểu tượng phải là địa chỉ mở được từ ngoài,
// không dùng được tệp tạo tạm trên máy. Vì vậy hàm này mở công khai (không cần đăng nhập):
//   GET ?m=1&o=<địa chỉ app>&n=<tên>&t=<nhà xe>&s=<hồ sơ nhân viên>&v=<phiên bản ảnh>  → manifest JSON
//   GET ?t=<nhà xe>&s=<hồ sơ>&z=192|512[&mask=1]                                          → ảnh PNG vuông
// Ảnh chỉ đọc được khi biết đúng mã nhà xe + mã hồ sơ (chuỗi ngẫu nhiên dài); lấy logo công ty trước, thiếu mới lấy ảnh đại diện người cài.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { Image } from 'https://deno.land/x/imagescript@1.3.0/mod.ts';
import { manifestOf, pickIconRows, safeOrigin } from '../_shared/app_install.ts';
import { driveCfg, readFile, unb64 } from '../_shared/file_store.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'GET') return new Response('Chỉ nhận GET', { status: 405, headers: CORS });
  const q = new URL(req.url).searchParams;
  const t = q.get('t') ?? '', s = q.get('s') ?? '';
  const self = `${SUPABASE_URL}/functions/v1/app-install`;
  if (q.get('m') === '1') {
    const origin = safeOrigin(q.get('o'));
    if (!origin || !UUID.test(t) || (s && !UUID.test(s))) return new Response('Tham số không hợp lệ', { status: 400, headers: CORS });
    const name = (q.get('n') ?? 'TMS').slice(0, 60);
    return new Response(JSON.stringify(manifestOf(origin, name, self, t, s, q.get('v') ?? '')),
      { headers: { ...CORS, 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
  }
  const z = q.get('z') === '512' ? 512 : 192, mask = q.get('mask') === '1';
  if (!UUID.test(t) || (s && !UUID.test(s))) return new Response('Tham số không hợp lệ', { status: 400, headers: CORS });
  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  let bytes: Uint8Array | null = null;
  // Ảnh nằm trên Google Drive của nhà xe (bảng file_store) hoặc kho cũ khi chưa chuyển
  const rows = pickIconRows(((await db.from('file_store').select('name, drive_id, mime').eq('tenant_id', t)
    .in('name', [s ? `${t}/anh_dai_dien/${s}.jpg` : '', `${t}/cong_ty/logo.png`].filter(Boolean))).data ?? []) as { name: string; drive_id: string | null; mime: string | null }[]);
  const cfg = rows.some((r) => r.drive_id) ? await driveCfg(db, t) : null;
  for (const row of rows) {
    try { bytes = unb64((await readFile(db, cfg, row)).data); break; } catch { /* thử ảnh sau */ }
  }
  if (!bytes) return new Response('Chưa có ảnh', { status: 404, headers: CORS });
  try {
    const src = await Image.decode(bytes);
    // Không crop logo thành hình vuông và không kéo giãn. Giữ nguyên toàn bộ logo, căn giữa trên nền trắng.
    // Chừa vùng an toàn lớn cho launcher Android (kể cả mask tròn/bo góc); icon maskable dùng vùng an toàn nghiêm ngặt hơn.
    const maxSide = Math.round(z * (mask ? 0.42 : 0.54));
    const scale = Math.min(maxSide / src.width, maxSide / src.height);
    const width = Math.max(1, Math.round(src.width * scale));
    const height = Math.max(1, Math.round(src.height * scale));
    const fitted = src.resize(width, height);
    const out = new Image(z, z).fill(0xffffffff)
      .composite(fitted, Math.floor((z - width) / 2), Math.floor((z - height) / 2));
    const png = await out.encode();
    return new Response(new Blob([png as BlobPart], { type: 'image/png' }), { headers: { ...CORS, 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
  } catch {
    return new Response('Không đọc được ảnh', { status: 422, headers: CORS });
  }
});
