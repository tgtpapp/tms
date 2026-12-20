// Edge Function: Lưu trữ hồ sơ trên Google Drive của nhà xe qua Apps Script (giống app cũ).
// - Địa chỉ Web app + mã kết nối của nhà xe đọc ở bảng tenant_drive bằng service_role (trình duyệt không thấy mã).
// - put_lenh: lái xe / nhân viên lưu lệnh vận chuyển đã scan (không cần quyền Lưu trữ hồ sơ): AI đọc trang đầu, đúng là Lệnh thì máy chủ
//   tự đặt tên + thư mục theo quy tắc, ghi nhận theo chuyến và báo quản lý.
// - Quyền: ping (settings.view / archive.add / archive.edit), get (archive.view), put (archive.add; thay bản mới: archive.edit hoặc .add), del / del_folder (archive.delete).
// - Dữ liệu hồ sơ ghi bằng phiên đăng nhập của người dùng (RLS nhà xe + quyền áp dụng như thường).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { parseProviders, readDocument, ReaderError } from '../_shared/doc_reader.ts';
import { loadPlatformApprovedModels } from '../_shared/platform_ai_models.ts';
import { SCAN_DOC } from '../_shared/scan_defs.ts';
import { docName, docPath, isCompleteLenhName, lenhDate, lenhWarnings, safeName, type DocRead, type RouteRow } from '../_shared/scan_rules.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const MAX_B64 = 14_000_000;   // ~10 MB tệp gốc

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

async function gas(cfg: { url: string; key: string }, body: Record<string, unknown>, ms = 120000): Promise<Record<string, unknown>> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  let r: Response;
  try {
    r = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, key: cfg.key }), signal: ac.signal });
  } catch (e) {
    throw new HttpError(504, (e as Error).name === 'AbortError' ? 'Google Drive phản hồi quá lâu' : 'Không kết nối được Apps Script');
  } finally {
    clearTimeout(t);
  }
  const text = await r.text();
  let j: Record<string, unknown>;
  try { j = JSON.parse(text); } catch { throw new HttpError(502, 'Apps Script trả về không đúng. Kiểm tra địa chỉ Web app và quyền truy cập "Bất kỳ ai"'); }
  if (!j.ok) {
    const d = String(j.description ?? 'lỗi không rõ');
    if (/sai mã kết nối/i.test(d)) {
      throw new HttpError(401, 'Sai mã kết nối: mã đã lưu ở TMS khác dòng MA_KET_NOI trong Apps Script. Kiểm tra lại mã (bấm "Hiện" để xem), '
        + 'nếu vừa sửa MA_KET_NOI thì phải Triển khai → Quản lý bản triển khai → bút chì → Phiên bản: Phiên bản mới → Triển khai.');
    }
    throw new HttpError(502, `Apps Script: ${d}`);
  }
  return j;
}

async function perms(user: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await user.rpc('my_permissions');
  if (error) throw new HttpError(401, 'Phiên đăng nhập không hợp lệ');
  return new Set(((data ?? []) as { permission_code: string }[]).map((p) => p.permission_code));
}

interface Folder { id: string; parent_id: string | null; name: string; drive_id?: string | null; drive_path?: string | null }
/** Lệnh vận chuyển (tên đủ 8 số yymmddhh, vd 26120411/LVC-<hậu tố>): trong cùng thư mục tuyến/tháng chỉ giữ 1 bản mới nhất, các bản cũ ẩn thành bản cũ.
 *  Dùng service role để làm được với mọi nhân viên có quyền lưu (RLS của archive_items chỉ cho sửa khi có archive.edit). */
