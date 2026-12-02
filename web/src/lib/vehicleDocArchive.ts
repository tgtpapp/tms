// Giấy tờ xe (đăng ký, đăng kiểm, bảo hiểm, phù hiệu, hợp đồng thuê xe) → Lưu trữ hồ sơ, theo SỐ XE:
//   <năm> / 03. Phương tiện / <nhóm giấy> / <biển số>/ <tệp>        [gt:<id giấy>:<stt tệp>]
//   nhóm: Đăng ký, đăng kiểm · Bảo hiểm xe · Phù hiệu, giấy phép lưu hành · Hợp đồng thuê xe
// Năm = năm cấp giấy (ngày cấp → hiệu lực từ → năm nhập nếu không có ngày).
// Mỗi tệp của mỗi giấy hiện hành có đúng 1 bản. Giấy đổi (sửa số / ngày / tệp) thì bản mới THAY bản cũ đúng chỗ;
// giấy đã được thay bằng giấy mới thì bản cũ chuyển thành "bản cũ" (ẩn, vẫn giữ). Không tạo bản sao.
import { drive } from './drive';
import { ensurePath } from './dispatchPapers';
import { loadStoredFiles } from './documents';
import { docTypeOf } from './docTypes';
import { fetchAll, supabase } from './supabase';

const GROUP: Record<string, string> = {
  dang_ky: 'Đăng ký, đăng kiểm',
  kiem_dinh: 'Đăng ký, đăng kiểm',
  cai_tao: 'Đăng ký, đăng kiểm',
  bh_tnds: 'Bảo hiểm xe',
  bh_vat_chat: 'Bảo hiểm xe',
  bh_hanh_khach: 'Bảo hiểm xe',
  phu_hieu: 'Phù hiệu, giấy phép lưu hành',
  hop_dong_thue: 'Hợp đồng thuê xe',
};

interface VDoc {
  id: string; vehicle_id: string; doc_type: string; doc_no: string | null; issuer: string | null;
  issued_on: string | null; valid_from: string | null; expires_on: string | null;
  data: Record<string, unknown> | null; files: string[] | null; created_at: string;
}
interface Saved { id: string; sig: string }

/** Mã ngắn ổn định (chữ thường + số) để nhận biết nội dung đã đổi. */
const sigOf = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
const slug = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
const yearOf = (d: VDoc) => (d.issued_on ?? d.valid_from ?? new Date(Date.parse(d.created_at) + 7 * 3600_000).toISOString()).slice(0, 4);

/** Đồng bộ mọi giấy tờ xe hiện hành vào Lưu trữ hồ sơ. Trả số tệp đã lưu / thay. */
export async function archiveVehicleDocs(): Promise<number> {
  const { data: vs, error: ve } = await supabase.from('vehicles').select('id, plate').eq('is_active', true);
  if (ve) throw new Error(ve.message);
  const plate = new Map(((vs ?? []) as { id: string; plate: string }[]).map((v) => [v.id, v.plate]));
  const docs = await fetchAll<VDoc>(() => supabase.from('documents')
    .select('id, vehicle_id, doc_type, doc_no, issuer, issued_on, valid_from, expires_on, data, files, created_at')
    .eq('is_current', true).not('vehicle_id', 'is', null).in('doc_type', Object.keys(GROUP)).order('id'));

  // Tệp đã lưu (chưa ẩn) theo khóa [gt:…]
  const saved = new Map<string, Saved>();
  const savedRows = await fetchAll<{ id: string; note: string | null }>(() => supabase.from('archive_items').select('id, note')
    .eq('is_old', false).like('note', '%[gt:%').order('id'));
  for (const r of savedRows) {
    const m = /\[(gt:[0-9a-f-]+:\d+)\]/.exec(r.note ?? '');
    if (m) saved.set(m[1]!, { id: r.id, sig: /sig:([a-z0-9]+)/.exec(r.note ?? '')?.[1] ?? '' });
  }

  let n = 0, fail = 0;
  const current = new Set<string>();
  for (const d of docs) {
    current.add(d.id);
    const pl = plate.get(d.vehicle_id);
    if (!pl || !d.files?.length) continue;
    const label = docTypeOf(d.doc_type)?.name ?? d.doc_type;
    const folder = await ensurePath([yearOf(d), '03. Phương tiện', GROUP[d.doc_type]!, pl]);
    const got = await loadStoredFiles(d.files).catch((e) => { fail++; console.warn('Tự lưu giấy xe', pl, e); return null; });
    if (!got) continue;
    for (let i = 0; i < got.length; i++) {
      const key = `gt:${d.id}:${i + 1}`;
      const sig = sigOf(JSON.stringify([folder, d.doc_no, d.issuer, d.issued_on, d.valid_from, d.expires_on, d.data, d.files![i]]));
      const cur = saved.get(key);
      if (cur && cur.sig === sig) continue;
      try {
        const f = got[i]!;
        await drive<{ id: string }>({
          action: 'put', folder_id: folder, name: `${pl} · ${label}${d.doc_no ? ` · ${d.doc_no}` : ''}`,
          file_name: `${slug(pl)}_${d.doc_type}_${i + 1}.${f.ext}`, mime: f.mime, data: f.base64,
          expires_on: d.expires_on, note: `${label}${d.doc_no ? ` · số ${d.doc_no}` : ''} [${key}] sig:${sig}`,
          replace_id: cur?.id ?? null,
        });
        n++;
      } catch (e) {
        fail++;
        console.warn('Tự lưu giấy xe', pl, label, e);
        if (fail >= 3 && n === 0) throw e;   // lỗi liên tiếp (mất kết nối Drive): dừng
      }
    }
  }

  // Giấy đã bị thay bằng giấy mới (is_current = false): bản đã lưu chuyển thành bản cũ, giữ lại. Chỉ xử lý giấy đọc được rõ ràng.
  const staleIds = [...new Set([...saved.keys()].map((k) => k.split(':')[1]!))].filter((id) => !current.has(id));
  if (staleIds.length) {
    const { data: rows } = await supabase.from('documents').select('id, is_current').in('id', staleIds);
    const old = ((rows ?? []) as { id: string; is_current: boolean }[]).filter((r) => r.is_current === false).map((r) => r.id);
    const ids = [...saved.entries()].filter(([k]) => old.includes(k.split(':')[1]!)).map(([, v]) => v.id);
    if (ids.length) {
      const { error } = await supabase.from('archive_items').update({ is_old: true }).in('id', ids);
      if (error) console.warn('Ẩn bản cũ giấy xe', error.message);
    }
  }
  if (fail && !n) throw new Error('Không lưu được giấy tờ xe');
  return n;
}
