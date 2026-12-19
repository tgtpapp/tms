/** Quản lý doanh nghiệp (Tenant Management).
 *  Vòng đời nhà xe: tạo, kích hoạt, tạm ngưng, xem chi tiết, tạo Chủ nhà xe.
 *  Không đọc hay sửa dữ liệu nghiệp vụ riêng tư bên trong nhà xe.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { MIN_PASSWORD, PHONE_RE, weakPassword } from '../lib/login';
import { rpc } from '../lib/supabase';
import { useToast } from '../lib/toast';
import {
  createTenantOwner, inviteOwner, ownerInviteStatus, revokeOwnerInvite,
  errMsg, type OwnerInviteRow, type TenantRow,
  listInfrastructure, setTenantProviderSecret, tenantProviderSecretStatus,
  revokeTenantProviderSecret, testProviderKey, type ProviderSecretStatus,
} from '../lib/superAdmin';

function badge(status: string) {
  const map: Record<string, string> = {
    active: 'Hoạt động',
    suspended: 'Tạm ngưng',
    pending: 'Chờ kích hoạt',
  };
  return map[status] ?? 'Chưa xác định';
}

export function SuperAdminTenants() {
  const toast = useToast();
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', legalName: '', taxCode: '' });
  const [openCreate, setOpenCreate] = useState(false);
  const [ownerOpen, setOwnerOpen] = useState<string | null>(null);
  const [ownerForm, setOwnerForm] = useState({ name: '', phone: '', password: '' });
  // Mời Chủ nhà xe qua OTP (Mục 22.1): Super Admin chỉ mời và chuyển tiếp mã; chủ tự xác minh mới nhận quyền.
  const [otpFor, setOtpFor] = useState<{ id: string; name: string } | null>(null);
  const [invites, setInvites] = useState<OwnerInviteRow[]>([]);
  const [otpPhone, setOtpPhone] = useState('');
  const [otpOnce, setOtpOnce] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  // Tạm ngưng nhà xe bắt buộc ghi lý do (Mục 24).
  const [reasonFor, setReasonFor] = useState<{ id: string; name: string; next: 'suspended' | 'pending' } | null>(null);
  const [statusReason, setStatusReason] = useState('');
  // API Key riêng của tenant cho provider AI (PHẦN II.5/IV.7): mỗi tenant key riêng, không dùng chung.
  const [aiKeyFor, setAiKeyFor] = useState<{ id: string; name: string } | null>(null);
  const [aiProviders, setAiProviders] = useState<{ id: string; name: string }[]>([]);
  const [aiSecretStatus, setAiSecretStatus] = useState<ProviderSecretStatus | null>(null);
  const [aiKeyInput, setAiKeyInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);

  const load = useCallback(async () => {
    try { setTenants(await rpc<TenantRow[]>('platform_tenants')); } catch (e) { toast('error', errMsg(e)); }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitTenant(e: FormEvent) {
    e.preventDefault();
    if (!/^[a-z0-9\-]{2,40}$/.test(form.code)) return toast('error', 'Mã nhà xe 2–40 ký tự: chữ thường, số, gạch ngang');
    if (form.name.trim() === '') return toast('error', 'Tên nhà xe không được để trống');
    setBusy(true);
    try {
      await rpc<string>('create_tenant', {
        p_code: form.code,
        p_name: form.name.trim(),
        p_legal_name: form.legalName.trim() || null,
        p_tax_code: form.taxCode.trim() || null,
      });
      toast('ok', `Đã tạo nhà xe ${form.name}`);
      setForm({ code: '', name: '', legalName: '', taxCode: '' });
      setOpenCreate(false);
      await load();
    } catch (e2) {
      toast('error', errMsg(e2));
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(t: TenantRow) {
    const next = t.status === 'active' ? 'suspended' : 'active';
    if (next !== 'active') {
      setReasonFor({ id: t.id, name: t.name, next });
      setStatusReason('');
      return;
    }
    setBusy(true);
    try {
      await rpc<void>('set_tenant_status', { p_tenant_id: t.id, p_status: next });
      toast('ok', `Đã kích hoạt nhà xe ${t.name}`);
      await load();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitStatusWithReason(e: FormEvent) {
    e.preventDefault();
    if (!reasonFor) return;
    if (statusReason.trim().length < 5) return toast('error', 'Vui lòng ghi rõ lý do (tối thiểu 5 ký tự)');
    setBusy(true);
    try {
      await rpc<void>('set_tenant_status', { p_tenant_id: reasonFor.id, p_status: reasonFor.next, p_reason: statusReason.trim() });
      toast('ok', `Đã cập nhật trạng thái nhà xe ${reasonFor.name}`);
      setReasonFor(null);
      setStatusReason('');
      await load();
    } catch (e2) {
      toast('error', errMsg(e2));
    } finally {
      setBusy(false);
    }
  }

  async function openOtp(t: TenantRow) {
    setOtpFor({ id: t.id, name: t.name });
    setOtpPhone('');
    setOtpOnce(null);
    setOtpBusy(true);
    try {
      setInvites(await ownerInviteStatus(t.id));
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setOtpBusy(false);
    }
  }

  async function sendOtpInvite(e: FormEvent) {
    e.preventDefault();
    if (!otpFor) return;
    if (!PHONE_RE.test(otpPhone.replace(/\s+/g, ''))) return toast('error', 'Số điện thoại phải gồm 10 số, bắt đầu bằng 0');
    setOtpBusy(true);
    try {
      const res = await inviteOwner(otpFor.id, otpPhone.replace(/\s+/g, ''));
      setOtpOnce(res.otp_once);
      setInvites(await ownerInviteStatus(otpFor.id));
    } catch (e2) {
      toast('error', errMsg(e2));
    } finally {
      setOtpBusy(false);
    }
  }

  async function revokeInvite(id: string) {
    if (!otpFor) return;
    setOtpBusy(true);
    try {
      await revokeOwnerInvite(id);
      setInvites(await ownerInviteStatus(otpFor.id));
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setOtpBusy(false);
    }
  }

  async function createOwner(e: FormEvent, tenantId: string) {
    e.preventDefault();
    if (!PHONE_RE.test(ownerForm.phone)) return toast('error', 'Số điện thoại phải gồm 10 số, bắt đầu bằng 0');
    if (ownerForm.password.length < MIN_PASSWORD) return toast('error', `Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
    const w = weakPassword(ownerForm.password);
    if (w) return toast('error', w);
    setBusy(true);
    try {
      await createTenantOwner({ tenantId, phone: ownerForm.phone, fullName: ownerForm.name, password: ownerForm.password });
      toast('ok', `Đã tạo Chủ nhà xe`);
      setOwnerForm({ name: '', phone: '', password: '' });
      setOwnerOpen(null);
      await load();
    } catch (e2) {
      toast('error', errMsg(e2));
    } finally {
      setBusy(false);
    }
  }

  async function openAiKey(t: TenantRow) {
    setAiKeyFor({ id: t.id, name: t.name });
    setAiKeyInput('');
    setAiSecretStatus(null);
    setAiBusy(true);
    try {
      const rows = await listInfrastructure();
      setAiProviders(
        rows.filter((r) => r.category_code === 'ai_providers' && r.provider_id)
          .map((r) => ({ id: r.provider_id!, name: r.provider_name ?? r.provider_display_name ?? '' })),
      );
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setAiBusy(false);
    }
  }

  async function refreshAiSecret() {
    if (!aiKeyFor || aiProviders.length === 0) return;
    try {
      setAiSecretStatus(await tenantProviderSecretStatus(aiProviders[0].id, aiKeyFor.id));
    } catch (e) {
      toast('error', errMsg(e));
    }
  }

  async function saveAiKey(e: FormEvent) {
    e.preventDefault();
    if (!aiKeyFor || aiProviders.length === 0) return;
    if (aiKeyInput.trim().length < 16) return toast('error', 'API Key quá ngắn hoặc để trống');
    setAiBusy(true);
    try {
      const res = await setTenantProviderSecret(aiProviders[0].id, aiKeyFor.id, aiKeyInput.trim());
      toast('ok', `Đã lưu key riêng của tenant vào kho bí mật (${res.masked})`);
      setAiKeyInput('');
      await refreshAiSecret();
    } catch (e2) {
      toast('error', errMsg(e2));
    } finally {
      setAiBusy(false);
    }
  }

  async function revokeAiKey() {
    if (!aiKeyFor || aiProviders.length === 0) return;
    setAiBusy(true);
    try {
      await revokeTenantProviderSecret(aiProviders[0].id, aiKeyFor.id);
      toast('ok', 'Đã thu hồi key riêng của tenant');
      await refreshAiSecret();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setAiBusy(false);
    }
  }

  async function testAiKey() {
    if (!aiKeyFor || aiProviders.length === 0) return;
    setAiBusy(true);
    try {
      const res = await testProviderKey(aiProviders[0].id);
      toast(res.status === 'ok' ? 'ok' : 'error', `Kiểm tra key: ${res.message ?? res.status}`);
      await refreshAiSecret();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setAiBusy(false);
    }
  }

  const setField = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.target.value });

  const setOwnerField = (k: keyof typeof ownerForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setOwnerForm({ ...ownerForm, [k]: e.target.value });

  return (
    <section className="card">
      <div className="item-head">
        <h2>Quản lý doanh nghiệp</h2>
        <button className="btn small" onClick={() => setOpenCreate(true)}>+ Tạo nhà xe</button>
      </div>
      {tenants.length === 0 && <p className="muted">Chưa có nhà xe nào.</p>}
      <ul className="list">
        {tenants.map((t) => (
          <li key={t.id} className="item">
            <div className="item-head">
              <div>
                <b>{t.name}</b> <span className="muted">· {t.code}</span>
                <span className={`badge ${t.status}`}>{badge(t.status)}</span>
                {!t.has_owner && <span className="muted small">· Chưa có Chủ nhà xe</span>}
              </div>
              <div className="actions actions-sm">
                <button
                  className="btn small"
                  onClick={() => toggleStatus(t)}
                  title={t.status === 'active' ? 'Tạm ngưng nhà xe' : 'Kích hoạt nhà xe'}
                >
                  {t.status === 'active' ? 'Tạm ngưng' : 'Kích hoạt'}
                </button>
                {!t.has_owner && (
                  <>
                    <button className="btn small link" onClick={() => void openOtp(t)}
                            title="Mời chủ nhà xe qua mã OTP — chủ nhà xe tự xác minh mới nhận quyền">
                      Mời chủ qua OTP
                    </button>
                    <button className="btn small link" onClick={() => setOwnerOpen(t.id)}>
                      Tạo Chủ nhà xe
                    </button>
                    <button className="btn small link" onClick={() => void openAiKey(t)}
                            title="API Key AI riêng của tenant — không dùng chung key nền tảng">
                      Key AI riêng
                    </button>
                  </>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {openCreate && (
        <form className="form" onSubmit={submitTenant}>
          <h3>Tạo nhà xe mới</h3>
          <div className="grid2">
            <label>
              Mã nhà xe
              <input value={form.code} onChange={setField('code')} pattern="[a-z0-9\-]{2,40}" required />
            </label>
            <label>
              Tên nhà xe
              <input value={form.name} onChange={setField('name')} required />
            </label>
            <label>
              Tên pháp lý
              <input value={form.legalName} onChange={setField('legalName')} />
            </label>
            <label>
              Mã số thuế
              <input value={form.taxCode} onChange={setField('taxCode')} />
            </label>
          </div>
          <button className="btn primary" disabled={busy}>{busy ? 'Đang tạo…' : 'Tạo nhà xe'}</button>
          <button className="btn" type="button" onClick={() => setOpenCreate(false)}>Hủy</button>
        </form>
      )}
      {otpFor && (
        <div className="form">
          <h3>Mời Chủ nhà xe qua OTP · {otpFor.name}</h3>
          {otpOnce ? (
            <div className="form">
              <p>Mã xác minh cho chủ nhà xe (hiển thị <b>một lần</b>, hết hạn sau 10 phút):</p>
              <p style={{ fontSize: '1.4rem', letterSpacing: 4 }}><b>{otpOnce}</b></p>
              <p className="muted small">Chuyển mã cho người được mời qua kênh liên hệ. Người đó đăng nhập ứng dụng TMS bằng tài khoản cá nhân và nhập mã để nhận quyền Chủ nhà xe. Hệ thống không lưu mã gốc và không tự gán quyền thay người được mời.</p>
            </div>
          ) : (
            <form className="form" onSubmit={sendOtpInvite}>
              <label>
                Số điện thoại người được chỉ định làm Chủ nhà xe
                <input value={otpPhone} onChange={(e) => setOtpPhone(e.target.value)} inputMode="tel" required />
              </label>
              <button className="btn primary" disabled={otpBusy}>{otpBusy ? 'Đang tạo lời mời…' : 'Tạo lời mời + mã OTP'}</button>
            </form>
          )}
          {invites.length > 0 && (
            <ul className="list">
              {invites.map((iv) => (
                <li key={iv.id} className="item">
                  <div className="item-head">
                    <div>
                      <b>{iv.phone_masked}</b>{' '}
                      <span className={`badge ${iv.status === 'verified' ? 'ok' : iv.status === 'pending' ? 'warn' : 'muted'}`}>
                        {iv.status === 'pending' ? 'Chờ xác minh' : iv.status === 'verified' ? 'Đã xác minh' : 'Đã thu hồi'}
                      </span>
                      {iv.status === 'pending' && <span className="muted small"> · số lần thử sai: {iv.otp_attempts}</span>}
                    </div>
                    <div className="actions actions-sm">
                      {iv.status === 'pending' && (
                        <button className="btn small link" disabled={otpBusy} onClick={() => void revokeInvite(iv.id)}>Thu hồi</button>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <button className="btn link" onClick={() => setOtpFor(null)}>Đóng</button>
        </div>
      )}
      {reasonFor && (
        <form className="form" onSubmit={submitStatusWithReason}>
          <h3>{reasonFor.next === 'suspended' ? 'Tạm ngưng nhà xe' : 'Chuyển sang chờ kích hoạt'} · {reasonFor.name}</h3>
          <label>
            Lý do (bắt buộc, ghi vào nhật ký nền tảng)
            <textarea value={statusReason} onChange={(e) => setStatusReason(e.target.value)} rows={2} required />
          </label>
          <p className="muted small">Nhà xe bị tạm ngưng sẽ bị chặn đăng nhập và request nghiệp vụ mới; dữ liệu không bị xóa.</p>
          <div className="actions actions-sm">
            <button className="btn primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Xác nhận'}</button>
            <button className="btn" type="button" onClick={() => setReasonFor(null)}>Hủy</button>
          </div>
        </form>
      )}
      {ownerOpen && (
        <form className="form" onSubmit={(e) => createOwner(e, ownerOpen)}>
          <h3>Tạo Chủ nhà xe</h3>
          <div className="grid2">
            <label>
              Họ tên
              <input value={ownerForm.name} onChange={setOwnerField('name')} required />
            </label>
            <label>
              Số điện thoại
              <input value={ownerForm.phone} onChange={setOwnerField('phone')} inputMode="tel" required />
            </label>
            <label>
              Mật khẩu ban đầu
              <input type="password" value={ownerForm.password} onChange={setOwnerField('password')} autoComplete="new-password" required />
            </label>
          </div>
          <button className="btn primary" disabled={busy}>{busy ? 'Đang tạo…' : 'Tạo Chủ nhà xe'}</button>
          <button className="btn" type="button" onClick={() => setOwnerOpen(null)}>Hủy</button>
        </form>
      )}
      {aiKeyFor && (
        <form className="form" onSubmit={saveAiKey}>
          <h3>API Key AI riêng · {aiKeyFor.name}</h3>
          <p className="muted small">
            Mỗi tenant dùng key riêng (không dùng chung key nền tảng). Key chỉ lưu vào Vault,
            giao diện chỉ thấy dạng che.
          </p>
          {aiProviders.length === 0 ? (
            <p className="muted">Chưa có provider AI.</p>
          ) : (
            <div className="grid2">
              <label>
                Provider AI
                <input value={aiProviders[0].name} disabled />
              </label>
              <label>
                Trạng thái key riêng của tenant
                <input
                  value={aiSecretStatus
                    ? `${aiSecretStatus.status} · ${aiSecretStatus.masked ?? ''}${aiSecretStatus.secret_in_vault ? ' · Đã lưu' : ' · Chưa lưu'}`
                    : 'Chưa biết'}
                  disabled
                />
              </label>
            </div>
          )}
          <label>
            API Key (đặt mới / thay thế)
            <input
              type="password"
              value={aiKeyInput}
              onChange={(e) => setAiKeyInput(e.target.value)}
              autoComplete="new-password"
              placeholder="Dán key mới để thay thế key cũ"
            />
          </label>
          <div className="actions actions-sm">
            <button className="btn primary" disabled={aiBusy}>{aiBusy ? 'Đang xử lý…' : 'Lưu key riêng'}</button>
            <button className="btn" type="button" disabled={aiBusy || aiProviders.length === 0} onClick={() => void testAiKey()}>
              Kiểm tra key
            </button>
            <button className="btn" type="button" disabled={aiBusy || aiProviders.length === 0} onClick={() => void revokeAiKey()}>
              Thu hồi key
            </button>
            <button className="btn" type="button" onClick={() => setAiKeyFor(null)}>Hủy</button>
          </div>
        </form>
      )}
    </section>
  );
}
