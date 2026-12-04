// Kế hoạch bảo dưỡng xe: hạn theo km hoặc theo tháng, cái nào đến trước thì nhắc trước.
// Lần gần nhất = phiếu sửa chữa loại "Bảo dưỡng" mới nhất; km đã chạy = tổng km xe sau ngày đó (hàm vehicle_maintenance).
import { boss, bossCol, company, head, signCol, signImg } from './profilePapers';
import { paginate } from './pdfMaker';
import { savePdf } from './dispatchPapers';
import { fetchAll, rpc, supabase } from './supabase';

export interface MaintCfg { km: number; months: number; warnKm: number; warnDays: number }
export const MAINT_KEYS = { km: 'bao_duong.chu_ky_km', months: 'bao_duong.chu_ky_thang', warnKm: 'bao_duong.bao_truoc_km', warnDays: 'bao_duong.bao_truoc_ngay' } as const;
export const MAINT_DEFAULT: MaintCfg = { km: 10000, months: 3, warnKm: 1000, warnDays: 15 };
/** Khuyến nghị nội bộ trong Bộ hồ sơ 2026 (HS-02): 4.000 km hoặc 3 tháng. Đặt dài hơn thì app cảnh báo. */
export const LONG_CYCLE = { km: 4000, months: 3 } as const;
export const isLongCycle = (c: MaintCfg) => c.km > LONG_CYCLE.km || c.months > LONG_CYCLE.months;
const NOTE_KEY = 'bao_duong.chu_ky_hang';
export interface MaintRow { vehicle_id: string; last_on: string | null; last_odo: number | null; last_code: string | null; km_since: number | null }
export type MaintState = 'qua_han' | 'sap_den' | 'con_han' | 'chua_co';
export interface Maint { row: MaintRow; state: MaintState; dueOn: string | null; daysLeft: number | null; kmLeft: number | null; dueOdo: number | null; text: string }

export const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
export const addMonths = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
};
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
export const dmy = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');
const n0 = (n: number) => Math.round(n).toLocaleString('vi-VN');

export async function loadMaintCfg(): Promise<MaintCfg> {
  const { data } = await supabase.from('tenant_settings').select('key, value').in('key', Object.values(MAINT_KEYS));
  const get = (k: string, d: number) => { const v = Number(((data ?? []) as { key: string; value: unknown }[]).find((x) => x.key === k)?.value); return Number.isFinite(v) && v >= 0 ? v : d; };
  return { km: get(MAINT_KEYS.km, MAINT_DEFAULT.km), months: get(MAINT_KEYS.months, MAINT_DEFAULT.months),
    warnKm: get(MAINT_KEYS.warnKm, MAINT_DEFAULT.warnKm), warnDays: get(MAINT_KEYS.warnDays, MAINT_DEFAULT.warnDays) };
}
/** Ghi chú chu kỳ bảo dưỡng theo hãng xe (ô nhập tự do, dùng để đối chiếu với khuyến nghị nội bộ). */
export async function loadMaintNote(): Promise<string> {
  const { data } = await supabase.from('tenant_settings').select('value').eq('key', NOTE_KEY).maybeSingle();
  return typeof data?.value === 'string' ? data.value : '';
}
export async function saveMaintNote(text: string): Promise<void> {
  const { error } = await supabase.from('tenant_settings').upsert({ key: NOTE_KEY, value: text.trim().slice(0, 300) }, { onConflict: 'tenant_id,key' });
  if (error) throw new Error(error.message);
}
export async function saveMaintCfg(c: MaintCfg): Promise<void> {
  const rows = (Object.keys(MAINT_KEYS) as (keyof MaintCfg)[]).map((k) => ({ key: MAINT_KEYS[k], value: Math.round(c[k]) }));
  const { error } = await supabase.from('tenant_settings').upsert(rows, { onConflict: 'tenant_id,key' });
  if (error) throw new Error(error.message);
}

