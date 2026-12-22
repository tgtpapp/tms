// Nút xem / in / lưu vào hồ sơ cho Lý lịch hành nghề người lái xe và Lý lịch phương tiện; lưu cả đội / cả đoàn xe một lượt.
import { sanitizeHtml } from '../lib/sanitize';
import { useLayoutEffect, useEffect, useRef, useState } from 'react';
import { Overlay } from '../lib/overlay';
import { PAGE_A4, setPrintPage, clearPrintPage } from '../lib/print';
import { Modal } from './Modal';
import { LogoPrefCheck } from './LogoPrefCheck';
import { useBrand, watermarkPage } from '../lib/brand';
import { useLogoPref } from '../lib/logoPref';
import { errMsg } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { resetFolders } from '../lib/dispatchPapers';
import {
  DRIVER_PATH, VEHICLE_PATH, driverPages, loadDriverPaper, loadVehiclePaper, saveDriverPaper, saveVehiclePaper, sharedBase, vehiclePages, type Page,
} from '../lib/profilePapers';

export type Me = { id: string | null; name: string };
type Kind = 'driver' | 'vehicle';

/** Xem trước các trang A4, bấm In. */
/** Mẫu 1 trang (kê khai giá Tết): đo nội dung ở đúng bề ngang in (A4 210 mm trừ lề 8 mm × 2 = 194 mm) rồi thu nhỏ vừa chiều cao in (297 − 2 × 8 = 281 mm), để không tách sang trang sau. */
function fitOnePage(x: HTMLElement): void {
  const page = x.parentElement as HTMLElement;
  const prev = page.style.width;
  page.style.width = '190mm';   // @page A4 lề 10mm (lib/print.ts) → vùng chữ 190mm
  const h = x.getBoundingClientRect().height;
  page.style.width = prev;
  const k = Math.min(1, (277 * 96 / 25.4) / Math.max(h, 1));
  if (k < 1) x.style.zoom = String(k);
}

export function PaperView({ title, pages, onClose, onPrint, logoPref, sheet, fit1 }: { title: string; pages: Page[]; onClose: () => void; onPrint?: () => void; logoPref?: boolean; sheet?: boolean; fit1?: boolean }) {
  const stack = useRef<HTMLDivElement>(null);
  // Đóng khung in: trả lại bộ @page mặc định cho các luồng in khác
  useEffect(clearPrintPage, []);
  // logoPref: bản in không có bản ghi (chấm công, bảng lương, lý lịch) theo tùy chọn chung trên máy; đổi ngay trên thanh xem
  const logoOn = useLogoPref(), logo = useBrand()?.logo;
  const showPages = logoPref && logoOn && logo ? pages.map((p) => ({ ...p, html: watermarkPage(p.html, logo, !!p.land) })) : pages;
  // 1) Nội dung rộng hơn trang (bảng nhiều cột): thu nhỏ vừa khổ giấy – in ra không bị cắt.
  // 2) Cửa sổ rộng tới 1100px (96vw) trên máy tính: phóng trang A4 vừa bề ngang cửa sổ cho rõ chữ; điện thoại: thu vừa màn hình.
  // Chỉ đổi zoom trên màn hình (quy tắc @media print đặt lại 1): nội dung và in luôn cỡ thật.
  useLayoutEffect(() => {
    const el = stack.current;
    if (!el) return;
    const fit = () => {
      const pages = [...el.querySelectorAll<HTMLElement>(':scope > .lenh')];
      pages.forEach((x) => { x.style.zoom = '1'; });
      el.querySelectorAll<HTMLElement>(':scope > .lenh > .dp-fit').forEach((x) => {
        x.style.zoom = '1';
        if (fit1) { fitOnePage(x); return; }
        const w = x.clientWidth, sw = x.scrollWidth;
        if (sw > w + 1) x.style.zoom = String(Math.max(0.45, w / sw));
      });
      const page = Math.max(...pages.map((x) => x.offsetWidth), 1);
      const cs = getComputedStyle(el), padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);   // khung trắng quanh trang
      const mobile = window.innerWidth <= 600;
      const avail = mobile ? (el.parentElement?.clientWidth ?? window.innerWidth) - 8 : Math.min(1100, window.innerWidth * 0.96);
      const z = Math.min(mobile ? 1 : 1.45, Math.max(0.3, (avail - padX) / page));
      pages.forEach((x) => { x.style.zoom = String(z); });
    };
    fit();
    const imgs = [...el.querySelectorAll('img')];
    imgs.forEach((i) => i.addEventListener('load', fit));
    window.addEventListener('resize', fit);
    return () => { window.removeEventListener('resize', fit); imgs.forEach((i) => i.removeEventListener('load', fit)); };
  }, [pages]);
  return (
    <Overlay>
    <div className="lenh-overlay paper-top">
      <div className="lenh-bar no-print">
        <b>{title}</b>
        {logoPref && <LogoPrefCheck />}
        <button className="btn small primary" onClick={() => { onPrint?.(); setPrintPage(PAGE_A4); window.print(); }}>In ngay</button>
        <button className="btn small" onClick={onClose}>Đóng</button>
      </div>
      <div className="pv-stage"><div className="print-stack pv-fit" ref={stack}>{showPages.map((p, i) => (
        <div key={i} className={`lenh dp${p.land ? ' land' : ''}${sheet ? ' doc-sheet' : ''}`}><div className="dp-fit" dangerouslySetInnerHTML={{ __html: sanitizeHtml(p.html) }} /></div>
      ))}</div></div>
    </div>
    </Overlay>
  );
}

