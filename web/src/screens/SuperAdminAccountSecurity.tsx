import { useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { config } from '../config';
import { supabase } from '../lib/supabase';

export function SuperAdminAccountSecurity() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function show() {
    setError('');
    setMessage('');
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !data.session?.user?.email) {
      setError('Không đọc được email của phiên đăng nhập. Vui lòng đăng nhập lại.');
      setOpen(true);
      return;
    }
    setEmail(data.session.user.email);
    setOpen(true);
  }

  async function changePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (newPassword.length < 10) {
      setError('Mật khẩu mới phải có ít nhất 10 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp.');
      return;
    }
    setBusy(true);
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const session = sessionData.session;
      if (sessionError || !session?.user?.id || !session.user.email) {
        setError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
        return;
      }
      if (session.user.email.toLowerCase() !== email.toLowerCase()) {
        setError('Tài khoản đăng nhập đã thay đổi. Hãy đóng cửa sổ và thử lại.');
        return;
      }

      // Verify the current password through a short-lived, non-persistent Auth client.
      // This does not replace or refresh the user's active Super Admin session.
      const verifier = createClient(config.supabaseUrl, config.supabasePublishableKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const { data: verified, error: verificationError } = await verifier.auth.signInWithPassword({
        email: session.user.email,
        password: currentPassword,
      });
      if (
        verificationError ||
        !verified.session?.access_token ||
        verified.session.user.id !== session.user.id
      ) {
        setError('Mật khẩu hiện tại không chính xác hoặc chưa được xác minh đầy đủ. Mật khẩu chưa được thay đổi.');
        return;
      }
      await verifier.auth.signOut();

      // Update only the identity in the original authenticated session after re-verification.
      const { data: updated, error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
        current_password: currentPassword,
      });
      if (updateError || updated.user?.id !== session.user.id) {
        setError('Supabase Auth chưa xác nhận cập nhật mật khẩu. Vui lòng thử lại.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage('Đổi mật khẩu thành công. Mật khẩu mới đã được cập nhật cho tài khoản đang đăng nhập.');
    } catch {
      setError('Không đổi được mật khẩu lúc này. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="sa-signout" onClick={() => void show()}>Tài khoản của tôi</button>
      {open && (
        <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setOpen(false); }}
          style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,.55)', display: 'grid', placeItems: 'center', padding: 16 }}>
          <section role="dialog" aria-modal="true" aria-labelledby="sa-account-security-title"
            className="card form" style={{ width: 'min(100%, 440px)', maxHeight: '90vh', overflow: 'auto', padding: 22 }}>
            <div className="item-head">
              <h2 id="sa-account-security-title">Tài khoản của tôi · Bảo mật</h2>
              <button type="button" className="btn small" disabled={busy} onClick={() => setOpen(false)}>Đóng</button>
            </div>
            <p className="muted small">Đổi mật khẩu cho chính tài khoản Super Admin đang đăng nhập: <strong>{email}</strong>.</p>
            <form onSubmit={(event) => void changePassword(event)}>
              <label>Mật khẩu hiện tại
                <input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
              </label>
              <label>Mật khẩu mới (ít nhất 10 ký tự)
                <input type="password" autoComplete="new-password" minLength={10} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required />
              </label>
              <label>Xác nhận mật khẩu mới
                <input type="password" autoComplete="new-password" minLength={10} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required />
              </label>
              {error && <p role="alert" className="error-text">{error}</p>}
              {message && <p role="status" className="success-text">{message}</p>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Đang cập nhật qua Supabase Auth…' : 'Đổi mật khẩu'}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>Hủy</button>
              </div>
            </form>
            <p className="muted small">Mật khẩu chỉ được gửi tới Supabase Auth qua kết nối bảo mật; ứng dụng không lưu hoặc ghi nhật ký mật khẩu.</p>
          </section>
        </div>
      )}
    </>
  );
}
