/** Quản lý hạ tầng - Giai đoạn 2.
 *  Không phụ thuộc nhà cung cấp: mỗi dịch vụ kết nối qua bộ tích hợp tương ứng.
 *  Thông tin xác thực không được đọc trực tiếp từ giao diện; chỉ gửi qua hàm xử lý phía máy chủ.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useToast } from '../lib/toast';
import { supabase } from '../lib/supabase';
import { config } from '../config';
import {
  invokeInfra,
  listInfrastructure,
  platformWriteAudit,
  type InfraRow,
  type InfraHealthResult,
} from '../lib/superAdmin';

const SUPABASE_REGIONS = [
  { value: 'us-west-1', label: 'West US (North California)' },
  { value: 'us-west-2', label: 'West US (Oregon)' },
  { value: 'us-east-1', label: 'East US (North Virginia)' },
  { value: 'us-east-2', label: 'East US (Ohio)' },
  { value: 'ca-central-1', label: 'Canada (Central)' },
  { value: 'eu-west-1', label: 'West EU (Ireland)' },
  { value: 'eu-west-2', label: 'West Europe (London)' },
  { value: 'eu-west-3', label: 'West EU (Paris)' },
  { value: 'eu-central-1', label: 'Central EU (Frankfurt)' },
  { value: 'eu-central-2', label: 'Central Europe (Zurich)' },
  { value: 'eu-north-1', label: 'North EU (Stockholm)' },
  { value: 'ap-south-1', label: 'South Asia (Mumbai)' },
  { value: 'ap-southeast-1', label: 'Southeast Asia (Singapore) — giống SV1' },
  { value: 'ap-northeast-1', label: 'Northeast Asia (Tokyo)' },
  { value: 'ap-northeast-2', label: 'Northeast Asia (Seoul)' },
  { value: 'ap-southeast-2', label: 'Oceania (Sydney)' },
  { value: 'sa-east-1', label: 'South America (São Paulo)' },
] as const;

function infraLabel(value: string | null | undefined): string {
  const key = (value ?? '').toLowerCase().replace(/[ _-]+/g, ' ').trim();
  const labels: Record<string, string> = {
    database: 'Cơ sở dữ liệu', compute: 'Máy chủ xử lý', storage: 'Lưu trữ', auth: 'Xác thực',
    authentication: 'Xác thực', ai: 'Dịch vụ AI', hosting: 'Lưu trữ ứng dụng', frontend: 'Giao diện',
    backend: 'Máy chủ', monitoring: 'Giám sát', network: 'Mạng', security: 'Bảo mật', backup: 'Sao lưu',
    api: 'Giao diện lập trình (API)', 'edge function': 'Hàm xử lý phía máy chủ',
  };
  return labels[key] ?? value ?? '—';
}

function statusBadge(status: string | null) {
  const map: Record<string, { label: string; cls: string }> = {
    ok: { label: 'Bình thường', cls: 'ok' },
    degraded: { label: 'Suy giảm', cls: 'warn' },
    down: { label: 'Ngừng hoạt động', cls: 'err' },
    pending: { label: 'Chờ kiểm tra', cls: 'muted' },
  };
  const m = map[status ?? 'pending'] ?? { label: status ?? '—', cls: 'muted' };
  return <span className={`infra-status ${m.cls}`}>{m.label}</span>;
}

interface PlatformStorageStats { database_bytes: number; storage_bytes: number; storage_objects: number; buckets: Array<{ bucket_id: string; object_count: number; bytes: number }>; updated_at: string; }

function CapacityGauge({ label, usedBytes, limitMb }: { label: string; usedBytes: number; limitMb: number }) {
  const safeLimitMb = Number.isFinite(limitMb) && limitMb > 0 ? limitMb : 1;
  const pct = Math.min(100, Math.max(0, (usedBytes / (safeLimitMb * 1048576)) * 100));
  const cls = pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : '';
  const point = (p: number, radius: number) => {
    const angle = Math.PI * (1 - p / 100);
    return `${(100 + radius * Math.cos(angle)).toFixed(2)} ${(100 - radius * Math.sin(angle)).toFixed(2)}`;
  };
  const arc = (from: number, to: number, radius: number) => `M ${point(from, radius)} A ${radius} ${radius} 0 0 1 ${point(to, radius)}`;
  const angle = 180 * (pct / 100) - 90;
  return (
    <div className="use-gauge">
      <svg viewBox="0 0 200 118" role="meter" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <path d={arc(0, 100, 78)} className="g-track" />
        <path d={arc(0, 70, 92)} className="g-zone ok" />
        <path d={arc(70, 90, 92)} className="g-zone warn" />
        <path d={arc(90, 100, 92)} className="g-zone bad" />
        {pct > 0 && <path d={arc(0, pct, 78)} className={`g-val ${cls}`} />}
        <g transform={`rotate(${angle} 100 100)`}><path d="M 97 100 L 100 34 L 103 100 Z" className="g-needle" /></g>
        <circle cx="100" cy="100" r="7" className="g-needle" />
        {[0, 25, 50, 75, 100].map((tick) => {
          const [x, y] = point(tick, 62).split(' ');
          return <text key={tick} x={x} y={Number(y) + 4} className="g-tick">{tick}</text>;
        })}
      </svg>
      <b className={`g-pct ${cls}`}>{pct.toFixed(0)}%</b>
      <b>{label}</b>
      <span className={cls === 'bad' ? 'danger-text small' : 'small'}>{formatBytes(usedBytes)} / {formatBytes(safeLimitMb * 1048576)}</span>
      <span className="muted small">Xanh dưới 70% · Vàng 70–90% · Đỏ từ 90%</span>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return bytes + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return value.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' ' + units[unit];
}

export function SuperAdminInfrastructure() {
  const toast = useToast();
  const [serverTab, setServerTab] = useState<'sv1' | 'sv2'>('sv1');
  const [storageStats, setStorageStats] = useState<PlatformStorageStats | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [rows, setRows] = useState<InfraRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [openAdd, setOpenAdd] = useState(false);
  const [addForm, setAddForm] = useState({
    category_id: '',
    name: '',
    display_name: '',
    adapter_type: '',
    region: 'ap-southeast-1',
    component_name: '',
    component_type: '',
    endpoint: '',
    config: '{}',
    reason: '',
  });

  const load = useCallback(async () => {
    try { setRows(await listInfrastructure()); } catch (e) { toast('error', 'Không tải hạ tầng: ' + (e instanceof Error ? e.message : String(e))); }
    const { data, error } = await supabase.rpc('platform_storage_stats');
    if (error) { setStorageError(error.message || 'Không tải được thống kê dung lượng nền tảng'); setStorageStats(null); }
    else { setStorageStats(data as PlatformStorageStats); setStorageError(null); }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const sv2Rows = rows.filter((r) =>
    [r.provider_name, r.provider_display_name, r.component_name, r.endpoint]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase('vi')
      .match(/\bsv2\b|máy chủ dự phòng|server 2/) !== null
  );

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
    if (addForm.reason.trim() === '') return toast('error', 'Nhập lý do thêm nhà cung cấp hạ tầng');
    setBusy(true);
    try {
      await invokeInfra<void>({
        action: 'create_provider',
        category_id: addForm.category_id,
        name: addForm.name.trim(),
        display_name: addForm.display_name.trim(),
        adapter_type: addForm.adapter_type.trim(),
        component_name: addForm.component_name.trim(),
        component_type: addForm.component_type.trim(),
        endpoint: addForm.endpoint.trim() || null,
        config: {
          ...(addForm.config ? JSON.parse(addForm.config) : {}),
          ...(addForm.adapter_type.trim().toLowerCase() === 'supabase' ? { region: addForm.region } : {}),
        },
        credentials: [],
      });
      await platformWriteAudit({
        action: 'create',
        entity: 'infrastructure_providers',
        detail: {
          category_id: addForm.category_id,
          name: addForm.name.trim(),
          display_name: addForm.display_name.trim(),
          adapter_type: addForm.adapter_type.trim(),
          endpoint: addForm.endpoint.trim() || null,
          reason: addForm.reason.trim(),
        },
      });
      toast('ok', 'Đã thêm nhà cung cấp ' + addForm.display_name);
      setAddForm({ category_id: '', name: '', display_name: '', adapter_type: '', region: 'ap-southeast-1', component_name: '', component_type: '', endpoint: '', config: '{}', reason: '' });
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
      toast(res.status === 'ok' ? 'ok' : 'error', 'Kết quả kiểm tra: ' + (res.status === 'ok' ? 'Bình thường' : res.status === 'degraded' ? 'Suy giảm' : res.status === 'down' ? 'Ngừng hoạt động' : 'Chưa xác định') + ' · ' + res.message);
      await load();
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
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
        <button className="btn small" onClick={() => setOpenAdd(true)}>+ Thêm nhà cung cấp</button>
      </div>
      <p className="muted small">Không phụ thuộc nhà cung cấp: Cloudflare, Supabase, Neon, AWS S3… mỗi nhà cung cấp được kết nối qua bộ tích hợp tương ứng. Bí mật chỉ được gửi qua máy chủ, không đọc trực tiếp từ trình duyệt.</p>
      <div
        role="tablist"
        aria-label="Theo dõi máy chủ"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          width: '100%',
          minWidth: 0,
          boxSizing: 'border-box',
          margin: '14px 0 18px',
          borderBottom: '1px solid var(--border, #d8dee8)',
          paddingBottom: 8,
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={serverTab === 'sv1'}
          className={`btn small ${serverTab === 'sv1' ? 'primary' : ''}`}
          style={{ flex: '1 1 220px', minWidth: 0, maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'center', lineHeight: 1.35 }}
          onClick={() => setServerTab('sv1')}
        >
          SV1 – Máy chủ chính
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={serverTab === 'sv2'}
          className={`btn small ${serverTab === 'sv2' ? 'primary' : ''}`}
          style={{ flex: '1 1 220px', minWidth: 0, maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'center', lineHeight: 1.35 }}
          onClick={() => setServerTab('sv2')}
        >
          SV2 – Máy chủ dự phòng
        </button>
      </div>
      {serverTab === 'sv1' && <>
      <section className="card" aria-label="Theo dõi máy chủ SV1">
        <div className="item-head"><h3>SV1 · Máy chủ chính</h3>{statusBadge('ok')}</div>
        <p className="muted small">Số liệu lấy từ kết nối Super Admin hiện tại. Đây là máy chủ đang phục vụ dữ liệu chính.</p>
      </section>
      <section className="card" aria-label="Dung lượng dữ liệu SV1">
        <div className="item-head">
          <h3>Dung lượng dữ liệu toàn nền tảng</h3>
          <button className="btn small link" type="button" onClick={() => void load()} disabled={busy}>Làm mới</button>
        </div>
        <p className="muted small">Chỉ Super Admin được xem số liệu tổng hợp của database và Storage. Không hiển thị nội dung tệp hoặc dữ liệu nghiệp vụ của từng nhà xe.</p>
        {storageError && <p className="muted small" role="alert">Không tải được số liệu: {storageError}</p>}
        {!storageStats && !storageError && <p className="muted small">Đang tải thống kê dung lượng…</p>}
        {storageStats && <>
          <div className="use-gauges">
            <CapacityGauge label="Database SV1" usedBytes={Number(storageStats.database_bytes)} limitMb={config.dbLimitMb} />
            <CapacityGauge label="Storage SV1" usedBytes={Number(storageStats.storage_bytes)} limitMb={config.fileLimitMb} />
          </div>
          <div className="item-head"><span>Tổng đối tượng lưu trữ</span><strong>{storageStats.storage_objects.toLocaleString("vi-VN")}</strong></div>
          {storageStats.buckets.map((bucket) => (
            <div className="item-head" key={bucket.bucket_id}>
              <span>{bucket.bucket_id} · {bucket.object_count.toLocaleString("vi-VN")} tệp</span>
              <strong>{formatBytes(bucket.bytes)}</strong>
            </div>
          ))}
          <p className="muted small">Cập nhật: {new Date(storageStats.updated_at).toLocaleString("vi-VN")}</p>
        </>}
      </section>
      </>}
      {serverTab === 'sv2' && (
        <section className="card" aria-label="Theo dõi máy chủ SV2">
          <div className="item-head">
            <h3>SV2 · Máy chủ dự phòng</h3>
            <span className="infra-status muted">Chờ kết nối giám sát</span>
          </div>
          <p className="muted small">Tab này chỉ hiển thị trạng thái từ adapter SV2 đã đăng ký trong danh mục hạ tầng. Không đọc hoặc hiển thị dữ liệu nghiệp vụ của nhà xe.</p>
          <div className="use-gauges">
            <div className="use-gauge">
              <b>Dung lượng Database</b>
              <b className="g-pct">Chưa có số liệu</b>
              <span className="muted small">Chưa kết nối bộ đo dung lượng SV2</span>
            </div>
            <div className="use-gauge">
              <b>Dung lượng Storage</b>
              <b className="g-pct">Chưa có số liệu</b>
              <span className="muted small">Chưa kết nối bộ đo Storage SV2</span>
            </div>
          </div>
          {sv2Rows.length === 0 ? (
            <div className="notice notice-warn" role="status">
              <b>SV2 chưa được khai báo trong danh mục giám sát.</b>
              <p>Hãy thêm nhà cung cấp có mã hoặc tên hiển thị chứa “SV2”, adapter Supabase và thành phần Database/Storage có endpoint HTTPS health-check. Không nhập khóa bí mật vào giao diện này.</p>
            </div>
          ) : (
            <ul className="list">
              {sv2Rows.map((item) => (
                <li className="item" key={item.component_id ?? item.id}>
                  <div className="item-head">
                    <div>
                      <b>{item.provider_display_name || item.provider_name || 'SV2'}</b>
                      <div className="muted small">{item.component_name || infraLabel(item.component_type)} · {infraLabel(item.component_type)}</div>
                      {item.endpoint && <div className="muted small">{item.endpoint}</div>}
                      {item.last_checked && <div className="muted small">Kiểm tra cuối: {new Date(item.last_checked).toLocaleString('vi-VN')}</div>}
                    </div>
                    <div className="actions" style={{ gap: 6 }}>
                      {statusBadge(item.status)}
                      <button type="button" className="btn small" disabled={busy || !item.component_id} onClick={() => item.component_id && void checkHealth(item.component_id)}>
                        Kiểm tra kết nối
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="notice notice-warn" role="note">
            <b>Chưa xác nhận đồng bộ dữ liệu hoặc khả năng nhận ghi.</b>
            <p>Health-check endpoint chỉ xác nhận endpoint phản hồi; không chứng minh schema, migration, dữ liệu hay cơ chế failover đã sẵn sàng.</p>
          </div>
        </section>
      )}
      {serverTab === 'sv1' && rows.length === 0 && <p className="muted">Chưa có nhà cung cấp hạ tầng nào.</p>}
      {serverTab === 'sv1' && <ul className="list">
        {[...categories.values()].map((cat) => (
          <li key={cat.code} className="item infra-category">
            <div className="item-head">
              <div>
                <b>{infraLabel(cat.name)}</b>
              </div>
            </div>
            <ul className="list">
              {[...cat.providers.values()].map((prov) => (
                <li key={prov.id} className="item infra-provider">
                  <div className="item-head">
                    <div>
                      <b>{prov.display || prov.name}</b> <span className="muted small">· {infraLabel(prov.adapter)}</span>
                      {prov.endpoint && <span className="muted small">· {prov.endpoint}</span>}
                    </div>
                    <div className="actions" style={{ gap: 6 }}>
                      <button
                        className="btn small link"
                        onClick={() => checkHealth(prov.components[0]?.component_id ?? '')}
                        disabled={!prov.components.length}
                        title="Kiểm tra kết nối nhà cung cấp"
                      >
                        Kiểm tra kết nối
                      </button>
                    </div>
                  </div>
                  {prov.components.length === 0 && (
                    <div className="muted small" style={{ paddingLeft: 20 }}>Chưa có thành phần nào.</div>
                  )}
                  <ul className="list">
                    {prov.components.map((comp) => (
                      <li key={comp.component_id ?? comp.id} className="item infra-component">
                        <div className="item-head">
                          <div>
                            <b>{comp.component_name}</b> <span className="muted small">· {infraLabel(comp.component_type)}</span>
                            {comp.endpoint && <span className="muted small">· {comp.endpoint}</span>}
                          </div>
                          <div className="actions" style={{ gap: 6 }}>
                            {statusBadge(comp.status)}
                            <button
                              className="btn small link"
                              onClick={() => checkHealth(comp.component_id ?? '')}
                              title="Kiểm tra sức khỏe thành phần"
                            >
                              Kiểm tra
                            </button>
                          </div>
                        </div>
                        {comp.last_checked && (
                          <div className="muted small" style={{ paddingLeft: 20 }}>
                            Lần kiểm tra cuối: {new Date(comp.last_checked).toLocaleString('vi-VN')}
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
      </ul>}
      {serverTab === 'sv1' && openAdd && (
        <form className="form" onSubmit={submitAdd}>
          <h3>Thêm nhà cung cấp hạ tầng</h3>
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
            Tên nhà cung cấp (code)
            <input value={addForm.name} onChange={setField('name')} pattern="[a-z0-9_]{2,60}" required />
          </label>
          <label>
            Tên hiển thị
            <input value={addForm.display_name} onChange={setField('display_name')} required />
          </label>
          <label>
            Loại adapter
            <input value={addForm.adapter_type} onChange={setField('adapter_type')} placeholder="cloudflare, supabase, neon, s3… (mã bộ tích hợp)" required />
          </label>
          {addForm.adapter_type.trim().toLowerCase() === 'supabase' && (
            <label>
              Khu vực máy chủ (Region)
              <select value={addForm.region} onChange={setField('region')} required>
                {SUPABASE_REGIONS.map((region) => (
                  <option key={region.value} value={region.value}>{region.label} · {region.value}</option>
                ))}
              </select>
              <span className="muted small">Mặc định Singapore (ap-southeast-1), cùng khu vực với SV1. Khu vực được lưu trong cấu hình hạ tầng.</span>
            </label>
          )}
          <label>
            Tên thành phần cần giám sát
            <input value={addForm.component_name} onChange={setField('component_name')} placeholder="Ví dụ: API môi trường thật / Cơ sở dữ liệu" required />
          </label>
          <label>
            Loại thành phần (code)
            <input value={addForm.component_type} onChange={setField('component_type')} pattern="[a-z0-9_]{2,60}" placeholder="api, database, hosting, storage… (loại thành phần)" required />
          </label>
          <label>
            Endpoint mặc định
            <input value={addForm.endpoint} onChange={setField('endpoint')} placeholder="https://…" />
          </label>
          <label>
            Cấu hình (JSON, không bí mật)
            <textarea value={addForm.config} onChange={setField('config')} rows={3} placeholder="{}" />
          </label>
          <label>
            Lý do thay đổi (bắt buộc)
            <textarea value={addForm.reason} onChange={setField('reason')} rows={2} required />
          </label>
          <p className="muted small">Bí mật (mã truy cập API, khóa quyền dịch vụ…) được nhập và lưu qua máy chủ; frontend không đọc trực tiếp. Lý do sẽ được ghi vào nhật ký kiểm toán.</p>
          <button className="btn primary" disabled={busy}>{busy ? 'Đang thêm…' : 'Thêm nhà cung cấp'}</button>
          <button className="btn" type="button" onClick={() => setOpenAdd(false)}>Hủy</button>
        </form>
      )}
    </section>
  );
}
