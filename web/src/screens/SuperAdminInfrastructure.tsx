/** Quản lý hạ tầng (Infrastructure Management) - Giai đoạn 2.
 *  Provider-independent: mỗi nhà cung cấp kết nối qua adapter/lớp tích hợp.
 *  Bib mật (credentials) không đọt trực tiếp từ frontend; chỉ gửi qua Edge Function.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useToast } from '../lib/toast';
import {
  invokeInfra, listInfrastructure, providerSecretStatus, revokeProviderSecret,
  setProviderSecret, testProviderKey, type InfraRow, type InfraHealthResult, type ProviderSecretStatus,
} from '../lib/superAdmin';

function infrastructureStatusLabel(status: string | null): string {
  const labels: Record<string, string> = {
    ok: 'Bình thường',
    degraded: 'Hoạt động không ổn định',
    down: 'Ngừng hoạt động',
    pending: 'Chờ kiểm tra',
  };
  return labels[status ?? 'pending'] ?? 'Chưa xác định';
}

function componentTypeLabel(value: string | null): string {
  if (!value) return 'Chưa phân loại';
  const labels: Record<string, string> = {
    frontend: 'Giao diện',
    backend: 'Máy chủ ứng dụng',
    database: 'Cơ sở dữ liệu',
    storage: 'Kho lưu trữ',
    auth: 'Xác thực',
    authentication: 'Xác thực',
    ai: 'Dịch vụ AI',
    worker: 'Tác vụ nền',
    edge_function: 'Chức năng Edge',
  };
  return labels[value.toLowerCase()] ?? 'Loại khác';
}

function statusBadge(status: string | null) {
  const map: Record<string, { label: string; cls: string }> = {
    ok: { label: 'Bình thường', cls: 'ok' },
    degraded: { label: 'Hoạt động không ổn định', cls: 'warn' },
    down: { label: 'Ngừng hoạt động', cls: 'err' },
    pending: { label: 'Chờ kiểm tra', cls: 'muted' },
  };
  const m = map[status ?? 'pending'] ?? { label: 'Chưa xác định', cls: 'muted' };
  return <span className={`infra-status ${m.cls}`}>{m.label}</span>;
}

export function SuperAdminInfrastructure() {
  const toast = useToast();
  const [rows, setRows] = useState<InfraRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [openAdd, setOpenAdd] = useState(false);
  const [addForm, setAddForm] = useState({
    category_id: '',
    name: '',
    display_name: '',
    adapter_type: '',
    endpoint: '',
    config: '{}',
  });
  // Trình quản lý API Key (Vault): không hiển thị lại key đã lưu, chỉ trạng thái dạng che.
  const [secretFor, setSecretFor] = useState<{ id: string; name: string } | null>(null);
  const [secretStatus, setSecretStatus] = useState<ProviderSecretStatus | null>(null);
  const [secretKeyInput, setSecretKeyInput] = useState('');
  const [secretBusy, setSecretBusy] = useState(false);

  const load = useCallback(async () => {
    try { setRows(await listInfrastructure()); } catch (e) { toast('error', 'Không tải hạ tầng: ' + (e instanceof Error ? e.message : String(e))); }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Nhóm theo category → provider → component
  const categories = new Map<string, { id: string; code: string; name: string; providers: Map<string, { id: string; name: string; display: string; adapter: string; endpoint: string | null; components: InfraRow[] }> }>();
  for (const r of rows) {
    let cat = categories.get(r.category_id);
    if (!cat) { cat = { id: r.category_id, code: r.category_code, name: r.category_name, providers: new Map() }; categories.set(r.category_id, cat); }
    if (r.provider_id) {
      let prov = cat.providers.get(r.provider_id);
      if (!prov) { prov = { id: r.provider_id, name: r.provider_name ?? '', display: r.provider_display_name ?? '', adapter: r.adapter_type ?? '', endpoint: r.endpoint, components: [] }; cat.providers.set(r.provider_id, prov); }
      if (r.component_id) prov.components.push(r);
    }
  }

  async function submitAdd(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await invokeInfra<void>({
        action: 'create_provider',
        category_id: addForm.category_id,
        name: addForm.name.trim(),
        display_name: addForm.display_name.trim(),
        adapter_type: addForm.adapter_type.trim(),
        endpoint: addForm.endpoint.trim() || null,
        config: addForm.config ? JSON.parse(addForm.config) : {},
        credentials: [],
      });
      toast('ok', `Đã thêm đơn vị cung cấp ${addForm.display_name}`);
      setAddForm({ category_id: '', name: '', display_name: '', adapter_type: '', endpoint: '', config: '{}' });
      setOpenAdd(false);
      await load();
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  }

  async function checkHealth(componentId: string) {
    setBusy(true);
    try {
      const res = await invokeInfra<InfraHealthResult>({ action: 'check_health', component_id: componentId });
      toast(res.status === 'ok' ? 'ok' : 'error', `Kết quả kiểm tra: ${infrastructureStatusLabel(res.status)} · ${res.message}`);
      await load();
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  }

  async function openSecret(provider: { id: string; name: string }) {
    setSecretFor(provider);
    setSecretKeyInput('');
    setSecretStatus(null);
    setSecretBusy(true);
    try {
      setSecretStatus(await providerSecretStatus(provider.id));
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      setSecretBusy(false);
    }
  }

  async function saveSecret(e: FormEvent) {
    e.preventDefault();
    if (!secretFor) return;
    if (secretKeyInput.trim().length < 16) return toast('error', 'API Key quá ngắn hoặc để trống');
    setSecretBusy(true);
    try {
      const res = await setProviderSecret(secretFor.id, secretKeyInput.trim());
      toast('ok', `Đã lưu key vào kho bí mật (${res.masked})${res.provider_active ? '' : ' — provider vẫn đang OFF'}`);
      setSecretKeyInput('');
      setSecretStatus(await providerSecretStatus(secretFor.id));
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setSecretBusy(false);
    }
  }

  async function testSecret() {
    if (!secretFor) return;
    setSecretBusy(true);
    try {
      const res = await testProviderKey(secretFor.id);
      toast(res.status === 'ok' ? 'ok' : 'error', `Kiểm tra key: ${infrastructureStatusLabel(res.status)} · ${res.message}`);
      setSecretStatus(await providerSecretStatus(secretFor.id));
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setSecretBusy(false);
    }
  }

  async function revokeSecret() {
    if (!secretFor) return;
    setSecretBusy(true);
    try {
      await revokeProviderSecret(secretFor.id);
      toast('ok', 'Đã thu hồi key: xóa secret trong kho và vô hiệu hóa metadata');
      setSecretStatus(await providerSecretStatus(secretFor.id));
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setSecretBusy(false);
    }
  }

  const setField = (k: keyof typeof addForm) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) =>
    setAddForm({ ...addForm, [k]: e.target.value });

  return (
    <section className="card">
      <div className="item-head">
        <h2>Quản lý hạ tầng</h2>
        <button className="btn small" onClick={() => setOpenAdd(true)}>+ Thêm đơn vị cung cấp</button>
      </div>
      <p className="muted small">Không phụ thuộc một nhà cung cấp: Cloudflare, Supabase, Neon, AWS S3… Mỗi nhà cung cấp được kết nối qua bộ tích hợp tương ứng. API Key được lưu vào kho bí mật (Supabase Vault) phía máy chủ; giao diện chỉ hiển thị trạng thái dạng che, không đọc lại key.</p>
      {rows.length === 0 && <p className="muted">Chưa có đơn vị cung cấp hạ tầng nào.</p>}
      <ul className="list">
        {[...categories.values()].map((cat) => (
          <li key={cat.code} className="item infra-category">
            <div className="item-head">
              <div>
                <b>{cat.name}</b> <span className="muted small">· {cat.code}</span>
              </div>
            </div>
            <ul className="list">
              {[...cat.providers.values()].map((prov) => (
                <li key={prov.name} className="item infra-provider">
                  <div className="item-head">
                    <div>
                      <b>{prov.display || prov.name}</b> <span className="muted small">· {prov.adapter}</span>
                      {prov.endpoint && <span className="muted small">· {prov.endpoint}</span>}
                    </div>
                    <div className="actions actions-sm">
                      <button
                        className="btn small link"
                        onClick={() => void openSecret({ id: prov.id, name: prov.display || prov.name })}
                        title="Lưu / kiểm tra / thu hồi API Key của nhà cung cấp (lưu trong kho bí mật)"
                      >
                        API Key
                      </button>
                      <button
                        className="btn small link"
                        onClick={() => checkHealth(prov.components[0]?.id ?? '')}
                        disabled={!prov.components.length}
                        title="Kiểm tra kết nối với nhà cung cấp"
                      >
                        Kiểm tra kết nối
                      </button>
                    </div>
                  </div>
                  {prov.components.length === 0 && (
                    <div className="muted small super-admin-indent">Chưa có thành phần nào.</div>
                  )}
                  <ul className="list">
                    {prov.components.map((comp) => (
                      <li key={comp.id} className="item infra-component">
                        <div className="item-head">
                          <div>
                            <b>{comp.component_name}</b> <span className="muted small">· {componentTypeLabel(comp.component_type)}</span>
                            {comp.endpoint && <span className="muted small">· {comp.endpoint}</span>}
                          </div>
                          <div className="actions actions-sm">
                            {statusBadge(comp.status)}
                            <button
                              className="btn small link"
                              onClick={() => checkHealth(comp.id)}
                              title="Kiểm tra tình trạng thành phần hạ tầng"
                            >
                              Kiểm tra
                            </button>
                          </div>
                        </div>
                        {comp.last_checked && (
                          <div className="muted small super-admin-indent">
                            Lần kiểm tra gần nhất: {new Date(comp.last_checked).toLocaleString('vi-VN')}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {openAdd && (
        <form className="form" onSubmit={submitAdd}>
          <h3>Thêm đơn vị cung cấp hạ tầng</h3>
          <label>
            Danh mục
            <select value={addForm.category_id} onChange={setField('category_id')} required>
              <option value="">Chọn danh mục</option>
              {[...categories.values()].map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
          <label>
            Mã đơn vị cung cấp
            <input value={addForm.name} onChange={setField('name')} pattern="[a-z0-9_]{2,60}" required />
          </label>
          <label>
            Tên hiển thị
            <input value={addForm.display_name} onChange={setField('display_name')} required />
          </label>
          <label>
            Loại bộ tích hợp
            <input value={addForm.adapter_type} onChange={setField('adapter_type')} placeholder="cloudflare, supabase, neon, s3…" required />
          </label>
          <label>
            Địa chỉ kết nối mặc định
            <input value={addForm.endpoint} onChange={setField('endpoint')} placeholder="https://…" />
          </label>
          <label>
            Cấu hình (JSON, không chứa thông tin bí mật)
            <textarea value={addForm.config} onChange={setField('config')} rows={3} placeholder="{}" />
          </label>
          <p className="muted small">Không nhập mã API hoặc khóa quản trị tại đây. Chức năng lưu thông tin bí mật chỉ được bật sau khi tích hợp kho khóa bảo mật.</p>
          <button className="btn primary" disabled={busy}>{busy ? 'Đang thêm…' : 'Thêm đơn vị cung cấp'}</button>
          <button className="btn" type="button" onClick={() => setOpenAdd(false)}>Hủy</button>
        </form>
      )}
      {secretFor && (
        <div className="form super-admin-secret-card">
          <h3>API Key · {secretFor.name}</h3>
          {secretBusy && !secretStatus ? (
            <p className="muted small">Đang đọc trạng thái…</p>
          ) : (
            secretStatus?.has_key ? (
              <ul className="muted small" style={{ margin: 0, paddingLeft: 18 }}>
                <li>Key đang lưu: <b>{secretStatus.masked}</b> ({secretStatus.status === 'active' ? 'đang hoạt động' : 'đã thu hồi'})</li>
                <li>Secret trong kho: {secretStatus.secret_in_vault ? 'có' : 'không còn'}</li>
                <li>Cập nhật lần cuối: {secretStatus.updated_at ? new Date(secretStatus.updated_at).toLocaleString('vi-VN') : '—'}</li>
                {secretStatus.last_test_status && (
                  <li>Kiểm tra gần nhất: {infrastructureStatusLabel(secretStatus.last_test_status)} · {secretStatus.last_test_message ?? ''} · {secretStatus.last_tested_at ? new Date(secretStatus.last_tested_at).toLocaleString('vi-VN') : ''}</li>
                )}
              </ul>
            ) : (
              <p className="muted small">Provider này chưa có API Key nào được lưu.</p>
            )
          )}
          <form className="form" onSubmit={saveSecret}>
            <label>
              API Key mới (không hiển thị lại sau khi lưu)
              <input type="password" value={secretKeyInput} onChange={(e) => setSecretKeyInput(e.target.value)}
                     autoComplete="off" placeholder="Dán API Key của nhà cung cấp…" />
            </label>
            <div className="actions actions-sm">
              <button className="btn primary" disabled={secretBusy}>{secretBusy ? 'Đang lưu…' : 'Lưu vào kho bí mật'}</button>
              <button type="button" className="btn" disabled={secretBusy || !secretStatus?.has_key} onClick={() => void testSecret()}>
                Kiểm tra kết nối
              </button>
              <button type="button" className="btn" disabled={secretBusy || !secretStatus?.has_key} onClick={() => void revokeSecret()}>
                Thu hồi key
              </button>
              <button type="button" className="btn link" onClick={() => setSecretFor(null)}>Đóng</button>
            </div>
            <p className="muted small">Lưu key không tự bật provider và không tự cấp cho nhà xe nào. Kiểm tra kết nối dùng lời gọi miễn phí (liệt kê model), không tạo nội dung tính phí.</p>
          </form>
        </div>
      )}
    </section>
  );
}
