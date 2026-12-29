import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  checkPlatformAiProvider,
  invokeInfra,
  listPlatformAiDispatchPolicies,
  listPlatformAiModels,
  listPlatformAiOperationLogs,
  listPlatformAiProviderStatus,
  savePlatformAiDispatchPolicy,
  savePlatformAiModel,
  setProviderSecret,
  type AiConnectionStatus,
  type PlatformAiDispatchPolicy,
  type PlatformAiModel,
  type PlatformAiOperationLog,
  type PlatformAiProviderStatus,
  type SavePlatformAiModelInput,
} from '../lib/superAdmin';
import {
  AI_PROVIDERS,
  catalogModel,
  COST_STATUS_LABEL,
  providerInfo,
} from '../lib/aiProviderCatalog';
import { formatPlatformError, platformCapabilityLabel } from '../lib/platformLocale';

type Capability = PlatformAiModel['capability'];
const CAPABILITIES: Capability[] = ['text', 'image', 'audio', 'embedding'];

const toInput = (row: PlatformAiModel, patch: Partial<SavePlatformAiModelInput> = {}): SavePlatformAiModelInput => ({
  provider: row.provider,
  model_id: row.model_id,
  display_name: row.display_name,
  capability: row.capability,
  cost_status: row.cost_status,
  enabled: row.enabled,
  production_allowed: row.production_allowed,
  fallback_priority: row.fallback_priority,
  free_source_url: row.free_source_url,
  pricing_source_url: row.pricing_source_url,
  input_price_per_million: row.input_price_per_million == null ? null : Number(row.input_price_per_million),
  output_price_per_million: row.output_price_per_million == null ? null : Number(row.output_price_per_million),
  context_window: row.context_window,
  max_output_tokens: row.max_output_tokens,
  ...patch,
});

interface ModelForm {
  provider: string;
  modelId: string;
  displayName: string;
  capability: Capability;
  costStatus: PlatformAiModel['cost_status'];
  enabled: boolean;
  productionAllowed: boolean;
  priority: number;
  freeSourceUrl: string;
  pricingSourceUrl: string;
  inputPrice: string;
  outputPrice: string;
  contextWindow: string;
  maxOutput: string;
}

const emptyForm = (): ModelForm => ({
  provider: 'gemini', modelId: '', displayName: '', capability: 'text', costStatus: 'unknown',
  enabled: false, productionAllowed: false, priority: 100,
  freeSourceUrl: '', pricingSourceUrl: '', inputPrice: '', outputPrice: '', contextWindow: '', maxOutput: '',
});

interface DispatchDraft {
  order: string[];
  allowPaid: boolean;
  freeFirst: boolean;
  maxAttempts: number;
  timeoutMs: number;
}

function buildDrafts(policies: PlatformAiDispatchPolicy[], rows: PlatformAiModel[]): Record<Capability, DispatchDraft> {
  const out = {} as Record<Capability, DispatchDraft>;
  for (const cap of CAPABILITIES) {
    const policy = policies.find((p) => p.capability === cap);
    const eligible = rows
      .filter((r) => r.provider === 'gemini' && r.capability === cap && r.enabled && r.production_allowed)
      .sort((a, b) => a.fallback_priority - b.fallback_priority || a.model_id.localeCompare(b.model_id))
      .map((r) => r.model_id);
    const ordered = [
      ...(policy?.primary_model_id ? [policy.primary_model_id] : []),
      ...(policy?.fallback_model_ids ?? []),
    ].filter((m) => eligible.includes(m));
    out[cap] = {
      order: [...new Set([...ordered, ...eligible])],
      allowPaid: policy?.allow_paid_fallback ?? false,
      freeFirst: policy?.free_first ?? true,
      maxAttempts: policy?.max_attempts ?? 3,
      timeoutMs: policy?.timeout_ms ?? 30000,
    };
  }
  return out;
}

const CONNECTION_LABEL: Record<AiConnectionStatus, string> = {
  unconfigured: 'Chưa cấu hình',
  configured: 'Đã có khóa, chưa kiểm tra',
  connected: 'Đã kết nối',
  failed: 'Kiểm tra thất bại',
  disabled: 'Đã tắt',
};