async function keepOnlyNewest(admin: SupabaseClient, tenant: string, folderId: string | null, name: string, newId: string): Promise<void> {
  let q = admin.from('archive_items').update({ is_old: true, replaced_by: newId })
    .eq('tenant_id', tenant).eq('kind', 'file').eq('name', name).eq('is_old', false).neq('id', newId);
  q = folderId ? q.eq('folder_id', folderId) : q.is('folder_id', null);
  const { error } = await q;
  if (error) throw new HttpError(500, `Đã lưu nhưng chưa ẩn được bản cũ cùng mã: ${error.message}`);
}
/** Tên thư mục khớp như app: không phân biệt hoa thường, bỏ số thứ tự đầu ("01. Pháp lý" = "Pháp lý"), trừ năm 4 chữ số. */
const bareName = (x: string) => x.trim().toLowerCase().replace(/^\d+\s*[.)\-]\s*/, '');
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase() || (!/^\d{4}$/.test(a.trim()) && bareName(a) === bareName(b));
/** Tìm hoặc tạo thư mục theo đường dẫn tên, trả id thư mục cuối. Service role: người có quyền Lưu trữ theo chi nhánh cũng tạo được. */
async function ensureFolderPath(admin: SupabaseClient, tenant: string, names: string[]): Promise<string> {
  const load = () => allRows<Folder>(() => admin.from('archive_folders').select('id, parent_id, name').eq('tenant_id', tenant));
  const got = await load();
  if (got.error) throw new HttpError(500, 'Không đọc được thư mục');
  const list = got.data;
  let parent: string | null = null;
  for (const n of names) {
    let f = list.find((x) => x.parent_id === parent && sameName(x.name, n));
    if (!f) {
      const ins = await admin.from('archive_folders').insert({ tenant_id: tenant, parent_id: parent, name: n.slice(0, 200) })
        .select('id, parent_id, name').single();
      if (ins.error) {   // có lượt khác vừa tạo cùng thư mục: đọc lại
        const again = await load();
        f = (again.data ?? []).find((x) => x.parent_id === parent && sameName(x.name, n));
        if (!f) throw new HttpError(400, `Không tạo được thư mục ${n}: ${ins.error.message}`);
      } else f = ins.data as Folder;
      list.push(f);
    }
    parent = f.id;
  }
  return parent!;
}

const pathOf = (all: Folder[], id: string | null) => {
  const out: string[] = [];
  let cur = all.find((f) => f.id === id);
  for (let g = 0; cur && g < 60; g++) { out.unshift(cur.name); cur = all.find((f) => f.id === cur!.parent_id); }
  return out;
};

