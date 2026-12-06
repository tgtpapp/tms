// Giấy tờ lái xe và giấy tờ công ty → Lưu trữ hồ sơ, tự động (cùng cách với giấy tờ xe – vehicleDocArchive.ts):
//   <năm cấp> / 02. Nhân sự / Bằng lái, giấy khám sức khỏe / <họ tên lái xe> / <tệp>   [ns:<id giấy>:<stt tệp>]
//   <năm>     / 01. Pháp lý công ty / Giấy phép kinh doanh vận tải / <tệp>            [cty:gpkd:<stt tệp>]
//   <năm>     / 01. Pháp lý công ty / Con dấu, chữ ký số / <tệp>                      [cty:condau:<stt tệp>]
// Tên hiển thị: Loại giấy – Tên – Số giấy – Hết hạn dd/mm/yyyy (giấy không thời hạn: "không thời hạn").
// Năm: năm cấp giấy (ngày cấp → hiệu lực từ → năm tạo). Giấy công ty không có ngày cấp, con dấu và ảnh giấy: năm tệp được cập nhật lần cuối.
// Quy tắc không trùng (như vehicleDocPlan.ts): nội dung trùng thì dùng lại bản đã có; giấy đổi thì bản mới THAY bản cũ đúng chỗ,
// bản cũ được ẩn (vẫn giữ, không xóa); giấy không còn hiện hành thì bản đã lưu được ẩn.
import { drive } from './drive';
import { ensurePath } from './dispatchPapers';
import { loadStoredFiles } from './documents';
import { docTypeOf } from './docTypes';
import { fetchAll, supabase } from './supabase';
import { planFile, type SavedRow } from './vehicleDocPlan';

const STAFF_FOLDER = ['02. Nhân sự', 'Bằng lái, giấy khám sức khỏe'];
const CO_FOLDER = '01. Pháp lý công ty';
const STAFF_TYPES = ['gplx', 'kham_suc_khoe'];

interface StaffDoc {
  id: string; staff_id: string; doc_type: string; doc_no: string | null; issued_on: string | null; valid_from: string | null;
  expires_on: string | null; files: string[] | null; created_at: string;
}

/** Mã ngắn ổn định (chữ thường + số) để nhận biết nội dung đã đổi. */
const sigOf = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
const slug = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
const vnYear = (iso: string) => new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(0, 4);
const dmy = (s: string | null) => (s ? s.split('-').reverse().join('/') : '');

async function sha256Hex(blob: Blob): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Khóa, dấu và mã nội dung trong ghi chú của bản đã lưu (khóa dạng ns:… hoặc cty:…). */
function parseNote(note: string | null | undefined): { key: string | null; sig: string; hash: string | null } {
  const t = note ?? '';
  return {
    key: /\[((?:ns|cty):[^\]]+)\]/.exec(t)?.[1] ?? null,
    sig: /sig:([a-z0-9]+)/.exec(t)?.[1] ?? '',
    hash: /h:([0-9a-f]{64})/.exec(t)?.[1] ?? null,
  };
}

/** Một giấy cần lưu: có thể gồm nhiều tệp (mặt trước, mặt sau). */
interface Job {
  prefix: 'ns' | 'cty';
  id: string;                  // id giấy (documents.id) hoặc gpkd / condau
  year: string;                // năm thư mục
  folder: string[];            // thư mục con (sau năm)
  label: string;               // loại giấy
  who: string;                 // tên người hoặc công ty
  no: string | null;           // số giấy
  tail: string | null;         // phần hết hạn
  issued: string | null;       // ngày cấp (yyyy-mm-dd) – dùng cho ghi chú [ngay:…] để Lưu trữ xếp đúng ngày
  expires: string | null;      // hạn (cột expires_on)
  stamp: string;               // dấu thay đổi của tệp (ngày cập nhật), đưa vào dấu nội dung
  paths: string[];             // tên tệp trên Drive
}

interface Ctx {
  saved: Map<string, SavedRow & { key: string }>;
  byHash: Map<string, SavedRow>;
  seen: Set<string>;           // khóa của mọi tệp còn hiện hành trong lượt này
  keep: Set<string>;           // id bản đang dùng (không ẩn)
  hide: Set<string>;           // bản bị thay bằng nội dung khác (ẩn, giữ lại)
  kept: number; added: number; fail: number;
}