/** Hạn bảo dưỡng của 1 xe: hạn ngày = lần gần nhất + chu kỳ tháng; còn km = chu kỳ km − km đã chạy. */
export function maintOf(row: MaintRow, c: MaintCfg, now = todayIso()): Maint {
  if (!row.last_on) return { row, state: 'chua_co', dueOn: null, daysLeft: null, kmLeft: null, dueOdo: null, text: 'Chưa có phiếu bảo dưỡng' };
  const dueOn = addMonths(row.last_on, c.months), daysLeft = days(now, dueOn), kmLeft = Math.round(c.km - Number(row.km_since ?? 0));
  const dueOdo = row.last_odo != null ? row.last_odo + c.km : null;
  const late: string[] = [];
  if (kmLeft < 0) late.push(`quá ${n0(-kmLeft)} km`);
  if (daysLeft < 0) late.push(`quá ${-daysLeft} ngày`);
  if (late.length) return { row, state: 'qua_han', dueOn, daysLeft, kmLeft, dueOdo, text: `Quá hạn bảo dưỡng: ${late.join(', ')}` };
  const soon = kmLeft <= c.warnKm || daysLeft <= c.warnDays;
  return { row, state: soon ? 'sap_den' : 'con_han', dueOn, daysLeft, kmLeft, dueOdo,
    text: `${soon ? 'Sắp đến hạn bảo dưỡng' : 'Còn hạn bảo dưỡng'}: còn ${n0(kmLeft)} km / ${daysLeft} ngày (hạn ${dmy(dueOn)})` };
}
export async function loadMaint(): Promise<{ cfg: MaintCfg; list: Maint[] }> {
  const [cfg, rows] = await Promise.all([loadMaintCfg(), rpc<MaintRow[]>('vehicle_maintenance', {})]);
  return { cfg, list: (rows ?? []).map((r) => maintOf(r, cfg)) };
}
const ORDER: Record<MaintState, number> = { qua_han: 0, sap_den: 1, chua_co: 2, con_han: 3 };
export const byUrgency = (a: Maint, b: Maint) => ORDER[a.state] - ORDER[b.state] || (a.daysLeft ?? 0) - (b.daysLeft ?? 0);

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
/** Các ngày dự kiến bảo dưỡng trong năm (theo chu kỳ tháng, từ hạn kế tiếp). */
export function planDates(m: Maint, c: MaintCfg, year: number): string[] {
  const out: string[] = [];
  let d = m.dueOn ?? `${year}-01-01`;
  if (!m.dueOn) { out.push('Bảo dưỡng ngay để lấy mốc'); return out; }
  while (Number(d.slice(0, 4)) < year) d = addMonths(d, c.months);
  for (let i = 0; i < 40 && Number(d.slice(0, 4)) === year; i++) { out.push(dmy(d)); d = addMonths(d, c.months); }
  return out;
}
const WD = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
/** Số ngày nhìn lại để tìm ngày xe thường đậu (theo km ghi nhận trong Km xe). */
export const LOOKBACK = 60;
const isoAdd = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const wdOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const maxIso = (a: string, b: string) => (a > b ? a : b);

/** Dữ liệu cho gợi ý: Odo hiện tại, km chạy trung bình, ngày trong tuần xe hay đậu, ngày đã có sửa chữa. */
export interface PlanData {
  odo: Record<string, number | null>;
  kmPerDay: Record<string, number>;
  park: Record<string, { wd: number; share: number } | null>;
  repairDays: Record<string, Set<string>>;
}

/** Đọc Km xe (vehicle_km), Odo gốc (vehicles) và phiếu sửa chữa từ hôm nay trở đi. Chỉ đọc. */
export async function loadPlanData(now = todayIso()): Promise<PlanData> {
  const yest = isoAdd(now, -1), from = isoAdd(now, -LOOKBACK), from30 = isoAdd(now, -30);
  const [veh, sums, km, rep] = await Promise.all([
    supabase.from('vehicles').select('id, odo_start').eq('is_active', true),
    rpc<{ vehicle_id: string; km_since_odo: number }[]>('vehicle_km_summary', { p_from: '2000-01-01', p_to: isoAdd(now, 1) }),
    fetchAll<{ vehicle_id: string; run_date: string; km: number }>(() => supabase.from('vehicle_km').select('vehicle_id, run_date, km').gte('run_date', from).lte('run_date', yest).order('id')),
    fetchAll<{ vehicle_id: string; repaired_on: string }>(() => supabase.from('repair_orders').select('vehicle_id, repaired_on').gte('repaired_on', now).order('id')),
  ]);
  if (veh.error) throw new Error(veh.error.message);
  const vehicles = (veh.data ?? []) as { id: string; odo_start: number | null }[];
  const odoAdd = Object.fromEntries((sums ?? []).map((s) => [s.vehicle_id, Number(s.km_since_odo)]));
  const pd: PlanData = { odo: {}, kmPerDay: {}, park: {}, repairDays: {} };
  const byVeh: Record<string, Record<string, number>> = {};
  for (const r of km) { const m = (byVeh[r.vehicle_id] ??= {}); m[r.run_date] = (m[r.run_date] ?? 0) + Number(r.km); }
  const dates: string[] = [];
  for (let d = from; d <= yest; d = isoAdd(d, 1)) dates.push(d);
  for (const v of vehicles) {
    pd.odo[v.id] = v.odo_start != null ? v.odo_start + (odoAdd[v.id] ?? 0) : null;
    const days = byVeh[v.id] ?? {};
    let sum30 = 0;
    for (let d = from30; d <= yest; d = isoAdd(d, 1)) sum30 += days[d] ?? 0;
    pd.kmPerDay[v.id] = sum30 / 30;
    if (!Object.keys(days).length) { pd.park[v.id] = null; continue; }
    const tot = new Array<number>(7).fill(0), off = new Array<number>(7).fill(0);
    for (const d of dates) { const w = wdOf(d); tot[w] = (tot[w] ?? 0) + 1; if (!((days[d] ?? 0) > 0)) off[w] = (off[w] ?? 0) + 1; }
    let best: { wd: number; share: number } | null = null;
    for (let w = 0; w < 7; w++) {
      const t = tot[w] ?? 0; if (t < 3) continue;
      const share = (off[w] ?? 0) / t;
      if (share >= 0.5 && (!best || share > best.share)) best = { wd: w, share };
    }
    pd.park[v.id] = best;
  }
  for (const r of rep) (pd.repairDays[r.vehicle_id] ??= new Set<string>()).add(r.repaired_on);
  return pd;
}

