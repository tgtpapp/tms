/** Super Admin Control Center – trung tâm quản trị cấp nền tảng.
 *  Tách biệt hoàn toàn khỏi giao diện nghiệp vụ của từng nhà xe (tenant).
 *  Chỉ hiển thị khi `is_platform_admin` = true (xem App.tsx).
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { config } from '../config';
import { rpc, supabase } from '../lib/supabase';
import { SuperAdminOverview } from './SuperAdminOverview';
import { SuperAdminTenants } from './SuperAdminTenants';
import { SuperAdminInfrastructure } from './SuperAdminInfrastructure';
import { SuperAdminMigration } from './SuperAdminMigration';
import { SuperAdminAiModels } from './SuperAdminAiModels';
import { SuperAdminAccounts } from './SuperAdminAccounts';
import { SuperAdminAudit } from './SuperAdminAudit';

type Tab = 'overview' | 'tenants' | 'infrastructure' | 'ai_models' | 'migration' | 'accounts' | 'audit' | 'code_agent';

const TABS: Record<Tab, { label: string; hint: string }> = {
  overview: { label: 'Tổng quan nền tảng', hint: 'Số nhà xe, sức khỏe hệ thống, dịch vụ' },
  tenants: { label: 'Quản lý doanh nghiệp', hint: 'Tạo / kích hoạt / tạm ngưng nhà xe' },
  infrastructure: { label: 'Quản lý hạ tầng', hint: 'Frontend, backend, database, storage, auth, AI' },
  ai_models: { label: 'Provider & Model AI', hint: 'Danh mục model, năng lực, nguồn xác minh miễn phí và thứ tự dự phòng' },
  migration: { label: 'Trung tâm di dời server', hint: 'Chuyển nhà giữa các nhà cung cấp hạ tầng' },
  accounts: { label: 'Tài khoản Super Admin', hint: 'Quản lý quyền truy cập cấp nền tảng' },
  audit: { label: 'Nhật ký kiểm toán', hint: 'Theo dõi thao tác và lý do thay đổi' },
  code_agent: { label: 'AI Code Agent', hint: 'Gửi yêu cầu và theo dõi OpenCode free agent trực tiếp trong Super Admin' },
};

interface PlatformAgentAlert {
  id: string;
  request_id: string | null;
  title: string;
  body: string;
  conclusion: string | null;
  run_url: string;
  created_at: string;
  read_at: string | null;
}

function decodeVapidKey(value: string): Uint8Array {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Chuông và Web Push riêng cho Super Admin; không đọc/ghi notifications của tenant. */
function PlatformAgentBell() {
  const [alerts, setAlerts] = useState<PlatformAgentAlert[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pushState, setPushState] = useState<"unknown" | "on" | "off" | "unsupported">("unknown");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const rows = await rpc<PlatformAgentAlert[]>("platform_agent_alerts_list");
      setAlerts(rows ?? []);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 20000);
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setPushState("unsupported");
    } else {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(async (registration) => {
        const sub = await registration.pushManager.getSubscription();
        setPushState(sub ? "on" : "off");
      }).catch(() => setPushState("off"));
    }
    return () => window.clearInterval(timer);
  }, [load]);

  async function enablePush() {
    setLoading(true);
    setMessage("");
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        throw new Error("Trình duyệt này chưa hỗ trợ thông báo đẩy.");
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Bạn chưa cấp quyền thông báo cho Super Admin.");
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const ready = await navigator.serviceWorker.ready;
      const { data: keyData, error: keyError } = await supabase.functions.invoke("platform-agent-notify", { body: { action: "key" } });
      if (keyError) throw keyError;
      if (!keyData?.public_key) throw new Error("Máy chủ chưa cấp khóa nhận thông báo.");
      let subscription = await ready.pushManager.getSubscription();
      if (!subscription) {
        subscription = await ready.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidKey(keyData.public_key) as BufferSource,
        });
      }
      const { error } = await supabase.functions.invoke("platform-agent-notify", {
        body: { action: "subscribe", subscription: subscription.toJSON(), device: navigator.userAgent.slice(0, 120) },
      });
      if (error) throw error;
      setPushState("on");
      setMessage("Đã bật thông báo đẩy cho thiết bị này.");
      void registration;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
      setPushState("off");
    } finally {
      setLoading(false);
    }
  }

  async function disablePush() {
    setLoading(true);
    setMessage("");
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await supabase.functions.invoke("platform-agent-notify", {
          body: { action: "unsubscribe", endpoint: subscription.endpoint },
        });
        await subscription.unsubscribe();
      }
      setPushState("off");
      setMessage("Đã tắt thông báo đẩy trên thiết bị này.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function openAlert(alert: PlatformAgentAlert) {
    if (!alert.read_at) {
      await rpc("platform_agent_alert_mark_read", { p_id: alert.id }).catch(() => undefined);
      setAlerts((current) => current.map((item) => item.id === alert.id ? { ...item, read_at: new Date().toISOString() } : item));
    }
    window.open(alert.run_url, "_blank", "noopener,noreferrer");
  }

  const unread = alerts.filter((item) => !item.read_at).length;
  return (
    <div style={{ position: "relative" }}>
      <button type="button" className="btn link" aria-label={`Cảnh báo AI: ${unread} chưa đọc`} title="Cảnh báo AI Coding Agent"
        onClick={() => { setOpen((value) => !value); if (!open) void load(); }}>
        <span aria-hidden="true">🔔</span>{unread > 0 ? <b style={{ marginLeft: 5, color: "var(--danger)" }}>{unread > 99 ? "99+" : unread}</b> : null}
      </button>
      {open ? (
        <div role="dialog" aria-label="Cảnh báo AI Coding Agent" style={{
          position: "absolute", right: 0, top: "calc(100% + 8px)", zIndex: 30, width: "min(92vw, 390px)",
          maxHeight: "min(70vh, 560px)", overflowY: "auto", padding: 12, border: "1px solid var(--line)",
          borderRadius: 12, background: "var(--surface)", boxShadow: "var(--shadow)",
        }}>
          <div className="item-head">
            <b>Cảnh báo AI Coding Agent</b>
            <button type="button" className="btn small" onClick={() => void load()}>Làm mới</button>
          </div>
          <div className="actions" style={{ margin: "10px 0" }}>
            {pushState === "on"
              ? <button type="button" className="btn small" disabled={loading} onClick={() => void disablePush()}>Tắt thông báo đẩy</button>
              : <button type="button" className="btn small primary" disabled={loading || pushState === "unsupported"} onClick={() => void enablePush()}>
                  {loading ? "Đang bật…" : "Bật thông báo khi đóng app"}
                </button>}
            {pushState === "unsupported" ? <span className="small muted">Thiết bị/trình duyệt không hỗ trợ Web Push.</span> : null}
          </div>
          {message ? <p className="small muted" role="status">{message}</p> : null}
          {alerts.length === 0 ? <p className="small muted">Chưa có cảnh báo AI.</p> : (
            <div style={{ display: "grid", gap: 8 }}>
              {alerts.map((alert) => (
                <button key={alert.id} type="button" onClick={() => void openAlert(alert)} style={{
                  textAlign: "left", padding: 10, border: "1px solid var(--line)", borderRadius: 8,
                  background: alert.read_at ? "var(--surface)" : "var(--primary-soft)", color: "var(--text)", cursor: "pointer",
                }}>
                  <b style={{ display: "block", fontSize: ".9rem" }}>{alert.title}</b>
                  <span className="small">{alert.body}</span>
                  <span className="small muted" style={{ display: "block", marginTop: 5 }}>
                    {new Date(alert.created_at).toLocaleString("vi-VN")} · {alert.conclusion ?? "Không rõ kết quả"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function SuperAdminControlCenter() {
  const [tab, setTab] = useState<Tab>('overview');

  async function signOut() {
    await supabase.auth.signOut();
  }

  return (
    <div className="super-admin page">
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <b style={{ fontSize: '1.1rem' }}>{config.appName}</b>
          <span className="muted" style={{ fontSize: '0.85rem', marginLeft: 6 }}>› Super Admin</span>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
          <PlatformAgentBell />
          <button className="btn link" onClick={() => void signOut()}>Đăng xuất</button>
        </div>
      </header>
      <div className="super-admin-body">
        <nav className="super-admin-sidebar">
          <div className="super-admin-brand">{config.appName}</div>
          {Object.entries(TABS).map(([key, info]) => {
            const t = key as Tab;
            const active = tab === t;
            return (
              <button
                key={t}
                className={`super-admin-tab ${active ? 'on' : ''}`}
                onClick={() => setTab(t)}
                title={info.hint}
                aria-label={info.label}
              >
                {info.label}
              </button>
            );
          })}
          <div className="super-admin-divider"></div>
          <div className="super-admin-caption">
            Cấp nền tảng · {config.appEnv}
          </div>
        </nav>
        <main className="super-admin-content">
          {tab === 'overview' && <SuperAdminOverview />}
          {tab === 'tenants' && <SuperAdminTenants />}
          {tab === 'infrastructure' && <SuperAdminInfrastructure />}
          {tab === 'ai_models' && <SuperAdminAiModels />}
          {tab === 'migration' && <SuperAdminMigration />}
          {tab === 'accounts' && <SuperAdminAccounts />}
          {tab === 'audit' && <SuperAdminAudit />}
          {tab === 'code_agent' && <SuperAdminCodeAgent />}
        </main>
      </div>
    </div>
  );
}


interface PlatformCodeRequest {
  id: string;
  source_ticket_id: string;
  request_text: string;
  context: { screen?: string; path?: string; ua?: string; errors?: string[] } | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  reviewed_at: string | null;
  review_note: string | null;
}

interface PlatformCodingCheckItem {
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
}

interface PlatformCodingChecks {
  state?: string;
  total?: number;
  passed?: number;
  failed?: number;
  pending?: number;
  items?: PlatformCodingCheckItem[];
}

interface PlatformCodingTask {
  id: string;
  source_request_id: string | null;
  request_text: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'timed_out' | 'cancelled';
  summary: string | null;
  error: string | null;
  branch: string | null;
  github_issue_number: number | null;
  github_issue_url: string | null;
  github_run_id: number | null;
  run_url: string | null;
  pr_number: number | null;
  pr_url: string | null;
  pr_draft: boolean | null;
  checks: PlatformCodingChecks | null;
  created_at: string;
  updated_at: string;
  dispatched_at: string | null;
  started_at: string | null;
  finished_at: string | null;
}

const CODING_STATUS_LABEL: Record<PlatformCodingTask['status'], string> = {
  queued: 'Chờ khởi chạy',
  running: 'Đang chạy',
  completed: 'Hoàn tất',
  failed: 'Thất bại',
  timed_out: 'Quá thời gian',
  cancelled: 'Đã hủy',
};

const CHECK_STATE_LABEL: Record<string, string> = {
  none: 'Chưa có kiểm tra',
  pending: 'Đang kiểm tra',
  success: 'Đạt',
  failure: 'Có kiểm tra thất bại',
  unknown: 'Không đọc được kết quả kiểm tra',
};

function codingErrorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function codingTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('vi-VN');
}

function safeGithubUrl(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && value.startsWith('https://github.com/') ? value : undefined;
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `task-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

async function invokeCodeAgent<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('platform-code-agent', { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const status = error.context.status;
      const payload = await error.context.json().catch(() => null) as { error?: string } | null;
      const wrapped = new Error(payload?.error ?? 'Máy chủ AI Code Agent trả về lỗi.') as Error & { httpStatus?: number };
      wrapped.httpStatus = status;
      throw wrapped;
    }
    throw error instanceof Error ? error : new Error(String(error));
  }
  return data as T;
}

/** Tác vụ AI Coding Agent trực tiếp + hàng đợi yêu cầu hỗ trợ đã duyệt. */
function SuperAdminCodeAgent() {
  const [tasks, setTasks] = useState<PlatformCodingTask[]>([]);
  const [requests, setRequests] = useState<PlatformCodeRequest[]>([]);
  const [requestText, setRequestText] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionBusy, setActionBusy] = useState('');
  const [checkingIds, setCheckingIds] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const idempotencyKeyRef = useRef('');
  const syncingRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    const [tasksResult, requestsResult] = await Promise.allSettled([
      rpc<PlatformCodingTask[]>('platform_coding_task_list'),
      rpc<PlatformCodeRequest[]>('platform_code_requests_list'),
    ]);
    const errors: string[] = [];
    if (tasksResult.status === 'fulfilled') setTasks(tasksResult.value ?? []);
    else errors.push(`Không tải được danh sách tác vụ: ${codingErrorMessage(tasksResult.reason)}`);
    if (requestsResult.status === 'fulfilled') setRequests(requestsResult.value ?? []);
    else errors.push(`Không tải được hàng đợi nhà xe: ${codingErrorMessage(requestsResult.reason)}`);
    setError(errors.join(' · '));
    if (!silent) setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const hasActiveTask = tasks.some((task) =>
    task.status === 'queued'
    || task.status === 'running'
    || (task.status === 'completed' && task.checks?.state === 'pending'));
  useEffect(() => {
    if (!hasActiveTask) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      if (syncingRef.current) return;
      syncingRef.current = true;
      try {
        await invokeCodeAgent<{ ok?: boolean }>({ action: 'sync' });
        if (!cancelled) await load(true);
      } catch (e) {
        if (!cancelled) setError(codingErrorMessage(e));
      } finally {
        syncingRef.current = false;
      }
    }, 15000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [hasActiveTask, load]);

  async function submitTask(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const text = requestText.trim();
    if (text.length < 3) {
      setError('Nội dung yêu cầu phải từ 3 ký tự.');
      return;
    }
    if (!idempotencyKeyRef.current) idempotencyKeyRef.current = newIdempotencyKey();
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const data = await invokeCodeAgent<{ accepted?: boolean; deduplicated?: boolean; message?: string }>({
        action: 'create',
        request_text: text,
        idempotency_key: idempotencyKeyRef.current,
      });
      if (!data?.accepted) throw new Error(data?.message ?? 'Máy chủ chưa xác nhận tạo tác vụ.');
      setRequestText('');
      idempotencyKeyRef.current = '';
      setNotice(data.message ?? (data.deduplicated ? 'Yêu cầu trùng đã được ghi nhận trước đó.' : 'Đã tạo tác vụ và gửi tới OpenCode free agent.'));
      await load(true);
    } catch (e) {
      const httpStatus = (e as { httpStatus?: number } | null)?.httpStatus;
      if (httpStatus !== undefined) idempotencyKeyRef.current = '';
      const message = codingErrorMessage(e);
      await load(true);
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function syncTask(taskId: string) {
    setCheckingIds((current) => new Set(current).add(taskId));
    setError('');
    try {
      await invokeCodeAgent({ action: 'status', task_id: taskId });
      await load(true);
    } catch (e) {
      setError(codingErrorMessage(e));
    } finally {
      setCheckingIds((current) => { const next = new Set(current); next.delete(taskId); return next; });
    }
  }

  async function dispatchLegacy(requestId: string) {
    if (actionBusy) return;
    setActionBusy(`dispatch:${requestId}`);
    setError('');
    setNotice('');
    try {
      const data = await invokeCodeAgent<{ accepted?: boolean; already_started?: boolean; message?: string }>({
        action: 'dispatch',
        request_id: requestId,
      });
      if (!data?.accepted) throw new Error(data?.message ?? 'Máy chủ chưa xác nhận gửi yêu cầu.');
      setNotice(data.message ?? (data.already_started ? 'Yêu cầu đã được gửi trước đó.' : 'Đã gửi yêu cầu tới OpenCode free agent.'));
    } catch (e) {
      setError(codingErrorMessage(e));
    } finally {
      setActionBusy('');
      await load(true);
    }
  }

  async function review(id: string, status: 'approved' | 'rejected') {
    if (actionBusy) return;
    setActionBusy(`review:${id}`);
    setError('');
    setNotice('');
    try {
      const note = status === 'approved'
        ? 'Đã được Super Admin duyệt; gửi tới OpenCode free agent.'
        : 'Super Admin từ chối yêu cầu.';
      await rpc('platform_code_request_set_status', { p_request_id: id, p_status: status, p_note: note });
      if (status === 'approved') {
        const data = await invokeCodeAgent<{ accepted?: boolean; message?: string }>({
          action: 'dispatch',
          request_id: id,
        });
        if (!data?.accepted) throw new Error(data?.message ?? 'Máy chủ chưa xác nhận gửi yêu cầu.');
        setNotice(data.message ?? 'Đã duyệt và gửi yêu cầu tới OpenCode free agent.');
      } else {
        setNotice('Đã từ chối yêu cầu.');
      }
    } catch (e) {
      setError(codingErrorMessage(e));
    } finally {
      setActionBusy('');
      await load(true);
    }
  }

  const requestLabel = (s: PlatformCodeRequest['status']) =>
    s === 'pending' ? 'Chờ duyệt' : s === 'approved' ? 'Đã duyệt' : 'Đã từ chối';

  return (
    <div className="coding-agent-page">
      <section className="card coding-agent-panel">
        <div className="item-head">
          <div>
            <h2>TMS AI Coding Agent</h2>
            <p className="small muted">Gửi yêu cầu sửa mã nguồn trực tiếp và theo dõi OpenCode free agent trong TMS.</p>
          </div>
          <button type="button" className="btn small" disabled={loading} onClick={() => void load()}>
            {loading ? 'Đang tải…' : 'Tải lại'}
          </button>
        </div>

        <div className="coding-agent-callout">
          <b>OpenCode free agent</b>
          <p className="small">
            Hệ thống tự tạo GitHub Issue và khởi chạy workflow OpenCode với model cố định
            <code> opencode/deepseek-v4.1-flash-free</code>. Không dùng Gemini, Arena, OpenRouter hoặc model trả phí cho coding.
          </p>
          <p className="small muted">
            Agent chỉ làm trên nhánh riêng và Draft PR; không tự merge, không deploy Production, không chạy migration Production.
            Mỗi workspace chỉ chạy tuần tự một tác vụ để tránh hai agent sửa cùng lúc.
          </p>
        </div>

        <form className="coding-agent-form" onSubmit={(event) => void submitTask(event)}>
          <label htmlFor="coding-agent-request"><b>Yêu cầu sửa mã nguồn</b></label>
          <textarea
            id="coding-agent-request"
            rows={5}
            maxLength={6000}
            value={requestText}
            disabled={submitting}
            placeholder="Mô tả lỗi hoặc thay đổi cần thực hiện, phạm vi module và kết quả mong muốn…"
            onChange={(event) => {
              setRequestText(event.target.value);
              idempotencyKeyRef.current = '';
            }}
          />
          <div className="coding-agent-form-foot">
            <span className="small muted">
              {requestText.trim().length}/6000 ký tự · Tự động chống gửi trùng và giới hạn tần suất
            </span>
            <button type="submit" className="btn primary" disabled={submitting || requestText.trim().length < 3}>
              {submitting ? 'Đang gửi…' : 'Gửi yêu cầu'}
            </button>
          </div>
        </form>

        {notice ? <p className="small coding-agent-notice" role="status">{notice}</p> : null}
        {error ? <p className="error-text" role="alert">{error}</p> : null}

        <div className="item-head coding-agent-list-head">
          <h3>Danh sách tác vụ</h3>
          <span className="small muted">{tasks.length} tác vụ</span>
        </div>

        {loading && tasks.length === 0 ? <p className="muted small">Đang tải danh sách tác vụ…</p> : null}
        {!loading && tasks.length === 0 ? <p className="muted">Chưa có tác vụ AI Code Agent.</p> : null}
        {tasks.length > 0 ? (
          <div className="coding-task-list">
            {tasks.map((task) => {
              const checkItems = Array.isArray(task.checks?.items) ? task.checks.items : [];
              const checkedTotal = task.checks?.total ?? checkItems.length;
              const checkState = task.checks?.state ?? 'unknown';
              const showChecks = checkedTotal > 0 || checkState === 'pending' || checkState === 'failure';
              const issueUrl = safeGithubUrl(task.github_issue_url);
              const runUrl = safeGithubUrl(task.run_url);
              const prUrl = safeGithubUrl(task.pr_url);
              return (
                <article key={task.id} id={`coding-task-${task.id}`} className={`coding-task coding-task-${task.status}`}>
                  <div className="coding-task-head">
                    <div className="coding-task-status-row">
                      <span className={`coding-status ${task.status}`}>{CODING_STATUS_LABEL[task.status]}</span>
                      {task.source_request_id ? <span className="coding-source-tag">Từ yêu cầu hỗ trợ</span> : null}
                    </div>
                    <button
                      type="button"
                      className="btn small"
                      disabled={checkingIds.has(task.id)}
                      onClick={() => void syncTask(task.id)}
                    >
                      {checkingIds.has(task.id) ? 'Đang kiểm tra…' : 'Kiểm tra tiến trình'}
                    </button>
                  </div>

                  <p className="coding-task-request">{task.request_text}</p>

                  <div className="coding-task-times">
                    <span><small>Gửi lúc</small>{codingTime(task.created_at)}</span>
                    <span><small>Cập nhật</small>{codingTime(task.updated_at)}</span>
                    {task.dispatched_at ? <span><small>Gửi GitHub</small>{codingTime(task.dispatched_at)}</span> : null}
                    {task.started_at ? <span><small>Bắt đầu chạy</small>{codingTime(task.started_at)}</span> : null}
                    {task.finished_at ? <span><small>Kết thúc</small>{codingTime(task.finished_at)}</span> : null}
                  </div>

                  {task.summary ? (
                    <div className="coding-task-block">
                      <b>Tóm tắt / log</b>
                      <p>{task.summary}</p>
                    </div>
                  ) : null}
                  {task.error ? (
                    <div className="coding-task-block coding-task-error">
                      <b>Lỗi</b>
                      <p>{task.error}</p>
                    </div>
                  ) : null}

                  <div className="coding-task-links">
                    {task.branch ? <span><b>Nhánh:</b> <code>{task.branch}</code></span> : null}
                    {issueUrl ? (
                      <a href={issueUrl} target="_blank" rel="noreferrer">Issue #{task.github_issue_number ?? '—'}</a>
                    ) : null}
                    {runUrl ? <a href={runUrl} target="_blank" rel="noreferrer">GitHub Actions</a> : null}
                    {prUrl ? (
                      <a href={prUrl} target="_blank" rel="noreferrer">
                        {task.pr_draft ? 'Mở Draft PR' : 'Mở Pull Request'} #{task.pr_number ?? '—'}
                      </a>
                    ) : null}
                  </div>

                  {showChecks ? (
                    <div className={`coding-checks coding-checks-${checkState}`}>
                      <b>Kiểm tra:</b> {CHECK_STATE_LABEL[checkState] ?? checkState}
                      {' · '}Đạt {task.checks?.passed ?? 0}/{checkedTotal}
                      {task.checks?.failed ? ` · Lỗi ${task.checks.failed}` : ''}
                      {task.checks?.pending ? ` · Đang chờ ${task.checks.pending}` : ''}
                      {checkItems.length ? (
                        <ul>
                          {checkItems.map((item, index) => (
                            <li key={`${item.name}-${index}`}>
                              {item.url && safeGithubUrl(item.url)
                                ? <a href={item.url} target="_blank" rel="noreferrer">{item.name}</a>
                                : item.name}
                              {' — '}{item.conclusion ?? item.status}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : null}
      </section>

      <section className="card coding-agent-panel">
        <div className="item-head">
          <div>
            <h2>Yêu cầu từ nhà xe</h2>
            <p className="small muted">Hàng đợi nội dung kỹ thuật do người có quyền trong TMS chủ động gửi; duyệt xong sẽ gửi tới OpenCode free agent.</p>
          </div>
          <span className="small muted">{requests.length} yêu cầu</span>
        </div>
        {requests.length === 0 ? <p className="muted">Chưa có yêu cầu sửa mã nguồn.</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Thời điểm</th><th>Yêu cầu</th><th>Màn hình</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
              <tbody>
                {requests.map((r) => {
                  const linkedTask = tasks.find((task) => task.source_request_id === r.id);
                  const reviewBusy = actionBusy === `review:${r.id}`;
                  const dispatchBusy = actionBusy === `dispatch:${r.id}`;
                  return (
                    <tr key={r.id}>
                      <td>{codingTime(r.created_at)}</td>
                      <td style={{ minWidth: 220, whiteSpace: 'pre-wrap' }}>{r.request_text}</td>
                      <td>{r.context?.screen ?? r.context?.path ?? '—'}</td>
                      <td>{requestLabel(r.status)}</td>
                      <td>
                        {r.status === 'pending' ? (
                          <div className="actions">
                            <button type="button" className="btn small primary" disabled={!!actionBusy} onClick={() => void review(r.id, 'approved')}>
                              {reviewBusy ? 'Đang duyệt…' : 'Duyệt & gửi'}
                            </button>
                            <button type="button" className="btn small" disabled={!!actionBusy} onClick={() => void review(r.id, 'rejected')}>
                              Từ chối
                            </button>
                          </div>
                        ) : r.status === 'approved' ? (
                          <div className="actions">
                            {linkedTask ? (
                              <a className="small" href={`#coding-task-${linkedTask.id}`}>
                                Tác vụ: {CODING_STATUS_LABEL[linkedTask.status]}
                              </a>
                            ) : (
                              <button type="button" className="btn small primary" disabled={!!actionBusy} onClick={() => void dispatchLegacy(r.id)}>
                                {dispatchBusy ? 'Đang gửi…' : 'Gửi OpenCode'}
                              </button>
                            )}
                            <span className="small muted">{r.review_note ?? 'Đã duyệt'}</span>
                          </div>
                        ) : <span className="small muted">{r.review_note ?? '—'}</span>}
                        {r.context?.errors?.length ? (
                          <details className="small">
                            <summary>{r.context.errors.length} lỗi gần nhất</summary>
                            <ul>{r.context.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                          </details>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