export interface LegalDocSync { saved: number; kept: number; failed: number }

async function runJob(j: Job, c: Ctx): Promise<void> {
  const folderPath = [j.year, ...j.folder].join('/');
  const name = [j.label, j.who, j.no, j.tail].filter((x) => x && String(x).trim()).join(' – ');
  const sigFor = (i: number) => sigOf(JSON.stringify([folderPath, name, j.stamp, j.expires, j.paths[i]]));
  const pending: number[] = [];
  for (let i = 0; i < j.paths.length; i++) {
    const key = `${j.prefix}:${j.id}:${i + 1}`;
    c.seen.add(key);
    const cur = c.saved.get(key);
    if (cur && cur.sig === sigFor(i)) { c.keep.add(cur.id); c.kept++; }
    else pending.push(i);
  }
  if (!pending.length) return;
  let got;
  try { got = await loadStoredFiles(pending.map((i) => j.paths[i]!)); }
  catch (e) { c.fail++; console.warn('Tự lưu giấy', name, e); return; }
  const folder = await ensurePath([j.year, ...j.folder]);
  for (let k = 0; k < got.length; k++) {
    const i = pending[k]!;
    const key = `${j.prefix}:${j.id}:${i + 1}`;
    const f = got[k]!;
    const sig = sigFor(i);
    const hash = await sha256Hex(f.blob);
    const cur = c.saved.get(key);
    const sameHash = c.byHash.get(`${folder}|${hash}`);
    const step = planFile({ cur, sig, sameHash });
    const issuedTag = j.issued ?? `${j.year}-01-01`;
    const note = `${name} [${key}] [ngay:${issuedTag}] sig:${sig} h:${hash}`;
    try {
      if (step.kind === 'keep') { c.keep.add(step.id); c.kept++; continue; }
      if (step.kind === 'touch') {
        // Cùng nội dung, đổi thông tin (số, hạn): cập nhật bản đang có, không tạo bản mới
        const { error } = await supabase.from('archive_items').update({ name, note, expires_on: j.expires }).eq('id', step.id);
        if (error) console.warn('Cập nhật giấy', name, error.message);
        else c.saved.set(key, { id: step.id, folderId: folder, sig, hash, key });
        c.keep.add(step.id); c.kept++;
        continue;
      }
      if (step.kind === 'reuse') {
        // Nội dung đã có sẵn trong thư mục: không tải lên lần nữa
        c.keep.add(step.id); c.kept++;
        if (step.supersede) c.hide.add(step.supersede);
        continue;
      }
      const res = await drive<{ id: string }>({
        action: 'put', folder_id: folder, name,
        file_name: `${slug(j.who)}_${slug(j.label)}_${i + 1}.${f.ext}`, mime: f.mime, data: f.base64,
        expires_on: j.expires, note, replace_id: step.replaceId,
      });
      const row = { id: res.id, folderId: folder, sig, hash, key };
      c.saved.set(key, row);
      c.byHash.set(`${folder}|${hash}`, row);
      c.keep.add(res.id);
      c.added++;
    } catch (e) {
      c.fail++;
      console.warn('Tự lưu giấy', name, e);
      if (c.fail >= 3 && c.added === 0) throw e;   // lỗi liên tiếp (mất kết nối Drive): dừng
    }
  }
}

