/** Tổng quan nền tảng (Platform Overview) – trung tâm giám sát và điều hành toàn bộ hệ sinh thái TMS.
 *
 *  dữ liệu lấy từ các nguồn thực tế (fetchPlatformOverviewSources):
 *   - RPC platform_tenants_admin_list (danh sách nhà xe, chỉ Super Admin)
 *   - RPC platform_health_stats (telemetry app.platform_stats)
 *   - RPC platform_storage_stats (dung lượng database/Storage thật)
 *   - RPC platform_infrastructure_list (danh mục hạ tầng SV1/SV2/Cloudflare)
 *   - RPC platform_self_heal_settings_get / platform_self_heal_runs_list (AI Workforce, SA05)
 *   - RPC platform_audit_logs_list (nhật ký nền tảng)
 *   - RPC platform_ai_model_registry_list (danh mục model)
 *  Không dùng số liệu giả. Thiếu nguồn dữ liệu ghi UNKNOWN/UNAVAILABLE, không tự chuyển thành PASS.
 *
 *  Giao diện: Premium Enterprise là chính; Classic là phương án thay thế. Hai giao diện dùng chung
 *  logic và dữ liệu (buildOverview).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '../lib/toast';
import { config } from '../config';
import { fetchPlatformOverviewSources } from '../lib/superAdmin';
import {
  buildOverview, levelLabel, type OverviewData, type TabKey,
} from '../lib/platformOverview';
import {
  AlertCenterPanel, AiWorkforcePanel, ActivityPanel, CapacityPanel,
  PlatformHealthPanel, SecurityPanel, ServerInfraPanel, TenantOverviewPanel,
} from '../components/PlatformOverviewPanels';
import './SuperAdminOverview.css';

type ViewMode = 'premium' | 'classic';

export function SuperAdminOverview({ onNavigate }: { onNavigate?: (tab: TabKey) => void }) {
  const toast = useToast();
  const [view, setView] = useState<ViewMode>('premium');
  const [data, setData] = useState<OverviewData | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setLoadError(null);
    try {
      const sources = await fetchPlatformOverviewSources();
      setData(buildOverview(sources, { dbLimitMb: config.dbLimitMb, fileLimitMb: config.fileLimitMb }));
    } catch (e) {
      setData(null);
      setLoadError(e instanceof Error ? e.message : String(e));
      toast('error', 'Không tải được tổng quan nền tảng: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Mốc thời gian ổn định trong kỳ dữ liệu hiện tại: tránh tính lại lọc/biểu đồ mỗi render.
  const nowMs = useMemo(() => Date.now(), [data]);

  const failedSources = (data?.sources ?? []).filter((s) => !s.ok);

  return (
    <section className="card po-overview">
      <div className="item-head po-overview-head">
        <div style={{ minWidth: 0 }}>
          <h2>Tổng quan nền tảng</h2>
          <p className="muted small" style={{ margin: '4px 0 0' }}>
            {data
              ? `Cập nhật ${new Date(data.loadedAt).toLocaleString('vi-VN')} · ${data.health.length} thành phần giám sát`
              : 'Tải dữ liệu thực tế từ các nguồn nền tảng…'}
          </p>
          {data && (
            <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className={`po-pill lv-${data.overall.level === 'WARNING' ? 'warn' : data.overall.level.toLowerCase()}`}>
                Tổng hợp: {levelLabel(data.overall.level)}
              </span>
              <span className="muted small">
                HEALTHY {data.overall.counts.HEALTHY} · WARNING {data.overall.counts.WARNING} · CRITICAL {data.overall.counts.CRITICAL} · UNKNOWN {data.overall.counts.UNKNOWN} · BLOCKED {data.overall.counts.BLOCKED}
              </span>
            </div>
          )}
        </div>
        <div className="po-overview-actions">
          <div className="po-view-toggle" role="tablist" aria-label="Chế độ giao diện">
            <button
              type="button" role="tab" aria-selected={view === 'premium'}
              className={view === 'premium' ? 'is-active' : ''}
              onClick={() => setView('premium')}
            >Premium</button>
            <button
              type="button" role="tab" aria-selected={view === 'classic'}
              className={view === 'classic' ? 'is-active' : ''}
              onClick={() => setView('classic')}
            >Classic</button>
          </div>
          <button type="button" className="btn small" onClick={() => void load()} disabled={busy}>
            {busy ? 'Đang tải…' : 'Tải lại'}
          </button>
        </div>
      </div>

      {loadError && (
        <div className="notice notice-error" role="alert">
          <b>Không tải được tổng quan nền tảng.</b>
          <p>{loadError}. Không hiển thị số liệu giả để thay thế.</p>
        </div>
      )}

      {failedSources.length > 0 && (
        <div className="notice notice-warn" role="status">
          <b>Một số nguồn dữ liệu không lấy được:</b>
          <p>{failedSources.map((s) => `${s.name} (${s.error ?? 'lỗi'})`).join(' · ')} — các thành phần liên quan được ghi UNKNOWN/UNAVAILABLE, không đánh giá PASS.</p>
        </div>
      )}

      {busy && !data && <div className="po-skeleton" aria-busy="true" aria-label="Đang tải" />}

      {busy && data && <p className="muted small" style={{ margin: '-4px 0 8px' }}>Đang làm mới dữ liệu…</p>}

      {data && view === 'premium' && (
        <div className="po-layout">
          <PlatformHealthPanel components={data.health} onNavigate={onNavigate} />
          <TenantOverviewPanel data={data} onNavigate={onNavigate} />
          <CapacityPanel capacity={data.capacity} />
          <ServerInfraPanel servers={data.servers} />
          <SecurityPanel security={data.security} />
          <AiWorkforcePanel ai={data.aiWorkforce} />
          <AlertCenterPanel alerts={data.alerts} onNavigate={onNavigate} />
          <ActivityPanel activity={data.activity} nowMs={nowMs} />
        </div>
      )}

      {data && view === 'classic' && <ClassicOverview data={data} />}
    </section>
  );
}

/** Phương án Classic: các thẻ thống kê cũ (giữ nguyên chức năng), dùng chung dữ liệu thật. */
function ClassicOverview({ data }: { data: OverviewData }) {
  const byId = new Map(data.health.map((h) => [h.id, h]));
  const card = (title: string, value: string, sub: string, level: OverviewData['health'][number]['level']) => (
    <div className="card super-stat" key={title}>
      <div className="super-stat-body">
        <div className="super-stat-value">{value}</div>
        <div className="super-stat-title">{title}</div>
        <div className={`super-stat-sub ${level === 'HEALTHY' ? 'ok' : level === 'UNKNOWN' ? 'warn' : 'err'}`}>{sub}</div>
      </div>
    </div>
  );
  const t = data.tenants;
  const tenantSub = `${t.active} hoạt động · ${t.suspended} tạm ngưng · ${t.pending} chờ kích hoạt`;
  return (
    <>
      <div className="super-stats">
        {card('Tổng số doanh nghiệp', String(t.total), tenantSub, 'HEALTHY')}
        {card('Doanh nghiệp chưa có Chủ', String(t.withoutOwner), t.withoutOwner === 0 ? 'Mọi nhà xe đều có Chủ' : 'Cần tạo Chủ nhà xe', t.withoutOwner === 0 ? 'HEALTHY' : 'WARNING')}
        {card('Dịch vụ máy chủ', byId.get('tms-tenant') ? levelLabel(byId.get('tms-tenant')!.level) : 'UNKNOWN', 'Cổng API · Hàm xử lý phía máy chủ', byId.get('tms-tenant')?.level ?? 'UNKNOWN')}
        {card('Cơ sở dữ liệu', byId.get('supabase-sv1') ? levelLabel(byId.get('supabase-sv1')!.level) : 'UNKNOWN', 'Supabase · Phân quyền theo hàng dữ liệu · Phân quyền theo vai trò', byId.get('supabase-sv1')?.level ?? 'UNKNOWN')}
        {card('Lưu trữ', byId.get('supabase-sv1') ? levelLabel(byId.get('supabase-sv1')!.level) : 'UNKNOWN', 'Kho lưu trữ · tệp · bản sao lưu', byId.get('supabase-sv1')?.level ?? 'UNKNOWN')}
        {card('Xác thực', byId.get('super-admin') ? levelLabel(byId.get('super-admin')!.level) : 'UNKNOWN', 'Supabase Auth · phiên đăng nhập · xác thực nhiều lớp', byId.get('super-admin')?.level ?? 'UNKNOWN')}
        {card('Dịch vụ AI', data.aiWorkforce.stateLabel, 'OpenCode · Self-Healing · AI Error Detective', data.aiWorkforce.state === 'FAIL' ? 'CRITICAL' : data.aiWorkforce.state === 'BLOCKED' ? 'BLOCKED' : 'HEALTHY')}
        {card('Sao lưu', levelLabel(data.security.backup.level), 'Sao lưu ban đêm · Neon · kho lưu trữ', data.security.backup.level)}
      </div>
      <p className="super-updated">
        Cập nhật: {new Date(data.loadedAt).toLocaleString('vi-VN')} · Giao diện Classic dùng chung logic và dữ liệu với Premium.
      </p>
    </>
  );
}
