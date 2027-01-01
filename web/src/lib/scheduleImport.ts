// Nhập điều hành xe (như app cũ): dán trang "Điều hành xe" của Vexere, hoặc file Excel / CSV / bảng dán từ Excel.
// Chỉ đọc chữ có sẵn, không đoán. Kết quả là danh sách { ngày, tuyến, giờ, biển số, lái xe }.

export interface ImportItem { ngay: string; tuyen: string; gio: string; bks: string; lai: string; cho: number; xacNhanChuaXe?: boolean; xacNhanChuaLai?: boolean }
export interface Parsed { kind: 'vexere' | 'list' | 'grid' | ''; items: ImportItem[]; cancelledItems?: ImportItem[]; warn: string[]; routes: number; routeNames: string[]; ngay: string; nHuy: number }

const pad = (n: number) => String(n).padStart(2, '0');
/** Chuẩn hóa ngày lịch có kiểm tra thật, không để 31/02 tự tràn sang tháng kế tiếp. */
function isoFromParts(year: string | number, month: string | number, day: string | number): string {
  const y = Number(year), m = Number(month), d = Number(day);
  if (!Number.isInteger(y) || y < 1900 || y > 2200 || !Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(d) || d < 1 || d > 31) return '';
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return '';
  return `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
}
const isIsoCalendarDate = (value: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return !!m && isoFromParts(m[1]!, m[2]!, m[3]!) === value;
};
/** bỏ dấu, viết thường, gọn khoảng trắng */

/** Chuyển lỗi RPC/PostgREST thành thông báo tiếng Việt; không đưa JSON nội bộ hoặc ID bản ghi lên giao diện. */
export function formatScheduleImportError(value: unknown): string {
  const extract = (input: unknown): string => {
    if (typeof input === 'string') {
      const raw = input.trim();
      if (!raw) return '';
      if ((raw.startsWith('{') && raw.endsWith('}')) || (raw.startsWith('[') && raw.endsWith(']'))) {
        try { return extract(JSON.parse(raw)); } catch { /* giữ nội dung để xử lý bên dưới */ }
      }
      return raw;
    }
    if (input && typeof input === 'object') {
      const record = input as Record<string, unknown>;
      const parts = ['code', 'message', 'error_description', 'details', 'hint']
        .map((key) => record[key])
        .filter((candidate): candidate is string => typeof candidate === 'string' && !!candidate.trim())
        .map((candidate) => extract(candidate));
      return parts.join(' ');
    }
    return '';
  };
  const message = extract(value).replace(/\s+/g, ' ').trim();
  const lower = message.toLocaleLowerCase('en');
  if (!message) return 'Hệ thống chưa xác nhận được kết quả. Hãy tải lại lịch và đối chiếu trước khi thử lại.';
  if (/no_overlap|exclusion constraint|xe.*lái.*trùng|overlap/.test(lower)) return 'Có xung đột phân công xe hoặc lái xe. VeXeRe vẫn được ghi nhận lịch nguồn; vui lòng kiểm tra cảnh báo xung đột.';
  if (/permission denied|row-level security|\brls\b|not authorized|unauthorized/.test(lower)) return 'Tài khoản hiện tại chưa đủ quyền cập nhật lịch. Vui lòng kiểm tra quyền điều hành.';
  if (/timeout|timed out|network|fetch failed|failed to fetch|connection/.test(lower)) return 'Kết nối bị gián đoạn khi cập nhật. Chưa thể xác nhận kết quả; hãy tải lại lịch trước khi thử lại.';
  if (/23514|check constraint|trip.*guard|đã xuất bến|has tickets|shipment/.test(lower)) return 'Cơ sở dữ liệu từ chối thay đổi lịch. Vui lòng tải lại lịch; dữ liệu vé, hàng và lịch sử giao dịch được giữ nguyên.';
  if (/duplicate key|23505|already exists/.test(lower)) return 'Dữ liệu bị trùng với bản ghi đã tồn tại. Hãy tải lại lịch để đồng bộ trạng thái mới nhất.';
  if (/invalid input|22p02|date.*invalid/.test(lower)) return 'Ngày, giờ hoặc dữ liệu nguồn không hợp lệ. Hãy kiểm tra snapshot VeXeRe rồi nhập lại.';
  // Lỗi máy chủ có thể chứa SQL, JSON, UUID hoặc tên cột nội bộ; không hiển thị nguyên văn.
  if (/^[\[{]/.test(message) || /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i.test(message) || /\b(select|insert|update|delete|constraint|schema|table|column)\b/i.test(message)) {
    return 'Máy chủ gặp lỗi khi xử lý lịch VeXeRe. Hãy tải lại lịch; nếu lỗi tiếp diễn, gửi mã thời điểm thao tác cho quản trị viên kiểm tra log.';
  }
  return message.length > 180 ? message.slice(0, 177) + '…' : message;
}

export const norm = (s: string) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
/** so tên tuyến: bỏ dấu, bỏ "bx", mọi kiểu gạch / mũi tên coi như nhau */
export const routeKey = (s: string) => norm(s).replace(/\b(bx|ben xe)\b/g, ' ').replace(/[⇄→⇒>–—-]+/g, '|').replace(/\s*\|\s*/g, '|').replace(/\s+/g, ' ').trim();
export const plateKey = (s: string) => String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

/** Chỉ trả về bản ghi khi khóa khớp duy nhất; không âm thầm lấy phần tử đầu tiên. */
export function uniqueMatch<T>(items: readonly T[], predicate: (item: T) => boolean): { value: T | null; count: number } {
  let value: T | null = null;
  let count = 0;
  for (const item of items) {
    if (!predicate(item)) continue;
    count++;
    if (count === 1) value = item;
  }
  return { value: count === 1 ? value : null, count };
}

/** Trả về các khóa xuất hiện nhiều hơn một lần trong nguồn nhập. */
export function duplicateKeys<T>(items: readonly T[], keyOf: (item: T) => string): Set<string> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = keyOf(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([key]) => key));
}

/** Phân biệt dòng nguồn lặp y hệt (có thể bỏ bản sao) với cùng chuyến nhưng dữ liệu xe/lái mâu thuẫn (phải chặn). */
export function classifyDuplicateRows(keys: readonly string[], fingerprints: readonly string[]): { repeats: Set<number>; conflicts: Set<number> } {
  const groups = new Map<string, { first: number; fingerprints: Set<string>; indexes: number[] }>();
  keys.forEach((key, index) => {
    if (!key) return;
    const group = groups.get(key) ?? { first: index, fingerprints: new Set<string>(), indexes: [] };
    group.fingerprints.add(fingerprints[index] ?? '');
    group.indexes.push(index);
    groups.set(key, group);
  });
  const repeats = new Set<number>();
  const conflicts = new Set<number>();
  for (const group of groups.values()) {
    if (group.indexes.length < 2) continue;
    if (group.fingerprints.size > 1) group.indexes.forEach((i) => conflicts.add(i));
    else group.indexes.filter((i) => i !== group.first).forEach((i) => repeats.add(i));
  }
  return { repeats, conflicts };
}

/** Trường lái trống trong snapshot Vexere là NULL nguồn; không giữ lái TMS cũ. */
export function isExplicitVexereUnassignedDriver(source: string, item: Pick<ImportItem, 'lai' | 'xacNhanChuaLai'>): boolean {
  return source === 'lịch Vexere' && !item.lai.trim();
}

/** NGUYỄN QUANG DUY → Nguyễn Quang Duy */
export const titleCase = (s: string) => String(s ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi').replace(/(^|\s)(\S)/g, (_m, a: string, b: string) => a + b.toLocaleUpperCase('vi'));

export function cellDate(v: unknown): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === 'number' && v > 20000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5).toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return isoFromParts(m[1]!, m[2]!, m[3]!);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) return isoFromParts(m[3]!.length === 2 ? `20${m[3]}` : m[3]!, m[2]!, m[1]!);
  return '';
}

export function cellTime(v: unknown): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // Excel lưu giờ như ngày 1899-12-30 hh:mm (giờ UTC)
    return v.getUTCFullYear() < 1901 ? `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}` : `${pad(v.getHours())}:${pad(v.getMinutes())}`;
  }
  if (typeof v === 'number' && v >= 0 && v < 1) { const t = Math.round(v * 1440); return `${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}`; }
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 24) return `${pad(v)}:00`;
  const m = String(v ?? '').trim().match(/^(\d{1,2})\s*[:hg.]\s*(\d{2})?$/i);
  if (!m) return '';
  const h = +m[1], mi = +(m[2] ?? 0);
  return h < 24 && mi < 60 ? `${pad(h)}:${pad(mi)}` : '';
}

/** "60F-004.39 Vũ Tiến Hùng" → biển số + tên */
export function splitCell(txt: string): { bks: string; lai: string } {
  const s = String(txt ?? '').trim();
  if (!s) return { bks: '', lai: '' };
  const m = s.match(/\b\d{2}[A-ZĐ]{1,2}[\s-]?\d{3,4}[.\s]?\d{0,2}\b/i);
  const bks = m ? m[0] : '';
  const lai = (m ? s.replace(m[0], ' ') : s).replace(/[-–|,;/\n]+/g, ' ').replace(/\(\s*\d+\s*(vé|ve|khách)?\s*\)/gi, ' ').replace(/\s+/g, ' ').trim();
  return { bks, lai };
}

/** Bảng (Excel / CSV / dán từ Excel): kiểu danh sách (cột Ngày, Tuyến, Giờ, Biển số, Lái xe) hoặc bảng điều hành (hàng = tuyến, cột = giờ) */
export function parseRows(rows: unknown[][]): Parsed {
  const empty: Parsed = { kind: '', items: [], warn: [], routes: 0, routeNames: [], ngay: '', nHuy: 0 };
  const H = (s: unknown) => norm(String(s ?? '')).replace(/\s/g, '');
  const find = (hdr: string[], keys: string[]) => hdr.findIndex((h) => keys.some((k) => h === k || h.includes(k)));
  for (let hi = 0; hi < Math.min(rows.length, 10); hi++) {
    const hdr = rows[hi].map(H);
    const cT = find(hdr, ['tuyen', 'route']), cG = find(hdr, ['gio', 'time']);
    let cX = find(hdr, ['bienso', 'bks', 'soxe']);
    if (cX < 0) cX = hdr.findIndex((h) => h === 'xe');
    const cL = find(hdr, ['laixe', 'taixe', 'tenlai']);
    if (cT >= 0 && cG >= 0 && (cX >= 0 || cL >= 0)) {
      const cN = find(hdr, ['ngay', 'date']);
      const items = rows.slice(hi + 1).map((r) => ({
        ngay: cN >= 0 ? cellDate(r[cN]) : '', tuyen: String(r[cT] ?? '').trim(), gio: cellTime(r[cG]),
        bks: cX >= 0 ? String(r[cX] ?? '').trim() : '', lai: cL >= 0 ? String(r[cL] ?? '').trim() : '', cho: 0,
      })).filter((x) => x.tuyen || x.gio || x.bks || x.lai);
      const routeNames = [...new Set(items.map((x) => x.tuyen).filter(Boolean))];
      return { ...empty, kind: 'list', items, routes: routeNames.length, routeNames };
    }
    const times = rows[hi].map(cellTime);
    if (times.filter(Boolean).length >= 2) {
      const items: ImportItem[] = [];
      for (const r of rows.slice(hi + 1)) {
        const tuyen = String(r[0] ?? '').trim();
        if (!tuyen) continue;
        r.forEach((c, j) => {
          if (!j || !times[j] || String(c ?? '').trim() === '') return;
          const p = splitCell(String(c));
          items.push({ ngay: '', tuyen, gio: times[j], bks: p.bks, lai: p.lai, cho: 0 });
        });
      }
      const routeNames = [...new Set(items.map((x) => x.tuyen).filter(Boolean))];
      return { ...empty, kind: 'grid', items, routes: routeNames.length, routeNames };
    }
  }
  return empty;
}

/** Văn bản dán từ Excel (tab) hoặc CSV → bảng */
export function textToRows(txt: string): string[][] {
  const lines = String(txt ?? '').replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
  const tab = lines.some((l) => l.includes('\t'));
  return lines.map((l) => (tab ? l.split('\t') : splitCsv(l)).map((c) => c.trim()));
}
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',' || ch === ';') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Trang "Điều hành xe" của Vexere (bôi đen toàn trang, sao chép, dán vào) */
export function parseVexere(txt: string): Parsed {
  // Tên tuyến và dòng "N Chuyến (...)" có thể bị dính liền khi sao chép từ các thẻ nằm cạnh nhau: tách lại thành hai dòng
  const T = String(txt ?? '').replace(/\r/g, '').replace(/([^\s\d])(\d+\s+Chuyến\s*\()/g, '$1\n$2');
  const L = T.split('\n').map((x) => x.trim());
  const warn: string[] = [];
  const hdr: Record<string, { n: number; h: number }> = {};
  const cnt: Record<string, number> = {};
  // Giới hạn số dòng giờ theo tổng chuyến Vexere công bố cho từng tuyến;
  // không nhận giờ rời rạc ở footer hoặc vùng DOM phụ sau khi đã đủ chuyến.
  const remaining: Record<string, number> = {};
  const isoMatches = [...T.matchAll(/(?:^|[^\d])(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/g)];
  const dmyMatches = [...T.matchAll(/(?:^|[^\d])(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?!\d)/g)];
  const dateValues = [
    ...isoMatches.map((m) => isoFromParts(m[1]!, m[2]!, m[3]!)),
    ...dmyMatches.map((m) => isoFromParts(m[3]!, m[2]!, m[1]!)),
  ];
  const invalidOrConflictingDate = dateValues.some((value) => !value) || new Set(dateValues.filter(Boolean)).size > 1;
  const ngay = !invalidOrConflictingDate && dateValues.length ? dateValues[0]! : '';
  if (invalidOrConflictingDate) warn.push('Ngày Vexere không hợp lệ hoặc có nhiều ngày mâu thuẫn; không được áp dụng lịch này.');
  const plateRe = /^\d{2}[A-ZĐ]{1,2}-\d{3,4}\.\d{2}$/i;
  const tmRe = /^(?:Đổi giờ)?\s*(\d{1,2}):(\d{2})$/;
  const chon = /^Chọn loại xe$/i;
  const NOISE = /^(Chưa (?:xếp|có) (?:xe|lái)|Chuyến bán vé|Chuyến chở hàng|Chuyến chạy|Ẩn\b|Vị trí xe|AUTO$|-$|Ghế ngồi|Giường|Chọn loại|Ẩn các|Giờ\b|Tuyến đường|Nhóm tuyến|ĐHX|Đổi giờ$|Chưa XB|Đã XB|Đã xuất bến|Đã hủy|Hủy)/i;
  type Cur = { tuyen: string; gio: string; bks: string; lai: string; fin: boolean; huy: boolean; cho: number; xacNhanChuaXe: boolean; xacNhanChuaLai: boolean };
  const out: Cur[] = [];
  let route = '';
  let pendingHeader: { n: number; h: number } | null = null;
  let cand = ''   // tên tuyến dạng "X - Y" gần nhất (giao diện mới: tên nằm cách dòng "N Chuyến (...)" vài dòng)
  let cur: Cur | null = null;
  const isRouteName = (x: string) => !NOISE.test(x) && x.length <= 80 && !/\d/.test(x) && x.split(' - ').length === 2;
  const nextNon = (i: number) => { let k = i + 1; while (k < L.length && !L[k]) k++; return k < L.length ? L[k] : ''; };
  const setHeader = (name: string, header: { n: number; h: number }) => {
    const existing = hdr[name];
    if (existing) {
      if (existing.n !== header.n || existing.h !== header.h) {
        warn.push(`Tuyến ${name}: Vexere lặp header nhưng tổng chuyến không nhất quán; cần kiểm tra nguồn.`);
      }
      return; // header lặp không được đặt lại hạn mức và làm nhập nhân đôi
    }
    hdr[name] = header;
    remaining[name] = header.n;
  };
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (!s) continue;
    if (chon.test(s)) { cur = null; continue; }
    // dòng ngay trước "Chọn loại xe" (giao diện cũ) hoặc ngay trước dòng "N Chuyến (...)" (giao diện mới, ô chọn không có chữ) là tên tuyến
    if (chon.test(nextNon(i))) {
      route = s;
      cand = s;
      if (pendingHeader) {
        setHeader(route, pendingHeader);
        pendingHeader = null;
      }
      cur = null;
      continue;
    }
    if (isRouteName(s)) {
      cand = s;
      if (pendingHeader) {
        route = s;
        setHeader(route, pendingHeader);
        pendingHeader = null;
      }
    }
    const h = s.match(/^(\d+)\s+Chuyến\s*\(([^)]*)\)/i);
    if (h) {
      // Tên tuyến: dòng "X - Y" gần nhất; nếu không có thì dòng không trống ngay trước (giao diện cũ)
      const prev = L.slice(0, i).reverse().find((x) => x) ?? '';
      const header = { n: +h[1], h: +((h[2].match(/(\d+)\s*Hủy/i) ?? [0, 0])[1]) };
      if (cand) route = cand;
      else if (prev && !NOISE.test(prev) && !/\d/.test(prev) && !chon.test(prev)) route = prev;
      else route = '';
      cand = '';
      if (route) {
        setHeader(route, header);
      } else {
        // Một số màn Vexere hiển thị tổng chuyến trước tên tuyến.
        // Giữ header chờ đến khi gặp tên tuyến thay vì gán nhầm tuyến trước.
        pendingHeader = header;
      }
      cur = null;
      continue;
    }
    const t = s.match(tmRe);
    if (t) {
      // Mọi dòng giờ là ranh giới bản ghi; sau đủ số chuyến nguồn thì bỏ qua,
      // tuyệt đối không để giờ thừa bị gán nhầm thành tên lái xe của chuyến cuối.
      if (route && (remaining[route] ?? 0) > 0) {
        cur = { tuyen: route, gio: `${pad(+t[1])}:${t[2]}`, bks: '', lai: '', fin: false, huy: false, cho: 0, xacNhanChuaXe: false, xacNhanChuaLai: false };
        out.push(cur);
        cnt[route] = (cnt[route] ?? 0) + 1;
        remaining[route]--;
      }
      continue;
    }
    if (!cur) continue;
    // Trạng thái chuyến có thể nằm sau dòng thống kê vé (dòng này đã đặt fin=true).
    // Phải đọc Hủy trước khi bỏ qua phần còn lại của một chuyến đã kết thúc.
    if (/^(đã\s*)?hủy\b/i.test(s)) { cur.huy = true; cur.fin = true; continue; }
    if (cur.fin) continue;
    if (/^Chưa (?:xếp|có) xe$/i.test(s)) { cur.xacNhanChuaXe = true; continue; }
    if (/^Chưa (?:xếp|có) lái$/i.test(s)) { cur.xacNhanChuaLai = true; continue; }
    if (plateRe.test(s)) { cur.bks = s; continue; }
    const gh = s.match(/^(?:Ghế ngồi|Giường nằm|Limousine)\s+(\d+)\s*(chỗ|giường)/i);
    if (gh) { cur.cho = +gh[1]; continue; }
    if (/^\d+%\s*\(\s*\d+\s*vé/i.test(s)) { if (/hủy/i.test(s.slice(s.indexOf(')') + 1))) cur.huy = true; cur.fin = true; continue; }
    if (NOISE.test(s)) continue;
    if (!cur.lai) cur.lai = s;
  }
  for (const r of Object.keys(hdr)) {
    const p = cnt[r] ?? 0, H = hdr[r];
    if (p !== H.n && p !== H.n - H.h) warn.push(`Tuyến ${r}: đọc được ${p} chuyến nhưng Vexere ghi ${H.n} chuyến${H.h ? ` (${H.h} hủy)` : ''}. Có thể dán thiếu hoặc đang ẩn chuyến.`);
  }
  // Header tuyến vẫn có giá trị khi VeXeRe ẩn toàn bộ chuyến đã hủy khỏi bảng.
  // Dùng danh sách header để xác minh phạm vi; không suy ra tuyến từ các dòng chuyến còn hiển thị.
  const routeNames = Object.keys(hdr);
  const routes = routeNames.length;
  if (routes && !ngay) warn.push('Không thấy ngày trong nội dung dán: dùng ngày đang xem.');
  const toItem = (x: Cur): ImportItem => ({ ngay, tuyen: x.tuyen, gio: x.gio, bks: x.bks, lai: x.lai, cho: x.cho, xacNhanChuaXe: x.xacNhanChuaXe, xacNhanChuaLai: x.xacNhanChuaLai });
  const items = out.filter((x) => !x.huy).map(toItem);
  const cancelledItems = out.filter((x) => x.huy).map(toItem);
  return { kind: routes ? 'vexere' : '', items, cancelledItems, warn, routes, routeNames, ngay, nHuy: cancelledItems.length };
}

/** File mẫu CSV (mở bằng Excel được) */
export function templateCsv(rows: string[][]): string {
  const esc = (c: string) => (/[",;\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return `﻿${[['Ngày', 'Tuyến', 'Giờ', 'Biển số', 'Lái xe'], ...rows].map((r) => r.map(esc).join(',')).join('\n')}`;
}
/** Auto-apply requires an explicit source date matching the TMS day. */
export function isSafeAutoApplyDate(sourceDate: string, targetDate: string): boolean {
  return isIsoCalendarDate(sourceDate) && isIsoCalendarDate(targetDate) && sourceDate === targetDate;
}

/** Auto-apply Vexere only when source row maps to one exact TMS trip/route; TMS trip state is not a blocker. */
export function isSafeAutoApplyRow(
  row: { trip: { id: string; departed_at: string | null } | null; reopen?: { id: string; departed_at: string | null } | null; create?: boolean;
    route: { id: string | null } | null; ok: boolean; same: boolean; del?: boolean; v: unknown; e: unknown },
  _busyTripIds: ReadonlySet<string>,
): boolean {
  // Vexere is authoritative even for departed trips and trips with tickets/shipments.
  // Those records remain untouched; this gate only checks exact identity and source mapping.
  return !!((row.trip || row.reopen || row.create) && row.route?.id && row.ok && !row.same);
}