/** Đồng bộ giấy tờ lái xe (GPLX, khám sức khỏe) và giấy công ty (GPKD vận tải, con dấu) vào Lưu trữ hồ sơ. */
export async function syncLegalDocs(tenantId: string, which: { staff: boolean; company: boolean }): Promise<LegalDocSync> {
  const jobs: Job[] = [];

  if (which.staff) {
    const people = await fetchAll<{ id: string; full_name: string }>(() => supabase.from('staff_members').select('id, full_name').order('id'));
    const name = new Map(people.map((p) => [p.id, p.full_name]));
    const docs = await fetchAll<StaffDoc>(() => supabase.from('documents')
      .select('id, staff_id, doc_type, doc_no, issued_on, valid_from, expires_on, files, created_at')
      .eq('is_current', true).not('staff_id', 'is', null).in('doc_type', STAFF_TYPES).order('id'));
    for (const d of docs) {
      const who = name.get(d.staff_id);
      if (!who || !d.files?.length) continue;
      const issued = d.issued_on ?? d.valid_from;
      jobs.push({
        prefix: 'ns', id: d.id, year: (issued ?? vnYear(d.created_at)).slice(0, 4),
        folder: [...STAFF_FOLDER, who], label: docTypeOf(d.doc_type)?.name ?? d.doc_type, who, no: d.doc_no,
        tail: d.expires_on ? `hết hạn ${dmy(d.expires_on)}` : 'không thời hạn',
        issued, expires: d.expires_on, stamp: '', paths: d.files,
      });
    }
  }

  if (which.company) {
    const { data: t } = await supabase.from('tenants').select('name, legal_name, transport_license_no, transport_license_date').maybeSingle();
    const tt = t as { name: string | null; legal_name: string | null; transport_license_no: string | null; transport_license_date: string | null } | null;
    const who = (tt?.legal_name || tt?.name || '').trim();
    const gpkdPath = `${tenantId}/cong_ty/ho_so/giay_phep.jpg`, sealPath = `${tenantId}/chu_ky/con_dau.png`;
    const { data: fs, error: fe } = await supabase.from('file_store').select('name, updated_at').in('name', [gpkdPath, sealPath]);
    if (fe) throw new Error(fe.message);   // không đọc được danh sách tệp: không ẩn bản đã lưu
    const at = new Map(((fs ?? []) as { name: string; updated_at: string }[]).map((r) => [r.name, r.updated_at]));
    const gpkdAt = at.get(gpkdPath);
    if (gpkdAt && who) {
      jobs.push({
        prefix: 'cty', id: 'gpkd', year: (tt?.transport_license_date ?? '').slice(0, 4) || vnYear(gpkdAt),
        folder: [CO_FOLDER, 'Giấy phép kinh doanh vận tải'], label: 'Giấy phép kinh doanh vận tải', who,
        no: tt?.transport_license_no ?? null, tail: 'không thời hạn', issued: tt?.transport_license_date ?? null,
        expires: null, stamp: gpkdAt, paths: [gpkdPath],
      });
    }
    const sealAt = at.get(sealPath);
    if (sealAt && who) {
      jobs.push({
        prefix: 'cty', id: 'condau', year: vnYear(sealAt),
        folder: [CO_FOLDER, 'Con dấu, chữ ký số'], label: 'Con dấu công ty', who, no: null, tail: null, issued: null,
        expires: null, stamp: sealAt, paths: [sealPath],
      });
    }
  }

  const c: Ctx = { saved: new Map(), byHash: new Map(), seen: new Set(), keep: new Set(), hide: new Set(), kept: 0, added: 0, fail: 0 };
  // Bản đã lưu còn hiện (theo khóa), và theo (thư mục, nội dung) để nhận tệp trùng
  const rows = [
    ...await fetchAll<{ id: string; note: string | null; folder_id: string | null }>(() => supabase.from('archive_items')
      .select('id, note, folder_id').eq('is_old', false).like('note', '%[ns:%').order('id')),
    ...await fetchAll<{ id: string; note: string | null; folder_id: string | null }>(() => supabase.from('archive_items')
      .select('id, note, folder_id').eq('is_old', false).like('note', '%[cty:%').order('id')),
  ];
  for (const r of rows) {
    const p = parseNote(r.note);
    if (!p.key) continue;
    const row = { id: r.id, folderId: r.folder_id, sig: p.sig, hash: p.hash, key: p.key };
    c.saved.set(p.key, row);
    if (p.hash && r.folder_id) c.byHash.set(`${r.folder_id}|${p.hash}`, row);
  }

  for (const j of jobs) await runJob(j, c);

  // Tệp đã lưu nhưng giấy không còn hiện hành (đổi giấy, hết hiệu lực, xóa tệp): ẩn, giữ lại, không xóa
  const toHide = [...new Set([...[...c.saved.values()].filter((r) => !c.seen.has(r.key)).map((r) => r.id), ...c.hide])].filter((id) => !c.keep.has(id));
  if (toHide.length) {
    const { error } = await supabase.from('archive_items').update({ is_old: true }).in('id', toHide);
    if (error) console.warn('Ẩn bản cũ giấy', error.message);
  }
  if (c.fail && !c.added) throw new Error('Không lưu được giấy tờ lái xe / công ty');
  return { saved: c.added, kept: c.kept, failed: c.fail };
}