export function SuperAdminAiModels() {
  const [rows, setRows] = useState<PlatformAiModel[]>([]);
  const [providers, setProviders] = useState<PlatformAiProviderStatus[]>([]);
  const [logs, setLogs] = useState<PlatformAiOperationLog[]>([]);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<Capability, DispatchDraft> | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [form, setForm] = useState<ModelForm>(emptyForm);
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [fProvider, setFProvider] = useState('all');
  const [fCapability, setFCapability] = useState('all');
  const [fCost, setFCost] = useState('all');
  const [fEnabled, setFEnabled] = useState('all');
  const [fProduction, setFProduction] = useState('all');

  const [openKeyProvider, setOpenKeyProvider] = useState<string | null>(null);
  const [keyValues, setKeyValues] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState<string | null>(null);
  const [confirmPolicyCap, setConfirmPolicyCap] = useState<Capability | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [modelRows, providerRows, policyRows] = await Promise.all([
        listPlatformAiModels(),
        listPlatformAiProviderStatus(),
        listPlatformAiDispatchPolicies(),
      ]);
      setRows(modelRows);
      setProviders(providerRows);
      setDrafts(buildDrafts(policyRows, modelRows));
    } catch (e) {
      setError(formatPlatformError(e));
    } finally {
      setLoading(false);
    }
    try {
      setLogs(await listPlatformAiOperationLogs(50));
      setLogsError(null);
    } catch (e) {
      setLogsError(formatPlatformError(e));
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const statusByProvider = useMemo(() => new Map(providers.map((p) => [p.provider, p])), [providers]);

  const filtered = useMemo(() => rows.filter((r) =>
    (fProvider === 'all' || r.provider === fProvider) &&
    (fCapability === 'all' || r.capability === fCapability) &&
    (fCost === 'all' || r.cost_status === fCost) &&
    (fEnabled === 'all' || (fEnabled === 'on' ? r.enabled : !r.enabled)) &&
    (fProduction === 'all' || (fProduction === 'yes' ? r.production_allowed : !r.production_allowed)),
  ), [rows, fProvider, fCapability, fCost, fEnabled, fProduction]);

  const overview = useMemo(() => {
    const textDraft = drafts?.text;
    const primaryText = textDraft?.order[0] ?? null;
    const okLogs = logs.filter((l) => l.status === 'success').length;
    const failedLogs = logs.filter((l) => l.status === 'failed').length;
    return {
      providers: AI_PROVIDERS.length,
      connected: providers.filter((p) => p.connection_status === 'connected').length,
      active: rows.filter((r) => r.enabled).length,
      primaryText,
      fallbackText: textDraft?.order.slice(1, 3).join(', ') ?? '',
      okLogs,
      failedLogs,
    };
  }, [rows, providers, drafts, logs]);

  async function submitModel(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (!form.modelId) throw new Error('Chọn model từ danh mục theo nhà cung cấp.');
      if (form.costStatus === 'paid' && form.productionAllowed && !form.pricingSourceUrl.trim()) {
        throw new Error('Model có phí cần URL nguồn giá trước khi được phép chạy Production.');
      }
      await savePlatformAiModel({
        provider: form.provider,
        model_id: form.modelId,
        display_name: form.displayName.trim() || null,
        capability: form.capability,
        cost_status: form.costStatus,
        enabled: form.enabled,
        production_allowed: form.productionAllowed,
        fallback_priority: form.priority,
        free_source_url: form.costStatus === 'free_verified' ? form.freeSourceUrl.trim() : null,
        pricing_source_url: form.pricingSourceUrl.trim() || null,
        input_price_per_million: form.inputPrice.trim() === '' ? null : Number(form.inputPrice),
        output_price_per_million: form.outputPrice.trim() === '' ? null : Number(form.outputPrice),
        context_window: form.contextWindow.trim() === '' ? null : Number(form.contextWindow),
        max_output_tokens: form.maxOutput.trim() === '' ? null : Number(form.maxOutput),
      });
      setNotice('Đã lưu cấu hình mô hình vào registry nền tảng.');
      setForm(emptyForm());
      setEditingModelId(null);
      await refresh();
    } catch (e) {
      setError(formatPlatformError(e));
    } finally {
      setSaving(false);
    }
  }

  function startEdit(row: PlatformAiModel) {
    setEditingModelId(row.model_id);
    setForm({
      provider: row.provider,
      modelId: row.model_id,
      displayName: row.display_name ?? '',
      capability: row.capability,
      costStatus: row.cost_status,
      enabled: row.enabled,
      productionAllowed: row.production_allowed,
      priority: row.fallback_priority,
      freeSourceUrl: row.free_source_url ?? '',
      pricingSourceUrl: row.pricing_source_url ?? '',
      inputPrice: row.input_price_per_million == null ? '' : String(row.input_price_per_million),
      outputPrice: row.output_price_per_million == null ? '' : String(row.output_price_per_million),
      contextWindow: row.context_window == null ? '' : String(row.context_window),
      maxOutput: row.max_output_tokens == null ? '' : String(row.max_output_tokens),
    });
    setNotice(null);
    setError(null);
  }

  async function quickSave(row: PlatformAiModel, patch: Partial<SavePlatformAiModelInput>) {
    setError(null);
    setNotice(null);
    try {
      await savePlatformAiModel(toInput(row, patch));
      await refresh();
    } catch (e) {
      setError(formatPlatformError(e));
    }
  }

  async function runProviderCheck(code: string) {
    setChecking(code);
    setError(null);
    setNotice(null);
    try {
      const result = await checkPlatformAiProvider(code);
      setNotice(`${providerInfo(code)?.displayName ?? code}: ${result.message}`);
      await refresh();
    } catch (e) {
      setError(formatPlatformError(e));
    } finally {
      setChecking(null);
    }
  }

  async function saveProviderKey(code: string) {
    const status = statusByProvider.get(code);
    if (!status?.infra_provider_id) {
      setError('Nhà cung cấp chưa đăng ký hạ tầng nền tảng nên chưa lưu được khóa.');
      return;
    }
    const info = providerInfo(code);
    if (!info) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      let savedAny = false;
      for (const secretKey of info.secretKeys) {
        const value = (keyValues[secretKey] ?? '').trim();
        if (!value) continue;
        await setProviderSecret({ providerId: status.infra_provider_id, secretKey, encryptedValue: value, tenantId: null });
        savedAny = true;
      }
      if (!savedAny) throw new Error('Nhập ít nhất một giá trị khóa cần lưu trước khi bấm Lưu.');
      setKeyValues({});
      setOpenKeyProvider(null);
      setNotice(`Đã lưu khóa nền tảng cho ${info.displayName} vào Vault. Giá trị không được hiển thị lại.`);
      await refresh();
    } catch (e) {
      setError(formatPlatformError(e));
    } finally {
      setSaving(false);
    }
  }

  async function toggleProviderActive(code: string) {
    const status = statusByProvider.get(code);
    if (!status?.infra_provider_id) return;
    setError(null);
    try {
      await invokeInfra({ action: 'update_provider', provider_id: status.infra_provider_id, is_active: !(status.infra_is_active ?? true) });
      await refresh();
    } catch (e) {
      setError(formatPlatformError(e));
    }
  }

  /** Mọi thay đổi bản nháp đều hủy trạng thái chờ xác nhận lưu (tránh lưu nhầm khi vừa sửa). */
  function updateDraft(cap: Capability, patch: Partial<DispatchDraft>) {
    setConfirmPolicyCap(null);
    setDrafts((prev) => (prev ? { ...prev, [cap]: { ...prev[cap], ...patch } } : prev));
  }

  function moveInDraft(cap: Capability, index: number, delta: number) {
    setDrafts((prev) => {
      if (!prev) return prev;
      const order = [...prev[cap].order];
      const target = index + delta;
      if (target < 0 || target >= order.length) return prev;
      [order[index], order[target]] = [order[target], order[index]];
      return { ...prev, [cap]: { ...prev[cap], order } };
    });
    setConfirmPolicyCap(null);
  }

  async function saveDraft(cap: Capability) {
    if (!drafts) return;
    if (confirmPolicyCap !== cap) {
      setConfirmPolicyCap(cap);
      setNotice(`Sắp xếp điều phối "${platformCapabilityLabel(cap)}" sẽ thay đổi thứ tự gọi runtime. Nhấn "Xác nhận lưu điều phối" để áp dụng.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const d = drafts[cap];
      await savePlatformAiDispatchPolicy({
        capability: cap,
        primaryModelId: d.order[0] ?? null,
        fallbackModelIds: d.order.slice(1),
        allowPaidFallback: d.allowPaid,
        freeFirst: d.freeFirst,
        maxAttempts: d.maxAttempts,
        timeoutMs: d.timeoutMs,
      });
      setConfirmPolicyCap(null);
      setNotice(`Đã lưu điều phối cho năng lực ${platformCapabilityLabel(cap)}.`);
      await refresh();
    } catch (e) {
      setError(formatPlatformError(e));
    } finally {
      setSaving(false);
    }
  }

  const formCatalogModels = providerInfo(form.provider)?.models ?? [];
  const formModelOptions = [...formCatalogModels];
  if (editingModelId && !formCatalogModels.some((m) => m.modelId === editingModelId)) {
    formModelOptions.unshift({
      modelId: editingModelId,
      displayName: editingModelId,
      capability: form.capability,
      costStatus: 'unknown',
      pricingSourceUrl: '',
    });
  }

  return (
    <section className="card super-admin-section sa04" aria-labelledby="sa04-title">
      <div className="section-heading">
        <div>
          <h2 id="sa04-title">Trung tâm quản lý nhà cung cấp & mô hình AI</h2>
          <p>Quản lý cấp nền tảng: nhà cung cấp đã phê duyệt, danh mục model theo nhà cung cấp, khóa Vault nền tảng, điều phối và nhật ký vận hành. Khóa riêng của từng nhà xe do nhà xe quản lý và không bị SA04 ghi đè.</p>
        </div>
        <button className="btn" type="button" onClick={() => void refresh()} disabled={loading}>Làm mới</button>
      </div>
      {error && <div className="notice notice-error" role="alert">{error}</div>}
      {notice && <div className="notice notice-success" role="status">{notice}</div>}

      {/* A. Tổng quan */}
      <div className="sa04-stats" aria-label="Tổng quan AI Platform">
        <div className="sa04-stat"><span>Nhà cung cấp</span><strong>{overview.providers}</strong><small>đã phê duyệt</small></div>
        <div className="sa04-stat"><span>Đã kết nối</span><strong>{overview.connected}</strong><small>kiểm tra gần nhất đạt</small></div>
        <div className="sa04-stat"><span>Model đang bật</span><strong>{overview.active}</strong><small>trên registry nền tảng</small></div>
        <div className="sa04-stat"><span>Model chính (văn bản)</span><strong className="sa04-stat-model">{overview.primaryText ?? '—'}</strong><small>{overview.primaryText ? 'theo điều phối hiện tại' : 'chưa xếp điều phối'}</small></div>
        <div className="sa04-stat"><span>Dự phòng (văn bản)</span><strong className="sa04-stat-model">{overview.fallbackText || '—'}</strong><small>thứ tự fallback tiếp theo</small></div>
        <div className="sa04-stat"><span>Nhật ký gần nhất</span><strong>{logs.length ? `${overview.okLogs} thành công / ${overview.failedLogs} thất bại` : '—'}</strong><small>{logsError ? 'chưa đọc được nhật ký' : 'theo telemetry runtime thật'}</small></div>
      </div>

      {/* B. Nhà cung cấp */}
      <h3 className="sa04-h3">B. Nhà cung cấp</h3>
      <div className="sa04-provider-grid">
        {AI_PROVIDERS.map((info) => {
          const st = statusByProvider.get(info.code);
          const conn: AiConnectionStatus = st?.connection_status ?? 'unconfigured';
          const keyOpen = openKeyProvider === info.code;
          return (
            <article className="sa04-provider-card" key={info.code}>
              <div className="sa04-provider-head">
                <span className="sa04-provider-avatar" aria-hidden="true">{info.displayName.slice(0, 1)}</span>
                <div>
                  <strong>{info.displayName}</strong>
                  <small>{info.apiType}</small>
                </div>
                <span className={`sa04-badge sa04-badge-${conn}`}>{CONNECTION_LABEL[conn]}</span>
              </div>
              <dl>
                <div><dt>Model khả dụng</dt><dd>{st?.production_models ?? 0} / {st?.registered_models ?? 0} được phép Production</dd></div>
                <div><dt>API Key nền tảng</dt><dd>{st?.has_platform_key ? 'Đã cấu hình (Vault)' : 'Chưa cấu hình'}</dd></div>
                <div><dt>Xác thực</dt><dd>{info.authDescription}</dd></div>
                <div><dt>Kiểm tra gần nhất</dt><dd>{st?.last_checked_at ? new Date(st.last_checked_at).toLocaleString() : '—'}</dd></div>
              </dl>
              <div className="sa04-actions">
                <button className="btn" type="button" disabled={checking === info.code} onClick={() => void runProviderCheck(info.code)}>
                  {checking === info.code ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}
                </button>
                <button className="btn" type="button" onClick={() => { setOpenKeyProvider(keyOpen ? null : info.code); setKeyValues({}); }}>
                  {keyOpen ? 'Đóng cấu hình' : 'Cấu hình API Key'}
                </button>
                <button className="btn" type="button" disabled={!st?.infra_provider_id} onClick={() => void toggleProviderActive(info.code)}>
                  {st?.infra_is_active === false ? 'Bật nhà cung cấp' : 'Tắt nhà cung cấp'}
                </button>
              </div>
              {keyOpen && (
                <form className="sa04-key-form" onSubmit={(e) => { e.preventDefault(); void saveProviderKey(info.code); }}>
                  <p>Khóa lưu vào Supabase Vault theo scope nền tảng. Hệ thống chỉ hiển thị trạng thái đã cấu hình, không bao giờ trả giá trị khóa về giao diện.</p>
                  {info.secretKeys.map((secretKey) => (
                    <label key={secretKey}>
                      {secretKey}{secretKey === 'account_id' ? ' (Cloudflare Account ID)' : ' (để trống nếu không thay)'}
                      <input
                        type="password" autoComplete="off" value={keyValues[secretKey] ?? ''}
                        onChange={(e) => setKeyValues((v) => ({ ...v, [secretKey]: e.target.value }))}
                      />
                    </label>
                  ))}
                  <button className="btn primary" type="submit" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu khóa vào Vault'}</button>
                </form>
              )}
            </article>
          );
        })}
      </div>

      {/* C. Danh mục mô hình */}
      <h3 className="sa04-h3">C. Danh mục mô hình</h3>
      <div className="sa04-filters" aria-label="Bộ lọc mô hình">
        <label>Nhà cung cấp
          <select value={fProvider} onChange={(e) => setFProvider(e.target.value)}>
            <option value="all">Tất cả</option>
            {AI_PROVIDERS.map((p) => <option key={p.code} value={p.code}>{p.displayName}</option>)}
          </select>
        </label>
        <label>Năng lực
          <select value={fCapability} onChange={(e) => setFCapability(e.target.value)}>
            <option value="all">Tất cả</option>
            {CAPABILITIES.map((c) => <option key={c} value={c}>{platformCapabilityLabel(c)}</option>)}
          </select>
        </label>
        <label>Chi phí
          <select value={fCost} onChange={(e) => setFCost(e.target.value)}>
            <option value="all">Tất cả</option>
            {(Object.keys(COST_STATUS_LABEL) as Array<PlatformAiModel['cost_status']>).map((c) => (
              <option key={c} value={c}>{COST_STATUS_LABEL[c]}</option>
            ))}
          </select>
        </label>
        <label>Đang bật
          <select value={fEnabled} onChange={(e) => setFEnabled(e.target.value)}>
            <option value="all">Tất cả</option><option value="on">Đang bật</option><option value="off">Đang tắt</option>
          </select>
        </label>
        <label>Được chạy Production
          <select value={fProduction} onChange={(e) => setFProduction(e.target.value)}>
            <option value="all">Tất cả</option><option value="yes">Được phép</option><option value="no">Chưa được phép</option>
          </select>
        </label>
      </div>

      <form onSubmit={(e) => void submitModel(e)} className="super-admin-form sa04-form">
        <label>Nhà cung cấp
          <select
            value={form.provider} disabled={!!editingModelId}
            onChange={(e) => {
              const provider = e.target.value;
              setForm((v) => ({ ...v, provider, modelId: '', capability: 'text' }));
            }}
          >
            {AI_PROVIDERS.map((p) => <option key={p.code} value={p.code}>{p.displayName}</option>)}
          </select>
        </label>
        <label>Model (chọn từ danh mục)
          <select
            required value={form.modelId} disabled={!!editingModelId}
            onChange={(e) => {
              const modelId = e.target.value;
              const cat = catalogModel(form.provider, modelId);
              setForm((v) => ({
                ...v, modelId,
                displayName: cat?.displayName ?? v.displayName,
                capability: cat?.capability ?? v.capability,
                pricingSourceUrl: cat?.pricingSourceUrl ?? v.pricingSourceUrl,
              }));
            }}
          >
            <option value="">— Chọn model —</option>
            {formModelOptions.map((m) => <option key={m.modelId} value={m.modelId}>{m.displayName} · {m.modelId}</option>)}
          </select>
        </label>
        <label>Tên hiển thị<input value={form.displayName} maxLength={120} onChange={(e) => setForm((v) => ({ ...v, displayName: e.target.value }))} /></label>
        <label>Năng lực
          <select value={form.capability} disabled={!!editingModelId} onChange={(e) => setForm((v) => ({ ...v, capability: e.target.value as Capability }))}>
            {CAPABILITIES.map((c) => <option key={c} value={c}>{platformCapabilityLabel(c)}</option>)}
          </select>
        </label>
        <label>Trạng thái chi phí
          <select value={form.costStatus} onChange={(e) => setForm((v) => ({ ...v, costStatus: e.target.value as PlatformAiModel['cost_status'] }))}>
            {(Object.keys(COST_STATUS_LABEL) as Array<PlatformAiModel['cost_status']>).map((c) => (
              <option key={c} value={c}>{COST_STATUS_LABEL[c]}</option>
            ))}
          </select>
        </label>
        <label>Thứ tự ưu tiên<input type="number" min={0} max={10000} value={form.priority} onChange={(e) => setForm((v) => ({ ...v, priority: Number(e.target.value) }))} /></label>
        <label>Context window<input type="number" min={1} value={form.contextWindow} placeholder="Để trống nếu chưa xác minh" onChange={(e) => setForm((v) => ({ ...v, contextWindow: e.target.value }))} /></label>
        <label>Giới hạn đầu ra<input type="number" min={1} value={form.maxOutput} placeholder="Để trống nếu chưa xác minh" onChange={(e) => setForm((v) => ({ ...v, maxOutput: e.target.value }))} /></label>
        {form.costStatus === 'paid' && (
          <>
            <label>Giá đầu vào /1M token<input type="number" min={0} step="any" value={form.inputPrice} placeholder="Chưa xác minh" onChange={(e) => setForm((v) => ({ ...v, inputPrice: e.target.value }))} /></label>
            <label>Giá đầu ra /1M token<input type="number" min={0} step="any" value={form.outputPrice} placeholder="Chưa xác minh" onChange={(e) => setForm((v) => ({ ...v, outputPrice: e.target.value }))} /></label>
          </>
        )}
        {form.costStatus === 'free_verified' && (
          <label style={{ gridColumn: '1 / -1' }}>URL nguồn giá chính thức (bắt buộc)
            <input required type="url" pattern="https://.*" value={form.freeSourceUrl} onChange={(e) => setForm((v) => ({ ...v, freeSourceUrl: e.target.value }))} placeholder="https://..." />
          </label>
        )}
        <label style={{ gridColumn: '1 / -1' }}>URL nguồn xác minh giá
          <input type="url" pattern="https://.*" value={form.pricingSourceUrl} onChange={(e) => setForm((v) => ({ ...v, pricingSourceUrl: e.target.value }))} placeholder="https://..." />
        </label>
        <label className="sa04-check"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm((v) => ({ ...v, enabled: e.target.checked }))} />Đang bật</label>
        <label className="sa04-check"><input type="checkbox" checked={form.productionAllowed} onChange={(e) => setForm((v) => ({ ...v, productionAllowed: e.target.checked }))} />Được phép chạy Production</label>
        <div className="sa04-form-actions">
          <button className="btn primary" type="submit" disabled={saving}>{saving ? 'Đang lưu…' : editingModelId ? 'Lưu thay đổi' : 'Thêm vào danh mục'}</button>
          {editingModelId && <button className="btn" type="button" onClick={() => { setForm(emptyForm()); setEditingModelId(null); }}>Hủy sửa</button>}
        </div>
        <p className="sa04-hint">Model có phí không tự chạy: chỉ vào điều phối khi Super Admin bật rõ ràng trong mục D và có URL nguồn giá.</p>
      </form>

      <p className="sa-table-hint" style={{ marginTop: 16 }}>Kéo ngang bảng để xem thêm cột →</p>
      <div className="sa-table-wrap">
        <table className="table sa-table-wide">
          <thead>
            <tr><th>Model</th><th>Nhà cung cấp</th><th>Năng lực</th><th>Chi phí</th><th>Kết nối</th><th>Production</th><th>Ưu tiên</th><th>Cập nhật</th><th>Thao tác</th></tr>
          </thead>
          <tbody>
            {filtered.map((row) => (
              <tr key={row.id}>
                <td><strong>{row.display_name || row.model_id}</strong><br /><code>{row.model_id}</code></td>
                <td>{providerInfo(row.provider)?.displayName ?? row.provider}</td>
                <td>{platformCapabilityLabel(row.capability)}</td>
                <td>
                  <span className={`sa04-badge sa04-cost-${row.cost_status}`}>{COST_STATUS_LABEL[row.cost_status]}</span>
                  {row.cost_status === 'paid' && (
                    <small className="sa04-cell-note">
                      {row.input_price_per_million != null || row.output_price_per_million != null
                        ? `${row.input_price_per_million ?? '—'} / ${row.output_price_per_million ?? '—'} /1M`
                        : 'Chưa xác minh giá trị'}
                    </small>
                  )}
                  {row.pricing_source_url && (
                    <small className="sa04-cell-note"><a href={row.pricing_source_url} target="_blank" rel="noreferrer">Nguồn giá</a></small>
                  )}
                </td>
                <td><span className={`sa04-badge sa04-badge-${row.connection_status}`}>{CONNECTION_LABEL[row.connection_status]}</span></td>
                <td>
                  <button className="btn sa04-mini" type="button" onClick={() => void quickSave(row, { enabled: !row.enabled })}>
                    {row.enabled ? 'Đang bật — tắt' : 'Đang tắt — bật'}
                  </button>
                  <small className="sa04-cell-note">{row.production_allowed ? 'Production: được phép' : 'Production: chưa phép'}</small>
                </td>
                <td>{row.fallback_priority}</td>
                <td>{row.updated_at ? new Date(row.updated_at).toLocaleString() : '—'}</td>
                <td><button className="btn sa04-mini" type="button" onClick={() => startEdit(row)}>Sửa</button></td>
              </tr>
            ))}
            {!loading && filtered.length === 0 && <tr><td colSpan={9}>Không có mô hình nào khớp bộ lọc.</td></tr>}
          </tbody>
        </table>
      </div>
      {loading && <p role="status">Đang tải trung tâm AI…</p>}

      {/* D. Điều phối AI */}
      <h3 className="sa04-h3">D. Điều phối AI</h3>
      <p className="sa04-hint">Runtime M09 hiện chỉ nghiệm thu adapter Gemini và dùng khóa Gemini riêng của từng nhà xe. Groq, Cloudflare Workers AI và Mistral vẫn có thể đăng ký khóa/kiểm tra kết nối trong danh mục, nhưng chưa được đưa vào điều phối runtime cho đến khi adapter và kiểm thử cách ly dữ liệu được nghiệm thu. Chỉ model Gemini được phép xuất hiện trong thứ tự chính/dự phòng.</p>
      <p className="sa04-hint">Thứ tự chạy: model chính → dự phòng 1 → dự phòng 2 → tiếp theo. Chỉ fallback khi hết hạn mức, timeout, model không còn khả dụng hoặc lỗi máy chủ tạm thời; lỗi xác thực/quyền dừng ngay. Model chưa xác minh miễn phí chỉ được dùng khi chính sách cho phép rõ ràng. Dùng nút lên/xuống để đổi thứ tự rồi xác nhận lưu.</p>
      {CAPABILITIES.map((cap) => {
        const draft = drafts?.[cap];
        if (!draft) return null;
        const byId = new Map(rows.filter((r) => r.capability === cap).map((r) => [r.model_id, r]));
        return (
          <div className="sa04-dispatch" key={cap}>
            <h4>{platformCapabilityLabel(cap)}</h4>
            {draft.order.length === 0 && <p className="sa04-hint">Chưa có model bật + được phép Production cho năng lực này.</p>}
            <ol className="sa04-dispatch-list">
              {draft.order.map((modelId, i) => {
                const meta = byId.get(modelId);
                return (
                  <li key={`${cap}-${modelId}-${i}`}>
                    <span className="sa04-role">{i === 0 ? 'Chính' : `Dự phòng ${i}`}</span>
                    <code>{modelId}</code>
                    {meta && <span className={`sa04-badge sa04-cost-${meta.cost_status}`}>{COST_STATUS_LABEL[meta.cost_status]}</span>}
                    <span className="sa04-dispatch-btns">
                      <button className="btn sa04-mini" type="button" disabled={i === 0} onClick={() => moveInDraft(cap, i, -1)} aria-label={`Đưa ${modelId} lên trước`}>↑</button>
                      <button className="btn sa04-mini" type="button" disabled={i === draft.order.length - 1} onClick={() => moveInDraft(cap, i, 1)} aria-label={`Đưa ${modelId} xuống sau`}>↓</button>
                    </span>
                  </li>
                );
              })}
            </ol>
            <div className="sa04-policy-controls">
              <label className="sa04-check"><input type="checkbox" checked={draft.freeFirst} onChange={(e) => updateDraft(cap, { freeFirst: e.target.checked })} />Ưu tiên model miễn phí</label>
              <label className="sa04-check"><input type="checkbox" checked={draft.allowPaid} onChange={(e) => updateDraft(cap, { allowPaid: e.target.checked })} />Cho phép model có phí trong điều phối</label>
              <label>Số lần thử tối đa<input type="number" min={1} max={6} value={draft.maxAttempts} onChange={(e) => updateDraft(cap, { maxAttempts: Number(e.target.value) })} /></label>
              <label>Ngân sách thời gian (ms)<input type="number" min={5000} max={120000} step={1000} value={draft.timeoutMs} onChange={(e) => updateDraft(cap, { timeoutMs: Number(e.target.value) })} /></label>
            </div>
            <button className="btn primary" type="button" disabled={saving} onClick={() => void saveDraft(cap)}>
              {confirmPolicyCap === cap ? `Xác nhận lưu điều phối ${platformCapabilityLabel(cap)}` : `Lưu điều phối ${platformCapabilityLabel(cap)}`}
            </button>
          </div>
        );
      })}

      {/* E. Nhật ký vận hành */}
      <h3 className="sa04-h3">E. Nhật ký vận hành</h3>
      {logsError ? (
        <div className="notice notice-warn" role="alert">Chưa đọc được nhật ký vận hành: {logsError}</div>
      ) : (
        <div className="sa-table-wrap">
          <table className="table sa-table-wide">
            <thead><tr><th>Thời gian</th><th>Nhà cung cấp</th><th>Model thực tế</th><th>Kết quả</th><th>Phản hồi</th><th>Chuyển model</th><th>Lý do / Mã lỗi</th></tr></thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id}>
                  <td>{new Date(log.created_at).toLocaleString()}</td>
                  <td>{providerInfo(log.provider)?.displayName ?? log.provider}</td>
                  <td><code>{log.model_id}</code></td>
                  <td>{log.status === 'success' ? (log.fallback_count > 0 ? 'Thành công (sau fallback)' : 'Thành công') : 'Thất bại'}</td>
                  <td>{log.latency_ms == null ? '—' : `${log.latency_ms} ms`}</td>
                  <td>{log.fallback_count}</td>
                  <td>{log.fallback_reason ?? log.error_code ?? '—'}</td>
                </tr>
              ))}
              {!loading && logs.length === 0 && <tr><td colSpan={7}>Chưa có lượt gọi AI nào được ghi nhận trong nhật ký vận hành.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