/** Hạn đầu tiên: mốc sớm hơn giữa hạn theo thời gian và hạn theo km (ước tính bằng km chạy trung bình 30 ngày). */
export function firstDue(m: Maint, pd: PlanData, now: string): { due: string; by: 'km' | 'ngày' } | null {
  if (!m.dueOn) return null;
  const perDay = pd.kmPerDay[m.row.vehicle_id] ?? 0;
  let kmDate: string | null = null;
  if (m.kmLeft != null && perDay > 0) kmDate = m.kmLeft <= 0 ? now : isoAdd(now, Math.ceil(m.kmLeft / perDay));
  if (kmDate && kmDate < m.dueOn) return { due: kmDate, by: 'km' };
  return { due: m.dueOn, by: 'ngày' };
}

export interface ParkPick { date: string | null; reason: string }
/** Chọn ngày xe đậu gần hạn nhất trong khoảng báo trước: không trùng ngày sửa chữa, không trùng ngày đã gợi ý cho xe khác. */
function pickPark(vid: string, due: string, c: MaintCfg, pd: PlanData, now: string, taken: Set<string>): ParkPick {
  const p = pd.park[vid];
  if (!p) return { date: null, reason: 'chưa có ngày đậu ổn định (thiếu km ghi nhận hoặc xe chạy gần như mọi ngày): xếp tay' };
  const busy = pd.repairDays[vid] ?? new Set<string>();
  const ok = (d: string) => wdOf(d) === p.wd && !busy.has(d) && !taken.has(d);
  const why = `${WD[p.wd]}: ${Math.round(p.share * 100)}% ngày gần đây xe không chạy`;
  const hit = (d: string): ParkPick => { taken.add(d); return { date: d, reason: why }; };
  if (due < now) {
    for (let d = now, i = 0; i < 14; i++, d = isoAdd(d, 1)) if (ok(d)) return hit(d);
    return { date: null, reason: 'quá hạn, chưa có ngày đậu trong 14 ngày tới: xếp tay' };
  }
  const lo = maxIso(now, isoAdd(due, -Math.max(c.warnDays, 0)));
  for (let d = due; d >= lo; d = isoAdd(d, -1)) if (ok(d)) return hit(d);
  for (let d = isoAdd(lo, -1); d >= now; d = isoAdd(d, -1)) if (ok(d)) return hit(d);
  return { date: null, reason: 'không có ngày đậu trước hạn: xếp tay' };
}

