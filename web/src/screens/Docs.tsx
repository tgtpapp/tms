// Văn bản: sổ công văn / quyết định / thông báo có số. Soạn → xem trước → Lưu & cấp số (001 trở đi, mỗi loại 1 dãy theo năm,
// không trùng; số đã xóa được cấp lại theo số nhỏ nhất còn trống) → xem / in, lưu PDF vào Lưu trữ hồ sơ. Xóa: bỏ hẳn, số trống lại (không còn trạng thái "đã hủy").
import { LogoDocCheck } from '../components/LogoPrefCheck';
import { confirmInApp } from '../lib/confirm';
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from '../components/Modal';
import { PaperView } from '../components/ProfilePapers';
const WordEditor = lazy(() => import('../components/WordEditor').then((m) => ({ default: m.WordEditor })));   // trình soạn tự soạn nạp khi mở văn bản tự soạn
import { fmtDate, today } from '../components/Documents';
import { resetFolders } from '../lib/dispatchPapers';
import { DON_VI_KEY, TINH_MAC_DINH, TINH_OPTIONS, donViOf } from '../lib/csgtUnits';
import { shrinkPhoto } from '../lib/documents';
import { conDauBat } from '../lib/signatures';
import { putFile } from '../lib/fileStore';
import {
  CODE_NAME, autoTitle, bienBanDataUrl, blobDataUrl, codeLabel, defaults, docPages, giayNumLabel, isWord, loadDocCtx, saveDocPdf, tplOf, tvPage, type Content, type DocCtx, type DocPart, type OfficialDoc, type Template,
} from '../lib/officialDocs';
import { TV_HT, TV_LY_DO, earliest, notice, tvFacts } from '../lib/resignation';
import type { Permissions } from '../lib/permissions';
import { errMsg, rpc, supabase, type AccountContext } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { sanitizeHtml } from '../lib/sanitize';

