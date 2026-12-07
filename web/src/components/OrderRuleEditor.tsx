// Cấu hình: quy tắc số lệnh vận chuyển theo từng nhà xe.
// Cách 1: tick các thành phần (giờ, ngày, số cuối biển xe, số thứ tự) → mẫu được ghép tự động.
// Cách 2: gõ mẫu trực tiếp với các biến {gio} {hh} {ngay} {ngay6} {bien1}…{bien9} {stt} {hau_to}.
// Máy chủ kiểm tra lại khi lưu (save_order_rule); lệnh đã cấp giữ nguyên số.
import { useEffect, useState } from 'react';
import { errMsg, rpc, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';

type Che = 'chon' | 'mau';
type Gio = '' | 'hhmm' | 'hh';
interface Chon { gio: Gio; ngay: '8' | '6' | 'ymd' | ''; bien: number; stt: boolean }

const MAC_DINH: Chon = { gio: 'hhmm', ngay: '8', bien: 3, stt: false };
const MAU_MAC_DINH = '{gio}-{ngay}-{bien3}/LVC-{hau_to}';
const BIEN_OK = /^[A-Za-z0-9 _./{}-]+$/;
const TOKEN = /\{(gio|hh|ngay|ngay6|yymmdd|stt|hau_to|bien[1-9])\}/g;
const DOI_TUONG = /\{(gio|hh|ngay|ngay6|yymmdd|stt|bien[1-9])\}/;

/** Ghép mẫu từ các ô tick (cách 1). Luôn kết thúc bằng /LVC-{hau_to}. Trả null nếu không tick gì. */
export function mauTuTick(c: Chon): string | null {
  const parts: string[] = [];
  if (c.gio === 'hhmm') parts.push('{gio}');
  if (c.gio === 'hh') parts.push('{hh}');
  if (c.ngay === '8') parts.push('{ngay}');
  if (c.ngay === '6') parts.push('{ngay6}');
  if (c.ngay === 'ymd') parts.push('{yymmdd}');
  if (c.bien > 0) parts.push(`{bien${c.bien}}`);
  if (c.stt) parts.push('{stt}');
  return parts.length ? `${parts.join('-')}/LVC-{hau_to}` : null;
}

/** Kiểm tra mẫu ở máy (báo lỗi ngay khi gõ). Máy chủ vẫn kiểm tra lại khi lưu. */
export function loiMau(tpl: string | null): string | null {
  if (!tpl || tpl.trim() === '') return 'Mẫu trống';
  if (tpl.length > 80) return 'Mẫu quá dài (tối đa 80 ký tự)';
  if (!BIEN_OK.test(tpl)) return 'Chỉ dùng chữ, số, khoảng trắng và - _ / .';
  if (/[{}]/.test(tpl.replace(TOKEN, ''))) return 'Biến không đúng: dùng {gio} {hh} {yymmdd} {ngay} {ngay6} {bien1}…{bien9} {stt} {hau_to}';
  if (!DOI_TUONG.test(tpl)) return 'Mẫu phải có ít nhất một biến đổi theo chuyến, ví dụ {gio}, {yymmdd} hoặc {stt}';
  return null;
}

/** Xem trước số lệnh với giá trị mẫu: giờ 07:00, ngày 21/11/2026, biển 0123456789, số thứ tự 001. */
export function xemTruoc(tpl: string, suffix: string): string {
  const thay: [string, string][] = [['{gio}', '0700'], ['{hh}', '07'], ['{ngay}', '21112026'], ['{ngay6}', '211126'], ['{yymmdd}', '261121'],
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): [string, string] => [`{bien${n}}`, '0123456789'.slice(-n)]),
    ['{stt}', '001'], ['{hau_to}', suffix || 'TGTP']];
  return thay.reduce((v, [tok, val]) => v.split(tok).join(val), tpl).replace(/-+(\/|$)/g, '$1');
}

