/** Tổng quan nền tảng (Platform Overview) – mô hình dữ liệu và logic thuần.
 *
 * Mọi trạng thái được suy ra từ nguồn dữ liệu thực tế do tầng fetch xác minh
 * (fetchPlatformOverviewSources trong lib/superAdmin.ts). Quy tắc bắt buộc:
 *  - Không có dữ liệu ⇒ UNKNOWN / UNAVAILABLE; UNKNOWN không tự chuyển thành HEALTHY.
 *  - Không dùng chỉ số SV1 để giả lập SV2; không dùng trạng thái Cloudflare thay Supabase.
 *  - Không suy diễn sức khỏe toàn nền tảng từ một dịch vụ riêng lẻ: mỗi thành phần
 *    có trạng thái riêng, tổng hợp chỉ là phép worst() có thể giải trình được.
 *  - Không tạo số liệu giả: bandwidth / CPU-RAM / người dùng / dự báo thiếu dữ liệu
 *    lịch sử thì ghi UNAVAILABLE kèm lý do, không ước tính thành PASS.
 *
 * Tầng này không import supabase: unit test import được mà không cần máy chủ.
 */
import type { InfraRow, PlatformAiModel, PlatformAuditRow, TenantRow } from './superAdmin';

export type HealthLevel = 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'UNKNOWN' | 'BLOCKED';
export type SourceTag = 'LIVE' | 'CACHED' | 'ESTIMATED' | 'UNAVAILABLE';
export type AlertLevel = 'INFO' | 'WARNING' | 'CRITICAL';
export type TabKey =
  | 'overview' | 'tenants' | 'infrastructure' | 'ai_models' | 'migration'
  | 'accounts' | 'audit' | 'self_healing' | 'wallet';

/** Trạng thái AI Workforce. TESTING là trạng thái dự phòng: chỉ xuất khi có bằng chứng
 *  kiểm thử thật trong run; hiện tại backend chưa ghi tín hiệu test riêng ⇒ không tự chuyển.
 *  UNKNOWN: không lấy được dữ liệu (API lỗi hoặc chưa đọc được cấu hình) — không giả thành IDLE. */
export type AiWorkforceState =
  | 'IDLE' | 'RUNNING' | 'SCANNING' | 'REPAIRING' | 'TESTING' | 'PASS' | 'FAIL' | 'BLOCKED' | 'UNKNOWN';

export interface PlatformStorageStats {
  database_bytes: number;
  storage_bytes: number;
  storage_objects: number;
  buckets: Array<{ bucket_id: string; object_count: number; bytes: number }>;
  updated_at: string;
}

export interface SelfHealSettings {
  enabled: boolean;
  schedule_mode: string;
  start_time: string;
  end_time: string;
  weekdays: number[];
  date_from: string | null;
  date_to: string | null;
  selected_dates: string[];
  timezone: string;
  stop_requested: boolean;
}

export interface SelfHealRun {
  id: string;
  requested_at: string;
  status: string;
  mode: string;
  details: Record<string, unknown>;
}

export interface SourceResult<T> {
  ok: boolean;
  value: T | null;
  error?: string;
  elapsedMs?: number;
}

export interface OverviewSources {
  now: string;
  tenants: SourceResult<TenantRow[]>;
  healthStats: SourceResult<Array<{ key: string; value: unknown; updated_at: string }>>;
  storageStats: SourceResult<PlatformStorageStats>;
  infrastructure: SourceResult<InfraRow[]>;
  selfHealSettings: SourceResult<SelfHealSettings>;
  selfHealRuns: SourceResult<SelfHealRun[]>;
  auditLogs: SourceResult<PlatformAuditRow[]>;
  aiModels: SourceResult<PlatformAiModel[]>;
}

export interface PlatformComponentHealth {
  id: string;
  name: string;
  group: string;
  level: HealthLevel;
  source: SourceTag;
  lastCheckedAt: string | null;
  latencyMs: number | null;
  detail: string;
  message: string;
  errors: string[];
  incidents: string[];
  openIn: TabKey;
}

export interface GrowthInfo {
  available: boolean;
  dailyGrowthBytes: number | null;
  detail: string;
}

export interface ForecastInfo {
  daysToLimit: number;
  at: string;
  basis: string;
}

export interface CapacityStat {
  id: string;
  name: string;
  server: 'SV1' | 'SV2';
  usedBytes: number | null;
  limitBytes: number | null;
  limitSource: 'plan' | 'none';
  pct: number | null;
  level: HealthLevel;
  source: SourceTag;
  detail: string;
  updatedAt: string | null;
  growth: GrowthInfo;
  forecast: ForecastInfo | null;
}

export interface SyncItem {
  id: string;
  label: string;
  level: HealthLevel;
  source: SourceTag;
  detail: string;
}

export interface ServerInfraOverview {
  sv1: {
    role: string;
    connectionLevel: HealthLevel;
    connectionSource: SourceTag;
    dbHealthLevel: HealthLevel;
    storageLevel: HealthLevel;
    storageDetail: string;
    categoryCount: number;
    providerCount: number;
    componentCount: number;
  };
  sv2: {
    registered: boolean;
    rows: InfraRow[];
    statusLevel: HealthLevel;
    statusDetail: string;
    syncItems: SyncItem[];
    failover: { level: HealthLevel; source: SourceTag; detail: string };
    lastCheckedAt: string | null;
  };
}

export interface TenantAnomaly {
  code: string;
  name: string;
  kind: string;
  at: string | null;
}

export interface TenantSummary {
  total: number;
  active: number;
  suspended: number;
  pending: number;
  withoutOwner: number;
  expiringSoon: TenantAnomaly[];
  userStats: { level: HealthLevel; source: SourceTag; detail: string };
}

export interface ScanSummary {
  at: string;
  complete: boolean;
  scanned: number;
  eligible: number;
  total: number;
  critical: number;
  high: number;
  medium: number;
  dependency: string;
}

export interface SecurityOverview {
  sourceScan: ScanSummary | null;
  anomalies: Array<{ at: string; detail: string }>;
  runtimeScan: { level: HealthLevel; source: SourceTag; detail: string };
  backup: { level: HealthLevel; source: SourceTag; detail: string; at: string | null };
  restoreTest: { level: HealthLevel; source: SourceTag; detail: string };
  incidents: Array<{ at: string; detail: string }>;
  /** Phân loại mức độ tổng thể: Critical = CRITICAL, High = WARNING/CRITICAL,
   *  Medium = WARNING, Low = INFO. Không bao giờ PASS khi còn critical chưa xử lý
   *  hoặc bằng chứng bắt buộc (runtime scan / restore test) chưa hoàn thành. */
  classification: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    level: HealthLevel;
    reason: string;
  };
}

/** Phân loại bảo mật tổng thể theo mức độ. Không bao giờ HEALTHY/PASS khi:
 *  - còn lỗ hổng Critical chưa xử lý (critical > 0), hoặc
 *  - bằng chứng bắt buộc chưa hoàn thành (runtime scan / restore test chưa có kết quả). */
