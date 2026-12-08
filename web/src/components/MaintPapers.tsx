// Biên bản của một phiếu sửa chữa / bảo dưỡng theo Bộ hồ sơ 2026:
// BM-02 kiểm tra trước bảo dưỡng · BM-03 đề nghị sửa chữa · BM-04 phiếu giao việc (in từ hạng mục) ·
// BM-05 nghiệm thu · BM-06 bàn giao và bảo hành. Lưu trên chính phiếu (repair_orders), in từng biểu mẫu.
import { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { PaperView } from './ProfilePapers';
import { errMsg, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import {
  BM02_CONCLUSION, BM02_REASONS, BM02_SYSTEMS, BM03_APPROVAL, BM03_PRIORITY, BM03_RECOMMEND, BM05_CONCLUSION, BM05_DOCS, BM05_ITEMS,
  BM06_CONDITION, BM06_DOCS, bm02Html, bm03Html, bm04Html, bm05Html, bm06Html, formCtx, type Acc, type Bm04Line, type CheckItem, type FormCtx, type PreCheck, type Req,
} from '../lib/maintForms';
import { loadFleet, type Fleet } from '../lib/maintYear';
import type { Page } from '../lib/profilePapers';

export interface PapersOrder {
  id: string; code: string; vehicle_id: string; plate: string; repaired_on: string; odo_km: number | null; workshop: string | null;
  handover_on: string | null; warranty_months: number | null; warranty_km: number | null;
  pre_check: PreCheck | null; request: Req | null; acceptance: Acc | null;
  items: (Bm04Line & { unit_price: number })[];
}
type Tab = 'pre' | 'req' | 'bd4' | 'acc' | 'hand';
const TABS: [Tab, string][] = [['pre', 'BM-02 Kiểm tra trước BD'], ['req', 'BM-03 Đề nghị SC'], ['bd4', 'BM-04 Giao việc'], ['acc', 'BM-05 Nghiệm thu'], ['hand', 'BM-06 Bàn giao']];

const fixItems = (items: CheckItem[] | undefined, n: number): CheckItem[] =>
  Array.from({ length: n }, (_, i) => items?.find((x) => x.no === i + 1) ?? { no: i + 1, state: null, note: '' });
const blankPre = (): PreCheck => ({ reasons: [], reason_other: '', items: fixItems([], BM02_SYSTEMS.length), reported: '', conclusion: '' });
const blankReq = (code: string): Req => ({ no: code, found_by: '', dept: '', description: '', lines: Array.from({ length: 5 }, () => ({ part: '', fault: '', priority: '', proposal: '' })), recommend: '', estimate: '', basis: '', approval: '', extra_work: '', extra_approval: '' });
const blankAcc = (): Acc => ({ on: '', place: '', items: fixItems([], BM05_ITEMS.length), conclusion: '', extra: '', docs: [], done_scope: '', condition: '', condition_note: '', parts: '', handover_docs: [] });
const toggle = (xs: string[], x: string) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);
const STATE: Record<string, string> = { '': '— chưa kiểm tra', dat: 'Đạt', khong_dat: 'Không đạt' };

export function OrderPapers({ order, tenantId, me, onClose, onSaved }: {
  order: PapersOrder; tenantId: string; me: { id: string | null; name: string }; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('pre');
  const [pre, setPre] = useState<PreCheck>(() => ({ ...blankPre(), ...(order.pre_check ?? {}), items: fixItems(order.pre_check?.items, BM02_SYSTEMS.length) }));
  const [req, setReq] = useState<Req>(() => ({ ...blankReq(order.code), ...(order.request ?? {}), lines: Array.from({ length: 5 }, (_, i) => order.request?.lines[i] ?? { part: '', fault: '', priority: '', proposal: '' }) }));
  const [acc, setAcc] = useState<Acc>(() => ({ ...blankAcc(), ...(order.acceptance ?? {}), items: fixItems(order.acceptance?.items, BM05_ITEMS.length) }));
  const [hand, setHand] = useState({ handover_on: order.handover_on ?? '', warranty_months: order.warranty_months?.toString() ?? '', warranty_km: order.warranty_km?.toString() ?? '' });
  const [fleet, setFleet] = useState<Fleet | null>(null);
  const [ctx, setCtx] = useState<FormCtx | null>(null);
  const [view, setView] = useState<{ title: string; pages: Page[] } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadFleet().then((list) => setFleet(list.find((v) => v.id === order.vehicle_id) ?? null)).catch(() => undefined);
    void formCtx(tenantId, me).then(setCtx).catch(() => undefined);
  }, [order.id]);

  const odo = order.odo_km != null ? String(order.odo_km) : '';
  const brand = fleet?.type ?? '';

  function print(t: Tab) {
    if (!ctx) return toast('error', 'Đang tải dữ liệu đơn vị, thử lại sau giây lát');
    const html = t === 'pre' ? bm02Html(ctx, { date: order.repaired_on, plate: order.plate, brand, vin: fleet?.chassis ?? '', odo, pre })
      : t === 'req' ? bm03Html(ctx, { code: order.code, date: order.repaired_on, plate: order.plate, brand, odo, req })
      : t === 'bd4' ? bm04Html(ctx, { code: order.code, date: order.repaired_on, plate: order.plate, odo, workshop: order.workshop ?? '', lines: order.items,
        extra: { work: req.extra_work ?? '', approval: req.extra_approval ?? '' } })
      : t === 'acc' ? bm05Html(ctx, { code: order.code, plate: order.plate, odo, workshop: order.workshop ?? '', date: order.repaired_on, acc })
      : bm06Html(ctx, { code: order.code, plate: order.plate, brand, odo, handover_on: hand.handover_on || null,
        warranty_months: hand.warranty_months === '' ? null : Number(hand.warranty_months), warranty_km: hand.warranty_km === '' ? null : Number(hand.warranty_km), acc });
    const label = TABS.find((x) => x[0] === t)?.[1] ?? '';
    setView({ title: `${label} · ${order.code}`, pages: [{ html, land: false }] });
  }

  async function save() {
    setBusy(true);
    try {
      const { error } = await supabase.from('repair_orders').update({
        pre_check: pre, request: req, acceptance: acc,
        handover_on: hand.handover_on || null,
        warranty_months: hand.warranty_months === '' ? null : Number(hand.warranty_months),
        warranty_km: hand.warranty_km === '' ? null : Number(hand.warranty_km),
      }).eq('id', order.id);
      if (error) throw new Error(error.message);
      toast('ok', `Đã lưu biên bản phiếu ${order.code}`);
      onSaved();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const setPreItem = (i: number, p: Partial<CheckItem>) => setPre({ ...pre, items: pre.items.map((x, k) => (k === i ? { ...x, ...p } : x)) });
  const setAccItem = (i: number, p: Partial<CheckItem>) => setAcc({ ...acc, items: acc.items.map((x, k) => (k === i ? { ...x, ...p } : x)) });
  const setLine = (i: number, p: Partial<Req['lines'][number]>) => setReq({ ...req, lines: req.lines.map((x, k) => (k === i ? { ...x, ...p } : x)) });
  const stateSel = (v: CheckItem['state'], on: (s: CheckItem['state']) => void) => (
    <select value={v ?? ''} onChange={(e) => on(e.target.value === '' ? null : (e.target.value as 'dat' | 'khong_dat'))}>
      {Object.entries(STATE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
    </select>
  );

  return (
    <>
      <Modal xwide title={`Biên bản · phiếu ${order.code} · ${order.plate}`} onClose={onClose}>
        <div className="bm-tabs" role="tablist">
          {TABS.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={`btn small ${tab === k ? 'primary' : ''}`} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>

        {tab === 'pre' && (
          <div className="form">
            <p className="small muted">Kiểm tra tình trạng xe trước khi bảo dưỡng hoặc sửa chữa. Mỗi hệ thống chọn Đạt hoặc Không đạt.</p>
            <div className="bm-checks">
              {Object.entries(BM02_REASONS).map(([k, l]) => (
                <label key={k}><input type="checkbox" checked={pre.reasons.includes(k)} onChange={() => setPre({ ...pre, reasons: toggle(pre.reasons, k) })} /> {l}</label>
              ))}
            </div>
            {pre.reasons.includes('khac') && <label>Lý do khác<input value={pre.reason_other} onChange={(e) => setPre({ ...pre, reason_other: e.target.value })} /></label>}
            <div className="table-wrap">
              <table className="bm-table">
                <thead><tr><th>Hệ thống / hạng mục</th><th>Kết quả</th><th>Tình trạng quan sát / đề xuất</th></tr></thead>
                <tbody>
                  {BM02_SYSTEMS.map((s, i) => (
                    <tr key={s}>
                      <td>{s}</td>
                      <td>{stateSel(pre.items[i]?.state ?? null, (v) => setPreItem(i, { state: v }))}</td>
                      <td><input value={pre.items[i]?.note ?? ''} aria-label={`Ghi chú ${s}`} onChange={(e) => setPreItem(i, { note: e.target.value })} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <label>Các lỗi được lái xe phản ánh<input value={pre.reported} onChange={(e) => setPre({ ...pre, reported: e.target.value })} /></label>
            <label>Kết luận kỹ thuật<select value={pre.conclusion} onChange={(e) => setPre({ ...pre, conclusion: e.target.value })}>
              <option value="">Chưa chọn</option>{Object.entries(BM02_CONCLUSION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          </div>
        )}

        {tab === 'req' && (
          <div className="form">
            <p className="small muted">Đề nghị sửa chữa khi phát hiện hư hỏng. Ghi rõ mức ưu tiên và đề xuất để người có thẩm quyền phê duyệt.</p>
            <div className="bm-grid">
              <label>Số yêu cầu<input value={req.no} onChange={(e) => setReq({ ...req, no: e.target.value })} /></label>
              <label>Người phát hiện<input value={req.found_by} onChange={(e) => setReq({ ...req, found_by: e.target.value })} /></label>
              <label>Bộ phận<input value={req.dept} onChange={(e) => setReq({ ...req, dept: e.target.value })} /></label>
              <label className="bm-wide">Mô tả hiện tượng / hư hỏng, thời điểm và điều kiện phát sinh<input value={req.description} onChange={(e) => setReq({ ...req, description: e.target.value })} /></label>
            </div>
            <div className="table-wrap">
              <table className="bm-table">
                <thead><tr><th>Bộ phận / hạng mục</th><th>Hiện trạng / lỗi</th><th>Mức độ ưu tiên</th><th>Đề xuất sửa chữa / thay thế</th></tr></thead>
                <tbody>
                  {req.lines.map((l, i) => (
                    <tr key={i}>
                      <td><input value={l.part} aria-label={`Bộ phận ${i + 1}`} onChange={(e) => setLine(i, { part: e.target.value })} /></td>
                      <td><input value={l.fault} aria-label={`Hiện trạng ${i + 1}`} onChange={(e) => setLine(i, { fault: e.target.value })} /></td>
                      <td><select value={l.priority} aria-label={`Ưu tiên ${i + 1}`} onChange={(e) => setLine(i, { priority: e.target.value })}>
                        <option value="">—</option>{BM03_PRIORITY.map((p) => <option key={p} value={p}>{p}</option>)}</select></td>
                      <td><input value={l.proposal} aria-label={`Đề xuất ${i + 1}`} onChange={(e) => setLine(i, { proposal: e.target.value })} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="bm-grid">
              <label>Đề xuất<select value={req.recommend} onChange={(e) => setReq({ ...req, recommend: e.target.value })}>
                <option value="">Chưa chọn</option>{Object.entries(BM03_RECOMMEND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label>Dự toán chi phí<input value={req.estimate} onChange={(e) => setReq({ ...req, estimate: e.target.value })} /></label>
              <label>Cơ sở đề xuất<input value={req.basis} onChange={(e) => setReq({ ...req, basis: e.target.value })} /></label>
              <label>Phê duyệt<select value={req.approval} onChange={(e) => setReq({ ...req, approval: e.target.value })}>
                <option value="">Chưa phê duyệt</option>{Object.entries(BM03_APPROVAL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            </div>
          </div>
        )}

        {tab === 'bd4' && (
          <div className="form">
            <p className="small muted">Phiếu giao việc lấy từ các hạng mục của phiếu {order.code}. Nhập người thực hiện, ngày hoàn thành, tình trạng phụ tùng cũ và kết quả ở mục <b>Sửa chữa</b> (nút Sửa phiếu).</p>
            <div className="table-wrap">
              <table className="bm-table">
                <thead><tr><th>Công việc</th><th>SL / ĐVT</th><th>Người thực hiện</th><th>Hoàn thành</th><th>Tình trạng phụ tùng cũ</th><th>Kết quả</th></tr></thead>
                <tbody>
                  {order.items.length === 0 && <tr><td colSpan={6} className="muted">Chưa có hạng mục.</td></tr>}
                  {order.items.map((x, i) => (
                    <tr key={i}><td>{x.content}</td><td>{x.qty}{x.unit ? ` ${x.unit}` : ''}</td><td>{x.assignee}</td><td>{x.done_on ?? ''}</td><td>{x.old_part}</td><td>{x.result}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="bm-grid">
              <label className="bm-wide">Phát sinh ngoài yêu cầu ban đầu<input value={req.extra_work ?? ''} onChange={(e) => setReq({ ...req, extra_work: e.target.value })} /></label>
              <label>Phê duyệt phát sinh<select value={req.extra_approval ?? ''} onChange={(e) => setReq({ ...req, extra_approval: e.target.value })}>
                <option value="">Chưa phê duyệt</option>{Object.entries(BM03_APPROVAL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            </div>
          </div>
        )}

        {tab === 'acc' && (
          <div className="form">
            <p className="small muted">Kiểm tra và nghiệm thu sau bảo dưỡng / sửa chữa, có chạy thử khi phù hợp và an toàn.</p>
            <div className="bm-grid">
              <label>Ngày nghiệm thu<input type="date" value={acc.on} onChange={(e) => setAcc({ ...acc, on: e.target.value })} /></label>
              <label>Địa điểm<input value={acc.place} onChange={(e) => setAcc({ ...acc, place: e.target.value })} /></label>
            </div>
            <div className="table-wrap">
              <table className="bm-table">
                <thead><tr><th>Nội dung kiểm tra / nghiệm thu</th><th>Kết quả</th><th>Ghi chú</th></tr></thead>
                <tbody>
                  {BM05_ITEMS.map((s, i) => (
                    <tr key={s}>
                      <td>{s}</td>
                      <td>{stateSel(acc.items[i]?.state ?? null, (v) => setAccItem(i, { state: v }))}</td>
                      <td><input value={acc.items[i]?.note ?? ''} aria-label={`Ghi chú nghiệm thu ${i + 1}`} onChange={(e) => setAccItem(i, { note: e.target.value })} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <label>Kết luận<select value={acc.conclusion} onChange={(e) => setAcc({ ...acc, conclusion: e.target.value })}>
              <option value="">Chưa chọn</option>{Object.entries(BM05_CONCLUSION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label>Tồn tại / khắc phục bổ sung<input value={acc.extra} onChange={(e) => setAcc({ ...acc, extra: e.target.value })} /></label>
            <div className="bm-checks">{BM05_DOCS.map((d) => (
              <label key={d}><input type="checkbox" checked={acc.docs.includes(d)} onChange={() => setAcc({ ...acc, docs: toggle(acc.docs, d) })} /> {d}</label>))}</div>
          </div>
        )}

        {tab === 'hand' && (
          <div className="form">
            <p className="small muted">Biên bản bàn giao xe cho đơn vị khai thác. Bảo hành ghi theo phiếu hoặc xác nhận của cơ sở sửa chữa.</p>
            <div className="bm-grid">
              <label>Ngày bàn giao<input type="date" value={hand.handover_on} onChange={(e) => setHand({ ...hand, handover_on: e.target.value })} /></label>
              <label>Địa điểm<input value={acc.place} onChange={(e) => setAcc({ ...acc, place: e.target.value })} /></label>
              <label className="bm-wide">Hạng mục đã hoàn thành<input value={acc.done_scope} onChange={(e) => setAcc({ ...acc, done_scope: e.target.value })} /></label>
              <label>Tình trạng xe khi bàn giao<select value={acc.condition} onChange={(e) => setAcc({ ...acc, condition: e.target.value })}>
                <option value="">Chưa chọn</option>{Object.entries(BM06_CONDITION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label>Ghi rõ lưu ý sau sửa chữa<input value={acc.condition_note} disabled={acc.condition !== 'luu_y'} onChange={(e) => setAcc({ ...acc, condition_note: e.target.value })} /></label>
              <label className="bm-wide">Phụ tùng / vật tư đã thay<input value={acc.parts} onChange={(e) => setAcc({ ...acc, parts: e.target.value })} /></label>
              <label>Bảo hành (tháng)<input type="number" min={0} max={120} inputMode="numeric" value={hand.warranty_months} onChange={(e) => setHand({ ...hand, warranty_months: e.target.value })} /></label>
              <label>Bảo hành (km)<input type="number" min={0} step={100} inputMode="numeric" value={hand.warranty_km} onChange={(e) => setHand({ ...hand, warranty_km: e.target.value })} /></label>
            </div>
            <p className="small muted">Tham chiếu: Thông tư số 53/2014/TT-BGTVT (Điều 6 và 9) ghi bảo hành tối thiểu 02 tháng hoặc 1.500 km, tùy điều kiện nào đến trước. Cần xác minh văn bản hiện hành.</p>
            <div className="bm-checks">{BM06_DOCS.map((d) => (
              <label key={d}><input type="checkbox" checked={acc.handover_docs.includes(d)} onChange={() => setAcc({ ...acc, handover_docs: toggle(acc.handover_docs, d) })} /> {d}</label>))}</div>
          </div>
        )}

        <div className="actions">
          <button type="button" className="btn" onClick={() => print(tab)}>In {TABS.find((x) => x[0] === tab)?.[1].split(' ')[0]}</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? 'Đang lưu…' : 'Lưu biên bản'}</button>
          <button type="button" className="btn link" onClick={onClose}>Thôi</button>
        </div>
      </Modal>
      {view && <PaperView title={view.title} pages={view.pages} onClose={() => setView(null)} />}
    </>
  );
}
