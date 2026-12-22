// Phiếu sửa chữa phương tiện khổ A4, trình bày theo khung văn bản NĐ 30/2020 (lề 30/15/20/20 mm, Times New Roman 13 pt).
// Một nguồn HTML (repairSheetPages) dùng cho cả bản in trên màn hình và bản PDF lưu vào Lưu trữ hồ sơ; tối đa 12 hạng mục mỗi trang.
// Nội dung: đầu trang công ty, tiêu đề, số phiếu và ngày, số xe và lái xe, bảng hạng mục có ĐVT, tổng tiền và bằng chữ,
// chữ ký Người lập phiếu · Lái xe · Giám đốc.
import { useEffect, useState } from 'react';
import { Overlay } from '../lib/overlay';
import { letterhead, loadBrand, useBrand, type Brand } from '../lib/brand';
import { companyFileUrl } from '../lib/documents';
import { officialFrame } from '../lib/pdfMaker';
import { sanitizeHtml } from '../lib/sanitize';
import { loadSigns, showName, type Sign } from '../lib/signatures';
import { supabase } from '../lib/supabase';
import { moneyWords } from '../lib/vnWords';
import { receiptHtml, type ReceiptData } from '../lib/receipt';
import { PAGE_A4, PAGE_K80, setPrintPage, clearPrintPage } from '../lib/print';

export interface RepairPrintOrder {
  id: string; code: string; vehicle_id: string; driver_id?: string | null; plate: string; repaired_on: string; odo_km: number | null; workshop: string | null; note: string | null; created_by: string | null;
  items: { content: string; unit: string | null; qty: number; unit_price: number }[];
}
interface Info { co: { name: string; address: string; phone: string; tax: string }; logo: string | null; driver: string; driverSign: Sign | null; maker: string; sign: Sign | null }

// Tiền trên phiếu in: làm tròn nguyên (đồng bộ hiển thị với bảng danh sách phiếu — cùng làm tròn VND)
const money = (n: number) => Math.round(n).toLocaleString('vi-VN');
const dmy = (d: string) => d.split('-').reverse().join('/');
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

async function loadInfo(o: RepairPrintOrder, tenantId: string, me: { id: string | null; name: string }, asData = false): Promise<Info> {
  const [tn, logo, tr, mk] = await Promise.all([
    supabase.from('tenants').select('name, legal_name, address, phone, tax_code').maybeSingle(),
    companyFileUrl(tenantId, 'logo.png').catch(() => null),
    // lái xe: lái xe 1 của chuyến gần nhất của xe trong 7 ngày tính đến ngày sửa
    supabase.from('trips').select('id').eq('vehicle_id', o.vehicle_id).neq('status', 'huy').lte('service_date', o.repaired_on).gte('service_date', addDays(o.repaired_on, -7))
      .order('service_date', { ascending: false }).order('depart_at', { ascending: false }).limit(1),
    o.created_by ? supabase.from('staff_members').select('id, full_name').eq('user_id', o.created_by).limit(1) : Promise.resolve({ data: [] }),
  ]);
  const t = (tn.data ?? {}) as { name?: string; legal_name?: string | null; address?: string | null; phone?: string | null; tax_code?: string | null };
  let driver = '', driverSign: Sign | null = null;
  const tid = ((tr.data ?? []) as { id: string }[])[0]?.id;
  // lái xe đã chọn trên phiếu; phiếu cũ chưa chọn thì như trước (lái xe chuyến gần nhất)
  if (o.driver_id || tid) {
    const c = o.driver_id ? null : await supabase.from('trip_crew').select('staff_id').eq('trip_id', tid!).eq('role', 'lai_xe_1').eq('active', true).limit(1);
    const sid = o.driver_id ?? ((c?.data ?? []) as { staff_id: string }[])[0]?.staff_id;
    if (sid) {
      const dr = (((await supabase.from('staff_members').select('full_name, user_id').eq('id', sid).limit(1)).data ?? []) as { full_name: string; user_id: string | null }[])[0];
      driver = dr?.full_name ?? '';
      // chữ ký lái xe: chữ ký lưu theo hồ sơ nhân viên, chưa có thì theo tài khoản đăng nhập
      const keys = [`nv_${sid}`, dr?.user_id ?? null];
      const m = await loadSigns(tenantId, keys, asData).catch(() => new Map<string, Sign>());
      driverSign = keys.map((k) => (k ? m.get(k) : undefined)).find((x) => x?.img) ?? null;
    }
  }
  const st = ((mk.data ?? []) as { id: string; full_name: string }[])[0];
  const maker = st?.full_name ?? (o.created_by && o.created_by === me.id ? me.name : '');
  let sign: Sign | null = null;
  if (st || o.created_by) {
    const keys = [st ? `nv_${st.id}` : null, o.created_by];
    const m = await loadSigns(tenantId, keys, asData).catch(() => new Map<string, Sign>());
    sign = keys.map((k) => (k ? m.get(k) : undefined)).find((x) => x?.img) ?? null;
  }
  return { co: { name: t.legal_name || t.name || '', address: t.address ?? '', phone: t.phone ?? '', tax: t.tax_code ?? '' }, logo, driver, driverSign, maker, sign };
}