export function classifySecurity(security: Omit<SecurityOverview, 'classification'>): SecurityOverview['classification'] {
  const scan = security.sourceScan;
  const critical = scan?.critical ?? 0;
  const high = scan?.high ?? 0;
  const medium = scan?.medium ?? 0;
  const low = scan ? Math.max(0, scan.total - critical - high - medium) : 0;
  const mandatoryIncomplete =
    security.runtimeScan.level === 'UNKNOWN' || security.restoreTest.level === 'UNKNOWN';

  let level: HealthLevel;
  let reason: string;
  if (critical > 0) {
    level = 'CRITICAL';
    reason = `Còn ${critical} lỗ hổng Critical chưa xử lý; không đánh giá bảo mật là PASS.`;
  } else if (mandatoryIncomplete && !scan) {
    level = 'UNKNOWN';
    reason = 'Chưa có bằng chứng bắt buộc (runtime scan / restore test / quét nguồn); không đánh giá PASS.';
  } else if (mandatoryIncomplete) {
    level = 'WARNING';
    reason = 'Có kết quả quét nhưng bằng chứng bắt buộc (runtime scan / restore test) chưa hoàn thành; không đánh PASS.';
  } else if (high > 0 || medium > 0) {
    level = 'WARNING';
    reason = `Có ${high} lỗ hổng High / ${medium} Medium cần xử lý; mức bảo mật suy giảm.`;
  } else if (low > 0) {
    level = 'WARNING';
    reason = `Có ${low} phát hiện Low; theo dõi và xử lý theo chính sách.`;
  } else if (scan && scan.complete) {
    level = 'HEALTHY';
    reason = 'Quét nguồn hoàn tất, không có phát hiện chặn và bằng chứng bắt buộc đã có.';
  } else {
    level = 'UNKNOWN';
    reason = 'Chưa có dữ liệu đủ để phân loại; không đánh giá PASS.';
  }
  return { critical, high, medium, low, level, reason };
}

export interface AiWorkforceOverview {
  state: AiWorkforceState;
  stateLabel: string;
  detail: string;
  source: SourceTag;
  enabled: boolean;
  stopRequested: boolean;
  activeRuns: number;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  scan: ScanSummary | null;
  opencodeActive: number;
  models: { total: number; enabled: number; freeVerified: number; providers: string[]; openrouterPresent: boolean };
}

export interface PlatformAlert {
  id: string;
  level: AlertLevel;
  component: string;
  cause: string;
  at: string | null;
  impact: string;
  status: 'mới' | 'đang xử lý';
  owner: string;
  openIn: TabKey;
}

export interface ActivityEntry {
  id: string;
  at: string;
  level: AlertLevel;
  kind: 'config' | 'deploy' | 'server' | 'ai' | 'incident' | 'security' | 'admin';
  component: string;
  actor: string;
  action: string;
  detail: string;
}

export interface OverviewData {
  loadedAt: string;
  sources: Array<{ name: string; ok: boolean; error?: string; elapsedMs?: number }>;
  overall: { level: HealthLevel; counts: Record<HealthLevel, number> };
  health: PlatformComponentHealth[];
  capacity: CapacityStat[];
  servers: ServerInfraOverview;
  tenants: TenantSummary;
  tenantRows: TenantRow[];
  security: SecurityOverview;
  aiWorkforce: AiWorkforceOverview;
  alerts: PlatformAlert[];
  activity: ActivityEntry[];
  storage: PlatformStorageStats | null;
}

const LEVEL_RANK: Record<HealthLevel, number> = { HEALTHY: 0, UNKNOWN: 1, WARNING: 2, CRITICAL: 3, BLOCKED: 4 };

export function levelLabel(level: HealthLevel): string {
  switch (level) {
    case 'HEALTHY': return 'HEALTHY';
    case 'WARNING': return 'WARNING';
    case 'CRITICAL': return 'CRITICAL';
    case 'BLOCKED': return 'BLOCKED';
    default: return 'UNKNOWN';
  }
}

export function sourceLabel(source: SourceTag): string {
  switch (source) {
    case 'LIVE': return 'LIVE';
    case 'CACHED': return 'CACHED';
    case 'ESTIMATED': return 'ESTIMATED';
    default: return 'UNAVAILABLE';
  }
}

/** Mức độ nghiêm trọng cao nhất trong tập; UNKNOWN xếp cao hơn HEALTHY (không tự thành HEALTHY). */
export function worstLevel(...levels: HealthLevel[]): HealthLevel {
  let worst: HealthLevel = 'HEALTHY';
  for (const level of levels) {
    if (LEVEL_RANK[level] > LEVEL_RANK[worst]) worst = level;
  }
  return worst;
}

/** Trạng thái từ kết quả probe hạ tầng: chỉ map giá trị có bằng chứng; thiếu dữ liệu = UNKNOWN. */
export function mapInfraLevel(status: string | null | undefined): HealthLevel {
  const key = String(status ?? '').toLowerCase();
  if (key === 'ok' || key === 'healthy') return 'HEALTHY';
  if (key === 'degraded') return 'WARNING';
  if (key === 'down') return 'CRITICAL';
  return 'UNKNOWN';
}

/** Phân cấp cảnh báo dung lượng theo ngưỡng 70 / 85 / 95%. */
export function capacityTier(pct: number): 'ok' | 'warn70' | 'warn85' | 'critical95' {
  if (pct >= 95) return 'critical95';
  if (pct >= 85) return 'warn85';
  if (pct >= 70) return 'warn70';
  return 'ok';
}

export function capacityLevel(pct: number): HealthLevel {
  const tier = capacityTier(pct);
  if (tier === 'critical95') return 'CRITICAL';
  if (tier === 'ok') return 'HEALTHY';
  return 'WARNING';
}

export interface CapacityCompute {
  pct: number | null;
  level: HealthLevel;
  tier: 'ok' | 'warn70' | 'warn85' | 'critical95';
}

/** Tính % sử dụng và mức cảnh báo; thiếu giới hạn hoặc dung lượng ⇒ UNKNOWN, không ước tính. */
export function computeCapacity(usedBytes: number | null, limitBytes: number | null): CapacityCompute {
  if (usedBytes === null || limitBytes === null || !Number.isFinite(usedBytes) || !Number.isFinite(limitBytes) || limitBytes <= 0 || usedBytes < 0) {
    return { pct: null, level: 'UNKNOWN', tier: 'ok' };
  }
  const pct = Math.min(100, (usedBytes / limitBytes) * 100);
  return { pct, level: capacityLevel(pct), tier: capacityTier(pct) };
}

export interface HistoryPoint { at: number; bytes: number; }

export interface GrowthEstimate {
  dailyGrowthBytes: number;
  daysToLimit: number;
  basis: string;
}

/** Ước tính tốc độ tăng trưởng (hồi quy tuyến tính) và dự báo ngày chạm giới hạn.
 * Chỉ tính khi có đủ dữ liệu lịch sử thực tế (≥ 2 điểm, trải ≥ 1 ngày, giới hạn dương). */
export function estimateGrowthAndForecast(
  history: HistoryPoint[],
  limitBytes: number,
  nowMs: number,
): GrowthEstimate | null {
  const points = history.filter((p) => Number.isFinite(p.at) && Number.isFinite(p.bytes) && p.bytes >= 0);
  if (points.length < 2 || limitBytes <= 0) return null;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const spanDays = (last.at - first.at) / 86_400_000;
  if (spanDays <= 0) return null;
  // Hồi quy tuyến tính bình phương nhỏ nhất: slope = Σ(x−x̄)(y−ȳ) / Σ(x−x̄)²
  const meanX = points.reduce((s, p) => s + (p.at - first.at) / 86_400_000, 0) / points.length;
  const meanY = points.reduce((s, p) => s + p.bytes, 0) / points.length;
  let num = 0;
  let den = 0;
  for (const p of points) {
    const x = (p.at - first.at) / 86_400_000;
    num += (x - meanX) * (p.bytes - meanY);
    den += (x - meanX) * (x - meanX);
  }
  if (den <= 0) return null;
  const slope = num / den;
  if (slope <= 0 || last.bytes >= limitBytes) return null;
  const daysToLimit = (limitBytes - last.bytes) / slope;
  if (!Number.isFinite(daysToLimit) || daysToLimit <= 0 || daysToLimit > 3650) return null;
  const forecastAt = last.at + daysToLimit * 86_400_000;
  if (!Number.isFinite(forecastAt) || forecastAt <= nowMs) return null;
  return {
    dailyGrowthBytes: slope,
    daysToLimit,
    basis: `Hồi quy tuyến tính trên ${points.length} điểm lịch sử thực tế (từ ${new Date(first.at).toLocaleDateString('vi-VN')})`,
  };
}

