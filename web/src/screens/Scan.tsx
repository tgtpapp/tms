// Scan tài liệu (như app cũ, kiểu CamScanner) + cải tiến: nhận dạng chữ (AI), chia sẻ, in, cắt / xoay từng trang.
// Chụp bằng máy quét trong app (Đơn / Hàng loạt, khung xanh bám mép giấy) hoặc chọn ảnh → tự nhận khung (kéo 4 góc chỉnh)
// → nắn phẳng → làm rõ chữ → tải về PDF / JPG / PNG / WEBP, chia sẻ, in, hoặc lưu vào Lưu trữ hồ sơ.
// Lệnh vận chuyển / Hợp đồng vận chuyển: AI đọc trang đầu, tự đặt tên + thư mục theo quy tắc của app cũ.
// Ảnh xử lý trên máy; các trang đang scan lưu tạm trong máy (tải lại trang không mất), xóa khi bấm "Xóa hết".
import { Fragment, useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { confirmInApp } from '../lib/confirm';
import { createPortal } from 'react-dom';
import { Modal } from '../components/Modal';
import { fmtDate, today } from '../components/Documents';
import { readByAI } from '../lib/documents';
import { limiter } from '../lib/limit';
import { ensurePath, resetFolders } from '../lib/dispatchPapers';
import { drive } from '../lib/drive';
import { bytesToBase64 } from '../lib/pdfMaker';
import {
  FILTERS, MAX, buildBlobs, buildFiles, cv, nameBlobs, detectEx, docName, docPath, fit, fullQuad, gridFromQuad, lenhHour, lenhWarnings, loadImage, persist, quadOk, refine, render, restore, rotate, ruleApplies, safeName, thumbOf, toBlob,
  type DocRead, type Filter, type Fmt, type Page, type Pt, type Quad, type RouteRow,
} from '../lib/scan';
import { errMsg, fetchAll, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';

interface Folder { id: string; parent_id: string | null; name: string }
const pref = (k: string, d: string) => { try { return localStorage.getItem(`scan.${k}`) ?? d; } catch { return d; } };
const setPref = (k: string, v: string) => { try { localStorage.setItem(`scan.${k}`, v); } catch { /* không lưu được: bỏ qua */ } };
const defaultName = () => { const n = new Date(), p = (x: number) => String(x).padStart(2, '0'); return `Scan ${fmtDate(today()).replace(/\//g, '-')} ${p(n.getHours())}h${p(n.getMinutes())}`; };
const b64 = async (c: HTMLCanvasElement, q = 0.85) => bytesToBase64(new Uint8Array(await (await toBlob(c, 'image/jpeg', q)).arrayBuffer()));

/** Một lượt lưu hồ sơ chạy ngầm: trang đã chụp lại sẵn, không phụ thuộc màn hình đang scan */
type SaveJob = { id: number; pages: Page[]; name: string; folder: string; fmt: Fmt; quality: number; n: number; label: string; lenh?: boolean; doc?: Promise<{ v: DocRead; by: string }>; prep?: Promise<{ blob: Blob; mime: string }[]> };
/** Tối đa 3 lần gọi AI đọc trang cùng lúc cho các lượt lưu nền (chạy sớm ngay khi xếp hàng, không chờ lượt trước lưu xong) */
const aiSlot = limiter(3);
/** Tối đa 2 lượt dựng PDF/ảnh sẵn cùng lúc, chồng với việc tải lên của lượt trước */
const prepSlot = limiter(2);

export function ScanScreen({ canSave, canAI, canLenh = false, forTrip, onDone }: {
  canSave: boolean; canAI: boolean; canLenh?: boolean; forTrip?: { id: string; label: string }; onDone?: () => void;
}) {
  const toast = useToast();
  const P = useRef<Page[]>([]);
  const [, setTick] = useState(0);
  const redraw = useCallback(() => setTick((x) => x + 1), []);
  const [cur, setCur] = useState(-1);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [fmt, setFmt] = useState<Fmt>(() => pref('fmt', 'pdf') as Fmt);
  const [quality, setQuality] = useState(() => { const q0 = Number(pref('q', '2200')) || 2200; return q0 === 2400 ? MAX : q0; });   // 2400 = mức 'Rất cao' cũ
  const [folder, setFolder] = useState('');
  const [mode, setMode] = useState(() => pref('mode', 'don'));
  const [aiMode, setAiMode] = useState(() => pref('ai', 'auto'));
  const [review, setReview] = useState(-1);
  const [camOn, setCamOn] = useState(false);
  // máy quét đang mở: không hiện thông báo thành công (thông báo che nút chụp); lỗi vẫn hiện
  const camOpenRef = useRef(false); camOpenRef.current = camOn;
  const [doc, setDoc] = useState<{ v: DocRead | null; err?: string; by?: string } | null>(null);
  const [printing, setPrinting] = useState<string[] | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [suffix, setSuffix] = useState('');
  const [bgRunning, setBgRunning] = useState(0);            // số lượt lưu hồ sơ đang chạy nền
  const [bgFailed, setBgFailed] = useState<SaveJob[]>([]);  // lượt lưu lỗi, giữ lại để thử lại
  const bgChain = useRef<Promise<void>>(Promise.resolve()), jobSeq = useRef(0);   // các lượt lưu chạy lần lượt
  // đang lưu ngầm hoặc còn lượt lỗi thì hỏi trước khi đóng trang, tránh mất trang đã scan
  useEffect(() => {
    if (bgRunning === 0 && bgFailed.length === 0) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [bgRunning, bgFailed.length]);
  const n = P.current.length, pg = P.current[cur];

  const save = useCallback(() => { void persist(P.current); }, []);
  // khôi phục các trang đang scan dở + danh mục thư mục, tuyến, hậu tố số lệnh
  useEffect(() => {
    void restore().then((r) => { if (r.length && !P.current.length) { P.current = r; setCur(0); toast('ok', `Đã khôi phục ${r.length} trang đang scan dở`); } });
    void supabase.from('routes').select('name, registered_code').then((r) => setRoutes((r.data ?? []) as RouteRow[]));
    void supabase.from('tenant_settings').select('value').eq('key', 'lenh.hau_to').maybeSingle().then((r) => setSuffix(typeof r.data?.value === 'string' ? r.data.value : ''));
    if (canSave) void fetchAll<Folder>(() => supabase.from('archive_folders').select('id, parent_id, name').order('id')).then(setFolders, () => undefined);
  }, [canSave, toast]);
  const ptxt = useCallback((id: string) => { const out: string[] = []; let f = folders.find((x) => x.id === id); while (f) { out.unshift(f.name); f = folders.find((x) => x.id === f!.parent_id); } return out.join(' / '); }, [folders]);
  const folderOpts = folders.map((f) => ({ id: f.id, label: ptxt(f.id) })).sort((a, b) => a.label.localeCompare(b.label, 'vi'));

  /* ---------- AI dò khung (chạy nền; người dùng đã kéo góc thì giữ nguyên) ---------- */
  const aiQuad = useCallback(async (p: Page, force: boolean) => {
    if (!canAI) { if (force) toast('error', 'Cần có hồ sơ nhân viên hoặc quyền Lưu trữ hồ sơ để dùng AI'); return false; }
    try {
      const sm = fit(p.src, 1024), W = p.src.width, H = p.src.height;
      const r = await readByAI('scan_khung', [{ blob: new Blob(), mime: 'image/jpeg', base64: await b64(sm), ext: 'jpg' }]);
      const v = r.fields, at = (k: string): Pt | null => (typeof v[`${k}_x`] === 'number' && typeof v[`${k}_y`] === 'number'
        ? [Math.max(0, Math.min(W, (v[`${k}_x`] as number) / 1000 * W)), Math.max(0, Math.min(H, (v[`${k}_y`] as number) / 1000 * H))] : null);
      const Q = ['tl', 'tr', 'br', 'bl'].map(at);
      if (!quadOk(Q, W, H)) { if (force) toast('error', 'AI chưa dò được khung giấy, hãy kéo 4 góc'); return false; }
      if (p.touched && !force) return false;
      p.q = refine(p.src, Q); p.mesh = undefined; p.ai = true; p.weak = false; p.thumb = null; p.touched = false;
      return true;
    } catch (e) {
      if (force) toast('error', `AI chưa dò được khung: ${errMsg(e)}`);
      return false;
    }
  }, [canAI, toast]);

  /* ---------- thêm trang: nhận khung trên máy (lần lượt), chế độ Tự động thì AI dò lại cho chuẩn ---------- */
  const queue = useRef<Page[]>([]), qBusy = useRef(false);
  const autoSaveRef = useRef<((p: Page) => void) | undefined>(undefined);
  const runQ = useCallback(() => {
    if (qBusy.current) return;
    const p = queue.current.shift();
    if (!p) { save(); return; }
    qBusy.current = true;
    setTimeout(() => {
      try { const r = detectEx(p.src); p.q = r.q; p.weak = !r.ok; } catch { p.weak = true; /* giữ toàn ảnh, báo người dùng kéo góc */ }
      p.pending = false; p.thumb = null; qBusy.current = false; redraw();
      // dò kém mà AI cũng không cứu được → mở ngay trang đó để người dùng kéo góc
      const showWeak = () => { const at = P.current.indexOf(p); if (p.weak && at >= 0) { setCur(at); redraw(); } };
      // Đơn: dò xong và khung ổn thì lưu luôn (cả Tự động lẫn Thủ công); dò kém thì giữ lại để người dùng kéo góc
      const autoDone = () => { if (p.autoSave && !p.weak) { p.autoSave = false; autoSaveRef.current?.(p); } };
      if (aiMode === 'auto' && canAI) void aiQuad(p, false).then((ok) => { if (ok) { save(); redraw(); autoDone(); } else showWeak(); });
      else { showWeak(); autoDone(); }
      runQ();
    }, 30);
  }, [aiMode, aiQuad, canAI, redraw, save]);
  const enqueue = useCallback((src: HTMLCanvasElement, auto = false) => { const p: Page = { src, q: fullQuad(src), f: 'magic', pending: true, autoSave: auto }; P.current.push(p); queue.current.push(p); runQ(); }, [runQ]);
  /** Lưu đúng 1 trang vừa chụp (Đơn + Tự động), chạy nền; không đụng các trang khác đang duyệt */
  function saveShotNow(p: Page) {
    if (!P.current.includes(p)) return;
    // Không có quyền Lưu trữ hồ sơ (lái xe): trang vừa chụp gửi như lệnh vận chuyển; không có cả hai quyền thì giữ lại để xem
    if (!canSave && !canLenh) return;
    const job: SaveJob = canSave
      ? { id: ++jobSeq.current, pages: [p], name: defaultName(), folder: '', fmt, quality, n: 1, label: 'Thư mục gốc' }
      : { id: ++jobSeq.current, pages: [p], name: defaultName(), folder: '', fmt, quality, n: 1, label: 'Lệnh vận chuyển', lenh: true };
    P.current = P.current.filter((x) => x !== p);
    setCur(P.current.length - 1); setReview(-1); save(); redraw();
    queueSave(job);
    toast('ok', canSave ? 'Đã chụp, đang lưu vào hồ sơ ở nền. Mời chụp tiếp' : 'Đã chụp, đang gửi lệnh vận chuyển ở nền. Mời chụp tiếp');
  }
  autoSaveRef.current = saveShotNow;
  const afterAdd = useCallback((n0: number) => { if (P.current.length > n0) { setCur(n0); setReview(aiMode === 'tay' ? n0 : -1); } redraw(); }, [aiMode, redraw]);
  async function addFiles(list: FileList | File[] | null) {
    const files = [...(list ?? [])].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    if (!files.length) return;
    const n0 = P.current.length;
    setBusy('Đang đọc ảnh…');
    for (const f of files) { try { enqueue(await loadImage(f)); } catch { toast('error', `Không đọc được ảnh ${f.name}`); } }
    setBusy(null);
    afterAdd(n0);
  }

  const touch = (p: Page) => { p.thumb = null; save(); redraw(); };
  function delPage(i: number) { P.current.splice(i, 1); setCur((c) => Math.min(c >= i && c > 0 ? c - 1 : c, P.current.length - 1)); save(); redraw(); }
  function move(i: number, d: -1 | 1) { const j = i + d, L = P.current; if (j < 0 || j >= L.length) return; [L[i], L[j]] = [L[j]!, L[i]!]; setCur(j); save(); redraw(); }
  async function clearAll() { if (!(await confirmInApp('Xóa tất cả các trang đang scan?'))) return; P.current = []; setCur(-1); setReview(-1); setName(''); setFolder(''); save(); redraw(); }

  /* ---------- AI đọc nội dung (nhận dạng chữ) ---------- */
  async function readDoc(p: Page): Promise<{ v: DocRead; by: string }> {
    const r = await readByAI('scan_doc', [{ blob: new Blob(), mime: 'image/jpeg', base64: await b64(render(p, 1800), 0.9), ext: 'jpg' }]);
    return { v: r.fields as unknown as DocRead, by: r.provider };
  }
  /** Quy tắc Lệnh vận chuyển / Hợp đồng: tính tên + thư mục, không đụng màn hình (dùng được cho lượt lưu nền) */
  async function ruleFor(nmIn: string, folderIn: string, v: DocRead): Promise<{ name: string; folder: string; label: string | null; placed: boolean; warnings: string[] } | null> {
    if (!ruleApplies(v)) return null;
    const nm = /lệnh/i.test(v.loai ?? '') ? docName(v, suffix) : nmIn;
    const warnings = lenhWarnings(v);
    const path = docPath(v, routes, today());
    let fd = folderIn, placed = false;
    if (path && canSave) { resetFolders(); fd = await ensurePath(path); placed = true; setFolders((await fetchAll<Folder>(() => supabase.from('archive_folders').select('id, parent_id, name').order('id')))); }
    return { name: nm, folder: fd, label: placed && path ? path.join(' / ') : null, placed, warnings };
  }
  async function applyRule(v: DocRead): Promise<{ name: string; folder: string; warnings: string[] } | null> {
    const r = await ruleFor(name, folder, v);
    if (!r) return null;
    if (r.name) setName(r.name);
    if (r.placed) setFolder(r.folder);
    return { name: r.name, folder: r.folder, warnings: r.warnings };
  }
  async function aiRead() {
    if (!pg) return;
    if (!canAI) return toast('error', 'Cần có hồ sơ nhân viên hoặc quyền Lưu trữ hồ sơ để dùng AI');
    setDoc({ v: null });
    try { const r = await readDoc(pg); setDoc({ v: r.v, by: r.by }); } catch (e) { setDoc({ v: null, err: errMsg(e) }); }
  }

  /* ---------- xuất ---------- */
  const files = (nm = name) => buildFiles(P.current, nm || defaultName(), fmt, quality);
  async function download() {
    if (!n || busy) return;
    setBusy('Đang tạo tệp…');
    try {
      for (const f of await files()) {
        const url = URL.createObjectURL(f.blob), a = document.createElement('a');
        a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        await new Promise((r) => setTimeout(r, 350));
      }
      toast('ok', 'Đã tải về máy');
    } catch (e) { toast('error', errMsg(e)); } finally { setBusy(null); }
  }
  async function share() {
    if (!n || busy) return;
    setBusy('Đang tạo tệp để chia sẻ…');
    try {
      const fs = (await files()).map((f) => new File([f.blob], f.name, { type: f.mime }));
      if (navigator.canShare?.({ files: fs })) await navigator.share({ files: fs, title: name || defaultName() });
      else toast('error', 'Máy / trình duyệt này chưa chia sẻ tệp trực tiếp được, hãy bấm Tải về máy rồi gửi tệp');
    } catch (e) { if ((e as Error).name !== 'AbortError') toast('error', errMsg(e)); } finally { setBusy(null); }
  }
  async function print() {
    if (!n || busy) return;
    setBusy('Đang chuẩn bị bản in…');
    try { setPrinting(P.current.map((p) => render(p, 1800).toDataURL('image/jpeg', 0.88))); } finally { setBusy(null); }
  }
  /** Lưu vào hồ sơ chạy ngầm: màn hình xóa ngay để scan tiếp, mở máy quét luôn */
  function saveArchive() {
    if (!n || busy) return;
    const job: SaveJob = { id: ++jobSeq.current, pages: P.current.slice(), name: name || defaultName(), folder, fmt, quality, n, label: folder ? ptxt(folder) : 'Thư mục gốc' };
    P.current = []; setCur(-1); setReview(-1); setName(''); setFolder(''); save(); redraw();
    queueSave(job);
    toast('ok', 'Đang lưu vào hồ sơ ở nền, mời scan tiếp');
    setCamOn(true);
  }
  function queueSave(job: SaveJob) {
    // Chưa chọn thư mục: AI đọc trang đầu ngay lúc xếp hàng, song song với việc chụp và các lượt trước
    if (canAI && !job.folder && !job.lenh && !job.doc) { job.doc = aiSlot(() => readDoc(job.pages[0]!)); job.doc.catch(() => { /* lỗi được báo khi lưu */ }); }
    if (!job.lenh && !job.prep) { job.prep = prepSlot(() => buildBlobs(job.pages, job.fmt, job.quality)); job.prep.catch(() => { /* lỗi được báo khi lưu */ }); }
    setBgRunning((x) => x + 1);
    bgChain.current = bgChain.current.then(async () => {
      try { await runSave(job); }
      catch (e) { setBgFailed((l) => [...l.filter((x) => x.id !== job.id), job]); toast('error', `Chưa lưu được “${job.name}”: ${errMsg(e)}`); }
      finally { setBgRunning((x) => x - 1); }
    });
  }
  function retrySave(job: SaveJob) { setBgFailed((l) => l.filter((x) => x.id !== job.id)); queueSave({ ...job, doc: undefined, prep: undefined }); }
  /** Một lượt lưu (chạy nền): AI xếp thư mục nếu chưa chọn, tạo tệp, tải lên Drive. Không đụng màn hình đang scan. */
  /** Lái xe: gửi trang lệnh vận chuyển để máy chủ đọc và lưu theo quy tắc yymmddhh (chạy nền, thử lại được nếu lỗi) */
  async function runLenh(job: SaveJob): Promise<void> {
    const pdf = (await buildFiles(job.pages, 'lenh', 'pdf', job.quality))[0]!;
    const r = await drive<{ name: string; path: string; warnings?: string[] }>({ action: 'put_lenh', data: bytesToBase64(new Uint8Array(await pdf.blob.arrayBuffer())), mime: 'application/pdf',
      page: await b64(render(job.pages[0]!, 1800), 0.9), trip_id: forTrip?.id ?? null });
    if (r.warnings?.length) toast('error', `Đã lưu lệnh “${r.name}” vào ${r.path} — ⚠ ${r.warnings.join('; ')}`);
    else toast('ok', `Đã lưu lệnh ${r.name} vào ${r.path}`);
  }

  async function runSave(job: SaveJob): Promise<void> {
    if (job.lenh) return runLenh(job);
    let nm = job.name, fd = job.folder, label = job.label;
    let warnings: string[] = [];
    if (!fd && canAI) {   // chưa chọn thư mục: AI đọc trang đầu, là Lệnh vận chuyển / Hợp đồng thì tự đặt tên + thư mục
      try { const r = await ruleFor(nm, fd, (await (job.doc ?? readDoc(job.pages[0]!))).v); if (r) { nm = r.name || nm; fd = r.folder; if (r.label) label = r.label; warnings = r.warnings; } } catch { /* AI lỗi: lưu vào thư mục gốc */ }
    }
    const out = nameBlobs(await (job.prep ?? buildBlobs(job.pages, job.fmt, job.quality)), nm, job.fmt), safe = safeName(nm);
    const note = `Scan tài liệu · ${job.n} trang${warnings.length ? ` · ⚠ ${warnings.join('; ')}` : ''}`;
    for (const f of out) {
      const base = f.name.replace(/\.[^.]+$/, '');
      // tên hồ sơ giữ dấu "/" (vd 26120411/LVC-TGTP); tên tệp trên Drive thay "/" bằng "-" theo safeName
      const hsName = nm !== safe && base.startsWith(safe) ? nm + base.slice(safe.length) : base;
      await drive<{ id: string }>({ action: 'put', folder_id: fd || null, name: hsName, file_name: f.name, mime: f.mime, data: bytesToBase64(new Uint8Array(await f.blob.arrayBuffer())),
        expires_on: null, note, replace_id: null });
      // Lệnh vận chuyển đủ ngày + giờ: trong cùng thư mục chỉ giữ 1 bản mới nhất — máy chủ (Edge drive) xử lý
    }
    if (warnings.length) toast('error', `Đã lưu “${nm}” vào “${label}” — ⚠ ${warnings.join('; ')}`);
    else if (!camOpenRef.current) toast('ok', `Đã lưu ${out.length} tệp vào “${label}”`);
  }

  /** Lái xe / nhân viên lưu lệnh vận chuyển: máy chủ cho AI đọc trang đầu, đúng là lệnh thì tự đặt tên + thư mục rồi lưu */
  async function saveLenh() {
    if (!n || busy) return;
    setBusy('Đang tạo PDF lệnh…');
    try {
      const pdf = (await buildFiles(P.current, 'lenh', 'pdf', quality))[0]!;
      setBusy('AI đang đọc lệnh và lưu vào hệ thống…');
      const r = await drive<{ name: string; path: string; warnings?: string[] }>({ action: 'put_lenh', data: bytesToBase64(new Uint8Array(await pdf.blob.arrayBuffer())), mime: 'application/pdf',
        page: await b64(render(P.current[0]!, 1800), 0.9), trip_id: forTrip?.id ?? null });
      if (r.warnings?.length) toast('error', `Đã lưu lệnh “${r.name}” vào ${r.path} — ⚠ ${r.warnings.join('; ')}`);
      else toast('ok', `Đã lưu lệnh ${r.name} vào ${r.path}`);
      P.current = []; setCur(-1); setReview(-1); setName(''); save(); redraw();
      onDone?.();
    } catch (e) { toast('error', `Chưa lưu được lệnh: ${errMsg(e)}`); } finally { setBusy(null); }
  }

  const pending = P.current.filter((p) => p.pending).length;
  return (
    <div className="scn">
      <section className="card">
        <div className="item-head"><h2>{forTrip ? 'Scan lệnh vận chuyển' : 'Scan tài liệu'}</h2></div>
        {forTrip && <p className="small">Chuyến <b>{forTrip.label}</b></p>}
        <div className="scn-add">
          <button type="button" className="btn primary" onClick={() => setCamOn(true)}>📷 Mở máy quét</button>
          <label className="btn scn-in">Chụp bằng camera máy<input type="file" accept="image/*" capture="environment" multiple onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} /></label>
          <label className="btn scn-in">Chọn ảnh có sẵn<input type="file" accept="image/*" multiple aria-label="Chọn ảnh tài liệu" onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} /></label>
          {n > 0 && canSave && !forTrip && <button type="button" className="btn primary" disabled={!!busy} onClick={() => saveArchive()}>Lưu vào Lưu trữ hồ sơ</button>}
        </div>
        <div className="scn-sw">
          <span>Chế độ:</span>
          {([['don', 'Đơn'], ['loat', 'Hàng loạt']] as const).map(([k, l]) => <button key={k} type="button" className={`btn small${mode === k ? ' primary' : ''}`} onClick={() => { setMode(k); setPref('mode', k); }}>{l}</button>)}
          <span>Xử lý:</span>
          {([['auto', '🤖 Tự động'], ['tay', '✋ Thủ công']] as const).map(([k, l]) => <button key={k} type="button" className={`btn small${aiMode === k ? ' primary' : ''}`} onClick={() => { setAiMode(k); setPref('ai', k); }}>{l}</button>)}
        </div>
        {busy ? <p className="upload">{busy}</p> : <p className="small muted">{n ? `${n} trang · bấm ảnh nhỏ để chỉnh từng trang` : 'Chụp hoặc chọn một hay nhiều ảnh. Mỗi ảnh là 1 trang.'}</p>}
        {pending > 0 && <p className="small" style={{ color: '#0f766e' }}>⏳ Đang nhận khung {pending} trang…</p>}
        {bgRunning > 0 && <p className="small" style={{ color: '#0f766e' }}>💾 Đang lưu {bgRunning} lượt vào hồ sơ ở nền, không cần chờ</p>}
        {bgFailed.map((j) => (
          <p key={j.id} className="small" style={{ color: '#b91c1c' }}>⚠ Chưa lưu được “{j.name}” ({j.n} trang). <button type="button" className="btn small" onClick={() => retrySave(j)}>Thử lại</button>{' '}<button type="button" className="btn small link danger-text" onClick={() => setBgFailed((l) => l.filter((x) => x.id !== j.id))}>Bỏ</button></p>
        ))}
        {n > 0 && (
          <div className="scn-pages">
            {P.current.map((p, i) => (
              <div key={i} className={i === cur ? 'scn-pg on' : 'scn-pg'}>
                <button type="button" className="scn-pg-img" aria-label={`Trang ${i + 1}`} onClick={() => setCur(i)}><img src={thumbOf(p)} alt="" /></button>
                {p.weak && <span className="scn-pg-weak" title="Chưa chắc khung giấy, cần kéo lại 4 góc">⚠</span>}
                <b>{i + 1}</b>
                <button type="button" className="scn-x" aria-label={`Bỏ trang ${i + 1}`} onClick={() => delPage(i)}>×</button>
                {i > 0 && <button type="button" className="scn-mv l" aria-label={`Đưa trang ${i + 1} lên trước`} onClick={() => move(i, -1)}>‹</button>}
                {i < n - 1 && <button type="button" className="scn-mv r" aria-label={`Đưa trang ${i + 1} ra sau`} onClick={() => move(i, 1)}>›</button>}
              </div>
            ))}
          </div>
        )}
      </section>

      {review >= 0 && review < n && (
        <div className="scn-rv">
          <span>✋ Duyệt thủ công: trang <b>{cur + 1}/{n}</b>. Kéo 4 góc cho khớp, chọn kiểu làm rõ rồi bấm</span>
          <button type="button" className="btn primary small" onClick={() => { if (cur + 1 < n) { setCur(cur + 1); setReview(cur + 1); } else { setReview(-1); save(); if (P.current.some((p) => p.pending)) toast('ok', 'Đã duyệt xong, đợi các trang đang dò khung rồi bấm lưu'); else saveArchive(); return; } save(); }}>
            {cur + 1 < n ? `Xong trang này → trang ${cur + 2}` : '✓ Xong tất cả'}
          </button>
        </div>
      )}

      {pg && (
        <div className="scn-ed">
          <section className="card scn-col">
            <div className="scn-h">1. Chỉnh khung giấy <small>kéo 4 góc tròn cho khớp mép giấy{pg.ai ? ' · AI đã dò khung' : ''}</small></div>
            {pg.weak && <div className="scn-weak">⚠ Chưa chắc khung giấy (khung có thể chưa khớp mép tờ giấy). Hãy kéo 4 góc tròn cho khớp mép giấy trước khi lưu.</div>}
            <Stage key={`${cur}-${pg.src.width}x${pg.src.height}-${pg.mesh ? 'm' : 'q'}`} page={pg} onChange={() => touch(pg)} />
            <div className="scn-tools">
              {canAI && <button type="button" className="btn small primary" onClick={() => { setBusy('AI đang dò khung…'); void aiQuad(pg, true).then((ok) => { setBusy(null); if (ok) { toast('ok', 'AI đã dò khung giấy'); touch(pg); } }); }}>🤖 AI dò khung</button>}
              <button type="button" className="btn small" onClick={() => { const r = detectEx(pg.src); pg.q = r.q; pg.mesh = undefined; pg.ai = false; pg.weak = !r.ok; touch(pg); }}>Tự nhận khung</button>
              <button type="button" className="btn small" onClick={() => { pg.q = fullQuad(pg.src); pg.mesh = undefined; pg.ai = false; pg.weak = false; touch(pg); }}>Toàn ảnh</button>
              <button type="button" className={`btn small${pg.mesh ? ' primary' : ''}`} title="Giấy cong, gập hoặc nhăn: bật lưới rồi kéo các điểm cho khớp mép giấy" onClick={() => { pg.mesh = pg.mesh ? undefined : gridFromQuad(pg.q); pg.ai = false; touch(pg); }}>{pg.mesh ? '✓ Nắn thẳng: đang bật' : '📐 Nắn thẳng'}</button>
              <button type="button" className="btn small" onClick={() => { rotate(pg, false); touch(pg); }}>⟲ Xoay trái</button>
              <button type="button" className="btn small" onClick={() => { rotate(pg, true); touch(pg); }}>⟳ Xoay phải</button>
              <button type="button" className="btn small link danger-text" onClick={() => delPage(cur)}>Xóa trang</button>
            </div>
          </section>
          <section className="card scn-col">
            <div className="scn-h">2. Kết quả <small>đã nắn phẳng và làm rõ chữ</small></div>
            <Result page={pg} />
            <div className="scn-tools">
              {FILTERS.map(([k, l]) => <button key={k} type="button" className={`btn small${pg.f === k ? ' primary' : ''}`} onClick={() => { pg.f = k as Filter; touch(pg); }}>{l}</button>)}
              {canAI && <button type="button" className="btn small scn-air" onClick={() => void aiRead()}>🤖 Đọc chữ (AI)</button>}
            </div>
          </section>
        </div>
      )}

      {n > 0 && (
        <section className="card form scn-ex">
          <div className="scn-h">3. Lưu tài liệu ({n} trang)</div>
          <div className="grid2">
            <label>Tên tài liệu<input value={name} placeholder={defaultName()} onChange={(e) => setName(e.target.value)} /></label>
            <label>Định dạng<select value={fmt} onChange={(e) => { setFmt(e.target.value as Fmt); setPref('fmt', e.target.value); }}>
              <option value="pdf">PDF A4 (gộp {n} trang)</option><option value="jpg">JPG (mỗi trang 1 ảnh)</option><option value="png">PNG (nét nhất, nặng hơn)</option><option value="webp">WEBP (nhẹ nhất)</option>
            </select></label>
            <label>Chất lượng<select value={quality} onChange={(e) => { setQuality(Number(e.target.value)); setPref('q', e.target.value); }}>
              <option value={1600}>Vừa (nhẹ)</option><option value={2200}>Cao</option><option value={MAX}>Rất cao</option>
            </select></label>
            {canSave && <label>Lưu vào thư mục hồ sơ<select value={folder} onChange={(e) => setFolder(e.target.value)}>
              <option value="">{canAI ? 'Tự xếp (Lệnh / Hợp đồng vận chuyển), còn lại: thư mục gốc' : 'Thư mục gốc'}</option>
              {folderOpts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select></label>}
          </div>
          <div className="actions">
            <button type="button" className="btn primary" disabled={!!busy} onClick={() => void download()}>Tải về máy</button>
            <button type="button" className="btn" disabled={!!busy} onClick={() => void share()}>Chia sẻ</button>
            <button type="button" className="btn" disabled={!!busy} onClick={() => void print()}>In</button>
            {canLenh && (forTrip || !canSave) && <button type="button" className="btn primary" disabled={!!busy} onClick={() => void saveLenh()}>Lưu lệnh vận chuyển</button>}
          </div>
          <div className="actions"><button type="button" className="btn small link danger-text" onClick={clearAll}>Xóa hết, scan tài liệu mới</button></div>
        </section>
      )}

      {camOn && <Camera mode={mode} onMode={(m) => { setMode(m); setPref('mode', m); }} aiMode={aiMode}
        onShot={enqueue} onClose={(n0) => { setCamOn(false); afterAdd(n0); save(); }} start={n} />}

      {doc && (
        <Modal title="🤖 AI đọc nội dung tài liệu" onClose={() => setDoc(null)}>
          {!doc.v ? <p className={doc.err ? 'error-text' : 'muted'}>{doc.err ? `AI chưa đọc được: ${doc.err}` : `⏳ AI đang đọc trang ${cur + 1}…`}</p>
            : <DocView v={doc.v} by={doc.by ?? ''} suffix={suffix} path={docPath(doc.v, routes, today())} canSave={canSave}
              onName={(x) => {
                setName(x);
                const w = lenhWarnings(doc.v!);
                if (w.length) toast('error', `Đã đặt tên “${x}” — ⚠ ${w.join('; ')}`);
                else toast('ok', 'Đã đặt tên tài liệu');
              }}
              onFolder={() => {
                void applyRule(doc.v!).then((r) => {
                  if (!r) return;
                  if (r.warnings.length) toast('error', `Đã xếp thư mục — ⚠ ${r.warnings.join('; ')}`);
                  else toast('ok', 'Đã chọn thư mục theo quy tắc');
                }, (e: unknown) => toast('error', errMsg(e)));
              }} />}
        </Modal>
      )}

      {printing && createPortal(
        <div className="lenh-overlay">
          <div className="lenh-bar no-print"><b>{name || defaultName()} · {printing.length} trang A4</b>
            <button className="btn small primary" onClick={() => window.print()}>In</button>
            <button className="btn small" onClick={() => setPrinting(null)}>Đóng</button></div>
          <div className="print-stack">{printing.map((src, i) => <div key={i} className="lenh scn-print"><img src={src} alt={`Trang ${i + 1}`} /></div>)}</div>
        </div>, document.body)}
    </div>
  );
}

/** Ảnh gốc + 4 góc kéo được */
function Stage({ page, onChange }: { page: Page; onChange: () => void }) {
  const wrap = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [k, setK] = useState(0);
  const [q, setQ] = useState<Pt[]>(page.mesh ?? page.q);
  const drag = useRef(-1);
  useEffect(() => { setQ(page.mesh ?? page.q); }, [page.q, page.mesh]);
  useEffect(() => {
    const draw = () => {
      const el = wrap.current, c = canvas.current; if (!el || !c) return;
      const W = Math.min(el.clientWidth || 600, 900), kk = W / page.src.width;
      c.width = Math.round(page.src.width * kk); c.height = Math.round(page.src.height * kk);
      c.getContext('2d')!.drawImage(page.src, 0, 0, c.width, c.height);
      setK(kk);
    };
    draw();
    const ro = new ResizeObserver(draw);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [page.src]);
  const pos = (e: RPointerEvent<SVGSVGElement>): Pt => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.max(0, Math.min(page.src.width, (e.clientX - r.left) / k)), Math.max(0, Math.min(page.src.height, (e.clientY - r.top) / k))];
  };
  const P = q.map(([x, y]) => [x * k, y * k]);
  const n = Math.round(Math.sqrt(q.length));            // lưới n×n khi nắn thẳng, 4 góc khi không
  const polyOf = (idx: number[]) => idx.map((i) => P[i]!.join(',')).join(' ');
  const outline = page.mesh ? [0, n - 1, n * n - 1, n * (n - 1)] : [0, 1, 2, 3];   // 4 góc
  return (
    <div className="scn-stage" ref={wrap}>
      <canvas ref={canvas} />
      {k > 0 && (
        <svg width={page.src.width * k} height={page.src.height * k}
          onPointerDown={(e) => { const h = (e.target as Element).closest('[data-h]'); if (!h) return; drag.current = Number(h.getAttribute('data-h')); e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
          onPointerMove={(e) => { if (drag.current < 0) return; const nq = [...q]; nq[drag.current] = pos(e); setQ(nq); }}
          onPointerUp={() => {
            if (drag.current < 0) return; drag.current = -1;
            if (page.mesh) { page.mesh = q; page.q = [q[0], q[n - 1], q[n * n - 1], q[n * (n - 1)]] as Quad; } else { page.q = q as Quad; }
            page.touched = true; page.ai = false; page.weak = false; onChange();
          }}
          onPointerCancel={() => { drag.current = -1; }}>
          <polygon points={polyOf(outline)} fill="rgba(37,99,235,.15)" stroke="#2563eb" strokeWidth={2} />
          {page.mesh && Array.from({ length: n }, (_, r) => (
            <polyline key={`r${r}`} points={polyOf(Array.from({ length: n }, (_, c) => r * n + c))} fill="none" stroke="#2563eb" strokeWidth={1.5} strokeDasharray="6 4" />
          ))}
          {page.mesh && Array.from({ length: n }, (_, c) => (
            <polyline key={`c${c}`} points={polyOf(Array.from({ length: n }, (_, r) => r * n + c))} fill="none" stroke="#2563eb" strokeWidth={1.5} strokeDasharray="6 4" />
          ))}
          {P.map((p, i) => <circle key={i} data-h={i} cx={p[0]} cy={p[1]} r={page.mesh ? 11 : 14} fill="#fff" stroke="#2563eb" strokeWidth={3} />)}
        </svg>
      )}
    </div>
  );
}

/** Ảnh kết quả (nắn + làm rõ), dựng lại khi đổi khung / kiểu làm rõ */
function Result({ page }: { page: Page }) {
  const [src, setSrc] = useState('');
  const key = `${page.q.flat().map((x) => Math.round(x)).join(',')}|${page.mesh ? page.mesh.flat().map((x) => Math.round(x)).join(',') : ''}|${page.f}|${page.src.width}`;
  useEffect(() => {
    const t = setTimeout(() => setSrc(render(page, 1100).toDataURL('image/jpeg', 0.85)), 60);
    return () => clearTimeout(t);
  }, [key, page]);
  return <div className="scn-res">{src && <img src={src} alt="Kết quả trang scan" />}</div>;
}

/** Kết quả AI đọc: thông tin chính + toàn bộ chữ (chép được); áp quy tắc đặt tên / thư mục */
function DocView({ v, by, suffix, path, canSave, onName, onFolder }: { v: DocRead; by: string; suffix: string; path: string[] | null; canSave: boolean; onName: (x: string) => void; onFolder: () => void }) {
  const toast = useToast();
  const dt = (x: string | null) => (x && /^\d{4}-\d{2}-\d{2}$/.test(x) ? fmtDate(x) : x ?? '');
  const lenh = /lệnh/i.test(v.loai ?? '');
  const hour = lenh ? lenhHour(v.gio_xuat) : null;
  const rawHour = (v.gio_xuat ?? '').trim();
  const hourLabel = hour ? (rawHour && rawHour !== hour ? `${hour} (từ “${rawHour}”)` : hour) : (rawHour ? `Chưa rõ (“${rawHour}”)` : 'Chưa đọc được (để trống)');
  const warns = lenhWarnings(v);
  const rows: [string, string | null][] = lenh
    ? [['Số lệnh', v.lenh_so], ['Hiệu lực', [dt(v.lenh_tu_ngay), dt(v.lenh_den_ngay)].filter(Boolean).join(' → ')],
       ['Giờ xe chạy đầu tiên', hourLabel],
       ['Lái xe 1', v.lai_xe_1], ['Lái xe 2', v.lai_xe_2],
       ['Biển số', v.bien_so], ['Tuyến', [v.tuyen, v.ma_tuyen && `mã ${v.ma_tuyen}`].filter(Boolean).join(' · ')], ['Bến đi', v.ben_di], ['Bến về', v.ben_ve], ['Ngày xuất bến', dt(v.ngay_xuat)]]
    : [['Số', v.so_van_ban], ['Ngày', dt(v.ngay)], ['Biển số', v.bien_so]];
  const nm = docName(v, suffix);
  return (
    <div className="form">
      <p><span className="badge">{v.loai || 'Tài liệu'}</span> <b>{v.tieu_de}</b> <span className="small muted">· đọc bởi {by}</span></p>
      {v.tom_tat && <p className="small">{v.tom_tat}</p>}
      {warns.map((w) => <p key={w} className="small" style={{ color: '#b45309' }} role="alert">⚠ {w}</p>)}
      <dl className="info small">{rows.filter(([, x]) => x).map(([l, x]) => <Fragment key={l}><dt>{l}</dt><dd>{x}</dd></Fragment>)}</dl>
      {v.noi_dung && <label>Toàn bộ chữ đọc được<textarea readOnly rows={8} value={v.noi_dung} /></label>}
      <div className="actions">
        <button type="button" className="btn primary small" onClick={() => onName(nm)}>Đặt tên: “{nm}”</button>
        {path && canSave && <button type="button" className="btn small" onClick={onFolder}>Thư mục: {path.join(' / ')}</button>}
        <button type="button" className="btn small" onClick={() => {
          const t = [v.loai, ...rows.filter(([, x]) => x).map(([l, x]) => `${l}: ${x}`), v.noi_dung ?? ''].filter(Boolean).join('\n');
          void navigator.clipboard.writeText(t).then(() => toast('ok', 'Đã chép nội dung'), () => toast('error', 'Không chép được'));
        }}>Chép nội dung</button>
      </div>
    </div>
  );
}

/** Máy quét trong app: camera toàn màn hình, khung xanh bám mép giấy, Đơn (chụp 1 tấm rồi chỉnh) / Hàng loạt (chụp liên tục) */
function Camera({ mode, onMode, aiMode, onShot, onClose, start }: { mode: string; onMode: (m: string) => void; aiMode: string; onShot: (c: HTMLCanvasElement, auto?: boolean) => void; onClose: (n0: number) => void; start: number }) {
  const toast = useToast();
  const video = useRef<HTMLVideoElement>(null), ov = useRef<HTMLCanvasElement>(null), flash = useRef<HTMLDivElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [count, setCount] = useState(0);
  const grab = useRef<HTMLCanvasElement | null>(null);   // ảnh thu nhỏ của khung ngắm, dùng lại (không tạo canvas 4K mỗi 450 ms)
  const [last, setLast] = useState('');
  const [torch, setTorch] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null);
  // Tự chụp: khung xanh (đã nhận diện được giấy) đứng yên liên tiếp vài nhịp là chụp luôn, không cần bấm nút
  const [autoShot, setAutoShot] = useState(() => { try { return localStorage.getItem('scan.tuChup') !== '0'; } catch { return true; } });
  const [hold, setHold] = useState(0);   // số nhịp khung đã ổn định (0 = chưa nhận diện được)
  const autoRef = useRef(autoShot); autoRef.current = autoShot;
  const shotRef = useRef<((auto?: boolean) => void) | null>(null);
  const holdRef = useRef(0), prevQ = useRef<{ q: Quad; at: number } | null>(null);
  const shotAt = useRef(0);   // lúc chụp gần nhất (nghỉ 1,6 s để không chụp liền 2 tấm cùng tờ giấy)
  const needChange = useRef(false);   // vừa tự chụp: phải đưa tờ giấy ra / đổi tờ khác mới tự chụp tiếp
  const close = useCallback(() => { stream.current?.getTracks().forEach((t) => t.stop()); document.body.style.overflow = ''; onClose(start); }, [onClose, start]);
  useEffect(() => {
    let alive = true, timer = 0;
    document.body.style.overflow = 'hidden';
    if (!navigator.mediaDevices?.getUserMedia) { toast('error', 'Trình duyệt không mở được camera, dùng nút Chọn ảnh có sẵn'); close(); return; }
    void navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false }).then(async (st) => {
      if (!alive) { st.getTracks().forEach((t) => t.stop()); return; }
      stream.current = st;
      const v = video.current!; v.srcObject = st;
      try { await v.play(); } catch { /* tự chạy khi sẵn sàng */ }
      const loop = () => {   // khung xanh bám mép giấy khi đang ngắm
        if (!alive) return;
        const o = ov.current;
        if (v.videoWidth && o) {
          const r = v.getBoundingClientRect(); o.width = r.width; o.height = r.height;
          const g = o.getContext('2d')!; g.clearRect(0, 0, o.width, o.height);
          try {
            const kk = Math.min(1, 480 / Math.max(v.videoWidth, v.videoHeight)), sw = Math.max(1, Math.round(v.videoWidth * kk)), sh = Math.max(1, Math.round(v.videoHeight * kk));
            if (!grab.current || grab.current.width !== sw || grab.current.height !== sh) grab.current = cv(sw, sh);
            const sm = grab.current; sm.getContext('2d')!.drawImage(v, 0, 0, sw, sh);   // vẽ thẳng video đã thu nhỏ
            const dr = detectEx(sm), q = dr.q, k0 = sm.width / v.videoWidth, sc = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
            const ox = (r.width - v.videoWidth * sc) / 2, oy = (r.height - v.videoHeight * sc) / 2;
            const pts = q.map(([x, y]) => [ox + x / k0 * sc, oy + y / k0 * sc]);
            // Tự chụp: khung xanh (đã nhận diện được giấy) đứng yên 3 nhịp liên tiếp → chụp luôn, không cần bấm nút
            const now2 = Date.now(), pv = prevQ.current;
            const same = !!pv && now2 - pv.at < 1200 && Math.max(...q.map(([x, y], i) => Math.hypot(x - pv.q[i]![0], y - pv.q[i]![1]))) < sm.width * 0.03;
            holdRef.current = dr.ok && q.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)) && same ? holdRef.current + 1 : 0;
            if (holdRef.current === 0) needChange.current = false;   // khung đổi / mất khung: cho phép chụp lại
            prevQ.current = { q, at: now2 }; setHold(holdRef.current);
            if (autoRef.current && holdRef.current >= 3 && !needChange.current && now2 - shotAt.current > 1600) {
              shotAt.current = now2; holdRef.current = 0; needChange.current = true;   // chụp xong: phải đổi cảnh mới chụp tấm nữa
              try { navigator.vibrate?.(15); } catch { /* máy không rung */ }
              shotRef.current?.();
            }
            g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x!, y!) : g.moveTo(x!, y!))); g.closePath();
            // dò kém: khung màu cam (chưa chắc mép giấy)
            g.fillStyle = dr.ok ? 'rgba(20,184,166,.18)' : 'rgba(245,158,11,.22)'; g.fill(); g.lineWidth = 3; g.strokeStyle = dr.ok ? '#14b8a6' : '#f59e0b'; g.stroke();
          } catch { /* bỏ khung lần này */ }
        }
        timer = window.setTimeout(loop, 450);
      };
      loop();
    }, (e: Error) => { toast('error', `Không mở được camera: ${e.name === 'NotAllowedError' ? 'bạn chưa cho phép dùng camera' : e.message}. Dùng nút Chọn ảnh có sẵn.`); close(); });
    return () => { alive = false; clearTimeout(timer); stream.current?.getTracks().forEach((t) => t.stop()); document.body.style.overflow = ''; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  function shot(manual = true) {
    const v = video.current; if (!v?.videoWidth) return;
    if (manual) shotAt.current = Date.now();   // bấm tay thì cũng nghỉ 1,6 s trước lần tự chụp kế tiếp
    const f = cv(v.videoWidth, v.videoHeight); f.getContext('2d')!.drawImage(v, 0, 0);
    const fl = flash.current; if (fl) { fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go'); }
    try { navigator.vibrate?.(30); } catch { /* máy không rung */ }
    const c = fit(f, MAX);
    const auto = mode === 'don';
    onShot(c, auto); setCount((x) => x + 1); setLast(fit(c, 120).toDataURL('image/jpeg', 0.7));
    if (!manual) toast('ok', 'Đã tự chụp khi khung nhận diện được tờ giấy');
    if (mode === 'don' && !auto) close();   // Đơn: giữ máy mở để chụp tiếp tài liệu sau (đã tự lưu, dò kém thì vẫn hiện để sửa)
  }
  shotRef.current = () => shot(false);   // gọi từ vòng dò: không tính là bấm tay
  async function toggleTorch() {
    const tr = stream.current?.getVideoTracks()[0]; if (!tr) return;
    try { await tr.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch); } catch { toast('error', 'Máy này không bật được đèn flash từ trình duyệt'); }
  }
  return createPortal(
    <div className="scc">
      <div className="scc-top">
        <button type="button" aria-label="Đóng máy quét" onClick={close}>✕</button><span className="grow" />
        <span className="scc-pill">{aiMode === 'auto' ? '🤖 Tự động' : '✋ Thủ công'}</span>
        <button type="button" className={autoShot ? 'scc-auto on' : 'scc-auto'} aria-pressed={autoShot}
                aria-label={autoShot ? 'Tắt tự chụp khi nhận diện được' : 'Bật tự chụp khi nhận diện được'}
                title="Tự chụp khi khung nhận diện được tờ giấy"
                onClick={() => { const v = !autoShot; setAutoShot(v); try { localStorage.setItem('scan.tuChup', v ? '1' : '0'); } catch { /* không lưu được: bỏ qua */ } holdRef.current = 0; prevQ.current = null; }}>
          ⚡ Tự chụp {autoShot ? 'BẬT' : 'TẮT'}
        </button>
        <button type="button" aria-label="Đèn flash" className={torch ? 'on' : ''} onClick={() => void toggleTorch()}>⚡</button>
      </div>
      <div className="scc-view"><video ref={video} playsInline muted autoPlay /><canvas ref={ov} className="scc-ov" /><div ref={flash} className="scc-flash" /></div>
      <div className="scc-modes">{([['don', 'Đơn'], ['loat', 'Hàng loạt']] as const).map(([k, l]) => <button key={k} type="button" className={mode === k ? 'on' : ''} onClick={() => onMode(k)}>{l}</button>)}</div>
      {autoShot && <div className="scc-hint" role="status" aria-live="polite">
        {hold >= 3 ? '📸 Đang chụp…' : hold > 0 ? 'Giữ yên, sắp tự chụp…' : 'Đưa tờ giấy vào khung — nhận diện được là tự chụp'}
      </div>}
      <div className="scc-bot">
        <button type="button" className="scc-side" onClick={() => fileIn.current?.click()}><span aria-hidden="true">🖼</span><small>Nhập ảnh</small></button>
        <input ref={fileIn} type="file" accept="image/*" multiple hidden onChange={async (e) => {
          const fs = [...(e.target.files ?? [])]; e.target.value = '';
          for (const f of fs) { try { const c = await loadImage(f); onShot(c); setCount((x) => x + 1); setLast(fit(c, 120).toDataURL('image/jpeg', 0.7)); } catch { /* bỏ ảnh lỗi */ } }
          if (mode === 'don' && fs.length) close();
        }} />
        <button type="button" className="scc-shut" aria-label="Chụp" onClick={() => shot()} />
        <button type="button" className="scc-side" style={{ visibility: count ? 'visible' : 'hidden' }} onClick={close}>
          <span className="scc-th">{last && <img src={last} alt="" />}<b>{count}</b></span><small>Xong</small>
        </button>
      </div>
    </div>, document.body);
}