const esc = (t: unknown) => String(t ?? '').replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' })[c]!);
const TH = 'border:1px solid #000;padding:3px 4px;font-weight:bold;background:#e2e8f0;vertical-align:middle';
const TD = 'border:1px solid #000;padding:3px 4px;vertical-align:top';

const PER_PAGE = 12;

/** Phiếu sửa chữa khổ A4 trong khung NĐ 30/2020, tối đa 12 hạng mục mỗi trang. Từ trang 2 lặp tiêu đề bảng và số phiếu;
 *  tổng tiền, bằng chữ, ghi chú và chữ ký chỉ có ở trang cuối. Một nguồn HTML cho bản in trên màn hình và bản PDF. */
export function repairSheetPages(o: RepairPrintOrder, info: Info, brand: Brand, now: Date): string[] {
  const total = o.items.reduce((a, i) => a + Number(i.qty) * Number(i.unit_price), 0);
  const cols = ['STT', 'Nội dung sửa chữa', 'ĐVT', 'SL', 'Đơn giá', 'Thành tiền'];
  const head = cols.map((h, i) => `<th style="${TH};width:${i === 0 ? '7%' : i === 2 ? '9%' : i === 3 ? '8%' : i === 4 || i === 5 ? '15%' : ''};text-align:${i > 2 ? 'right' : i === 0 ? 'center' : 'left'}">${h}</th>`).join('');
  const sg: [string, string, Sign | null][] = [['Người lập phiếu', info.maker, info.sign], ['Lái xe', info.driver, info.driverSign], ['Giám đốc', '', null]];
  const chunks: RepairPrintOrder['items'][] = [];
  for (let i = 0; i < o.items.length; i += PER_PAGE) chunks.push(o.items.slice(i, i + PER_PAGE));
  if (!chunks.length) chunks.push([]);
  return chunks.map((list, p) => {
    const last = p === chunks.length - 1;
    const from = p * PER_PAGE;
    const rows = list.map((i, k) => `<tr><td style="${TD};text-align:center">${from + k + 1}</td><td style="${TD}">${esc(i.content)}</td><td style="${TD}">${esc(i.unit ?? '')}</td>`
      + `<td style="${TD};text-align:right">${Number(i.qty).toLocaleString('vi-VN')}</td><td style="${TD};text-align:right">${money(Number(i.unit_price))}</td>`
      + `<td style="${TD};text-align:right">${money(Number(i.qty) * Number(i.unit_price))}</td></tr>`).join('');
    const totalRow = `<tr><td colspan="5" style="${TD};text-align:right"><b>Tổng cộng</b></td><td style="${TD};text-align:right"><b>${money(total)}</b></td></tr>`;
    const top = p === 0
      ? `${letterhead(brand)}
    <h2 style="text-align:center;margin:6px 0 2px;font-size:14pt">PHIẾU SỬA CHỮA PHƯƠNG TIỆN</h2>
    <div style="text-align:center;margin-bottom:6px">Số phiếu: <b>${esc(o.code)}</b> · Ngày: <b>${dmy(o.repaired_on)}</b></div>
    <div style="margin:6px 0">Số xe: <b>${esc(o.plate)}</b> &nbsp;·&nbsp; Lái xe: <b>${esc(info.driver) || '..............................'}</b>${o.odo_km ? ` &nbsp;·&nbsp; Số km: <b>${money(o.odo_km)}</b>` : ''}${o.workshop ? ` &nbsp;·&nbsp; Cơ sở sửa chữa: <b>${esc(o.workshop)}</b>` : ''}</div>`
      : `<div style="text-align:center;margin-bottom:6px"><b>PHIẾU SỬA CHỮA PHƯƠNG TIỆN (tiếp)</b></div>
    <div style="text-align:center;margin-bottom:6px">Số phiếu: <b>${esc(o.code)}</b> · Số xe: <b>${esc(o.plate)}</b> · Ngày: <b>${dmy(o.repaired_on)}</b></div>`;
    const table = `<table style="width:100%;border-collapse:collapse;font-size:12pt"><tr>${head}</tr>${rows}${last ? totalRow : ''}</table>`;
    const tail = last
      ? `<div style="margin-top:6px">Bằng chữ: <b>${total > 0 ? esc(moneyWords(Math.round(total))) : 'Không đồng'}</b>.${o.note ? ` Ghi chú: ${esc(o.note)}` : ''}</div>
    <div style="text-align:right;margin-top:8px;font-style:italic">Ngày ${String(now.getDate()).padStart(2, '0')} tháng ${String(now.getMonth() + 1).padStart(2, '0')} năm ${now.getFullYear()}</div>
    <table style="width:100%;margin-top:4px;border-collapse:collapse"><tr>${sg.map(([t, n, s]) =>
      `<td style="width:33%;text-align:center;vertical-align:top"><b>${t.toUpperCase()}</b><br><i style="font-size:11pt">(Ký, ghi rõ họ tên)</i>`
      + `<div style="height:68px;display:flex;align-items:center;justify-content:center">${s?.img ? `<img src="${s.img}" alt="" style="max-height:64px;max-width:170px">` : ''}</div><b>${showName(s) ? esc(n) : ''}</b></td>`).join('')}</tr></table>`
      : '';
    return officialFrame(`${top}${table}${tail}`, p ? p + 1 : undefined);
  });
}

