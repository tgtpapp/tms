import { useState, type FormEvent } from 'react';
import { Centered } from '../components/Centered';
import { QrLogin } from './Login';
import { supabase } from '../lib/supabase';

type Mode = 'email' | 'phone' | 'qr';

function normalizeVietnamesePhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('0')) return `+84${digits.slice(1)}`;
  if (digits.startsWith('84')) return `+${digits}`;
  return value.trim().startsWith('+') ? `+${digits}` : `+${digits}`;
}

export function SuperAdminLogin({ notice }: { notice?: string }) {
  const [mode, setMode] = useState<Mode>('email');
  const [email, setThư điện tử] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function emailLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (err) setError('Thư điện tử hoặc mật khẩu không chính xác.');
  }

  async function sendPhoneOtp(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const normalized = normalizeVietnamesePhone(phone);
    const { error: err } = await supabase.auth.signInWithOtp({
      phone: normalized,
      options: { shouldCreateUser: false },
    });
    setBusy(false);
    if (err) setError('Không gửi được mã xác minh. Số điện thoại cần được liên kết và xác minh với tài khoản quản trị trước.');
    else setSent(true);
  }

  async function verifyPhoneOtp(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const normalized = normalizeVietnamesePhone(phone);
    const { error: err } = await supabase.auth.verifyOtp({ phone: normalized, token: otp.trim(), type: 'sms' });
    setBusy(false);
    if (err) setError('Mã xác minh không đúng hoặc đã hết hạn.');
  }

  if (mode === 'qr') return <Centered><QrLogin onBack={() => { setMode('email'); setError(''); }} /></Centered>;

  return (
    <Centered>
      <section className="card form narrow super-admin-auth">
        <div style={{ textAlign: 'center', marginBottom: 8 }}>
          <div className="brand">TMS</div>
          <h2>TRUNG TÂM QUẢN TRỊ NỀN TẢNG</h2>
          <p className="muted small">Cổng đăng nhập dành riêng cho quản trị nền tảng</p>
        </div>
        {notice && <p className="error-text">{notice}</p>}
        <div className="actions" style={{ display: 'flex', gap: 8 }}>
          <button type="button" className={mode === 'email' ? 'btn primary' : 'btn'} onClick={() => { setMode('email'); setError(''); }}>Thư điện tử</button>
          <button type="button" className={mode === 'phone' ? 'btn primary' : 'btn'} onClick={() => { setMode('phone'); setError(''); }}>Số điện thoại (mã OTP)</button>
          <button type="button" className="btn" onClick={() => setMode('qr')}>Quét mã QR</button>
        </div>
        {mode === 'email' && (
          <form className="form" onSubmit={emailLogin}>
            <label>Thư điện tử Quản trị hệ thống<input type="email" value={email} onChange={e => setThư điện tử(e.target.value)} autoComplete="username" required autoFocus /></label>
            <label>Mật khẩu<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required /></label>
            <button className="btn primary" disabled={busy}>{busy ? 'Đang xác thực…' : 'Đăng nhập quản trị'}</button>
          </form>
        )}
        {mode === 'phone' && (
          <form className="form" onSubmit={sent ? verifyPhoneOtp : sendPhoneOtp}>
            <label>Số điện thoại đã xác minh<input type="tel" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} autoComplete="tel" required disabled={sent} /></label>
            {sent && <label>Mã xác minh<input inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={e => setOtp(e.target.value)} required /></label>}
            <button className="btn primary" disabled={busy}>{busy ? 'Đang xử lý…' : sent ? 'Xác minh và đăng nhập' : 'Gửi mã xác minh'}</button>
            {sent && <button type="button" className="btn link" onClick={() => { setSent(false); setOtp(''); }}>Đổi số điện thoại</button>}
          </form>
        )}
        {error && <p className="error-text" role="alert">{error}</p>}
        <p className="muted small">Máy chủ kiểm tra quyền quản trị đối với mọi phương thức đăng nhập. Tài khoản nhà xe không được phép truy cập trung tâm này.</p>
      </section>
    </Centered>
  );
}
