/** Quản lý doanh nghiệp (Tenant Management).
 *  Vòng đời nhà xe: tạo, kích hoạt, tạm ngưng, xem chi tiết, tạo Chủ nhà xe.
 *  Không đọc hay sửa dữ liệu nghiệp vụ riêng tư bên trong nhà xe.
 *  Kiểm tra trạng thái API Key Vault theo tenant (không trả plaintext).
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { MIN_PASSWORD, PHONE_RE, weakPassword } from '../lib/login';
import { rpc } from '../lib/supabase';
import { useToast } from '../lib/toast';
import {
  createTenantOwner,
  errMsg,
  getProviderSecretStatus,
  listInfrastructure,
  type ProviderSecretStatus,
  type TenantRow,
} from '../lib/superAdmin';
import { Modal } from '../components/Modal';

function badge(status: string) {
  const map: Record<string, string> = {
    active: 'Hoạt động',
    suspended: 'Tạm ngưng',
    pending: 'Chờ kích hoạt',
  };
  return map[status] ?? status;
}

export function SuperAdminTenants() {
  const toast = useToast();
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [providers, setProviders] = useState<Array<{ id: string; name: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', legalName: '', taxCode: '' });
  const [openCreate, setOpenCreate] = useState(false);
  const [ownerOpen, setOwnerOpen] = useState<string | null>(null);
  const [ownerForm, setOwnerForm] = useState({ name: '', phone: '', password: '' });
  const [statusReason, setStatusReason] = useState('');
  const [pendingStatus, setPendingStatus] = useState<{ tenant: TenantRow; nextStatus: TenantRow['status'] } | null>(null);

  // API Key Vault kiểm tra theo tenant
  const [secretCheck, setSecretCheck] = useState<{
    tenantId: string;
    providerId: string;
    status: ProviderSecretStatus | null;
    checking: boolean;
    error: string | null;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      setTenants(await rpc<TenantRow[]>('platform_tenants'));
    } catch (e) {
      toast('error', errMsg(e));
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
      toast('error', 'Không tải được danh sách nhà cung cấp: ' + errMsg(e));
    }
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
      toast('error', errMsg(e));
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
      toast('error', errMsg(e2));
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
              error: e instanceof Error ? e.message : String(e),
            }
          : prev
      );
    }
  }

  const setField = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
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
                {!t.has_owner && t.owner_pending && <span className="muted small">· Chờ hoàn tất xác minh SMS</span>}
                {!t.has_owner && !t.owner_pending && <span className="muted small">· Chưa có Chủ nhà xe</span>}
              </div>
              <div className="actions" style={{ gap: 6 }}>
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
                    title={`Kiểm tra trạng thái API Key Vault của ${provider.name} cho nhà xe này`}
                    disabled={isChecking(t, provider.id)}
                  >
                    {isChecking(t, provider.id) ? 'Đang kiểm tra…' : `API Key · ${provider.name}`}
                  </button>
                ))}
              </div>
            </div>
            {providers.map((provider) => {
              const status = checkResult(t, provider.id);
              const error = checkError(t, provider.id);
              if (!status && !error) return null;
              return (
                <div key={provider.id} className="muted small" style={{ paddingLeft: 20, marginTop: 4 }}>
                  {provider.name}: {error ? <span className="error-text">Lỗi kiểm tra API Key: {error}</span> : (
                    <>
                      <b>{status?.has_secret ? 'Đã cấu hình' : 'Chưa có'}</b>{' · '}
                      Scope: {status?.scope}{' · '}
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