/** Nút "Xem / in lý lịch" + "Lưu vào hồ sơ" cho 1 lái xe hoặc 1 xe. */
export function PaperActions({ kind, id, label, tenantId, me, canSave }: { kind: Kind; id: string; label: string; tenantId: string; me: Me; canSave: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [view, setView] = useState<Page[] | null>(null);
  const what = kind === 'driver' ? 'lý lịch hành nghề' : 'lý lịch phương tiện';

  async function preview() {
    setBusy('Đang lấy dữ liệu…');
    try { setView(kind === 'driver' ? driverPages(await loadDriverPaper(tenantId, id, me)) : vehiclePages(await loadVehiclePaper(tenantId, id, me))); }
    catch (e) { toast('error', errMsg(e)); } finally { setBusy(''); }
  }
  async function save() {
    setBusy('Đang tạo PDF và lưu…');
    try {
      resetFolders();
      if (kind === 'driver') await saveDriverPaper(await loadDriverPaper(tenantId, id, me));
      else await saveVehiclePaper(await loadVehiclePaper(tenantId, id, me));
      toast('ok', `Đã lưu ${what} ${label} vào hồ sơ`);
    } catch (e) { toast('error', errMsg(e)); } finally { setBusy(''); }
  }
  return (
    <>
      <div className="actions paper-acts">
        <button type="button" className="btn small" disabled={!!busy} onClick={() => void preview()}>🖨 Xem / in {what}</button>
        {canSave && <button type="button" className="btn small" disabled={!!busy} onClick={() => void save()}>💾 Lưu {what} vào hồ sơ</button>}
        {busy && <span className="small muted">{busy}</span>}
      </div>
      {view && <PaperView title={`${what.charAt(0).toUpperCase()}${what.slice(1)} · ${label}`} pages={view} onClose={() => setView(null)} logoPref />}
    </>
  );
}

/** Lưu lý lịch cho cả danh sách (mỗi người / mỗi xe 1 tệp, đã có thì thay bản mới). */
export function BulkPaperSave({ kind, items, tenantId, me, onClose }: { kind: Kind; items: { id: string; label: string }[]; tenantId: string; me: Me; onClose: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [log, setLog] = useState<string[] | null>(null);
  const what = kind === 'driver' ? 'lý lịch hành nghề' : 'lý lịch phương tiện';
  const path = (kind === 'driver' ? DRIVER_PATH() : VEHICLE_PATH()).join(' › ');

  async function run() {
    resetFolders();
    const base = sharedBase();
    const errs: string[] = [];
    let ok = 0, done = 0;
    setLog(null);
    const queue = [...items];
    const worker = async () => {
      for (let it = queue.shift(); it; it = queue.shift()) {
        try {
          if (kind === 'driver') await saveDriverPaper(await loadDriverPaper(tenantId, it.id, me, base));
          else await saveVehiclePaper(await loadVehiclePaper(tenantId, it.id, me, base));
          ok++;
        } catch (e) { errs.push(`${it.label}: ${errMsg(e)}`); }
        setBusy(`Đã lưu ${++done}/${items.length}…`);
      }
    };
    setBusy(`Đã lưu 0/${items.length}…`);
    await Promise.all([worker(), worker()]);
    setBusy('');
    const msg = `Đã lưu ${what} của ${ok}/${items.length} ${kind === 'driver' ? 'lái xe' : 'xe'}`;
    setLog([msg, ...errs]);
    toast(errs.length ? 'error' : 'ok', msg);
  }
  return (
    <Modal title={`Lưu ${what} vào hồ sơ`} onClose={() => { if (!busy) onClose(); }}>
      <div className="form">
        <p className="small">Tự lấy thông tin của từng {kind === 'driver' ? 'lái xe' : 'xe'} ({items.length}) và lưu mỗi {kind === 'driver' ? 'người' : 'xe'} 1 tệp PDF vào <b>{path}</b>.
          Đã có thì thay bằng bản mới (bản cũ ẩn).</p>
        <p className="small muted">Mẫu sổ: cần xác minh.</p>
        {busy && <p className="upload">{busy}</p>}
        <div className="actions">
          <button className="btn primary" disabled={!!busy || !items.length} onClick={() => void run()}>Lưu {items.length} tệp</button>
          <button className="btn" disabled={!!busy} onClick={onClose}>Đóng</button>
        </div>
        {log && <ul className="queue-list small">{log.map((x, i) => <li key={i} className={i ? 'error-text' : ''}>{x}</li>)}</ul>}
      </div>
    </Modal>
  );
}
