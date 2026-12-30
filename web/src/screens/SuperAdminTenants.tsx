/** Quản lý doanh nghiệp (Tenant Management).
 *  Vòng đời nhà xe: tạo, kích hoạt, tạm ngưng, xem chi tiết, tạo Chủ nhà xe.
 *  Không đọc hay sửa dữ liệu nghiệp vụ riêng tư bên trong nhà xe.
 *  Kiểm tra trạng thái khóa API trong kho bí mật theo nhà xe (không trả plaintext).
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { MIN_PASSWORD, PHONE_RE, weakPassword } from '../lib/login';
import { rpc } from '../lib/supabase';
import { useToast } from '../lib/toast';
import {
  createTenantOwner,
  createPlatformTenant,
  getTenantProvisioningStatus,
  setTenantSubscription,
  configureTenantGemini,
  disconnectTenantGemini,
  getProviderSecretStatus,
  listInfrastructure,
  type ProviderSecretStatus,
  type TenantProvisioningStatus,
  type TenantRow,
} from '../lib/superAdmin';
import { formatPlatformError, platformDateTimeInput, platformDateTimeToIso, platformScopeLabel, platformStatusLabel } from '../lib/platformLocale';
import { Modal } from '../components/Modal';

function badge(status: string) {
  const map: Record<string, string> = {
    active: 'Hoạt động',
    suspended: 'Tạm ngưng',
    pending: 'Chờ kích hoạt',
  };
  return map[status] ?? platformStatusLabel(status);
}

export function SuperAdminTenants() {
  const toast = useToast();
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [providers, setProviders] = useState<Array<{ id: string; name: string }>>([]);
  const [provisioningStatus, setProvisioningStatus] = useState<Record<string, TenantProvisioningStatus>>({});
  const [checkingProvisioning, setCheckingProvisioning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', legalName: '', taxCode: '', plan: 'trial' as 'trial' | 'basic' | 'premium', trialDays: '14', ownerName: '', ownerPhone: '', ownerPassword: '' });
  const [planTarget, setPlanTarget] = useState<TenantRow | null>(null);
  const [planForm, setPlanForm] = useState({ plan: 'basic' as 'trial' | 'basic' | 'premium', trialDays: '14', expiresAt: '', reason: '' });
  const [aiTarget, setAiTarget] = useState<TenantRow | null>(null);
  const [aiForm, setAiForm] = useState({ apiKey: '', model: 'gemini-3.5-flash-lite' });
  const [disconnectTarget, setDisconnectTarget] = useState<TenantRow | null>(null);
  const [openCreate, setOpenCreate] = useState(false);
  const [ownerOpen, setOwnerOpen] = useState<string | null>(null);
  const [ownerForm, setOwnerForm] = useState({ name: '', phone: '', password: '' });
  const [statusReason, setStatusReason] = useState('');
  const [pendingStatus, setPendingStatus] = useState<{ tenant: TenantRow; nextStatus: TenantRow['status'] } | null>(null);

  // Kiểm tra kho khóa API theo nhà xe
  const [secretCheck, setSecretCheck] = useState<{
    tenantId: string;
    providerId: string;
    status: ProviderSecretStatus | null;
    checking: boolean;
    error: string | null;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      setTenants(await rpc<TenantRow[]>('platform_tenants_admin_list'));
      setProvisioningStatus({}); // Recheck after any tenant/owner/plan/status refresh; never show stale READY.
    } catch (e) {
      toast('error', formatPlatformError(e));
      return;
    }

    // Danh sách provider chỉ phục vụ nút kiểm tra Vault; lỗi tải provider
    // không được chặn màn hình quản lý nhà xe.
    try {
      const infrastructureRows = await listInfrastructure();
      const providerMap = new Map<string, string>();
      for (const row of infrastructureRows) {
        if (row.provider_id) {
          providerMap.set(row.provider_id, row.provider_display_name || row.provider_name || row.provider_id);
        }
      }
      setProviders([...providerMap].map(([id, name]) => ({ id, name })));
    } catch (e) {
      setProviders([]);
      toast('error', 'Không tải được danh sách nhà cung cấp: ' + formatPlatformError(e));
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitTenant(e: FormEvent) {
    e.preventDefault();
    if (!/^[a-z0-9\-]{2,40}$/.test(form.code)) return toast('error', 'Mã nhà xe 2–40 ký tự: chữ thường, số, gạch ngang');
    if (form.name.trim() === '') return toast('error', 'Tên nhà xe không được để trống');
    if (!form.ownerName.trim()) return toast('error', 'Nhập họ tên Chủ nhà xe');
    if (!PHONE_RE.test(form.ownerPhone)) return toast('error', 'Số điện thoại Chủ nhà xe phải gồm 10 số, bắt đầu bằng 0');
    if (form.ownerPassword.length < MIN_PASSWORD) return toast('error', `Mật khẩu ban đầu tối thiểu ${MIN_PASSWORD} ký tự`);
    const passwordWarning = weakPassword(form.ownerPassword, form.ownerPhone);
    if (passwordWarning) return toast('error', passwordWarning);
    setBusy(true);
    try {
      const tenantId = await createPlatformTenant({
        code: form.code,
        name: form.name.trim(),
        legalName: form.legalName.trim(),
        taxCode: form.taxCode.trim(),
        plan: form.plan,
        trialDays: Number(form.trialDays),
      });
      setOpenCreate(false);
      setOwnerForm({ name: form.ownerName.trim(), phone: form.ownerPhone, password: form.ownerPassword });
      await load();

      try {
        await createTenantOwner({
          tenantId,
          phone: form.ownerPhone,
          fullName: form.ownerName.trim(),
          password: form.ownerPassword,
        });
        toast('ok', `Đã khởi tạo ${form.name}: tenant, vai trò/cấu hình mặc định và tài khoản Chủ nhà xe. Chủ nhà xe cần xác minh SMS để nhận quyền quản trị.`);
        setOwnerForm({ name: '', phone: '', password: '' });
        setOwnerOpen(null);
      } catch (ownerError) {
        // Reconcile before offering a retry: the Edge Function may have created
        // the account successfully while the response was lost in transit.
        let ownerAlreadyCreated = false;
        try {
          const latestTenants = await rpc<TenantRow[]>('platform_tenants_admin_list');
          setTenants(latestTenants);
          const latestTenant = latestTenants.find((tenant) => tenant.id === tenantId);
          ownerAlreadyCreated = !!latestTenant && (latestTenant.has_owner || latestTenant.owner_pending);
        } catch {
          // Keep the recovery form available when the reconciliation read fails.
        }
        if (ownerAlreadyCreated) {
          setOwnerOpen(null);
          setOwnerForm({ name: '', phone: '', password: '' });
          toast('error', `Tenant ${form.code} đã được tạo. Tài khoản Chủ có thể đã được tạo trước khi kết nối gián đoạn; kiểm tra trạng thái xác minh SMS trước khi thử lại để tránh tạo trùng. Chi tiết: ${formatPlatformError(ownerError)}`);
        } else {
          setOwnerOpen(tenantId);
          toast('error', `Tenant ${form.code} đã được tạo và khởi tạo nền, nhưng bước tạo tài khoản Chủ chưa hoàn tất: ${formatPlatformError(ownerError)}. Có thể tiếp tục tại biểu mẫu Chủ nhà xe; không tạo lại tenant.`);
        }
      }

      setForm({ code: '', name: '', legalName: '', taxCode: '', plan: 'trial', trialDays: '14', ownerName: '', ownerPhone: '', ownerPassword: '' });
      await load();
    } catch (e2) {
      toast('error', formatPlatformError(e2));
    } finally {
      setBusy(false);
    }
  }

  async function checkProvisioning(t: TenantRow) {
    setCheckingProvisioning(t.id);
    try {
      const status = await getTenantProvisioningStatus(t.id);
      setProvisioningStatus((current) => ({ ...current, [t.id]: status }));
      if (status.ready) {
        toast('ok', `Nhà xe ${t.name} đạt READY: ${status.catalog.permission_count} quyền thuộc ${status.catalog.module_count} nhóm chức năng.`);
      } else {
        const missing = status.checks.filter((check) => !check.passed).map((check) => check.label).join(', ');
        toast('error', `Nhà xe ${t.name} chưa sẵn sàng: ${missing}`);
      }
    } catch (error) {
      toast('error', 'Không kiểm tra được cấp phát nhà xe: ' + formatPlatformError(error));
    } finally {
      setCheckingProvisioning(null);
    }
  }

  function openPlanEditor(t: TenantRow) {
    setPlanTarget(t);
    setPlanForm({ plan: t.subscription_plan ?? 'basic', trialDays: '14', expiresAt: platformDateTimeInput(t.subscription_expires_at), reason: '' });
  }

  async function savePlan(e: FormEvent) {
    e.preventDefault();
    if (!planTarget) return;
    if (!planForm.reason.trim()) return toast('error', 'Nhập lý do thay đổi gói dịch vụ');
    if (planForm.plan === 'trial' && (!Number.isInteger(Number(planForm.trialDays)) || Number(planForm.trialDays) < 1 || Number(planForm.trialDays) > 365)) return toast('error', 'Thời hạn dùng thử phải từ 1 đến 365 ngày');
    const expiresAt = platformDateTimeToIso(planForm.expiresAt);
    if (planForm.expiresAt && !expiresAt) return toast('error', 'Ngày hết hạn không hợp lệ');
    setBusy(true);
    try {
      await setTenantSubscription({ tenantId: planTarget.id, plan: planForm.plan, trialDays: Number(planForm.trialDays), expiresAt, reason: planForm.reason.trim() });
      toast('ok', 'Đã cập nhật gói dịch vụ cho ' + planTarget.name);
      setPlanTarget(null);
      await load();
    } catch (e) { toast('error', formatPlatformError(e)); } finally { setBusy(false); }
  }

  async function saveGemini(e: FormEvent) {
    e.preventDefault();
    if (!aiTarget) return;
    const apiKey = aiForm.apiKey.trim();
    if (!apiKey) return toast('error', 'Nhập khóa API Gemini mới');
    if (!/^(?:AIza[0-9A-Za-z_-]{16,}|AQ\.[0-9A-Za-z_-]{16,})$/.test(apiKey)) return toast('error', 'Gemini API Key không đúng định dạng (bắt đầu bằng AIza… hoặc AQ.…)');
    setBusy(true);
    try {
      const result = await configureTenantGemini({ tenantId: aiTarget.id, apiKey, model: aiForm.model.trim() });
      toast('ok', 'Đã lưu cấu hình Gemini cho ' + aiTarget.name + ' · Mô hình: ' + result.model);
      setAiTarget(null);
      setAiForm({ apiKey: '', model: 'gemini-3.5-flash-lite' });
      await load();
    } catch (e) { toast('error', formatPlatformError(e)); } finally { setBusy(false); }
  }

  async function confirmDisconnectGemini() {
    if (!disconnectTarget) return;
    setBusy(true);
    try {
      await disconnectTenantGemini(disconnectTarget.id);
      toast('ok', 'Đã ngắt Gemini của ' + disconnectTarget.name);
      setDisconnectTarget(null);
      await load();
    } catch (e) { toast('error', formatPlatformError(e)); } finally { setBusy(false); }
  }

  async function toggleStatus(t: TenantRow) {
    const next = t.status === 'active' ? 'suspended' : 'active';
    setPendingStatus({ tenant: t, nextStatus: next });
    setStatusReason('');
  }

  async function confirmStatusChange() {
    if (!pendingStatus) return;
    if (statusReason.trim() === '') return toast('error', 'Bắt buộc nhập lý do khi thay đổi trạng thái nhà xe');
    const { tenant, nextStatus } = pendingStatus;
    setBusy(true);
    try {
      await rpc<void>('set_tenant_status', {
        p_tenant_id: tenant.id,
        p_status: nextStatus,
        p_reason: statusReason.trim(),
      });
      toast('ok', `Đã ${nextStatus === 'active' ? 'kích hoạt' : 'tạm ngưng'} nhà xe ${tenant.name}`);
      setPendingStatus(null);
      setStatusReason('');
      await load();
    } catch (e) {
      toast('error', formatPlatformError(e));
    } finally {
      setBusy(false);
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
      toast('ok', 'Đã tạo tài khoản Chủ nhà xe chờ xác minh. Người dùng đăng nhập bằng số điện thoại, mã nhà xe và mật khẩu ban đầu; sau đó xác minh SMS để nhận quyền Chủ nhà xe.');
      setOwnerForm({ name: '', phone: '', password: '' });
      setOwnerOpen(null);
      await load();
    } catch (e2) {
      toast('error', formatPlatformError(e2));
    } finally {
      setBusy(false);
    }
  }

  /** Kiểm tra trạng thái API Key Vault cho một tenant (không trả plaintext). */
  async function checkSecret(tenant: TenantRow, providerId: string) {
    setSecretCheck({ tenantId: tenant.id, providerId, status: null, checking: true, error: null });
    try {
      const status = await getProviderSecretStatus({ providerId, tenantId: tenant.id });
      setSecretCheck((prev) =>
        prev && prev.tenantId === tenant.id && prev.providerId === providerId
          ? { ...prev, status, checking: false, error: null }
          : prev
      );
    } catch (e) {
      setSecretCheck((prev) =>
        prev && prev.tenantId === tenant.id && prev.providerId === providerId
          ? {
              ...prev,
              status: null,
              checking: false,
              error: formatPlatformError(e),
            }
          : prev
      );
    }
  }

  const setField = (k: 'code' | 'name' | 'legalName' | 'taxCode' | 'trialDays' | 'ownerName' | 'ownerPhone' | 'ownerPassword') => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [k]: e.target.value });

  const setOwnerField = (k: keyof typeof ownerForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setOwnerForm({ ...ownerForm, [k]: e.target.value });

  const isChecking = (t: TenantRow, providerId: string) =>
    !!secretCheck &&
    secretCheck.tenantId === t.id &&
    secretCheck.providerId === providerId &&
    secretCheck.checking;

  const checkError = (t: TenantRow, providerId: string) =>
    !!secretCheck &&
    secretCheck.tenantId === t.id &&
    secretCheck.providerId === providerId &&
    !secretCheck.checking &&
    !!secretCheck.error
      ? secretCheck.error
      : null;

  const checkResult = (t: TenantRow, providerId: string) =>
    !!secretCheck &&
    secretCheck.tenantId === t.id &&
    secretCheck.providerId === providerId &&
    !secretCheck.checking &&
    !!secretCheck.status
      ? secretCheck.status
      : null;

  return (
    <section className="card">
      <div className="item-head">
        <h2>Danh sách doanh nghiệp</h2>
        <button className="btn small" onClick={() => setOpenCreate(true)}>+ Cấp phát nhà xe</button>
      </div>
      {tenants.length === 0 && <p className="muted">Chưa có nhà xe nào.</p>}
      <ul className="list">
        {tenants.map((t) => (
          <li key={t.id} className="item">
            <div className="item-head">
              <div>
                <b>{t.name}</b> <span className="muted">· {t.code}</span>
                <span className={`badge ${t.status}`}>{badge(t.status)}</span>
                {!t.has_owner && t.owner_pending && <span className="muted small">· Chờ hoàn tất xác minh SMS</span>}
                {!t.has_owner && !t.owner_pending && <span className="muted small">· Chưa có Chủ nhà xe</span>}
                <div className="muted small" style={{ marginTop: 5 }}>
                  Cấp phát: <b>{t.has_owner ? 'Chủ nhà xe đã nhận quyền' : t.owner_pending ? 'Chờ Chủ nhà xe xác minh SMS' : 'Chưa có tài khoản Chủ nhà xe'}</b>
                  {' · '}Gói: <b>{t.subscription_plan === 'trial' ? 'Dùng thử' : t.subscription_plan === 'premium' ? 'Cao cấp' : 'Cơ bản'}</b>
                  {t.subscription_plan === 'trial' && <> · Hết hạn: {t.trial_ends_at ? new Date(t.trial_ends_at).toLocaleDateString('vi-VN') : 'Chưa đặt'}</>}
                  {t.subscription_expires_at && <> · Gia hạn đến: {new Date(t.subscription_expires_at).toLocaleDateString('vi-VN')}</>}
                  {' · '}Gemini: <b>{t.gemini_connected ? 'Đã lưu khóa API · chưa xác minh' : 'Chưa cấu hình'}</b>{t.gemini_model ? ` · ${t.gemini_model}` : ''}
                </div>
              </div>
              <div className="actions" style={{ gap: 6 }}>
                <button className="btn small" onClick={() => openPlanEditor(t)}>Gói dịch vụ</button>
                <button className="btn small" onClick={() => void checkProvisioning(t)} disabled={checkingProvisioning === t.id}>
                  {checkingProvisioning === t.id ? 'Đang kiểm tra…' : 'Kiểm tra sẵn sàng'}
                </button>
                <button className="btn small" onClick={() => { setAiTarget(t); setAiForm({ apiKey: '', model: t.gemini_model || 'gemini-3.5-flash-lite' }); }}>Cấu hình Gemini</button>
                {t.gemini_connected && <button className="btn small danger" onClick={() => setDisconnectTarget(t)}>Ngắt Gemini</button>}
                <button
                  className="btn small"
                  onClick={() => toggleStatus(t)}
                  title={t.status === 'active' ? 'Tạm ngưng nhà xe' : 'Kích hoạt nhà xe'}
                >
                  {t.status === 'active' ? 'Tạm ngưng' : 'Kích hoạt'}
                </button>
                {!t.has_owner && !t.owner_pending && (
                  <button className="btn small link" onClick={() => setOwnerOpen(t.id)}>
                    Tạo Chủ nhà xe
                  </button>
                )}
                {providers.map((provider) => (
                  <button
                    key={provider.id}
                    className="btn small link"
                    onClick={() => void checkSecret(t, provider.id)}
                    title={`Kiểm tra trạng thái kho khóa API của ${provider.name} cho nhà xe này`}
                    disabled={isChecking(t, provider.id)}
                  >
                    {isChecking(t, provider.id) ? 'Đang kiểm tra…' : `Khóa API · ${provider.name}`}
                  </button>
                ))}
              </div>
            </div>
            {provisioningStatus[t.id] && (
              <div className="muted small" style={{ marginTop: 8, padding: 10, border: '1px solid var(--border)', borderRadius: 8 }}>
                <b>{provisioningStatus[t.id].ready ? 'READY · Đủ điều kiện sử dụng TMS' : 'BLOCKED · Chưa đủ điều kiện sử dụng TMS'}</b>
                {' · '}{provisioningStatus[t.id].catalog.permission_count} quyền / {provisioningStatus[t.id].catalog.module_count} nhóm chức năng
                <span className="muted"> · Kiểm tra lúc {new Date(provisioningStatus[t.id].checked_at).toLocaleString('vi-VN')}</span>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {provisioningStatus[t.id].checks.map((check) => (
                    <li key={check.code}>
                      <b>{check.passed ? 'PASS' : 'CHƯA ĐẠT'}</b> · {check.label}: {check.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {providers.map((provider) => {
              const status = checkResult(t, provider.id);
              const error = checkError(t, provider.id);
              if (!status && !error) return null;
              return (
                <div key={provider.id} className="muted small" style={{ paddingLeft: 20, marginTop: 4 }}>
                  {provider.name}: {error ? <span className="error-text">Lỗi kiểm tra khóa API: {error}</span> : (
                    <>
                      <b>{status?.has_secret ? 'Đã cấu hình' : 'Chưa có'}</b>{' · '}
                      Phạm vi: {platformScopeLabel(status?.scope)}{' · '}
                      Cập nhật: {status?.updated_at ? new Date(String(status.updated_at)).toLocaleString('vi-VN') : '—'}
                    </>
                  )}
                </div>
              );
            })}
          </li>
        ))}
      </ul>
      {openCreate && (
        <form className="form" onSubmit={submitTenant}>
          <h3>Cấp phát nhà xe mới</h3>
          <p className="muted small">SA sẽ tạo tenant và khởi tạo vai trò/cấu hình TMS mặc định ở backend, sau đó tạo tài khoản Chủ nhà xe. Chủ cần xác minh SMS để nhận quyền quản trị tenant. Nếu bước tạo Chủ gặp lỗi, tenant đã tạo sẽ được giữ lại để tiếp tục, không tạo trùng.</p>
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
            <label>
              Gói dịch vụ
              <select value={form.plan} onChange={(e) => setForm((v) => ({ ...v, plan: e.target.value as typeof v.plan }))}>
                <option value="trial">Dùng thử</option><option value="basic">Cơ bản</option><option value="premium">Cao cấp</option>
              </select>
            </label>
            {form.plan === 'trial' && <label>Thời hạn dùng thử (ngày)<input type="number" min="1" max="365" value={form.trialDays} onChange={setField('trialDays')} required /></label>}
            <label>Họ tên Chủ nhà xe<input value={form.ownerName} onChange={setField('ownerName')} autoComplete="name" required /></label>
            <label>Số điện thoại Chủ nhà xe<input value={form.ownerPhone} onChange={setField('ownerPhone')} inputMode="tel" autoComplete="tel" pattern="0[0-9]{9}" required /><span className="muted small">Số điện thoại này sẽ được dùng để đăng nhập và xác minh SMS nhận quyền Chủ.</span></label>
            <label>Mật khẩu ban đầu<input type="password" value={form.ownerPassword} onChange={setField('ownerPassword')} autoComplete="new-password" minLength={MIN_PASSWORD} required /></label>
          </div>
          <button className="btn primary" disabled={busy}>{busy ? 'Đang cấp phát…' : 'Cấp phát nhà xe & tài khoản Chủ'}</button>
          <button className="btn" type="button" onClick={() => { setOpenCreate(false); setForm((v) => ({ ...v, ownerPassword: '' })); }}>Hủy</button>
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
              <input aria-label="Số điện thoại" value={ownerForm.phone} onChange={setOwnerField('phone')} inputMode="tel" autoComplete="tel" required />
              <span className="muted small">Số này phải trùng số liên hệ nhà xe và sẽ được xác minh bằng SMS trước khi cấp quyền Chủ.</span>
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
      {planTarget && (
        <Modal title={'Gói dịch vụ · ' + planTarget.name} onClose={() => setPlanTarget(null)}>
          <form className="form" onSubmit={savePlan}>
            <label>Gói dịch vụ<select value={planForm.plan} onChange={(e) => setPlanForm(v => ({ ...v, plan: e.target.value as typeof v.plan }))}><option value="trial">Dùng thử</option><option value="basic">Cơ bản</option><option value="premium">Cao cấp</option></select></label>
            {planForm.plan === 'trial' ? <label>Thời hạn dùng thử (ngày)<input type="number" min="1" max="365" value={planForm.trialDays} onChange={(e) => setPlanForm(v => ({ ...v, trialDays: e.target.value }))} required /></label> : <label>Ngày hết hạn (để trống nếu không hết hạn)<input type="datetime-local" value={planForm.expiresAt} onChange={(e) => setPlanForm(v => ({ ...v, expiresAt: e.target.value }))} /></label>}
            <label>Lý do thay đổi (bắt buộc)<textarea rows={3} value={planForm.reason} onChange={(e) => setPlanForm(v => ({ ...v, reason: e.target.value }))} required /></label>
            <button className="btn primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu gói dịch vụ'}</button>
          </form>
        </Modal>
      )}
      {aiTarget && (
        <Modal title={'Cấu hình Gemini · ' + aiTarget.name} onClose={() => { setAiTarget(null); setAiForm({ apiKey: '', model: 'gemini-3.5-flash-lite' }); }}>
          <form className="form" onSubmit={saveGemini}>
            <p className="muted small">{aiTarget.gemini_connected ? `Đã lưu khóa API cho mô hình ${aiTarget.gemini_model || 'chưa rõ'} (chưa xác minh khóa còn hiệu lực). Nhập khóa API mới để thay thế.` : 'Nhà xe chưa cấu hình khóa API Gemini.'} Khóa API được lưu trực tiếp vào kho bí mật Supabase; không đọc lại hoặc hiển thị khóa đã lưu.</p>
            <label>Khóa API Gemini<input type="password" autoComplete="new-password" value={aiForm.apiKey} onChange={(e) => setAiForm(v => ({ ...v, apiKey: e.target.value }))} placeholder="AIza… hoặc AQ.…" required /></label>
            <label>Mô hình Gemini<input value={aiForm.model} onChange={(e) => setAiForm(v => ({ ...v, model: e.target.value }))} placeholder="gemini-3.5-flash-lite" required /></label>
            <button className="btn primary" disabled={busy}>{busy ? 'Đang lưu an toàn…' : 'Lưu cấu hình Gemini'}</button>
          </form>
        </Modal>
      )}
      {disconnectTarget && (
        <Modal title={'Ngắt Gemini · ' + disconnectTarget.name} onClose={() => setDisconnectTarget(null)}>
          <div className="form"><p>Ngắt kết nối sẽ xóa khóa bí mật Gemini của nhà xe khỏi kho lưu trữ an toàn. AI trong ứng dụng của nhà xe sẽ không còn dùng khóa này.</p><div style={{ display: 'flex', gap: 8 }}><button className="btn danger" disabled={busy} onClick={() => void confirmDisconnectGemini()}>{busy ? 'Đang ngắt…' : 'Xác nhận ngắt'}</button><button className="btn" onClick={() => setDisconnectTarget(null)}>Hủy</button></div></div>
        </Modal>
      )}
      {pendingStatus && (
        <Modal
          title={`Xác nhận ${pendingStatus.nextStatus === 'active' ? 'kích hoạt' : 'tạm ngưng'} nhà xe`}
          onClose={() => { setPendingStatus(null); setStatusReason(''); }}
        >
          <div className="form">
            <p>
              Bạn đang <b>{pendingStatus.nextStatus === 'active' ? 'kích hoạt' : 'tạm ngưng'}</b> nhà xe <b>{pendingStatus.tenant.name}</b> ({pendingStatus.tenant.code}).
            </p>
            <label>
              Lý do thay đổi trạng thái (bắt buộc)
              <textarea
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                rows={3}
                required
              />
            </label>
            <p className="muted small">Lý do sẽ được ghi vào nhật ký kiểm toán cấp nền tảng.</p>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button className="btn primary" disabled={busy || statusReason.trim() === ''} onClick={confirmStatusChange}>
                {busy ? 'Đang xử lý…' : 'Xác nhận'}
              </button>
              <button className="btn" type="button" onClick={() => { setPendingStatus(null); setStatusReason(''); }}>
                Hủy
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
