// Soạn thảo văn bản tự do (mod Văn bản): trình soạn tự viết trên tờ A4 đúng lề NĐ 30/2020, không dùng thư viện bên thứ ba.
// Mở file Word làm bản nháp, sửa trực tiếp, chèn ô điền tự động {…}, Quốc hiệu & Tiêu ngữ, bảng, ảnh, chữ ký
// (vẽ bằng ngón tay hoặc chuột), nhờ AI sửa theo yêu cầu (người soạn xem lại rồi mới lưu).
// Nội dung lưu dạng HTML đã lọc (sanitizeHtml), giống các bản trước: xem, in, PDF và AI không đổi.
import { sanitizeHtml } from '../lib/sanitize';
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { docxToHtml } from '../lib/docx';
import { QUOC_HIEU_HTML, SHEET_MM, WORD_FONT, WORD_LINE, WORD_PAGE_CSS, WORD_SIZE, signatureImgHtml } from '../lib/docSheet';
import { FIELDS } from '../lib/officialDocs';
import { errMsg, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { SignaturePad } from './SignaturePad';

const FONTS: [string, string][] = [
  ['Times New Roman', WORD_FONT],
  ['Arial', 'Arial, Helvetica, sans-serif'],
  ['Calibri', 'Calibri, Carlito, sans-serif'],
  ['Tahoma', 'Tahoma, Geneva, sans-serif'],
];
const SIZES = [10, 11, 12, 13, 14, 16, 18];
/** Cỡ chữ kiểu cũ (font size 1…7) khi trình duyệt dán nội dung từ nơi khác. */
const LEGACY_SIZE: Record<string, string> = { '1': '8pt', '2': '10pt', '3': '12pt', '4': '14pt', '5': '18pt', '6': '24pt', '7': '36pt' };
const BLOCK_TAGS = /<(p|div|table|ul|ol|li|h[1-6]|blockquote)[\s>]/i;
/** Khối văn bản: con trỏ nằm trong khối này thì khi chèn bảng sẽ tách đoạn, không lồng bảng vào trong đoạn. */
const BLOCK_SEL = 'p,div,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,li';
/** Thẻ cần đi sâu khi đặt con trỏ (đoạn, danh sách, bảng); thẻ BR/IMG/TABLE là điểm dừng. */
const DESCEND = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH']);
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const CELL_HTML = '<td style="border:1px solid #000;padding:4px 6px;vertical-align:top"><br></td>';
/** Tờ A4: lề theo NĐ 30/2020 (20/20/30/15 mm), mặc định Times New Roman 13 pt, giãn dòng 1,3, căn đều hai bên. */
const PAGE_STYLE: CSSProperties = {
  boxSizing: 'border-box', width: '210mm', minHeight: '297mm', margin: '0 auto', background: '#fff', color: '#000',
  padding: `${SHEET_MM.top}mm ${SHEET_MM.right}mm ${SHEET_MM.bottom}mm ${SHEET_MM.left}mm`,
  fontFamily: WORD_FONT, fontSize: WORD_SIZE, lineHeight: WORD_LINE, textAlign: 'justify',
  outline: 'none', boxShadow: '0 4px 18px rgba(0,0,0,.18)', overflowWrap: 'break-word',
};

type TableOp = 'rowUp' | 'rowDown' | 'rowDel' | 'colLeft' | 'colRight' | 'colDel' | 'tableDel';

/** Đặt con trỏ vào đầu (hoặc cuối) của phần tử, đi sâu qua các khối để không rơi ra ngoài trang. */
function caretIn(node: Element, end: boolean) {
  let c = node;
  for (;;) {
    const nx = end ? c.lastElementChild : c.firstElementChild;
    if (!nx || !DESCEND.has(nx.tagName)) break;
    c = nx;
  }
  const s = window.getSelection();
  if (!s) return;
  const r = document.createRange();
  r.selectNodeContents(c);
  r.collapse(!end);
  s.removeAllRanges();
  s.addRange(r);
}

/** Ô bảng chứa con trỏ (nếu con trỏ nằm trong trang). */
function cellOf(root: HTMLElement): HTMLTableCellElement | null {
  const n = window.getSelection()?.anchorNode;
  if (!n) return null;
  const base = n instanceof Element ? n : n.parentElement;
  const td = base?.closest('td,th') ?? null;
  return td && root.contains(td) ? (td as HTMLTableCellElement) : null;
}

/** Khối (đoạn, danh sách) chứa con trỏ. Con trỏ trong ô bảng chỉ tách khối nằm trong ô đó. */
function blockOf(root: HTMLElement, node: Node): HTMLElement | null {
  const base = node instanceof Element ? node : node.parentElement;
  const cell = base?.closest('td,th') ?? null;
  let b = (base?.closest(BLOCK_SEL) as HTMLElement | null) ?? null;
  if (b && b.tagName === 'LI') b = b.parentElement;
  if (!b || b === root || !root.contains(b)) return null;
  if (cell && !cell.contains(b)) return null;
  return b;
}

/** Chèn nút/đoạn tại con trỏ (chèn trong dòng: chữ, ô điền, ảnh, chữ ký). */
function insertNode(node: Node) {
  const s = window.getSelection();
  if (!s || !s.rangeCount) return;
  const r = s.getRangeAt(0);
  r.deleteContents();
  const last = node.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? node.lastChild : node;
  r.insertNode(node);
  if (last) r.setStartAfter(last);
  r.collapse(true);
  s.removeAllRanges();
  s.addRange(r);
}

/** Chèn khối (bảng, Quốc hiệu, nội dung dán): tách đoạn tại con trỏ, rồi chèn khối giữa hai phần. */
function insertBlock(root: HTMLElement, html: string) {
  const s = window.getSelection();
  if (!s || !s.rangeCount) return;
  const r = s.getRangeAt(0);
  const b = blockOf(root, r.startContainer);
  const tpl = document.createElement('template');
  tpl.innerHTML = `${html}<p><br></p>`;
  const frag = tpl.content;
  const lastP = frag.lastChild;
  if (!b) {
    insertNode(frag);
    if (lastP instanceof Element) caretIn(lastP, false);
    return;
  }
  r.deleteContents();
  const tail = document.createRange();
  tail.setStart(r.startContainer, r.startOffset);
  tail.setEnd(b, b.childNodes.length);
  const rest = tail.extractContents();
  const p2 = b.cloneNode(false) as HTMLElement;
  p2.appendChild(rest);
  if (!p2.hasChildNodes()) p2.appendChild(document.createElement('br'));
  if (!b.hasChildNodes()) b.appendChild(document.createElement('br'));
  b.after(frag, p2);
  caretIn(p2, false);
}

function clearWidths(t: HTMLTableElement) {
  t.querySelectorAll<HTMLElement>('td,th').forEach((c) => { c.style.removeProperty('width'); c.removeAttribute('width'); });
}

function newCell(src?: Element): HTMLTableCellElement {
  const c = (src ? src.cloneNode(false) : document.createElement('td')) as HTMLTableCellElement;
  c.removeAttribute('colspan');
  c.removeAttribute('rowspan');
  c.innerHTML = '<br>';
  return c;
}

function tableRemove(t: HTMLTableElement) {
  const p = document.createElement('p');
  p.appendChild(document.createElement('br'));
  t.replaceWith(p);
  caretIn(p, false);
}

/** Ô ở vị trí col trong hàng tr (kẹp vào phạm vi hàng). */
function cellAt(tr: HTMLTableRowElement, col: number): Element {
  return tr.cells[Math.max(0, Math.min(col, tr.cells.length - 1))] ?? tr;
}

/** Thêm/xóa dòng, cột, bảng quanh ô đang chọn. */
function tableOp(root: HTMLElement, op: TableOp) {
  const td = cellOf(root);
  if (!td) return;
  const tr = td.parentElement as HTMLTableRowElement;
  const t = td.closest('table') as HTMLTableElement;
  const col = Array.from(tr.cells).indexOf(td);
  switch (op) {
    case 'rowUp':
    case 'rowDown': {
      const nr = document.createElement('tr');
      Array.from(tr.cells).forEach((c) => nr.appendChild(newCell(c)));
      if (op === 'rowDown') tr.after(nr); else tr.before(nr);
      caretIn(cellAt(nr, col), false);
      break;
    }
    case 'rowDel': {
      if (t.rows.length <= 1) { tableRemove(t); break; }
      const nxt = (tr.nextElementSibling ?? tr.previousElementSibling) as HTMLTableRowElement | null;
      tr.remove();
      if (nxt) caretIn(cellAt(nxt, col), false);
      break;
    }
    case 'colLeft':
    case 'colRight': {
      for (const r of Array.from(t.rows)) {
        const ref = r.cells[col];
        const n = newCell(ref ?? r.cells[r.cells.length - 1]);
        if (!ref) r.appendChild(n);
        else if (op === 'colRight') ref.after(n);
        else ref.before(n);
      }
      clearWidths(t);
      caretIn(cellAt(tr, op === 'colRight' ? col + 1 : col), false);
      break;
    }
    case 'colDel': {
      if (tr.cells.length <= 1) { tableRemove(t); break; }
      for (const r of Array.from(t.rows)) {
        const c = r.cells[col];
        if (!c) continue;
        const span = Number(c.getAttribute('colspan') || 1);
        if (span > 1) c.setAttribute('colspan', String(span - 1));
        else c.remove();
      }
      clearWidths(t);
      caretIn(cellAt(tr, col), false);
      break;
    }
    case 'tableDel':
      tableRemove(t);
      break;
  }
}

/** Nội dung dán từ Word / web: bỏ style, meta, thẻ Office (o:p), class Mso và khai báo mso-*; sau đó lọc an toàn. */
function cleanPaste(raw: string): string {
  const d = new DOMParser().parseFromString(`<body>${raw}</body>`, 'text/html');
  d.body.querySelectorAll('style,meta,link,title,script,xml').forEach((n) => n.remove());
  d.body.querySelectorAll('*').forEach((n) => {
    if (n.tagName.includes(':')) n.replaceWith(...Array.from(n.childNodes));
  });
  d.body.querySelectorAll('*').forEach((n) => {
    n.removeAttribute('class');
    n.removeAttribute('lang');
    const st = n.getAttribute('style');
    if (st) {
      const keep = st.split(';').filter((x) => x.trim() && !/^\s*mso-/i.test(x)).join(';');
      if (keep) n.setAttribute('style', keep); else n.removeAttribute('style');
    }
  });
  return sanitizeHtml(d.body.innerHTML);
}

/** Đọc ảnh thành data URL; ảnh quá lớn thì thu về rộng tối đa 1200 px để văn bản không nặng. */
async function imageUrl(file: File): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error ?? new Error('Không đọc được ảnh'));
    fr.readAsDataURL(file);
  });
  const img = new Image();
  img.src = url;
  await img.decode();
  const k = Math.min(1, 1200 / img.naturalWidth);
  if (k >= 1 && file.size < 1_500_000) return url;
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k);
  c.height = Math.round(img.naturalHeight * k);
  const g = c.getContext('2d');
  if (!g) return url;
  if (file.type !== 'image/png') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.9);
}