/** Tháng đặt lịch: ngày gợi ý; không có thì lấy hạn, nhưng xe đã quá hạn thì đặt vào hôm nay. */
const bucket = (o: Occ, now: string) => o.date ?? (o.due < now ? now : o.due);
export interface Occ { vid: string; due: string; k: number; by: 'km' | 'ngày' | 'chưa có mốc'; date: string | null; reason: string; odo: number | null }
/** Mọi lần bảo dưỡng trong năm kế hoạch, kèm ngày gợi ý xe đậu (xếp theo hạn, mỗi ngày tối đa 1 xe). */
export function planOccurrences(list: Maint[], c: MaintCfg, pd: PlanData, year: number, now = todayIso()): Occ[] {
  const items: { m: Maint; due: string; k: number; by: Occ['by'] }[] = [];
  for (const m of list) {
    const first = firstDue(m, pd, now);
    if (!first) { if (String(year) === now.slice(0, 4)) items.push({ m, due: now, k: 0, by: 'chưa có mốc' }); continue; }
    let d = first.due, steps = 0;
    while (d.slice(0, 4) < String(year)) { d = addMonths(d, c.months); steps++; }
    for (let i = 0; i < 40 && d.slice(0, 4) === String(year); i++) { items.push({ m, due: d, k: steps, by: first.by }); d = addMonths(d, c.months); steps++; }
  }
  items.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.m.row.vehicle_id.localeCompare(b.m.row.vehicle_id)));
  const taken = new Set<string>();
  return items.map(({ m, due, k, by }) => {
    const vid = m.row.vehicle_id;
    const pick = pickPark(vid, due, c, pd, now, taken);
    return { vid, due, k, by, date: pick.date, reason: pick.reason, odo: m.dueOdo != null ? m.dueOdo + k * c.km : null };
  });
}

