// Bộ phận giấy tờ dùng chung (xe, lái xe, nhân viên…): ô nhập theo loại giấy, chọn ảnh + AI đọc,
// dòng giấy tờ (xem / sửa / thêm bản mới), giấy cũ, trạng thái hạn.
import { useRef, useState, type ReactNode } from 'react';
import { docTypeOf, type DocTypeDef, type OwnerKind } from '../lib/docTypes';
import { FilePreviews, FilesViewButton } from './FilePreview';
import { fileHashes, loadStoredFiles, prepareFile, readByAI, uploadFiles, type FieldValue, type PreparedFile } from '../lib/documents';
import { errMsg, rpc } from '../lib/supabase';
import { useToast } from '../lib/toast';

export interface Doc {
  id: string; vehicle_id: string | null; staff_id: string | null; doc_type: string; doc_no: string | null; issuer: string | null;
  issued_on: string | null; valid_from: string | null; expires_on: string | null; data: Record<string, FieldValue>;
  files: string[]; note: string | null; is_current: boolean; created_at: string;
}
export const DOC_COLS = 'id, vehicle_id, staff_id, doc_type, doc_no, issuer, issued_on, valid_from, expires_on, data, files, note, is_current, created_at';

export const SHORT: Record<string, string> = {
  dang_ky: 'Đăng ký', kiem_dinh: 'Kiểm định', bh_tnds: 'BH TNDS', bh_vat_chat: 'BH vật chất', bh_hanh_khach: 'BH hành khách',
  phu_hieu: 'Phù hiệu', hop_dong_thue: 'HĐ thuê', cai_tao: 'Cải tạo', binh_chua_chay: 'Bình chữa cháy', bua_thoat_hiem: 'Búa thoát hiểm',
  cccd: 'CCCD', gplx: 'GPLX', kham_suc_khoe: 'Khám sức khỏe', tap_huan: 'Tập huấn', hop_dong_ld: 'HĐ lao động',
};

// Ngày theo giờ Việt Nam
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
export const fmtDate = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—');
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/* ------------------------------------------------------------------ Trạng thái hạn */

export type DocState = 'thieu' | 'het_han' | 'sap_het' | 'con_han' | 'co';
export function docState(def: DocTypeDef, doc: Doc | undefined, warnDays: number, required = def.required): { state: DocState; text: string } {
  if (!doc) return { state: 'thieu', text: required ? 'Chưa có' : 'Chưa có (không bắt buộc)' };
  if (!doc.expires_on) return { state: 'co', text: def.hasExpiry ? 'Chưa nhập ngày hết hạn' : 'Đã có' };
  const left = daysBetween(today(), doc.expires_on);
  if (left < 0) return { state: 'het_han', text: `Hết hạn ${fmtDate(doc.expires_on)}` };
  if (left <= warnDays) return { state: 'sap_het', text: `Sắp hết hạn ${fmtDate(doc.expires_on)} (còn ${left} ngày)` };
  return { state: 'con_han', text: `Còn hạn đến ${fmtDate(doc.expires_on)}` };
}

/* ------------------------------------------------------------------ Giá trị ô nhập */

export type Values = Record<string, string>;
const CORE: Record<string, keyof Pick<Doc, 'doc_no' | 'issuer' | 'issued_on' | 'valid_from' | 'expires_on'>> = {
  so_giay: 'doc_no', noi_cap: 'issuer', ngay_cap: 'issued_on', hieu_luc_tu: 'valid_from', het_han: 'expires_on',
};

