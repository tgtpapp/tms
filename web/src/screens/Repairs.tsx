// Sửa chữa xe (như app cũ): phiếu PSX…, xe, ngày, km, gara, hạng mục (nội dung · SL · đơn giá), ảnh hóa đơn.
import { lineAmount, sumBy, toNumber } from '../lib/figures';
import { confirmInApp } from '../lib/confirm';
import { useCallback, useEffect, useRef, useState } from 'react';
import { draftToFile, DRAFT_FILE_COUNT, DRAFT_FILE_LIMIT, fileSignature, fileToDraft, formChanged, record, strings, useBusinessDraft, validDraftFile, type DraftFile } from '../lib/businessDraft';
import { MonthPicker } from '../components/MonthPicker';
import { RepairPrint } from '../components/RepairPrint';
import { Modal } from '../components/Modal';
import { SelectSheet } from '../components/SelectSheet';
import { FilePreviews, FilesViewButton } from '../components/FilePreview';
import { fmtDate, today } from '../components/Documents';
import { prepareFile, uploadFiles } from '../lib/documents';
import type { Permissions } from '../lib/permissions';
import { errMsg, rpc, supabase, type AccountContext } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { profileChanged } from '../lib/profileAutoArchive';
import { PaperView } from '../components/ProfilePapers';
import { addMonths, byUrgency, dmy, isLongCycle, LONG_CYCLE, loadMaint, loadMaintNote, loadPlanData, maintPlanPages, planOccurrences, saveMaintCfg, saveMaintNote, saveMaintPlan, todayIso, type Maint, type MaintCfg, type Occ } from '../lib/maintenance';
import { OrderPapers, type PapersOrder } from '../components/MaintPapers';
import type { Acc, PreCheck, Req } from '../lib/maintForms';
import { loadYear, saveYearPdf, yearPages } from '../lib/maintYear';
import type { Page } from '../lib/profilePapers';

interface Order { id: string; code: string; vehicle_id: string; driver_id: string | null; repaired_on: string; odo_km: number | null; workshop: string | null; kind: string; note: string | null; files: string[]; created_by: string | null;
  handover_on: string | null; warranty_months: number | null; warranty_km: number | null; pre_check: PreCheck | null; request: Req | null; acceptance: Acc | null }
interface Item { order_id: string; seq: number; content: string; unit: string | null; qty: number; unit_price: number; assignee: string | null; done_on: string | null; old_part: string | null; result: string | null }
interface Veh { id: string; plate: string; is_active: boolean }
interface Drv { id: string; full_name: string; position: string; is_active: boolean }
interface Line { content: string; unit: string; qty: string; unit_price: string; assignee: string; done_on: string; old_part: string; result: string }
interface MaterialOption { content: string; unit: string | null; unit_price: number }
const upperText = (value: string) => value.toLocaleUpperCase('vi-VN');
const foldMaterial = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('vi').replace(/đ/g, 'd').trim();
interface Form { id: string | null; vehicle_id: string; driver_id: string; repaired_on: string; odo_km: string; workshop: string; kind: string; note: string; files: string[]; add: File[]; lines: Line[];
  handover_on: string; warranty_months: string; warranty_km: string }

const KIND: Record<string, string> = { bao_duong: 'Bảo dưỡng', sua_chua: 'Sửa chữa', thay_the: 'Thay thế phụ tùng' };
const money = (n: number) => `${Math.round(n).toLocaleString('vi-VN')} đ`;
const total = (l: { qty: number; unit_price: number }[]) => sumBy(l, (x) => lineAmount(x.qty, x.unit_price)).total;
const EMPTY_LINE: Line = { content: '', unit: '', qty: '1', unit_price: '', assignee: '', done_on: '', old_part: '', result: '' };
type RepairDraft = Omit<Form, 'add'> & { attachments: DraftFile[] };
const validRepair = (v: unknown): v is RepairDraft => record(v) && (v.id === null || typeof v.id === 'string') && strings(v, ['vehicle_id','driver_id','repaired_on','odo_km','workshop','kind','note','handover_on','warranty_months','warranty_km']) && Array.isArray(v.files) && v.files.every((x) => typeof x === 'string') && Array.isArray(v.lines) && v.lines.every((l) => strings(l, ['content','unit','qty','unit_price','assignee','done_on','old_part','result'])) && Array.isArray(v.attachments) && v.attachments.length <= DRAFT_FILE_COUNT && v.attachments.every(validDraftFile) && v.attachments.reduce((n, a) => n + a.data.length, 0) <= DRAFT_FILE_LIMIT;
const ORDER_COLS = 'id, code, vehicle_id, driver_id, repaired_on, odo_km, workshop, kind, note, files, created_by, handover_on, warranty_months, warranty_km, pre_check, request, acceptance';

/** Bảo hành (BM-06): còn bao nhiêu ngày / km. Cảnh báo khi còn ≤ 30 ngày hoặc ≤ 500 km. */
function warrantyOf(o: Pick<Order, 'handover_on' | 'warranty_months' | 'warranty_km' | 'odo_km'>, curOdo: number | undefined, today: string): { text: string; warn: boolean } | null {
  if (!o.handover_on || (!o.warranty_months && !o.warranty_km)) return null;
  const parts: string[] = [];
  let warn = false;
  if (o.warranty_months) {
    const end = addMonths(o.handover_on, o.warranty_months);
    const left = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
    if (left < 0) parts.push(`hết hạn ${dmy(end)}`);
    else { parts.push(`còn ${left} ngày (đến ${dmy(end)})`); if (left <= 30) warn = true; }
  }
  if (o.warranty_km && o.odo_km != null && curOdo != null) {
    const left = o.odo_km + o.warranty_km - curOdo;
    if (left < 0) parts.push('hết theo km');
    else { parts.push(`còn ${left.toLocaleString('vi-VN')} km`); if (left <= 500) warn = true; }
  }
  return { text: `Bảo hành: ${parts.join(' · ')}`, warn };
}

