// Kích hoạt quyền Chủ nhà xe qua mã OTP (Mục 22.1 CLAUDE.md).
// Người được Super Admin mời (kèm mã OTP 6 số) tự đăng nhập/đăng ký tài khoản cá nhân
// và tự xác minh — hệ thống cấp vai trò Chủ nhà xe cho ĐÚNG nhà xe trong lời mời.
// Super Admin không thể thay bước xác minh này, không tự gán quyền thay người được mời.
import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { claimOwner, errMsg } from '../lib/superAdmin';

export function ClaimOwner({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<'auth' | 'claim' | 'done' | 'need_confirm'>('auth');
  const [signedUp, setSignedUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [tenantCode, setTenantCode] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [fullName, setFullName] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function authAccount(e: FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError('');
    try {
      if (signedUp) {
        const { data, error: err } = await supabase.auth.signUp({ email: email.trim(), password });
        if (err) throw err;
        // Email xác nhận bật → chưa có phiên, yêu cầu xác nhận rồi quay lại.
        if (!data.session) { setStep('need_confirm'); return; }
        setStep('claim');
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (err) throw new Error('Email hoặc mật khẩu không đúng. Chưa có tài khoản thì chọn "Đăng ký tài khoản".');
        setStep('claim');
      }
    } catch (e2) {
      setAuthError(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setAuthBusy(false);
    }
  }

  async function submitClaim(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!/^0[0-9]{9}$/.test(phone.replace(/\s+/g, ''))) return setError('Số điện thoại phải gồm 10 số, bắt đầu bằng 0');
    if (!/^[0-9]{6}$/.test(otp.trim())) return setError('Mã xác minh gồm 6 số');
    setBusy(true);
    try {
      const res = await claimOwner({
        tenantCode: tenantCode.trim().toLowerCase(),
        phone: phone.replace(/\s+/g, ''),
        otp: otp.trim(),
        fullName: fullName.trim(),
      });
      setTenantName(res.tenant_name);
      setStep('done');
    } catch (e2) {
      setError(errMsg(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form" role="dialog" aria-label="Kích hoạt quyền Chủ nhà xe">
      {step === 'auth' && (
        <form className="form" onSubmit={authAccount}>
          <h3>Kích hoạt quyền Chủ nhà xe</h3>
          <p className="muted small">Bước 1/2: dùng tài khoản cá nhân (email + mật khẩu) chưa gắn với nhà xe nào. Chưa có tài khoản thì đăng ký ngay tại đây.</p>
          <label>
            Email cá nhân
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
          </label>
          <label>
            Mật khẩu
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete={signedUp ? 'new-password' : 'current-password'} minLength={8} />
          </label>
          {authError && <p className="error-text" role="alert">{authError}</p>}
          <div className="actions actions-sm">
            <button className="btn primary" disabled={authBusy}>{authBusy ? 'Đang xác thực…' : signedUp ? 'Đăng ký và tiếp tục' : 'Đăng nhập và tiếp tục'}</button>
            <button type="button" className="btn link" onClick={() => { setSignedUp(!signedUp); setAuthError(''); }}>
              {signedUp ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký'}
            </button>
            <button type="button" className="btn link" onClick={onClose}>Đóng</button>
          </div>
        </form>
      )}
      {step === 'need_confirm' && (
        <div className="form">
          <h3>Xác nhận email</h3>
          <p className="muted small">Hệ thống đã gửi thư xác nhận tới <b>{email}</b>. Mở thư và bấm xác nhận, sau đó bấm tiếp tục để nhập mã OTP.</p>
          <div className="actions actions-sm">
            <button className="btn primary" onClick={() => setStep('auth')}>Quay lại</button>
            <button type="button" className="btn link" onClick={onClose}>Đóng</button>
          </div>
        </div>
      )}
      {step === 'claim' && (
        <form className="form" onSubmit={submitClaim}>
          <h3>Kích hoạt quyền Chủ nhà xe</h3>
          <p className="muted small">Bước 2/2: nhập thông tin từ lời mời và mã OTP do quản trị nền tảng chuyển tiếp cho bạn.</p>
          <label>
            Mã nhà xe
            <input value={tenantCode} onChange={(e) => setTenantCode(e.target.value)} autoCapitalize="none"
                   placeholder="vd: nha-xe-c" required />
          </label>
          <label>
            Số điện thoại đã được mời
            <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" required />
          </label>
          <label>
            Mã xác minh OTP (6 số)
            <input value={otp} onChange={(e) => setOtp(e.target.value)} inputMode="numeric" autoComplete="one-time-code" required />
          </label>
          <label>
            Họ tên của bạn
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </label>
          {error && <p className="error-text" role="alert">{error}</p>}
          <div className="actions actions-sm">
            <button className="btn primary" disabled={busy}>{busy ? 'Đang xác minh…' : 'Xác minh và nhận quyền'}</button>
            <button type="button" className="btn link" onClick={onClose}>Đóng</button>
          </div>
        </form>
      )}
      {step === 'done' && (
        <div className="form">
          <h3>Đã kích hoạt</h3>
          <p>Bạn đã là <b>Chủ nhà xe</b> của <b>{tenantName}</b>. Hãy đăng nhập lại ứng dụng để bắt đầu quản trị nhà xe của mình.</p>
          <div className="actions actions-sm">
            <button className="btn primary" onClick={() => { void supabase.auth.signOut(); onClose(); }}>Đăng nhập lại</button>
          </div>
        </div>
      )}
    </div>
  );
}
