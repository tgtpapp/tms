/** Quản lý doanh nghiệp (Tenant Management).
 *  Vòng đời nhà xe: tạo, kích hoạt, tạm ngưng, xem chi tiết, tạo Chủ nhà xe.
 *  Không đọc hay sửa dữ liệu nghiệp vụ riêng tư bên trong nhà xe.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { MIN_PASSWORD, PHONE_RE, weakPassword } from '../lib/login';
import { rpc } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { createTenantOwner, errMsg, type TenantRow } from '../lib/superAdmin';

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
    setBusy(true);
    try {
      await rpc<void>('set_tenant_status', { p_tenant_id: t.id, p_status: next });
      toast('ok', `Đã ${next === 'active' ? 'kích hoạt' : 'tạm ngưng'} nhà xe ${t.name}`);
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
              <div className="actions" style={{ gap: 6 }}>
                <button
                  className="btn small"
                  onClick={() => toggleStatus(t)}
                  title={t.status === 'active' ? 'Tạm ngưng nhà xe' : 'Kích hoạt nhà xe'}
                >
                  {t.status === 'active' ? 'Tạm ngưng' : 'Kích hoạt'}
                </button>
                {!t.has_owner && (
                  <button className="btn small link" onClick={() => setOwnerOpen(t.id)}>
                    Tạo Chủ nhà xe
                  </button>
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
    </section>
  );
}