export function valuesFromAi(def: DocTypeDef, fields: Record<string, FieldValue>): Values {
  const v: Values = {};
  for (const x of def.fields) v[x.key] = fields[x.key] == null ? '' : String(fields[x.key]);
  return v;
}
export function valuesFromDoc(def: DocTypeDef, d: Doc): Values {
  const v: Values = {};
  for (const x of def.fields) {
    const raw = CORE[x.key] ? d[CORE[x.key]] : d.data?.[x.key];
    v[x.key] = raw == null ? '' : String(raw);
  }
  return v;
}
export function toRpc(def: DocTypeDef, v: Values) {
  const data: Record<string, FieldValue> = {};
  for (const x of def.fields) {
    if (CORE[x.key]) continue;
    const s = (v[x.key] ?? '').trim();
    data[x.key] = s === '' ? null : x.kind === 'int' || x.kind === 'money' ? Number(s.replace(/[^0-9]/g, '')) : s;
  }
  const g = (k: string) => (v[k] ?? '').trim() || null;
  // Số CCCD: bỏ dấu cách / chấm AI hay đọc kèm ("079 123 456 789") – database chỉ nhận 12 chữ số liền
  const no = def.code === 'cccd' ? (g('so_giay')?.replace(/[\s.\-]/g, '') || null) : g('so_giay');
  return { p_doc_no: no, p_issuer: g('noi_cap'), p_issued_on: g('ngay_cap'), p_valid_from: g('hieu_luc_tu'),
           p_expires_on: g('het_han'), p_data: data };
}

