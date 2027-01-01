/** Đăng nhập Super Admin cho cổng độc lập (tmsadmin.pages.dev).
 *
 * - Email + mật khẩu: phiên Supabase Auth thông thường.
 *   Tài khoản Super Admin được tạo trực tiếp trong Supabase Auth (email là địa chỉ email của quản trị viên platform);
 *   không gắn mã nhà xe, không tự cấp quyền Chủ nhà xe.
 * - QR: luồng hiện có (qr_start → mã QR → poll Edge Function qr-login → verifyOtp magiclink).
 * - OTP SMS: signInWithOtp (SMS) + verifyOtp; chỉ hoạt động khi Supabase Auth đã cấu hình SMS provider.
 *   Liên kết số điện thoại chỉ hoàn tất sau khi mã OTP được xác minh thành công.
 * Sau khi đăng nhập, AdminApp gọi loadAccountContext(): chỉ is_platform_admin = true mới vào Control Center.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { deviceName } from '../lib/device';
import { Centered } from '../components/Centered';
import { supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';

type Tab = 'password' | 'qr' | 'otp';

function formatPhone(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.startsWith('84') && digits.length === 11) return '+' + digits;
  if (digits.startsWith('0') && digits.length === 10) return '+84' + digits.slice(1);
  return '';
}

export function AdminLogin({ onSignedIn, recoveryMode = false, inviteMode = false }: { onSignedIn: () => void; recoveryMode?: boolean; inviteMode?: boolean }) {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('password');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /* ---------- Email + mật khẩu ---------- */
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoverySent, setRecoverySent] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryError, setRecoveryError] = useState('');

  async function signInWithPassword(e: FormEvent) {
    e.preventDefault();
    setError('');
    const eMail = email.trim().toLowerCase();
    const pw = password;
    if (!eMail.includes('@')) return setError('Nhập email Super Admin (vd: admin@donvi.vn)');
    if (pw.length < 6) return setError('Mật khẩu phải có ít nhất 6 ký tự');

    setBusy(true);
    try {
      const { data, error: err } = await supabase.functions.invoke('platform-auth', {
        body: { action: 'password_login', email: eMail, password: pw },
      });
      if (err) {
        if (err instanceof FunctionsHttpError) {
          const payload = await err.context.json().catch(() => null) as { error?: string } | null;
          return setError(payload?.error ?? 'Không đăng nhập được. Vui lòng thử lại.');
        }
        return setError('Không kết nối được máy chủ đăng nhập. Vui lòng thử lại.');
      }
      const tokens = data?.session as { access_token?: string; refresh_token?: string } | undefined;
      if (!tokens?.access_token || !tokens.refresh_token) {
        return setError('Máy chủ đăng nhập trả về phiên không hợp lệ.');
      }
      const { error: sessionError } = await supabase.auth.setSession({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
      });
      if (sessionError) return setError('Không tạo được phiên đăng nhập. Vui lòng thử lại.');
      void onSignedIn();
    } catch {
      setError('Không kết nối được máy chủ đăng nhập. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }


  const requestPasswordRecovery = async () => {
    setRecoveryError('');
    const eMail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(eMail)) {
      setRecoveryError('Nhập email hợp lệ để nhận liên kết khôi phục.');
      return;
    }
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.resetPasswordForEmail(eMail, {
        redirectTo: window.location.origin,
      });
      if (err) {
        setRecoveryError('Chưa gửi được yêu cầu. Vui lòng thử lại sau ít phút.');
        return;
      }
      setRecoverySent(true);
    } catch {
      setRecoveryError('Chưa gửi được yêu cầu. Vui lòng kiểm tra kết nối rồi thử lại.');
    } finally {
      setBusy(false);
    }
  };

  const saveNewPassword = async () => {
    setRecoveryError('');
    if (newPassword.length < 10) {
      setRecoveryError('Mật khẩu mới phải có ít nhất 10 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setRecoveryError('Mật khẩu xác nhận không khớp.');
      return;
    }
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        setRecoveryError('Liên kết khôi phục không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.');
        return;
      }
      if (inviteMode) {
        // AdminApp captured the callback type before Supabase Auth consumed the URL hash.
        // The server-side invite status is the authoritative check; never re-read the now-cleared hash.
        const { data: inviteStatus, error: inviteStatusError } = await supabase.rpc('platform_admin_invite_status_for_me');
        if (inviteStatusError || !['sent', 'approved'].includes(String(inviteStatus))) {
          setRecoveryError('Lời mời không hợp lệ, đã hết hạn hoặc email chưa được xác minh.');
          return;
        }
      } else {
        const { data: context, error: contextError } = await supabase.rpc('my_account_context').single();
        if (contextError || (context as { is_platform_admin?: boolean } | null)?.is_platform_admin !== true) {
          setRecoveryError('Tài khoản này không có quyền Super Admin nên không thể đặt lại mật khẩu qua cổng SA.');
          return;
        }
      }
      const { error: err } = await supabase.auth.updateUser({ password: newPassword });
      if (err) {
        setRecoveryError('Không cập nhật được mật khẩu. Liên kết có thể đã hết hạn; hãy yêu cầu liên kết mới.');
        return;
      }
      window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
      void onSignedIn();
    } catch {
      setRecoveryError('Không cập nhật được mật khẩu. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  };

  /* ---------- QR ---------- */
  const [qrCode, setQrCode] = useState<{ id: string; secret: string } | null>(null);
  const [qrImg, setQrImg] = useState('');
  const [qrState, setQrState] = useState<'cho' | 'het_han' | 'tu_choi' | 'dang_vao' | 'loi'>('cho');
  const [qrErr, setQrErr] = useState('');
  const qrSeq = useRef(0);

  const startQr = useCallback(async () => {
    setQrErr(''); setQrState('cho'); setQrImg(''); setQrCode(null);
    const mine = ++qrSeq.current;
    const { data, error: err } = await supabase.rpc('qr_start', { p_name: deviceName().name });
    if (err) { if (mine === qrSeq.current) { setQrState('loi'); setQrErr(err.message); } return; }
    const c = data as { id: string; secret: string };
    if (mine !== qrSeq.current) return;
    setQrCode(c);
    setQrImg(await QRCode.toDataURL(`${location.origin}${location.pathname}#qr=${c.id}`, { margin: 1, width: 280 }));
  }, []);

  useEffect(() => {
    if (tab !== 'qr' || !qrCode || qrState !== 'cho') return;
    const mine = ++qrSeq.current;
    const t = setInterval(async () => {
      const { data, error } = await supabase.functions.invoke('qr-login', {
        body: { action: 'poll', id: qrCode.id, secret: qrCode.secret },
      });
      if (error) return;
      const r = data as { status: string; token_hash?: string };
      if (r.status === 'ok' && r.token_hash) {
        if (mine !== qrSeq.current) return;
        setQrState('dang_vao');
        const { error: verr } = await supabase.auth.verifyOtp({ token_hash: r.token_hash, type: 'magiclink' });
        if (mine !== qrSeq.current) return;
        if (verr) { setQrState('loi'); setQrErr(verr.message); return; }
        void onSignedIn();
      } else if (r.status === 'het_han' || r.status === 'khong_thay') {
        if (mine === qrSeq.current) setQrState('het_han');
      } else if (r.status === 'tu_choi') {
        if (mine === qrSeq.current) setQrState('tu_choi');
      }
    }, 2000);
    return () => clearInterval(t);
  }, [tab, qrCode, qrState, onSignedIn]);

  /* ---------- OTP SMS ---------- */
  const [phone, setPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpStage, setOtpStage] = useState<'send' | 'verify'>('send');
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState('');

  const sendOtp = useCallback(async () => {
    setOtpError('');
    const p = formatPhone(phone);
    if (!/^\+84[0-9]{9}$/.test(p)) return setOtpError('Số điện thoại phải gồm 10 số, bắt đầu bằng 0');
    setOtpBusy(true);
    try {
      const { error: err } = await supabase.auth.signInWithOtp({ phone: p, options: { channel: 'sms', shouldCreateUser: false } });
      if (err) return setOtpError(err.message.includes('SMS') ? 'Nhà cung cấp SMS chưa được cấu hình cho hệ thống. Vui lòng dùng email hoặc mã QR.' : err.message);
      setOtpStage('verify');
      toast('ok', 'Đã gửi mã OTP. Mã có hiệu lực trong thời gian ngắn.');
    } catch (e) {
      setOtpError(e instanceof Error ? e.message : 'Không gửi được mã OTP. Vui lòng thử lại.');
    } finally {
      setOtpBusy(false);
    }
  }, [phone, toast]);

  const verifyOtp = useCallback(async () => {
    setOtpError('');
    const p = formatPhone(phone);
    const code = otpCode.trim();
    if (!/^\d{6,}$/.test(code)) return setOtpError('Nhập mã OTP nhận được qua SMS');
    setOtpBusy(true);
    try {
      const { error: err } = await supabase.auth.verifyOtp({ phone: p, token: code, type: 'sms' });
      if (err) {
        return setOtpError('Mã OTP không đúng hoặc đã hết hạn');
      }
      void onSignedIn();
    } catch (e) {
      setOtpError(e instanceof Error ? e.message : 'Không xác minh được OTP. Vui lòng thử lại.');
    } finally {
      setOtpBusy(false);
    }
  }, [phone, otpCode, onSignedIn]);

  const handlePasswordSubmit = (e: FormEvent) => void signInWithPassword(e);

  return (
    <Centered>
      <form className="card form narrow" onSubmit={handlePasswordSubmit}>
        <h2>Đăng nhập Super Admin</h2>
        {!recoveryMode && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
          <button type="button" className={`btn ${tab === 'password' ? 'primary' : ''}`} onClick={() => { setTab('password'); setError(''); }} disabled={tab === 'password'}>Email / mật khẩu</button>
          <button type="button" className={`btn ${tab === 'qr' ? 'primary' : ''}`} onClick={() => { setTab('qr'); setError(''); if (!qrCode || qrState !== 'cho') void startQr(); }} disabled={tab === 'qr'}>Mã QR</button>
          <button type="button" className={`btn ${tab === 'otp' ? 'primary' : ''}`} onClick={() => { setTab('otp'); setError(''); }} disabled={tab === 'otp'}>OTP qua SMS</button>
        </div>
        )}
        {recoveryMode ? (
          <>
            <h3>{inviteMode ? 'Hoàn tất lời mời Super Admin' : 'Đặt lại mật khẩu Super Admin'}</h3>
            <p className="muted small">{inviteMode ? 'Tạo mật khẩu cho tài khoản email đã được mời. Quyền truy cập chỉ được mở sau khi Chủ đầu tư phê duyệt.' : 'Tạo mật khẩu mới. Liên kết chỉ sử dụng được một lần và có thời hạn.'}</p>
            <div>
              <label>Mật khẩu mới
                <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" minLength={10} required />
              </label>
              <label>Nhập lại mật khẩu mới
                <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" minLength={10} required />
              </label>
              {recoveryError && <p className="error-text">{recoveryError}</p>}
              <button type="button" className="btn primary" disabled={busy} onClick={() => void saveNewPassword()}>{busy ? 'Đang cập nhật…' : 'Lưu mật khẩu mới'}</button>
            </div>
          </>
        ) : (
          <>
        {error && <p className="error-text">{error}</p>}
        {tab === 'password' && (
          <>
            <label>
              Email Super Admin
              <input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required autoFocus />
            </label>
            <label>
              Mật khẩu
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </label>
            <button className="btn primary" disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}</button>
            <button type="button" className="btn link" onClick={() => { setRecoveryOpen(true); setRecoverySent(false); setRecoveryError(''); }}>Quên mật khẩu?</button>
            {recoveryOpen && (
              <div className="card" style={{ marginTop: 10, padding: 12 }}>
                <h3>Khôi phục mật khẩu</h3>
                {recoverySent ? (
                  <p className="muted small">Nếu email này thuộc tài khoản hợp lệ, hướng dẫn khôi phục đã được gửi. Hãy kiểm tra hộp thư và thư rác.</p>
                ) : (
                  <div>
                    <label>Email nhận liên kết khôi phục
                      <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
                    </label>
                    {recoveryError && <p className="error-text">{recoveryError}</p>}
                    <button type="button" className="btn primary" disabled={busy} onClick={() => void requestPasswordRecovery()}>{busy ? 'Đang gửi…' : 'Gửi liên kết khôi phục'}</button>
                  </div>
                )}
                <button type="button" className="btn link" onClick={() => { setRecoveryOpen(false); setRecoveryError(''); }}>Đóng</button>
              </div>
            )}
            <p className="muted small">Tài khoản nhà xe không thể truy cập Trung tâm Kiểm soát Nền tảng.</p>
          </>
        )}
        {tab === 'qr' && (
          <>
            {qrState === 'cho' && (qrImg ? <img src={qrImg} alt="Mã QR đăng nhập Super Admin" width="260" height="260" /> : <p className="muted">Đang tạo mã…</p>)}
            {qrState === 'cho' && (
              <ol className="small">
                <li>Mở app TMS trên điện thoại đã đăng nhập, bấm <b>Quét QR</b> hoặc <b>Tài khoản của tôi → Quét mã QR đăng nhập máy tính</b>.</li>
                <li>Hướng camera vào mã này, bấm <b>Đồng ý</b>.</li>
              </ol>
            )}
            {qrState === 'dang_vao' && <p>Đang đăng nhập…</p>}
            {qrState === 'het_han' && <p>Mã QR đã hết hạn.</p>}
            {qrState === 'tu_choi' && <p className="error-text">Điện thoại đã từ chối.</p>}
            {qrState === 'loi' && <p className="error-text">{qrErr || 'Không tạo được mã'}</p>}
            {(qrState === 'het_han' || qrState === 'tu_choi' || qrState === 'loi') && <button type="button" className="btn primary" onClick={startQr}>Làm mới mã</button>}
            <button type="button" className="btn link" onClick={() => { setTab('password'); setError(''); }}>Đăng nhập bằng email / mật khẩu</button>
          </>
        )}
        {tab === 'otp' && (
          <>
            <p className="muted small">Gửi mã xác minh qua SMS (chỉ hoạt động khi hệ thống đã cấu hình nhà cung cấp SMS).</p>
            {otpStage === 'send' && (
              <>
                <label>
                  Số điện thoại
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" required />
                </label>
                <button type="button" className="btn primary" disabled={otpBusy} onClick={() => void sendOtp()}>{otpBusy ? 'Đang gửi…' : 'Gửi mã OTP'}</button>
                {otpError && <p className="error-text">{otpError}</p>}
              </>
            )}
            {otpStage === 'verify' && (
              <>
                <p className="muted small">Mã đã gửi tới {phone}.</p>
                <label>
                  Mã OTP từ SMS
                  <input value={otpCode} onChange={(e) => setOtpCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" required />
                </label>
                <button type="button" className="btn primary" disabled={otpBusy} onClick={() => void verifyOtp()}>{otpBusy ? 'Đang xác minh…' : 'Xác minh và đăng nhập'}</button>
                {otpError && <p className="error-text">{otpError}</p>}
                <button type="button" className="btn link" onClick={() => { setOtpStage('send'); setOtpCode(''); setOtpError(''); }}>Đổi số điện thoại</button>
                <button type="button" className="btn link" onClick={() => { setTab('password'); setError(''); }}>Quay lại email / mật khẩu</button>
              </>
            )}
          </>
        )}
          </>
        )}
      </form>
    </Centered>
  );
}