export function sv2RowsOf(rows: InfraRow[]): InfraRow[] {
  return rows.filter((r) =>
    [r.provider_name, r.provider_display_name, r.component_name, r.endpoint]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase('vi')
      .match(/\bsv2\b|máy chủ dự phòng|server 2/) !== null,
  );
}

export function cloudflareRowsOf(rows: InfraRow[]): InfraRow[] {
  return rows.filter((r) =>
    [r.adapter_type, r.component_type, r.provider_name, r.component_name]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase('vi')
      .match(/cloudflare|cdn|dns|tls/) !== null,
  );
}

function tsOf(value: string | null | undefined): number {
  if (!value) return Number.NaN;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : Number.NaN;
}

function isActiveRun(status: string): boolean {
  return ['queued', 'dispatching', 'running'].includes(status);
}

function scanSummaryOf(run: SelfHealRun): ScanSummary | null {
  const scan = run.details?.scan as Record<string, unknown> | undefined;
  if (!scan) return null;
  const coverage = scan.coverage as Record<string, unknown> | undefined;
  const summary = scan.summary as Record<string, unknown> | undefined;
  return {
    at: run.requested_at,
    complete: scan.complete === true,
    scanned: Number(coverage?.source_files_scanned ?? 0),
    eligible: Number(coverage?.source_files_eligible ?? 0),
    total: Number(summary?.total ?? 0),
    critical: Number(summary?.critical ?? 0),
    high: Number(summary?.high ?? 0),
    medium: Number(summary?.medium ?? 0),
    dependency: String(coverage?.dependency_advisories ?? 'không rõ'),
  };
}

export function latestScan(runs: SelfHealRun[]): ScanSummary | null {
  for (const run of runs) {
    const scan = scanSummaryOf(run);
    if (scan) return scan;
  }
  return null;
}

export function latestScanRun(runs: SelfHealRun[]): SelfHealRun | null {
  for (const run of runs) {
    if (run.details?.scan || typeof run.details?.scan_depth === 'string') return run;
  }
  return null;
}

/** Trạng thái AI Workforce từ dữ liệu thật: chỉ RUNNING/SCANNING/REPAIRING khi có run hoạt động thật.
 *  Không có bằng chứng cấu hình ⇒ UNKNOWN (không giả thành IDLE, vì IDLE phải là "đã xác nhận không có tác vụ"). */
export function mapAiWorkforceState(
  settings: SelfHealSettings | null,
  runs: SelfHealRun[],
): { state: AiWorkforceState; detail: string } {
  if (!settings) {
    // Không có bằng chứng cấu hình ⇒ không khẳng định trạng thái AI; UNKNOWN (không phải IDLE).
    return { state: 'UNKNOWN', detail: 'Không đọc được cấu hình tự bảo trì (API lỗi hoặc chưa có cấu hình); không khẳng định trạng thái AI là IDLE.' };
  }
  if (settings.stop_requested) {
    return { state: 'BLOCKED', detail: 'Đang ở chế độ dừng khẩn cấp (stop_requested = true); khóa nhận việc mới.' };
  }
  const active = runs.filter((r) => isActiveRun(r.status));
  if (active.length > 0) {
    // SCANNING: run hoạt động có bằng chứng quét (scan/scan_depth) và trạng thái quét chưa hoàn tất/tạm dừng.
    const scanning = active.some((r) => {
      const scanState = String(r.details?.scan_state ?? '');
      const hasScan = r.details?.scan !== undefined || typeof r.details?.scan_depth === 'string';
      return hasScan && (scanState === '' || scanState === 'running' || scanState === 'partial');
    });
    if (scanning) {
      return { state: 'SCANNING', detail: `${active.length} lượt quét/bảo trì đang hoạt động (tiến trình thật từ run SA05).` };
    }
    // REPAIRING: run hoạt động có worker OpenCode hoặc nhánh đã giao sửa.
    const repairing = active.some((r) => Array.isArray(r.details?.worker_runs) || Array.isArray(r.details?.branches));
    if (repairing) {
      return { state: 'REPAIRING', detail: `${active.length} lượt sửa lỗi đang hoạt động với worker OpenCode thật.` };
    }
    return { state: 'RUNNING', detail: `${active.length} lượt bảo trì đang hoạt động trên nhánh riêng.` };
  }
  const last = runs[0] ?? null;
  if (last?.status === 'success') {
    return { state: 'PASS', detail: `Lượt bảo trì gần nhất hoàn tất thành công (${last.requested_at}).` };
  }
  if (last?.status === 'failure') {
    return { state: 'FAIL', detail: `Lượt bảo trì gần nhất thất bại (${last.requested_at}); xem lịch sử run để nguyên nhân.` };
  }
  if (last?.status === 'cancelled') {
    return { state: 'IDLE', detail: `Lượt bảo trì gần nhất đã hủy (${last.requested_at}); không có tiến trình hoạt động.` };
  }
  if (settings.enabled) {
    return { state: 'IDLE', detail: 'Bảo trì tự động đang bật nhưng chưa có lượt chạy nào trong kỳ tích hợp; không hiển thị đang chạy.' };
  }
  return { state: 'IDLE', detail: 'Bảo trì tự động đang tắt; không có tiến trình AI nào đang chạy.' };
}

export function summarizeTenants(rows: TenantRow[], nowMs: number): TenantSummary {
  const expiringSoon: TenantAnomaly[] = [];
  for (const t of rows) {
    const horizon = nowMs + 7 * 86_400_000;
    let at: string | null = null;
    let kind = '';
    if (t.subscription_expires_at) {
      const ts = tsOf(t.subscription_expires_at);
      if (Number.isFinite(ts) && ts <= horizon) { at = t.subscription_expires_at; kind = 'Gói dịch vụ sắp hết hạn'; }
    }
    if (!at && t.subscription_plan === 'trial' && t.trial_ends_at) {
      const ts = tsOf(t.trial_ends_at);
      if (Number.isFinite(ts) && ts <= horizon) { at = t.trial_ends_at; kind = 'Hết thời gian dùng thử'; }
    }
    if (at) expiringSoon.push({ code: t.code, name: t.name, kind, at });
  }
  return {
    total: rows.length,
    active: rows.filter((t) => t.status === 'active').length,
    suspended: rows.filter((t) => t.status === 'suspended').length,
    pending: rows.filter((t) => t.status === 'pending').length,
    withoutOwner: rows.filter((t) => !t.has_owner).length,
    expiringSoon,
    userStats: {
      level: 'UNKNOWN',
      source: 'UNAVAILABLE',
      detail: 'Chưa có RPC tổng hợp số người dùng / tài khoản hoạt động cấp nền tảng; không ước tính số liệu.',
    },
  };
}