/** Các trang phiếu sửa chữa (HTML, ảnh logo, chữ ký nhúng sẵn) để lưu PDF vào Lưu trữ hồ sơ – cùng nội dung bản in */
export async function repairPaperPages(o: RepairPrintOrder, tenantId: string, me: { id: string | null; name: string }): Promise<string[]> {
  const info = await loadInfo(o, tenantId, me, true);
  return repairSheetPages(o, info, await loadBrand(), new Date());
}

export function RepairPrint({ order, tenantId, me, onClose }: { order: RepairPrintOrder; tenantId: string; me: { id: string | null; name: string }; onClose: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [size, setSize] = useState<'a4' | 'k80'>('a4');
  const got = useBrand();
  useEffect(() => { let on = true; void loadInfo(order, tenantId, me).then((x) => { if (on) setInfo(x); }); return () => { on = false; }; }, [order, tenantId, me.id, me.name]); // eslint-disable-line react-hooks/exhaustive-deps
  // Đóng khung in thì trả lại bộ @page mặc định cho các luồng in khác (lib/print.ts)
  useEffect(() => clearPrintPage, []);
  const total = order.items.reduce((a, i) => a + Number(i.qty) * Number(i.unit_price), 0);
  // Bản K80: bill dọc dùng chung lib/receipt.ts — cùng dữ liệu bản A4, số tiền làm tròn nguyên như bảng
  const receipt: ReceiptData | null = info ? {
    company: { name: info.co.name, address: info.co.address, phone: info.co.phone },
    title: 'Phiếu sửa chữa',
    meta: [['Số phiếu:', order.code], ['Ngày:', dmy(order.repaired_on)], ['Xe:', order.plate],
      ...(info.driver ? [['Lái xe:', info.driver]] as [string, string][] : []),
      ...(order.odo_km ? [['Số km:', money(order.odo_km)]] as [string, string][] : []),
      ...(order.workshop ? [['Cơ sở sửa chữa:', order.workshop]] as [string, string][] : [])],
    items: order.items.map((i) => ({ label: i.content, qty: `${Number(i.qty).toLocaleString('vi-VN')} ${i.unit ?? ''} × ${money(Number(i.unit_price))}`, amount: `${money(Number(i.qty) * Number(i.unit_price))} đ` })),
    totals: [['TỔNG CỘNG:', `${money(total)} đ`], ['Bằng chữ:', total > 0 ? moneyWords(Math.round(total)) : 'Không đồng']],
    note: order.note ?? undefined,
    footer: ['Người lập phiếu', ...(info.maker ? [info.maker] : []), '(Ký, ghi rõ họ tên)'],
  } : null;
  const printNow = () => { setPrintPage(size === 'k80' ? PAGE_K80 : PAGE_A4); window.print(); };
  return (
    <Overlay>
    <div className="lenh-overlay">
      <div className="lenh-bar no-print">
        <b>Phiếu sửa chữa {order.code}</b>
        <div className="pv-sizes" role="group" aria-label="Chọn khổ giấy in">
          <button type="button" className={size === 'a4' ? 'on' : ''} onClick={() => setSize('a4')}>A4 (Dọc)</button>
          <button type="button" className={size === 'k80' ? 'on' : ''} onClick={() => setSize('k80')}>K80 (80mm)</button>
        </div>
        <button className="btn small primary" disabled={!info} onClick={printNow}>In ngay</button>
        <button className="btn small" onClick={onClose}>Đóng</button>
      </div>
      <div className="pv-stage">
      {!info ? <p className="muted">Đang chuẩn bị phiếu…</p>
        : size === 'k80' && receipt
          ? <div className="k80-doc" dangerouslySetInnerHTML={{ __html: sanitizeHtml(receiptHtml(receipt)) }} />
          : repairSheetPages(order, info,
            got ?? { name: info.co.name, address: info.co.address, phone: info.co.phone, hotline: '', email: '', website: '', logo: info.logo }, new Date()).map((h, k) => (
            <div key={k} className="lenh dp doc-sheet rp-print" dangerouslySetInnerHTML={{ __html: sanitizeHtml(h) }} />
          ))}
      </div>
    </div>
    </Overlay>
  );
}
