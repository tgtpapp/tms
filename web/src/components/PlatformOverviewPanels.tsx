/** Các khu vực của Tổng quan nền tảng (Platform Overview) – giao diện Premium Enterprise.
 *  Chỉ hiển thị dữ liệu từ mô hình OverviewData (nguồn thật); thiếu dữ liệu ghi UNKNOWN/UNAVAILABLE. */
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { CapacityGauge, formatBytes } from './CapacityGauge';
import {
  activityDailyCounts, activityRangeStart, filterActivity, levelLabel, sourceLabel,
  type ActivityEntry, type ActivityRange, type AlertLevel, type CapacityStat,
  type HealthLevel, type OverviewData, type PlatformAlert, type PlatformComponentHealth,
  type SourceTag, type TabKey,
} from '../lib/platformOverview';

/* ---------- helpers nhỏ ---------- */

const LEVEL_CLS: Record<HealthLevel, string> = {
  HEALTHY: 'lv-healthy', WARNING: 'lv-warn', CRITICAL: 'lv-critical', UNKNOWN: 'lv-unknown', BLOCKED: 'lv-blocked',
};

export function StatusPill({ level }: { level: HealthLevel }) {
  return <span className={`po-pill ${LEVEL_CLS[level]}`}>{levelLabel(level)}</span>;
}

export function SourceTagPill({ source }: { source: SourceTag }) {
  return <span className={`po-source ${source === 'LIVE' ? 's-live' : source === 'CACHED' ? 's-cached' : source === 'ESTIMATED' ? 's-est' : 's-unavail'}`}>{sourceLabel(source)}</span>;
}

export function SectionCard({ title, subtitle, hint, action, children }: {
  title: string;
  subtitle?: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="card po-section">
      <div className="item-head po-section-head">
        <div style={{ minWidth: 0 }}>
          <h2>{title}</h2>
          {subtitle && <p className="muted small" style={{ margin: '4px 0 0' }}>{subtitle}</p>}
        </div>
        {action && <div className="po-section-action">{action}</div>}
      </div>
      {hint && <p className="muted small" style={{ margin: '-6px 0 12px' }}>{hint}</p>}
      {children}
    </section>
  );
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? new Date(t).toLocaleString('vi-VN') : '—';
}

/* ---------- A. Platform Health ---------- */

