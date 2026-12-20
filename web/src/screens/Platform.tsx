import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { config } from '../config';
import { MIN_PASSWORD, PHONE_RE, weakPassword } from '../lib/login';
import { adminUsers, errMsg, rpc, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';

interface TenantRow {
  id: string;
  code: string;
  name: string;
  status: string;
  has_owner: boolean;
}
interface GeminiPolicyRow {
  tenant_id: string;
  allowed_models: string[];
  active_model: string | null;
  connected: boolean;
}

/** Trang Super Admin: danh sách nhà xe, tạo nhà xe + Chủ nhà xe. */
export function PlatformScreen() {
  const toast = useToast();
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [geminiPolicies, setGeminiPolicies] = useState<GeminiPolicyRow[]>([]);
  const [form, setForm] = useState({ code: config.tenantCode, name: '', ownerName: '', ownerPhone: '', ownerPassword: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setTenants(await rpc<TenantRow[]>('platform_tenants')); } catch (e) { toast('error', errMsg(e)); }
    try { setGeminiPolicies(await rpc<GeminiPolicyRow[]>('platform_tenant_gemini_models')); }
    catch (e) { toast('error', `Không tải được cấu hình model Gemini: ${errMsg(e)}`); }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!PHONE_RE.test(form.ownerPhone)) return toast('error', 'Số điện thoại phải gồm 10 số, bắt đầu bằng 0');
    if (form.ownerPassword.length < MIN_PASSWORD) return toast('error', `Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
    { const w = weakPassword(form.ownerPassword); if (w) return toast('error', w); }
    setBusy(true);
    try {
      const tenantId = await rpc<string>('create_tenant', { p_code: form.code, p_name: form.name });
      await adminUsers({ action: 'create_tenant_owner', tenant_id: tenantId, phone: form.ownerPhone,
                         full_name: form.ownerName, password: form.ownerPassword });
      toast('ok', `Đã tạo nhà xe ${form.name}. Mã đăng nhập: ${form.code.trim().toLowerCase()}`);
      setForm({ code: '', name: '', ownerName: '', ownerPhone: '', ownerPassword: '' });
      await load();
    } catch (e2) {
      toast('error', errMsg(e2));
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="page">
      <header className="topbar">
        <div>
          <b>{config.appName}</b> <span className="muted">· Super Admin</span>
        </div>
        <button className="btn link" onClick={() => void supabase.auth.signOut()}>Đăng xuất</button>
      </header>
      <main className="content">
        <section className="card">
          <h2>Nhà xe ({tenants.length})</h2>
          {tenants.length === 0 && <p className="muted">Chưa có nhà xe nào.</p>}
          <ul className="list">
            {tenants.map((t) => <TenantItem key={t.id} tenant={t}
              geminiPolicy={geminiPolicies.find((p) => p.tenant_id === t.id)}
              onDone={() => void load()} />)}
          </ul>
        </section>
        <form className="card form" onSubmit={submit}>
          <h2>Tạo nhà xe mới</h2>
          <label>Mã nhà xe (chữ thường, số, gạch ngang)
            <input value={form.code} onChange={set('code')} pattern="[a-z0-9-]{2,40}" required />
          </label>
          <label>Tên nhà xe
            <input value={form.name} onChange={set('name')} required />
          </label>
          <h3>Chủ nhà xe</h3>
          <label>Họ tên chủ nhà xe
            <input value={form.ownerName} onChange={set('ownerName')} required />
          </label>
          <label>Số điện thoại chủ nhà xe
            <input value={form.ownerPhone} onChange={set('ownerPhone')} inputMode="tel" required />
          </label>
          <label>Mật khẩu ban đầu
            <input type="password" value={form.ownerPassword} onChange={set('ownerPassword')} autoComplete="new-password" required />
          </label>
          <button className="btn primary" disabled={busy}>{busy ? 'Đang tạo…' : 'Tạo nhà xe'}</button>
        </form>
      </main>
    </div>
  );
}

/** Một nhà xe trong danh sách + nút thêm Chủ nhà xe (chỉ khi nhà xe chưa có Chủ: tạo nhà xe xong mà chưa tạo được chủ). */
function TenantItem({ tenant, geminiPolicy, onDone }: {
  tenant: TenantRow; geminiPolicy?: GeminiPolicyRow; onDone: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', phone: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [modelsText, setModelsText] = useState((geminiPolicy?.allowed_models ?? []).join(', '));
  const [modelsBusy, setModelsBusy] = useState(false);

  useEffect(() => {
    setModelsText((geminiPolicy?.allowed_models ?? []).join(', '));
  }, [geminiPolicy?.allowed_models?.join('|')]);

  async function saveGeminiModels() {
    const models = [...new Set(modelsText.split(/[,;\n]/).map((value) => value.trim()).filter(Boolean))];
    if (models.length === 0) return toast('error', 'Nhập ít nhất một model Gemini được duyệt.');
    if (models.some((value) => !['gemini-3.8-flash', 'gemini-3.5-flash-lite'].includes(value))) {
      return toast('error', 'Chỉ cho phép Gemini 3.8 Flash và Gemini 3.5 Flash-Lite trong danh sách miễn phí đã duyệt.');
    }
    setModelsBusy(true);
    try {
      await rpc('platform_set_tenant_gemini_models', { p_tenant: tenant.id, p_models: models });
      toast('ok', `Đã lưu danh sách model Gemini cho ${tenant.name}`);
      onDone();
    } catch (error) {
      toast('error', errMsg(error));
    } finally {
      setModelsBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!PHONE_RE.test(f.phone)) return toast('error', 'Số điện thoại phải gồm 10 số, bắt đầu bằng 0');
    if (f.password.length < MIN_PASSWORD) return toast('error', `Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
    { const w = weakPassword(f.password); if (w) return toast('error', w); }
    setBusy(true);
    try {
      await adminUsers({ action: 'create_tenant_owner', tenant_id: tenant.id, phone: f.phone,
                         full_name: f.name, password: f.password });
      toast('ok', `Đã tạo Chủ nhà xe cho ${tenant.name}`);
      setF({ name: '', phone: '', password: '' });
      setOpen(false);
      onDone();
    } catch (e2) {
      toast('error', errMsg(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="item">
      <div className="item-head">
        <div>
          <b>{tenant.name}</b> <span className="muted">· {tenant.code}</span>
          <span className={`badge ${tenant.status}`}>{tenant.status === 'active' ? 'Hoạt động' : tenant.status}</span>
        </div>
        {!tenant.has_owner && <button className="btn small" onClick={() => setOpen(!open)}>Thêm Chủ nhà xe</button>}
      </div>
      <section className="form" style={{ marginTop: 12 }}>
        <h3>Model Gemini được phép</h3>
        <p className="muted small">
          {geminiPolicy?.connected
            ? `Đã kết nối · model đang dùng: ${geminiPolicy.active_model ?? 'chưa xác định'}`
            : 'Chưa kết nối API Key riêng. Có thể phê duyệt danh sách trước khi nhà xe kết nối.'}
        </p>
        <label>Danh sách model miễn phí được duyệt (phân cách bằng dấu phẩy)
          <textarea rows={2} value={modelsText} onChange={(e) => setModelsText(e.target.value)}
            placeholder="gemini-3.5-flash-lite, gemini-3.8-flash" />
        </label>
        <p className="muted small">Chỉ chấp nhận Gemini 3.8 Flash và Gemini 3.5 Flash-Lite. Đây là hai model có giá token đầu vào/đầu ra miễn phí theo bảng giá Google tại thời điểm rà soát. Super Admin vẫn phải kiểm tra dự án Google của nhà xe đang ở Free Tier; nếu dự án bật billing hoặc không đủ điều kiện Free Tier thì Google có thể tính phí hoặc từ chối hạn mức.</p>
        <button type="button" className="btn" disabled={modelsBusy}
          onClick={() => void saveGeminiModels()}>{modelsBusy ? 'Đang lưu…' : 'Lưu danh sách model'}</button>
      </section>
      {open && !tenant.has_owner && (
        <form className="form" onSubmit={submit}>
          <div className="grid2">
            <label>Họ tên<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
            <label>Số điện thoại<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value.trim() })} inputMode="tel" required /></label>
            <label>Mật khẩu ban đầu<input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" required /></label>
          </div>
          <button className="btn primary" disabled={busy}>{busy ? 'Đang tạo…' : 'Tạo Chủ nhà xe'}</button>
        </form>
      )}
    </li>
  );
}