function auditAnomalyEntries(audit: PlatformAuditRow[]): Array<{ at: string; detail: string }> {
  const out: Array<{ at: string; detail: string }> = [];
  for (const row of audit) {
    const at = row.created_at;
    if (!at) continue;
    if (row.action === 'lock_admin') out.push({ at, detail: `Thu hồi quyền Super Admin của ${row.actor_email ?? row.actor_id ?? 'tài khoản'}` });
    if (row.action === 'emergency_stop') out.push({ at, detail: 'Đã kích hoạt dừng khẩn cấp tự bảo trì' });
    if (row.action === 'set_tenant_status') {
      const d = row.detail as Record<string, unknown> | null;
      if (d?.status === 'suspended') out.push({ at, detail: `Tạm ngưng nhà xe ${String(d.code ?? row.entity_id ?? '')}` });
    }
  }
  return out;
}

export function backupLevelFromStats(
  stats: Map<string, unknown> | Record<string, unknown>,
  telemetryUpdatedAt: string | null,
  nowMs: number,
): { level: HealthLevel; source: SourceTag; detail: string; at: string | null } {
  const neonRaw: unknown = typeof (stats as Map<string, unknown>).get === 'function'
    ? (stats as Map<string, unknown>).get('neon')
    : (stats as Record<string, unknown>)['neon'];
  const neon = neonRaw as { ok?: boolean; configured?: boolean } | undefined;
  if (!neon) {
    return { level: 'UNKNOWN', source: 'CACHED', detail: 'Chưa có telemetry sao lưu (neon) được ghi nhận; không đánh giá sao lưu là bình thường.', at: telemetryUpdatedAt };
  }
  const age = telemetryUpdatedAt ? nowMs - tsOf(telemetryUpdatedAt) : Number.POSITIVE_INFINITY;
  const fresh = Number.isFinite(age) && age >= 0 && age <= 30 * 60 * 60 * 1000;
  if (neon.configured === false) {
    return { level: 'WARNING', source: 'CACHED', detail: 'Backup Neon chưa được cấu hình (configured = false).', at: telemetryUpdatedAt };
  }
  if (neon.ok === false) {
    return { level: 'WARNING', source: 'CACHED', detail: 'Lần sao lưu gần nhất báo lỗi (ok = false).', at: telemetryUpdatedAt };
  }
  if (neon.ok === true && fresh) {
    return { level: 'HEALTHY', source: 'CACHED', detail: `Sao lưu Neon bình thường (telemetry ${telemetryUpdatedAt ?? '—'}).`, at: telemetryUpdatedAt };
  }
  return { level: 'WARNING', source: 'CACHED', detail: 'Telemetry sao lưu có nhưng đã cũ (> 30 giờ); cần kiểm tra job sao lưu.', at: telemetryUpdatedAt };
}

export interface AlertInput {
  capacity: CapacityStat[];
  components: PlatformComponentHealth[];
  tenants: TenantSummary;
  runs: SelfHealRun[];
  audit: PlatformAuditRow[];
  backup: { level: HealthLevel; at: string | null };
  nowMs: number;
}

/** Trung tâm cảnh báo: chỉ tạo cảnh báo từ bằng chứng thật; không tự xóa lịch sử. */
export function buildAlerts(input: AlertInput): PlatformAlert[] {
  const alerts: PlatformAlert[] = [];
  // id duy nhất theo thứ tự sinh: tránh trùng key React khi nhiều cảnh báo cùng thành phần/thời điểm.
  let seq = 0;
  const push = (a: Omit<PlatformAlert, 'id'>) => {
    alerts.push({ id: `alert-${++seq}`, ...a });
  };
  const rank: Record<AlertLevel, number> = { INFO: 0, WARNING: 1, CRITICAL: 2 };

  for (const c of input.capacity) {
    if (c.pct === null) continue;
    const tier = capacityTier(c.pct);
    if (tier === 'critical95') {
      push({ level: 'CRITICAL', component: c.name, cause: `Dung lượng đạt ${c.pct.toFixed(0)}% ngưỡng giới hạn gói (95%)`, at: c.updatedAt, impact: 'Có nguy cơ không thể ghi dữ liệu mới; đánh giá nâng gói hoặc dọn dẹp có phê duyệt (không tự xóa dữ liệu).', status: 'mới', owner: 'Super Admin', openIn: 'infrastructure' });
    } else if (tier === 'warn85') {
      push({ level: 'WARNING', component: c.name, cause: `Dung lượng đạt ${c.pct.toFixed(0)}% ngưỡng 85%`, at: c.updatedAt, impact: 'Cần theo dõi và lập kế hoạch trước khi chạm giới hạn.', status: 'mới', owner: 'Super Admin', openIn: 'infrastructure' });
    } else if (tier === 'warn70') {
      push({ level: 'WARNING', component: c.name, cause: `Dung lượng đạt ${c.pct.toFixed(0)}% ngưỡng 70%`, at: c.updatedAt, impact: 'Mức sử dụng đã vượt ngưỡng cảnh báo đầu tiên.', status: 'mới', owner: 'Super Admin', openIn: 'infrastructure' });
    }
  }

  for (const comp of input.components) {
    if (comp.level === 'CRITICAL') {
      push({ level: 'CRITICAL', component: comp.name, cause: comp.message, at: comp.lastCheckedAt, impact: `${comp.name} đang ở mức CRITICAL; ảnh hưởng đến dịch vụ nền tảng.`, status: 'mới', owner: 'Super Admin', openIn: comp.openIn });
    } else if (comp.level === 'WARNING') {
      push({ level: 'WARNING', component: comp.name, cause: comp.message, at: comp.lastCheckedAt, impact: `${comp.name} ở mức WARNING; cần kiểm tra nguyên nhân.`, status: 'mới', owner: 'Super Admin', openIn: comp.openIn });
    }
  }

  if (input.backup.level === 'CRITICAL') {
    push({ level: 'CRITICAL', component: 'Backup & Restore', cause: 'Trạng thái sao lưu ở mức CRITICAL', at: input.backup.at, impact: 'Nguy cơ mất dữ liệu; khôi phục từ bản sao lưu gần nhất.', status: 'mới', owner: 'Super Admin', openIn: 'infrastructure' });
  } else if (input.backup.level === 'WARNING') {
    push({ level: 'WARNING', component: 'Backup & Restore', cause: 'Trạng thái sao lưu suy giảm hoặc telemetry cũ', at: input.backup.at, impact: 'Cần kiểm tra job sao lưu và tính toàn vẹn bản sao lưu.', status: 'mới', owner: 'Super Admin', openIn: 'infrastructure' });
  }

  for (const t of input.tenants.expiringSoon) {
    push({ level: 'WARNING', component: `Nhà xe ${t.code}`, cause: `${t.kind} (${t.at ?? '—'})`, at: t.at, impact: 'Dịch vụ nhà xe có thể bị gián đoạn nếu không gia hạn.', status: 'mới', owner: 'Super Admin', openIn: 'tenants' });
  }
  if (input.tenants.withoutOwner > 0) {
    push({ level: 'WARNING', component: 'Quản lý nhà xe', cause: `${input.tenants.withoutOwner} nhà xe chưa có Chủ`, at: null, impact: 'Nhà xe chưa có chủ không thể quản lý nội bộ; cần tạo Chủ nhà xe.', status: 'mới', owner: 'Super Admin', openIn: 'tenants' });
  }
  if (input.tenants.suspended > 0) {
    push({ level: 'WARNING', component: 'Quản lý nhà xe', cause: `${input.tenants.suspended} nhà xe đang tạm ngưng`, at: null, impact: 'Dịch vụ của nhà xe đó đang bị tạm ngưng.', status: 'mới', owner: 'Super Admin', openIn: 'tenants' });
  }

  const recentMs = input.nowMs - 7 * 86_400_000;
  const recent = input.runs.filter((r) => { const t = tsOf(r.requested_at); return Number.isFinite(t) && t >= recentMs; });
  for (const run of recent) {
    if (run.status === 'failure') {
      const handled = input.runs.some((r2) => { const t2 = tsOf(r2.requested_at); return t2 > tsOf(run.requested_at) && r2.status === 'success'; });
      push({ level: 'WARNING', component: 'AI Self-Healing', cause: `Lượt bảo trì ${run.id.slice(0, 8)} thất bại`, at: run.requested_at, impact: 'Tự sửa lỗi chưa thành công; kiểm tra nguyên nhân và có thể giao OpenCode thủ công.', status: handled ? 'đang xử lý' : 'mới', owner: 'AI Self-Healing', openIn: 'self_healing' });
    } else if (run.status === 'cancelled') {
      push({ level: 'WARNING', component: 'AI Self-Healing', cause: `Lượt bảo trì ${run.id.slice(0, 8)} bị hủy`, at: run.requested_at, impact: 'Lượt xử lý không hoàn tất; tiến độ đã lưu để tiếp tục nếu cần.', status: 'mới', owner: 'AI Self-Healing', openIn: 'self_healing' });
    } else if (run.status === 'success') {
      push({ level: 'INFO', component: 'AI Self-Healing', cause: `Lượt bảo trì ${run.id.slice(0, 8)} hoàn tất`, at: run.requested_at, impact: 'Không có sự cố còn tồn tại từ lượt này.', status: 'đang xử lý', owner: 'AI Self-Healing', openIn: 'self_healing' });
    }
  }

  for (const row of input.audit) {
    if (row.action === 'lock_admin') {
      push({ level: 'WARNING', component: 'Bảo mật nền tảng', cause: `Thu hồi quyền Super Admin (${row.actor_email ?? row.actor_id ?? '—'})`, at: row.created_at, impact: 'Thay đổi quyền truy cập nền tảng; xác minh hành động có chủ đích.', status: 'mới', owner: 'Super Admin', openIn: 'accounts' });
    } else if (row.action === 'emergency_stop') {
      push({ level: 'WARNING', component: 'AI Self-Healing', cause: 'Kích hoạt dừng khẩn cấp', at: row.created_at, impact: 'Tự bảo trì bị khóa; chỉ tiếp tục sau khi kiểm tra và bật lại có chủ đích.', status: 'mới', owner: 'Super Admin', openIn: 'self_healing' });
    }
  }

  return alerts.sort((a, b) => (rank[b.level] - rank[a.level]) || String(b.at ?? '').localeCompare(String(a.at ?? '')));
}

