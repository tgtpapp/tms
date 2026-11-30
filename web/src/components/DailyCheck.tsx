// BM-01 · Phiếu kiểm tra kỹ thuật xe trước chuyến / đầu ngày (12 hạng mục).
// Mỗi lần kiểm tra một phiếu theo xe và ngày. Người có quyền điều hành / quản lý xe ghi phiếu; in phiếu trắng hoặc phiếu đã ghi.
import { useCallback, useEffect, useState } from 'react';
import { Modal } from './Modal';
import { PaperView } from './ProfilePapers';
import { today } from './Documents';
import { errMsg, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { BM01_ITEMS, bm01Html, dmy, formCtx, type CheckItem, type FormCtx } from '../lib/maintForms';
import type { Page } from '../lib/profilePapers';

interface Check { id: string; vehicle_id: string; check_on: string; driver_id: string | null; route: string | null; odo_km: number | null; items: CheckItem[]; conclusion: string; note: string | null }
interface Veh { id: string; plate: string; is_active: boolean }
interface Drv { id: string; full_name: string; position: string; is_active: boolean }
interface Form { id: string | null; check_on: string; vehicle_id: string; driver_id: string; route: string; odo: string; items: CheckItem[]; conclusion: string; note: string }

const CONC: Record<string, string> = { du_dieu_kien: 'Đủ điều kiện khai thác', khong_du_dieu_kien: 'Không đủ điều kiện', chua_ket_luan: 'Chưa kết luận' };
const blankItems = (): CheckItem[] => BM01_ITEMS.map((_, i) => ({ no: i + 1, state: null, note: '' }));

export function DailyCheck({ tenantId, me, canEdit, vehicles, drivers }: {
  tenantId: string; me: { id: string | null; name: string }; canEdit: boolean; vehicles: Veh[]; drivers: Drv[];
}) {
  const toast = useToast();
  const [day, setDay] = useState(today());
  const [rows, setRows] = useState<Check[]>([]);
  const [f, setF] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<{ title: string; pages: Page[] } | null>(null);
  const [ctx, setCtx] = useState<FormCtx | null>(null);

  useEffect(() => { void formCtx(tenantId, me).then(setCtx).catch(() => undefined); }, [tenantId, me.id, me.name]);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('vehicle_daily_checks').select('id, vehicle_id, check_on, driver_id, route, odo_km, items, conclusion, note')
      .eq('check_on', day).order('created_at');
    if (error) return toast('error', error.message);
    setRows((data ?? []) as Check[]);
  }, [day, toast]);
  useEffect(() => { void load(); }, [load]);

  const plate = (id: string) => vehicles.find((v) => v.id === id)?.plate ?? '?';
  const driver = (id: string | null) => drivers.find((d) => d.id === id)?.full_name ?? '';

  function open(c: Check | null) {
    setF(c ? { id: c.id, check_on: c.check_on, vehicle_id: c.vehicle_id, driver_id: c.driver_id ?? '', route: c.route ?? '', odo: c.odo_km?.toString() ?? '',
      items: BM01_ITEMS.map((_, i) => c.items.find((x) => x.no === i + 1) ?? { no: i + 1, state: null, note: '' }), conclusion: c.conclusion, note: c.note ?? '' }
      : { id: null, check_on: day, vehicle_id: vehicles.find((v) => v.is_active)?.id ?? '', driver_id: '', route: '', odo: '', items: blankItems(), conclusion: 'chua_ket_luan', note: '' });
  }
  const setItem = (i: number, p: Partial<CheckItem>) => f && setF({ ...f, items: f.items.map((x, k) => (k === i ? { ...x, ...p } : x)) });

  async function save() {
    if (!f) return;
    if (!f.vehicle_id) return toast('error', 'Chọn xe');
    const anyBad = f.items.some((x) => x.state === 'khong_dat');
    if (anyBad && f.conclusion === 'du_dieu_kien') return toast('error', 'Có hạng mục Không đạt thì không thể kết luận Đủ điều kiện khai thác');
    setBusy(true);
    const payload = { vehicle_id: f.vehicle_id, check_on: f.check_on, driver_id: f.driver_id || null, route: f.route.trim() || null,
      odo_km: f.odo.trim() === '' ? null : Math.round(Number(f.odo)), items: f.items, conclusion: f.conclusion, note: f.note.trim() || null };
    const res = f.id ? await supabase.from('vehicle_daily_checks').update(payload).eq('id', f.id) : await supabase.from('vehicle_daily_checks').insert(payload);
    setBusy(false);
    if (res.error) return toast('error', errMsg(res.error));
    toast('ok', f.id ? 'Đã lưu phiếu BM-01' : 'Đã thêm phiếu BM-01');
    setF(null);
    await load();
  }
  async function del(c: Check) {
    const { error } = await supabase.from('vehicle_daily_checks').delete().eq('id', c.id);
    if (error) return toast('error', errMsg(error));
    toast('ok', 'Đã xóa phiếu BM-01');
    await load();
  }
  function print(pages: { title: string; html: string }) {
    setView({ title: pages.title, pages: [{ html: pages.html, land: false }] });
  }

  return (
    <section className="card">
      <div className="item-head">
        <h2>Kiểm tra trước chuyến · BM-01 · {rows.length} phiếu ngày {dmy(day)}</h2>
        <div className="actions">
          <button className="btn small" onClick={() => ctx ? print({ title: 'BM-01 phiếu trắng', html: bm01Html(ctx, { day: '', plate: '', driver: '', route: '', odo: '', items: [], conclusion: '', note: '' }) }) : toast('error', 'Đang tải dữ liệu đơn vị, thử lại sau giây lát')}>In phiếu trắng</button>
          {canEdit && <button className="btn small primary" onClick={() => open(null)}>+ Phiếu BM-01</button>}
        </div>
      </div>
      <div className="inline-form">
        <label>Ngày<input type="date" value={day} onChange={(e) => setDay(e.target.value || today())} /></label>
      </div>
      <p className="muted small">Kiểm tra 12 hạng mục trước khi xe chạy: lốp, phanh, đèn, dầu, thoát hiểm, bình chữa cháy, giấy tờ… Hạng mục nào Không đạt phải khắc phục hoặc đưa xe kiểm tra trước khi khai thác.</p>
      {rows.length === 0 && <p className="muted">Chưa có phiếu BM-01 cho ngày này.</p>}
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="plist">
            <thead><tr><th>Xe</th><th>Lái xe</th><th>Tuyến</th><th>Km đầu ngày</th><th>Kết luận</th><th /></tr></thead>
            <tbody>
              {rows.map((c) => {
                const bad = c.items.filter((x) => x.state === 'khong_dat').length;
                return (
                  <tr key={c.id}>
                    <td><b>{plate(c.vehicle_id)}</b></td>
                    <td>{driver(c.driver_id)}</td>
                    <td>{c.route}</td>
                    <td>{c.odo_km != null ? c.odo_km.toLocaleString('vi-VN') : ''}</td>
                    <td><span className={`badge ${c.conclusion === 'khong_du_dieu_kien' ? 'locked' : ''}`}>{CONC[c.conclusion]}</span>{bad > 0 && <div className="small muted">{bad} hạng mục không đạt</div>}</td>
                    <td className="hs-act">
                      <button className="btn small" onClick={() => ctx && print({ title: `BM-01 · ${plate(c.vehicle_id)} · ${dmy(c.check_on)}`,
                        html: bm01Html(ctx, { day: c.check_on, plate: plate(c.vehicle_id), driver: driver(c.driver_id), route: c.route ?? '', odo: c.odo_km != null ? String(c.odo_km) : '', items: c.items, conclusion: c.conclusion, note: c.note ?? '' }) })}>In</button>
                      {canEdit && <><button className="btn small" onClick={() => open(c)}>Sửa</button>
                        <button className="btn small link danger-text" onClick={() => void del(c)}>Xóa</button></>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {f && (
        <Modal wide title={f.id ? 'Sửa phiếu BM-01' : 'Phiếu BM-01 mới'} onClose={() => setF(null)}>
          <div className="form">
            <div className="bm-grid">
              <label>Ngày<input type="date" value={f.check_on} onChange={(e) => setF({ ...f, check_on: e.target.value })} /></label>
              <label>Xe<select value={f.vehicle_id} onChange={(e) => setF({ ...f, vehicle_id: e.target.value })}>
                <option value="">Chọn xe</option>{vehicles.filter((v) => v.is_active || v.id === f.vehicle_id).map((v) => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></label>
              <label>Lái xe<select value={f.driver_id} onChange={(e) => setF({ ...f, driver_id: e.target.value })}>
                <option value="">Chọn lái xe</option>{drivers.filter((d) => (d.position === 'lai_xe' && d.is_active) || d.id === f.driver_id).map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}</select></label>
              <label>Tuyến<input value={f.route} onChange={(e) => setF({ ...f, route: e.target.value })} /></label>
              <label>Km đầu ngày<input type="number" min={0} inputMode="numeric" value={f.odo} onChange={(e) => setF({ ...f, odo: e.target.value })} /></label>
            </div>
            <div className="table-wrap">
              <table className="bm-table">
                <thead><tr><th>STT</th><th>Hạng mục kiểm tra</th><th>Đạt</th><th>Không đạt</th><th>Ghi chú / xử lý</th></tr></thead>
                <tbody>
                  {BM01_ITEMS.map((s, i) => (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      <td>{s}</td>
                      <td><input type="radio" name={`bm01-${i}`} aria-label={`Đạt ${i + 1}`} checked={f.items[i]?.state === 'dat'} onChange={() => setItem(i, { state: 'dat' })} /></td>
                      <td><input type="radio" name={`bm01-${i}`} aria-label={`Không đạt ${i + 1}`} checked={f.items[i]?.state === 'khong_dat'} onChange={() => setItem(i, { state: 'khong_dat' })} /></td>
                      <td><input value={f.items[i]?.note ?? ''} aria-label={`Ghi chú ${i + 1}`} onChange={(e) => setItem(i, { note: e.target.value })} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <label>Kết luận<select value={f.conclusion} onChange={(e) => setF({ ...f, conclusion: e.target.value })}>
              {Object.entries(CONC).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label>Hư hỏng / kiến nghị<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
            <div className="actions">
              <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? 'Đang lưu…' : 'Lưu phiếu'}</button>
              <button type="button" className="btn link" onClick={() => setF(null)}>Thôi</button>
            </div>
          </div>
        </Modal>
      )}
      {view && <PaperView title={view.title} pages={view.pages} onClose={() => setView(null)} />}
    </section>
  );
}
