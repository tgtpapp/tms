// Giấy tờ xe (đăng ký, đăng kiểm, bảo hiểm, phù hiệu, hợp đồng thuê xe) → Lưu trữ hồ sơ, theo SỐ XE:
//   <năm> / 03. Phương tiện / <nhóm giấy> / <biển số>/ <tệp>        [gt:<id giấy>:<stt tệp>] sig:… h:<sha256>
//   nhóm: Đăng ký, đăng kiểm · Bảo hiểm xe · Phù hiệu, giấy phép lưu hành · Hợp đồng thuê xe
// Năm = năm cấp giấy (ngày cấp → hiệu lực từ → năm nhập nếu không có ngày).
// Quy tắc không trùng (xem vehicleDocPlan.ts):
//   – mỗi tệp của giấy hiện hành có đúng 1 bản đang hiện;
//   – nội dung trùng với bản đã có trong cùng thư mục thì dùng lại bản đó, không tải lên thêm;
//   – giấy đổi (sửa số / ngày / tệp) thì bản mới THAY bản cũ đúng chỗ; bản cũ ẩn, vẫn giữ (không xóa);
//   – không xóa bản nào đã có trong Drive.
import { drive } from './drive';
import { ensurePath } from './dispatchPapers';
import { loadStoredFiles } from './documents';
import { docTypeOf } from './docTypes';
import { fetchAll, supabase } from './supabase';
import { parseNote, planFile, type SavedRow } from './vehicleDocPlan';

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

/** Mã ngắn ổn định (chữ thường + số) để nhận biết nội dung đã đổi. */
const sigOf = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
const slug = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
const yearOf = (d: VDoc) => (d.issued_on ?? d.valid_from ?? new Date(Date.parse(d.created_at) + 7 * 3600_000).toISOString()).slice(0, 4);

/** SHA-256 nội dung tệp (hex): nhận diện tệp trùng nội dung, không phụ thuộc tên. */
async function sha256Hex(blob: Blob): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface VehicleDocSync {
  saved: number;    // tệp mới tải lên Lưu trữ (hoặc giấy đổi thông tin nên lưu lại)
  kept: number;     // tệp đã có sẵn, đúng nội dung: bỏ qua, không tải về
  failed: number;   // tệp lỗi (không tải được tệp đã lưu, mất kết nối Drive…)
}

