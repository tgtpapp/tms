import { useCallback, useEffect, useMemo, useState } from 'react';
import { listTenants, type TenantRow } from '../lib/superAdmin';
import {
  listAiChecks, listAiProviders, listPlatformAiModels, listTenantAiAllocations,
  removePlatformAiModel, revokeTenantAiAllocation, saveAiProvider, savePlatformAiModel,
  setAiProviderStatus, setPlatformAiModelEnabled, setTenantAiAllocation, testTenantAiConnection,
  type AiCapability, type AiCheckRow, type AiCheckStatus, type AiPricingClass,
  type PlatformAiModel, type PlatformAiProvider, type TenantAiAllocation,
} from '../lib/superAdminAi';
import { formatPlatformError, platformCapabilityLabel, platformPlanLabel } from '../lib/platformLocale';

type Tab = 'providers' | 'models' | 'allocation' | 'history';

const CAPABILITIES: AiCapability[] = ['text', 'image', 'audio', 'embedding'];

const PRICING_LABEL: Record<AiPricingClass, string> = {
  free: 'Miễn phí (đã xác minh)',
  paid: 'Trả phí (có bảng giá)',
  unverified: 'Chưa xác minh giá',
};

const CHECK_LABEL: Record<AiCheckStatus, string> = {
  ok: 'Kết nối tốt',
  degraded: 'Suy giảm / bị chặn',
  down: 'Không kết nối được',
};

// Mẫu phân bổ theo gói dịch vụ: chỉ chọn model MIỄN PHÍ đã xác minh (và model chưa xác minh
// giá khi gói cho phép), KHÔNG bao giờ tự cấp model trả phí.
const PLAN_TEMPLATE: Record<'trial' | 'basic' | 'premium', { quota: number; allowUnverified: boolean; capabilities: AiCapability[] }> = {
  trial: { quota: 300, allowUnverified: false, capabilities: ['text'] },
  basic: { quota: 3000, allowUnverified: false, capabilities: ['text', 'image'] },
  premium: { quota: 20000, allowUnverified: true, capabilities: ['text', 'image', 'audio'] },
};

const emptyModel = {
  provider: 'gemini',
  model_id: '',
  capability: 'text' as AiCapability,
  free_tier: false,
  enabled: false,
  fallback_priority: 100,
  free_source_url: null as string | null,
  price_source_url: null as string | null,
  notes: null as string | null,
};

interface AllocationDraft {
  enabled: boolean;
  allowedModels: string[];
  allowPaidModels: boolean;
  allowUnverifiedModels: boolean;
  quota: string;
  notes: string;
}

function draftFrom(row: TenantAiAllocation, plan: TenantRow['subscription_plan']): AllocationDraft {
  return {
    enabled: row.policy_enabled,
    allowedModels: row.allowed_models ?? [],
    allowPaidModels: row.allow_paid_models,
    allowUnverifiedModels: row.allow_unverified_models,
    quota: row.monthly_request_quota ? String(row.monthly_request_quota) : '',
    notes: `${platformPlanLabel(plan)} · ${row.code}`,
  };
}

function modelsForPlan(models: PlatformAiModel[], plan: TenantRow['subscription_plan']): string[] {
  const template = PLAN_TEMPLATE[plan];
  const picked = models
    .filter((m) => m.enabled && template.capabilities.includes(m.capability))
    .filter((m) => m.pricing_class === 'free' || (template.allowUnverified && m.pricing_class === 'unverified'))
    .sort((a, b) => a.capability.localeCompare(b.capability) || a.fallback_priority - b.fallback_priority)
    .map((m) => m.model_id);
  return Array.from(new Set(picked)).slice(0, 20);
}

