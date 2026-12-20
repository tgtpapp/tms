import { InstallApp } from '../components/InstallApp';
import { NotifySettings } from '../components/NotifySettings';
import { Avatar, StaffAvatar } from '../components/StaffAvatar';
import { useEffect, useState, type FormEvent } from 'react';
import { MIN_PASSWORD, weakPassword } from '../lib/login';
import { supabase, type AccountContext } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { UiSettings } from '../components/UiSettings';
import { MyDevices } from '../components/MyDevices';
import { IconPackSettings } from '../components/IconPackSettings';

/** Chuẩn hóa số nội địa Việt Nam sang E.164 cho Supabase Auth. */
function toAuthPhone(value: string): string {
  const digits = value.replace(/\\D/g, '');
  if (/^0[0-9]{9}$/.test(digits)) return `+84${digits.slice(1)}`;
  if (/^84[0-9]{9}$/.test(digits)) return `+${digits}`;
  return value.trim();
}

function phoneDigits(value: string): string {
  let digits = value.replace(/\\D/g, '');
  if (digits.startsWith('84') && digits.length === 11) digits = '0' + digits.slice(2);
  return digits;
}

/** Tài khoản của tôi: xem thông tin, đổi mật khẩu. */
/** canManage: có quyền Sửa hồ sơ Lái xe & nhân viên. Nhân viên thường không tự đổi ảnh đại diện, chữ ký (nhờ quản lý nhân sự). */
export function AccountScreen({ ctx, canManage = false }: { ctx: AccountContext; canManage?: boolean }) {
  const toast = useToast();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [staffId, setStaffId] = useState<string | null | undefined>(undefined);
  const [tab, setTab] = useState<'tt' | 'gd' | 'tb' | 'bm' | 'ic'>('tt');
  const [authPhone, setAuthPhone] = useState('');
  const [phoneConfirmed, setPhoneConfirmed] = useState(false);
  const [claimOtp, setClaimOtp] = useState('');
  const [claimOtpType, setClaimOtpType] = useState<'sms' | 'phone_change'>('sms');
  const [claimOtpStage, setClaimOtpStage] = useState<'send' | 'verify'>('send');
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState('');
  const [claimSuccess, setClaimSuccess] = useState(false);

  useEffect(() => {
    if (!ctx.user_id) return;
    void supabase.from('app_users').select('phone').eq('id', ctx.user_id).maybeSingle()
      .then(({ data }) => setPhone((data as { phone: string } | null)?.phone ?? ''));
    void supabase.from('staff_members').select('id').eq('user_id', ctx.user_id).maybeSingle()
      .then(({ data }) => setStaffId((data as { id: string } | null)?.id ?? null));
    void supabase.auth.getUser().then(({ data }) => {
      setAuthPhone(data.user?.phone ?? '');
      setPhoneConfirmed(!!data.user?.phone_confirmed_at);
    });
  }, [ctx.user_id]);

  const targetAuthPhone = toAuthPhone(phone);
  const contactPhoneVerified = !!phoneConfirmed && phoneDigits(authPhone) === phoneDigits(targetAuthPhone);

  async function claimOwner() {
    if (!ctx.tenant_id) return;
    setClaimBusy(true);
    setClaimError('');
    try {
      const { error } = await supabase.rpc('platform_claim_owner', { p_tenant_id: ctx.tenant_id });
      if (error) throw error;
      setClaimSuccess(true);
      toast('ok', 'Đã xác minh và cấp quyền Chủ nhà xe. Đăng xuất rồi đăng nhập lại để cập nhật quyền trên ứng dụng.');
    } catch (e) {
      setClaimError(e instanceof Error ? e.message : String(e));
    } finally {
      setClaimBusy(false);
    }
  }

  async function sendOwnerClaimOtp() {
    if (!/^0[0-9]{9}$/.test(phone)) {
      setClaimError('Số điện thoại hồ sơ nhà xe không hợp lệ. Liên hệ Super Admin để kiểm tra.');
      return;
    }
    setClaimBusy(true);
    setClaimError('');
    try {
      const { data, error: userError } = await supabase.auth.getUser();
      if (userError || !data.user) throw userError ?? new Error('Phiên đăng nhập không hợp lệ');
      if (data.user.phone === targetAuthPhone && !data.user.phone_confirmed_at) {
        const { error } = await supabase.auth.resend({ type: 'sms', phone: targetAuthPhone });
        if (error) throw error;
        setClaimOtpType('sms');
      } else {
        const { error } = await supabase.auth.updateUser({ phone: targetAuthPhone });
        if (error) throw error;
        setClaimOtpType('phone_change');
      }
      setClaimOtpStage('verify');
      toast('ok', 'Đã gửi mã SMS xác minh số điện thoại.');
    } catch (e) {
      setClaimError(e instanceof Error ? e.message : String(e));
    } finally {
      setClaimBusy(false);
    }
  }

  async function verifyOwnerClaimOtp() {
    const code = claimOtp.trim();
    if (!/^\\d{6,8}$/.test(code)) {
      setClaimError('Nhập mã xác minh SMS hợp lệ.');
      return;
    }
    setClaimBusy(true);
    setClaimError('');
    try {
      const { error } = await supabase.auth.verifyOtp({
        phone: targetAuthPhone,
        token: code,
        type: claimOtpType,
      });
      if (error) throw new Error('Mã SMS không đúng hoặc đã hết hạn.');
      const { data, error: userError } = await supabase.auth.getUser();
      if (userError || !data.user?.phone_confirmed_at) {
        throw userError ?? new Error('Supabase Auth chưa xác nhận số điện thoại.');
      }
      setAuthPhone(data.user.phone ?? '');
      setPhoneConfirmed(true);
      await claimOwner();
      setClaimOtpStage('send');
      setClaimOtp('');
    } catch (e) {
      setClaimError(e instanceof Error ? e.message : String(e));
    } finally {
      setClaimBusy(false);
    }
  }


  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) return toast('error', `Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
    { const w = weakPassword(password); if (w) return toast('error', w); }
    if (password !== confirm) return toast('error', 'Mật khẩu nhập lại không khớp');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) return toast('error', `Không đổi được mật khẩu: ${error.message}`);
    setPassword('');
    setConfirm('');
    toast('ok', 'Đã đổi mật khẩu');
  }

  const TABS: { k: typeof tab; label: string }[] = [
    { k: 'tt', label: 'Thông tin' }, { k: 'gd', label: 'Giao diện' }, { k: 'tb', label: 'Thông báo' }, { k: 'bm', label: 'Bảo mật' },
    { k: 'ic', label: 'Tùy chỉnh icon' },
  ];
  return (
    <>
      <div className="nsx-mtabs" role="tablist" aria-label="Tài khoản của tôi">
        {TABS.map((t) => (
          <button key={t.k} type="button" role="tab" aria-selected={tab === t.k} className={tab === t.k ? 'on' : ''} onClick={() => setTab(t.k)}>{t.label}</button>
        ))}
      </div>
      {tab === 'gd' && <UiSettings />}
      {tab === 'tb' && <NotifySettings />}
      {tab === 'ic' && <IconPackSettings userId={ctx.user_id ?? null} />}
      {tab === 'tt' && <section className="card">
        <div className="item-head">
          <div>
            <h2>Thông tin</h2>
            <p className="muted small">{ctx.tenant_name} · {ctx.full_name}</p>
            <InstallApp name={ctx.tenant_name ?? ''} className="btn small" />
          </div>
          <button className="btn" onClick={() => void supabase.auth.signOut()}>
            <i className="fi fi-rr-sign-out-alt" aria-hidden="true" /> Đăng xuất
          </button>
        </div>
        {ctx.tenant_id && staffId && <StaffAvatar tenantId={ctx.tenant_id} staffId={staffId} name={ctx.full_name ?? ''} canEdit={canManage} />}
        {staffId === null && <div className="ava-field"><Avatar name={ctx.full_name ?? '?'} size={88} />
          <span className="small muted">Tài khoản chưa gắn với hồ sơ lái xe / nhân viên nên chưa có ảnh đại diện. Nhờ người quản lý nhân sự chọn tài khoản này trong hồ sơ của bạn (hoặc để số điện thoại hồ sơ trùng số đăng nhập).</span></div>}
        <dl className="info">
          <dt>Họ tên</dt><dd>{ctx.full_name}</dd>
          <dt>Số điện thoại</dt><dd>{phone}</dd>
          <dt>Nhà xe</dt><dd>{ctx.tenant_name}</dd>
        </dl>
        {ctx.tenant_id && (
          <section className="card form" style={{ marginTop: 16 }}>
            <h3>Nhận quyền Chủ nhà xe</h3>
            <p className="muted small">Chỉ tài khoản có số điện thoại đã xác minh trùng với hồ sơ người dùng và số liên hệ nhà xe mới được nhận quyền Chủ.</p>
            <p className="small">Số liên hệ cần xác minh: <b>{phone || 'Chưa khai báo'}</b></p>
            {claimSuccess ? (
              <p className="success-text">Đã cấp quyền Chủ nhà xe. Đăng xuất rồi đăng nhập lại để cập nhật quyền trên ứng dụng.</p>
            ) : claimOtpStage === 'verify' ? (
              <>
                <label>Mã xác minh SMS
                  <input value={claimOtp} onChange={(e) => setClaimOtp(e.target.value)} inputMode="numeric" autoComplete="one-time-code" required />
                </label>
                <button type="button" className="btn primary" disabled={claimBusy} onClick={() => void verifyOwnerClaimOtp()}>
                  {claimBusy ? 'Đang xác minh…' : 'Xác minh và nhận quyền'}
                </button>
                <button type="button" className="btn link" disabled={claimBusy} onClick={() => { setClaimOtpStage('send'); setClaimOtp(''); }}>
                  Đổi số / gửi lại sau
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn primary"
                disabled={claimBusy || !phone}
                onClick={() => void (contactPhoneVerified ? claimOwner() : sendOwnerClaimOtp())}
              >
                {claimBusy ? 'Đang xử lý…' : contactPhoneVerified ? 'Hoàn tất nhận quyền Chủ nhà xe' : 'Gửi mã SMS xác minh'}
              </button>
            )}
            {claimError && <p className="error-text">{claimError}</p>}
            {contactPhoneVerified && !claimSuccess && <p className="muted small">Số điện thoại đã được Supabase Auth xác minh.</p>}
          </section>
        )}
      </section>}
      {tab === 'bm' && <>
      <form className="card form" onSubmit={submit}>
        <h2>Đổi mật khẩu</h2>
        <label>Mật khẩu mới
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
        </label>
        <label>Nhập lại mật khẩu mới
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
        </label>
        <button className="btn primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Đổi mật khẩu'}</button>
      </form>
      <MyDevices />
      </>}
    </>
  );
}