export function OrderRuleEditor() {
  const toast = useToast();
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [che, setChe] = useState<Che>('chon');
  const [chon, setChon] = useState<Chon>(MAC_DINH);
  const [mau, setMau] = useState(MAU_MAC_DINH);
  const [suffix, setSuffix] = useState('');

  useEffect(() => {
    void supabase.from('tenant_settings').select('key, value')
      .in('key', ['lenh.che_do', 'lenh.chon', 'lenh.mau', 'lenh.hau_to']).then(({ data }) => {
        const m = new Map(((data ?? []) as { key: string; value: unknown }[]).map((x) => [x.key, x.value]));
        const cd = m.get('lenh.che_do');
        if (cd === 'mau' || cd === 'chon') setChe(cd);
        const c = m.get('lenh.chon') as { gio?: unknown; ngay?: unknown; bien?: unknown; stt?: unknown } | undefined;
        if (c && typeof c === 'object') {
          // gio cũ là true/false → hhmm/''
          const g = c.gio === true || c.gio === 'hhmm' ? 'hhmm' : c.gio === 'hh' ? 'hh' : '';
          setChon({ gio: g, ngay: c.ngay === '8' || c.ngay === '6' || c.ngay === 'ymd' ? c.ngay : '', bien: Number(c.bien) || 0, stt: !!c.stt });
        }
        if (typeof m.get('lenh.mau') === 'string') setMau(m.get('lenh.mau') as string);
        if (typeof m.get('lenh.hau_to') === 'string') setSuffix(m.get('lenh.hau_to') as string);
        setLoaded(true);
      });
  }, []);

  const tpl = che === 'chon' ? mauTuTick(chon) : mau.trim();
  const err = loiMau(tpl);
  const preview = tpl && !err ? xemTruoc(tpl, suffix) : '—';

  async function save() {
    if (err || !tpl) return toast('error', err ?? 'Mẫu trống');
    setBusy(true);
    try {
      const sample = await rpc<string>('save_order_rule', { p_che_do: che, p_chon: chon, p_mau: mau });
      setMau(tpl);
      toast('ok', `Đã lưu quy tắc số lệnh, ví dụ: ${sample}`);
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card form">
      <h2>Quy tắc số lệnh</h2>
      <p className="muted small">Chọn cách 1 (tick các thành phần) hoặc cách 2 (gõ mẫu). Lệnh đã cấp giữ nguyên số; quy tắc mới áp dụng cho lệnh cấp sau này.</p>
      <div role="radiogroup" aria-label="Cách đặt số lệnh" className="chips">
        <label className="check"><input type="radio" name="kieu-so-lenh" checked={che === 'chon'} disabled={!loaded} onChange={() => setChe('chon')} /> Cách 1: tick thành phần</label>
        <label className="check"><input type="radio" name="kieu-so-lenh" checked={che === 'mau'} disabled={!loaded} onChange={() => setChe('mau')} /> Cách 2: gõ mẫu</label>
      </div>
      {che === 'chon' ? (
        <>
          <label>Giờ xuất bến
            <select value={chon.gio} onChange={(e) => setChon({ ...chon, gio: e.target.value as Gio })}>
              <option value="hhmm">Giờ HHMM (vd 0700)</option>
              <option value="hh">Giờ HH (vd 07)</option>
              <option value="">Không lấy giờ</option>
            </select>
          </label>
          <label>Ngày chạy
            <select value={chon.ngay} onChange={(e) => setChon({ ...chon, ngay: e.target.value as Chon['ngay'] })}>
              <option value="8">Ngày 8 số (DDMMYYYY)</option>
              <option value="6">Ngày 6 số (DDMMYY)</option>
              <option value="ymd">Ngày 6 số năm đầu (YYMMDD)</option>
              <option value="">Không có ngày</option>
            </select>
          </label>
          <label>Số cuối của biển xe
            <select value={chon.bien} onChange={(e) => setChon({ ...chon, bien: Number(e.target.value) })}>
              <option value={0}>Không lấy biển xe</option>
              {[2, 3, 4].map((n) => <option key={n} value={n}>{n} số cuối</option>)}
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={chon.stt} onChange={(e) => setChon({ ...chon, stt: e.target.checked })} /> Số thứ tự trong ngày (001, 002…)</label>
          <p className="small muted">Cách 1 luôn kết thúc bằng /LVC- và hậu tố công ty.</p>
        </>
      ) : (
        <>
          <label>Mẫu số lệnh
            <input value={mau} disabled={!loaded} onChange={(e) => setMau(e.target.value)} placeholder={MAU_MAC_DINH}
                   autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          </label>
          <p className="small muted">Biến: {'{gio}'} giờ HHMM · {'{hh}'} giờ HH · {'{ngay}'} ngày 8 số · {'{ngay6}'} ngày 6 số (DDMMYY) · {'{yymmdd}'} ngày 6 số năm đầu (YYMMDD) · {'{bien1}'}…{'{bien9}'} số cuối biển xe · {'{stt}'} số thứ tự trong ngày · {'{hau_to}'} hậu tố công ty. Chữ và số khác giữ nguyên.</p>
        </>
      )}
      <p className="small">Xem trước: <b>{preview}</b></p>
      {err && <p className="small state-sap_het" role="alert">{err}</p>}
      <div className="actions">
        <button className="btn primary" disabled={busy || !loaded || !!err} onClick={() => void save()}>Lưu quy tắc số lệnh</button>
      </div>
    </section>
  );
}