/** Trang in kế hoạch bảo dưỡng năm (khổ ngang): I. lịch theo tháng; II. bảng kiểm soát chu kỳ từng xe. */
export async function maintPlanPages(tenantId: string, me: { id: string | null; name: string }, list: Maint[], plate: (id: string) => string, c: MaintCfg, year: number, pd: PlanData, now = todayIso()): Promise<string[]> {
  const [co, { b }] = await Promise.all([company(), boss(tenantId, me)]);
  const occ = planOccurrences(list, c, pd, year, now);
  const TH = 'border:1px solid #333;padding:4px;font-size:12pt;text-align:center;background:#e2e8f0';
  const TD = 'border:1px solid #333;padding:4px;font-size:12pt;vertical-align:top';
  const top = `${head(co)}<h2 style="text-align:center;margin:12px 0 2px;font-size:14pt">KẾ HOẠCH BẢO DƯỠNG PHƯƠNG TIỆN NĂM ${year}</h2>
    <p style="text-align:center;margin:0 0 8px;font-size:13pt">Chu kỳ bảo dưỡng: mỗi <b>${n0(c.km)} km</b> hoặc <b>${c.months} tháng</b>, tùy điều kiện nào đến trước.</p>
    <p style="margin:0 0 8px;font-size:12pt">Lịch dự kiến theo tháng; ngày thực tế xác định theo tình trạng từng xe. <b>Ngày gợi ý</b> là ngày trong tuần xe thường không chạy (theo km ghi nhận ${LOOKBACK} ngày gần nhất), trong khoảng báo trước trước hạn. Cần xác minh với lịch chạy xe.</p>`;
  const yr = String(year);
  const monthRows = Array.from({ length: 12 }, (_, i) => i + 1).map((mo) => {
    const items = occ.filter((o) => bucket(o, now).slice(0, 7) === `${yr}-${String(mo).padStart(2, '0')}`);
    return `<tr><td style="${TD};text-align:center">${mo}/${year}</td>
      <td style="${TD}">${items.map((o) => `<b>${esc(plate(o.vid))}</b>`).join('<br>') || '—'}</td>
      <td style="${TD};text-align:right">${items.map((o) => (o.odo != null ? n0(o.odo) : '—')).join('<br>') || '—'}</td>
      <td style="${TD}">${items.map((o) => (o.date ? `${dmy(o.date)}${o.date !== o.due ? ` <i>(hạn ${dmy(o.due)})</i>` : ''}` : `Xếp tay (hạn ${dmy(o.due)})`)).join('<br>') || '—'}</td>
      <td style="${TD}">${items.length ? 'Bảo dưỡng định kỳ' : ''}</td><td style="${TD}"></td><td style="${TD}"></td></tr>`;
  }).join('');
  const t1 = `<table style="width:100%;border-collapse:collapse"><tr><th style="${TH};width:9%">Tháng</th><th style="${TH};width:14%">Xe dự kiến</th>
    <th style="${TH};width:13%">Odo dự kiến đến hạn (km)</th><th style="${TH};width:22%">Ngày dự kiến (gợi ý xe đậu)</th>
    <th style="${TH};width:14%">Cấp / nội dung</th><th style="${TH};width:14%">Cơ sở thực hiện</th><th style="${TH}">Kết quả / ghi chú</th></tr>${monthRows}</table>`;
  const perVeh = [...list].sort((a, z) => plate(a.row.vehicle_id).localeCompare(plate(z.row.vehicle_id)));
  const t2rows = (ch: Maint[], off: number) => ch.map((m, i) => {
    const vid = m.row.vehicle_id, fd = firstDue(m, pd, now), nx = occ.find((o) => o.vid === vid), cur = pd.odo[vid];
    return `<tr><td style="${TD};text-align:center">${off + i + 1}</td><td style="${TD}"><b>${esc(plate(vid))}</b></td>
      <td style="${TD};text-align:right">${cur != null ? n0(cur) : 'chưa có Odo gốc'}</td>
      <td style="${TD}">${m.row.last_on ? `${dmy(m.row.last_on)}${m.row.last_odo != null ? `<br>Odo ${n0(m.row.last_odo)}` : ''}` : 'Chưa có'}</td>
      <td style="${TD};text-align:right">${m.dueOdo != null ? n0(m.dueOdo) : 'Bảo dưỡng ngay'}</td>
      <td style="${TD}">${m.dueOn ? dmy(m.dueOn) : 'Bảo dưỡng ngay'}</td>
      <td style="${TD}">${fd ? `${dmy(fd.due)} (theo ${fd.by})` : 'Bảo dưỡng ngay'}</td>
      <td style="${TD}">${nx ? `${nx.date ? dmy(nx.date) : 'Xếp tay'}<br><i>${esc(nx.reason)}</i>` : '—'}</td><td style="${TD}"></td></tr>`;
  }).join('');
  const t2 = (ch: Maint[], off: number) => `<table style="width:100%;border-collapse:collapse"><tr><th style="${TH};width:4%">STT</th><th style="${TH};width:10%">Biển số</th>
    <th style="${TH};width:10%">Km hiện tại (Odo)</th><th style="${TH};width:13%">Lần bảo dưỡng gần nhất</th><th style="${TH};width:10%">Hạn theo km (Odo)</th>
    <th style="${TH};width:11%">Hạn theo thời gian</th><th style="${TH};width:13%">Hạn đến trước</th><th style="${TH}">Ngày gợi ý xe đậu</th><th style="${TH};width:8%">Ghi chú</th></tr>${t2rows(ch, off)}</table>`;
  const sign = `<table style="width:100%;border-collapse:collapse;margin-top:12px"><tr>
    ${signCol('NGƯỜI LẬP', '(Ký, ghi rõ họ tên)', signImg(b.me), b.meName, b.me, 50)}${bossCol(b, 'GIÁM ĐỐC', 50)}</tr></table>`;
  const chunks: { ch: Maint[]; off: number }[] = [];
  for (let i = 0; i < perVeh.length; i += 14) chunks.push({ ch: perVeh.slice(i, i + 14), off: i });
  if (!chunks.length) chunks.push({ ch: [], off: 0 });
  const blocks = [`<div>${top}<p style="font-weight:bold;margin:6px 0 4px">I. LỊCH BẢO DƯỠNG ĐỊNH KỲ NĂM ${year}</p>${t1}</div>`,
    ...chunks.map((c2, i) => `<div>${i === 0 ? '<p style="font-weight:bold;margin:10px 0 4px">II. BẢNG KIỂM SOÁT CHU KỲ TỪNG XE</p>' : ''}${t2(c2.ch, c2.off)}${i === chunks.length - 1 ? sign : ''}</div>`)];
  return paginate(blocks.map((h) => `<div style="font-size:13pt;line-height:1.15">${h}</div>`), true, true);
}
/** Lưu vào 06. Sửa chữa - Nhiên liệu; bản kế hoạch cũ của năm này (lưu ở thư mục khác) được ẩn, chỉ giữ bản mới nhất. */
export async function saveMaintPlan(pages: string[], year: number): Promise<void> {
  await savePdf([String(year), '06. Sửa chữa - Nhiên liệu', 'Kế hoạch bảo dưỡng'], `Kế hoạch bảo dưỡng phương tiện năm ${year}`, `ke-hoach-bao-duong-${year}.pdf`,
    pages.map((html) => ({ html, land: true })), 'Lưu từ Sửa chữa › Kế hoạch bảo dưỡng', `bd:${year}`);
  // Bản cũ nằm ở thư mục khác (03, lưu trước đây) cũng phải ẩn: đánh dấu mọi bản còn hiệu lực có thẻ [bd:năm], giữ bản mới nhất.
  const { data } = await supabase.from('archive_items').select('id, created_at').like('note', `%[bd:${year}]%`).eq('is_old', false).order('created_at', { ascending: false });
  const [keep, ...old] = (data ?? []) as { id: string }[];
  if (keep && old.length) {
    const { error } = await supabase.from('archive_items').update({ is_old: true, replaced_by: keep.id }).in('id', old.map((x) => x.id));
    if (error) throw new Error(error.message);
  }
}
