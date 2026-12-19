import { useState, type FormEvent } from 'react';
import { Modal } from '../components/Modal';
import { supabase } from '../lib/supabase';

function normalizeVietnamesePhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('0')) return `+84${digits.slice(1)}`;
  if (digits.startsWith('84')) return `+${digits}`;
  return value.trim().startsWith('+') ? `+${digits}` : `+${digits}`;
}

export function SuperAdminPhoneLink({ onClose }: { onClose: () => void }) {
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    const normalized = normalizeVietnamesePhone(phone);
    const { error: err } = await supabase.auth.updateUser({ phone: normalized });
    setBusy(false);
    if (err) setError('Không gửi được mã xác minh. Vui lòng kiểm tra cấu hình dịch vụ tin nhắn trong hệ thống xác thực.');
    else setSent(true);
  }

  async function verify(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    const normalized = normalizeVietnamesePhone(phone);
    const { error: err } = await supabase.auth.verifyOtp({ phone: normalized, token: otp.trim(), type: 'phone_change' });
    setBusy(false);
    if (err) setError('Mã xác minh không đúng hoặc đã hết hạn.');
    else setDone(true);
  }

  return (
    <Modal title="Liên kết số điện thoại quản trị" onClose={onClose}>
      {done ? <div className="form"><p>Đã xác minh số điện thoại cho tài khoản đang đăng nhập.</p><button className="btn primary" onClick={onClose}>Đóng</button></div> :
        <form className="form" onSubmit={sent ? verify : send}>
          <p className="muted small">Số điện thoại sẽ được gắn vào chính tài khoản quản trị hiện tại, không tạo tài khoản mới.</p>
          <label>Số điện thoại<input type="tel" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} required disabled={sent} /></label>
          {sent && <label>Mã xác minh qua tin nhắn<input inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={e => setOtp(e.target.value)} required /></label>}
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy}>{busy ? 'Đang xử lý…' : sent ? 'Xác minh và liên kết số điện thoại' : 'Gửi mã xác minh'}</button>
        </form>}
    </Modal>
  );
}