const ACTIVITY_KIND: Record<string, ActivityEntry['kind']> = {
  tenants: 'config',
  platform_self_heal_settings: 'ai',
  platform_self_heal_run: 'ai',
  infrastructure_providers: 'server',
  migration_jobs: 'server',
  platform_ai_models: 'config',
  admins: 'security',
};

function auditKind(entity: string): ActivityEntry['kind'] {
  return ACTIVITY_KIND[entity] ?? 'admin';
}

function activityLevelOf(kind: ActivityEntry['kind'], action: string, status?: string): AlertLevel {
  if (kind === 'incident') return 'CRITICAL';
  if (action === 'lock_admin' || action === 'emergency_stop') return 'WARNING';
  if (action === 'set_tenant_status') return 'WARNING';
  if (status === 'failure') return 'CRITICAL';
  if (status === 'cancelled' || status === 'suspended') return 'WARNING';
  return 'INFO';
}

export function buildActivity(audit: PlatformAuditRow[], runs: SelfHealRun[]): ActivityEntry[] {
  const entries: ActivityEntry[] = [];
  for (const row of audit) {
    if (!row.created_at) continue;
    const kind = auditKind(row.entity);
    const action = row.action;
    entries.push({
      id: `audit-${row.id}`,
      at: row.created_at,
      level: activityLevelOf(kind, action),
      kind,
      component: row.entity,
      actor: row.actor_email ?? row.actor_id ?? '—',
      action,
      detail: row.detail ? 'Chi tiết đã ghi nhận' : '',
    });
  }
  for (const run of runs) {
    if (!run.requested_at) continue;
    const kind: ActivityEntry['kind'] = run.status === 'failure' || run.status === 'cancelled' ? 'incident' : 'ai';
    entries.push({
      id: `run-${run.id}`,
      at: run.requested_at,
      level: activityLevelOf(kind, run.status, run.status),
      kind,
      component: 'AI Self-Healing',
      actor: run.mode === 'scheduled' ? 'Cron SA05' : 'Super Admin',
      action: `bảo trì ${run.mode === 'scheduled' ? 'theo lịch' : 'thủ công'}`,
      detail: `Trạng thái: ${run.status}`,
    });
  }
  return entries.sort((a, b) => b.at.localeCompare(a.at));
}

export type ActivityRange = '24h' | '7d' | '30d' | 'all';

export function activityRangeStart(range: ActivityRange, nowMs: number): number {
  if (range === 'all') return 0;
  if (range === '24h') return nowMs - 24 * 3600_000;
  if (range === '7d') return nowMs - 7 * 86_400_000;
  return nowMs - 30 * 86_400_000;
}

export interface ActivityFilter {
  fromMs: number;
  component: string;
  level: AlertLevel | 'all';
}

export function filterActivity(entries: ActivityEntry[], filter: ActivityFilter): ActivityEntry[] {
  return entries.filter((e) => {
    const t = tsOf(e.at);
    if (Number.isFinite(t) && t < filter.fromMs) return false;
    if (filter.component !== 'all' && e.component !== filter.component) return false;
    if (filter.level !== 'all' && e.level !== filter.level) return false;
    return true;
  });
}