function imgNode(src: string, alt: string): HTMLImageElement {
  const im = document.createElement('img');
  im.src = src;
  im.alt = alt;
  im.style.maxWidth = '100%';
  return im;
}

/** Chuyển thẻ font (do lệnh định dạng tạo ra) thành thuộc tính style, không di chuyển nút nên giữ nguyên con trỏ. */
function fixFonts(root: HTMLElement, pt: string) {
  root.querySelectorAll('font').forEach((f) => {
    const face = f.getAttribute('face'), color = f.getAttribute('color'), size = f.getAttribute('size');
    if (face) { f.style.fontFamily = face; f.removeAttribute('face'); }
    if (color) { f.style.color = color; f.removeAttribute('color'); }
    if (size) { f.style.fontSize = size === '7' ? pt : (LEGACY_SIZE[size] ?? WORD_SIZE); f.removeAttribute('size'); }
  });
}

/** Bảng mới: rows × cols, viền đen 1 px, ô căn trên. */
function newTableHtml(rows = 3, cols = 3): string {
  return `<table style="width:100%;border-collapse:collapse"><tbody>${`<tr>${CELL_HTML.repeat(cols)}</tr>`.repeat(rows)}</tbody></table>`;
}

export function WordEditor({ html, onChange }: { html: string; onChange: (html: string) => void }) {
  const toast = useToast();
  const page = useRef<HTMLDivElement>(null);
  const picBox = useRef<HTMLInputElement>(null);
  const saved = useRef<Range | null>(null);            // vị trí con trỏ gần nhất trong trang (chèn chữ ký, ô, bảng sau khi bấm nút)
  const lastEmitted = useRef(html);                    // HTML mới nhất đã đưa ra ngoài: khác với prop thì là thay nội dung từ bên ngoài
  const changeRef = useRef(onChange);
  const hist = useRef<{ s: string[]; i: number; t: number; k: boolean }>({ s: [], i: 0, t: 0, k: false });   // lịch sử hoàn tác; t: lúc gõ gần nhất; k: bước cuối là do gõ
  const pt = useRef(WORD_SIZE);                        // cỡ chữ đang chọn (pt), dùng khi áp dụng cỡ chữ
  const inCmd = useRef(false);                         // đang chạy lệnh (execCommand phát sự kiện input đồng bộ: bỏ qua, lệnh tự ghi lịch sử)
  const [nav, setNav] = useState({ u: false, r: false });
  const [fmt, setFmt] = useState({ b: false, i: false, u: false, table: false });
  const [sig, setSig] = useState(false);
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState('');
  const [undo, setUndo] = useState<string | null>(null);
  changeRef.current = onChange;

  const navState = () => {
    const h = hist.current;
    const u = h.i > 0, r = h.i < h.s.length - 1;
    setNav((p) => (p.u === u && p.r === r ? p : { u, r }));
  };

  // Ghi một bước lịch sử. Gõ liên tiếp trong 1 giây gộp thành một bước; lệnh định dạng/chèn luôn là một bước riêng.
  const pushHist = (force: boolean) => {
    const el = page.current;
    if (!el) return;
    const h = hist.current, now = Date.now(), cur = el.innerHTML;
    if (h.s[h.i] === cur) { if (force) h.k = false; return; }
    if (!force && h.k && h.i > 0 && h.i === h.s.length - 1 && now - h.t < 1000) {
      h.s[h.i] = cur;
    } else {
      h.s = h.s.slice(0, h.i + 1);
      h.s.push(cur);
      h.i = h.s.length - 1;
      while (h.s.length > 100) { h.s.shift(); h.i--; }
      h.k = !force;
    }
    h.t = now;
    navState();
  };

  const emit = (force: boolean) => {
    const el = page.current;
    if (!el || inCmd.current) return;
    fixFonts(el, pt.current);
    const h = el.innerHTML;
    lastEmitted.current = h;
    changeRef.current(h);
    pushHist(force);
  };

  const saveSel = () => {
    const el = page.current, s = window.getSelection();
    if (!el || !s || !s.rangeCount) return;
    const r = s.getRangeAt(0);
    if (el.contains(r.startContainer)) saved.current = r.cloneRange();
  };

  const readFmt = () => {
    const el = page.current, s = window.getSelection();
    if (!el || !s || !s.anchorNode || !el.contains(s.anchorNode)) return;
    const next = {
      b: document.queryCommandState('bold'),
      i: document.queryCommandState('italic'),
      u: document.queryCommandState('underline'),
      table: !!cellOf(el),
    };
    setFmt((p) => (p.b === next.b && p.i === next.i && p.u === next.u && p.table === next.table ? p : next));
  };

  // Đưa con trỏ về chỗ đã lưu (nếu còn trong trang), không thì về cuối văn bản
  const restoreSel = (el: HTMLElement) => {
    const r = saved.current;
    if (r && el.contains(r.startContainer)) {
      const s = window.getSelection();
      s?.removeAllRanges();
      s?.addRange(r.cloneRange());
    } else {
      caretIn(el, true);
    }
  };

  // Mọi thao tác sửa: lấy lại trang và con trỏ, thực hiện, rồi ghi nhận kết quả
  const run = (fn: () => void) => {
    const el = page.current;
    if (!el) return;
    el.focus();
    restoreSel(el);
    inCmd.current = true;
    try { fn(); } finally { inCmd.current = false; }
    saveSel();
    emit(true);
    readFmt();
  };

  const go = (d: 1 | -1) => {
    const el = page.current, h = hist.current, j = h.i + d;
    if (!el || j < 0 || j >= h.s.length) return;
    h.i = j;
    h.t = 0;
    h.k = false;
    el.innerHTML = h.s[j]!;
    lastEmitted.current = el.innerHTML;
    changeRef.current(el.innerHTML);
    el.focus();
    caretIn(el, true);
    saveSel();
    navState();
    readFmt();
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); go(-1); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); go(1); }
  };

  // Khởi tạo trang một lần: nội dung ban đầu, lịch sử, đoạn mặc định là <p>
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    document.execCommand('defaultParagraphSeparator', false, 'p');
    document.execCommand('styleWithCSS', false, 'false');
    el.innerHTML = sanitizeHtml(html);
    lastEmitted.current = html;
    hist.current = { s: [el.innerHTML], i: 0, t: 0, k: false };
    navState();
  }, []);

  // Nội dung thay từ bên ngoài (chọn văn bản khác): đẩy vào trang, không đụng khi là bản vừa gõ
  useEffect(() => {
    const el = page.current;
    if (!el || html === lastEmitted.current) return;
    el.innerHTML = sanitizeHtml(html);
    lastEmitted.current = html;
    pushHist(true);
  }, [html]);

  // Theo dõi con trỏ để chèn đúng chỗ sau khi bấm nút (chữ ký, ô điền, bảng)
  useEffect(() => {
    const h = () => { saveSel(); readFmt(); };
    document.addEventListener('selectionchange', h);
    return () => document.removeEventListener('selectionchange', h);
  }, []);

  const current = () => page.current?.innerHTML ?? html;
  const replaceAll = (h: string) => {
    const el = page.current;
    const s = sanitizeHtml(h);
    if (el) {
      el.innerHTML = s;
      lastEmitted.current = s;
      pushHist(true);
    }
    changeRef.current(s);
  };

  const cmd = (name: string, value = '') => run(() => { document.execCommand(name, false, value); });
  const setSize = (v: string) => {
    pt.current = `${v}pt`;
    run(() => { document.execCommand('fontSize', false, '7'); });
  };
  const insertInline = (node: Node) => run(() => insertNode(node));
  const insertBlockHtml = (h: string) => {
    const el = page.current;
    if (el) run(() => insertBlock(el, h));
  };
  const tableCmd = (op: TableOp) => {
    const el = page.current;
    if (el) run(() => tableOp(el, op));
  };

  function insertSignature(dataUrl: string) {
    setSig(false);
    const t = document.createElement('template');
    t.innerHTML = signatureImgHtml(dataUrl);
    const frag = t.content;
    run(() => insertNode(frag));
  }

  async function addImage(file: File) {
    try {
      const url = await imageUrl(file);
      insertInline(imgNode(url, file.name));
    } catch (e) { toast('error', errMsg(e)); }
  }

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const dt = e.clipboardData;
    if (!dt) return;
    const file = Array.from(dt.files).find((f) => IMG_TYPES.includes(f.type));
    if (file) { e.preventDefault(); void addImage(file); return; }
    const raw = dt.getData('text/html');
    if (!raw) return;                         // văn bản thuần: để trình duyệt dán như thường
    const clean = cleanPaste(raw);
    if (!clean.trim()) return;
    e.preventDefault();
    if (BLOCK_TAGS.test(clean)) insertBlockHtml(clean);
    else {
      const t = document.createElement('template');
      t.innerHTML = clean;
      const frag = t.content;
      run(() => insertNode(frag));
    }
  };

  async function open(file: File) {
    setBusy('Đang đọc file Word…');
    try { const h = await docxToHtml(file); setUndo(current()); replaceAll(h); toast('ok', `Đã mở ${file.name}`); }
    catch (e) { toast('error', errMsg(e)); } finally { setBusy(''); }
  }
  async function ai() {
    if (!ask.trim()) return toast('error', 'Ghi yêu cầu cho AI, vd: "Soạn quyết định khen thưởng lái xe {Họ tên} 2.000.000 đồng vì chạy an toàn cả năm"');
    setBusy('AI đang soạn…');
    try {
      const { data, error } = await supabase.functions.invoke('doc-writer', { body: { html: current(), instruction: ask } });
      if (error) {
        const msg = error instanceof FunctionsHttpError ? ((await error.context.json().catch(() => null)) as { error?: string } | null)?.error : null;
        throw new Error(msg ?? 'AI chưa soạn được, thử lại sau');
      }
      setUndo(current());
      replaceAll((data as { html: string }).html);
      toast('ok', 'AI đã sửa văn bản. Xem lại kỹ trước khi lưu');
    } catch (e) { toast('error', errMsg(e)); } finally { setBusy(''); }
  }

  // Nút công cụ: giữ nguyên con trỏ khi bấm (mousedown không lấy tiêu điểm khỏi trang)
  const btn = (label: ReactNode, title: string, onClick: () => void, o: { pressed?: boolean; disabled?: boolean } = {}) => (
    <button type="button" className="wt-btn" title={title} aria-label={title} aria-pressed={o.pressed} disabled={o.disabled}
      onMouseDown={(e) => e.preventDefault()} onClick={onClick}>{label}</button>
  );

  return (
    <div className="word-ed">
      <style>{WORD_PAGE_CSS}</style>
      <div className="word-bar">
        <label className="upload"><span>📄 Mở file Word (.docx)</span>
          <input type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" aria-label="Mở file Word"
                 onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void open(f); }} /></label>
        {undo !== null && <button type="button" className="btn small" onClick={() => { const u = undo; setUndo(null); replaceAll(u); }}>↶ Hoàn tác (mở Word / AI)</button>}
      </div>
      <div className="word-tools" role="toolbar" aria-label="Công cụ soạn thảo">
        {btn('↶', 'Hoàn tác (Ctrl+Z)', () => go(-1), { disabled: !nav.u })}
        {btn('↷', 'Làm lại (Ctrl+Y)', () => go(1), { disabled: !nav.r })}
        <span className="wt-sep" aria-hidden="true" />
        <select aria-label="Phông chữ" title="Phông chữ" defaultValue={FONTS[0]![1]}
                onChange={(e) => { const v = e.target.value; run(() => { document.execCommand('fontName', false, v); }); }}>
          {FONTS.map(([n, v]) => <option key={n} value={v}>{n}</option>)}
        </select>
        <select aria-label="Cỡ chữ" title="Cỡ chữ (pt)" defaultValue="13" onChange={(e) => setSize(e.target.value)}>
          {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        {btn(<b>B</b>, 'Đậm (Ctrl+B)', () => cmd('bold'), { pressed: fmt.b })}
        {btn(<i>I</i>, 'Nghiêng (Ctrl+I)', () => cmd('italic'), { pressed: fmt.i })}
        {btn(<u>U</u>, 'Gạch chân (Ctrl+U)', () => cmd('underline'), { pressed: fmt.u })}
        <input type="color" aria-label="Màu chữ" title="Màu chữ" defaultValue="#000000"
               onChange={(e) => { const v = e.target.value; run(() => { document.execCommand('foreColor', false, v); }); }} />
        <span className="wt-sep" aria-hidden="true" />
        {btn('Trái', 'Căn trái', () => cmd('justifyLeft'))}
        {btn('Giữa', 'Căn giữa', () => cmd('justifyCenter'))}
        {btn('Phải', 'Căn phải', () => cmd('justifyRight'))}
        {btn('Đều', 'Căn đều hai bên', () => cmd('justifyFull'))}
        <span className="wt-sep" aria-hidden="true" />
        {btn('• Danh sách', 'Danh sách dấu đầu dòng', () => cmd('insertUnorderedList'))}
        {btn('1. Danh sách', 'Danh sách đánh số', () => cmd('insertOrderedList'))}
        <span className="wt-sep" aria-hidden="true" />
        {btn('▦ Bảng', 'Chèn bảng 3 × 3', () => insertBlockHtml(newTableHtml()))}
        {btn('🖼 Ảnh', 'Chèn ảnh', () => picBox.current?.click())}
        {btn('+ Dòng trên', 'Thêm dòng phía trên', () => tableCmd('rowUp'), { disabled: !fmt.table })}
        {btn('+ Dòng dưới', 'Thêm dòng phía dưới', () => tableCmd('rowDown'), { disabled: !fmt.table })}
        {btn('− Dòng', 'Xóa dòng đang chọn', () => tableCmd('rowDel'), { disabled: !fmt.table })}
        {btn('+ Cột trái', 'Thêm cột bên trái', () => tableCmd('colLeft'), { disabled: !fmt.table })}
        {btn('+ Cột phải', 'Thêm cột bên phải', () => tableCmd('colRight'), { disabled: !fmt.table })}
        {btn('− Cột', 'Xóa cột đang chọn', () => tableCmd('colDel'), { disabled: !fmt.table })}
        {btn('Xóa bảng', 'Xóa cả bảng', () => tableCmd('tableDel'), { disabled: !fmt.table })}
        <span className="wt-sep" aria-hidden="true" />
        {btn('Quốc hiệu', 'Chèn Quốc hiệu & Tiêu ngữ (bảng 2 cột không viền)', () => insertBlockHtml(QUOC_HIEU_HTML))}
        {btn('Chữ ký', 'Chèn chữ ký (ký bằng ngón tay hoặc chuột)', () => setSig(true))}
        <select aria-label="Ô tự điền" title="Chèn ô điền tự động (thay bằng thông tin thật khi xem, in, lưu)" value=""
                onChange={(e) => { const k = e.target.value; if (k) insertInline(document.createTextNode(k)); }}>
          <option value="">Ô tự điền…</option>
          {FIELDS.map(([k, l]) => <option key={k} value={k}>{`${k} · ${l}`}</option>)}
        </select>
      </div>
      <input ref={picBox} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden aria-label="Chọn ảnh"
             onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void addImage(f); }} />
      <div className="word-stage">
        <div ref={page} className="word-page" role="textbox" aria-label="Nội dung văn bản" aria-multiline="true" contentEditable spellCheck
             style={PAGE_STYLE} onInput={() => emit(false)} onKeyDown={onKey} onPaste={onPaste} />
      </div>
      <div className="word-ai">
        <textarea rows={2} value={ask} onChange={(e) => setAsk(e.target.value)} aria-label="Yêu cầu cho AI"
                  placeholder='Nhờ AI soạn / sửa theo nhu cầu nhà xe, vd: "Soạn quyết định điều động {Họ tên} sang tuyến Biên Hòa - Vũng Tàu từ 01/12" hoặc "Sửa lại cho trang trọng, thêm điều khoản thi hành"' />
        <button type="button" className="btn small primary" disabled={!!busy} onClick={() => void ai()}>✨ AI soạn / sửa</button>
      </div>
      {busy && <p className="upload">{busy}</p>}
      {sig && <SignaturePad onClose={() => setSig(false)} onSave={insertSignature} />}
      <p className="small muted">Các ô {'{…}'} (vd {'{Họ tên}'}, {'{Số văn bản}'}, {'{Ngày ký}'}, {'{Chữ ký giám đốc}'}) tự thay bằng thông tin thật khi xem, in, lưu: chọn người ở ô "Người liên quan".
        Số văn bản cấp khi lưu. AI có thể sai: luôn đọc lại trước khi lưu.</p>
    </div>
  );
}
