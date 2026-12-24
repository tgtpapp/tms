/** Quản lý hạ tầng - SA07.
 *  Không phụ thuộc nhà cung cấp; bí mật chỉ đi qua Vault phía máy chủ.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useToast } from '../lib/toast';
import {
  invokeInfra,
  listInfrastructure,
  platformWriteAudit,
  type InfraRow,
  type InfraHealthResult,
} from '../lib/superAdmin';
import { formatPlatformError, platformStatusLabel, platformTypeLabel } from '../lib/platformLocale';

function infraLabel(value: string | null | undefined): string {
  const raw = value?.trim() ?? '';
  const fallback = /[À-ỹĐđ]/.test(raw) ? raw : 'Khác';
  return platformTypeLabel(raw, fallback);
}

function statusBadge(status: string | null) {
  const key = status ?? 'pending';
  const classes: Record<string, string> = {
    ok: 'ok', healthy: 'ok', degraded: 'warn', down: 'err', failed: 'err',
    pending: 'muted', queued: 'muted', unknown: 'muted', not_configured: 'muted',
  };
  return <span className={`infra-status ${classes[key] ?? 'muted'}`}>{platformStatusLabel(key)}</span>;
}

export function SuperAdminInfrastructure() {
  const toast = useToast();
  const [rows, setRows] = useState<InfraRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [openAdd, setOpenAdd] = useState(false);
  const [addForm, setAddForm] = useState({
    category_id: '', name: '', display_name: '', adapter_type: '',
    component_name: '', component_type: '', endpoint: '', config: '{}', reason: '',
  });

  const load = useCallback(async () => {
    try { setRows(await listInfrastructure()); }
    catch (e) { toast('error', 'Không tải được hạ tầng: ' + formatPlatformError(e)); }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const categories = new Map<string, { id: string; code: string; name: string; providers: Map<string, {
    id: string; name: string; display: string; adapter: string; endpoint: string | null;
    active: boolean; components: InfraRow[];
  }> }>();
  for (const r of rows) {
    let cat = categories.get(r.category_id);
    if (!cat) {
      cat = { id: r.category_id, code: r.category_code, name: r.category_name, providers: new Map() };
      categories.set(r.category_id, cat);
    }
    if (r.provider_id) {
      let prov = cat.providers.get(r.provider_id);
      if (!prov) {
        prov = { id: r.provider_id, name: r.provider_name ?? '', display: r.provider_display_name ?? '',
          adapter: r.adapter_type ?? '', endpoint: r.endpoint, active: r.provider_is_active !== false, components: [] };
        cat.providers.set(r.provider_id, prov);
      }
      if (r.component_id) prov.components.push(r);
    }
  }

  async function submitAdd(e: FormEvent) {
    e.preventDefault();
    if (!addForm.reason.trim()) return toast('error', 'Nhập lý do thêm nhà cung cấp hạ tầng');
    setBusy(true);
    try {
      await invokeInfra<void>({
        action: 'create_provider', category_id: addForm.category_id, name: addForm.name.trim(),
        display_name: addForm.display_name.trim(), adapter_type: addForm.adapter_type.trim(),
        component_name: addForm.component_name.trim(), component_type: addForm.component_type.trim(),
        endpoint: addForm.endpoint.trim() || null, config: addForm.config ? JSON.parse(addForm.config) : {},
        credentials: [],
      });
      await platformWriteAudit({ action: 'create', entity: 'infrastructure_providers', detail: {
        category_id: addForm.category_id, name: addForm.name.trim(), display_name: addForm.display_name.trim(),
        adapter_type: addForm.adapter_type.trim(), endpoint: addForm.endpoint.trim() || null, reason: addForm.reason.trim(),
      } });
      toast('ok', 'Đã thêm nhà cung cấp ' + addForm.display_name);
      setAddForm({ category_id: '', name: '', display_name: '', adapter_type: '', component_name: '',
        component_type: '', endpoint: '', config: '{}', reason: '' });
      setOpenAdd(false);
      await load();
    } catch (e2) { toast('error', formatPlatformError(e2)); }
    finally { setBusy(false); }
  }

  async function checkHealth(componentId: string) {
    if (!componentId) return toast('error', 'Không có thành phần hợp lệ để kiểm tra');
    setBusy(true);
    try {
      const res = await invokeInfra<InfraHealthResult>({ action: 'check_health', component_id: componentId });
      toast(res.status === 'ok' ? 'ok' : 'error', 'Kết quả kiểm tra: ' +
        platformStatusLabel(res.status) + ' · ' +
        (res.status === 'ok' ? 'Kết nối bình thường.' : formatPlatformError(res.message)));
      await load();
    } catch (e) { toast('error', formatPlatformError(e)); }
    finally { setBusy(false); }
  }

  async function checkProvider(components: InfraRow[]) {
    const ids = [...new Set(components.map(c => c.component_id).filter((id): id is string => !!id))];
    if (!ids.length) return toast('error', 'Nhà cung cấp chưa có thành phần để kiểm tra');
    setBusy(true);
    let passed = 0, failed = 0;
    try {
      for (const componentId of ids) {
        try {
          const result = await invokeInfra<InfraHealthResult>({ action: 'check_health', component_id: componentId });
          if (result.status === 'ok') passed++; else failed++;
        } catch { failed++; }
      }
      toast(failed === 0 ? 'ok' : 'error', `Đã kiểm tra ${ids.length} thành phần: ${passed} bình thường, ${failed} cần xử lý.`);
      await load();
    } finally { setBusy(false); }
  }

  async function setProviderActive(provider: { id: string; display: string; active: boolean }) {
    setBusy(true);
    try {
      await invokeInfra<void>({ action: 'update_provider', provider_id: provider.id, is_active: !provider.active });
      await platformWriteAudit({ action: provider.active ? 'deactivate' : 'activate',
        entity: 'infrastructure_providers', entityId: provider.id,
        detail: { display_name: provider.display, is_active: !provider.active } });
      toast('ok', provider.active ? 'Đã tạm ngưng nhà cung cấp' : 'Đã kích hoạt nhà cung cấp');
      await load();
    } catch (e) { toast('error', formatPlatformError(e)); }
    finally { setBusy(false); }
  }

  const setField = (k: keyof typeof addForm) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) => setAddForm({ ...addForm, [k]: e.target.value });

  return (
    <section className="card">
      <div className="item-head">
        <h2>Quản lý hạ tầng</h2>
        <button className="btn small" onClick={() => setOpenAdd(true)}>+ Thêm nhà cung cấp</button>
      </div>
      <p className="muted small">Quản lý nhà cung cấp và từng thành phần; bí mật chỉ được xử lý qua máy chủ/Vault.</p>
      {rows.length === 0 && <p className="muted">Chưa có danh mục hạ tầng nào.</p>}
      <ul className="list">
        {[...categories.values()].map(cat => (
          <li key={cat.code} className="item infra-category">
            <div className="item-head"><b>{infraLabel(cat.name)}</b></div>
            <ul className="list">
              {[...cat.providers.values()].map(prov => (
                <li key={prov.id} className="item infra-provider">
                  <div className="item-head">
                    <div>
                      <b>{prov.display || prov.name}</b> <span className="muted small">· {infraLabel(prov.adapter)}</span>
                      {!prov.active && <span className="infra-status warn">Đang tạm ngưng</span>}
                      {prov.endpoint && <span className="muted small"> · {prov.endpoint}</span>}
                    </div>
                    <div className="actions" style={{ gap: 6 }}>
                      <button className="btn small link" onClick={() => void checkProvider(prov.components)}
                        disabled={busy || !prov.active || !prov.components.length} title="Kiểm tra tất cả thành phần">
                        Kiểm tra tất cả
                      </button>
                      <button className="btn small link" onClick={() => void setProviderActive(prov)}
                        disabled={busy} title={prov.active ? 'Tạm ngưng nhà cung cấp' : 'Kích hoạt nhà cung cấp'}>
                        {prov.active ? 'Tạm ngưng' : 'Kích hoạt'}
                      </button>
                    </div>
                  </div>
                  {prov.components.length === 0 && <div className="muted small" style={{ paddingLeft: 20 }}>Chưa có thành phần nào.</div>}
                  <ul className="list">
                    {prov.components.map(comp => (
                      <li key={comp.component_id ?? comp.id} className="item infra-component">
                        <div className="item-head">
                          <div>
                            <b>{comp.component_name}</b> <span className="muted small">· {infraLabel(comp.component_type)}</span>
                            {comp.endpoint && <span className="muted small"> · {comp.endpoint}</span>}
                          </div>
                          <div className="actions" style={{ gap: 6 }}>
                            {statusBadge(comp.status)}
                            <button className="btn small link" onClick={() => void checkHealth(comp.component_id ?? '')}
                              disabled={busy || !prov.active || !comp.component_id} title="Kiểm tra sức khỏe thành phần">
                              Kiểm tra
                            </button>
                          </div>
                        </div>
                        {comp.last_checked && <div className="muted small" style={{ paddingLeft: 20 }}>
                          Lần kiểm tra cuối: {new Date(comp.last_checked).toLocaleString('vi-VN')}
                        </div>}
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
          <h3>Thêm nhà cung cấp hạ tầng</h3>
          <label>Danh mục
            <select value={addForm.category_id} onChange={setField('category_id')} required>
              <option value="">Chọn danh mục</option>
              {[...categories.values()].map(c => <option key={c.id} value={c.id}>{infraLabel(c.name)}</option>)}
            </select>
          </label>
          <label>Tên nhà cung cấp (mã nội bộ)
            <input value={addForm.name} onChange={setField('name')} pattern="[a-z0-9_]{2,60}" required />
          </label>
          <label>Tên hiển thị
            <input value={addForm.display_name} onChange={setField('display_name')} required />
          </label>
          <label>Loại bộ tích hợp
            <input value={addForm.adapter_type} onChange={setField('adapter_type')} placeholder="Ví dụ: Cloudflare, Supabase, Neon, Amazon S3…" required />
          </label>
          <label>Tên thành phần cần giám sát
            <input value={addForm.component_name} onChange={setField('component_name')} placeholder="Ví dụ: API môi trường thật / Cơ sở dữ liệu" required />
          </label>
          <label>Loại thành phần (mã nội bộ)
            <input value={addForm.component_type} onChange={setField('component_type')} pattern="[a-z0-9_]{2,60}" required />
          </label>
          <label>Địa chỉ API mặc định
            <input value={addForm.endpoint} onChange={setField('endpoint')} placeholder="https://…" />
          </label>
          <label>Cấu hình kỹ thuật (JSON, không chứa bí mật)
            <textarea value={addForm.config} onChange={setField('config')} rows={3} />
          </label>
          <label>Lý do thay đổi (bắt buộc)
            <textarea value={addForm.reason} onChange={setField('reason')} rows={2} required />
          </label>
          <p className="muted small">Khóa API được quản lý riêng qua Vault; lý do được ghi vào nhật ký kiểm toán.</p>
          <button className="btn primary" disabled={busy}>{busy ? 'Đang thêm…' : 'Thêm nhà cung cấp'}</button>
          <button className="btn" type="button" onClick={() => setOpenAdd(false)}>Hủy</button>
        </form>
      )}
    </section>
  );
}
