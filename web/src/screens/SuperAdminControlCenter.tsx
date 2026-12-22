/** Super Admin Control Center – trung tâm quản trị cấp nền tảng.
 *  Tách biệt hoàn toàn khỏi giao diện nghiệp vụ của từng nhà xe (tenant).
 *  Chỉ hiển thị khi `is_platform_admin` = true (xem App.tsx).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { config } from '../config';
import { rpc, supabase } from '../lib/supabase';
import { canRetryRun, edgeFunctionErrorMessage, isApprovalRequiredRun } from '../lib/platformCodeAgent';
import { SuperAdminOverview } from './SuperAdminOverview';
import { SuperAdminTenants } from './SuperAdminTenants';
import { SuperAdminInfrastructure } from './SuperAdminInfrastructure';
import { SuperAdminMigration } from './SuperAdminMigration';
import { SuperAdminAiModels } from './SuperAdminAiModels';
import { SuperAdminAccounts } from './SuperAdminAccounts';
import { SuperAdminAudit } from './SuperAdminAudit';
import { SuperAdminSelfHealing } from './SuperAdminSelfHealing';

type Tab = 'overview' | 'tenants' | 'infrastructure' | 'ai_models' | 'migration' | 'accounts' | 'audit' | 'code_agent' | 'self_healing';

const TABS: Record<Tab, { label: string; hint: string }> = {
  overview: { label: 'Tổng quan nền tảng', hint: 'Số nhà xe, sức khỏe hệ thống, dịch vụ' },
  tenants: { label: 'Quản lý doanh nghiệp', hint: 'Tạo / kích hoạt / tạm ngưng nhà xe' },
  infrastructure: { label: 'Quản lý hạ tầng', hint: 'Frontend, backend, database, storage, auth, AI' },
  ai_models: { label: 'Provider & Model AI', hint: 'Danh mục model, năng lực, nguồn xác minh miễn phí và thứ tự dự phòng' },
  migration: { label: 'Trung tâm di dời server', hint: 'Chuyển nhà giữa các nhà cung cấp hạ tầng' },
  accounts: { label: 'Tài khoản Super Admin', hint: 'Quản lý quyền truy cập cấp nền tảng' },
  audit: { label: 'Nhật ký kiểm toán', hint: 'Theo dõi thao tác và lý do thay đổi' },
  code_agent: { label: 'AI Code Agent', hint: 'Yêu cầu sửa code từ TMS Support và kiểm soát phê duyệt' },
  self_healing: { label: 'AI Self-Healing', hint: 'Lịch bảo trì nhánh riêng, bật/tắt và dừng khẩn cấp' },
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
      if (keyError) throw new Error(await edgeFunctionErrorMessage(keyError, "Không lấy được khóa nhận thông báo."));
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
      if (error) throw new Error(await edgeFunctionErrorMessage(error, "Không đăng ký được thông báo đẩy."));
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
        const { error } = await supabase.functions.invoke("platform-agent-notify", {
          body: { action: "unsubscribe", endpoint: subscription.endpoint },
        });
        if (error) throw new Error(await edgeFunctionErrorMessage(error, "Không hủy được đăng ký nhận thông báo đẩy."));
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
          {tab === 'self_healing' && <SuperAdminSelfHealing />}
        </main>
      </div>
    </div>
  );
}


interface PlatformCodeAgentIssue {
  number: number;
  html_url: string;
  state: string;
  created_at: string;
}

interface PlatformCodeAgentPullRequest {
  number: number;
  title: string;
  html_url: string;
  state: string;
  draft: boolean;
}

interface PlatformCodeAgentRun {
  id: number;
  status: string;
  conclusion: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  pull_request?: PlatformCodeAgentPullRequest | null;
}

interface PlatformCodeAgentState {
  issue: PlatformCodeAgentIssue | null;
  run: PlatformCodeAgentRun | null;
  stalled: boolean;
  message: string | null;
  legacy: boolean;
}

interface PlatformCodeAgentStatusResponse {
  found?: boolean;
  issue?: PlatformCodeAgentIssue | null;
  run?: Omit<PlatformCodeAgentRun, 'pull_request'> | null;
  pull_request?: PlatformCodeAgentPullRequest | null;
  stalled?: boolean;
  message?: string | null;
  legacy?: boolean;
}

interface PlatformCodeAgentDispatchResponse {
  accepted?: boolean;
  error?: string;
  issue?: PlatformCodeAgentIssue | null;
  run?: Omit<PlatformCodeAgentRun, 'pull_request'> | null;
  message?: string | null;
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

async function invokeCodeAgent<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('platform-code-agent', { body });
  if (error) throw new Error(await edgeFunctionErrorMessage(error, 'Không gọi được AI Code Agent.'));
  return data as T;
}

function codeAgentConclusionText(conclusion: string | null | undefined): string {
  if (conclusion === 'action_required') return 'Cần Owner phê duyệt workflow trên GitHub';
  if (conclusion === 'timed_out') return 'Hết thời gian';
  if (conclusion === 'cancelled') return 'Đã hủy';
  if (conclusion === 'failure') return 'Thất bại';
  if (conclusion === 'success') return 'Thành công';
  return conclusion ?? 'không rõ kết quả';
}

function codeAgentRunResultText(run: PlatformCodeAgentRun): string {
  if (isApprovalRequiredRun(run.status, run.conclusion)) return 'Cần Owner phê duyệt workflow trên GitHub';
  return codeAgentConclusionText(run.conclusion);
}

function codeAgentRunStatusText(status: string | undefined): string {
  if (status === 'action_required') return 'chờ Owner phê duyệt workflow trên GitHub';
  if (status === 'queued' || status === 'pending' || status === 'requested') return 'đang xếp hàng';
  if (status === 'in_progress' || status === 'waiting') return 'đang chạy';
  return status ?? 'chưa rõ';
}

function stateFromDispatch(data: PlatformCodeAgentDispatchResponse): PlatformCodeAgentState {
  return {
    issue: data.issue ?? null,
    run: data.run ? { ...data.run, pull_request: null } : null,
    stalled: false,
    message: typeof data.message === 'string' ? data.message : null,
    legacy: false,
  };
}

/** Hàng đợi yêu cầu sửa code. Chỉ nhận dữ liệu người gửi chủ động chuyển lên nền tảng; không đọc phiếu hỗ trợ hay dữ liệu vận hành tenant. */
function SuperAdminCodeAgent() {
  const [rows, setRows] = useState<PlatformCodeRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dispatchedIds, setDispatchedIds] = useState<Set<string>>(() => new Set());
  const [agentStates, setAgentStates] = useState<Record<string, PlatformCodeAgentState | null>>({});
  const [checkingIds, setCheckingIds] = useState<Set<string>>(() => new Set());
  const checkingRef = useRef<Set<string>>(new Set());

  const reload = useCallback(async () => {
    const data = await rpc<PlatformCodeRequest[]>('platform_code_requests_list');
    setRows(data ?? []);
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [reload]);

  useEffect(() => { void load(); }, [load]);

  const checkAgentStatus = useCallback(async (id: string, options?: { clearError?: boolean }) => {
    if (checkingRef.current.has(id)) return;
    checkingRef.current.add(id);
    setCheckingIds((current) => new Set(current).add(id));
    if (options?.clearError) setError('');
    try {
      const data = await invokeCodeAgent<PlatformCodeAgentStatusResponse>({
        action: 'status',
        request_id: id,
      });
      const nextState: PlatformCodeAgentState | null = data?.found
        ? {
            issue: data.issue ?? null,
            run: data.run ? { ...data.run, pull_request: data.pull_request ?? null } : null,
            stalled: Boolean(data.stalled),
            message: typeof data.message === 'string' ? data.message : null,
            legacy: Boolean(data.legacy),
          }
        : null;
      setAgentStates((current) => ({ ...current, [id]: nextState }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      checkingRef.current.delete(id);
      setCheckingIds((current) => { const next = new Set(current); next.delete(id); return next; });
    }
  }, []);

  // Tự khôi phục trạng thái Agent khi Super Admin mở lại trang hoặc tải lại hàng đợi.
  useEffect(() => {
    for (const row of rows) {
      if (row.status === 'approved' && !Object.prototype.hasOwnProperty.call(agentStates, row.id)) {
        void checkAgentStatus(row.id);
      }
    }
  }, [rows, agentStates, checkAgentStatus]);

  // Tự cập nhật tiến trình khi Issue đã tạo hoặc run đang chạy; dừng khi hoàn tất
  // hoặc Issue chờ quá hạn để tránh treo vòng quét vô ích.
  useEffect(() => {
    const monitorIds = rows
      .filter((row) => {
        if (row.status !== 'approved') return false;
        if (!Object.prototype.hasOwnProperty.call(agentStates, row.id)) {
          return dispatchedIds.has(row.id);
        }
        const state = agentStates[row.id];
        if (!state || state.stalled) return false;
        if (!state.run) return true;
        if (isApprovalRequiredRun(state.run.status, state.run.conclusion)) return false;
        return state.run.status !== 'completed';
      })
      .map((row) => row.id);
    if (monitorIds.length === 0) return;
    const timer = window.setInterval(() => {
      for (const id of monitorIds) {
        if (!checkingIds.has(id)) void checkAgentStatus(id);
      }
    }, 12000);
    return () => window.clearInterval(timer);
  }, [rows, agentStates, dispatchedIds, checkingIds, checkAgentStatus]);

  async function dispatchAgent(id: string) {
    setBusy(true);
    setError('');
    let failure = '';
    try {
      try {
        const data = await invokeCodeAgent<PlatformCodeAgentDispatchResponse>({ request_id: id });
        if (!data?.accepted) throw new Error(data?.error ?? 'GitHub chưa xác nhận tạo Issue.');
        setDispatchedIds((current) => new Set(current).add(id));
        const nextState = stateFromDispatch(data);
        setAgentStates((current) => ({ ...current, [id]: nextState }));
      } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
      }
      try {
        await reload();
      } catch (e) {
        if (!failure) failure = e instanceof Error ? e.message : String(e);
      }
      if (failure) setError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function review(id: string, status: 'approved' | 'rejected') {
    setBusy(true);
    setError('');
    let failure = '';
    try {
      try {
        const note = status === 'approved'
          ? 'Đã được Super Admin duyệt; sẵn sàng kích hoạt OpenCode free.'
          : 'Super Admin từ chối yêu cầu.';
        await rpc('platform_code_request_set_status', { p_request_id: id, p_status: status, p_note: note });
      } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
      }
      if (!failure && status === 'approved') {
        try {
          const data = await invokeCodeAgent<PlatformCodeAgentDispatchResponse>({ request_id: id });
          if (!data?.accepted) throw new Error(data?.error ?? 'GitHub chưa xác nhận tạo Issue.');
          setDispatchedIds((current) => new Set(current).add(id));
          const nextState = stateFromDispatch(data);
          setAgentStates((current) => ({ ...current, [id]: nextState }));
        } catch (e) {
          failure = e instanceof Error ? e.message : String(e);
        }
      }
      // Dù bước kích hoạt Agent lỗi, vẫn tải lại hàng đợi để trạng thái duyệt thật không bị kẹt.
      try {
        await reload();
      } catch (e) {
        if (!failure) failure = e instanceof Error ? e.message : String(e);
      }
      if (failure) setError(failure);
    } finally {
      setBusy(false);
    }
  }

  const label = (s: PlatformCodeRequest['status']) =>
    s === 'pending' ? 'Chờ duyệt' : s === 'approved' ? 'Đã duyệt' : 'Đã từ chối';

  return (
    <section className="card">
      <div className="item-head">
        <h2>AI Code Agent – Yêu cầu sửa mã nguồn</h2>
        <button type="button" className="btn small" disabled={busy} onClick={() => void load()}>Tải lại</button>
      </div>
      <p className="small muted">
        Chỉ hiển thị nội dung kỹ thuật mà người có quyền trong TMS chủ động gửi để yêu cầu sửa code.
        Không truy cập dữ liệu vận hành, vé, tiền hoặc hồ sơ của nhà xe.
      </p>
      <div className="card" style={{ background: 'var(--surface-2, var(--surface))', marginBottom: 14 }}>
        <b>Kết nối tác nhân lập trình</b>
        <p className="small">
          <b>Bộ máy đang hoạt động:</b> OpenCode free (<code>opencode/deepseek-v4.1-flash-free</code>) qua GitHub Actions.
          Khi duyệt, hệ thống tạo GitHub Issue có dấu nhận diện để workflow OpenCode free làm việc trên nhánh riêng,
          chạy kiểm tra và tạo Draft PR; không tự merge hoặc deploy.
        </p>
        <p className="small muted">
          Không gọi Arena, OpenRouter hay Gemini để coding. Mỗi thời điểm chỉ cho phép một tác vụ workspace hoạt động;
          có chống trùng theo mã yêu cầu, giới hạn tần suất, timeout và báo rõ khi trạng thái chờ quá hạn.
        </p>
        <p className="small muted">
          Cấu hình: GitHub Actions đổi GitHub OIDC token lấy TMS_OPENCODE_TOKEN ngắn hạn; không dùng khóa API tĩnh. Supabase dùng GITHUB_AGENT_TOKEN của chính tài khoản Owner
          <code>tgtpapp</code> (Issues: write, Actions: read, Pull requests: read); token chỉ nằm server-side.
        </p>
      </div>
      {error && <p className="error-text">{error}</p>}
      {busy && <p className="muted small">Đang tải / cập nhật…</p>}
      {rows.length === 0 ? <p className="muted">Chưa có yêu cầu sửa mã nguồn.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Thời điểm</th><th>Yêu cầu</th><th>Màn hình</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const state = agentStates[r.id];
                const hasState = Object.prototype.hasOwnProperty.call(agentStates, r.id);
                const issue = state?.issue ?? null;
                const run = state?.run ?? null;
                const staleWaiting = Boolean(issue && !run && state?.stalled);
                const approvalRequired = run ? isApprovalRequiredRun(run.status, run.conclusion) : false;
                const retryable = run ? canRetryRun(run.status, run.conclusion) : false;
                const showRetry = retryable || staleWaiting;
                const waitingDispatch = dispatchedIds.has(r.id) && !hasState;
                const submitted = Boolean(issue || run || waitingDispatch);
                return (
                  <tr key={r.id}>
                    <td>{new Date(r.created_at).toLocaleString('vi-VN')}</td>
                    <td style={{ minWidth: 240, whiteSpace: 'pre-wrap' }}>{r.request_text}</td>
                    <td>{r.context?.screen ?? r.context?.path ?? '—'}</td>
                    <td>{label(r.status)}</td>
                    <td>
                      {r.status === 'pending' ? (
                        <div className="actions">
                          <button type="button" className="btn small primary" disabled={busy} onClick={() => void review(r.id, 'approved')}>Duyệt</button>
                          <button type="button" className="btn small" disabled={busy} onClick={() => void review(r.id, 'rejected')}>Từ chối</button>
                        </div>
                      ) : r.status === 'approved' ? (
                        <div className="actions">
                          {showRetry ? (
                            <>
                              <button type="button" className="btn small primary" disabled={busy} onClick={() => void dispatchAgent(r.id)}>
                                Gửi lại Agent
                              </button>
                              {run ? <span className="small muted">Lần trước: {codeAgentRunResultText(run)}</span> : null}
                            </>
                          ) : !submitted ? (
                            <button type="button" className="btn small primary" disabled={busy} onClick={() => void dispatchAgent(r.id)}>
                              Gửi Agent
                            </button>
                          ) : (
                            <span className="small" role="status">
                              {approvalRequired
                                ? 'Chờ Owner phê duyệt workflow trên GitHub'
                                : run?.status === 'completed'
                                  ? `Đã kết thúc: ${codeAgentConclusionText(run.conclusion)}`
                                  : run
                                    ? `Đang chạy: ${codeAgentRunStatusText(run.status)}`
                                    : issue
                                      ? `Đã tạo Issue #${issue.number} · đang chờ GitHub Actions`
                                      : 'Đã gửi GitHub Actions'}
                            </span>
                          )}
                          <button type="button" className="btn small" disabled={checkingIds.has(r.id)} onClick={() => void checkAgentStatus(r.id, { clearError: true })}>
                            {checkingIds.has(r.id) ? 'Đang kiểm tra…' : 'Kiểm tra tiến trình'}
                          </button>
                          {issue ? <a className="small" href={issue.html_url} target="_blank" rel="noreferrer">Mở Issue #{issue.number}</a> : null}
                          {run ? (
                            <span className="small" role="status">
                              <a href={run.html_url} target="_blank" rel="noreferrer">Mở GitHub Actions</a>
                              {run.pull_request?.html_url ? (
                                <> · <a href={run.pull_request.html_url} target="_blank" rel="noreferrer">
                                  {run.pull_request.draft ? 'Mở Draft PR' : 'Mở Pull Request'} #{run.pull_request.number}
                                </a></>
                              ) : null}
                            </span>
                          ) : null}
                          {state?.stalled ? <span className="small muted" role="status">Có thể bị treo hoặc chưa nhận lượt chạy.</span> : null}
                          {state?.message ? <span className="small muted" role="status">{state.message}</span> : null}
                          <span className="small muted">{r.review_note ?? 'Đã duyệt'}</span>
                        </div>
                      ) : <span className="small muted">{r.review_note ?? '—'}</span>}
                      {r.context?.errors?.length ? <details className="small"><summary>{r.context.errors.length} lỗi gần nhất</summary><ul>{r.context.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></details> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