/** Đọc đủ mọi dòng (PostgREST trả tối đa 1000 dòng mỗi lần). */
// deno-lint-ignore no-explicit-any
async function allRows<T>(make: () => any): Promise<{ data: T[]; error: { message: string } | null }> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const r = await make().order('id').range(from, from + 999);
    if (r.error) return { data: out, error: r.error };
    const rows = (r.data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return { data: out, error: null };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Chỉ nhận POST' });
  try {
    const auth = req.headers.get('Authorization') ?? '';
    if (!auth.startsWith('Bearer ')) throw new HttpError(401, 'Chưa đăng nhập');
    const user = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false, autoRefreshToken: false } });
    const P = await perms(user);
    const t = await user.rpc('my_tenant_id');
    if (t.error || !t.data) throw new HttpError(403, 'Không xác định được nhà xe');
    const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const b = await req.json().catch(() => ({})) as Record<string, unknown>;
    const need = (p: string[]) => { if (!p.some((x) => P.has(x))) throw new HttpError(403, 'Không có quyền'); };
    // Tạo/tìm thư mục lưu trữ: không cần Drive, kiểm quyền theo phạm vi (my_permissions), ghi bằng service role
    if (b.action === 'ensure_path') {
      need(['archive.add']);
      const names = Array.isArray(b.names) ? (b.names as unknown[]).map((x) => String(x ?? '').trim()) : [];
      if (!names.length || names.length > 10 || names.some((x) => !x)) throw new HttpError(400, 'Đường dẫn thư mục không hợp lệ');
      return json(200, { id: await ensureFolderPath(admin, String(t.data), names) });
    }
    const c = await admin.from('tenant_drive').select('url, key').eq('tenant_id', t.data).maybeSingle();
    if (!c.data) throw new HttpError(409, 'Nhà xe chưa kết nối Google Drive. Vào Cấu hình → Kho hồ sơ Google Drive');
    const cfg = c.data as { url: string; key: string };

    if (b.action === 'ping') {
      need(['settings.view', 'archive.add', 'archive.edit']);
      return json(200, await gas(cfg, { action: 'ping' }, 30000));
    }

    if (b.action === 'get') {
      need(['archive.view']);
      const it = await user.from('archive_items').select('drive_id, file_name, name').eq('id', String(b.id ?? '')).maybeSingle();
      if (!it.data?.drive_id) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      const r = await gas(cfg, { action: 'hs_get', id: it.data.drive_id });
      return json(200, { name: r.name ?? it.data.file_name ?? it.data.name, mime: r.mime, data: r.data });
    }

    // Bản sao lưu dữ liệu nhà xe trên Drive (chỉ Chủ nhà xe: bảng tenant_backups chỉ cho Chủ nhà xe đọc)
    if (b.action === 'backup_get') {
      const it = await user.from('tenant_backups').select('drive_id, file_name').eq('id', String(b.id ?? '')).maybeSingle();
      if (!it.data?.drive_id) throw new HttpError(404, 'Không tìm thấy bản sao lưu');
      const r = await gas(cfg, { action: 'hs_get', id: it.data.drive_id }, 180000);
      return json(200, { name: it.data.file_name, mime: r.mime, data: r.data });
    }

    // Chuyển dữ liệu cũ (Chủ nhà xe): đẩy file dữ liệu của khoảng ngày lên Drive, ghi lại để đối chiếu / xóa / phục hồi sau
    if (b.action === 'archive_put') {
      const from = String(b.from ?? ''), to = String(b.to ?? '');
      const pv = await user.rpc('archive_preview', { p_from: from, p_to: to });   // kiểm Chủ nhà xe + khoảng ngày cũ hơn 12 tháng
      if (pv.error) throw new HttpError(403, pv.error.message);
      const data = typeof b.data === 'string' ? b.data : '';
      if (!data) throw new HttpError(400, 'File trống');
      if (data.length > MAX_B64) throw new HttpError(413, 'Dữ liệu của khoảng ngày này lớn hơn 10 MB sau khi nén. Hãy chọn khoảng ngày ngắn hơn');
      const uid = (await user.auth.getUser()).data.user?.id;
      if (!uid) throw new HttpError(401, 'Chưa đăng nhập');
      const bin = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bin))].map((x) => x.toString(16).padStart(2, '0')).join('');
      const stamp = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '');
      const fileName = `du-lieu-cu_${from}_${to}_${stamp}.json.gz`;
      const r = await gas(cfg, { action: 'hs_put', path: ['Sao lưu dữ liệu', 'Dữ liệu đã chuyển'], name: fileName, mime: 'application/gzip', data }, 180000);
      const sv = await admin.rpc('svc_archive_saved', { p_tenant: t.data, p_user: uid, p_from: from, p_to: to, p_drive_id: String(r.id), p_file_name: fileName,
        p_size: bin.length, p_sha256: sha, p_counts: pv.data });
      if (sv.error) { await gas(cfg, { action: 'hs_del', id: r.id }).catch(() => undefined); throw new HttpError(400, sv.error.message); }
      return json(200, { id: sv.data, sha256: sha, file_name: fileName });
    }
    if (b.action === 'archive_get') {
      const it = await user.from('data_archives').select('drive_id, file_name').eq('id', String(b.id ?? '')).maybeSingle();   // RLS: chỉ Chủ nhà xe
      if (!it.data?.drive_id) throw new HttpError(404, 'Không tìm thấy bản dữ liệu đã chuyển');
      const r = await gas(cfg, { action: 'hs_get', id: it.data.drive_id }, 180000);
      return json(200, { name: it.data.file_name, data: r.data });
    }

    if (b.action === 'put_lenh') {
      const uid = (await user.auth.getUser()).data.user?.id;
      if (!uid) throw new HttpError(401, 'Chưa đăng nhập');
      const trip = typeof b.trip_id === 'string' && b.trip_id ? b.trip_id : null;
      const chk = await admin.rpc('svc_order_scan_check', { p_tenant: t.data, p_user: uid, p_trip: trip });
      if (!chk.data && !P.has('archive.add')) throw new HttpError(403, trip ? 'Bạn không có trong tổ lái của chuyến này' : 'Chỉ nhân viên của nhà xe mới lưu được lệnh');
      const data = typeof b.data === 'string' ? b.data : '', page = typeof b.page === 'string' ? b.page : '';
      if (!data || data.length > MAX_B64) throw new HttpError(413, 'Tệp trống hoặc lớn hơn 10 MB');
      if (!page || page.length > 4_000_000) throw new HttpError(400, 'Thiếu ảnh trang đầu của lệnh');
      // AI đọc trang đầu: chỉ lưu khi đúng là Lệnh vận chuyển và đọc được số lệnh
      let v: DocRead;
      try {
        v = (await readDocument({
          docType: 'scan_doc', def: SCAN_DOC, files: [{ mime: 'image/jpeg', data: page }],
          providers: parseProviders(Deno.env.get('AI_PROVIDERS')),
          timeoutMs: Number(Deno.env.get('AI_TIMEOUT_MS') ?? 25000) || 25000,
          // Chỉ đọc bằng model Gemini miễn phí đã được Super Admin duyệt (registry rỗng ⇒ giữ nguyên).
          approvedModels: await loadPlatformApprovedModels(SUPABASE_URL, SERVICE_KEY),
        })).fields as unknown as DocRead;
      } catch (e) { throw new HttpError(e instanceof ReaderError ? e.status : 502, `AI chưa đọc được lệnh: ${e instanceof Error ? e.message : e}`); }
      if (!/lệnh/i.test(v.loai ?? '') || (!lenhDate(v) && !v.lenh_so)) throw new HttpError(422, 'Trang đầu không phải Lệnh vận chuyển hoặc không đọc được ngày hiệu lực / số lệnh. Hãy chụp rõ trang đầu của lệnh');
      const [st, rt] = await Promise.all([
        admin.from('tenant_settings').select('value').eq('tenant_id', t.data).eq('key', 'lenh.hau_to').maybeSingle(),
        admin.from('routes').select('name, registered_code').eq('tenant_id', t.data),
      ]);
      const suffix = typeof st.data?.value === 'string' ? st.data.value : '';
      const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
      const name = docName(v, suffix), warnings = lenhWarnings(v), path = docPath(v, (rt.data ?? []) as RouteRow[], today)!;
      const ext = String(b.mime ?? '') === 'application/pdf' ? 'pdf' : 'jpg', fileName = `${safeName(name)}.${ext}`;
      const r = await gas(cfg, { action: 'hs_put', path, name: fileName, mime: String(b.mime ?? 'application/pdf'), data }, 180000);
      const sv = await admin.rpc('svc_save_order_scan', { p_tenant: t.data, p_user: uid, p_path: path, p_name: name, p_file_name: fileName, p_mime: String(b.mime ?? 'application/pdf'),
        p_drive_id: String(r.id), p_drive_url: String(r.url ?? ''), p_size: Number(r.size ?? 0) || null, p_trip: trip, p_order_no: name, p_route: path[3] ?? null });
      if (sv.error) { await gas(cfg, { action: 'hs_del', id: r.id }).catch(() => undefined); throw new HttpError(400, sv.error.message); }
      if (warnings.length) {
        await admin.from('archive_items').update({ note: `Lái xe scan lệnh vận chuyển · ⚠ ${warnings.join('; ')}` }).eq('tenant_id', t.data).eq('id', sv.data);
      }
      return json(200, { name, path: path.join(' / '), warnings });
    }

    if (b.action === 'put') {
      // Ghi bằng service role sau khi kiểm quyền theo phạm vi (my_permissions): RLS của archive_* chỉ nhận quyền cấp nhà xe,
      // nên nhân viên có Lưu trữ hồ sơ theo chi nhánh/phòng vé sẽ bị chặn oan. Thay bản cũ cần Sửa lưu trữ hồ sơ.
      need(b.replace_id ? ['archive.edit'] : ['archive.add']);
      const tenant = String(t.data);
      const data = typeof b.data === 'string' ? b.data : '';
      if (!data || data.length > MAX_B64) throw new HttpError(413, 'Tệp trống hoặc lớn hơn 10 MB. Tệp lớn hãy thêm bằng "Liên kết"');
      const folderId = (b.folder_id as string | null) || null;
      const all = await allRows<Folder>(() => admin.from('archive_folders').select('id, parent_id, name').eq('tenant_id', tenant));
      if (all.error) throw new HttpError(500, 'Không đọc được thư mục');
      if (folderId && !(all.data ?? []).some((f) => f.id === folderId)) throw new HttpError(404, 'Không tìm thấy thư mục');
      const fileName = String(b.file_name ?? 'tep').slice(0, 200);
      const r = await gas(cfg, { action: 'hs_put', path: pathOf((all.data ?? []) as Folder[], folderId), name: fileName, mime: String(b.mime ?? 'application/octet-stream'), data }, 180000);
      const row = {
        tenant_id: tenant, folder_id: folderId, kind: 'file', name: String(b.name ?? fileName).slice(0, 300), drive_id: String(r.id), drive_url: String(r.url ?? ''),
        file_name: fileName, mime: String(b.mime ?? ''), size_bytes: Number(r.size ?? 0) || null,
        expires_on: (b.expires_on as string) || null, note: (b.note as string) || null, created_by: (await user.auth.getUser()).data.user?.id ?? null,
      };
      const ins = await admin.from('archive_items').insert(row).select('id').single();
      if (ins.error) { await gas(cfg, { action: 'hs_del', id: r.id }).catch(() => undefined); throw new HttpError(400, ins.error.message); }
      if (b.replace_id) {
        const rep = await admin.from('archive_items').update({ is_old: true, replaced_by: ins.data.id }).eq('tenant_id', tenant).eq('id', String(b.replace_id));
        if (rep.error) throw new HttpError(500, `Đã lưu nhưng chưa ẩn được bản cũ: ${rep.error.message}`);
      }
      if (isCompleteLenhName(row.name)) await keepOnlyNewest(admin, tenant, folderId, row.name, String(ins.data.id));
      return json(200, { id: ins.data.id });
    }

    // Lưu nhiều tệp một lần (lưu hồ sơ hàng loạt): 1 lần gọi Apps Script cho cả lô, ghi thẳng vào thư mục Drive đã biết mã.
    // items: [{folder_id, name, file_name, mime, data, note, key}] – key: mã giấy (ghi [key] cuối ghi chú), có bản cũ cùng mã thì ẩn bản cũ.
    if (b.action === 'put_many') {
      need(['archive.add']);
      const items = Array.isArray(b.items) ? b.items as Record<string, unknown>[] : [];
      if (!items.length || items.length > 25) throw new HttpError(400, 'Mỗi lần gửi 1–25 tệp');
      let size = 0;
      for (const x of items) { const d = typeof x.data === 'string' ? x.data : ''; if (!d || d.length > MAX_B64) throw new HttpError(413, 'Tệp trống hoặc quá lớn'); size += d.length; }
      if (size > 40_000_000) throw new HttpError(413, 'Lô tệp quá lớn');
      const all = await allRows<Folder>(() => user.from('archive_folders').select('id, parent_id, name, drive_id, drive_path'));
      if (all.error) throw new HttpError(403, 'Không đọc được thư mục');
      const F = (all.data ?? []) as Folder[];
      const fids = [...new Set(items.map((x) => String(x.folder_id ?? '')))];
      if (fids.some((id) => !F.some((f) => f.id === id))) throw new HttpError(404, 'Không tìm thấy thư mục');
      // Mã thư mục Drive: dùng lại nếu đường dẫn không đổi; chưa có thì hỏi Apps Script 1 lần cho cả lô
      const dir = new Map<string, string>(), ask: { id: string; path: string[] }[] = [];
      for (const id of fids) {
        const f = F.find((x) => x.id === id)!, path = pathOf(F, id);
        if (f.drive_id && f.drive_path === path.join('/')) dir.set(id, f.drive_id); else ask.push({ id, path });
      }
      let oldScript = false;
      if (ask.length) {
        try {
          const r = await gas(cfg, { action: 'hs_dirs', paths: ask.map((x) => x.path) }, 120000);
          const ids = (r.ids ?? []) as string[];
          for (let i = 0; i < ask.length; i++) {
            if (!ids[i]) continue;
            dir.set(ask[i]!.id, ids[i]!);
            await admin.from('archive_folders').update({ drive_id: ids[i], drive_path: ask[i]!.path.join('/') }).eq('tenant_id', t.data).eq('id', ask[i]!.id);
          }
        } catch (e) {
          if (!/Lệnh không hợp lệ/i.test((e as Error).message)) throw e;
          oldScript = true;   // Apps Script bản cũ: lưu từng tệp như trước (chậm hơn)
        }
      }
      const up: ({ id: string; url?: string; size?: number } | { error: string })[] = [];
      if (!oldScript) {
        const r = await gas(cfg, { action: 'hs_put_many', files: items.map((x) => ({ dir: dir.get(String(x.folder_id)), name: String(x.file_name ?? 'tep').slice(0, 200), mime: String(x.mime ?? 'application/pdf'), data: x.data })) }, 180000);
        up.push(...((r.files ?? []) as typeof up));
      } else {
        // bản cũ: mỗi tệp giữ khóa của Apps Script khi tìm thư mục → gửi 2 tệp / lượt để không tranh khóa quá lâu
        for (let i = 0; i < items.length; i += 2) {
          up.push(...await Promise.all(items.slice(i, i + 2).map((x) => gas(cfg, { action: 'hs_put', path: pathOf(F, String(x.folder_id)), name: String(x.file_name ?? 'tep').slice(0, 200), mime: String(x.mime ?? 'application/pdf'), data: x.data }, 180000)
            .then((r) => ({ id: String(r.id), url: String(r.url ?? ''), size: Number(r.size ?? 0) }), (e) => ({ error: (e as Error).message })))));
        }
      }
      // Ghi hồ sơ cho các tệp đã lên Drive
      const okIdx = items.map((_, i) => i).filter((i) => up[i] && 'id' in up[i]!);
      const rows = okIdx.map((i) => {
        const x = items[i]!, u = up[i] as { id: string; url?: string; size?: number }, fileName = String(x.file_name ?? 'tep').slice(0, 200);
        return { folder_id: String(x.folder_id), kind: 'file', name: String(x.name ?? fileName).slice(0, 300), drive_id: u.id, drive_url: u.url ?? '', file_name: fileName,
          mime: String(x.mime ?? ''), size_bytes: Number(u.size ?? 0) || null, expires_on: null, note: `${String(x.note ?? '')}${x.key ? ` [${String(x.key)}]` : ''}`.trim() || null };
      });
      const ins = rows.length ? await user.from('archive_items').insert(rows).select('id, folder_id, note, name') : { data: [], error: null };
      if (ins.error) {
        await Promise.all(okIdx.map((i) => gas(cfg, { action: 'hs_del', id: (up[i] as { id: string }).id }).catch(() => undefined)));
        throw new HttpError(400, ins.error.message);
      }
      const made = (ins.data ?? []) as { id: string; folder_id: string; note: string | null; name: string }[];
      // Bản cũ cùng mã giấy (hoặc cùng tên, lưu kiểu cũ không có mã) trong thư mục: ẩn, trỏ sang bản mới
      // Có mã: chỉ giữ bản MỚI NHẤT của mã đó trong thư mục, các bản còn lại ẩn. Hai lô cùng lưu một giấy
      // (hai tab, hai máy) thì cả hai đều chỉ ẩn bản cũ hơn, nên luôn còn đúng một bản hiệu lực.
      // Không mã (lưu kiểu cũ): bản cũ cùng tên trong thư mục được ẩn, trỏ sang bản mới.
      const cur = await allRows<{ id: string; folder_id: string; note: string | null; name: string; created_at: string }>(() => user.from('archive_items').select('id, folder_id, note, name, created_at').in('folder_id', fids).eq('is_old', false));
      const live = (cur.data ?? []) as { id: string; folder_id: string; note: string | null; name: string; created_at: string }[];
      const newIds = new Set(made.map((m) => m.id));
      const keyOf = (note: string | null) => /\[([^\]]+)\]\s*$/.exec(note ?? '')?.[1] ?? null;
      const hide = new Map<string, string[]>();   // bản mới nhất (id) → các bản bị ẩn trỏ tới nó
      const addHide = (by: string, id: string) => { const g = hide.get(by) ?? []; g.push(id); hide.set(by, g); };
      const groups = new Map<string, typeof live>();
      for (const o of live) { const k = keyOf(o.note); if (k) { const g = groups.get(`${o.folder_id}|${k}`) ?? []; g.push(o); groups.set(`${o.folder_id}|${k}`, g); } }
      for (const g of groups.values()) {
        g.sort((a, b) => (b.created_at > a.created_at ? 1 : b.created_at < a.created_at ? -1 : b.id.localeCompare(a.id)));
        for (const o of g.slice(1)) addHide(g[0]!.id, o.id);
      }
      for (const m of made) {
        for (const o of live) if (!newIds.has(o.id) && o.folder_id === m.folder_id && !(o.note ?? '').includes('[') && o.name === m.name) addHide(m.id, o.id);
      }
      for (const [by, ids] of hide) {
        if (ids.length) await user.from('archive_items').update({ is_old: true, replaced_by: by }).in('id', ids);
      }
      let k = 0;
      return json(200, { old_script: oldScript, results: items.map((_, i) => (up[i] && 'id' in up[i]! ? { id: made[k++]?.id } : { error: (up[i] as { error?: string } | undefined)?.error ?? 'Không lưu được' })) });
    }

    if (b.action === 'del') {
      need(['archive.delete']);
      const it = await user.from('archive_items').select('id, drive_id').eq('id', String(b.id ?? '')).maybeSingle();
      if (!it.data) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      if (it.data.drive_id) await gas(cfg, { action: 'hs_del', id: it.data.drive_id }).catch(() => undefined);   // tệp đã mất trên Drive vẫn xóa được hồ sơ
      const d = await user.from('archive_items').delete().eq('id', it.data.id);
      if (d.error) throw new HttpError(400, d.error.message);
      return json(200, { ok: true });
    }

    if (b.action === 'del_folder') {
      need(['archive.delete']);
      const all = await allRows<Folder>(() => user.from('archive_folders').select('id, parent_id, name'));
      const list = (all.data ?? []) as Folder[];
      const root = String(b.id ?? '');
      if (!list.some((f) => f.id === root)) throw new HttpError(404, 'Không tìm thấy thư mục');
      const ids = new Set([root]);
      for (let ch = true; ch;) { ch = false; for (const f of list) if (f.parent_id && ids.has(f.parent_id) && !ids.has(f.id)) { ids.add(f.id); ch = true; } }
      const items = await allRows<{ drive_id: string }>(() => user.from('archive_items').select('id, drive_id').in('folder_id', [...ids]).not('drive_id', 'is', null));
      const driveIds = (items.data ?? []).map((x) => String(x.drive_id));
      // Xóa trong app trước (nhanh, người dùng thấy ngay); tệp trên Drive cho vào thùng rác sau, chạy song song,
      // không bắt chờ từng tệp một (thư mục nhiều tệp trước đây chờ quá lâu, hết giờ, như không xóa được).
      const d = await user.from('archive_folders').delete().eq('id', root);
      if (d.error) throw new HttpError(400, d.error.message);
      const trash = async () => {
        for (let i = 0; i < driveIds.length; i += 6) {
          await Promise.all(driveIds.slice(i, i + 6).map((id) => gas(cfg, { action: 'hs_del', id }, 60000).catch(() => undefined)));
        }
      };
      const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
      if (rt?.waitUntil) rt.waitUntil(trash()); else await trash();
      return json(200, { ok: true, files: driveIds.length });
    }

    throw new HttpError(400, 'Thao tác không hợp lệ');
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message });
    console.error(e);
    return json(500, { error: 'Lỗi máy chủ Drive' });
  }
});