export function RepairsScreen({ ctx, perms }: { ctx: AccountContext; perms: Permissions }) {
  const toast = useToast();
  // Phiếu sửa chữa: Thêm / Sửa theo ô quyền repair (không dùng ô xe nữa)
  const canEdit = perms.has('repair.add') || perms.has('repair.edit');
  const [orders, setOrders] = useState<Order[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [vehicles, setVehicles] = useState<Veh[]>([]);
  // người chỉ xem phiếu xe mình (lái xe): mặc định xem mọi tháng để thấy đủ lịch sử sửa chữa xe mình
  const [month, setMonth] = useState(['repair.view_all', 'repair.add', 'repair.edit'].some((p) => perms.has(p)) ? today().slice(0, 7) : '');
  const [veh, setVeh] = useState('');
  const [f, setF] = useState<Form | null>(null);
  const [attachments, setAttachments] = useState<DraftFile[]>([]);
  const [attachmentWarning, setAttachmentWarning] = useState('');
  const [draftScope, setDraftScope] = useState('new');
  const [applied, setApplied] = useState(''); const baseline = useRef<RepairDraft | null>(null); const attachmentSignature = useRef('');
  const draft = useBusinessDraft<RepairDraft>({ form: 'repair', scope: draftScope, tenantId: ctx.tenant_id, userId: ctx.user_id, schema: 1, validate: validRepair, active: !!f });
  const fileKey = f?.add.length ? fileSignature(f.add) : '';
  useEffect(() => {
    if (!f || !draft.ready || applied === draft.key) return;
    setApplied(draft.key);
    if (draft.restored && draft.restored.id === f.id) {
      const pairs = draft.restored.attachments.map((a) => ({ a, file: draftToFile(a) })).filter((x): x is { a: DraftFile; file: File } => !!x.file);
      const files = pairs.map((x) => x.file); attachmentSignature.current = fileSignature(files); setAttachments(pairs.map((x) => x.a));
      if (files.length !== draft.restored.attachments.length) setAttachmentWarning('Một số tệp trong nháp không đọc được; hãy chọn lại.');
      const { attachments: _attachments, ...fields } = draft.restored;
      setF({ ...fields, add: files }); baseline.current = { ...fields, attachments: pairs.map((x) => x.a) };
    } else { const { add: _add, ...fields } = f; baseline.current = { ...fields, attachments: [] }; }
  }, [f, draft.ready, draft.key, draft.restored, applied]);
  useEffect(() => {
    if (!f) { setAttachments([]); attachmentSignature.current = ''; setAttachmentWarning(''); return; }
    if (!fileKey) { setAttachments([]); attachmentSignature.current = ''; return; }
    let live = true;
    if (attachmentSignature.current === fileKey) return;
    setAttachmentWarning('');
    void Promise.all(f.add.slice(0, DRAFT_FILE_COUNT).map(fileToDraft)).then((out) => {
      if (!live) return; const kept = out.filter((x): x is DraftFile => !!x);
      if (kept.reduce((n, x) => n + x.data.length, 0) > DRAFT_FILE_LIMIT) { setAttachmentWarning('Tệp quá lớn để lưu nháp; hãy giữ màn hình cho tới khi lưu phiếu.'); setAttachments([]); }
      else { setAttachments(kept); if (kept.length !== f.add.length) setAttachmentWarning(`Một số tệp quá lớn hoặc vượt ${DRAFT_FILE_COUNT} tệp để lưu nháp; hãy chọn lại nếu đóng trang.`); }
      attachmentSignature.current = fileKey;
    });
    return () => { live = false; };
  }, [fileKey]);
  useEffect(() => {
    if (!f || !draft.ready || applied !== draft.key || (fileKey && attachmentSignature.current !== fileKey)) return;
    const { add: _add, ...fields } = f; const next = { ...fields, attachments };
    if (formChanged(next, baseline.current)) draft.save(next);
  }, [f, attachments, draft.ready, draft.key, draft.save, fileKey, applied]);
  const [busy, setBusy] = useState(false);
  const [prn, setPrn] = useState<Order | null>(null);
  const [maintTick, setMaintTick] = useState(0);
  const [papers, setPapers] = useState<Order | null>(null);
  const [curOdo, setCurOdo] = useState<Record<string, number>>({});
  const [drivers, setDrivers] = useState<Drv[]>([]);
  const [materialHistory, setMaterialHistory] = useState<MaterialOption[]>([]);
  const [materialHistoryError, setMaterialHistoryError] = useState('');
  const [activeMaterialLine, setActiveMaterialLine] = useState<number | null>(null);
  const editorOpen = f !== null;
  const [yearPack, setYearPack] = useState<{ pages: Page[]; year: number } | null>(null);
  const [yearBusy, setYearBusy] = useState(false);
  async function openYear() {
    if (!ctx.tenant_id) return;
    setYearBusy(true);
    try {
      const year = Number(today().slice(0, 4));
      const data = await loadYear(year);
      setYearPack({ pages: await yearPages(ctx.tenant_id, { id: ctx.user_id, name: ctx.full_name ?? '' }, year, data), year });
    } catch (e) { toast('error', errMsg(e)); } finally { setYearBusy(false); }
  }
  useEffect(() => { void supabase.from('staff_members').select('id, full_name, position, is_active').order('full_name').then(({ data }) => setDrivers((data ?? []) as typeof drivers)); }, []);

  // Tìm vật tư theo lịch sử phiếu sửa chữa của chính tenant (RLS lọc quyền và tenant).
  // Đây là dữ liệu tham khảo đã dùng, không giả lập tồn kho hoặc số lượng còn lại.
  useEffect(() => {
    if (!editorOpen) { setActiveMaterialLine(null); return; }
    let live = true;
    setMaterialHistoryError('');
    void (async () => {
      const recent = await supabase.from('repair_orders').select('id').order('repaired_on', { ascending: false }).limit(150);
      if (recent.error) {
        if (live) setMaterialHistoryError('Không tải được lịch sử vật tư; bạn vẫn có thể nhập tên vật tư mới.');
        return;
      }
      const ids = (recent.data ?? []).map((row) => row.id);
      if (!ids.length) { if (live) setMaterialHistory([]); return; }
      const result = await supabase.from('repair_items').select('content, unit, unit_price, order_id, repair_orders!inner(repaired_on)')
        .in('order_id', ids).order('repaired_on', { referencedTable: 'repair_orders', ascending: false }).order('seq', { ascending: false }).limit(600);
      if (!live) return;
      if (result.error) {
        setMaterialHistoryError('Không tải được lịch sử vật tư; bạn vẫn có thể nhập tên vật tư mới.');
        return;
      }
      const seen = new Set<string>();
      const options: MaterialOption[] = [];
      for (const row of result.data ?? []) {
        const name = upperText(String(row.content ?? '').trim());
        const key = foldMaterial(name);
        if (!name || !key || seen.has(key)) continue;
        seen.add(key);
        options.push({ content: name, unit: row.unit ? upperText(String(row.unit).trim()) : null, unit_price: Number(row.unit_price ?? 0) });
      }
      setMaterialHistory(options);
    })();
    return () => { live = false; };
  }, [editorOpen, ctx.tenant_id]);

  const load = useCallback(async () => {
    let q = supabase.from('repair_orders').select(ORDER_COLS).order('repaired_on', { ascending: false });
    if (month) {
      const [y, m] = month.split('-').map(Number);
      const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
      q = q.gte('repaired_on', `${month}-01`).lt('repaired_on', next);
    }
    if (veh) q = q.eq('vehicle_id', veh);
    const [o, v, odo] = await Promise.all([q, supabase.from('vehicles').select('id, plate, is_active').order('plate'),
      supabase.from('repair_orders').select('vehicle_id, odo_km').not('odo_km', 'is', null)]);
    if (o.error) return toast('error', o.error.message);
    const list = (o.data ?? []) as Order[];
    setOrders(list);
    setVehicles((v.data ?? []) as Veh[]);
    // odo cao nhất đã ghi trên phiếu của từng xe: dùng để cảnh báo bảo hành theo km
    const top: Record<string, number> = {};
    for (const r of (odo.data ?? []) as { vehicle_id: string; odo_km: number }[]) top[r.vehicle_id] = Math.max(top[r.vehicle_id] ?? 0, Number(r.odo_km));
    setCurOdo(top);
    if (list.length) {
      const it = await supabase.from('repair_items').select('order_id, seq, content, unit, qty, unit_price, assignee, done_on, old_part, result').in('order_id', list.map((x) => x.id)).order('seq');
      if (it.error) toast('error', `Không tải được nội dung phiếu: ${it.error.message}`);
      setItems((it.data ?? []) as Item[]);
    } else setItems([]);
  }, [month, veh, toast]);
  useEffect(() => { void load(); }, [load]);

  const plate = (id: string) => vehicles.find((v) => v.id === id)?.plate ?? '?';
  const itemsOf = (id: string) => items.filter((x) => x.order_id === id);
  const sum = sumBy(orders, (o) => total(itemsOf(o.id))).total;

  function open(o: Order | null, preset?: { vehicle_id: string; kind: string }) {
    setApplied(''); baseline.current = null; attachmentSignature.current = ''; setAttachments([]); setAttachmentWarning(''); setDraftScope(o?.id ?? 'new');
    setF(o ? { id: o.id, vehicle_id: o.vehicle_id, driver_id: o.driver_id ?? '', repaired_on: o.repaired_on, odo_km: o.odo_km?.toString() ?? '', workshop: upperText(o.workshop ?? ''), kind: o.kind, note: upperText(o.note ?? ''), files: o.files, add: [],
      handover_on: o.handover_on ?? '', warranty_months: o.warranty_months?.toString() ?? '', warranty_km: o.warranty_km?.toString() ?? '',
      lines: [...itemsOf(o.id).map((x) => ({ content: upperText(x.content), unit: upperText(x.unit ?? ''), qty: String(x.qty), unit_price: String(x.unit_price), assignee: upperText(x.assignee ?? ''), done_on: x.done_on ?? '', old_part: upperText(x.old_part ?? ''), result: upperText(x.result ?? '') })), { ...EMPTY_LINE }] }
      : { id: null, vehicle_id: preset?.vehicle_id || veh || vehicles.find((v) => v.is_active)?.id || '', driver_id: '', repaired_on: today(), odo_km: '', workshop: '', kind: preset?.kind ?? 'sua_chua', note: '', files: [], add: [], lines: [{ ...EMPTY_LINE }],
        handover_on: '', warranty_months: '', warranty_km: '' });
  }
  async function save() {
    if (!f || !ctx.tenant_id) return;
    if (!f.vehicle_id) return toast('error', 'Chọn xe');
    // Số lượng, đơn giá: ô trống thì mặc định 1 và 0; giá trị không đọc được hoặc số lượng ≤ 0, đơn giá âm thì chặn lưu
    const items = f.lines.filter((l) => l.content.trim()).map((l, i) => {
      const blank = (v: unknown) => String(v ?? '').trim() === '';
      return { l, i, qty: blank(l.qty) ? 1 : toNumber(l.qty), price: blank(l.unit_price) ? 0 : toNumber(l.unit_price) };
    });
    const bad = items.find((x) => x.qty === null || x.price === null || x.qty <= 0 || x.price < 0);
    if (bad) return toast('error', `Dòng ${bad.i + 1}: số lượng phải lớn hơn 0, đơn giá không âm và phải là số`);
    const wm = f.warranty_months.trim() === '' ? null : Math.round(Number(f.warranty_months));
    const wk = f.warranty_km.trim() === '' ? null : Math.round(Number(f.warranty_km));
    if ((wm != null && (!Number.isFinite(wm) || wm < 0 || wm > 120)) || (wk != null && (!Number.isFinite(wk) || wk < 0 || wk > 1000000))) return toast('error', 'Bảo hành: tháng từ 0 đến 120, km từ 0 đến 1.000.000');
    setBusy(true);
    try {
      let files = f.files;
      if (f.add.length) {
        const prepared = await Promise.all(f.add.map(prepareFile));
        files = [...files, ...(await uploadFiles(ctx.tenant_id, 'xe', f.vehicle_id, plate(f.vehicle_id), 'sua_chua', prepared))];
      }
      const id = await rpc<string>('save_repair', { p_id: f.id, p: { vehicle_id: f.vehicle_id, driver_id: f.driver_id || null, repaired_on: f.repaired_on, odo_km: f.odo_km, workshop: upperText(f.workshop.trim()), kind: f.kind, note: upperText(f.note.trim()), files },
        p_items: items.map(({ l, qty, price }) => ({ content: upperText(l.content.trim()), unit: upperText(l.unit.trim()), qty: qty ?? 1, unit_price: price ?? 0,
          assignee: upperText(l.assignee.trim()), done_on: l.done_on || null, old_part: upperText(l.old_part.trim()), result: upperText(l.result.trim()) })) });
      // bảo hành (BM-06) lưu trực tiếp trên phiếu (save_repair không đụng các cột này)
      const bh = await supabase.from('repair_orders').update({ handover_on: f.handover_on || null, warranty_months: wm, warranty_km: wk }).eq('id', id);
      if (bh.error) throw new Error(bh.error.message);
      draft.clear(); baseline.current = null;
      toast('ok', f.id ? 'Đã lưu phiếu sửa chữa' : 'Đã thêm phiếu sửa chữa');
      setMaintTick((n) => n + 1);
      profileChanged();   // Lưu trữ hồ sơ tự lưu / lưu đè PDF phiếu này
      setF(null);
      await load();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  async function del(o: Order) {
    const { error } = await supabase.from('repair_orders').delete().eq('id', o.id);
    if (error) return toast('error', errMsg(error));
    toast('ok', `Đã xóa phiếu ${o.code}`);
    await load();
  }
  const setLine = (i: number, p: Partial<Line>) => f && setF({ ...f, lines: f.lines.map((l, k) => {
    if (k !== i) return l;
    const next = { ...l, ...p };
    return { ...next, content: upperText(next.content), unit: upperText(next.unit), assignee: upperText(next.assignee), old_part: upperText(next.old_part), result: upperText(next.result) };
  }) });
  const papersOf = (o: Order): PapersOrder => ({ id: o.id, code: o.code, vehicle_id: o.vehicle_id, plate: plate(o.vehicle_id), repaired_on: o.repaired_on, odo_km: o.odo_km, workshop: o.workshop,
    handover_on: o.handover_on, warranty_months: o.warranty_months, warranty_km: o.warranty_km, pre_check: o.pre_check, request: o.request, acceptance: o.acceptance,
    items: itemsOf(o.id).map((x) => ({ content: upperText(x.content), unit: upperText(x.unit ?? ''), qty: Number(x.qty), assignee: upperText(x.assignee ?? ''), done_on: x.done_on ?? '', old_part: upperText(x.old_part ?? ''), result: upperText(x.result ?? ''), unit_price: Number(x.unit_price) })) });

  return (
    <>
      <section className="card">
        <div className="item-head">
          <h2>Sửa chữa · {orders.length} phiếu · {money(sum)}</h2>
          <div className="actions">
            {(canEdit || perms.has('repair.view_all')) && <button className="btn small" disabled={yearBusy} onClick={() => void openYear()}>{yearBusy ? 'Đang tổng hợp…' : `Bộ hồ sơ năm ${today().slice(0, 4)}`}</button>}
            {canEdit && <button className="btn primary" onClick={() => open(null)}>+ Phiếu sửa chữa</button>}
          </div>
        </div>
        <div className="inline-form">
          <MonthPicker value={month} onChange={setMonth} allowEmpty />
          <label>Xe
            <SelectSheet label="Xe" title="Chọn xe" value={veh} clearLabel="Tất cả xe" placeholder="Tất cả xe"
              searchLabel="Tìm xe theo biển số" items={vehicles.map((v) => ({ id: v.id, title: v.plate }))}
              onPick={(v) => setVeh(v)} />
          </label>
          {month && <button className="btn small link" onClick={() => setMonth('')}>Xem mọi tháng</button>}
        </div>
      </section>
      {(canEdit || perms.has('repair.view_all')) && (
        <MaintPlan ctx={ctx} canEdit={canEdit} canCfg={perms.has('settings.edit')} plate={plate} tick={maintTick}
          onRecord={(vehicle_id) => open(null, { vehicle_id, kind: 'bao_duong' })} />
      )}
      <section className="card">
        {orders.length === 0 && <p className="muted">Chưa có phiếu sửa chữa.</p>}
        <div className="table-wrap">
          <table className="plist rep-table">
            <thead><tr><th>Số phiếu</th><th>Ngày</th><th>Xe</th><th>Km</th><th>Nội dung</th><th>Gara</th><th>Tiền</th><th /></tr></thead>
            <tbody>
              {orders.map((o) => {
                const its = itemsOf(o.id);
                return (
                  <tr key={o.id}>
                    <td className="c-code"><b>{o.code}</b><span className="badge">{KIND[o.kind]}</span></td>
                    <td className="c-date" data-l="Ngày">{fmtDate(o.repaired_on)}{(() => { const w = warrantyOf(o, curOdo[o.vehicle_id], today()); return w && <div className={`small ${w.warn ? 'warn-text' : 'muted'}`}>{w.warn && '⚠ '}{w.text}</div>; })()}</td>
                    <td className="c-xe" data-l="Xe">{plate(o.vehicle_id)}{o.driver_id && <div className="small muted">{drivers.find((d) => d.id === o.driver_id)?.full_name}</div>}</td>
                    <td className="c-km" data-l="Km">{o.odo_km ? o.odo_km.toLocaleString('vi-VN') : ''}</td>
                    <td className="small c-nd">{its.map((x) => `${upperText(x.content)}${Number(x.qty) > 1 ? ` (x${x.qty})` : ''}`).join('; ')}{o.note && <div className="muted">{upperText(o.note)}</div>}
                      <FilesViewButton files={o.files} label={`Xem ${o.files.length} hóa đơn`} /></td>
                    <td className="small c-gara" data-l="Gara">{o.workshop ? upperText(o.workshop) : ''}</td>
                    <td className="c-tien"><b>{money(total(its))}</b></td>
                    <td className="hs-act c-act rep-row-actions"><button className="btn small" onClick={() => setPrn(o)}>In</button>
                      <button className="btn small" onClick={() => setPapers(o)}>Biên bản</button>{canEdit && <><button className="btn small" onClick={() => open(o)}>Sửa</button>
                      <button className="btn small subtle danger-text" onClick={() => void del(o)}>Xóa</button></>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {yearPack && <PaperView title={`Bộ hồ sơ bảo dưỡng – sửa chữa năm ${yearPack.year}`} pages={yearPack.pages} onClose={() => setYearPack(null)}
        onPrint={canEdit ? () => void saveYearPdf(yearPack.pages, yearPack.year).catch((e) => toast('error', errMsg(e))) : undefined} />}
      {papers && ctx.tenant_id && (
        <OrderPapers order={papersOf(papers)} tenantId={ctx.tenant_id} me={{ id: ctx.user_id, name: ctx.full_name ?? '' }} onClose={() => setPapers(null)}
          onSaved={() => { setPapers(null); void load(); }} />
      )}
      {prn && ctx.tenant_id && (
        <RepairPrint tenantId={ctx.tenant_id} me={{ id: ctx.user_id, name: ctx.full_name ?? '' }} onClose={() => setPrn(null)}
          order={{ ...prn, plate: plate(prn.vehicle_id), items: itemsOf(prn.id).map((x) => ({ content: upperText(x.content), unit: upperText(x.unit ?? ''), qty: Number(x.qty), unit_price: Number(x.unit_price) })) }} />
      )}
      {f && (
        <Modal wide title={f.id ? 'Sửa phiếu sửa chữa' : 'Phiếu sửa chữa mới'} onClose={() => setF(null)}>
          <div className="form">
            <div className="grid2">
              <label>Xe<SelectSheet label="Xe" title="Chọn xe" value={f.vehicle_id} clearLabel="Chọn xe" placeholder="Chọn xe"
                searchLabel="Tìm xe theo biển số" items={vehicles.map((v) => ({ id: v.id, title: v.plate }))}
                onPick={(v) => setF({ ...f, vehicle_id: v })} /></label>
              <label>Lái xe<SelectSheet label="Lái xe" title="Chọn tài xế" value={f.driver_id} clearLabel="Chọn lái xe" placeholder="Chọn lái xe"
                searchLabel="Tìm tài xế" searchPlaceholder="Tên tài xế hoặc SĐT"
                items={drivers.filter((d) => (d.position === 'lai_xe' && d.is_active) || d.id === f.driver_id).map((d) => ({ id: d.id, title: d.full_name }))}
                onPick={(v) => setF({ ...f, driver_id: v })} /></label>
              <label>Ngày<input type="date" value={f.repaired_on} onChange={(e) => setF({ ...f, repaired_on: e.target.value })} /></label>
              <label>Loại<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label>Số km (Odo)<input type="number" min={0} inputMode="numeric" value={f.odo_km} onChange={(e) => setF({ ...f, odo_km: e.target.value })} /></label>
              <label>Gara / xưởng<input value={f.workshop} onChange={(e) => setF({ ...f, workshop: upperText(e.target.value) })} /></label>
              <label className="span2">Ghi chú<input value={f.note} onChange={(e) => setF({ ...f, note: upperText(e.target.value) })} /></label>
            </div>
            <div className="rep-warranty">
              <label>Ngày bàn giao xe<input type="date" value={f.handover_on} onChange={(e) => setF({ ...f, handover_on: e.target.value })} /></label>
              <label>Bảo hành (tháng)<input type="number" min={0} max={120} inputMode="numeric" value={f.warranty_months} onChange={(e) => setF({ ...f, warranty_months: e.target.value })} /></label>
              <label>Bảo hành (km)<input type="number" min={0} step={100} inputMode="numeric" value={f.warranty_km} onChange={(e) => setF({ ...f, warranty_km: e.target.value })} /></label>
              <p className="small muted">Bảo hành tối thiểu theo TT 53/2014 là 2 tháng hoặc 1.500 km (cần xác minh văn bản hiện hành).</p>
            </div>
            <div className="rep-lines">
              <p className="small muted rep-material-hint">Tìm theo tên vật tư đã ghi ở các phiếu sửa chữa gần đây. Chọn kết quả để điền tên, đơn vị và giá tham khảo; vẫn có thể nhập vật tư mới và chỉnh lại giá.</p>
              <div className="rep-line rep-head"><span>Nội dung</span><span>ĐVT</span><span>SL</span><span>Đơn giá</span><span>Thành tiền</span><span /></div>
              {f.lines.map((l, i) => (
                <div className="rep-line" key={i}>
                  <label className="c-nd rep-material-field"><span>Nội dung / tìm vật tư</span>
                    <input value={l.content} aria-label={`Nội dung ${i + 1}`} aria-autocomplete="list"
                      aria-expanded={activeMaterialLine === i && foldMaterial(l.content).length >= 2}
                      onFocus={() => setActiveMaterialLine(i)}
                      onBlur={() => setActiveMaterialLine((active) => active === i ? null : active)}
                      onChange={(e) => { setLine(i, { content: upperText(e.target.value) }); setActiveMaterialLine(i); }}
                      placeholder="Tìm vật tư đã dùng hoặc nhập mới" />
                    {activeMaterialLine === i && foldMaterial(l.content).length >= 2 && (() => {
                      const query = foldMaterial(l.content);
                      const matches = materialHistory.filter((item) => foldMaterial(item.content).includes(query)).slice(0, 6);
                      return <div className="rep-material-suggestions" role="listbox" aria-label="Vật tư từ lịch sử sửa chữa">
                        {matches.length ? matches.map((item, index) => (
                          <button key={`${item.content}-${item.unit ?? ''}-${item.unit_price}-${index}`} type="button" role="option"
                            onPointerDown={(e) => e.preventDefault()}
                            onClick={() => { setLine(i, { content: upperText(item.content), unit: item.unit ?? l.unit, unit_price: String(item.unit_price) }); setActiveMaterialLine(null); }}>
                            <b>{item.content}</b><small>{[item.unit, item.unit_price > 0 ? money(item.unit_price) : 'Chưa có giá'].filter(Boolean).join(' · ')}</small>
                          </button>
                        )) : <p className="small muted">{materialHistoryError || (materialHistory.length ? 'Chưa có vật tư khớp — bạn có thể nhập tên mới.' : 'Chưa có lịch sử vật tư — bạn có thể nhập tên mới.')}</p>}
                      </div>;
                    })()}
                  </label>
                  <label className="c-dvt"><span>ĐVT</span><input value={l.unit} maxLength={30} aria-label={`ĐVT ${i + 1}`} onChange={(e) => setLine(i, { unit: e.target.value })} placeholder="cái" /></label>
                  <label className="c-sl"><span>SL</span><input type="number" min={0} step="0.5" inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></label>
                  <label className="c-dg"><span>Đơn giá</span><input type="number" min={0} step={1000} inputMode="numeric" value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value })} /></label>
                  <div className="c-tt"><span>Thành tiền</span><b>{(() => { const a = lineAmount(l.qty, l.unit_price); return a === null ? 'Số không hợp lệ' : money(a); })()}</b></div>
                  <button type="button" className="btn small link c-x" aria-label="Bỏ dòng" onClick={() => setF({ ...f, lines: f.lines.filter((_, k) => k !== i) })}>×</button>
                  <div className="rep-sub">
                    <label><span>Người thực hiện</span><input value={l.assignee} aria-label={`Người thực hiện ${i + 1}`} onChange={(e) => setLine(i, { assignee: e.target.value })} /></label>
                    <label><span>Hoàn thành</span><input type="date" value={l.done_on} aria-label={`Ngày hoàn thành ${i + 1}`} onChange={(e) => setLine(i, { done_on: e.target.value })} /></label>
                    <label><span>Phụ tùng cũ</span><input value={l.old_part} aria-label={`Phụ tùng cũ ${i + 1}`} onChange={(e) => setLine(i, { old_part: e.target.value })} placeholder="đã thu hồi / bỏ" /></label>
                    <label><span>Kết quả</span><input value={l.result} aria-label={`Kết quả ${i + 1}`} onChange={(e) => setLine(i, { result: e.target.value })} placeholder="đạt / ghi chú" /></label>
                  </div>
                </div>
              ))}
            </div>
            <div className="rep-sum">
              <button type="button" className="btn small" onClick={() => setF({ ...f, lines: [...f.lines, { ...EMPTY_LINE }] })}>+ Thêm dòng</button>
              <b>Tổng: {money(sumBy(f.lines, (l) => lineAmount(l.qty, l.unit_price)).total)}</b>
            </div>
            <label>Ảnh / PDF hóa đơn, phiếu mua đồ
              <input type="file" multiple accept="image/*,application/pdf" onChange={(e) => setF({ ...f, add: [...f.add, ...Array.from(e.target.files ?? [])] })} />
            </label>
            <FilePreviews files={f.files} blobs={f.add} />
            {f.add.length > 0 && <button type="button" className="btn small link" onClick={() => { setF({ ...f, add: [] }); setAttachments([]); attachmentSignature.current = ''; setAttachmentWarning(''); }}>Bỏ tệp vừa chọn</button>}
            {attachmentWarning && <p className="small error-text" role="status">{attachmentWarning}</p>}
            {(f.files.length > 0 || f.add.length > 0) && <p className="small muted">{f.files.length} tệp đã lưu{f.add.length ? ` · ${f.add.length} tệp sẽ tải lên` : ''}</p>}
            <div className="actions">
              <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? 'Đang lưu…' : 'Lưu phiếu'}</button>
              {f.id && <button type="button" className="btn" onClick={() => { const o = orders.find((x) => x.id === f.id); if (o) { setF(null); setPrn(o); } }}>In phiếu</button>}
              <button type="button" className="btn link" onClick={() => { draft.clear(); baseline.current = null; setF(null); }}>Thôi</button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/** Kế hoạch bảo dưỡng: hạn theo km hoặc tháng (cái nào đến trước nhắc trước), in / lưu kế hoạch năm. */
function MaintPlan({ ctx, canEdit, canCfg, plate, tick, onRecord }: {
  ctx: AccountContext; canEdit: boolean; canCfg: boolean; plate: (id: string) => string; tick: number; onRecord: (vehicleId: string) => void;
}) {
  const toast = useToast();
  const [data, setData] = useState<{ cfg: MaintCfg; list: Maint[] } | null>(null);
  const [cfg, setCfg] = useState<Record<keyof MaintCfg, string> | null>(null);
  const [note, setNote] = useState('');
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [view, setView] = useState<{ pages: string[]; year: number } | null>(null);
  const [nextPark, setNextPark] = useState<Record<string, Occ>>({});
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const d = await loadMaint(); setData(d); setNote(await loadMaintNote());
      const now = todayIso(), pd = await loadPlanData(now), next: Record<string, Occ> = {};
      for (const o of planOccurrences(d.list, d.cfg, pd, Number(now.slice(0, 4)), now)) if (!next[o.vid]) next[o.vid] = o;
      setNextPark(next);
    } catch (e) { toast('error', errMsg(e)); }
  }, [toast]);
  useEffect(() => { void load(); }, [load, tick]);
  if (!data) return null;
  const list = [...data.list].sort(byUrgency);
  const due = list.filter((m) => m.state === 'qua_han' || m.state === 'sap_den');
  const shown = all ? list : due;
  const year = Number(today().slice(0, 4));
  async function saveCfg() {
    if (!cfg) return;
    try {
      const next = { km: Number(cfg.km), months: Number(cfg.months), warnKm: Number(cfg.warnKm), warnDays: Number(cfg.warnDays) };
      if (!Number.isFinite(next.km) || next.km < 500 || !Number.isFinite(next.months) || next.months < 1) throw new Error('Chu kỳ tối thiểu 500 km và 1 tháng');
      const noteNow = (noteDraft ?? note).trim();
      if (isLongCycle(next) && !noteNow && !await confirmInApp(`Chu kỳ dài hơn khuyến nghị ${LONG_CYCLE.km.toLocaleString('vi-VN')} km / ${LONG_CYCLE.months} tháng và chưa có ghi chú chu kỳ của hãng. Vẫn lưu?`)) return;
      await saveMaintCfg(next);
      if (noteDraft !== null) { await saveMaintNote(noteDraft); setNote(noteDraft.trim()); setNoteDraft(null); }
      toast('ok', 'Đã lưu chu kỳ bảo dưỡng');
      setCfg(null);
      await load();
    } catch (e) { toast('error', errMsg(e)); }
  }
  async function plan() {
    if (!ctx.tenant_id || !data) return;
    setBusy(true);
    try { const pd = await loadPlanData(); setView({ pages: await maintPlanPages(ctx.tenant_id, { id: ctx.user_id, name: ctx.full_name ?? '' }, data.list, plate, data.cfg, year, pd), year }); }
    catch (e) { toast('error', errMsg(e)); } finally { setBusy(false); }
  }
  async function archive() {
    if (!view) return;
    setBusy(true);
    try { await saveMaintPlan(view.pages, view.year); toast('ok', `Đã lưu kế hoạch bảo dưỡng năm ${view.year} vào Lưu trữ hồ sơ`); }
    catch (e) { toast('error', errMsg(e)); } finally { setBusy(false); }
  }
  const c = data.cfg;
  return (
    <section className="card">
      <div className="item-head">
        <h2>Kế hoạch bảo dưỡng · {due.length ? `${due.length} xe cần bảo dưỡng` : 'không có xe đến hạn'}</h2>
        <div className="actions">
          <button className="btn small" disabled={busy} onClick={() => void plan()}>In kế hoạch năm {year}</button>
          {canCfg && <button className="btn small" onClick={() => setCfg({ km: String(c.km), months: String(c.months), warnKm: String(c.warnKm), warnDays: String(c.warnDays) })}>Chu kỳ</button>}
        </div>
      </div>
      <p className="muted small">Mỗi {c.km.toLocaleString('vi-VN')} km hoặc {c.months} tháng, cái nào đến trước nhắc trước · báo trước {c.warnKm.toLocaleString('vi-VN')} km / {c.warnDays} ngày.</p>
      {cfg && (
        <div className="inline-form">
          <label>Chu kỳ (km)<input type="number" min={500} step={500} inputMode="numeric" value={cfg.km} onChange={(e) => setCfg({ ...cfg, km: e.target.value })} /></label>
          <label>Chu kỳ (tháng)<input type="number" min={1} max={36} inputMode="numeric" value={cfg.months} onChange={(e) => setCfg({ ...cfg, months: e.target.value })} /></label>
          <label>Báo trước (km)<input type="number" min={0} step={100} inputMode="numeric" value={cfg.warnKm} onChange={(e) => setCfg({ ...cfg, warnKm: e.target.value })} /></label>
          <label>Báo trước (ngày)<input type="number" min={0} max={180} inputMode="numeric" value={cfg.warnDays} onChange={(e) => setCfg({ ...cfg, warnDays: e.target.value })} /></label>
          <button className="btn small primary" onClick={() => void saveCfg()}>Lưu</button>
          <button className="btn small link" onClick={() => { setCfg(null); setNoteDraft(null); }}>Thôi</button>
          {isLongCycle({ km: Number(cfg.km), months: Number(cfg.months), warnKm: 0, warnDays: 0 }) && (
            <p className="warn-text small" style={{ flexBasis: '100%', margin: 0 }}>Chu kỳ dài hơn khuyến nghị {LONG_CYCLE.km.toLocaleString('vi-VN')} km / {LONG_CYCLE.months} tháng. Chỉ đặt khi có chu kỳ của hãng xe (ghi ở ô bên dưới). Cần xác minh với hãng.</p>
          )}
          <label style={{ flexBasis: '100%' }}>Chu kỳ theo hãng xe (ghi chú)<input value={noteDraft ?? note} maxLength={300} onFocus={() => setNoteDraft(note)} onChange={(e) => setNoteDraft(e.target.value)} placeholder="vd: Sổ bảo dưỡng hãng 10.000 km / 6 tháng" /></label>
        </div>
      )}
      {note && !cfg && <p className="small muted">Chu kỳ theo hãng: {note}</p>}
      {isLongCycle(c) && !cfg && <p className="warn-text small">Đang đặt chu kỳ dài hơn khuyến nghị {LONG_CYCLE.km.toLocaleString('vi-VN')} km / {LONG_CYCLE.months} tháng. Cần xác minh với hãng.</p>}
      {shown.length > 0 && (
        <ul className="list">
          {shown.map((m) => (
            <li key={m.row.vehicle_id} className="item">
              <div className="item-head">
                <div>
                  <b>{plate(m.row.vehicle_id)}</b> <span className={`badge ${m.state === 'qua_han' ? 'locked' : m.state === 'sap_den' ? 'warn-badge' : ''}`}>
                    {m.state === 'qua_han' ? 'Quá hạn' : m.state === 'sap_den' ? 'Sắp đến hạn' : m.state === 'chua_co' ? 'Chưa có mốc' : 'Còn hạn'}</span>
                  <div className="small">{m.text}</div>
                  {m.row.last_on && <div className="small muted">Lần gần nhất {dmy(m.row.last_on)}{m.row.last_code ? ` · ${m.row.last_code}` : ''} · đã chạy {Math.round(Number(m.row.km_since ?? 0)).toLocaleString('vi-VN')} km</div>}
                  {nextPark[m.row.vehicle_id] && <div className="small">Gợi ý bảo dưỡng: {nextPark[m.row.vehicle_id]!.date ? dmy(nextPark[m.row.vehicle_id]!.date) : 'xếp tay'} · {nextPark[m.row.vehicle_id]!.reason}</div>}
                </div>
                {canEdit && <button className="btn small primary" onClick={() => onRecord(m.row.vehicle_id)}>Ghi bảo dưỡng</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <button className="btn small link" onClick={() => setAll(!all)}>{all ? 'Chỉ hiện xe cần bảo dưỡng' : `Xem tất cả ${list.length} xe`}</button>
      {view && <PaperView title={`Kế hoạch bảo dưỡng năm ${view.year}`} pages={view.pages.map((html) => ({ html, land: true }))} onClose={() => setView(null)}
        onPrint={canEdit ? () => void archive() : undefined} />}
    </section>
  );
}