/** Đếm sự kiện theo ngày (tối đa 30 nhóm, kết thúc hôm nay) từ dữ liệu thật đã lọc. */
export function activityDailyCounts(entries: ActivityEntry[], fromMs: number, nowMs: number): Array<{ label: string; count: number }> {
  const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const startDay = dayKey(fromMs);
  const today = dayKey(nowMs);
  const startMs = Date.parse(`${startDay}T00:00:00Z`);
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const spanDays = Math.round((todayMs - startMs) / 86_400_000);
  const days = Math.max(1, Math.min(30, spanDays + 1));
  const buckets = new Map<string, number>();
  const firstMs = todayMs - (days - 1) * 86_400_000;
  for (let i = 0; i < days; i += 1) {
    buckets.set(dayKey(firstMs + i * 86_400_000), 0);
  }
  for (const e of entries) {
    const t = tsOf(e.at);
    if (!Number.isFinite(t)) continue;
    const key = dayKey(t);
    if (!buckets.has(key)) continue;
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  return [...buckets.entries()].map(([label, count]) => ({ label, count }));
}

/** Xây dựng toàn bộ mô hình tổng quan từ các nguồn dữ liệu thực tế. */
export function buildOverview(
  sources: OverviewSources,
  limits: { dbLimitMb: number; fileLimitMb: number },
  // Dùng cùng mốc thời gian của snapshot đã fetch; không trộn telemetry cũ với Date.now()
  // ở một thời điểm khác, gây trạng thái backup sai và unit test phụ thuộc đồng hồ runner.
  // Dùng cùng mốc thời gian của snapshot đã fetch; không trộn telemetry cũ với Date.now()
  // ở một thời điểm khác, gây trạng thái backup sai và unit test phụ thuộc đồng hồ runner.
  nowMs: number = Number.isFinite(Date.parse(sources.now)) ? Date.parse(sources.now) : Date.now(),
): OverviewData {
  const nowIso = sources.now;
  const statsMap = new Map<string, unknown>();
  let telemetryUpdatedAt: string | null = null;
  for (const row of sources.healthStats.value ?? []) {
    statsMap.set(row.key, row.value);
    if (!telemetryUpdatedAt || tsOf(row.updated_at) > tsOf(telemetryUpdatedAt)) telemetryUpdatedAt = row.updated_at;
  }
  const statsOk = sources.healthStats.ok;
  const storage = sources.storageStats.value;
  const storageOk = sources.storageStats.ok;
  const infraRows = sources.infrastructure.value ?? [];
  const infraOk = sources.infrastructure.ok;
  const settings = sources.selfHealSettings.value;
  const runs = sources.selfHealRuns.value ?? [];
  const audit = sources.auditLogs.value ?? [];
  const models = sources.aiModels.value ?? [];

  const health: PlatformComponentHealth[] = [];

  // 1. TMS Tenant – probe thực tế là RPC platform_tenants_admin_list (quy hồi dữ liệu nhà xe thật).
  //    RPC thành công + trả dữ liệu thật ⇒ có bằng chứng dịch vụ đang phục vụ; không đánh HEALTHY
  //    chỉ vì một RPC bất kỳ thành công.
  const tenantsOk = sources.tenants.ok;
  health.push({
    id: 'tms-tenant', name: 'TMS Tenant', group: 'Nền tảng',
    level: tenantsOk ? 'HEALTHY' : 'UNKNOWN',
    source: 'LIVE',
    lastCheckedAt: tenantsOk ? nowIso : null,
    latencyMs: sources.tenants.elapsedMs ?? null,
    detail: tenantsOk
      ? `RPC platform_tenants_admin_list thực thi thành công, trả ${sources.tenants.value?.length ?? 0} nhà xe thật từ cơ sở dữ liệu.`
      : (sources.tenants.error ?? 'Không gọi được RPC quản lý nhà xe.'),
    message: tenantsOk ? 'Dịch vụ nhà xe phục vụ bình thường' : 'Không lấy được dữ liệu kiểm tra',
    errors: tenantsOk ? [] : [sources.tenants.error ?? 'RPC platform_tenants_admin_list thất bại'],
    incidents: [],
    openIn: 'overview',
  });

  // 2. TMS Super Admin – phiên đã được xác minh (is_platform_admin) là bằng chứng thật; kết hợp
  //    probe tenant sống. Không đánh HEALTHY chỉ vì health_stats RPC thành công (chỉ đọc bảng telemetry).
  const saLevel: HealthLevel = tenantsOk ? 'HEALTHY' : (statsOk ? 'WARNING' : 'UNKNOWN');
  health.push({
    id: 'super-admin', name: 'TMS Super Admin', group: 'Nền tảng',
    level: saLevel,
    source: 'LIVE',
    lastCheckedAt: nowIso,
    latencyMs: tenantsOk ? (sources.tenants.elapsedMs ?? null) : (statsOk ? (sources.healthStats.elapsedMs ?? null) : null),
    detail: saLevel === 'HEALTHY'
      ? 'Phiên Super Admin xác minh (is_platform_admin) và probe tenant sống thành công.'
      : statsOk
        ? 'Phiên xác minh nhưng probe tenant không khả dụng; cần kiểm tra lại dịch vụ nhà xe.'
        : (sources.tenants.error ?? 'Không xác minh được nền tảng.'),
    message: saLevel === 'HEALTHY' ? 'Quyền và kết nối nền tảng bình thường' : 'Cần kiểm tra probe nền tảng',
    errors: saLevel === 'HEALTHY' ? [] : [sources.tenants.error ?? 'RPC nền tảng không khả dụng'],
    incidents: [],
    openIn: 'accounts',
  });

  // 3. Supabase SV1 – bằng chứng thật là RPC platform_storage_stats (pg_database_size + storage thật).
  //    Không dùng health_stats (chỉ telemetry backup) để khẳng định DB/Storage khỏe.
  const sv1DbLevel: HealthLevel = storageOk ? 'HEALTHY' : 'UNKNOWN';
  const sv1StorageLevel: HealthLevel = storageOk ? 'HEALTHY' : 'UNKNOWN';
  health.push({
    id: 'supabase-sv1', name: 'Supabase SV1', group: 'Hạ tầng',
    level: worstLevel(sv1DbLevel, sv1StorageLevel),
    source: 'LIVE',
    lastCheckedAt: storageOk ? (storage?.updated_at ?? nowIso) : null,
    latencyMs: storageOk ? (sources.storageStats.elapsedMs ?? null) : null,
    detail: storageOk
      ? `Cơ sở dữ liệu và Storage đọc được số liệu thật từ RPC platform_storage_stats (updated_at ${storage?.updated_at ?? '—'}).`
      : (sources.storageStats.error ?? 'Không lấy được thống kê dung lượng DB/Storage thực tế.'),
    message: storageOk ? 'Cơ sở dữ liệu và lưu trữ bình thường' : 'Chưa lấy được dữ liệu kiểm tra DB/Storage',
    errors: storageOk ? [] : [sources.storageStats.error ?? 'RPC platform_storage_stats thất bại'],
    incidents: [],
    openIn: 'infrastructure',
  });

  // 4. Supabase SV2 – chỉ từ rows hạ tầng đã đăng ký SV2; không dùng số liệu SV1.
  const sv2Rows = sv2RowsOf(infraRows);
  const sv2Level = infraOk && sv2Rows.length > 0
    ? worstLevel(...sv2Rows.map((r) => mapInfraLevel(r.status)))
    : 'UNKNOWN';
  health.push({
    id: 'supabase-sv2', name: 'Supabase SV2', group: 'Hạ tầng',
    level: sv2Level,
    source: 'CACHED',
    lastCheckedAt: sv2Rows.map((r) => r.last_checked).filter(Boolean).sort().at(-1) ?? null,
    latencyMs: null,
    detail: sv2Rows.length > 0
      ? `Trạng thái từ ${sv2Rows.length} thành phần SV2 đã đăng ký trong danh mục giám sát (kiểm tra cuối lần lượt ghi nhận).`
      : 'Chưa đăng ký SV2 trong danh mục giám sát; không dùng số liệu SV1 để giả lập trạng thái.',
    message: sv2Rows.length > 0 ? 'Trạng thái từ probe SV2 đã đăng ký' : 'Chưa có dữ liệu probe SV2',
    errors: [],
    incidents: [],
    openIn: 'infrastructure',
  });

  // 5. Cloudflare – chỉ từ rows Cloudflare/CDN/DNS/TLS đã đăng ký.
  const cfRows = cloudflareRowsOf(infraRows);
  health.push({
    id: 'cloudflare', name: 'Cloudflare', group: 'Hạ tầng',
    level: infraOk && cfRows.length > 0 ? worstLevel(...cfRows.map((r) => mapInfraLevel(r.status))) : 'UNKNOWN',
    source: 'CACHED',
    lastCheckedAt: cfRows.map((r) => r.last_checked).filter(Boolean).sort().at(-1) ?? null,
    latencyMs: null,
    detail: cfRows.length > 0
      ? `Trạng thái từ ${cfRows.length} thành phần Cloudflare/CDN/DNS/TLS trong danh mục giám sát.`
      : 'Chưa đăng ký thành phần Cloudflare trong danh mục giám sát.',
    message: cfRows.length > 0 ? 'Trạng thái từ probe Cloudflare đã đăng ký' : 'Chưa có dữ liệu probe Cloudflare',
    errors: [],
    incidents: [],
    openIn: 'infrastructure',
  });

  // 6. AI Workforce – từ cấu hình và run SA05 thật.
  const aiState = mapAiWorkforceState(settings, runs);
  // FAIL = bằng chứng lỗi ⇒ CRITICAL; BLOCKED = dừng khẩn cấp; UNKNOWN = không có bằng chứng;
  // các trạng thái còn lại (IDLE/PASS/RUNNING/SCANNING/REPAIRING) là hoạt động theo tiến trình thật.
  const aiLevel: HealthLevel = aiState.state === 'FAIL' ? 'CRITICAL'
    : aiState.state === 'BLOCKED' ? 'BLOCKED'
    : aiState.state === 'UNKNOWN' ? 'UNKNOWN'
    : 'HEALTHY';
  health.push({
    id: 'ai-workforce', name: 'AI Workforce', group: 'AI',
    level: settings ? aiLevel : 'UNKNOWN',
    source: 'CACHED',
    lastCheckedAt: runs[0]?.requested_at ?? null,
    latencyMs: null,
    detail: settings ? aiState.detail : (sources.selfHealSettings.error ?? 'Không đọc được cấu hình tự bảo trì.'),
    message: settings ? `Trạng thái: ${aiState.state}` : 'Không lấy được dữ liệu AI',
    errors: settings ? [] : [sources.selfHealSettings.error ?? 'RPC platform_self_heal_settings_get thất bại'],
    incidents: runs.filter((r) => r.status === 'failure').map((r) => `Run ${r.id.slice(0, 8)} thất bại (${r.requested_at})`),
    openIn: 'self_healing',
  });

  // 7. Security Center (SA05) – từ phân loại bảo mật thực tế (không PASS khi critical/bằng chứng thiếu).
  const scan = latestScan(runs);
  const securityBaseForHealth: Omit<SecurityOverview, 'classification'> = {
    sourceScan: scan,
    anomalies: [],
    runtimeScan: { level: 'UNKNOWN', source: 'UNAVAILABLE', detail: 'runtime scan chưa có' },
    backup: { level: 'UNKNOWN', source: 'UNAVAILABLE', detail: '', at: null },
    restoreTest: { level: 'UNKNOWN', source: 'UNAVAILABLE', detail: 'restore test chưa có' },
    incidents: [],
  };
  const secClass = classifySecurity(securityBaseForHealth);
  health.push({
    id: 'security-center', name: 'Security Center (SA05)', group: 'Bảo mật',
    level: secClass.level,
    source: 'CACHED',
    lastCheckedAt: scan?.at ?? null,
    latencyMs: null,
    detail: scan
      ? `Lượt quét gần nhất ${scan.at}: ${scan.scanned}/${scan.eligible} tệp, ${scan.total} phát hiện (critical ${scan.critical} · high ${scan.high} · medium ${scan.medium}). ${secClass.reason}`
      : `Chưa có lượt quét SA05 lưu kết quả. ${secClass.reason}`,
    message: secClass.reason,
    errors: [],
    incidents: [],
    openIn: 'self_healing',
  });

  // 8. Backup & Restore – telemetry Neon thật (ghi bởi job sao lưu đêm).
  const backup = backupLevelFromStats(statsMap, telemetryUpdatedAt, nowMs);
  health.push({
    id: 'backup-restore', name: 'Backup & Restore', group: 'Bảo mật',
    level: backup.level,
    source: backup.source,
    lastCheckedAt: backup.at,
    latencyMs: null,
    detail: backup.detail,
    message: backup.level === 'HEALTHY' ? 'Sao lưu gần nhất bình thường' : backup.level === 'WARNING' ? 'Sao lưu cần kiểm tra' : 'Chưa có dữ liệu sao lưu',
    // WARNING là trạng thái cần kiểm tra (detail mang lý do); không phải lỗi cụ thể ⇒ errors trống.
    errors: [],
    incidents: [],
    openIn: 'infrastructure',
  });

  // 9. Các dịch vụ kết nối quan trọng – mỗi nhà cung cấp trong danh mục hạ tầng.
  const providers = new Map<string, InfraRow>();
  for (const r of infraRows) {
    if (r.provider_id && !providers.has(r.provider_id)) providers.set(r.provider_id, r);
  }
  for (const [pid, row] of providers) {
    const comps = infraRows.filter((r) => r.provider_id === pid);
    health.push({
      id: `service-${pid}`,
      name: row.provider_display_name || row.provider_name || 'Dịch vụ kết nối',
      group: 'Dịch vụ kết nối',
      level: infraOk && comps.length > 0 ? worstLevel(...comps.map((c) => mapInfraLevel(c.status))) : 'UNKNOWN',
      source: 'CACHED',
      lastCheckedAt: comps.map((c) => c.last_checked).filter(Boolean).sort().at(-1) ?? null,
      latencyMs: null,
      detail: `${comps.length} thành phần được giám sát trong danh mục hạ tầng.`,
      message: comps.length > 0 ? 'Trạng thái từ probe hạ tầng' : 'Chưa có thành phần giám sát',
      errors: [],
      incidents: [],
      openIn: 'infrastructure',
    });
  }

  // Capacity – giữ gauge thật (Database/Storage SV1) + các chỉ số thiếu nguồn ghi UNAVAILABLE.
  const dbUsed = storage?.database_bytes ?? null;
  const storeUsed = storage?.storage_bytes ?? null;
  const dbLimit = limits.dbLimitMb > 0 ? limits.dbLimitMb * 1048576 : null;
  const fileLimit = limits.fileLimitMb > 0 ? limits.fileLimitMb * 1048576 : null;
  const noHistory = { available: false, dailyGrowthBytes: null, detail: 'Chưa có dữ liệu lịch sử dung lượng; không ước tính tốc độ tăng trưởng.' };
  const capacity: CapacityStat[] = [
    {
      id: 'db-sv1', name: 'Database SV1', server: 'SV1',
      usedBytes: dbUsed, limitBytes: dbLimit, limitSource: dbLimit !== null ? 'plan' : 'none',
      ...capacityOf(dbUsed, dbLimit),
      source: storageOk ? 'LIVE' : 'UNAVAILABLE',
      detail: storageOk ? `Dung lượng database thật từ pg_database_size (${storage?.updated_at ?? '—'}).` : (sources.storageStats.error ?? 'Không lấy được thống kê dung lượng.'),
      updatedAt: storage?.updated_at ?? null,
      growth: noHistory, forecast: null,
    },
    {
      id: 'storage-sv1', name: 'Storage SV1', server: 'SV1',
      usedBytes: storeUsed, limitBytes: fileLimit, limitSource: fileLimit !== null ? 'plan' : 'none',
      ...capacityOf(storeUsed, fileLimit),
      source: storageOk ? 'LIVE' : 'UNAVAILABLE',
      detail: storageOk ? `Dung lượng Storage thật từ storage.objects (${storage?.updated_at ?? '—'}).` : (sources.storageStats.error ?? 'Không lấy được thống kê dung lượng.'),
      updatedAt: storage?.updated_at ?? null,
      growth: noHistory, forecast: null,
    },
    {
      id: 'bandwidth', name: 'Băng thông', server: 'SV1',
      usedBytes: null, limitBytes: null, limitSource: 'none',
      ...capacityOf(null, null),
      source: 'UNAVAILABLE',
      detail: 'Supabase không expose chỉ số băng thông qua API nền tảng; không ước tính số liệu.',
      updatedAt: null,
      growth: noHistory, forecast: null,
    },
    {
      id: 'cpu-ram', name: 'CPU / RAM', server: 'SV1',
      usedBytes: null, limitBytes: null, limitSource: 'none',
      ...capacityOf(null, null),
      source: 'UNAVAILABLE',
      detail: 'Nhà cung cấp chưa expose chỉ số CPU/RAM qua API này; không ước tính số liệu.',
      updatedAt: null,
      growth: noHistory, forecast: null,
    },
    {
      id: 'db-sv2', name: 'Database SV2', server: 'SV2',
      usedBytes: null, limitBytes: null, limitSource: 'none',
      ...capacityOf(null, null),
      source: 'UNAVAILABLE',
      detail: sv2Rows.length > 0 ? 'SV2 đã đăng ký nhưng chưa có bộ đo dung lượng; không dùng số liệu SV1 giả lập.' : 'Chưa kết nối bộ đo dung lượng SV2.',
      updatedAt: null,
      growth: noHistory, forecast: null,
    },
    {
      id: 'storage-sv2', name: 'Storage SV2', server: 'SV2',
      usedBytes: null, limitBytes: null, limitSource: 'none',
      ...capacityOf(null, null),
      source: 'UNAVAILABLE',
      detail: sv2Rows.length > 0 ? 'SV2 đã đăng ký nhưng chưa có bộ đo Storage; không dùng số liệu SV1 giả lập.' : 'Chưa kết nối bộ đo Storage SV2.',
      updatedAt: null,
      growth: noHistory, forecast: null,
    },
  ];

  // Server infrastructure
  const syncUnavailable = (label: string) => ({
    id: label, label,
    level: 'UNKNOWN' as HealthLevel,
    source: 'UNAVAILABLE' as SourceTag,
    detail: 'Chưa có probe đồng bộ SV2 được phê duyệt; không suy diễn từ trạng thái SV1.',
  });
  const servers: ServerInfraOverview = {
    sv1: {
      role: 'SV chính · write-primary đang phục vụ (xác nhận từ phiên Super Admin hiện tại)',
      // Bằng chứng kết nối thật: probe tenant sống (platform_tenants_admin_list) hoặc storage stats.
      // Không dùng health_stats (chỉ telemetry backup) để khẳng định kết nối DB.
      connectionLevel: tenantsOk ? 'HEALTHY' : (storageOk ? 'HEALTHY' : 'UNKNOWN'),
      connectionSource: 'LIVE',
      dbHealthLevel: sv1DbLevel,
      storageLevel: sv1StorageLevel,
      storageDetail: storageOk ? `Dung lượng đọc được từ RPC platform_storage_stats (${storage?.updated_at ?? '—'}).` : (sources.storageStats.error ?? 'Chưa lấy được số liệu dung lượng.'),
      categoryCount: new Set(infraRows.map((r) => r.category_id)).size,
      providerCount: providers.size,
      componentCount: infraRows.length,
    },
    sv2: {
      registered: sv2Rows.length > 0,
      rows: sv2Rows,
      statusLevel: sv2Level,
      statusDetail: sv2Rows.length > 0
        ? `${sv2Rows.length} thành phần SV2 đã đăng ký; trạng thái từ lần kiểm tra cuối được ghi nhận.`
        : 'SV2 chưa được khai báo trong danh mục giám sát.',
      syncItems: [
        syncUnavailable('schema'),
        syncUnavailable('migrations'),
        syncUnavailable('functions'),
        syncUnavailable('triggers'),
        syncUnavailable('RLS'),
      ],
      failover: {
        level: 'UNKNOWN',
        source: 'UNAVAILABLE',
        detail: 'Chưa kích hoạt đánh giá failover; không tự chuyển đổi máy chủ theo dung lượng. Cần gate kiểm tra nhất quán và phê duyệt.',
      },
      lastCheckedAt: sv2Rows.map((r) => r.last_checked).filter(Boolean).sort().at(-1) ?? null,
    },
  };

  // Tenants
  const tenants = summarizeTenants(sources.tenants.value ?? [], nowMs);

  // Security
  const anomalies = auditAnomalyEntries(audit);
  const incidents = [
    ...runs.filter((r) => r.status === 'failure').map((r) => ({ at: r.requested_at, detail: `Run SA05 thất bại (${r.id.slice(0, 8)})` })),
    ...runs.filter((r) => r.status === 'cancelled').map((r) => ({ at: r.requested_at, detail: `Run SA05 bị hủy (${r.id.slice(0, 8)})` })),
    ...anomalies,
  ];
  const securityBase: Omit<SecurityOverview, 'classification'> = {
    sourceScan: scan,
    anomalies,
    runtimeScan: {
      level: 'UNKNOWN',
      source: 'UNAVAILABLE',
      detail: 'Chưa có cơ chế quét runtime Production; quét SA05 chỉ dành cho mã nguồn và CI. Không đánh dấu PASS.',
    },
    backup,
    restoreTest: {
      level: 'UNKNOWN',
      source: 'UNAVAILABLE',
      detail: 'Chưa có bằng chứng restore test được ghi nhận; không đánh dấu khôi phục là PASS.',
    },
    incidents,
  };
  const security: SecurityOverview = {
    ...securityBase,
    classification: classifySecurity(securityBase),
  };

  // AI Workforce
  const aiModels = models ?? [];
  const aiWorkforce: AiWorkforceOverview = {
    state: aiState.state,
    stateLabel: aiState.state,
    detail: aiState.detail,
    source: settings ? 'CACHED' : 'UNAVAILABLE',
    enabled: settings?.enabled ?? false,
    stopRequested: settings?.stop_requested ?? false,
    activeRuns: runs.filter((r) => isActiveRun(r.status)).length,
    lastRunAt: runs[0]?.requested_at ?? null,
    lastRunStatus: runs[0]?.status ?? null,
    scan: scan,
    opencodeActive: runs.flatMap((r) => (Array.isArray(r.details?.worker_runs) ? r.details.worker_runs as unknown[] : [])).length,
    models: {
      total: aiModels.length,
      enabled: aiModels.filter((m) => m.enabled).length,
      freeVerified: aiModels.filter((m) => m.free_tier && m.free_verified_at).length,
      providers: [...new Set(aiModels.map((m) => m.provider))],
      openrouterPresent: aiModels.some((m) => m.provider.toLowerCase() === 'openrouter'),
    },
  };

  // Alerts
  const alerts = buildAlerts({
    capacity,
    components: health,
    tenants,
    runs,
    audit,
    backup: { level: backup.level, at: backup.at },
    nowMs,
  });

  // Activity
  const activity = buildActivity(audit, runs);

  const counts: Record<HealthLevel, number> = { HEALTHY: 0, WARNING: 0, CRITICAL: 0, UNKNOWN: 0, BLOCKED: 0 };
  for (const c of health) counts[c.level] += 1;

  return {
    loadedAt: nowIso,
    sources: Object.entries({
      tenants: sources.tenants,
      healthStats: sources.healthStats,
      storageStats: sources.storageStats,
      infrastructure: sources.infrastructure,
      selfHealSettings: sources.selfHealSettings,
      selfHealRuns: sources.selfHealRuns,
      auditLogs: sources.auditLogs,
      aiModels: sources.aiModels,
    }).map(([name, res]) => ({ name, ok: res.ok, error: res.error, elapsedMs: res.elapsedMs })),
    overall: { level: worstLevel(...health.map((h) => h.level)), counts },
    health,
    capacity,
    servers,
    tenants,
    tenantRows: sources.tenants.value ?? [],
    security,
    aiWorkforce,
    alerts,
    activity,
    storage,
  };
}

function capacityOf(usedBytes: number | null, limitBytes: number | null): Pick<CapacityStat, 'pct' | 'level'> {
  const c = computeCapacity(usedBytes, limitBytes);
  return { pct: c.pct, level: c.level };
}