export function SuperAdminAiModels() {
  const [tab, setTab] = useState<Tab>('providers');
  const [providers, setProviders] = useState<PlatformAiProvider[]>([]);
  const [models, setModels] = useState<PlatformAiModel[]>([]);
  const [allocations, setAllocations] = useState<TenantAiAllocation[]>([]);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [checks, setChecks] = useState<AiCheckRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [providerForm, setProviderForm] = useState({
    code: 'gemini',
    display_name: 'Google Gemini',
    adapter: 'gemini',
    notes: '',
    pricing_source_url: 'https://ai.google.dev/pricing',
  });
  const [modelForm, setModelForm] = useState(emptyModel);
  const [editingTenant, setEditingTenant] = useState<string | null>(null);
  const [draft, setDraft] = useState<AllocationDraft | null>(null);
  const [checkResult, setCheckResult] = useState<{ tenantId: string; text: string; status: AiCheckStatus } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [providerRows, modelRows, allocationRows, tenantRows, checkRows] = await Promise.all([
        listAiProviders(),
        listPlatformAiModels(),
        listTenantAiAllocations(),
        listTenants(),
        listAiChecks(null, 50),
      ]);
      setProviders(providerRows);
      setModels(modelRows);
      setAllocations(allocationRows);
      setTenants(tenantRows);
      setChecks(checkRows);
    } catch (e) {
      setError(formatPlatformError(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const planByTenant = useMemo(() => {
    const map = new Map<string, TenantRow['subscription_plan']>();
    for (const tenant of tenants) map.set(tenant.id, tenant.subscription_plan);
    return map;
  }, [tenants]);

  const allocatableModels = useMemo(
    () => models.filter((m) => m.enabled && providers.some((p) => p.code === m.provider && p.status === 'active' && p.runtime_supported)),
    [models, providers],
  );

  function guard(target: () => void) {
    return () => target();
  }

  async function run(action: () => Promise<void>, successMessage: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(successMessage);
      await refresh();
    } catch (e) {
      setError(formatPlatformError(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitProvider(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => {
      await saveAiProvider({
        code: providerForm.code.trim(),
        displayName: providerForm.display_name.trim(),
        adapter: providerForm.adapter.trim(),
        notes: providerForm.notes,
        pricingSourceUrl: providerForm.pricing_source_url,
      });
    }, 'Đã lưu nhà cung cấp. Chỉ provider có bộ chuyển đổi runtime mới bật được model.');
  }

  async function submitModel(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => {
      await savePlatformAiModel({
        ...modelForm,
        model_id: modelForm.model_id.trim(),
        free_source_url: modelForm.free_tier ? modelForm.free_source_url?.trim() || null : null,
      });
      setModelForm(emptyModel);
    }, 'Đã lưu mô hình. Thay đổi có hiệu lực ở lượt xử lý kế tiếp của runtime.');
  }

  function openAllocation(row: TenantAiAllocation) {
    const plan = planByTenant.get(row.tenant_id) ?? 'trial';
    setEditingTenant(row.tenant_id);
    setDraft(draftFrom(row, plan));
    setCheckResult(null);
  }

  async function saveAllocation(row: TenantAiAllocation) {
    if (!draft) return;
    if (draft.allowedModels.length === 0) {
      setError('Phải chọn ít nhất một model, hoặc dùng chức năng thu hồi để ngừng cấp AI.');
      return;
    }
    const quota = draft.quota.trim() === '' ? null : Number(draft.quota);
    if (quota !== null && (!Number.isInteger(quota) || quota < 1 || quota > 10_000_000)) {
      setError('Hạn mức phải là số nguyên từ 1 đến 10.000.000 lượt/tháng (để trống = không giới hạn).');
      return;
    }
    await run(async () => {
      await setTenantAiAllocation({
        tenantId: row.tenant_id,
        allowedModels: draft.allowedModels,
        allowPaidModels: draft.allowPaidModels,
        allowUnverifiedModels: draft.allowUnverifiedModels,
        monthlyRequestQuota: quota,
        enabled: draft.enabled,
        notes: draft.notes,
      });
      setEditingTenant(null);
      setDraft(null);
    }, `Đã cấp phát AI cho ${row.name}. Runtime dùng đúng danh sách này.`);
  }

  async function revokeAllocation(row: TenantAiAllocation) {
    const reason = window.prompt(`Lý do thu hồi quyền dùng AI của ${row.name}:`, 'Thu hồi theo yêu cầu quản trị');
    if (!reason?.trim()) return;
    await run(async () => {
      await revokeTenantAiAllocation(row.tenant_id, reason);
      setEditingTenant(null);
      setDraft(null);
    }, `Đã thu hồi AI của ${row.name}. Runtime sẽ từ chối ngay lượt gọi kế tiếp.`);
  }

  async function runCheck(row: TenantAiAllocation) {
    setBusy(true);
    setError(null);
    setNotice(null);
    setCheckResult(null);
    try {
      const result = await testTenantAiConnection(row.tenant_id, 'text');
      setCheckResult({
        tenantId: row.tenant_id,
        status: result.status,
        text: `${CHECK_LABEL[result.status]} · ${result.model ?? 'chưa có model'} · ${result.latency_ms}ms${
          result.http_status ? ` · HTTP ${result.http_status}` : ''
        } — ${result.message}`,
      });
      setChecks(await listAiChecks(null, 50));
    } catch (e) {
      setError(formatPlatformError(e));
    } finally {
      setBusy(false);
    }
  }

  const activeProviderCodes = providers.filter((p) => p.status === 'active' && p.runtime_supported).map((p) => p.code);

  return (
    <section className="super-admin-section" aria-labelledby="platform-ai-title">
      <div className="section-heading">
        <div>
          <h2 id="platform-ai-title">Nhà cung cấp &amp; mô hình AI</h2>
          <p>
            Một nguồn cấu hình duy nhất: nhà cung cấp → model → kiểm tra kết nối → hạn mức → cấp cho nhà xe → runtime dùng đúng cấu hình đó.
            Giao diện chỉ hiển thị provider/model mà runtime thực sự dùng được.
          </p>
        </div>
        <button className="btn" type="button" onClick={() => void refresh()} disabled={loading || busy}>Làm mới</button>
      </div>

      <div role="tablist" aria-label="Khu vực cấp phát AI" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {([
          ['providers', 'Nhà cung cấp'],
          ['models', 'Mô hình & hạn mức miễn phí'],
          ['allocation', 'Cấp phát cho nhà xe'],
          ['history', 'Lịch sử kiểm tra'],
        ] as Array<[Tab, string]>).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'btn primary' : 'btn'}
            type="button"
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <div className="notice notice-error" role="alert">{error}</div>}
      {notice && <div className="notice notice-success" role="status">{notice}</div>}
      {loading && <p role="status">Đang tải cấu hình AI…</p>}

      {tab === 'providers' && (
        <div>
          <div className="notice notice-warn" role="note">
            Provider chưa có bộ chuyển đổi runtime (cột “Runtime”) không thể bật model — nhờ vậy giao diện không bao giờ hiển thị model mà runtime không gọi được.
            Khóa API của từng nhà xe nằm trong Vault và chỉ runtime máy chủ đọc được.
          </div>

          <form
            onSubmit={(event) => void submitProvider(event)}
            className="super-admin-form"
            style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', padding: 16, border: '1px solid var(--line)', borderRadius: 12, marginTop: 12 }}
          >
            <label>Mã provider<input required maxLength={40} pattern="[a-z][a-z0-9_\-]{1,39}" value={providerForm.code} onChange={(e) => setProviderForm((v) => ({ ...v, code: e.target.value }))} /></label>
            <label>Tên hiển thị<input required maxLength={80} value={providerForm.display_name} onChange={(e) => setProviderForm((v) => ({ ...v, display_name: e.target.value }))} /></label>
            <label>Bộ chuyển đổi runtime<input required maxLength={40} value={providerForm.adapter} onChange={(e) => setProviderForm((v) => ({ ...v, adapter: e.target.value }))} placeholder="gemini" /></label>
            <label>URL bảng giá<input type="url" pattern="https://.*" value={providerForm.pricing_source_url} onChange={(e) => setProviderForm((v) => ({ ...v, pricing_source_url: e.target.value }))} /></label>
            <label style={{ gridColumn: '1 / -1' }}>Ghi chú<textarea maxLength={500} value={providerForm.notes} onChange={(e) => setProviderForm((v) => ({ ...v, notes: e.target.value }))} /></label>
            <div style={{ gridColumn: '1 / -1' }}>
              <button className="btn primary" type="submit" disabled={busy}>Lưu nhà cung cấp</button>
            </div>
          </form>

          <div style={{ overflowX: 'auto', marginTop: 16 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Provider</th><th>Runtime</th><th>Năng lực</th><th>Phạm vi khóa</th>
                  <th>Model bật/tổng</th><th>Trạng thái</th><th>Kiểm tra gần nhất</th><th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {providers.map((p) => (
                  <tr key={p.code}>
                    <td><strong>{p.display_name}</strong><br /><code>{p.code}</code> · {p.adapter}</td>
                    <td>{p.runtime_supported ? 'Có bộ chuyển đổi' : 'Chưa hỗ trợ'}</td>
                    <td>{(p.capabilities ?? []).map((c) => platformCapabilityLabel(c)).join(', ') || '—'}</td>
                    <td>{p.credential_scope === 'tenant' ? 'Khóa riêng từng nhà xe' : 'Khóa nền tảng'}</td>
                    <td>{p.runtime_model_count}/{p.model_count}</td>
                    <td>{p.status === 'active' ? 'Hoạt động' : 'Đã tắt'}</td>
                    <td>
                      {p.last_check_status ? CHECK_LABEL[p.last_check_status] : 'Chưa kiểm tra'}
                      {p.last_checked_at ? <><br /><small>{new Date(p.last_checked_at).toLocaleString()}</small></> : null}
                    </td>
                    <td>
                      <button
                        className="btn small"
                        type="button"
                        disabled={busy}
                        onClick={guard(() => {
                          const reason = window.prompt(
                            p.status === 'active' ? `Lý do tắt ${p.display_name} (sẽ tắt toàn bộ model của provider):` : `Lý do bật lại ${p.display_name}:`,
                            p.status === 'active' ? 'Ngừng dùng provider' : 'Provider hoạt động trở lại',
                          );
                          if (!reason?.trim()) return;
                          void run(
                            () => setAiProviderStatus(p.code, p.status === 'active' ? 'disabled' : 'active', reason),
                            p.status === 'active'
                              ? `Đã tắt ${p.display_name}: model của provider tự động tắt, runtime ngừng dùng.`
                              : `Đã bật lại ${p.display_name}. Cần bật lại model trước khi runtime dùng được.`,
                          );
                        })}
                      >
                        {p.status === 'active' ? 'Tắt' : 'Bật'}
                      </button>
                    </td>
                  </tr>
                ))}
                {!loading && providers.length === 0 && <tr><td colSpan={8}>Chưa có nhà cung cấp nào.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'models' && (
        <div>
          <div className="notice notice-warn" role="note">
            Miễn phí / trả phí / chưa xác minh giá là cột do database sinh từ dữ liệu thật, không suy đoán theo tên model.
            Hạn mức miễn phí vẫn phụ thuộc dự án Google của từng nhà xe: nếu dự án đang bật thanh toán, Google vẫn tính phí.
          </div>

          <form
            onSubmit={(event) => void submitModel(event)}
            className="super-admin-form"
            style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', padding: 16, border: '1px solid var(--line)', borderRadius: 12, marginTop: 12 }}
          >
            <label>
              Nhà cung cấp
              <select value={modelForm.provider} onChange={(e) => setModelForm((v) => ({ ...v, provider: e.target.value }))}>
                {providers.map((p) => (
                  <option key={p.code} value={p.code} disabled={p.status !== 'active' || !p.runtime_supported}>
                    {p.display_name}{p.runtime_supported ? '' : ' (chưa có runtime)'}{p.status === 'active' ? '' : ' (đang tắt)'}
                  </option>
                ))}
              </select>
            </label>
            <label>Mã mô hình<input required maxLength={100} pattern="[a-z0-9][a-z0-9._\-]{0,99}" value={modelForm.model_id} onChange={(e) => setModelForm((v) => ({ ...v, model_id: e.target.value }))} placeholder="gemini-3.5-flash-lite" /></label>
            <label>
              Năng lực
              <select value={modelForm.capability} onChange={(e) => setModelForm((v) => ({ ...v, capability: e.target.value as AiCapability }))}>
                {CAPABILITIES.map((c) => <option key={c} value={c}>{platformCapabilityLabel(c)}</option>)}
              </select>
            </label>
            <label>Thứ tự ưu tiên dự phòng<input type="number" min={0} max={10000} value={modelForm.fallback_priority} onChange={(e) => setModelForm((v) => ({ ...v, fallback_priority: Number(e.target.value) }))} /></label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={modelForm.enabled} onChange={(e) => setModelForm((v) => ({ ...v, enabled: e.target.checked }))} />Đang bật
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={modelForm.free_tier} onChange={(e) => setModelForm((v) => ({ ...v, free_tier: e.target.checked, free_source_url: e.target.checked ? v.free_source_url : null }))} />Đã xác minh thuộc hạn mức miễn phí
            </label>
            {modelForm.free_tier && (
              <label style={{ gridColumn: '1 / -1' }}>
                URL nguồn giá chính thức (bắt buộc khi đánh dấu miễn phí)
                <input required type="url" pattern="https://.*" value={modelForm.free_source_url ?? ''} onChange={(e) => setModelForm((v) => ({ ...v, free_source_url: e.target.value }))} placeholder="https://..." />
              </label>
            )}
            <label style={{ gridColumn: '1 / -1' }}>
              URL bảng giá (để phân loại “trả phí”, bỏ trống nếu chưa xác minh)
              <input type="url" pattern="https://.*" value={modelForm.price_source_url ?? ''} onChange={(e) => setModelForm((v) => ({ ...v, price_source_url: e.target.value }))} placeholder="https://..." />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>Ghi chú<textarea maxLength={500} value={modelForm.notes ?? ''} onChange={(e) => setModelForm((v) => ({ ...v, notes: e.target.value }))} /></label>
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8 }}>
              <button className="btn primary" type="submit" disabled={busy}>Lưu mô hình</button>
              {modelForm.model_id && <button className="btn" type="button" onClick={() => setModelForm(emptyModel)}>Nhập lại</button>}
            </div>
          </form>

          <div style={{ overflowX: 'auto', marginTop: 16 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Nhà cung cấp / Mô hình</th><th>Năng lực</th><th>Phân loại giá</th><th>Nguồn giá</th>
                  <th>Trạng thái</th><th>Ưu tiên</th><th>Kiểm tra</th><th>Cập nhật</th><th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {models.map((row) => {
                  const provider = providers.find((p) => p.code === row.provider);
                  const runtimeReady = Boolean(provider?.runtime_supported && provider.status === 'active');
                  return (
                    <tr key={row.id}>
                      <td><strong>{provider?.display_name ?? row.provider}</strong><br /><code>{row.model_id}</code></td>
                      <td>{platformCapabilityLabel(row.capability)}</td>
                      <td>{PRICING_LABEL[row.pricing_class] ?? row.pricing_class}</td>
                      <td>
                        {row.free_source_url && <a href={row.free_source_url} target="_blank" rel="noreferrer">Miễn phí</a>}
                        {row.free_source_url && row.price_source_url ? ' · ' : ''}
                        {row.price_source_url && <a href={row.price_source_url} target="_blank" rel="noreferrer">Bảng giá</a>}
                        {!row.free_source_url && !row.price_source_url ? '—' : ''}
                      </td>
                      <td>
                        {row.enabled ? 'Bật' : 'Tắt'}
                        {row.enabled && !runtimeReady ? <><br /><small>Provider đang tắt</small></> : null}
                      </td>
                      <td>{row.fallback_priority}</td>
                      <td>
                        {row.last_check_status ? CHECK_LABEL[row.last_check_status] : '—'}
                        {row.last_checked_at ? <><br /><small>{new Date(row.last_checked_at).toLocaleString()}</small></> : null}
                      </td>
                      <td>{row.updated_at ? new Date(row.updated_at).toLocaleString() : '—'}</td>
                      <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          className="btn small"
                          type="button"
                          onClick={() => setModelForm({
                            provider: row.provider,
                            model_id: row.model_id,
                            capability: row.capability,
                            free_tier: row.free_tier,
                            enabled: row.enabled,
                            fallback_priority: row.fallback_priority,
                            free_source_url: row.free_source_url,
                            price_source_url: row.price_source_url,
                            notes: row.notes,
                          })}
                        >
                          Sửa
                        </button>
                        <button
                          className="btn small"
                          type="button"
                          disabled={busy}
                          onClick={() => void run(
                            () => setPlatformAiModelEnabled(row.provider, row.model_id, row.capability, !row.enabled),
                            row.enabled ? 'Đã tắt mô hình.' : 'Đã bật mô hình.',
                          )}
                        >
                          {row.enabled ? 'Tắt' : 'Bật'}
                        </button>
                        <button
                          className="btn small"
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (!window.confirm(`Xoá ${row.model_id} khỏi danh mục? Không xoá được model đang cấp cho nhà xe.`)) return;
                            void run(
                              () => removePlatformAiModel(row.provider, row.model_id, row.capability),
                              'Đã xoá mô hình khỏi danh mục.',
                            );
                          }}
                        >
                          Xoá
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {!loading && models.length === 0 && <tr><td colSpan={9}>Chưa có mô hình nào được đăng ký.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'allocation' && (
        <div>
          <div className="notice notice-warn" role="note">
            Cấp phát theo từng nhà xe: chọn model → đặt hạn mức → lưu → kiểm tra kết nối. Không tự cấp model trả phí;
            model “chưa xác minh giá” chỉ dùng được khi bật cờ cho phép tường minh. Thu hồi không xoá dữ liệu nghiệp vụ.
          </div>
          {activeProviderCodes.length === 0 && (
            <div className="notice notice-error" role="alert">
              Không có nhà cung cấp nào đang hoạt động và có bộ chuyển đổi runtime — chưa thể cấp phát AI.
            </div>
          )}

          <div style={{ overflowX: 'auto', marginTop: 12 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Nhà xe</th><th>Gói</th><th>Cấp phát</th><th>Model được cấp</th><th>Hạn mức tháng</th>
                  <th>Sử dụng tháng</th><th>Kết nối</th><th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {allocations.map((row) => {
                  const plan = planByTenant.get(row.tenant_id) ?? 'trial';
                  const used = Number(row.month_requests ?? 0);
                  const quotaText = row.monthly_request_quota ? `${used}/${row.monthly_request_quota}` : `${used}/không giới hạn`;
                  return (
                    <tr key={row.tenant_id}>
                      <td><strong>{row.name}</strong><br /><code>{row.code}</code> · {row.tenant_status}</td>
                      <td>{platformPlanLabel(plan)}</td>
                      <td>{row.policy_enabled ? (row.quota_blocked ? 'Bị chặn do hạn mức' : 'Đang cấp') : 'Chưa cấp'}</td>
                      <td>{(row.allowed_models ?? []).length ? row.allowed_models.join(', ') : '—'}</td>
                      <td>{row.monthly_request_quota ?? 'Không giới hạn'}</td>
                      <td>{quotaText}{Number(row.month_failures ?? 0) > 0 ? ` · ${row.month_failures} lỗi` : ''}</td>
                      <td>{row.connected ? (row.active_model ?? 'Đã kết nối') : 'Chưa kết nối khóa'}</td>
                      <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button className="btn small" type="button" onClick={() => openAllocation(row)}>Phân bổ</button>
                        <button className="btn small" type="button" disabled={busy} onClick={() => void runCheck(row)}>Kiểm tra kết nối</button>
                        {row.policy_enabled && (
                          <button className="btn small" type="button" disabled={busy} onClick={() => void revokeAllocation(row)}>Thu hồi</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!loading && allocations.length === 0 && <tr><td colSpan={8}>Chưa có nhà xe nào.</td></tr>}
              </tbody>
            </table>
          </div>

          {checkResult && (
            <div
              className={checkResult.status === 'ok' ? 'notice notice-success' : 'notice notice-warn'}
              role="status"
              style={{ marginTop: 12 }}
            >
              {CHECK_LABEL[checkResult.status]}: {checkResult.text}
            </div>
          )}

          {editingTenant && draft && (() => {
            const row = allocations.find((a) => a.tenant_id === editingTenant);
            if (!row) return null;
            const plan = planByTenant.get(row.tenant_id) ?? 'trial';
            return (
              <div className="super-admin-form" style={{ marginTop: 16, padding: 16, border: '1px solid var(--line)', borderRadius: 12 }}>
                <h3 style={{ marginTop: 0 }}>Cấp phát AI cho {row.name} ({row.code})</h3>
                <p>
                  Chỉ hiển thị model đang bật và provider có bộ chuyển đổi runtime. Danh sách này chính là danh sách runtime dùng.
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                  <button
                    className="btn small"
                    type="button"
                    onClick={() => setDraft((v) => v && ({
                      ...v,
                      allowedModels: modelsForPlan(models, plan),
                      quota: String(PLAN_TEMPLATE[plan].quota),
                      allowUnverifiedModels: PLAN_TEMPLATE[plan].allowUnverified,
                      allowPaidModels: false,
                    }))}
                  >
                    Áp mẫu theo gói {platformPlanLabel(plan)}
                  </button>
                  <small>Mẫu chỉ chọn model miễn phí đã xác minh{PLAN_TEMPLATE[plan].allowUnverified ? ' và model chưa xác minh giá' : ''}; không bao giờ cấp model trả phí.</small>
                </div>

                {CAPABILITIES.map((capability) => {
                  const options = allocatableModels.filter((m) => m.capability === capability);
                  if (options.length === 0) return null;
                  return (
                    <fieldset key={capability} style={{ border: '1px solid var(--line)', borderRadius: 8, marginBottom: 12 }}>
                      <legend>{platformCapabilityLabel(capability)}</legend>
                      {options.map((m) => {
                        const checked = draft.allowedModels.includes(m.model_id);
                        return (
                          <label key={`${m.provider}:${m.model_id}`} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => setDraft((v) => v && ({
                                ...v,
                                allowedModels: e.target.checked
                                  ? Array.from(new Set([...v.allowedModels, m.model_id]))
                                  : v.allowedModels.filter((x) => x !== m.model_id),
                              }))}
                            />
                            <code>{m.model_id}</code>
                            <small>{PRICING_LABEL[m.pricing_class]} · ưu tiên {m.fallback_priority}</small>
                            {m.pricing_class === 'paid' && !draft.allowPaidModels && <small>(bị từ chối vì chưa cho phép model trả phí)</small>}
                          </label>
                        );
                      })}
                    </fieldset>
                  );
                })}

                <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>
                  <label>Hạn mức lượt/tháng (để trống = không giới hạn)
                    <input type="number" min={1} max={10000000} value={draft.quota} onChange={(e) => setDraft((v) => v && ({ ...v, quota: e.target.value }))} />
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft((v) => v && ({ ...v, enabled: e.target.checked }))} />Cho phép nhà xe dùng AI
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input type="checkbox" checked={draft.allowPaidModels} onChange={(e) => setDraft((v) => v && ({ ...v, allowPaidModels: e.target.checked }))} />Cho phép model trả phí (tính chi phí)
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input type="checkbox" checked={draft.allowUnverifiedModels} onChange={(e) => setDraft((v) => v && ({ ...v, allowUnverifiedModels: e.target.checked }))} />Cho phép model chưa xác minh giá
                  </label>
                  <label style={{ gridColumn: '1 / -1' }}>Ghi chú cấp phát
                    <input maxLength={500} value={draft.notes} onChange={(e) => setDraft((v) => v && ({ ...v, notes: e.target.value }))} />
                  </label>
                </div>

                <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  <button className="btn primary" type="button" disabled={busy} onClick={() => void saveAllocation(row)}>Lưu cấp phát</button>
                  <button className="btn" type="button" disabled={busy} onClick={() => void runCheck(row)}>Kiểm tra kết nối</button>
                  <button className="btn" type="button" onClick={() => { setEditingTenant(null); setDraft(null); }}>Đóng</button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {tab === 'history' && (
        <div>
          <div className="notice notice-warn" role="note">
            Lịch sử kiểm tra kết nối do máy chủ ghi (không chứa khóa API). Dùng để biết provider/nhà xe có phục hồi sau sự cố hay không.
          </div>
          <div style={{ overflowX: 'auto', marginTop: 12 }}>
            <table className="table">
              <thead>
                <tr><th>Thời điểm</th><th>Phạm vi</th><th>Provider</th><th>Model</th><th>Nhà xe</th><th>Kết quả</th><th>Độ trễ</th><th>HTTP</th><th>Ghi chú</th></tr>
              </thead>
              <tbody>
                {checks.map((row) => (
                  <tr key={row.id}>
                    <td>{new Date(row.checked_at).toLocaleString()}</td>
                    <td>{row.scope === 'tenant_key' ? 'Khóa của nhà xe' : row.scope === 'model' ? 'Model' : 'Provider'}</td>
                    <td>{row.provider}</td>
                    <td>{row.model_id ? <code>{row.model_id}</code> : '—'}</td>
                    <td>{row.tenant_code ?? '—'}</td>
                    <td>{CHECK_LABEL[row.status]}</td>
                    <td>{row.latency_ms != null ? `${row.latency_ms}ms` : '—'}</td>
                    <td>{row.http_status ?? '—'}</td>
                    <td>{row.message ?? '—'}</td>
                  </tr>
                ))}
                {!loading && checks.length === 0 && <tr><td colSpan={9}>Chưa có lần kiểm tra nào.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