/** ai: giá trị vừa do AI đọc – ô AI không đọc được tô vàng để nhập tay bổ sung */
export function DocFields({ def, values, onChange, ai }: { def: DocTypeDef; values: Values; onChange: (v: Values) => void; ai?: boolean }) {
  const short = SHORT[def.code] ?? def.name;
  return (
    <div className="grid2">
      {def.fields.map((x) => (
        <label key={x.key} className={ai && !(values[x.key] ?? '').trim() ? 'nsx-miss' : undefined}>{x.label}
          {ai && !(values[x.key] ?? '').trim() && <span className="nsx-miss-hint">AI chưa đọc được – nhập tay</span>}
          <input aria-label={`${short}: ${x.label}`} value={values[x.key] ?? ''}
                 type={x.kind === 'date' ? 'date' : x.kind === 'text' ? 'text' : 'number'}
                 inputMode={x.kind === 'int' || x.kind === 'money' ? 'numeric' : undefined}
                 onChange={(e) => onChange({ ...values, [x.key]: e.target.value })} />
          {x.kind === 'money' && values[x.key] && <span className="muted small">{Number(values[x.key]).toLocaleString('vi-VN')} đ</span>}
        </label>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ Chọn ảnh + AI đọc */

export interface Scanned { files: PreparedFile[]; values: Values; aiNote: string; warnings: string[] }

/** Giấy 1 mặt: 1 ô chọn (tối đa 4 ảnh/PDF). Giấy nhiều mặt (CCCD, GPLX): mỗi mặt 1 ô, đủ mặt thì AI tự đọc. */
export function Scanner({ def, onScanned }: { def: DocTypeDef; onScanned: (s: Scanned) => void }) {
  const [busy, setBusy] = useState<{ on: boolean; sec: number }>({ on: false, sec: 0 });
  const [sides, setSides] = useState<(PreparedFile | null)[]>(() => (def.sides ?? []).map(() => null));
  // Giữ bản mới nhất ngoài state: chọn 2 mặt liên tiếp thật nhanh vẫn không mất mặt trước
  const sidesRef = useRef(sides);
  const [last, setLast] = useState<PreparedFile[]>([]);   // ảnh vừa đọc: để bấm "Đọc lại"
  const short = SHORT[def.code] ?? def.name;

  async function read(files: PreparedFile[]) {
    setLast(files);
    const t0 = Date.now();
    setBusy({ on: true, sec: 0 });
    const tick = setInterval(() => setBusy({ on: true, sec: Math.round((Date.now() - t0) / 1000) }), 1000);
    try {
      const r = await readByAI(def.code, files);
      onScanned({ files, values: valuesFromAi(def, r.fields), warnings: r.warnings,
                  aiNote: `AI đã đọc xong (${((Date.now() - t0) / 1000).toFixed(1)} giây). Kiểm tra lại trước khi lưu.` });
    } catch (e) {
      onScanned({ files, values: valuesFromAi(def, {}), warnings: [], aiNote: errMsg(e) });
    } finally {
      clearInterval(tick);
      setBusy({ on: false, sec: 0 });
    }
  }

  async function pickMany(list: FileList | null) {
    if (!list || list.length === 0) return;
    try {
      await read(await Promise.all(Array.from(list).slice(0, 4).map(prepareFile)));
    } catch (e) {
      onScanned({ files: [], values: valuesFromAi(def, {}), warnings: [], aiNote: errMsg(e) });
    }
  }

  async function pickSide(i: number, list: FileList | null) {
    const file = list?.[0];
    if (!file) return;
    try {
      const prepared = await prepareFile(file);
      const next = sidesRef.current.map((x, k) => (k === i ? prepared : x));
      sidesRef.current = next;
      setSides(next);
      if (next.every(Boolean)) await read(next as PreparedFile[]);
    } catch (e) {
      onScanned({ files: [], values: valuesFromAi(def, {}), warnings: [], aiNote: errMsg(e) });
    }
  }

  if (busy.on) return <p className="upload">AI đang đọc… {busy.sec} giây</p>;
  const again = last.length > 0 && (
    <button type="button" className="btn small" aria-label={`Đọc lại ${short}`} onClick={() => void read(last)}>Đọc lại</button>
  );

  if (def.sides) {
    const chosen = sides.filter(Boolean) as PreparedFile[];
    return (
      <div className="sides">
        {def.sides.map((side, i) => (
          <label key={side} className={sides[i] ? 'upload done' : 'upload'}>
            <span>{sides[i] ? `✓ Đã chọn ${side.toLowerCase()} – chạm để chọn lại` : `Chụp / tải ${side.toLowerCase()} ${def.name}`}</span>
            <input type="file" accept="image/*" aria-label={`Tải ảnh ${short} – ${side}`}
                   onChange={(e) => { void pickSide(i, e.target.files); e.target.value = ''; }} />
          </label>
        ))}
        {chosen.length > 0 && chosen.length < def.sides.length && (
          <button type="button" className="btn small" onClick={() => void read(chosen)}>Đọc với {chosen.length} mặt đã chọn</button>
        )}
        {again}
      </div>
    );
  }

  return (
    <div className="sides">
      <label className="upload">
        <span>{`Chụp / tải ảnh ${def.name} (tối đa 4 ảnh hoặc PDF)`}</span>
        <input type="file" accept="image/*,application/pdf" multiple aria-label={`Tải ảnh ${short}`}
               onChange={(e) => { void pickMany(e.target.files); e.target.value = ''; }} />
      </label>
      {again}
    </div>
  );
}

/* ------------------------------------------------------------------ Xem tệp */

export function FilesButton({ files }: { files: string[] }) {
  return <FilesViewButton files={files} />;
}

/* ------------------------------------------------------------------ Một dòng giấy tờ của 1 chủ */

export interface DocOwner { kind: OwnerKind; id: string; label: string }
const ADD_RPC: Partial<Record<OwnerKind, { fn: string; idParam: string }>> = {
  xe: { fn: 'add_vehicle_document', idParam: 'p_vehicle_id' },
  nhan_su: { fn: 'add_staff_document', idParam: 'p_staff_id' },
};

export function DocRow(props: {
  def: DocTypeDef; doc?: Doc; tenantId: string; owner: DocOwner; warnDays: number; canEdit: boolean; required?: boolean; extraFiles?: string[];
  reload: () => Promise<void>; check?: (values: Values) => ReactNode;
  /** Ngày hết hạn theo Lý lịch hành nghề (khám sức khỏe / tập huấn); undefined = lý lịch không có */
  recordExp?: string | null;
  /** Nút ✕ đỏ bỏ ảnh vừa chọn để chọn ảnh khác */
  clearable?: boolean;
  /** Giấy đã hết hạn: không sửa đè, chỉ cập nhật bằng giấy mới (giấy cũ chuyển vào mục giấy cũ) */
  lockExpired?: boolean;
}) {
  const { def, doc, tenantId, owner, warnDays, canEdit, reload, check, recordExp } = props;
  const toast = useToast();
  const [mode, setMode] = useState<'view' | 'add' | 'edit'>('view');
  const [scanned, setScanned] = useState<Scanned | null>(null);
  const [values, setValues] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(() => crypto.randomUUID());
  const st0 = docState(def, doc, warnDays, props.required ?? def.required);
  // Có trong lý lịch: lấy ngày hết hạn xa nhất của 2 nguồn
  const useRec = recordExp !== undefined && (!doc || (!!doc.expires_on && !!recordExp && recordExp > doc.expires_on));
  const st = useRec ? (() => { const r = docState(def, { ...(doc ?? {}), expires_on: recordExp ?? null } as Doc, warnDays, true);
    return { ...r, text: `${r.text} (theo Lý lịch hành nghề)` }; })() : st0;
  const short = SHORT[def.code] ?? def.name;
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [scanKey, setScanKey] = useState(0);
  const expired = !!props.lockExpired && !!doc?.expires_on && doc.expires_on < today();

  /** AI đọc lại ảnh đã lưu của giấy hiện tại, điền vào ô (chưa lưu – kiểm tra rồi bấm Lưu) */
  async function rereadSaved() {
    // Chưa có giấy ở mục Giấy tờ, chỉ có ảnh trong Lý lịch hành nghề (vd giấy tập huấn chuyển từ app cũ): AI đọc ảnh đó, lưu thành giấy mới
    if ((!doc || doc.files.length === 0) && props.extraFiles?.length) {
      setMode('add');
      setValues(valuesFromAi(def, {}));
      setScanned(null);
      const t0 = Date.now();
      setAiNote('AI đang đọc lại ảnh đã lưu…');
      try {
        const files = (await loadStoredFiles(props.extraFiles)).slice(0, 4);
        const r = await readByAI(def.code, files);
        const v = valuesFromAi(def, r.fields);
        setValues(v);
        setScanned({ files, values: v, aiNote: `AI đã đọc lại (${((Date.now() - t0) / 1000).toFixed(1)} giây). Kiểm tra rồi bấm "Lưu giấy tờ"`, warnings: r.warnings });
        setAiNote(null);
      } catch (e) {
        setAiNote(errMsg(e));
      }
      return;
    }
    if (!doc || doc.files.length === 0) return;
    const base = mode === 'edit' ? values : valuesFromDoc(def, doc);
    setValues(base);
    setMode('edit');
    const t0 = Date.now();
    setAiNote('AI đang đọc lại ảnh đã lưu…');
    try {
      const r = await readByAI(def.code, await loadStoredFiles(doc.files));
      const next = { ...base };
      for (const [k, v] of Object.entries(valuesFromAi(def, r.fields))) if (v) next[k] = v;
      setValues(next);
      setAiNote(`AI đã đọc lại (${((Date.now() - t0) / 1000).toFixed(1)} giây)${r.warnings.length ? ` · ${r.warnings.join('; ')}` : ''}. Kiểm tra rồi bấm "Lưu giấy tờ".`);
    } catch (e) {
      setAiNote(errMsg(e));
    }
  }

  /** Bản mới / tải ảnh cho giấy đang có: giữ sẵn thông tin đang có, AI đọc được ô nào thì thay ô đó (ô AI không đọc được không bị xóa trắng).
   *  Giấy đã hết hạn (cập nhật giấy mới): không giữ ngày cấp / hiệu lực / hết hạn của giấy cũ. */
  function carry(): Values {
    const v = valuesFromAi(def, {});
    if (!doc) return v;
    const old = valuesFromDoc(def, doc);
    for (const k of Object.keys(old)) if (old[k] && !(expired && ['ngay_cap', 'hieu_luc_tu', 'het_han'].includes(k))) v[k] = old[k];
    return v;
  }

  async function saveNew() {
    if (!scanned || scanned.files.length === 0) return toast('error', 'Hãy tải lên ảnh giấy tờ');
    setBusy(true);
    try {
      const paths = await uploadFiles(tenantId, owner.kind, owner.id, owner.label, def.code, scanned.files);
      const r = ADD_RPC[owner.kind];
      if (!r) throw new Error('Loại giấy tờ này lưu ở Cấu hình công ty');
      await rpc(r.fn, { [r.idParam]: owner.id, p_doc_type: def.code, ...toRpc(def, values), p_files: paths, p_note: null, p_request_id: reqId,
                        p_file_hashes: await fileHashes(scanned.files) });
      toast('ok', `Đã lưu ${def.name}`);
      setMode('view');
      setScanned(null);
      setReqId(crypto.randomUUID());
      await reload();
      window.dispatchEvent(new Event('tms-hs-doi'));   // giấy xe tự lưu vào 03. Phương tiện theo số xe (chờ ~20 giây gom)
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    if (!doc) return;
    setBusy(true);
    try {
      const r = toRpc(def, values);
      await rpc('update_document', { p_id: doc.id, p_doc_no: r.p_doc_no, p_issuer: r.p_issuer, p_issued_on: r.p_issued_on,
                                     p_valid_from: r.p_valid_from, p_expires_on: r.p_expires_on, p_data: r.p_data, p_note: doc.note });
      toast('ok', `Đã sửa ${def.name}`);
      setMode('view');
      await reload();
      window.dispatchEvent(new Event('tms-hs-doi'));   // giấy đổi: bản trong 03. Phương tiện được thay đúng chỗ
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="item">
      <div className="item-head">
        <div>
          <b>{def.name}</b>
          <div className={`small state-${st.state}`}>{st.text}{doc?.doc_no ? ` · Số ${doc.doc_no}` : ''}{doc?.issuer ? ` · ${doc.issuer}` : ''}</div>
        </div>
        <div className="actions">
          {canEdit && mode === 'view' && (
            <>
              {doc && !expired && <button className="btn small" aria-label={`Sửa ${short}`} onClick={() => { setAiNote(null); setValues(valuesFromDoc(def, doc)); setMode('edit'); }}>Sửa</button>}
              {((doc && doc.files.length > 0) || (!doc?.files.length && !!props.extraFiles?.length)) && (
                <button className="btn small" aria-label={`Đọc lại ${short}`} onClick={() => void rereadSaved()}>Đọc lại</button>
              )}
              <button className="btn small" aria-label={`Thêm ${short}`} onClick={() => { setScanned(null); setValues(carry()); setMode('add'); }}>
                {expired ? 'Cập nhật giấy mới' : doc && !doc.files.length && !props.extraFiles?.length ? 'Tải ảnh' : doc ? 'Thêm bản mới' : 'Thêm'}
              </button>
            </>
          )}
        </div>
      </div>
      {/* ảnh giấy tờ hiện sẵn, bấm vào xem lớn ngay trong app */}
      {/* ảnh của giấy; giấy chưa có ảnh thì mới lấy ảnh ở dòng lý lịch (không hiện 2 lần cùng 1 giấy) */}
      {((doc?.files.length ?? 0) > 0 || !!props.extraFiles?.length) && <FilePreviews files={doc?.files.length ? doc.files : props.extraFiles ?? []} />}
      {mode !== 'view' && (
        <div className="sub">
          {mode === 'add' && (
            <>
              {expired && <p className="nsx-expired">Giấy đang dùng đã hết hạn {fmtDate(doc!.expires_on!)}. Tải ảnh giấy mới; lưu xong giấy cũ tự chuyển vào mục giấy cũ.</p>}
              <Scanner key={scanKey} def={def} onScanned={(s) => {
                if (s.files.length === 0) return toast('error', s.aiNote);
                setScanned(s);
                setValues((cur) => {
                  const next = { ...cur };
                  for (const [k, v] of Object.entries(s.values)) if (v) next[k] = v;
                  return next;
                });
              }} />
              {scanned && <p className="muted small nsx-scanline">{scanned.aiNote} · {scanned.files.length} tệp
                {props.clearable && <button type="button" className="nsx-x" aria-label={`Chọn lại ảnh ${short}`} title="Bỏ ảnh này, chọn ảnh khác"
                  onClick={() => { setScanned(null); setValues(valuesFromAi(def, {})); setScanKey((k) => k + 1); }}>✕</button>}</p>}
              {scanned && <FilePreviews blobs={scanned.files.map((f) => f.blob)} />}
              {scanned && scanned.warnings.length > 0 && <ul className="warn small">{scanned.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
            </>
          )}
          {mode === 'edit' && doc && <FilePreviews files={doc.files} />}
          {aiNote && <p className="muted small">{aiNote}</p>}
          {mode === 'edit' && doc && doc.files.length > 0 && (
            <button type="button" className="btn small" onClick={() => void rereadSaved()}>AI đọc lại ảnh đã lưu</button>
          )}
          <DocFields def={def} values={values} onChange={setValues} ai={mode === 'add' && !!scanned} />
          {check?.(values)}
          <div className="actions">
            <button type="button" className="btn small primary" disabled={busy || (mode === 'add' && !scanned)}
                    onClick={() => void (mode === 'add' ? saveNew() : saveEdit())}>{busy ? 'Đang lưu…' : 'Lưu giấy tờ'}</button>
            <button type="button" className="btn small link" onClick={() => setMode('view')}>Hủy</button>
          </div>
        </div>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ Giấy cũ */

/** Số giấy chuẩn hóa để so trùng (như app.paper_no trên máy chủ): số ghi riêng, chưa có thì lấy "số …" trong nội dung */
export function paperNo(no: string | null | undefined, title?: string | null): string {
  const raw = (no ?? '').trim() || (/s[ốo]\s*:?\s*([0-9A-Za-z/.\-]+)/i.exec(title ?? '')?.[1] ?? '');
  return raw.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}
/** Bản giấy cũ trùng 1 bản khác cùng loại (cùng số + hạn, hoặc cùng ngày cấp + hạn) – như máy chủ kiểm khi xóa */
export function isDupDoc(d: Doc, all: Doc[]): boolean {
  if (d.is_current) return false;
  const no = paperNo(d.doc_no);
  return all.some((x) => x.id !== d.id && x.doc_type === d.doc_type && x.staff_id === d.staff_id && x.vehicle_id === d.vehicle_id
    && ((!!no && paperNo(x.doc_no) === no && x.expires_on === d.expires_on)
      || (!d.files.length && x.files.length > 0 && x.expires_on === d.expires_on)
      || (x.issued_on === d.issued_on && x.expires_on === d.expires_on && (!no || !paperNo(x.doc_no) || paperNo(x.doc_no) === no))));
}

/** Xóa hẳn bản trùng (máy chủ chỉ cho xóa khi còn bản trùng khác), có hỏi lại tại chỗ */
export function DeleteDupButton({ kind, id, label, onDone }: { kind: 'ly_lich' | 'giay_to'; id: string; label: string; onDone: () => void | Promise<void> }) {
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!ask) return <button type="button" className="btn small link danger-text" onClick={() => setAsk(true)}>Xóa bản trùng</button>;
  return (
    <span className="inline-form">
      <span className="small">Xóa hẳn {label}?</span>
      <button type="button" className="btn small danger" disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          await rpc('delete_duplicate_paper', { p_kind: kind, p_id: id });
          toast('ok', `Đã xóa ${label}`);
          setAsk(false);
          await onDone();
          window.dispatchEvent(new Event('tms-hs-doi'));   // như profileChanged(): hồ sơ đã lưu tự cập nhật
        } catch (e) { toast('error', errMsg(e)); } finally { setBusy(false); }
      }}>Xóa hẳn</button>
      <button type="button" className="btn small link" onClick={() => setAsk(false)}>Thôi</button>
    </span>
  );
}

export function OldDocs({ docs, canDelete, onDeleted }: { docs: Doc[]; canDelete?: boolean; onDeleted?: () => void | Promise<void> }) {
  const [show, setShow] = useState(false);
  const old = docs.filter((d) => !d.is_current).sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (old.length === 0) return null;
  return (
    <>
      <button className="btn small link" onClick={() => setShow(!show)}>{show ? 'Ẩn giấy cũ' : `Hiện giấy cũ (${old.length})`}</button>
      {show && (
        <ul className="list small">
          {old.map((d) => (
            <li key={d.id} className="muted">
              {docTypeOf(d.doc_type)?.name ?? d.doc_type} · {d.doc_no ?? 'không số'} · {d.expires_on ? `hết hạn ${fmtDate(d.expires_on)}` : 'không thời hạn'}
              {d.files.length ? <FilesButton files={d.files} /> : <> · không có tệp</>}
              {canDelete && onDeleted && isDupDoc(d, docs) && <DeleteDupButton kind="giay_to" id={d.id} label={`bản trùng ${docTypeOf(d.doc_type)?.name ?? d.doc_type}`} onDone={onDeleted} />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