export function PlatformHealthPanel({ components, onNavigate }: {
  components: PlatformComponentHealth[];
  onNavigate?: (tab: TabKey) => void;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, PlatformComponentHealth[]>();
    for (const c of components) {
      const list = map.get(c.group) ?? [];
      list.push(c);
      map.set(c.group, list);
    }
    return [...map.entries()];
  }, [components]);

  return (
    <SectionCard
      title="Platform Health"
      subtitle="Sức khỏe toàn nền tảng – mỗi thành phần có trạng thái riêng, không suy diễn từ một dịch vụ đơn lẻ."
      hint="Trạng thái: HEALTHY / WARNING / CRITICAL / UNKNOWN / BLOCKED. UNKNOWN không tự chuyển thành HEALTHY."
    >
      <div className="po-health-groups">
        {groups.map(([group, items]) => (
          <div className="po-health-group" key={group}>
            <h3 className="po-group-title">{group}</h3>
            <div className="po-health-grid">
              {items.map((c) => (
                <div className={`po-health-card po-lv-${c.level.toLowerCase()}`} key={c.id}>
                  <div className="po-health-top">
                    <div style={{ minWidth: 0 }}>
                      <b>{c.name}</b>
                      <div className="muted small">{c.detail}</div>
                    </div>
                    <StatusPill level={c.level} />
                  </div>
                  <div className="po-health-meta">
                    <SourceTagPill source={c.source} />
                    <span className="muted small">Kiểm tra cuối: {fmtTime(c.lastCheckedAt)}</span>
                    {c.latencyMs !== null && <span className="muted small">Độ trễ: {c.latencyMs} ms</span>}
                  </div>
                  {c.message && <div className="small po-health-msg">{c.message}</div>}
                  {c.errors.length > 0 && (
                    <ul className="po-error-list">
                      {c.errors.map((e, i) => <li key={i}>{e}</li>)}
                    </ul>
                  )}
                  {c.incidents.length > 0 && (
                    <div className="small po-incidents">
                      <b>Lịch sử sự cố:</b>
                      <ul>{c.incidents.map((e, i) => <li key={i}>{e}</li>)}</ul>
                    </div>
                  )}
                  {onNavigate && (
                    <button type="button" className="btn small link" onClick={() => onNavigate(c.openIn)}>
                      Mở khu vực quản lý →
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

/* ---------- B. Platform Capacity ---------- */

export function CapacityPanel({ capacity }: { capacity: CapacityStat[]; }) {
  const gauges = capacity.filter((c) => c.usedBytes !== null && c.limitBytes !== null && c.pct !== null);
  const unavailable = capacity.filter((c) => c.source === 'UNAVAILABLE');
  return (
    <SectionCard
      title="Platform Capacity"
      subtitle="Dung lượng nền tảng – phân biệt dung lượng thật, giới hạn gói dịch vụ và dữ liệu ước tính."
      hint="Cảnh báo tại 70% / 85% / 95%. Không tự động xóa dữ liệu để giải phóng dung lượng."
    >
      <div className="use-gauges po-capacity-gauges">
        {gauges.map((c) => (
          <CapacityGauge
            key={c.id}
            label={c.name}
            usedBytes={c.usedBytes ?? 0}
            limitMb={(c.limitBytes ?? 0) / 1048576}
            pctOverride={c.pct}
          />
        ))}
      </div>
      {gauges.length === 0 && <p className="muted small">Chưa có số liệu dung lượng thực tế nào khả dụng.</p>}
      <div className="po-capacity-extra">
        {capacity.map((c) => (
          <div className={`po-cap-row ${c.level === 'CRITICAL' ? 'po-cap-crit' : c.level === 'WARNING' ? 'po-cap-warn' : ''}`} key={c.id}>
            <div style={{ minWidth: 0 }}>
              <b>{c.name}</b>
              <div className="muted small">{c.detail}</div>
              <div className="muted small">
                {c.usedBytes !== null ? formatBytes(c.usedBytes) : '—'}
                {c.limitBytes !== null && c.limitSource === 'plan' ? ` / giới hạn gói ${formatBytes(c.limitBytes)}` : ''}
                {c.pct !== null ? ` · ${c.pct.toFixed(0)}%` : ''}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
              <StatusPill level={c.level} />
              <SourceTagPill source={c.source} />
            </div>
          </div>
        ))}
      </div>
      {unavailable.length > 0 && (
        <p className="muted small">
          Các chỉ số {unavailable.map((c) => c.name).join(', ')} đang là UNAVAILABLE vì chưa có nguồn dữ liệu thực tế;
          không ước tính số liệu để hiển thị PASS.
        </p>
      )}
      <p className="muted small">
        Tăng trưởng &amp; dự báo: {capacity.some((c) => c.growth.available)
          ? 'ước tính từ dữ liệu lịch sử thực tế (ESTIMATED).'
          : 'chưa có dữ liệu lịch sử dung lượng; không ước tính tốc độ tăng trưởng hay dự báo (ghi UNAVAILABLE).'}
      </p>
    </SectionCard>
  );
}

/* ---------- C. Server Infrastructure ---------- */

export function ServerInfraPanel({ servers }: { servers: OverviewData['servers']; }) {
  return (
    <SectionCard
      title="Server Infrastructure"
      subtitle="Hạ tầng máy chủ – SV1 là nguồn cấu hình chuẩn; thay đổi chuẩn phải được phê duyệt và kiểm tra đồng bộ SV2."
      hint="Không tự động chuyển đổi máy chủ chỉ theo dung lượng; cần kiểm tra tính nhất quán và phê duyệt."
    >
      <div className="po-server-grid">
        <div className="po-server-card po-server-sv1">
          <div className="po-server-head">
            <div>
              <b>SV chính · SV1</b>
              <div className="muted small">{servers.sv1.role}</div>
            </div>
            <StatusPill level={servers.sv1.connectionLevel} />
          </div>
          <div className="po-server-stats">
            <span><b>Kết nối:</b> <SourceTagPill source={servers.sv1.connectionSource} /></span>
            <span><b>Sức khỏe DB:</b> <StatusPill level={servers.sv1.dbHealthLevel} /></span>
            <span><b>Storage:</b> <StatusPill level={servers.sv1.storageLevel} /></span>
            <span><b>Danh mục:</b> {servers.sv1.categoryCount} nhóm · {servers.sv1.providerCount} nhà cung cấp · {servers.sv1.componentCount} thành phần</span>
          </div>
          <p className="muted small">{servers.sv1.storageDetail}</p>
        </div>
        <div className={`po-server-card po-server-sv2 ${servers.sv2.registered ? '' : 'po-server-empty'}`}>
          <div className="po-server-head">
            <div>
              <b>SV phụ · SV2</b>
              <div className="muted small">{servers.sv2.statusDetail}</div>
            </div>
            <StatusPill level={servers.sv2.statusLevel} />
          </div>
          {servers.sv2.registered && servers.sv2.rows.length > 0 && (
            <ul className="list">
              {servers.sv2.rows.map((r) => (
                <li className="item" key={r.component_id ?? r.id}>
                  <div className="item-head">
                    <div style={{ minWidth: 0 }}>
                      <b>{r.provider_display_name || r.provider_name || 'SV2'}</b>
                      <div className="muted small">{r.component_name || 'thành phần'}</div>
                      {r.last_checked && <div className="muted small">Kiểm tra cuối: {fmtTime(r.last_checked)}</div>}
                    </div>
                    <StatusPill level={r.status === 'ok' ? 'HEALTHY' : r.status === 'degraded' ? 'WARNING' : r.status === 'down' ? 'CRITICAL' : 'UNKNOWN'} />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="po-sync-list">
            <b className="small">Tình trạng đồng bộ SV2</b>
            {servers.sv2.syncItems.map((s) => (
              <div className="po-sync-row" key={s.id}>
                <span>{s.label}</span>
                <StatusPill level={s.level} />
                <span className="muted small">{s.detail}</span>
              </div>
            ))}
            <div className="po-sync-row">
              <span>Khả năng chuyển đổi máy chủ</span>
              <StatusPill level={servers.sv2.failover.level} />
              <span className="muted small">{servers.sv2.failover.detail}</span>
            </div>
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

/* ---------- D. Tenant Overview ---------- */

export function TenantOverviewPanel({ data, onNavigate }: {
  data: OverviewData;
  onNavigate?: (tab: TabKey) => void;
}) {
  const t = data.tenants;
  return (
    <SectionCard
      title="Tổng quan nhà xe & người dùng"
      subtitle="Thống kê cấp nền tảng từ RPC platform_tenants_admin_list (chỉ Super Admin). Cách ly tenant tuyệt đối."
      action={onNavigate && <button type="button" className="btn small" onClick={() => onNavigate('tenants')}>Quản lý doanh nghiệp →</button>}
    >
      <div className="po-stats-grid">
        <button type="button" className="card po-stat-click" onClick={() => onNavigate?.('tenants')}>
          <b className="po-stat-value">{t.total}</b><span className="po-stat-title">Tổng số nhà xe</span>
        </button>
        <div className="card po-stat"><b className="po-stat-value ok">{t.active}</b><span className="po-stat-title">Đang hoạt động</span></div>
        <div className="card po-stat"><b className={`po-stat-value ${t.suspended > 0 ? 'warn' : ''}`}>{t.suspended}</b><span className="po-stat-title">Tạm ngưng</span></div>
        <div className="card po-stat"><b className="po-stat-value">{t.pending}</b><span className="po-stat-title">Chờ kích hoạt</span></div>
        <div className={`card po-stat ${t.withoutOwner > 0 ? 'po-stat-warn' : ''}`}>
          <b className={`po-stat-value ${t.withoutOwner > 0 ? 'warn' : 'ok'}`}>{t.withoutOwner}</b>
          <span className="po-stat-title">Chưa có Chủ</span>
        </div>
        <div className="card po-stat po-stat-unavail">
          <b className="po-stat-value small">UNAVAILABLE</b>
          <span className="po-stat-title">Người dùng / tài khoản hoạt động</span>
          <span className="muted small">{t.userStats.detail}</span>
        </div>
      </div>
      {t.expiringSoon.length > 0 && (
        <div className="notice notice-warn">
          <b>Cảnh báo gian hạn:</b>{' '}
          {t.expiringSoon.map((e) => `${e.name} (${e.kind}, ${fmtTime(e.at)})`).join(' · ')}
        </div>
      )}
      {data.tenantRows.length > 0 && (
        <div className="sa-table-wrap" style={{ marginTop: 12 }}>
          <table className="table sa-table-compact">
            <thead><tr><th>Nhà xe</th><th>Trạng thái</th><th>Gói</th><th>Hết hạn / dùng thử</th><th>Gemini</th></tr></thead>
            <tbody>
              {data.tenantRows.map((row) => (
                <tr key={row.id}>
                  <td>{row.name} <span className="muted small">· {row.code}</span></td>
                  <td>{row.status === 'active' ? 'Hoạt động' : row.status === 'suspended' ? 'Tạm ngưng' : 'Chờ kích hoạt'}</td>
                  <td>{row.subscription_plan === 'trial' ? 'Dùng thử' : row.subscription_plan === 'basic' ? 'Cơ bản' : 'Cao cấp'}</td>
                  <td className="small">
                    {row.subscription_expires_at ? fmtTime(row.subscription_expires_at)
                      : row.subscription_plan === 'trial' && row.trial_ends_at ? `Dùng thử đến ${fmtTime(row.trial_ends_at)}` : '—'}
                  </td>
                  <td>{row.gemini_connected ? `Đã kết nối (${row.gemini_model ?? '—'})` : 'Chưa kết nối'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small" style={{ marginTop: 10 }}>
        Super Admin chỉ xem thông tin quản trị nền tảng; không hiển thị dữ liệu nghiệp vụ riêng của nhà xe cho tenant khác.
      </p>
    </SectionCard>
  );
}

/* ---------- E. Security Overview ---------- */

export function SecurityPanel({ security }: { security: OverviewData['security']; }) {
  const cls = security.classification;
  return (
    <SectionCard
      title="Security Overview"
      subtitle="Tổng quan bảo mật – liên kết SA05; không đánh dấu toàn nền tảng PASS khi còn bằng chứng nghiệm thu chưa hoàn thành."
      hint={`Phân loại: Critical ${cls.critical} · High ${cls.high} · Medium ${cls.medium} · Low ${cls.low}. ${cls.reason}`}
      action={<StatusPill level={cls.level} />}
    >
      <div className="po-security-grid">
        <div className="card po-sec-card">
          <b>Mức độ bảo mật tổng thể</b>
          <p className="small">{cls.reason}</p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className="po-pill lv-critical">Critical {cls.critical}</span>
            <span className="po-pill lv-warn">High {cls.high}</span>
            <span className="po-pill lv-warn">Medium {cls.medium}</span>
            <span className="po-pill lv-unknown">Low {cls.low}</span>
          </div>
        </div>
        <div className="card po-sec-card">
          <b>Lỗ hổng bảo mật (quét gần nhất)</b>
          {security.sourceScan ? (
            <>
              <p className="small">
                {fmtTime(security.sourceScan.at)} · {security.sourceScan.scanned}/{security.sourceScan.eligible} tệp ·
                tổng {security.sourceScan.total} (critical {security.sourceScan.critical} · high {security.sourceScan.high} · medium {security.sourceScan.medium})
              </p>
              <p className="muted small">Dependency: {security.sourceScan.dependency}</p>
              <StatusPill level={security.sourceScan.complete ? (security.sourceScan.critical > 0 ? 'WARNING' : 'HEALTHY') : 'UNKNOWN'} />
            </>
          ) : <p className="muted small">Chưa có lượt quét SA05 lưu kết quả; không đánh giá PASS.</p>}
        </div>
        <div className="card po-sec-card">
          <b>Cảnh báo truy cập bất thường</b>
          {security.anomalies.length > 0 ? (
            <ul className="small">
              {security.anomalies.map((a, i) => <li key={i}>{fmtTime(a.at)} — {a.detail}</li>)}
            </ul>
          ) : <p className="muted small">Chưa ghi nhận cảnh báo truy cập bất thường trong phạm vi audit nền tảng.</p>}
        </div>
        <div className="card po-sec-card">
          <b>Runtime scanning</b>
          <p className="small">{security.runtimeScan.detail}</p>
          <StatusPill level={security.runtimeScan.level} />
        </div>
        <div className="card po-sec-card">
          <b>Backup</b>
          <p className="small">{security.backup.detail}</p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <StatusPill level={security.backup.level} />
            <SourceTagPill source={security.backup.source} />
          </div>
        </div>
        <div className="card po-sec-card">
          <b>Restore test</b>
          <p className="small">{security.restoreTest.detail}</p>
          <StatusPill level={security.restoreTest.level} />
        </div>
        <div className="card po-sec-card">
          <b>Lịch sử xử lý sự cố</b>
          {security.incidents.length > 0 ? (
            <ul className="small">
              {security.incidents.map((a, i) => <li key={i}>{fmtTime(a.at)} — {a.detail}</li>)}
            </ul>
          ) : <p className="muted small">Chưa ghi nhận sự cố bảo mật/tự bảo trì gần đây.</p>}
        </div>
      </div>
    </SectionCard>
  );
}

/* ---------- F. AI Workforce Overview ---------- */

const AI_STATE_LABEL: Record<string, string> = {
  IDLE: 'IDLE', RUNNING: 'RUNNING', SCANNING: 'SCANNING', REPAIRING: 'REPAIRING',
  TESTING: 'TESTING', PASS: 'PASS', FAIL: 'FAIL', BLOCKED: 'BLOCKED', UNKNOWN: 'UNKNOWN',
};

export function AiWorkforcePanel({ ai }: { ai: OverviewData['aiWorkforce']; }) {
  return (
    <SectionCard
      title="AI Workforce Overview"
      subtitle="Trạng thái AI từ dữ liệu run SA05 thật: chỉ hiển thị đang chạy khi có tiến trình thực tế."
      hint="Không sử dụng OpenRouter hoặc nhà cung cấp đã bị loại bỏ."
    >
      <div className="po-ai-grid">
        <div className={`card po-ai-status po-ai-${ai.state.toLowerCase()}`}>
          <b className="po-ai-state">{AI_STATE_LABEL[ai.state] ?? ai.state}</b>
          <p className="small">{ai.detail}</p>
          <div className="po-health-meta">
            <SourceTagPill source={ai.source} />
            <span className="muted small">Bật: {ai.enabled ? 'Có' : 'Không'}</span>
          </div>
        </div>
        <div className="card po-ai-card">
          <b>Tiến trình</b>
          <p className="small">
            Run đang hoạt động: <b>{ai.activeRuns}</b> · Task OpenCode hoạt động: <b>{ai.opencodeActive}</b>
          </p>
          <p className="muted small">
            Lượt gần nhất: {ai.lastRunAt ? fmtTime(ai.lastRunAt) : '—'}
            {ai.lastRunStatus ? ` · ${ai.lastRunStatus}` : ''}
          </p>
          {ai.scan && (
            <p className="small">
              Quét: {ai.scan.scanned}/{ai.scan.eligible} tệp · {ai.scan.total} phát hiện
              (critical {ai.scan.critical} · high {ai.scan.high} · medium {ai.scan.medium})
            </p>
          )}
        </div>
        <div className="card po-ai-card">
          <b>Hạn mức & tình trạng model</b>
          <p className="small">
            Model trong registry: <b>{ai.models.total}</b> ( bật {ai.models.enabled} · free đã kiểm chứng {ai.models.freeVerified} )
          </p>
          <p className="muted small">Nhà cung cấp: {ai.models.providers.length > 0 ? ai.models.providers.join(', ') : '—'}</p>
          {ai.models.openrouterPresent
            ? <p className="danger-text small">⚠ Danh mục chứa OpenRouter (đã bị loại bỏ); cần gỡ bỏ.</p>
            : <p className="muted small">Không có OpenRouter trong danh mục model.</p>}
          <p className="muted small">Hạn mức sử dụng: chưa có nguồn dữ liệu thực tế ⇒ UNAVAILABLE, không ước tính.</p>
        </div>
      </div>
    </SectionCard>
  );
}

/* ---------- G. Alert Center ---------- */

const ALERT_CLS: Record<AlertLevel, string> = { INFO: 'al-info', WARNING: 'al-warn', CRITICAL: 'al-crit' };

export function AlertCenterPanel({ alerts, onNavigate }: {
  alerts: PlatformAlert[];
  onNavigate?: (tab: TabKey) => void;
}) {
  const [filter, setFilter] = useState<AlertLevel | 'all'>('all');
  const filtered = filter === 'all' ? alerts : alerts.filter((a) => a.level === filter);
  const counts = {
    CRITICAL: alerts.filter((a) => a.level === 'CRITICAL').length,
    WARNING: alerts.filter((a) => a.level === 'WARNING').length,
    INFO: alerts.filter((a) => a.level === 'INFO').length,
  };
  return (
    <SectionCard
      title="Alert Center"
      subtitle="Trung tâm cảnh báo – chỉ cảnh báo từ bằng chứng thật; không tạo cảnh báo giả hoặc tự xóa lịch sử."
      action={(
        <div className="po-alert-filters">
          {(['all', 'CRITICAL', 'WARNING', 'INFO'] as const).map((f) => (
            <button
              key={f}
              type="button"
              className={`btn small ${filter === f ? 'primary' : ''}`}
              onClick={() => setFilter(f)}
            >
              {f === 'all' ? 'Tất cả' : f}
              {f !== 'all' && <span className="muted"> ({counts[f]})</span>}
            </button>
          ))}
        </div>
      )}
    >
      {filtered.length === 0 ? (
        <p className="muted small">Không có cảnh báo trong phạm vi lọc hiện tại.</p>
      ) : (
        <ul className="po-alert-list">
          {filtered.map((a) => (
            <li className={`po-alert ${ALERT_CLS[a.level]}`} key={a.id}>
              <div className="po-alert-main">
                <div className="po-alert-top">
                  <span className={`po-pill ${a.level === 'CRITICAL' ? 'lv-critical' : a.level === 'WARNING' ? 'lv-warn' : 'lv-unknown'}`}>{a.level}</span>
                  <b>{a.component}</b>
                  <span className="muted small">{fmtTime(a.at)}</span>
                </div>
                <div className="small">Nguyên nhân: {a.cause}</div>
                <div className="muted small">Ảnh hưởng: {a.impact}</div>
                <div className="small">
                  Trạng thái xử lý: {a.status} · Phụ trách: {a.owner}
                </div>
              </div>
              {onNavigate && (
                <button type="button" className="btn small link" onClick={() => onNavigate(a.openIn)}>
                  Mở nơi xử lý →
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/* ---------- H. Platform Activity ---------- */

const LEVEL_FILTER_OPTIONS: Array<AlertLevel | 'all'> = ['all', 'INFO', 'WARNING', 'CRITICAL'];

export function ActivityPanel({ activity, nowMs }: {
  activity: ActivityEntry[];
  nowMs: number;
}) {
  const [range, setRange] = useState<ActivityRange>('7d');
  const [component, setComponent] = useState('all');
  const [level, setLevel] = useState<AlertLevel | 'all'>('all');

  const components = useMemo(() => ['all', ...new Set(activity.map((e) => e.component))], [activity]);
  const fromMs = activityRangeStart(range, nowMs);
  const filtered = useMemo(
    () => filterActivity(activity, { fromMs, component, level }),
    [activity, fromMs, component, level],
  );
  const daily = useMemo(() => activityDailyCounts(filtered, fromMs, nowMs), [filtered, fromMs, nowMs]);
  const maxCount = Math.max(1, ...daily.map((d) => d.count));

  return (
    <SectionCard
      title="Platform Activity"
      subtitle="Nhật ký nền tảng – thay đổi cấu hình, triển khai, máy chủ, AI, sự cố, bảo mật và thao tác Super Admin."
      hint="Nhật ký chỉ đọc từ audit thật; không cho tài khoản không đủ quyền chỉnh sửa."
      action={(
        <div className="po-activity-filters">
          <select className="po-select" aria-label="Phạm vi thời gian" value={range} onChange={(e) => setRange(e.target.value as ActivityRange)}>
            <option value="24h">24 giờ</option>
            <option value="7d">7 ngày</option>
            <option value="30d">30 ngày</option>
            <option value="all">Tất cả</option>
          </select>
          <select className="po-select" aria-label="Thành phần" value={component} onChange={(e) => setComponent(e.target.value)}>
            {components.map((c) => <option key={c} value={c}>{c === 'all' ? 'Tất cả thành phần' : c}</option>)}
          </select>
          <select className="po-select" aria-label="Mức độ" value={level} onChange={(e) => setLevel(e.target.value as AlertLevel | 'all')}>
            {LEVEL_FILTER_OPTIONS.map((l) => <option key={l} value={l}>{l === 'all' ? 'Tất cả mức' : l}</option>)}
          </select>
        </div>
      )}
    >
      <div className="po-activity-chart" role="img" aria-label="Biểu đồ số sự kiện theo ngày">
        {daily.map((d) => (
          <div className="po-bar-col" key={d.label} title={`${d.label}: ${d.count} sự kiện`}>
            <div className="po-bar-track">
              <div className="po-bar" style={{ height: `${Math.max(4, (d.count / maxCount) * 100)}%` }} />
            </div>
            <span className="po-bar-label">{d.label.slice(5)}</span>
          </div>
        ))}
      </div>
      <ul className="po-activity-list">
        {filtered.length === 0 && <li className="muted small">Không có sự kiện trong phạm vi lọc.</li>}
        {filtered.slice(0, 60).map((e) => (
          <li key={e.id}>
            <span className={`po-pill ${e.level === 'CRITICAL' ? 'lv-critical' : e.level === 'WARNING' ? 'lv-warn' : 'lv-unknown'}`}>{e.level}</span>
            <span className="muted small po-act-time">{fmtTime(e.at)}</span>
            <b className="po-act-component">{e.component}</b>
            <span className="small">{e.action}{e.detail ? ` · ${e.detail}` : ''}</span>
            <span className="muted small">— {e.actor}</span>
          </li>
        ))}
        {filtered.length > 60 && <li className="muted small">Còn {filtered.length - 60} sự kiện khác (lưu ý: phạm vi tải là 200 sự kiện gần nhất).</li>}
      </ul>
    </SectionCard>
  );
}
