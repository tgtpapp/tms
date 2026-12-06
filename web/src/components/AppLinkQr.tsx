// Cấu hình: mã QR mở app. Mỗi nhà xe tự gõ địa chỉ app của mình (lưu theo nhà xe, không cố định);
// để trống thì dùng địa chỉ đang mở. Mã QR in / dán ở quầy để nhân viên quét mở và cài app.
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { errMsg, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';

const KEY = 'app.dia_chi';

/** Chuẩn hóa địa chỉ nhà xe gõ: thêm https:// nếu thiếu, bỏ dấu / cuối. Trả null nếu không phải địa chỉ web hợp lệ. */
export function normalizeAppUrl(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export function AppLinkQr() {
  const toast = useToast();
  const fallback = window.location.origin;
  const [saved, setSaved] = useState('');        // địa chỉ đã lưu cho nhà xe ('' = dùng địa chỉ đang mở)
  const [text, setText] = useState('');          // ô nhập
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [img, setImg] = useState('');

  useEffect(() => {
    void supabase.from('tenant_settings').select('value').eq('key', KEY).maybeSingle().then(({ data }) => {
      const v = typeof data?.value === 'string' ? data.value : '';
      setSaved(v);
      setText(v);
      setLoaded(true);
    });
  }, []);

  // Địa chỉ đang dùng để tạo QR: ô trống = địa chỉ đang mở; ô sai = null (không tạo QR)
  const target: string | null = text.trim() === '' ? fallback : normalizeAppUrl(text);
  const value: string | null = text.trim() === '' ? '' : normalizeAppUrl(text);   // giá trị sẽ lưu

  useEffect(() => {
    if (!target) { setImg(''); return; }
    void QRCode.toDataURL(target, { margin: 2, width: 600, errorCorrectionLevel: 'M' }).then(setImg);
  }, [target]);

  async function save() {
    if (value === null) return toast('error', 'Địa chỉ app chưa đúng, ví dụ: thinhphat.pages.dev');
    setBusy(true);
    try {
      const { error } = await supabase.from('tenant_settings').upsert([{ key: KEY, value }], { onConflict: 'tenant_id,key' });
      if (error) throw new Error(error.message);
      setSaved(value);
      setText(value);
      toast('ok', value ? 'Đã lưu địa chỉ app của nhà xe' : 'Đã bỏ địa chỉ riêng, dùng địa chỉ đang mở');
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const dirty = loaded && value !== saved;

  return (
    <section className="card form">
      <h2>Mã QR mở app</h2>
      <label>Địa chỉ app của nhà xe
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={fallback} disabled={!loaded}
               inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      </label>
      <p className="small muted">Gõ địa chỉ app của nhà xe, ví dụ thinhphat.pages.dev. Để trống thì dùng địa chỉ đang mở ({fallback}).</p>
      {value === null && <p className="small state-sap_het" role="alert">Địa chỉ chưa đúng, ví dụ: thinhphat.pages.dev</p>}
      {img && <img src={img} alt={`Mã QR mở ${target}`} width={220} height={220} style={{ alignSelf: 'flex-start' }} />}
      <p className="small"><b>{target ?? '—'}</b></p>
      <div className="actions">
        <button className="btn primary" disabled={busy || !dirty || value === null} onClick={() => void save()}>Lưu địa chỉ</button>
        <a className="btn" href={img} download="ma-qr-mo-app.png">Tải ảnh mã QR</a>
      </div>
    </section>
  );
}
