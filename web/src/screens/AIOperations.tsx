import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { confirmInApp } from '../lib/confirm';
import { supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import type { Permissions } from '../lib/permissions';
import './AIOperations.css';

type Severity = 'thap' | 'canh_bao' | 'nghiem_trong';
type AlertStatus = 'moi' | 'dang_xu_ly' | 'da_xu_ly' | 'bo_qua';
type Detector = 'bao_duong_qua_han' | 'giay_to_sap_het_han' | 'xe_khong_chay' | 'chuyen_thieu_xe_lai' | 'cong_viec_qua_han';
type Rule = {
  id: string; code: string; name: string; detector: Detector; severity: Severity;
  threshold: number; enabled: boolean; auto_action: boolean; cooldown_hours: number;
  last_run_at: string | null; created_at: string;
};
type Alert = {
  id: string; rule_id: string; subject_kind: string; subject_id: string; severity: Severity;
  title: string; evidence: Record<string, unknown>; suggestion: string | null; status: AlertStatus;
  task_id: string | null; approval_id: string | null; created_at: string; acknowledged_at: string | null;
};
type OpsRun = {
  id: string; started_at: string; finished_at: string | null; source: string;
  rules_checked: number; alerts_created: number; alerts_suppressed: number;
  status: string; error: string | null;
};
type Settings = { emergency_stop: boolean; emergency_reason?: string | null; max_alerts_per_run: number; scheduler_enabled?: boolean; scheduler_dry_run?: boolean; scheduler_interval_minutes?: number; scheduler_timeout_seconds?: number; scheduler_max_attempts?: number; scheduler_next_run_at?: string | null; scheduler_last_run_at?: string | null; scheduler_attempts?: number; scheduler_last_status?: string | null };

const DETECTORS: { value: Detector; label: string; unit: string; description: string }[] = [
  { value: 'bao_duong_qua_han', label: 'Bảo dưỡng quá hạn', unit: 'km', description: 'Km đã chạy kể từ lần bảo dưỡng gần nhất.' },
  { value: 'giay_to_sap_het_han', label: 'Giấy tờ sắp hết hạn', unit: 'ngày', description: 'Số ngày còn lại trước ngày hết hạn.' },
  { value: 'xe_khong_chay', label: 'Xe không phát sinh km', unit: 'ngày', description: 'Số ngày không ghi nhận km vận hành.' },
  { value: 'chuyen_thieu_xe_lai', label: 'Chuyến thiếu xe/lái', unit: 'ngày', description: 'Khoảng thời gian tới chuyến cần kiểm tra.' },
  { value: 'cong_viec_qua_han', label: 'Công việc quá hạn', unit: 'giờ', description: 'Số giờ nhiệm vụ AI chưa hoàn tất.' },
];
const SEVERITIES: { value: Severity; label: string }[] = [
  { value: 'thap', label: 'Thấp' }, { value: 'canh_bao', label: 'Cảnh báo' }, { value: 'nghiem_trong', label: 'Nghiêm trọng' },
];
const RUN_STATUSES: Record<string, string> = { xong: 'Hoàn tất', loi: 'Lỗi', dung_khan_cap: 'Dừng khẩn cấp', timeout: 'Hết thời gian' };
const ALERT_STATUSES: Record<AlertStatus, string> = {
  moi: 'Mới', dang_xu_ly: 'Đang xử lý', da_xu_ly: 'Đã xử lý', bo_qua: 'Bỏ qua',
};
const fmt = (value?: string | null) => value ? new Date(value).toLocaleString('vi-VN') : '—';

function Pill({ children, tone = 'muted' }: { children: React.ReactNode; tone?: 'ok' | 'warn' | 'bad' | 'muted' }) {
  return <span className={`tms-ops-pill tms-ops-pill-${tone}`}>{children}</span>;
}

export function AIOperationsScreen({ perms }: { perms?: Permissions | null }) {
  const toast = useToast();
  const canEdit = !!perms?.hasAnywhere('ai.ops.edit');
  const canRun = !!perms?.hasAnywhere('ai.ops.run');
  const canApprove = !!perms?.hasAnywhere('ai.ops.approve');
  const canRead = !!perms?.hasAnywhere('ai.use') || canEdit || canRun || canApprove;

  const [rules, setRules] = useState<Rule[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [runs, setRuns] = useState<OpsRun[]>([]);
  const [settings, setSettings] = useState<Settings>({ emergency_stop: false, max_alerts_per_run: 50 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<AlertStatus | 'all'>('all');
  const [reason, setReason] = useState('');
  const [result, setResult] = useState('');
  const [scheduler, setScheduler] = useState<{ available: boolean; pg_cron: boolean; job: boolean } | null>(null);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduleDry, setScheduleDry] = useState(true);
  const [intervalMinutes, setIntervalMinutes] = useState('60');
  const [timeoutSeconds, setTimeoutSeconds] = useState('30');
  const [attempts, setAttempts] = useState('3');

  const [editing, setEditing] = useState<Rule | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [detector, setDetector] = useState<Detector>('bao_duong_qua_han');
  const [severity, setSeverity] = useState<Severity>('canh_bao');
  const [threshold, setThreshold] = useState('1000');
  const [cooldown, setCooldown] = useState('24');
  const [enabled, setEnabled] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const [settingsRes, rulesRes, alertsRes, runsRes, schedulerRes] = await Promise.all([
      supabase.rpc('ai_ops_settings_get'),
      supabase.from('ai_ops_rules').select('id,code,name,detector,severity,threshold,enabled,auto_action,cooldown_hours,last_run_at,created_at').order('created_at', { ascending: false }),
      supabase.from('ai_ops_alerts').select('id,rule_id,subject_kind,subject_id,severity,title,evidence,suggestion,status,task_id,approval_id,created_at,acknowledged_at').order('created_at', { ascending: false }).limit(200),
      supabase.from('ai_ops_runs').select('id,started_at,finished_at,source,rules_checked,alerts_created,alerts_suppressed,status,error').order('started_at', { ascending: false }).limit(50),
      supabase.rpc('ai_ops_scheduler_status'),
    ]);
    const firstError = settingsRes.error || rulesRes.error || alertsRes.error || runsRes.error || schedulerRes.error;
    if (firstError) {
      setError(firstError.message);
    } else {
      const s = (settingsRes.data ?? { emergency_stop: false, max_alerts_per_run: 50 }) as Settings;
      setSettings(s); setScheduleEnabled(!!s.scheduler_enabled); setScheduleDry(s.scheduler_dry_run !== false);
      setIntervalMinutes(String(s.scheduler_interval_minutes ?? 60)); setTimeoutSeconds(String(s.scheduler_timeout_seconds ?? 30)); setAttempts(String(s.scheduler_max_attempts ?? 3));
      if (schedulerRes.data && typeof schedulerRes.data === 'object') setScheduler(schedulerRes.data as typeof scheduler);
      setRules((rulesRes.data ?? []) as Rule[]);
      setAlerts((alertsRes.data ?? []) as Alert[]);
      setRuns((runsRes.data ?? []) as OpsRun[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => { if (canRead) void load(); else setLoading(false); }, [canRead, load]);

  const shownAlerts = useMemo(
    () => filter === 'all' ? alerts : alerts.filter((item) => item.status === filter),
    [alerts, filter],
  );
  const openAlerts = alerts.filter((item) => item.status === 'moi' || item.status === 'dang_xu_ly').length;
  const activeRules = rules.filter((item) => item.enabled).length;

  function resetForm() {
    setEditing(null); setCode(''); setName(''); setDetector('bao_duong_qua_han');
    setSeverity('canh_bao'); setThreshold('1000'); setCooldown('24'); setEnabled(false);
  }
  function editRule(rule: Rule) {
    setEditing(rule); setCode(rule.code); setName(rule.name); setDetector(rule.detector);
    setSeverity(rule.severity); setThreshold(String(rule.threshold)); setCooldown(String(rule.cooldown_hours));
    setEnabled(rule.enabled);
  }

  async function saveRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || busy) return;
    const nThreshold = Number(threshold), nCooldown = Number(cooldown);
    if (!code.trim() || !name.trim() || !Number.isInteger(nThreshold) || nThreshold < 0 || nThreshold > (detector === 'bao_duong_qua_han' ? 1000000 : 3650)
      || !Number.isInteger(nCooldown) || nCooldown < 1 || nCooldown > 720) {
      toast('error', 'Kiểm tra mã, tên, ngưỡng và thời gian chống lặp.');
      return;
    }
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('ai_ops_rule_upsert', {
      p_code: code.trim(), p_name: name.trim(), p_detector: detector,
      p_severity: severity, p_threshold: nThreshold, p_cooldown_hours: nCooldown, p_enabled: enabled,
    });
    setBusy(false);
    if (rpcError) return toast('error', rpcError.message);
    toast('ok', 'Đã lưu quy tắc giám sát.');
    resetForm();
    await load();
  }

  async function setAuto(rule: Rule, value: boolean) {
    if (!canApprove || busy) return;
    const warning = value
      ? 'Cho phép quy tắc tạo đề xuất nhiệm vụ AI. Mỗi hành động vẫn cần người duyệt riêng trước khi chạy. Tiếp tục?'
      : 'Tắt việc tự động tạo đề xuất nhiệm vụ AI cho quy tắc này?';
    if (!await confirmInApp(warning)) return;
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('ai_ops_rule_set_auto', { p_rule: rule.id, p_auto: value });
    setBusy(false);
    if (rpcError) return toast('error', rpcError.message);
    toast('ok', value ? 'Đã bật tạo đề xuất nhiệm vụ AI.' : 'Đã tắt tạo đề xuất nhiệm vụ AI.');
    await load();
  }

  async function emergencyStop(value: boolean) {
    if (!canApprove || busy) return;
    if (value && reason.trim().length < 3) return toast('error', 'Nhập lý do dừng khẩn cấp (ít nhất 3 ký tự).');
    if (!await confirmInApp(value ? 'Dừng toàn bộ giám sát tự động của nhà xe?' : 'Cho phép giám sát chạy trở lại?')) return;
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('ai_ops_emergency_stop', {
      p_enabled: value, p_reason: value ? reason.trim() : null,
    });
    setBusy(false);
    if (rpcError) return toast('error', rpcError.message);
    setReason('');
    toast('ok', value ? 'Đã bật dừng khẩn cấp.' : 'Đã tắt dừng khẩn cấp.');
    await load();
  }

  async function run(dryRun: boolean) {
    if (!canRun || busy) return;
    if (!dryRun && !await confirmInApp('Chạy giám sát thật? Hệ thống có thể tạo cảnh báo và nhiệm vụ AI theo các quy tắc đã bật.')) return;
    setBusy(true);
    setResult('');
    const { data, error: rpcError } = await supabase.rpc('ai_ops_run', { p_tenant: null, p_dry_run: dryRun });
    setBusy(false);
    if (rpcError) return toast('error', rpcError.message);
    const payload = (data ?? {}) as { status?: string; rules_checked?: number; created?: number; suppressed?: number; message?: string };
    setResult(payload.status === 'dung_khan_cap'
      ? payload.message ?? 'Đang bật dừng khẩn cấp.'
      : `${dryRun ? 'Chạy thử' : 'Đã chạy'}: ${payload.rules_checked ?? 0} quy tắc, ${payload.created ?? 0} cảnh báo, ${payload.suppressed ?? 0} cảnh báo được chống lặp.`);
    await load();
  }

  async function saveScheduler() {
    if (!canApprove || busy) return;
    if (!await confirmInApp(scheduleEnabled ? (scheduleDry ? 'Bật lịch chạy thử định kỳ? Không tạo cảnh báo thật.' : 'Bật lịch giám sát thật? Mọi hành động vẫn phải được người duyệt riêng.') : 'Tắt lịch giám sát định kỳ?')) return;
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('ai_ops_scheduler_config', { p_enabled: scheduleEnabled, p_dry_run: scheduleDry, p_interval: Number(intervalMinutes), p_timeout: Number(timeoutSeconds), p_attempts: Number(attempts) });
    setBusy(false);
    if (rpcError) return toast('error', rpcError.message);
    toast('ok', 'Đã lưu cấu hình lịch giám sát.'); await load();
  }

  async function updateAlert(alert: Alert, status: Exclude<AlertStatus, 'moi'>) {
    if (!canRun || busy) return;
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('ai_ops_alert_update', { p_alert: alert.id, p_status: status });
    setBusy(false);
    if (rpcError) return toast('error', rpcError.message);
    toast('ok', `Đã cập nhật cảnh báo: ${ALERT_STATUSES[status]}.`);
    await load();
  }

  if (!canRead && !canEdit && !canRun && !canApprove) {
    return <section className="tms-ops"><div className="tms-ops-state" role="alert">Tài khoản chưa được cấp quyền xem giám sát tự động.</div></section>;
  }

  return (
    <section className="tms-ops">
      <header className="tms-ops-header">
        <div><span className="tms-ops-eyebrow">TMS AI · PHASE 03.0</span><h2>Giám sát vận hành tự động</h2>
          <p>Phát hiện vấn đề từ dữ liệu thật, đưa cảnh báo có căn cứ và để người có thẩm quyền quyết định xử lý.</p></div>
        <button type="button" className="btn small" onClick={() => void load()} disabled={loading || busy}>↻ Làm mới</button>
      </header>

      {error && <div className="tms-ops-state tms-ops-error" role="alert">{error}</div>}
      {result && <div className="tms-ops-state" role="status">{result}</div>}

      <div className="tms-ops-stats">
        <article><span>Quy tắc đang bật</span><strong>{activeRules}/{rules.length}</strong></article>
        <article><span>Cảnh báo cần xử lý</span><strong>{openAlerts}</strong></article>
        <article><span>Giới hạn cảnh báo/lần chạy</span><strong>{settings.max_alerts_per_run}</strong></article>
      </div>

      <section className="tms-ops-panel">
        <div className="tms-ops-panel-head"><div><h3>Trạng thái an toàn</h3><p>Dừng khẩn cấp áp dụng cho toàn bộ quy tắc của nhà xe.</p></div>
          <Pill tone={settings.emergency_stop ? 'bad' : 'ok'}>{settings.emergency_stop ? 'ĐANG DỪNG' : 'ĐƯỢC PHÉP CHẠY'}</Pill></div>
        {settings.emergency_stop && settings.emergency_reason && <p className="tms-ops-reason">Lý do: {settings.emergency_reason}</p>}
        {canApprove && (settings.emergency_stop
          ? <button type="button" className="btn small" disabled={busy} onClick={() => void emergencyStop(false)}>Tắt dừng khẩn cấp</button>
          : <div className="tms-ops-stop-row"><input aria-label="Lý do dừng khẩn cấp" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do dừng khẩn cấp…" maxLength={300} />
              <button type="button" className="btn small danger" disabled={busy || reason.trim().length < 3} onClick={() => void emergencyStop(true)}>Dừng khẩn cấp</button></div>)}
        <div className="tms-ops-run-actions">
          {canRun && <><button type="button" className="btn small" disabled={busy || settings.emergency_stop} onClick={() => void run(true)}>Chạy thử</button>
            <button type="button" className="btn small primary" disabled={busy || settings.emergency_stop} onClick={() => void run(false)}>Chạy giám sát</button></>}
        </div>
        <p className="tms-ops-note">{scheduler?.available ? 'Đã có dispatcher pg_cron; mỗi nhà xe phải bật lịch riêng. Mặc định chạy thử, không tự bật Agent.' : 'Chưa triển khai lịch định kỳ: môi trường chưa có pg_cron hoặc job chưa đăng ký. Không tự bật extension; vẫn chạy thủ công được.'}</p>
        {settings.scheduler_enabled && <p className="tms-ops-note">Lần chạy gần nhất: {fmt(settings.scheduler_last_run_at)} · Lần kế: {fmt(settings.scheduler_next_run_at)} · Thử lại: {settings.scheduler_attempts ?? 0} · Trạng thái: {RUN_STATUSES[settings.scheduler_last_status ?? ''] ?? settings.scheduler_last_status ?? '—'}</p>}
        {canApprove && <div className="tms-ops-form-grid"><label className="tms-ops-check"><input type="checkbox" checked={scheduleEnabled} onChange={(e) => setScheduleEnabled(e.target.checked)} /> Bật lịch cho nhà xe</label><label className="tms-ops-check"><input type="checkbox" checked={scheduleDry} onChange={(e) => setScheduleDry(e.target.checked)} /> Chỉ chạy thử (mặc định)</label><label>Chu kỳ (phút)<input type="number" min="5" max="1440" value={intervalMinutes} onChange={(e) => setIntervalMinutes(e.target.value)} /></label><label>Timeout (giây)<input type="number" min="5" max="300" value={timeoutSeconds} onChange={(e) => setTimeoutSeconds(e.target.value)} /></label><label>Số lần thử<input type="number" min="1" max="5" value={attempts} onChange={(e) => setAttempts(e.target.value)} /></label><button type="button" className="btn small" disabled={busy} onClick={() => void saveScheduler()}>Lưu lịch</button></div>}
      </section>

      <section className="tms-ops-panel">
        <div className="tms-ops-panel-head"><div><h3>Quy tắc giám sát</h3><p>Năm bộ phát hiện sử dụng dữ liệu nghiệp vụ hiện có; quy tắc mới mặc định tắt.</p></div></div>
        {loading ? <p className="tms-ops-muted">Đang tải quy tắc…</p> : rules.length === 0 ? <p className="tms-ops-muted">Chưa có quy tắc nào. Hệ thống không tự tạo quy tắc mẫu.</p> :
          <div className="tms-ops-rules">{rules.map((rule) => {
            const detectorInfo = DETECTORS.find((item) => item.value === rule.detector);
            return <article className="tms-ops-rule" key={rule.id}>
              <div className="tms-ops-rule-main"><div><strong>{rule.name}</strong><small>{rule.code} · {detectorInfo?.label ?? rule.detector}</small></div>
                <Pill tone={rule.enabled ? 'ok' : 'muted'}>{rule.enabled ? 'Đang bật' : 'Đang tắt'}</Pill></div>
              <p>Ngưỡng: {rule.threshold.toLocaleString('vi-VN')} {detectorInfo?.unit} · Chống lặp: {rule.cooldown_hours} giờ · Mức: {SEVERITIES.find((s) => s.value === rule.severity)?.label}</p>
              <div className="tms-ops-rule-actions">
                {canEdit && <button type="button" className="btn small" disabled={busy} onClick={() => editRule(rule)}>Sửa</button>}
                {canApprove && <button type="button" className="btn small" disabled={busy} onClick={() => void setAuto(rule, !rule.auto_action)}>
                  {rule.auto_action ? 'Tắt tạo đề xuất nhiệm vụ AI' : 'Cho phép tạo đề xuất nhiệm vụ AI'}
                </button>}
                <Pill tone={rule.auto_action ? 'warn' : 'muted'}>{rule.auto_action ? 'Có tạo đề xuất nhiệm vụ AI' : 'Không tự tạo nhiệm vụ'}</Pill>
              </div>
            </article>;
          })}</div>}
        {canEdit && <form className="tms-ops-form" onSubmit={(e) => void saveRule(e)}>
          <h4>{editing ? 'Cập nhật quy tắc' : 'Tạo quy tắc mới'}</h4>
          <div className="tms-ops-form-grid">
            <label>Mã quy tắc<input value={code} onChange={(e) => setCode(e.target.value)} placeholder="bao_duong_xe" pattern="[a-z][a-z0-9_]{2,40}" required disabled={!!editing} /></label>
            <label>Tên quy tắc<input value={name} onChange={(e) => setName(e.target.value)} minLength={3} maxLength={160} required /></label>
            <label>Bộ phát hiện<select value={detector} onChange={(e) => setDetector(e.target.value as Detector)}>{DETECTORS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            <label>Mức độ<select value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>{SEVERITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            <label>Ngưỡng ({DETECTORS.find((item) => item.value === detector)?.unit})<input type="number" min="0" max={detector === 'bao_duong_qua_han' ? 1000000 : 3650} step="1" value={threshold} onChange={(e) => setThreshold(e.target.value)} required /></label>
            <label>Chống lặp (giờ)<input type="number" min="1" max="720" step="1" value={cooldown} onChange={(e) => setCooldown(e.target.value)} required /></label>
          </div>
          <label className="tms-ops-check"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Bật quy tắc ngay sau khi lưu</label>
          <div className="tms-ops-form-actions"><button type="submit" className="btn small primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu quy tắc'}</button>
            {editing && <button type="button" className="btn small" onClick={resetForm} disabled={busy}>Hủy sửa</button>}</div>
          <p className="tms-ops-note">Quyền bật quy tắc không đồng nghĩa với quyền bật tự động tạo đề xuất nhiệm vụ AI; hai thao tác được kiểm soát riêng.</p>
        </form>}
      </section>

      <section className="tms-ops-panel">
        <div className="tms-ops-panel-head"><div><h3>Cảnh báo</h3><p>Mỗi cảnh báo hiển thị căn cứ dữ liệu và đề xuất; cập nhật trạng thái không sửa dữ liệu nguồn.</p></div>
          <select aria-label="Lọc trạng thái cảnh báo" value={filter} onChange={(e) => setFilter(e.target.value as AlertStatus | 'all')}>
            <option value="all">Tất cả</option>{Object.entries(ALERT_STATUSES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></div>
        {loading ? <p className="tms-ops-muted">Đang tải cảnh báo…</p> : shownAlerts.length === 0 ? <p className="tms-ops-muted">Không có cảnh báo ở bộ lọc này.</p> :
          <div className="tms-ops-alerts">{shownAlerts.map((alert) => <article className="tms-ops-alert" key={alert.id}>
            <div className="tms-ops-alert-head"><strong>{alert.title}</strong><Pill tone={alert.severity === 'nghiem_trong' ? 'bad' : alert.severity === 'canh_bao' ? 'warn' : 'muted'}>{SEVERITIES.find((s) => s.value === alert.severity)?.label ?? alert.severity}</Pill></div>
            <p>{alert.suggestion ?? 'Chưa có đề xuất xử lý.'}</p>
            <details><summary>Xem căn cứ dữ liệu</summary><pre>{JSON.stringify(alert.evidence ?? {}, null, 2)}</pre></details>
            <div className="tms-ops-alert-foot"><span>{ALERT_STATUSES[alert.status]} · {fmt(alert.created_at)}{alert.task_id ? ' · Đã tạo đề xuất nhiệm vụ AI' : ''}</span>
              {canRun && alert.status === 'moi' && <button type="button" className="btn small" disabled={busy} onClick={() => void updateAlert(alert, 'dang_xu_ly')}>Nhận xử lý</button>}
              {canRun && alert.status === 'dang_xu_ly' && <><button type="button" className="btn small" disabled={busy} onClick={() => void updateAlert(alert, 'da_xu_ly')}>Hoàn tất</button><button type="button" className="btn small" disabled={busy} onClick={() => void updateAlert(alert, 'bo_qua')}>Bỏ qua</button></>}
            </div>
          </article>)}</div>}
      </section>

      <section className="tms-ops-panel">
        <div className="tms-ops-panel-head"><div><h3>Lịch sử giám sát</h3><p>Nhật ký các lần chạy gần nhất.</p></div></div>
        {loading ? <p className="tms-ops-muted">Đang tải lịch sử…</p> : runs.length === 0 ? <p className="tms-ops-muted">Chưa có lần chạy nào.</p> :
          <div className="tms-ops-runs">{runs.map((item) => <article className="tms-ops-run" key={item.id}>
            <div><strong>{fmt(item.started_at)}</strong><small>{item.source === 'ai' ? 'Worker' : 'Người vận hành'} · {item.rules_checked} quy tắc · {item.alerts_created} cảnh báo · {item.alerts_suppressed} bỏ qua</small></div>
            <Pill tone={item.status === 'xong' ? 'ok' : item.status === 'loi' ? 'bad' : 'warn'}>{RUN_STATUSES[item.status] ?? item.status}</Pill>
            {item.error && <p>{item.error}</p>}
          </article>)}</div>}
      </section>
    </section>
  );
}