/** Menu soạn văn bản mới: nhóm gọn, tên ngắn. Điện thoại: khay trượt từ dưới lên; tablet / máy tính: thả xuống dưới nút. */
const MENU: [string, [Template, string][]][] = [
  ['Quyết định', [['qd_bo_nhiem', 'Bổ nhiệm người điều hành vận tải'], ['qd_atgt', 'Thành lập Ban An toàn giao thông'],
    ['qd_giam_sat', 'Giao nhiệm vụ giám sát ATGT (kèm hồ sơ theo dõi)'], ['qd_thoi_viec', 'Thôi việc (kèm đơn xin nghỉ việc)'], ['quyet_dinh', 'Quyết định khác']]],
  ['Kế hoạch bảo dưỡng', [['qd_bd_nam', 'Quyết định ban hành kế hoạch năm (HS-01)'], ['ke_hoach_bd', 'Kế hoạch tổng thể năm (HS-02)']]],
  ['Văn bản hành chính', [['cong_van', 'Công văn'], ['thong_bao', 'Thông báo'], ['qd_bo_nhiem', 'Quyết định bổ nhiệm'], ['qd_atgt', 'Quyết định ATGT'], ['qd_giam_sat', 'Quyết định giao nhiệm vụ giám sát'], ['quyet_dinh', 'Quyết định khác']]],
  ['Văn bản kinh doanh', [['thong_bao_gia_ve_tet', 'Thông báo giá vé Tết'], ['ke_khai_gia_tet', 'Hồ sơ kê khai giá vé Tết']]],
  ['Biểu mẫu / chứng từ', [['giay_xac_nhan', 'Giấy xác nhận + giấy giới thiệu'], ['noi_quy_ld', 'Quyết định ban hành + Nội quy lao động']]],
  ['Hợp đồng', [['hd_bai_xe', 'Thuê bãi đậu xe']]],
  ['Tự soạn từ file Word / AI', [['word_qd', 'Quyết định'], ['word_cv', 'Công văn'], ['word_tb', 'Thông báo']]],
];
function NewDocMenu({ onPick }: { onPick: (t: Template) => void }) {
  const [open, setOpen] = useState(false);
  const [activeGroup, setActiveGroup] = useState('Văn bản kinh doanh');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('keydown', esc);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);
  const selected = MENU.find(([group]) => group === activeGroup)?.[1] ?? [];
  return (
    <div className="pick-menu" ref={box}>
      <button type="button" className="btn primary" aria-label="Soạn văn bản mới" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>+ Soạn văn bản</button>
      {open && createPortal(
        <div className="docs-pick-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <section className="docs-pick-pop" role="dialog" aria-modal="true" aria-label="Soạn văn bản mới">
            <header className="docs-pick-head"><b>Soạn văn bản mới</b><button type="button" className="btn small link" onClick={() => setOpen(false)}>Đóng</button></header>
            <div className="docs-pick-content">
              <div className="docs-pick-tabs" role="tablist" aria-label="Nhóm văn bản">
                {MENU.map(([group]) => (
                  <button key={group} type="button" role="tab" aria-selected={activeGroup === group} className={activeGroup === group ? 'btn primary small' : 'btn small'}
                    onClick={() => setActiveGroup(group)}>{group}</button>
                ))}
              </div>
              <div className="docs-pick-templates" role="tabpanel" aria-label={activeGroup}>
                {selected.map(([key, name]) => (
                  <button key={key} type="button" role="menuitem" data-tpl={key} title={tplOf(key).name}
                    className="btn" onClick={() => { setOpen(false); onPick(key); }}>{name}</button>
                ))}
              </div>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </div>
  );
}
const addDay = (s: string) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
interface Staff { id: string; full_name: string; is_active: boolean; department: string | null }
interface Form { id: string | null; number: string | null; template: Template; signed_on: string; title: string; titleAuto: boolean; staff_id: string; content: Content; req: string; archive: boolean }
type Field = { key: string; label: string; area?: number; type?: string; ph?: string; hint?: string; options?: [string, string][]; list?: boolean };

/** Bảng giá vé hiện hành của tenant đang đăng nhập. RLS giới hạn dữ liệu theo app.current_tenant_id(); không dùng dữ liệu nhà xe khác. */
async function loadNoticeFareAppendix(at: string): Promise<{ route: string; direction: string; from: string; to: string; price: number }[]> {
  const { data: rawTables, error: tableError } = await supabase.from('fare_tables')
    .select('id, route_id, valid_from, valid_to, direction')
    .lte('valid_from', at).or(`valid_to.is.null,valid_to.gte.${at}`)
    .order('valid_from', { ascending: false });
  if (tableError) throw tableError;

  // Phụ lục 01 chỉ tổng hợp chiều đi. Không lấy bảng chiều về hoặc bảng không xác định chiều.
  // Mỗi tuyến lấy bảng chiều đi mới nhất đang hiệu lực tại ngày ký.
  const latest = new Map<string, { id: string; route_id: string; direction: string | null }>();
  for (const row of rawTables ?? []) {
    if (row.direction !== 'di') continue;
    const key = row.route_id;
    if (!latest.has(key)) latest.set(key, { id: row.id, route_id: row.route_id, direction: row.direction });
  }
  const tables = [...latest.values()];
  if (!tables.length) return [];

  const ids = tables.map((x) => x.id), routeIds = [...new Set(tables.map((x) => x.route_id))];
  const [{ data: items, error: itemError }, { data: routes, error: routeError }] = await Promise.all([
    supabase.from('fare_table_items').select('table_id, seq, from_stop_id, to_stop_id, price').in('table_id', ids).order('table_id').order('seq'),
    supabase.from('routes').select('id, name, code').in('id', routeIds).eq('is_active', true),
  ]);
  if (itemError) throw itemError;
  if (routeError) throw routeError;

  const routeById = new Map((routes ?? []).map((x) => [x.id, x]));
  const activeRouteIds = new Set(routeById.keys());
  const tableById = new Map(tables.map((x) => [x.id, x]));
  const validItems = (items ?? []).filter((item) => {
    const table = tableById.get(item.table_id);
    return !!table && activeRouteIds.has(table.route_id);
  });
  const stopIds = [...new Set(validItems.flatMap((x) => [x.from_stop_id, x.to_stop_id].filter(Boolean) as string[]))];
  const { data: stops, error: stopError } = stopIds.length
    ? await supabase.from('stops').select('id, name').in('id', stopIds)
    : { data: [], error: null };
  if (stopError) throw stopError;

  const stopById = new Map((stops ?? []).map((x) => [x.id, x.name]));
  return validItems.map((item) => {
    const table = tableById.get(item.table_id)!;
    const route = routeById.get(table.route_id)!;
    return {
      route: route.name || route.code || 'Tuyến chưa đặt tên',
      direction: table.direction === 'di' ? 'Chiều đi' : table.direction === 've' ? 'Chiều về' : 'Hai chiều',
      from: item.from_stop_id ? (stopById.get(item.from_stop_id) || 'Điểm đón') : 'Toàn tuyến',
      to: item.to_stop_id ? (stopById.get(item.to_stop_id) || 'Điểm trả') : 'Toàn tuyến',
      price: Number(item.price),
    };
  });
}

const FIELDS: Record<Template, Field[]> = {
  qd_bo_nhiem: [
    { key: 'chuc_danh', label: 'Chức danh bổ nhiệm' }, { key: 'hieu_luc', label: 'Có hiệu lực từ ngày', type: 'date', hint: 'Để trống thì lấy ngày ký' },
    { key: 'trinh_do', label: 'Trình độ chuyên môn / chuyên ngành đào tạo' }, { key: 'tham_nien', label: 'Thâm niên trong lĩnh vực vận tải (năm)', type: 'number' },
    { key: 'phu_cap', label: 'Phụ cấp trách nhiệm / tháng (nếu có)', type: 'number' }, { key: 'noi_nhan', label: 'Nơi nhận (mỗi dòng một nơi)', area: 3 },
  ],
  qd_atgt: [
    { key: 'ten_ban', label: 'Tên Ban' }, { key: 'muc_dich', label: 'Mục đích (sau chữ "Xét yêu cầu")' },
    { key: 'thanh_vien', label: 'Thành viên (mỗi dòng: Họ tên | Chức vụ tại công ty | Chức danh trong Ban)', area: 5 },
    { key: 'nhiem_vu', label: 'Nhiệm vụ của Ban (mỗi dòng một nhiệm vụ)', area: 6 }, { key: 'noi_nhan', label: 'Nơi nhận (mỗi dòng một nơi)', area: 2 },
  ],
  qd_giam_sat: [
    { key: 'thoi_han_tu', label: 'Thời hạn thực hiện kể từ ngày', type: 'date', hint: 'Để trống thì lấy ngày hiệu lực' },
    { key: 'hieu_luc', label: 'Quyết định có hiệu lực từ ngày', type: 'date', hint: 'Để trống thì lấy ngày ký. Bộ phận lấy theo Phòng ban trong hồ sơ nhân viên. Căn cứ VBHN 58/VBHN-BXD, NĐ 218/2026 theo mẫu nhà xe: cần xác minh trước khi ký.' },
    { key: 'noi_nhan', label: 'Nơi nhận (mỗi dòng một nơi)', area: 3 },
  ],
  quyet_dinh: [
    { key: 'can_cu', label: 'Căn cứ (mỗi dòng một căn cứ)', area: 3 }, { key: 'dieu', label: 'Các điều (mỗi dòng là 1 Điều, tự đánh Điều 1, Điều 2…)', area: 6 },
    { key: 'noi_nhan', label: 'Nơi nhận (mỗi dòng một nơi)', area: 3 },
  ],
  cong_van: [
    { key: 'kinh_gui', label: 'Kính gửi (mỗi dòng một nơi)', area: 2 }, { key: 'noi_dung', label: 'Nội dung (mỗi dòng một đoạn)', area: 8 },
    { key: 'noi_nhan', label: 'Nơi nhận (mỗi dòng một nơi)', area: 3 },
  ],
  ke_khai_gia_tet: [
    { key: 'ten_tet', label: 'Tên đợt Tết', ph: 'vd: Tết Đinh Mùi 2027', hint: 'Ghi vào tiêu đề: “Dịp …”' },
    { key: 'so_tb', label: 'Số thông báo', ph: 'vd: 002/BKGC-TGTP' },
    { key: 'kinh_gui', label: 'Kính gửi (mỗi dòng một cơ quan)', area: 2, ph: 'vd: Sở Xây dựng tỉnh …' },
    { key: 'gcn', label: 'Giấy chứng nhận kinh doanh (số, ngày cấp, nơi cấp)', ph: 'vd: số ……, cấp ngày ……, nơi cấp ……', hint: 'Không lấy từ app; nhập theo giấy chứng nhận.' },
    { key: 'nguoi_nop', label: 'Họ tên người nộp biểu mẫu (để trống thì lấy giám đốc)', ph: 'vd: Họ tên …' },
    { key: 'ngay_tu', label: 'Áp dụng từ ngày', type: 'date' }, { key: 'ngay_den', label: 'Đến hết ngày', type: 'date' },
    { key: 'tuyen', label: 'Tuyến kê khai (mỗi dòng: Tên tuyến | Quy cách, chất lượng | Giá vé mới | Ghi chú)', area: 6,
      ph: 'vd: BX A ↔ BX B | Xe ghế ngồi | 000.000 | ',
      hint: 'Tên tuyến phải đúng như trong app để tự lấy giá vé cũ. Công ty, địa chỉ, điện thoại, MST và GPKD vận tải lấy từ Cài đặt › Thông tin công ty.' },
    { key: 'ly_do', label: 'Nguyên nhân điều chỉnh (mỗi dòng một ý, để trống thì in dấu ……)', area: 3 },
    { key: 'noi_nhan', label: 'Nơi nhận (mỗi dòng một nơi)', area: 2 },
  ],
  word_qd: [], word_cv: [], word_tb: [], qd_thoi_viec: [],
  giay_xac_nhan: [
    { key: 'tinh_gui', label: 'Tỉnh / thành nơi vi phạm (Công an nhận giấy)', options: TINH_OPTIONS, hint: 'Sắp xếp theo địa giới sau 2025; Phòng CSGT của tỉnh/thành này được tự điền' },
    { key: 'doi_gui', label: 'Đơn vị CSGT nhận giấy (Phòng, Đội hoặc Trạm)', ph: 'Đội CSGT Nam Sài Gòn', list: true, hint: 'Chọn trong gợi ý hoặc gõ tên khác. Bấm "Lưu cho nhà xe" để lần sau hiện sẵn.' },
    { key: 'loai_xe', label: 'Loại xe trên giấy', options: [['oto', 'Ô tô'], ['mo_to', 'Mô tô']] },
    { key: 'bien_so', label: 'Biển số xe', ph: 'vd: 60F-004.05', hint: 'Để trống thì để trống trên giấy, điền tay sau' },
    { key: 'ngay_vp', label: 'Ngày vi phạm (trên thông báo)', type: 'date', hint: 'Để trống thì để trống trên giấy' },
    { key: 'loi_vp', label: 'Lỗi vi phạm (theo thông báo)', area: 2, ph: 'vd: điều khiển xe chạy quá tốc độ từ 10 đến 20 km/h' },
  ],
  noi_quy_ld: [
    { key: 'so_qd', label: 'Số Quyết định ban hành (tùy chọn)', ph: 'Trống: tự đổi /NQ → /QĐ (vd 001/2026/QĐ-…)', hint: 'Số Nội quy tự cấp theo dãy NQ khi lưu. Nếu muốn Quyết định dùng số riêng (vd 01/2026/QĐ-TGTP) thì nhập tại đây.' },
    { key: 'ngay_y_kien', label: 'Ngày lấy ý kiến đại diện người lao động', type: 'date', hint: 'Tự điền vào {Ngày lấy ý kiến} ở căn cứ Quyết định (để trống thì hiện …/…/……).' },
    { key: 'co_quan_ld', label: 'Cơ quan lao động nhận đăng ký', ph: 'vd: Sở Nội vụ tỉnh …', hint: 'Tự điền vào {Cơ quan lao động} ở Nơi nhận. Cần xác minh đúng tên cơ quan hiện hành tại địa phương.' },
    { key: 'kem_qd', label: 'Cách ghi số & dẫn chiếu trên Nội quy', options: [
      ['ca_hai', 'Ghi cả số NQ riêng và dòng "Ban hành kèm theo QĐ…"'],
      ['so_rieng', 'Chỉ ghi số NQ riêng (theo mẫu gốc)'],
      ['kem_qd', 'Ban hành kèm theo QĐ (không số riêng, chuẩn NĐ 30/2020)'],
    ] },
    { key: 'qd_can_cu', label: 'Quyết định — Căn cứ (mỗi dòng một căn cứ)', area: 4, hint: 'Dùng {CÔNG TY} để tự điền tên công ty in hoa, {Ngày lấy ý kiến} cho ngày góp ý.' },
    { key: 'qd_dieu', label: 'Quyết định — Các điều (mỗi dòng một Điều)', area: 4 },
    { key: 'qd_noi_nhan', label: 'Quyết định — Nơi nhận (mỗi dòng một nơi)', area: 3 },
    { key: 'nq_can_cu', label: 'Nội quy — Căn cứ (mỗi dòng một căn cứ)', area: 3 },
    { key: 'nq_noi_dung', label: 'Nội quy — Nội dung chi tiết (8 Chương, 30 Điều)', area: 16, hint: 'Dòng "CHƯƠNG I: …" là tiêu đề chương; "Điều 1. …" là tiêu đề điều; dòng bắt đầu bằng "- " là ý gạch đầu dòng. Tự chia trang A4 không cắt rời tiêu đề Chương/Điều.' },
    { key: 'nq_noi_nhan', label: 'Nội quy — Nơi nhận (mỗi dòng một nơi)', area: 3 },
  ],
  qd_bd_nam: [
    { key: 'nam', label: 'Năm kế hoạch', type: 'number', hint: 'Tiêu đề và Điều 1 lấy năm này' },
    { key: 'can_cu', label: 'Căn cứ (mỗi dòng một căn cứ)', area: 5 },
    { key: 'dieu', label: 'Điều 2 trở đi (mỗi dòng là một Điều, ghi rõ “Điều 2.”, “Điều 3.”…)', area: 6 },
    { key: 'noi_nhan', label: 'Nơi nhận (mỗi dòng một nơi)', area: 3 },
  ],
  ke_hoach_bd: [
    { key: 'nam', label: 'Năm kế hoạch', type: 'number', hint: 'Tiêu đề lấy năm này' },
    { key: 'noi_dung', label: 'Nội dung (mỗi dòng một đoạn; dòng bắt đầu bằng “I.”, “II.” là tiêu đề mục)', area: 14 },
  ],
  hd_bai_xe: [
    { key: 'vai_tro', label: 'Nhà xe là', options: [['thue', 'Bên thuê bãi (Bên B)'], ['cho_thue', 'Bên cho thuê bãi (Bên A)']] },
    { key: 'ben_ten', label: 'Tên bên kia (đơn vị / cá nhân)', ph: 'vd: Bến xe khách Biên Hòa' }, { key: 'ben_dia_chi', label: 'Địa chỉ bên kia' },
    { key: 'ben_mst', label: 'Mã số thuế / Số CCCD bên kia' }, { key: 'ben_dt', label: 'Điện thoại bên kia', type: 'tel' },
    { key: 'ben_dai_dien', label: 'Người đại diện bên kia' }, { key: 'ben_chuc_vu', label: 'Chức vụ người đại diện' },
    { key: 'ben_tk', label: 'Tài khoản ngân hàng bên kia' },
    { key: 'bai_dia_chi', label: 'Địa chỉ bãi đậu xe' }, { key: 'bai_quy_mo', label: 'Diện tích / số chỗ đậu', ph: 'vd: 1.000 m², 20 chỗ' },
    { key: 'so_xe', label: 'Biển số xe đậu (mỗi dòng một xe, để trống nếu không ghi)', area: 3 },
    { key: 'gia', label: 'Giá thuê (đồng/tháng)', type: 'number' }, { key: 'thanh_toan', label: 'Cách thanh toán', area: 2 },
    { key: 'tu_ngay', label: 'Hiệu lực từ ngày', type: 'date', hint: 'Để trống thì lấy ngày ký' }, { key: 'den_ngay', label: 'Đến ngày', type: 'date' },
    { key: 'khac', label: 'Thỏa thuận khác (mỗi dòng một ý, nếu có)', area: 3 },
  ],
  thong_bao: [
    { key: 'noi_dung', label: 'Nội dung (mỗi dòng một đoạn)', area: 8 }, { key: 'noi_nhan', label: 'Nơi nhận (mỗi dòng một nơi)', area: 3 },
  ],
  thong_bao_gia_ve_tet: [
    { key: 'noi_dung', label: 'Nội dung thông báo (mỗi dòng một đoạn)', area: 8 }, { key: 'noi_nhan', label: 'Nơi nhận (mỗi dòng một nơi)', area: 3 },
  ],
};

export function DocsScreen({ ctx, perms }: { ctx: AccountContext; perms: Permissions }) {
  const toast = useToast();
  const tenantId = ctx.tenant_id ?? '';
  const me = useMemo(() => ({ id: ctx.user_id, name: ctx.full_name ?? '' }), [ctx.user_id, ctx.full_name]);
  const canArchive = perms.has('archive.add');
  const canAdd = perms.has('doc.add');
  const canEdit = perms.has('doc.edit');
  const [docs, setDocs] = useState<OfficialDoc[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [year, setYear] = useState(today().slice(0, 4));
  const [code, setCode] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | OfficialDoc['status']>('all');
  const [q, setQ] = useState('');
  const [f, setF] = useState<Form | null>(null);
  const [conDau, setConDau] = useState(true);   // công tắc chung "In con dấu" (Cấu hình)
  useEffect(() => { void conDauBat().then(setConDau); }, []);
  const [view, setView] = useState<{ title: string; pages: string[]; sheet: boolean; fit1: boolean } | null>(null);
  const [busy, setBusy] = useState('');
  const [noi, setNoi] = useState('');
  const [director, setDirector] = useState('');
  // Nghỉ việc: hồ sơ người được chọn (tính ngày báo trước, thâm niên…), ngày nghỉ người dùng đã tự sửa thì không tự gợi ý nữa
  const [tv, setTv] = useState<DocCtx | null>(null);
  const [tvTouched, setTvTouched] = useState(false);
  // Giấy xác nhận: ảnh biên bản vừa chọn (chưa lưu) và ảnh biên bản đã đính kèm (xem trước)
  const [bbNew, setBbNew] = useState<{ blob: Blob; url: string } | null>(null);
  const [bbSaved, setBbSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [d, s, t, g] = await Promise.all([
      supabase.from('official_docs').select('id, template, code, year, seq, number, signed_on, title, staff_id, content, status, cancel_reason, created_at').order('year', { ascending: false }).order('code').order('seq', { ascending: false }),
      supabase.from('staff_members').select('id, full_name, is_active, department').order('full_name'),
      supabase.from('tenants').select('address').maybeSingle(),
      supabase.from('tenant_settings').select('value').eq('key', 'cong_ty.giam_doc').maybeSingle(),
    ]);
    if (d.error) return toast('error', d.error.message);
    setDocs((d.data ?? []) as OfficialDoc[]);
    setStaff((s.data ?? []) as Staff[]);
    setNoi(String((t.data as { address?: string | null } | null)?.address ?? '').split(',').pop()?.trim().replace(/^(tỉnh|thành phố|tp\.?)\s*/i, '') ?? '');
    setDirector(String((g.data as { value?: unknown } | null)?.value ?? ''));
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  const years = [...new Set([today().slice(0, 4), ...docs.map((x) => String(x.year))])].sort().reverse();
  const ql = q.trim().toLowerCase();
  const shown = docs.filter((x) => String(x.year) === year && (!code || x.code === code)
    && (statusFilter === 'all' || x.status === statusFilter)
    && (!ql || [x.number, x.title, staff.find((s) => s.id === x.staff_id)?.full_name].join(' ').toLowerCase().includes(ql)));
  const nameOf = (id: string | null) => (id ? staff.find((s) => s.id === id)?.full_name ?? '' : '');

  function startNew(t: Template) {
    const content = defaults(t, noi, director);
    if (t === 'qd_thoi_viec') { content.ngay_don = today(); content.cap_nhat = perms.has('staff.edit') ? '1' : ''; }
    setTv(null); setTvTouched(false); setBbNew(null); setPvTab(t === 'giay_xac_nhan' ? 'xn' : t === 'noi_quy_ld' ? 'nq_qd' : 'qd');
    setF({ id: null, number: null, template: t, signed_on: today(), title: autoTitle(t, content), titleAuto: true, staff_id: '', content, req: crypto.randomUUID(), archive: canArchive });
  }
  function startEdit(d: OfficialDoc) {
    setF({ id: d.id, number: d.number, template: d.template, signed_on: d.signed_on, title: d.title, titleAuto: false, staff_id: d.staff_id ?? '',
      content: { ...defaults(d.template, noi, director), ...d.content }, req: crypto.randomUUID(), archive: canArchive });
    setTv(null); setTvTouched(true); setBbNew(null); setPvTab(d.template === 'giay_xac_nhan' ? 'xn' : d.template === 'noi_quy_ld' ? 'nq_qd' : 'qd');
  }
  // Nghỉ việc: đổi người → tải hồ sơ, gợi ý ngày nghỉ sớm nhất hợp lệ theo số ngày báo trước
  useEffect(() => {
    if (!f || f.template !== 'qd_thoi_viec' || !f.staff_id) { setTv(null); return; }
    let on = true;
    void loadDocCtx(tenantId, me, f.staff_id).then((x) => { if (on) setTv(x); }).catch((e) => toast('error', errMsg(e)));
    return () => { on = false; };
  }, [f?.template, f?.staff_id, tenantId, me, toast]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!tv?.person || tvTouched || !f || f.template !== 'qd_thoi_viec') return;
    const c = f.content;
    const v = c.hinh_thuc === 'hethan' && tv.person.hd?.end ? addDay(tv.person.hd.end) : c.ngay_don ? earliest(tv.person, c.ngay_don, tv.offSat) : '';
    if (v && v !== c.ngay_nghi) setC('ngay_nghi', v);
  }, [tv, tvTouched, f?.content.ngay_don, f?.content.hinh_thuc]);   // eslint-disable-line react-hooks/exhaustive-deps
  /** Sửa tự do: đưa bản đang dựng từ mẫu vào khung soạn (sửa từng chữ, mở Word, nhờ AI) */
  async function freeEdit(w: 'don' | 'qd') {
    if (!f) return;
    if (!f.staff_id) return toast('error', 'Chọn người nghỉ việc trước');
    try {
      const x = tv ?? await loadDocCtx(tenantId, me, f.staff_id);
      setC(w === 'don' ? 'html_don' : 'html_qd', tvPage(w, '', f.signed_on, f.title, f.content, x, true).replace(/^<div[^>]*>|<\/div>$/g, ''));
    } catch (e) { toast('error', errMsg(e)); }
  }
  // Biên bản đã đính kèm (xem trước): tải theo tên khi mở văn bản; đóng form thì bỏ ảnh xem trước
  const bbName = f?.template === 'giay_xac_nhan' ? (f.content.bien_ban ?? '') : '';
  useEffect(() => {
    if (!bbName) { setBbSaved(null); return; }
    let on = true;
    void bienBanDataUrl(bbName).then((u) => { if (on) setBbSaved(u); }).catch((e) => { if (on) { setBbSaved(null); toast('error', errMsg(e)); } });
    return () => { on = false; };
  }, [bbName, toast]);
  useEffect(() => { if (!f) { setBbNew(null); setBbSaved(null); } }, [f]);
  async function pickBienBan(file: File | undefined) {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return toast('error', 'Biên bản chỉ nhận ảnh JPG, PNG hoặc WEBP');
    if (file.size > 15 * 1024 * 1024) return toast('error', 'Ảnh quá lớn (tối đa 15 MB)');
    try {
      const blob = await shrinkPhoto(file);   // thu nhỏ, giữ nguyên khung giấy
      setBbNew({ blob, url: await blobDataUrl(blob) });
    } catch (e) { toast('error', errMsg(e)); }
  }
  const bbImg = bbNew?.url ?? bbSaved;
  const setC = (k: string, v: string) => setF((x) => {
    if (!x) return x;
    const content = { ...x.content, [k]: v };
    return { ...x, content, title: x.titleAuto && autoTitle(x.template, content) ? autoTitle(x.template, content) : x.title };
  });

  async function preview(t: Template, number: string, signed: string, title: string, content: Content, staffId: string | null, only?: DocPart, img?: string | null) {
    setBusy('Đang dựng văn bản…');
    try {
      const x = await loadDocCtx(tenantId, me, staffId, (content.gd_staff_id as string | undefined) || null);
      const hasFareSnapshot = content.phu_luc_gia_ve_ngay === signed && typeof content.phu_luc_gia_ve === 'string';
      const renderContent = t === 'thong_bao_gia_ve_tet' && !hasFareSnapshot
        ? { ...content, phu_luc_gia_ve: JSON.stringify(await loadNoticeFareAppendix(signed)), phu_luc_gia_ve_ngay: signed }
        : content;
      // img: ảnh biên bản (undefined = lấy theo biên bản đã đính kèm trong văn bản)
      const im = img !== undefined ? img : t === 'giay_xac_nhan' && content.bien_ban ? await bienBanDataUrl(content.bien_ban) : null;
      const part = only === 'don' ? 'Đơn xin nghỉ việc'
        : only === 'qd' ? 'Quyết định thôi việc'
        : only === 'xn' ? 'Giấy xác nhận'
        : only === 'gt' ? 'Giấy giới thiệu'
        : only === 'bb' ? 'Biên bản đính kèm'
        : only === 'nq_qd' ? 'Quyết định ban hành Nội quy lao động'
        : only === 'nq_nd' ? 'Nội quy lao động'
        : tplOf(t).name;
      const shownNo = t === 'giay_xac_nhan' && (only === 'xn' || only === 'gt') ? giayNumLabel(number, only) : number;
      setView({ title: `${part} · ${shownNo}`, pages: docPages(t, number, signed, title, renderContent, x, only, im), sheet: isWord(t), fit1: t === 'ke_khai_gia_tet' });
    } catch (e) { toast('error', errMsg(e)); } finally { setBusy(''); }
  }
  async function archive(d: OfficialDoc) {
    resetFolders();
    await saveDocPdf(d, await loadDocCtx(tenantId, me, d.staff_id, (d.content.gd_staff_id as string | undefined) || null));
  }

  async function save() {
    if (!f) return;
    if (!f.signed_on || !f.title.trim()) return toast('error', 'Nhập ngày ký và trích yếu');
    if (f.template === 'qd_bo_nhiem' && !f.staff_id) return toast('error', 'Chọn người được bổ nhiệm');
    if (f.template === 'qd_giam_sat' && !f.staff_id) return toast('error', 'Chọn người được giao nhiệm vụ giám sát');
    if (f.template === 'giay_xac_nhan' && !f.staff_id) return toast('error', 'Chọn người điều khiển xe vi phạm');
    if (f.template === 'qd_thoi_viec' && (!f.staff_id || !f.content.ngay_nghi)) return toast('error', 'Chọn người nghỉ việc và nhập ngày nghỉ');
    if (isWord(f.template) && !(f.content.html ?? '').replace(/<[^>]+>|&nbsp;/g, '').trim()) return toast('error', 'Văn bản đang trống: mở file Word, gõ nội dung hoặc nhờ AI soạn');
    setBusy(f.id ? 'Đang lưu…' : 'Đang cấp số…');
    try {
      let content = f.content;
      if (f.template === 'thong_bao_gia_ve_tet' && !(content.phu_luc_gia_ve_ngay === f.signed_on && typeof content.phu_luc_gia_ve === 'string')) {
        const fares = await loadNoticeFareAppendix(f.signed_on);
        content = { ...content, phu_luc_gia_ve: JSON.stringify(fares), phu_luc_gia_ve_ngay: f.signed_on };
      }
      if (f.template === 'giay_xac_nhan' && bbNew) {
        // Biên bản mới: lưu ảnh vào kho file trước; tên theo mã văn bản hoặc mã yêu cầu (lưu lại không tạo bản trùng)
        const name = `${tenantId}/van_ban/bien_ban/${f.id ?? f.req}.jpg`;
        setBusy('Đang lưu biên bản…');
        await putFile(name, bbNew.blob, 'image/jpeg');
        content = { ...content, bien_ban: name };
        setBusy(f.id ? 'Đang lưu…' : 'Đang cấp số…');
      }
      const r = await rpc<{ id: string; number: string }>('save_official_doc', {
        p_id: f.id, p_template: f.template, p_signed_on: f.signed_on, p_title: f.title.trim(), p_staff_id: f.staff_id || null, p_content: content, p_request_id: f.id ? null : f.req,
      });
      toast('ok', f.id ? `Đã lưu văn bản số ${r.number}` : `Đã cấp số ${r.number}`);
      if (f.template === 'qd_thoi_viec' && f.content.cap_nhat === '1' && perms.has('staff.edit')) {
        try { await rpc('mark_staff_left', { p_staff_id: f.staff_id, p_left_on: f.content.ngay_nghi }); toast('ok', `Đã chuyển hồ sơ ${nameOf(f.staff_id)} sang Nghỉ việc`); }
        catch (e) { toast('error', `Chưa chuyển được hồ sơ sang Nghỉ việc: ${errMsg(e)}`); }
      }
      if (f.archive) {
        setBusy('Đang lưu PDF vào hồ sơ…');
        const { data } = await supabase.from('official_docs').select('id, template, code, year, seq, number, signed_on, title, staff_id, content, status, cancel_reason, created_at').eq('id', r.id).single();
        try { await archive(data as OfficialDoc); toast('ok', `Đã lưu văn bản ${r.number} vào hồ sơ`); }
        catch (e) { toast('error', `Đã cấp số ${r.number} nhưng chưa lưu được vào hồ sơ: ${errMsg(e)}`); }
      }
      setF(null);
      await load();
    } catch (e) { toast('error', errMsg(e)); } finally { setBusy(''); }
  }
  // Xóa hẳn văn bản. Số đã xóa trở thành trống, văn bản mới sẽ được cấp lại đúng số này.
  async function remove(d: OfficialDoc) {
    if (!await confirmInApp(`Xóa hẳn văn bản số ${d.number}?\nKhông hoàn tác được. Số ${d.number} sẽ trống và có thể được cấp cho văn bản mới.`)) return;
    try { await rpc('delete_official_doc', { p_id: d.id }); toast('ok', `Đã xóa văn bản ${d.number}`); await load(); }
    catch (e) { toast('error', errMsg(e)); }
  }
  async function saveOne(d: OfficialDoc) {
    setBusy(`Đang lưu ${d.number} vào hồ sơ…`);
    try { await archive(d); toast('ok', `Đã lưu văn bản ${d.number} vào hồ sơ`); }
    catch (e) { toast('error', errMsg(e)); } finally { setBusy(''); }
  }

  const pendingNo = (x: Form) => x.number ?? `......./${x.signed_on.slice(0, 4)}/${codeLabel(tplOf(x.template).code)}-......`;
  // Xem trước bên cạnh khi soạn (như app cũ): văn bản 2 phần (đơn + quyết định, xác nhận + giới thiệu, QĐ + nội quy) xem theo thẻ
  const [pctx, setPctx] = useState<DocCtx | null>(null);
  const [pvTab, setPvTab] = useState<DocPart>('qd');
  const fStaff = f?.staff_id ?? null, fOpen = !!f, fGd = (f?.content.gd_staff_id as string | undefined) || null;
  useEffect(() => {
    if (!fOpen) { setPctx(null); return; }
    let on = true;
    void loadDocCtx(tenantId, me, fStaff || null, fGd).then((x) => { if (on) setPctx(x); }).catch(() => undefined);
    return () => { on = false; };
  }, [fOpen, fStaff, fGd, tenantId, me]);
  // Khung xem trước: mỗi trang thu/phóng vừa đúng bề ngang khung (không còn zoom cố định → không viền trống hai bên)
  const pvBox = useRef<HTMLElement | null>(null);
  const fitPv = useCallback(() => {
    const box = pvBox.current;
    if (!box) return;
    const cs = getComputedStyle(box), room = box.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    box.querySelectorAll<HTMLElement>(':scope > .lenh.dp').forEach((el) => {
      el.style.zoom = '1';
      el.style.maxWidth = 'none';   // .lenh có max-width:100% → phải bỏ để đo đúng khổ giấy thật
      const w = el.offsetWidth;
      el.style.maxWidth = '';
      el.style.zoom = w > room && room > 0 ? String(room / w) : '1';
    });
  }, []);
  const setPvBox = useCallback((el: HTMLElement | null) => { pvBox.current = el; fitPv(); }, [fitPv]);
  // Nạp bảng giá theo tenant và ngày ký để bản xem trước bên cạnh cũng có phụ lục; dữ liệu được snapshot vào nội dung văn bản.
  useEffect(() => {
    if (!f || f.template !== 'thong_bao_gia_ve_tet') return;
    // Văn bản đã có snapshot cùng ngày ký thì không được tự thay bằng bảng giá mới.
    if (f.content.phu_luc_gia_ve_ngay === f.signed_on && typeof f.content.phu_luc_gia_ve === 'string') return;
    let active = true;
    const requestId = f.req, date = f.signed_on;
    void loadNoticeFareAppendix(date).then((rows) => {
      if (!active) return;
      setF((current) => current?.req === requestId
        ? { ...current, content: { ...current.content, phu_luc_gia_ve: JSON.stringify(rows), phu_luc_gia_ve_ngay: date } }
        : current);
    }).catch((e) => { if (active) toast('error', `Không tải được bảng giá vé của nhà xe: ${errMsg(e)}`); });
    return () => { active = false; };
  }, [f?.template, f?.signed_on, f?.req, tenantId, toast]);
  const livePages = useMemo(() => {
    if (!f || !pctx) return [];
    const tab = f.template === 'giay_xac_nhan' && pvTab === 'bb' && !bbImg ? 'xn' : pvTab;
    const isTabbed = f.template === 'qd_thoi_viec' || f.template === 'giay_xac_nhan' || f.template === 'noi_quy_ld';
    try { return docPages(f.template, pendingNo(f), f.signed_on, f.title, f.content, pctx, isTabbed ? tab : undefined, bbImg); } catch { return []; }
  }, [f, pctx, pvTab, bbImg]);   // eslint-disable-line react-hooks/exhaustive-deps
  // đo lại khi trang xem trước đổi (nội dung/tab) hoặc khi đổi cỡ màn hình
  useLayoutEffect(() => {
    fitPv();
    window.addEventListener('resize', fitPv);
    return () => window.removeEventListener('resize', fitPv);
  }, [fitPv, livePages]);
  const fields = f ? FIELDS[f.template] : [];
  // Đơn vị CSGT tự thêm của nhà xe (theo tỉnh/thành), lưu trong cấu hình nhà xe
  const [dvSaved, setDvSaved] = useState<Record<string, string[]>>({});
  useEffect(() => {
    void supabase.from('tenant_settings').select('value').eq('key', DON_VI_KEY).maybeSingle().then(({ data }) => {
      if (data?.value && typeof data.value === 'object' && !Array.isArray(data.value)) setDvSaved(data.value as Record<string, string[]>);
    });
  }, []);
  async function saveDonVi() {
    if (!f) return;
    const tinh = (f.content.tinh_gui as string | undefined) || TINH_MAC_DINH;
    const dv = ((f.content.doi_gui as string | undefined) ?? '').trim().replace(/\s+/g, ' ');
    if (!dv || donViOf(tinh, dvSaved).includes(dv)) return;
    const next = { ...dvSaved, [tinh]: [...(dvSaved[tinh] ?? []), dv] };
    const { error } = await supabase.from('tenant_settings').upsert([{ key: DON_VI_KEY, value: next }], { onConflict: 'tenant_id,key' });
    if (error) return toast('error', /row-level|42501|permission/i.test(error.message) ? 'Chỉ người có quyền Cấu hình mới lưu được đơn vị cho nhà xe' : errMsg(error));
    setDvSaved(next);
    toast('ok', `Đã lưu "${dv}" vào danh sách ${tinh}`);
  }
  /** Form Nghỉ việc (như app cũ) + sửa tự do từng mẫu */
  function tvForm() {
    if (!f) return null;
    const c = f.content, p = tv?.person ?? null, k = p ? notice(p) : null;
    const min = p && c.ngay_don ? earliest(p, c.ngay_don, tv!.offSat) : '';
    const x = p ? tvFacts(p, c, tv!.offSat) : null;
    const thieu = c.hinh_thuc === 'don' && !!c.ngay_nghi && !!min && c.ngay_nghi < min;
    const others = staff.filter((s) => s.is_active && s.id !== f.staff_id);
    const dept = staff.find((s) => s.id === f.staff_id)?.department ?? null;
    const inp = (key: string, label: string, type = 'text', ph = '', list = '') => (
      <label>{label}<input type={type} value={c[key] ?? ''} list={list || undefined} placeholder={ph}
        onChange={(e) => { if (key === 'ngay_nghi') setTvTouched(true); setC(key, e.target.value); }} /></label>
    );
    const free = (w: 'don' | 'qd', name: string) => {
      const key = w === 'don' ? 'html_don' : 'html_qd', on = !!(c[key] ?? '').replace(/<[^>]+>|&nbsp;/g, '').trim();
      return (
        <div className="tv-free">
          <div className="actions">
            {!on && <button type="button" className="btn small" onClick={() => void freeEdit(w)}>✏️ Sửa tự do {name}</button>}
            {on && <button type="button" className="btn small" onClick={async () => { if (await confirmInApp(`Bỏ các chỗ đã sửa tay, dựng lại ${name} từ thông tin đã nhập?`)) setC(key, ''); }}>↺ Dựng lại {name} theo mẫu</button>}
          </div>
          {on && <>
            <p className="small muted">Đang sửa tự do {name}: các ô nhập phía trên không còn tự thay vào {name} này. Sửa trực tiếp, mở file Word hoặc gõ yêu cầu cho AI soạn lại.</p>
            <Suspense fallback={<p className="upload">Đang mở trình soạn thảo…</p>}><WordEditor html={c[key] ?? ''} onChange={(h) => setF((y) => (y ? { ...y, content: { ...y.content, [key]: h } } : y))} /></Suspense>
          </>}
        </div>
      );
    };
    return (
      <>
        {p && (
          <div className={`tv-info${thieu ? ' warn' : ''}`}>
            <div><b>{k!.txt}</b>{c.hinh_thuc === 'thoathuan' ? ' (thỏa thuận thì không bắt buộc)' : ''}.{p.hd ? ` HĐLĐ số ${p.hd.number}.` : ' Chưa có hợp đồng lao động trong app.'}</div>
            {min && c.hinh_thuc === 'don' && <div>Ngày nghỉ sớm nhất hợp lệ: <b>{fmtDate(min)}</b> {thieu ? <span className="badge suspended">Thiếu báo trước</span> : <span className="badge">Đủ thời hạn báo trước</span>}</div>}
            {c.hinh_thuc === 'hethan' && p.hd?.end && <div>Hợp đồng hết hạn ngày <b>{fmtDate(p.hd.end)}</b>.</div>}
            {x?.tn && <div>Thời gian làm việc: <b>{x.tn}</b>{p.joined ? ` (từ ${fmtDate(p.joined)})` : ''}.</div>}
            {x?.han && <div>Hạn thanh toán lương, phép, trợ cấp và chốt BHXH: <b>{fmtDate(x.han)}</b> (14 ngày làm việc).</div>}
          </div>
        )}
        <datalist id="tv-staff">{[...others].sort((a, b) => Number(b.department === dept) - Number(a.department === dept)).map((s) => <option key={s.id} value={s.full_name} />)}</datalist>
        <h3>Đơn xin nghỉ việc</h3>
        <div className="grid2">
          {inp('ngay_don', 'Ngày làm đơn', 'date')}
          {inp('ngay_nghi', 'Xin nghỉ từ ngày (tự gợi ý theo ngày báo trước, sửa được)', 'date')}
          <label>Lý do nghỉ việc<select value={c.ly_do ?? ''} onChange={(e) => setC('ly_do', e.target.value)}>{TV_LY_DO.map((l) => <option key={l}>{l}</option>)}</select></label>
          {inp('truong_bp', 'Trưởng bộ phận (ký ý kiến)', 'text', 'Chọn hoặc gõ tên', 'tv-staff')}
        </div>
        {inp('ly_do_ct', 'Ghi rõ lý do (nếu cần)', 'text', 'vd: chuyển về quê chăm sóc bố mẹ')}
        <div className="grid2">
          {inp('nguoi_bg', 'Bàn giao công việc cho', 'text', 'Chọn hoặc gõ tên', 'tv-staff')}
          {inp('ngay_bg', 'Hoàn tất bàn giao trước ngày (trống: ngày làm việc cuối)', 'date')}
        </div>
        <label>Nội dung bàn giao (mỗi dòng một mục)<textarea rows={2} value={c.noi_dung_bg ?? ''} onChange={(e) => setC('noi_dung_bg', e.target.value)}
          placeholder={'vd: Xe 60B-123.45 kèm giấy tờ xe\nThẻ nhận dạng lái xe, đồng phục'} /></label>
        {free('don', 'đơn')}
        <h3>Quyết định thôi việc</h3>
        <label>Hình thức chấm dứt<select value={c.hinh_thuc ?? 'don'} onChange={(e) => setC('hinh_thuc', e.target.value)}>{TV_HT.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}</select></label>
        <label>Nơi nhận (mỗi dòng một nơi)<textarea rows={2} value={c.noi_nhan ?? ''} onChange={(e) => setC('noi_nhan', e.target.value)} /></label>
        {perms.has('staff.edit') && <label className="check"><input type="checkbox" checked={c.cap_nhat === '1'} onChange={(e) => setC('cap_nhat', e.target.checked ? '1' : '')} /> Khi lưu: chuyển hồ sơ nhân viên sang "Nghỉ việc" từ ngày nghỉ</label>}
        {free('qd', 'quyết định')}
      </>
    );
  }
  return (
    <section className="card">
      <div className="item-head">
        <h2>Văn bản ({shown.length})</h2>
        {canAdd && <NewDocMenu onPick={startNew} />}
      </div>
      <div className="grid2 form">
        <label>Năm<select value={year} onChange={(e) => setYear(e.target.value)}>{years.map((y) => <option key={y}>{y}</option>)}</select></label>
        <label>Loại<select value={code} onChange={(e) => setCode(e.target.value)}><option value="">Tất cả</option>{Object.entries(CODE_NAME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Trạng thái<select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | OfficialDoc['status'])}>
          <option value="all">Tất cả trạng thái</option><option value="hieu_luc">Đang hiệu lực</option><option value="da_huy">Đã hủy</option>
        </select></label>
        <label>Tìm<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Số, trích yếu, người liên quan" /></label>
      </div>
      {busy && <p className="upload">{busy}</p>}
      {shown.length === 0 ? <p className="muted">Chưa có văn bản năm {year}.</p> : (
        <div className="table-wrap">
          <table className="plist doc-tbl">
            <thead><tr><th>Số</th><th>Ngày ký</th><th>Loại</th><th>Trích yếu</th><th>Trạng thái</th><th /></tr></thead>
            <tbody>{shown.map((d) => (
              <tr key={d.id} className={d.status === 'da_huy' ? 'muted' : ''}>
                <td className="doc-no">{d.template === 'giay_xac_nhan' ? <><b>{giayNumLabel(d.number, 'xn')}</b><div className="small muted">{giayNumLabel(d.number, 'gt')}</div></> : <b>{d.number}</b>}</td>
                <td className="doc-dt">{fmtDate(d.signed_on)}</td>
                <td className="doc-tp">{tplOf(d.template).name}</td>
                <td className="doc-tt">{d.title}{nameOf(d.staff_id) && <div className="small muted">{nameOf(d.staff_id)}</div>}
                  {d.status === 'da_huy' && <div className="small error-text">Đã hủy: {d.cancel_reason}</div>}</td>
                <td>{d.status === 'da_huy' ? <span className="badge locked">Đã hủy</span> : <span className="badge">Đang hiệu lực</span>}</td>
                <td className="doc-act"><div className="doc-acts">
                  <button className="btn small" aria-label={`Xem văn bản ${d.number}`} onClick={() => void preview(d.template, d.number, d.signed_on, d.title, d.content, d.staff_id)}>Xem / in</button>
                  {d.status === 'hieu_luc' && <>
                    {canEdit && <button className="btn small" aria-label={`Sửa văn bản ${d.number}`} onClick={() => startEdit(d)}>Sửa</button>}
                    {canArchive && <button className="btn small" disabled={!!busy} onClick={() => void saveOne(d)}>Lưu hồ sơ</button>}
                  </>}
                  {perms.has('doc.delete') && <button className="btn small link danger-text" aria-label={`Xóa văn bản ${d.number}`} disabled={!!busy} onClick={() => void remove(d)}>Xóa luôn</button>}
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      {f && (
        <Modal xwide title={f.id ? `Sửa văn bản số ${f.template === 'giay_xac_nhan' && f.number ? `${giayNumLabel(f.number, 'xn')} · ${giayNumLabel(f.number, 'gt')}` : f.number}` : `Soạn: ${tplOf(f.template).name}`} onClose={() => { if (!busy) setF(null); }}>
          <div className="doc-edit">
          <div className="form">
            <div className="grid2">
              <label>Số văn bản<input value={f.number ?? 'Tự cấp khi lưu (001 trở đi)'} disabled /></label>
              <label>Ngày ký<input type="date" value={f.signed_on} onChange={(e) => setF({ ...f, signed_on: e.target.value })} /></label>
              {f.template !== 'giay_xac_nhan' && <label>Nơi ký<input value={f.content.noi ?? ''} onChange={(e) => setC('noi', e.target.value)} placeholder="vd: Đồng Nai" /></label>}
              {f.template !== 'qd_atgt' && f.template !== 'hd_bai_xe' && f.template !== 'noi_quy_ld' && (
                <label>{f.template === 'qd_bo_nhiem' ? 'Người được bổ nhiệm' : f.template === 'qd_giam_sat' ? 'Người được giao nhiệm vụ' : f.template === 'qd_thoi_viec' ? 'Người nghỉ việc' : f.template === 'giay_xac_nhan' ? 'Người điều khiển xe vi phạm' : 'Người liên quan (nếu có)'}
                  <select value={f.staff_id} onChange={(e) => setF({ ...f, staff_id: e.target.value })}>
                    <option value="">— Chọn nhân viên —</option>
                    {staff.filter((s) => s.is_active || s.id === f.staff_id).map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                  </select></label>
              )}
              {(f.template === 'giay_xac_nhan' || f.template === 'noi_quy_ld') && (
                <label>Giám đốc ký giấy (chọn nhân viên; để trống thì lấy từ Cài đặt)
                  <select value={f.content.gd_staff_id ?? ''} onChange={(e) => setC('gd_staff_id', e.target.value)}>
                    <option value="">— Lấy từ Cài đặt —</option>
                    {staff.filter((s) => s.is_active || s.id === f.content.gd_staff_id).map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                  </select></label>
              )}
            </div>
            <label>{f.template === 'cong_van' || f.template === 'word_cv' ? 'Trích yếu (V/v …)' : 'Trích yếu (Về việc …)'}
              <input value={f.title} maxLength={300} onChange={(e) => setF({ ...f, title: e.target.value, titleAuto: false })}
                placeholder={f.template === 'cong_van' ? 'vd: đăng ký khai thác tuyến' : 'vd: Về việc khen thưởng'} /></label>
            {f.template === 'qd_thoi_viec' && tvForm()}
            {isWord(f.template) && <Suspense fallback={<p className="upload">Đang mở trình soạn thảo…</p>}><WordEditor html={f.content.html ?? ''} onChange={(h) => setF((x) => (x ? { ...x, content: { ...x.content, html: h } } : x))} /></Suspense>}
            {f.template === 'giay_xac_nhan' && (
              <div className="tv-info" aria-label="Thông tin công ty và giám đốc">
                <b>Lấy từ Cài đặt (tự điền, sửa ở Cài đặt › Điều hành)</b><br />
                Công ty: {pctx?.company.name || '…'}<br />
                Giám đốc: {pctx ? (pctx.gd?.name || pctx.boss.gdName || <span className="danger-text">chưa có tên, nhập ở Cài đặt › Điều hành hoặc chọn giám đốc ở trên</span>) : '…'}<br />
                CCCD giám đốc: {pctx ? (() => { const d = pctx.gd ? { cccd: pctx.gd.cccd, on: pctx.gd.cccdOn, by: pctx.gd.cccdBy } : pctx.dir; return d?.cccd ? `${d.cccd}, cấp ${fmtDate(d.on ?? null)}, ${d.by || '…'}` : <span className="danger-text">{pctx.gd ? 'chưa có trong hồ sơ nhân viên' : 'chưa có, nhập ở Cài đặt › Công ty › Hồ sơ pháp lý'}</span>; })() : '…'}<br />
                Chức danh ký: {pctx?.title || '…'}<br />
                <small className="muted">Ngày sinh và địa chỉ thường trú của giám đốc không có trong app: để trống, điền tay trên giấy.</small>
              </div>
            )}
            {f.template === 'noi_quy_ld' && (
              <div className="tv-info" aria-label="Thông tin tự điền và lưu ý pháp lý">
                <b>Tự điền từ Cài đặt (sửa ở Cài đặt › Công ty / Điều hành)</b><br />
                Công ty: {pctx?.company.name || '…'} · Người ký: {pctx ? (pctx.gd?.name || pctx.boss.gdName || <span className="danger-text">chưa có tên</span>) : '…'} ({pctx?.title || '…'})<br />
                <small className="muted">Thể thức theo NĐ 30/2020/NĐ-CP (A4; lề trên/dưới 20 mm, trái 30 mm, phải 15 mm; Times New Roman 13 pt; đánh số từ trang 2). Cần xác minh trước khi ký đăng ký: tên cơ quan lao động địa phương và giới hạn làm thêm giờ ở Điều 11 (Điều 107 BLLĐ 2019: tối đa 40 giờ/tháng, 200 giờ/năm; trường hợp đặc biệt 300 giờ/năm).</small>
              </div>
            )}
            {f.template === 'thong_bao_gia_ve_tet' && <div className="tv-info"><b>Phụ lục bảng giá vé tự động</b><br />Khi xem trước hoặc lưu, hệ thống lấy tuyến, chặng và giá vé đang hiệu lực của chính nhà xe đang đăng nhập. Giá vé Tết được thể hiện bằng đúng giá ngày thường; không lấy dữ liệu mẫu hoặc dữ liệu nhà xe khác.</div>}
            {fields.map((x) => (
              <Fragment key={x.key}>
              <label>{x.label}
                {x.options ? <select value={f.content[x.key] ?? ''} onChange={(e) => setC(x.key, e.target.value)}>{x.options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  : x.area ? <textarea rows={x.area} value={f.content[x.key] ?? ''} onChange={(e) => setC(x.key, e.target.value)} />
                  : x.list ? <input list="dv-csgt" value={f.content[x.key] ?? ''} onChange={(e) => setC(x.key, e.target.value)} placeholder={x.ph} autoComplete="off" />
                  : <input type={x.type ?? 'text'} value={f.content[x.key] ?? ''} onChange={(e) => setC(x.key, e.target.value)} placeholder={x.ph} />}
                {x.list && <datalist id="dv-csgt">{donViOf((f.content.tinh_gui as string | undefined) || TINH_MAC_DINH, dvSaved).map((v) => <option key={v} value={v} />)}</datalist>}
                {x.hint && <small className="muted">{x.hint}</small>}
              </label>
              {x.list && (() => {
                const tinh = (f.content.tinh_gui as string | undefined) || TINH_MAC_DINH;
                const dv = ((f.content.doi_gui as string | undefined) ?? '').trim();
                const co = !dv || donViOf(tinh, dvSaved).includes(dv);
                return <button type="button" className="btn small" disabled={co || !!busy} onClick={() => void saveDonVi()}>Lưu cho nhà xe</button>;
              })()}
              </Fragment>
            ))}
            {f.template === 'giay_xac_nhan' && (
              <div className="bb-upload">
                <b>Biên bản vi phạm (tùy chọn)</b>
                <small className="muted">Tải ảnh chụp hoặc quét biên bản để thêm tab Biên bản khi xem và in. Không tải thì văn bản chỉ có 2 tab.</small>
                <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Tải biên bản vi phạm" onChange={(e) => { void pickBienBan(e.target.files?.[0]); e.target.value = ''; }} />
                {bbImg && <div className="actions">
                  <span className="small">{bbNew ? 'Biên bản mới, sẽ lưu khi bấm Lưu' : 'Đã đính kèm biên bản'}</span>
                  <button type="button" className="btn small link danger-text" onClick={() => { setBbNew(null); setBbSaved(null); setC('bien_ban', ''); }}>Bỏ biên bản</button>
                </div>}
              </div>
            )}
            {canArchive && <label className="check"><input type="checkbox" checked={f.archive} onChange={(e) => setF({ ...f, archive: e.target.checked })} /> Lưu PDF vào Lưu trữ hồ sơ</label>}
            <div className="actions">
              {f.template === 'qd_thoi_viec' && <button className="btn" disabled={!!busy} onClick={() => void preview(f.template, pendingNo(f), f.signed_on, f.title, f.content, f.staff_id || null, 'don')}>Xem đơn</button>}
              {f.template === 'giay_xac_nhan' && <>
                <button className="btn" disabled={!!busy} onClick={() => void preview(f.template, pendingNo(f), f.signed_on, f.title, f.content, f.staff_id || null, 'xn')}>Xem giấy xác nhận</button>
                <button className="btn" disabled={!!busy} onClick={() => void preview(f.template, pendingNo(f), f.signed_on, f.title, f.content, f.staff_id || null, 'gt')}>Xem giấy giới thiệu</button>
                {bbImg && <button className="btn" disabled={!!busy} onClick={() => void preview(f.template, pendingNo(f), f.signed_on, f.title, f.content, f.staff_id || null, 'bb', bbImg)}>Xem biên bản</button>}
              </>}
              {f.template === 'noi_quy_ld' && <>
                <button className="btn" disabled={!!busy} onClick={() => void preview(f.template, pendingNo(f), f.signed_on, f.title, f.content, null, 'nq_qd')}>Xem quyết định</button>
                <button className="btn" disabled={!!busy} onClick={() => void preview(f.template, pendingNo(f), f.signed_on, f.title, f.content, null, 'nq_nd')}>Xem nội quy</button>
                <button className="btn" disabled={!!busy} onClick={() => void preview(f.template, pendingNo(f), f.signed_on, f.title, f.content, null)}>Xem tất cả</button>
              </>}
              {f.template !== 'giay_xac_nhan' && f.template !== 'noi_quy_ld' && <button className="btn" disabled={!!busy} onClick={() => void preview(f.template, pendingNo(f), f.signed_on, f.title, f.content, f.staff_id || null, f.template === 'qd_thoi_viec' ? 'qd' : undefined)}>{f.template === 'qd_thoi_viec' ? 'Xem quyết định' : 'Xem trước'}</button>}
              <button className="btn primary" disabled={!!busy} onClick={() => void save()}>{f.id ? 'Lưu' : 'Lưu & cấp số'}</button>
            </div>
          </div>
          <aside className="doc-pv no-print" aria-label="Xem trước" ref={setPvBox}>
            <LogoDocCheck on={f.content.logo_chim !== '0'} onChange={(on) => setC('logo_chim', on ? '1' : '0')} />
            {(f.template === 'giay_xac_nhan' || f.template === 'noi_quy_ld') && (
              <label className="check"><input type="checkbox" checked={f.content.con_dau === '1' && conDau} disabled={!conDau} onChange={(e) => setC('con_dau', e.target.checked ? '1' : '')} /> Đóng dấu công ty trên giấy (mặc định không đóng){!conDau && ' — đang tắt chung trong Cấu hình'}</label>
            )}
            {(f.template === 'qd_thoi_viec' || f.template === 'giay_xac_nhan' || f.template === 'noi_quy_ld') && (
              <div className="vx-tabs" role="tablist" aria-label="Phần văn bản">
                {(f.template === 'giay_xac_nhan'
                  ? [['xn', 'Giấy xác nhận'], ['gt', 'Giấy giới thiệu'], ...(bbImg ? [['bb', 'Biên bản']] : [])]
                  : f.template === 'noi_quy_ld'
                    ? [['nq_qd', 'Quyết định ban hành'], ['nq_nd', 'Nội quy lao động']]
                    : [['don', 'Đơn xin nghỉ việc'], ['qd', 'Quyết định thôi việc']]
                ).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={pvTab === k} className={pvTab === k ? 'on' : ''} onClick={() => setPvTab(k as DocPart)}>{l}</button>)}
              </div>
            )}
            {f.template === 'noi_quy_ld' && livePages.length > 0 && (
              <p className="small muted" style={{ margin: '0 0 8px' }}>
                {pvTab === 'nq_qd' ? '1 trang A4 · không đánh số trang' : `${livePages.length} trang A4 · tự đánh số từ trang 2 (chuẩn NĐ 30/2020)`}
              </p>
            )}
            {!livePages.length && <p className="small muted">Đang dựng bản xem trước…</p>}
            {livePages.map((html, i) => <div key={i} className={`lenh dp${isWord(f.template) ? ' doc-sheet' : ''}`} dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }} />)}
          </aside>
          </div>
        </Modal>
      )}
      {view && <PaperView title={view.title} pages={view.pages.map((html) => ({ html, land: false }))} onClose={() => setView(null)} sheet={view.sheet} fit1={view.fit1} />}
    </section>
  );
}