/** Đồng bộ mọi giấy tờ xe hiện hành vào Lưu trữ hồ sơ. Tệp đã lưu đúng nội dung được bỏ qua ngay, không tải về lại. */
export async function syncVehicleDocs(): Promise<VehicleDocSync> {
  const { data: vs, error: ve } = await supabase.from('vehicles').select('id, plate').eq('is_active', true);
  if (ve) throw new Error(ve.message);
  const plate = new Map(((vs ?? []) as { id: string; plate: string }[]).map((v) => [v.id, v.plate]));
  const docs = await fetchAll<VDoc>(() => supabase.from('documents')
    .select('id, vehicle_id, doc_type, doc_no, issuer, issued_on, valid_from, expires_on, data, files, created_at')
    .eq('is_current', true).not('vehicle_id', 'is', null).in('doc_type', Object.keys(GROUP)).order('id'));

  // Tệp đã lưu và còn hiện, theo khóa [gt:…]; và theo (thư mục, nội dung) để nhận tệp trùng.
  const saved = new Map<string, SavedRow & { key: string }>();
  const byHash = new Map<string, SavedRow>();
  const savedRows = await fetchAll<{ id: string; note: string | null; folder_id: string | null }>(() => supabase.from('archive_items')
    .select('id, note, folder_id').eq('is_old', false).like('note', '%[gt:%').order('id'));
  for (const r of savedRows) {
    const p = parseNote(r.note);
    if (!p.key) continue;
    const row = { id: r.id, folderId: r.folder_id, sig: p.sig, hash: p.hash, key: p.key };
    saved.set(p.key, row);
    if (p.hash && r.folder_id) byHash.set(`${r.folder_id}|${p.hash}`, row);
  }
  const dropFromHash = (id: string) => { for (const [k, v] of byHash) if (v.id === id) byHash.delete(k); };

  let n = 0, fail = 0, kept = 0;
  const current = new Set<string>();
  const keep = new Set<string>();      // bản đang hiện vẫn được dùng (không ẩn)
  const hide = new Set<string>();      // bản bị thay bằng nội dung khác (ẩn, giữ lại)
  for (const d of docs) {
    current.add(d.id);
    const pl = plate.get(d.vehicle_id);
    if (!pl || !d.files?.length) continue;
    const label = docTypeOf(d.doc_type)?.name ?? d.doc_type;
    const folder = await ensurePath([yearOf(d), '03. Phương tiện', GROUP[d.doc_type]!, pl]);
    const sigFor = (i: number) => sigOf(JSON.stringify([folder, d.doc_no, d.issuer, d.issued_on, d.valid_from, d.expires_on, d.data, d.files![i]]));
    // Tệp đã lưu và đúng nội dung hiện tại: bỏ qua ngay, không tải về. Chỉ tải các tệp còn thiếu hoặc đã đổi.
    const pending: number[] = [];
    for (let i = 0; i < d.files.length; i++) {
      const cur = saved.get(`gt:${d.id}:${i + 1}`);
      if (cur && cur.sig === sigFor(i)) { keep.add(cur.id); kept++; }
      else pending.push(i);
    }
    if (!pending.length) continue;
    const got = await loadStoredFiles(pending.map((i) => d.files![i]!)).catch((e) => { fail++; console.warn('Tự lưu giấy xe', pl, e); return null; });
    if (!got) continue;
    for (let j = 0; j < got.length; j++) {
      const i = pending[j]!;
      const key = `gt:${d.id}:${i + 1}`;
      const f = got[j]!;
      const sig = sigFor(i);
      const hash = await sha256Hex(f.blob);
      const cur = saved.get(key);
      const sameHash = byHash.get(`${folder}|${hash}`);
      const step = planFile({ cur, sig, sameHash });
      const what = `${label}${d.doc_no ? ` · số ${d.doc_no}` : ''}`;
      const note = `${what} [${key}] sig:${sig} h:${hash}`;
      const name = `${pl} · ${label}${d.doc_no ? ` · ${d.doc_no}` : ''}`;
      try {
        if (step.kind === 'keep') { keep.add(step.id); kept++; continue; }
        if (step.kind === 'touch') {
          // Cùng nội dung, đổi thông tin (số, ngày, hạn): cập nhật bản đang có, không tạo bản mới
          const { error } = await supabase.from('archive_items').update({ name, note, expires_on: d.expires_on }).eq('id', step.id);
          if (error) console.warn('Cập nhật giấy xe', pl, error.message);
          else saved.set(key, { id: step.id, folderId: folder, sig, hash, key });
          keep.add(step.id);
          kept++;
          continue;
        }
        if (step.kind === 'reuse') {
          // Nội dung đã có sẵn trong thư mục: không tải lên lần nữa
          keep.add(step.id);
          kept++;
          if (step.supersede) { hide.add(step.supersede); dropFromHash(step.supersede); saved.delete(key); }
          continue;
        }
        // upload: nội dung mới hoặc giấy đổi – bản cũ của khóa này (nếu có) được Drive/Edge ẩn và giữ lại
        const res = await drive<{ id: string }>({
          action: 'put', folder_id: folder, name,
          file_name: `${slug(pl)}_${d.doc_type}_${i + 1}.${f.ext}`, mime: f.mime, data: f.base64,
          expires_on: d.expires_on, note,
          replace_id: step.replaceId,
        });
        if (step.replaceId) dropFromHash(step.replaceId);
        const row = { id: res.id, folderId: folder, sig, hash, key };
        saved.set(key, row);
        byHash.set(`${folder}|${hash}`, row);
        keep.add(res.id);
        n++;
      } catch (e) {
        fail++;
        console.warn('Tự lưu giấy xe', pl, label, e);
        if (fail >= 3 && n === 0) throw e;   // lỗi liên tiếp (mất kết nối Drive): dừng
      }
    }
  }

  // Giấy đã bị thay bằng giấy mới (is_current = false): bản đã lưu chuyển thành bản cũ, giữ lại.
  // Bản nào đang được một tệp hiện hành dùng lại (trùng nội dung) thì KHÔNG ẩn.
  const staleIds = [...new Set([...saved.keys()].map((k) => k.split(':')[1]!))].filter((id) => !current.has(id));
  const toHide = new Set<string>(hide);
  if (staleIds.length) {
    const { data: rows } = await supabase.from('documents').select('id, is_current').in('id', staleIds);
    const old = new Set(((rows ?? []) as { id: string; is_current: boolean }[]).filter((r) => r.is_current === false).map((r) => r.id));
    for (const [k, v] of saved) if (old.has(k.split(':')[1]!)) toHide.add(v.id);
  }
  const ids = [...toHide].filter((id) => !keep.has(id));
  if (ids.length) {
    const { error } = await supabase.from('archive_items').update({ is_old: true }).in('id', ids);
    if (error) console.warn('Ẩn bản cũ giấy xe', error.message);
  }
  if (fail && !n) throw new Error('Không lưu được giấy tờ xe');
  return { saved: n, kept, failed: fail };
}

