import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../lib/toast';
import { formatDurationMs, summarizeTaskMetrics } from '../lib/aiMetrics';
import type { Permissions } from '../lib/permissions';
import {
  assignTask, cancelTask, createAgent, decideApproval, getAiConnectionStatus, listCapabilityCatalog, listRoleTemplates,
  listUserNames, realDeps, restoreAgent, revokeAgent, runTask, setAgentCapabilities, setAgentStatus,
  type AiActivity, type AiAgent, type AiApproval, type AiConnectionStatus, type AiTask, type ApprovalStatus, type BackendProbe,
} from '../lib/aiWorkforce';
import {
  canAttempt, capabilitiesChanged, capabilitiesFrom, deciderLabel, describeRetry, formatTaskResult, planCapabilityOptions,
  runWorkforceLoad, summarizeAgents, summarizeProbes, summarizeTasks, validateNewAgentForm,
  type AiRoleTemplate, type CapabilityOption,
} from '../lib/aiWorkforceLogic';
import { DailyAiHeroBanner } from '../components/DailyAiHeroBanner';
import './AICommandCenter.css';
import { AICollaborationPanel } from './AICollaborationPanel';
import { AIKnowledgeBase } from './AIKnowledgeBase';
import { AIOperationsScreen } from './AIOperations';
import { AIIntelligenceScreen } from './AIIntelligence';

type Tab = 'doi' | 'nhiem_vu' | 'phoi_hop' | 'phe_duyet' | 'nhat_ky' | 'kho_tri_thuc' | 'giam_sat' | 'phan_tich';

const TASK_LABEL: Record<string, string> = {
  cho_giao: 'Chờ giao', dang_chay: 'Đang chạy', xong: 'Hoàn tất', loi: 'Lỗi', huy: 'Đã hủy', cho_duyet: 'Chờ duyệt',
};
const APPROVAL_LABEL: Record<string, string> = {
  cho_duyet: 'Chờ duyệt', da_duyet: 'Đã duyệt', tu_choi: 'Từ chối', het_han: 'Hết hạn',
};
const AGENT_LABEL: Record<string, string> = { hoat_dong: 'Đang hoạt động', tam_dung: 'Tạm dừng', nhap: 'Bản nháp', thu_hoi: 'Đã thu hồi quyền' };
/** Trạng thái máy Worker (execution_state) — khác với trạng thái nghiệp vụ của nhiệm vụ. */
const EXEC_LABEL: Record<string, string> = {
  queued: 'Trong hàng đợi', claimed: 'Worker đã nhận', running: 'Đang thực thi',
  succeeded: 'Thành công', failed: 'Thất bại', cancelled: 'Đã hủy',
};
/** Chế độ thực thi Worker ghi trong result — chỉ là nhãn mô tả, không suy đoán thêm. */
const MODE_LABEL: Record<string, string> = {
  proposal_requires_human_review: 'đề xuất chờ người duyệt',
  read_only_assistance: 'hỗ trợ chỉ đọc',
};

/** Nhãn tiếng Việt cho từng tình trạng backend — KHÔNG gộp "lỗi quyền" với "chưa có". */
const PROBE_LABEL: Record<string, string> = {
  ready: 'Sẵn sàng',
  missing: 'Chưa tạo',
  permission_error: 'Thiếu quyền',
  network_error: 'Mất kết nối',
  server_error: 'Lỗi máy chủ',
  unknown_check: 'Chưa xác minh được',
};
function probeTone(s: string): 'ok' | 'warn' | 'bad' | 'muted' {
  if (s === 'ready') return 'ok';
  if (s === 'missing') return 'warn';
  if (s === 'permission_error' || s === 'server_error') return 'bad';
  if (s === 'unknown_check') return 'muted';
  return 'muted';
}

const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('vi-VN') : '—');

function taskActiveModel(result: unknown): string | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const row = result as Record<string, unknown>;
  const active = typeof row.active_model === 'string' ? row.active_model.trim() : '';
  if (active) return active;
  const provider = typeof row.provider === 'string' ? row.provider.trim() : '';
  return provider.startsWith('gemini:') ? provider.slice('gemini:'.length) || null : null;
}

// ------------------------------------------------------------------ Mảnh giao diện dùng lại

function StateBox({ kind, title, detail, action }: { kind: 'loading' | 'empty' | 'error' | 'not_ready'; title: string; detail?: string; action?: React.ReactNode }) {
  const icon = kind === 'loading' ? '⏳' : kind === 'error' ? '⚠️' : kind === 'not_ready' ? '🧩' : '📭';
  return (
    <div className={`tms-ai-statebox tms-ai-statebox-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span className="tms-ai-statebox-icon" aria-hidden="true">{icon}</span>
      <div>
        <strong>{title}</strong>
        {detail && <p>{detail}</p>}
        {action && <div className="tms-ai-statebox-action">{action}</div>}
      </div>
    </div>
  );
}

function Badge({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'muted'; children: React.ReactNode }) {
  return <span className={`tms-ai-badge tms-ai-badge-${tone}`}>{children}</span>;
}

function statusTone(s: string): 'ok' | 'warn' | 'bad' | 'muted' {
  if (s === 'hoat_dong' || s === 'xong' || s === 'da_duyet') return 'ok';
  if (s === 'dang_chay' || s === 'cho_duyet' || s === 'cho_giao' || s === 'tam_dung') return 'warn';
  if (s === 'loi' || s === 'tu_choi') return 'bad';
  return 'muted';
}

// ------------------------------------------------------------------ Chế độ chưa sẵn sàng (giữ nguyên khung #289)

const capabilities = [
  { title: 'Đội ngũ AI', description: 'Quản lý hồ sơ, vai trò, chuyên môn và phạm vi công việc của từng nhân viên AI.' },
  { title: 'Điều phối nhiệm vụ', description: 'Tiếp nhận, phân công, theo dõi tiến độ và lưu lại kết quả của từng nhiệm vụ.' },
  { title: 'Phòng thảo luận', description: 'Nền tảng để các nhân viên AI trao đổi, phản biện và phối hợp theo nhiệm vụ.' },
  { title: 'Giám sát & phê duyệt', description: 'Mọi hành động quan trọng đều có nhật ký và chờ người có thẩm quyền phê duyệt.' },
];
// Khử trùng lặp theo tên để một phân hệ không xuất hiện hai lần trên giao diện.
const uniqueCapabilities = capabilities.filter((item, index, all) =>
  all.findIndex((candidate) => candidate.title === item.title) === index
);

/** Câu tóm tắt: "2/8 sẵn sàng · 5 chưa tạo · 1 thiếu quyền" */
function probeSummary(probes: BackendProbe[]): string {
  const n = summarizeProbes(probes);
  const parts = [`${n.ready}/${probes.length} sẵn sàng`];
  if (n.missing) parts.push(`${n.missing} chưa tạo`);
  if (n.permission_error) parts.push(`${n.permission_error} thiếu quyền`);
  if (n.network_error) parts.push(`${n.network_error} mất kết nối`);
  if (n.server_error) parts.push(`${n.server_error} lỗi máy chủ`);
  if (n.unknown_check) parts.push(`${n.unknown_check} chưa xác minh được`);
  return parts.join(' · ');
}

function NotReadyView({ probes, onRetry }: { probes: BackendProbe[]; onRetry: () => void }) {
  return (
    <>
      <header className="tms-ai-hero">
        <div className="tms-ai-hero-copy">
          <span className="tms-ai-eyebrow"><span aria-hidden="true">TMS</span> TMS INTELLIGENCE</span>
          <h1>AI Command Center</h1>
          <p>Trung tâm chỉ huy và giám sát lực lượng AI trong hệ thống TMS.</p>
          <div className="tms-ai-state"><span className="tms-ai-state-dot tms-ai-state-dot-warn" /> {probes.some((p) => p.status === 'unknown_check') ? 'Chưa xác minh đầy đủ trạng thái AI Workforce' : 'Máy chủ AI Workforce chưa sẵn sàng'}</div>
        </div>
        <div className="tms-ai-orbit" aria-hidden="true">
          <div className="tms-ai-orbit-ring tms-ai-orbit-ring-a" />
          <div className="tms-ai-orbit-ring tms-ai-orbit-ring-b" />
          <div className="tms-ai-orbit-core">AI</div>
          <span className="tms-ai-orbit-node tms-ai-orbit-node-a" />
          <span className="tms-ai-orbit-node tms-ai-orbit-node-b" />
          <span className="tms-ai-orbit-node tms-ai-orbit-node-c" />
        </div>
      </header>

      <section className="tms-ai-section" aria-labelledby="tms-ai-backend-title">
        <div className="tms-ai-section-heading">
          <div>
            <span className="tms-ai-kicker">KIỂM TRA KẾT NỐI</span>
            <h2 id="tms-ai-backend-title">Trạng thái máy chủ</h2>
          </div>
          <span className="tms-ai-tag">PHASE 02.4 · BACKEND</span>
        </div>
        <div className="tms-ai-probes">
          {probes.map((p) => (
            <div key={`${p.kind}:${p.name}`} className="tms-ai-probe" title={p.detail ?? undefined}>
              <span className={`tms-ai-probe-dot tms-ai-probe-dot-${p.status}`} aria-hidden="true" />
              <code>{p.name}</code>
              <span className="tms-ai-probe-kind">{p.kind === 'rpc' ? 'RPC' : 'bảng'}</span>
              <span className="tms-ai-probe-note">{p.note}</span>
              <Badge tone={probeTone(p.status)}>{PROBE_LABEL[p.status]}</Badge>
            </div>
          ))}
        </div>
        <p className="tms-ai-probe-summary">{probeSummary(probes)}</p>
        <StateBox
          kind="not_ready"
          title={probes.some((p) => p.status === 'unknown_check')
            ? 'Chưa thể xác minh đầy đủ Backend API Phase 02.4'
            : 'Giao diện đã sẵn sàng, đang chờ Backend API Phase 02.4'}
          detail={probes.some((p) => p.status === 'unknown_check')
            ? 'Một hoặc nhiều mục chưa thể kiểm tra trên máy chủ (có thể do phiên hết hạn, mất mạng giữa chừng hoặc máy chủ trả lỗi). Điều này chưa chứng minh bảng hoặc RPC bị thiếu. Bấm "Kiểm tra lại" để dò lại; hệ thống không hiển thị dữ liệu mẫu.'
            : 'Trang này không hiển thị dữ liệu mẫu. Khi migration và các hàm RPC của Phase 02.4 được triển khai, danh sách nhân viên AI, nhiệm vụ, nhật ký và hàng đợi phê duyệt sẽ tự xuất hiện ở đây — không cần sửa giao diện.'}
          action={<button className="btn" type="button" onClick={onRetry}>Kiểm tra lại</button>}
        />
      </section>

      <section className="tms-ai-section">
        <div className="tms-ai-section-heading">
          <div><span className="tms-ai-kicker">KIẾN TRÚC NỀN TẢNG</span><h2>Các phân hệ điều hành</h2></div>
          <span className="tms-ai-tag">PHASE 01 · FOUNDATION</span>
        </div>
        <div className="tms-ai-capabilities">
          {uniqueCapabilities.map((item, index) => (
            <article className="tms-ai-capability" key={item.title}>
              <span className="tms-ai-capability-icon" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              <span className="tms-ai-capability-index">0{index + 1}</span>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
              <span className="tms-ai-coming">Đang trong lộ trình</span>
            </article>
          ))}
        </div>
      </section>

      <aside className="tms-ai-governance">
        <span className="tms-ai-governance-icon" aria-hidden="true">✓</span>
        <div>
          <h2>Nguyên tắc vận hành cốt lõi</h2>
          <p>AI đề xuất và thực hiện trong phạm vi được cấp. Người quản trị TMS giữ quyền giám sát, dừng nhiệm vụ và phê duyệt cuối cùng. Không tự ý ghi dữ liệu nghiệp vụ, thay đổi quyền hoặc triển khai hệ thống.</p>
        </div>
      </aside>
    </>
  );
}

// ------------------------------------------------------------------ Kết quả nhiệm vụ (báo cáo)

function TaskResultBlock({ result }: { result: unknown }) {
  const view = formatTaskResult(result);
  if (view.kind === 'none') {
    return <p className="tms-ai-muted">Nhiệm vụ chưa có kết quả.</p>;
  }
  return (
    <div className="tms-ai-result">
      {view.kind === 'json' && <span className="tms-ai-result-tag">Kết quả JSON</span>}
      <pre className={`tms-ai-result-body is-${view.kind}`}>{view.text}</pre>
      {view.truncated && <p className="tms-ai-muted">Đã cắt bớt để hiển thị; dữ liệu đầy đủ được lưu trong máy chủ.</p>}
      {(view.meta.model || view.meta.configuredModel || view.meta.provider || view.meta.generatedAt || view.meta.mode || view.meta.durationMs !== null) && (
        <p className="tms-ai-muted">
          {[view.meta.model ? `Model thực tế: ${view.meta.model}` : null, view.meta.configuredModel && view.meta.configuredModel !== view.meta.model ? `Model cấu hình: ${view.meta.configuredModel}` : null, view.meta.provider, view.meta.mode ? MODE_LABEL[view.meta.mode] ?? view.meta.mode : null, view.meta.durationMs !== null ? `${(view.meta.durationMs / 1000).toFixed(1)} giây` : null, view.meta.generatedAt ? fmt(view.meta.generatedAt) : null]
            .filter(Boolean).join(' · ')}
        </p>
      )}
      {view.meta.fallbackAttempts !== null && view.meta.fallbackAttempts > 0 && (
        <p className="tms-ai-muted">Đã chuyển model {view.meta.fallbackAttempts} lần{view.meta.fallbackReason ? ` · Lý do: ${view.meta.fallbackReason}` : ''}</p>
      )}
      {view.meta.note && <p className="tms-ai-muted">{view.meta.note}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ Bảng điều khiển tổng thể

function OverviewStrip({
  agents, tasks, pending, totalApprovals, connection,
}: {
  agents: ReturnType<typeof summarizeAgents>;
  tasks: ReturnType<typeof summarizeTasks>;
  pending: number;
  totalApprovals: number;
  connection: { data: AiConnectionStatus | null; error: string | null };
}) {
  return (
    <div className="tms-ai-overview" role="status" aria-label="Tổng quan AI Workforce">
      <article className="tms-ai-overview-card">
        <span className="tms-ai-overview-label">Đội ngũ AI</span>
        <strong>{agents.hoat_dong}/{agents.total} đang hoạt động</strong>
        <small>{agents.tam_dung} tạm dừng · {agents.nhap} bản nháp · {agents.thu_hoi} đã thu hồi quyền</small>
      </article>
      <article className="tms-ai-overview-card">
        <span className="tms-ai-overview-label">Nhiệm vụ</span>
        <strong>{tasks.dang_chay} đang chạy · {tasks.cho_giao} chờ chạy</strong>
        <small>{tasks.xong} hoàn tất · {tasks.loi} lỗi · {tasks.huy} đã hủy · {tasks.cho_duyet} chờ duyệt{tasks.cho_thu_lai ? ` · ${tasks.cho_thu_lai} chờ thử lại` : ''}</small>
      </article>
      <article className="tms-ai-overview-card">
        <span className="tms-ai-overview-label">Chờ phê duyệt</span>
        <strong>{pending} yêu cầu</strong>
        <small>Tổng cộng {totalApprovals} yêu cầu trong hàng đợi</small>
      </article>
      <article className="tms-ai-overview-card">
        <span className="tms-ai-overview-label">Kết nối AI (Gemini riêng của nhà xe)</span>
        {connection.error ? (
          <>
            <strong>Chưa đọc được</strong>
            <small>{connection.error}</small>
          </>
        ) : connection.data?.connected ? (
          <>
            <strong>{connection.data.runtime?.model ?? connection.data.model ?? 'Đã kết nối'}</strong>
            <small>
              {connection.data.runtime
                ? `Model thực tế gần nhất${connection.data.runtime.fallbackAttempts > 0 ? ` · dự phòng (${connection.data.runtime.fallbackReason ?? 'lỗi tạm thời'})` : ' · model chính'}${connection.data.runtime.updatedAt ? ` · cập nhật ${fmt(connection.data.runtime.updatedAt)}` : ''}`
                : `Đã kết nối · model cấu hình ${connection.data.model ?? 'chưa rõ'}; chưa có lượt chạy runtime được ghi nhận.`}
            </small>
          </>
        ) : connection.data ? (
          <>
            <strong>Chưa kết nối</strong>
            <small>Nhà xe chưa cấu hình Gemini API Key riêng; Worker sẽ không chạy được nhiệm vụ AI.</small>
          </>
        ) : (
          <>
            <strong>Đang kiểm tra…</strong>
            <small>Đọc trạng thái kết nối AI của nhà xe</small>
          </>
        )}
      </article>
    </div>
  );
}

// ------------------------------------------------------------------ Màn hình chính

export function AICommandCenterScreen({ perms, tenantId }: { perms?: Permissions | null; tenantId?: string | null }) {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>(() => perms?.hasAnywhere('ai.use') ? 'doi' : (perms?.hasAnywhere('ai.kb.read') || perms?.hasAnywhere('ai.kb.edit')) ? 'kho_tri_thuc' : perms?.hasAnywhere('ai.intel.view') ? 'phan_tich' : 'giam_sat');
  const [probing, setProbing] = useState(true);
  const [probes, setProbes] = useState<BackendProbe[]>([]);
  const [ready, setReady] = useState(false);

  const [agents, setAgents] = useState<AiAgent[]>([]);
  const [tasks, setTasks] = useState<AiTask[]>([]);
  const [approvals, setApprovals] = useState<AiApproval[]>([]);
  const [deciderNames, setDeciderNames] = useState<Map<string, string>>(() => new Map());
  const [activity, setActivity] = useState<AiActivity[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [connection, setConnection] = useState<{ data: AiConnectionStatus | null; error: string | null }>({ data: null, error: null });

  const [search, setSearch] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [approvalFilter, setApprovalFilter] = useState<ApprovalStatus | 'all'>('cho_duyet');
  const [selected, setSelected] = useState<AiAgent | null>(null);
  const [assign, setAssign] = useState<{ agent: AiAgent; title: string } | null>(null);
  const [decide, setDecide] = useState<{ row: AiApproval; approve: boolean; note: string } | null>(null);
  const [revoke, setRevoke] = useState<{ agent: AiAgent; reason: string } | null>(null);
  // Tạo nhân viên AI: backend kiểm mã/tên/vị trí và chặn cấp nghiệp vụ vượt quyền người tạo.
  const [createAgentForm, setCreateAgentForm] = useState<{
    code: string;
    name: string;
    template: string;
    description: string;
    saving: boolean;
    error: string | null;
  } | null>(null);
  const [roleTemplates, setRoleTemplates] = useState<AiRoleTemplate[]>([]);

  // Đổi nghiệp vụ của một nhân viên AI: backend chặn vượt quyền, giao diện hiện ràng buộc trước khi lưu.
  const [capEdit, setCapEdit] = useState<{
    agent: AiAgent;
    options: CapabilityOption[];
    selected: string[];
    loading: boolean;
    saving: boolean;
    error: string | null;
  } | null>(null);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Chống phản hồi cũ ghi đè phản hồi mới khi hai lần tải chồng lên nhau (đổi bộ lọc,
  // bấm làm mới liên tiếp) và chống setState sau khi rời màn hình.
  const loadSeq = useRef(0);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  // Quyền thao tác của CHÍNH tài khoản này — tách hẳn khỏi tình trạng backend.
  // Người chỉ có quyền xem vẫn thấy trạng thái backend bình thường, chỉ không bấm được nút.
  const can = useMemo(() => capabilitiesFrom((code) => !!perms?.hasAnywhere(code)), [perms]);

  // ---- Trạng thái kết nối AI của nhà xe (model do nhà xe cấu hình; KHÔNG lộ khóa).
  const loadConnection = useCallback(async () => {
    const r = await getAiConnectionStatus();
    if (!mounted.current) return;
    if (r.ok) setConnection({ data: r.data, error: null });
    else setConnection({ data: null, error: r.message });
  }, []);

  // ---- Dò backend, rồi nạp dữ liệu nếu có.
  // Toàn bộ nhánh lỗi (mạng, quyền, thiếu bảng/RPC, máy chủ lỗi) đã được xử lý trong
  // runWorkforceLoad(); hàm đó KHÔNG BAO GIỜ ném ra nên `void load()` không tạo Promise
  // rejection nào. Chỗ này vẫn bọc try/catch lần cuối để một lỗi bất ngờ của React/hạ tầng
  // không làm trắng màn hình.
  const load = useCallback(async (quiet = false) => {
    const seq = ++loadSeq.current;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const r = await runWorkforceLoad(realDeps, approvalFilter);
      if (!mounted.current || seq !== loadSeq.current) return; // phản hồi cũ đến muộn — bỏ
      setProbes(r.probes);
      setReady(r.ready);
      if (r.data) {
        setAgents(r.data.agents);
        setTasks(r.data.tasks);
        setApprovals(r.data.approvals);
        setActivity(r.data.activity);
      }
      setError(r.error);
      setErrorCode(r.errorCode);
    } catch (e) {
      // Không nên xảy ra, nhưng phải có nhánh cuối để không bao giờ có rejection không xử lý.
      if (!mounted.current || seq !== loadSeq.current) return;
      setReady(false);
      setError(e instanceof Error ? e.message : 'Không tải được AI Workforce.');
      setErrorCode('unknown');
    } finally {
      if (mounted.current && seq === loadSeq.current) {
        setProbing(false);
        setLoading(false);
      }
    }
    void loadConnection();
  }, [approvalFilter, loadConnection]);

  useEffect(() => { void load(); }, [load]);

  // A8: tra tên người quyết định để tab Phê duyệt hiển thị tên thay cho uuid thô.
  // Lỗi tra tên không làm hỏng màn hình — deciderLabel tự rút gọn uuid khi thiếu tên.
  useEffect(() => {
    const ids = [...new Set(approvals.map((a) => a.decided_by).filter((x): x is string => !!x))];
    if (ids.length === 0) return;
    let stale = false;
    void listUserNames(ids)
      .then((r) => { if (!stale && r.ok) setDeciderNames((m) => new Map([...m, ...r.data])); })
      .catch(() => {});
    return () => { stale = true; };
  }, [approvals]);

  // ---- Thao tác: mọi hành động đi qua `guard` để trạng thái busy không bao giờ bị kẹt
  // nếu một lời gọi mạng bất ngờ ném ra ngoài dự kiến.
  const guard = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Thao tác thất bại không rõ nguyên nhân.');
    } finally {
      setBusy(false);
    }
  }, [toast]);

  // `ai_agent_set_status` (02.4) CHỈ nhận 'hoat_dong' | 'tam_dung'. Không được suy ra
  // "khác hoat_dong ⇒ kích hoạt": agent ở 'thu_hoi' (02.7 thêm bằng `ai_agent_revoke`)
  // sẽ bị gọi sai trạng thái — vô hiệu việc thu hồi quyền. Ở đây chỉ đảo giữa hai trạng thái
  // hợp lệ; trạng thái khác thì báo rõ, không gọi RPC.
  async function toggleAgent(a: AiAgent) {
    if (a.status !== 'hoat_dong' && a.status !== 'tam_dung' && a.status !== 'nhap') {
      return toast('error', a.status === 'thu_hoi'
        ? 'Nhân viên AI đã bị thu hồi quyền; cần khôi phục bằng nghiệp vụ thu hồi/khôi phục.'
        : 'Trạng thái nhân viên AI không hỗ trợ kích hoạt.');
    }
    const next = a.status === 'hoat_dong' ? 'tam_dung' : 'hoat_dong';
    await guard(async () => {
      const r = await setAgentStatus(a.id, next);
      if (!r.ok) return toast('error', r.message);
      toast('ok', next === 'tam_dung' ? `Đã tạm dừng ${a.name}` : `Đã kích hoạt ${a.name}`);
      void load(true);
    });
  }

  async function submitAssign() {
    if (!assign) return;
    const agentName = assign.agent.name;
    await guard(async () => {
      // Không truyền toàn bộ scope của agent: mặc định Worker chỉ nhận nghiệp vụ đọc.
      // Nghiệp vụ ghi chỉ được yêu cầu rõ ràng và sẽ tạo hàng chờ phê duyệt.
      const assigned = await assignTask(assign.agent.id, assign.title);
      if (!assigned.ok) return toast('error', assigned.message);
      setAssign(null);
      // Giao xong thì cho Worker thực thi NGAY — nhiệm vụ thật, không phải đổi trạng thái giả.
      const executed = await runTask(assigned.data.id);
      if (!executed.ok) {
        toast('error', `Đã giao cho ${agentName}, nhưng Worker chưa hoàn tất: ${executed.message}`);
      } else if (executed.data.approval_id) {
        toast('ok', 'AI đã lập đề xuất. Đề xuất đang chờ người có thẩm quyền xem xét.');
      } else {
        toast('ok', `AI đã hoàn tất nhiệm vụ cho ${agentName}`);
      }
      void load(true);
    });
  }

  async function executeTask(t: AiTask) {
    await guard(async () => {
      const r = await runTask(t.id);
      if (!r.ok) return toast('error', r.message);
      toast('ok', r.data.approval_id
        ? 'AI đã lập đề xuất, đang chờ người có thẩm quyền xem xét.'
        : 'AI đã hoàn tất nhiệm vụ.');
      void load(true);
    });
  }

  async function submitDecide() {
    if (!decide) return;
    const { row, approve, note } = decide;
    await guard(async () => {
      const r = await decideApproval(row.id, approve, note.trim() || undefined);
      if (!r.ok) return toast('error', r.message);
      toast('ok', approve ? 'Đã phê duyệt' : 'Đã từ chối');
      setDecide(null);
      void load(true);
    });
  }

  async function stopTask(t: AiTask) {
    await guard(async () => {
      const r = await cancelTask(t.id, 'Người vận hành dừng');
      if (!r.ok) return toast('error', r.message);
      toast('ok', 'Đã dừng nhiệm vụ');
      void load(true);
    });
  }

  async function submitRevoke() {
    if (!revoke) return;
    const { agent, reason } = revoke;
    await guard(async () => {
      const r = await revokeAgent(agent.id, reason);
      if (!r.ok) return toast('error', r.message);
      toast('ok', `Đã thu hồi quyền của ${agent.name}; mọi nhiệm vụ đang chạy của nhân viên này đã bị hủy.`);
      setRevoke(null);
      setSelected(null);
      void load(true);
    });
  }

  async function submitRestore(agent: AiAgent) {
    await guard(async () => {
      const r = await restoreAgent(agent.id);
      if (!r.ok) return toast('error', r.message);
      toast('ok', `Đã gỡ thu hồi quyền của ${agent.name} (tạm dừng chờ kích hoạt lại).`);
      void load(true);
    });
  }

  // ---- Tạo nhân viên AI
  async function openCreateAgent() {
    setCreateAgentForm({ code: '', name: '', template: '', description: '', saving: false, error: null });
    if (roleTemplates.length > 0) return;
    const r = await listRoleTemplates();
    if (!r.ok) {
      setCreateAgentForm((v) => (v ? { ...v, error: r.message } : v));
      return;
    }
    setRoleTemplates(r.data);
  }

  async function submitCreateAgent() {
    if (!createAgentForm) return;
    const templates = roleTemplates.map((t) => t.code);
    const check = validateNewAgentForm(createAgentForm, templates);
    if (!check.ok) {
      setCreateAgentForm({ ...createAgentForm, error: check.message });
      return;
    }
    setCreateAgentForm({ ...createAgentForm, saving: true, error: null });
    await guard(async () => {
      const r = await createAgent({
        code: createAgentForm.code,
        name: createAgentForm.name,
        template: createAgentForm.template,
        description: createAgentForm.description,
      });
      if (!r.ok) {
        setCreateAgentForm((v) => (v ? { ...v, saving: false, error: r.message } : v));
        return;
      }
      toast('ok', `Đã tạo nhân viên AI “${createAgentForm.name.trim()}” ở trạng thái bản nháp. Bật hoạt động khi đã sẵn sàng.`);
      setCreateAgentForm(null);
      void load(true);
    });
  }

  // ---- Nghiệp vụ của nhân viên AI (backend chặn vượt quyền; giao diện hiện ràng buộc trước)
  async function openCapabilities(agent: AiAgent) {
    setCapEdit({
      agent,
      options: [],
      selected: [...(agent.capabilities ?? [])],
      loading: true,
      saving: false,
      error: null,
    });
    const [catalog, templates] = await Promise.all([listCapabilityCatalog(), listRoleTemplates()]);
    if (!catalog.ok || !templates.ok) {
      const message = !catalog.ok ? catalog.message : (templates.ok ? '' : templates.message);
      setCapEdit((v) => (v ? { ...v, loading: false, error: message } : v));
      return;
    }
    const templateCodes = templates.data.find((t) => t.code === agent.template_code)?.capabilities ?? [];
    const options = planCapabilityOptions(
      catalog.data,
      templateCodes,
      agent.capabilities ?? [],
      (code) => perms?.hasAnywhere(code) === true,
    );
    // Nghiệp vụ nằm ngoài danh mục vị trí (dữ liệu cũ) không hiện và cũng không gửi lại:
    // backend sẽ từ chối, nên lọc ngay khi mở để người dùng không gặp lỗi khó hiểu.
    setCapEdit((v) =>
      v
        ? {
          ...v,
          loading: false,
          options,
          selected: v.selected.filter((code) => templateCodes.includes(code)),
        }
        : v
    );
  }

  function toggleCapability(code: string) {
    setCapEdit((v) => {
      if (!v) return v;
      const option = v.options.find((o) => o.code === code);
      if (!option?.allowed) return v;
      const selected = v.selected.includes(code)
        ? v.selected.filter((c) => c !== code)
        : [...v.selected, code];
      return { ...v, selected };
    });
  }

  async function saveCapabilities() {
    if (!capEdit) return;
    const current = capEdit.agent.capabilities ?? [];
    if (!capabilitiesChanged(capEdit.selected, current)) {
      setCapEdit(null);
      return;
    }
    setCapEdit({ ...capEdit, saving: true, error: null });
    await guard(async () => {
      const r = await setAgentCapabilities(capEdit.agent.id, capEdit.selected);
      if (!r.ok) {
        setCapEdit((v) => (v ? { ...v, saving: false, error: r.message } : v));
        return;
      }
      toast('ok', `Đã cập nhật nghiệp vụ cho ${capEdit.agent.name}.`);
      setCapEdit(null);
      void load(true);
    });
  }

  // ---- Lọc tại chỗ (dữ liệu đã nạp theo trang 200 dòng)
  const agentName = useCallback((id: string | null) => agents.find((a) => a.id === id)?.name ?? '—', [agents]);

  const shownAgents = useMemo(() => {
    const s = search.trim().toLowerCase();
    return agents.filter((a) => !s || `${a.name} ${a.code} ${a.role}`.toLowerCase().includes(s));
  }, [agents, search]);

  const shownTasks = useMemo(() => (agentFilter ? tasks.filter((t) => t.agent_id === agentFilter) : tasks), [tasks, agentFilter]);
  const perf = useMemo(() => summarizeTaskMetrics(tasks), [tasks]);
  const pendingCount = approvals.filter((a) => a.status === 'cho_duyet').length;
  const canKnowledge = !!perms?.hasAnywhere('ai.kb.read') || !!perms?.hasAnywhere('ai.kb.edit');
  const canOps = !!perms?.hasAnywhere('ai.use') || !!perms?.hasAnywhere('ai.ops.run') || !!perms?.hasAnywhere('ai.ops.edit') || !!perms?.hasAnywhere('ai.ops.approve');
  const canIntel = !!perms?.hasAnywhere('ai.intel.view');
  const independentTabs = [
    ...(canKnowledge ? [['kho_tri_thuc', 'Kho tri thức', null] as const] : []),
    ...(canOps ? [['giam_sat', 'Giám sát', null] as const] : []),
    ...(canIntel ? [['phan_tich', 'Phân tích & dự báo', null] as const] : []),
  ];
  const opsPanel = tab === 'giam_sat' && <AIOperationsScreen perms={perms} />;
  const independentPanel = tab === 'kho_tri_thuc' && canKnowledge ? <AIKnowledgeBase perms={perms} tenantId={tenantId} />
    : opsPanel || (tab === 'phan_tich' && canIntel ? <AIIntelligenceScreen perms={perms} /> : null);
  const tabButton = ([k, label, n]: readonly [string, string, number | null]) => (
    <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'is-active' : ''} onClick={() => setTab(k as Tab)} type="button">
      {label} {n !== null && <span className="tms-ai-tab-count">{n}</span>}
    </button>
  );
  const agentCounts = useMemo(() => summarizeAgents(agents), [agents]);
  const taskCounts = useMemo(() => summarizeTasks(tasks), [tasks]);

  if (probing) {
    return <section className="tms-ai-center">{independentTabs.length > 0 && <div className="tms-ai-tabs" role="tablist" aria-label="Phân hệ AI">{independentTabs.map(tabButton)}</div>}{independentPanel ?? <StateBox kind="loading" title="Đang kiểm tra máy chủ AI Workforce…" />}</section>;
  }

  if (!ready) {
    return (
      <section className="tms-ai-center">
        <DailyAiHeroBanner />
        {!independentPanel && <NotReadyView probes={probes} onRetry={() => { setProbing(true); void load(); }} />}
        {independentTabs.length > 0 && <div className="tms-ai-tabs" role="tablist" aria-label="Phân hệ AI">{independentTabs.map(tabButton)}</div>}
        {independentPanel}
      </section>
    );
  }

  return (
    <section className="tms-ai-center">
      <DailyAiHeroBanner />
      <header className="tms-ai-hero tms-ai-hero-compact">
        <div className="tms-ai-hero-copy">
          <span className="tms-ai-eyebrow"><span aria-hidden="true">TMS</span> TMS INTELLIGENCE</span>
          <h1>AI Command Center</h1>
          <p>Quản lý, giám sát và điều phối đội ngũ nhân viên AI.</p>
          <div className="tms-ai-state"><span className="tms-ai-state-dot tms-ai-state-dot-ok" /> Đã kết nối máy chủ</div>
        </div>
      </header>

      <OverviewStrip agents={agentCounts} tasks={taskCounts} pending={pendingCount} totalApprovals={approvals.length} connection={connection} />

      <div className="tms-ai-tabs" role="tablist" aria-label="Khu vực AI Workforce">
        {([
          ['doi', 'Đội ngũ AI', agents.length],
          ['nhiem_vu', 'Nhiệm vụ', tasks.length],
          ['phoi_hop', 'Phối hợp AI', null],
          ['phe_duyet', 'Chờ phê duyệt', pendingCount],
          ['nhat_ky', 'Nhật ký', activity.length],
          ...independentTabs,
        ] as const).map(tabButton)}
      </div>

      {error && (
        <StateBox
          kind="error"
          title={errorCode === 'denied' ? 'Thiếu quyền' : errorCode === 'network' ? 'Mất kết nối' : 'Không tải được dữ liệu'}
          detail={error}
          action={<button className="btn small" type="button" onClick={() => void load()}>Thử lại</button>}
        />
      )}

      {independentPanel}
      {tab === 'phoi_hop' && <AICollaborationPanel agents={agents} canAssign={canAttempt(can, 'assign').allowed} tenantId={tenantId} />}

      {tab === 'doi' && (
        <>
          <div className="tms-ai-toolbar">
            <input className="tms-ai-search" aria-label="Tìm nhân viên AI" placeholder="Tìm theo tên, mã, vai trò…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <button className="btn small" type="button" onClick={() => void load()} disabled={loading}>{loading ? 'Đang tải…' : '↻ Làm mới'}</button>
            {canAttempt(can, 'manage').allowed && (
              <button className="btn primary small" type="button" onClick={() => void openCreateAgent()} title={canAttempt(can, 'manage').reason}>+ Tạo nhân viên AI</button>
            )}
          </div>
          {loading && agents.length === 0 ? <StateBox kind="loading" title="Đang tải đội ngũ AI…" />
            : shownAgents.length === 0 ? <StateBox kind="empty" title="Chưa có nhân viên AI nào" detail="Khi máy chủ có dữ liệu đội ngũ, danh sách sẽ hiện ở đây." />
              : (
                <div className="tms-ai-cards">
                  {shownAgents.map((a) => (
                    <article key={a.id} className="tms-ai-card">
                      <div className="tms-ai-card-head">
                        <div>
                          <strong>{a.name}</strong>
                          <span className="tms-ai-card-code">{a.code}</span>
                        </div>
                        <Badge tone={statusTone(a.status)}>{AGENT_LABEL[a.status] ?? a.status}</Badge>
                      </div>
                      <p className="tms-ai-card-role">{a.role}{a.expertise?.length ? ` · ${a.expertise.join(', ')}` : ''}</p>
                      {a.capabilities?.length ? (
                        <div className="tms-ai-chips">{a.capabilities.map((c) => <span className="tms-ai-chip" key={c}>{c}</span>)}</div>
                      ) : null}
                      {a.description && <p className="tms-ai-card-desc">{a.description}</p>}
                      <div className="tms-ai-card-actions">
                        <button className="btn small" type="button" onClick={() => setSelected(a)}>Hồ sơ</button>
                        {canAttempt(can, 'manage').allowed && a.status !== 'thu_hoi' && (
                          <button className="btn small" type="button" onClick={() => void openCapabilities(a)} title="Chọn nghiệp vụ AI được phép làm trong vị trí của nhân viên này">Nghiệp vụ</button>
                        )}
                        {canAttempt(can, 'assign').allowed && a.status === 'hoat_dong' && <button className="btn small" type="button" onClick={() => setAssign({ agent: a, title: '' })} title={canAttempt(can, 'assign').reason}>Giao việc</button>}
                        {canAttempt(can, 'manage').allowed && (a.status === 'hoat_dong' || a.status === 'tam_dung' || a.status === 'nhap') && <button className="btn small" type="button" disabled={busy} onClick={() => void toggleAgent(a)} title={a.status === 'nhap' ? 'Kích hoạt nhân viên AI với các quyền chỉ đọc đã được cấp' : canAttempt(can, 'manage').reason}>
                          {a.status === 'hoat_dong' ? 'Tạm dừng' : a.status === 'nhap' ? 'Kích hoạt chỉ đọc' : 'Kích hoạt'}
                        </button>}
                        {canAttempt(can, 'manage').allowed && a.status === 'thu_hoi' && (
                          <button className="btn small" type="button" disabled={busy} onClick={() => void submitRestore(a)}>Khôi phục</button>
                        )}
                        {canAttempt(can, 'manage').allowed && a.status !== 'thu_hoi' && (
                          <button className="btn small" type="button" disabled={busy} onClick={() => setRevoke({ agent: a, reason: '' })}>Thu hồi quyền</button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
        </>
      )}

      {tab === 'nhiem_vu' && (
        <>
          <div className="tms-ai-toolbar">
            <select aria-label="Lọc theo nhân viên AI" value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)}>
              <option value="">Tất cả nhân viên AI</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <button className="btn small" type="button" onClick={() => void load()} disabled={loading}>{loading ? 'Đang tải…' : '↻ Làm mới'}</button>
          </div>
          {shownTasks.length === 0 ? <StateBox kind="empty" title="Chưa có nhiệm vụ nào" detail="Nhiệm vụ giao cho nhân viên AI sẽ hiện ở đây kèm tiến độ và kết quả." />
            : (
              <div className="tms-ai-table-wrap">
                <table className="tms-ai-table">
                  <thead><tr><th>Nhiệm vụ</th><th>Nhân viên AI</th><th>Model thực thi</th><th>Trạng thái</th><th>Tiến độ</th><th>Bắt đầu</th><th /></tr></thead>
                  <tbody>
                    {shownTasks.map((t) => {
                      const retryNote = describeRetry(t.retry_after);
                      const open = openTaskId === t.id;
                      return (
                        <Fragment key={t.id}>
                          <tr className={open ? 'is-open' : undefined}>
                            <td>
                              <strong>{t.title}</strong>
                              {t.error && <div className="tms-ai-cell-error">{t.error}</div>}
                              {retryNote && <div className="tms-ai-cell-note">{retryNote}</div>}
                              {typeof t.attempt_count === 'number' && typeof t.max_attempts === 'number' && t.attempt_count > 0 && (
                                <div className="tms-ai-cell-note">Lần thử {t.attempt_count}/{t.max_attempts}{t.execution_state ? ` · ${EXEC_LABEL[t.execution_state] ?? t.execution_state}` : ''}</div>
                              )}
                            </td>
                            <td>{agentName(t.agent_id)}</td>
                            <td>{taskActiveModel(t.result) ?? <span className="tms-ai-muted">Chưa có dữ liệu model</span>}</td>
                            <td><Badge tone={statusTone(t.status)}>{TASK_LABEL[t.status] ?? t.status}</Badge></td>
                            <td>{typeof t.progress === 'number' ? `${Math.round(t.progress)}%` : '—'}</td>
                            <td className="tms-ai-cell-time">{fmt(t.created_at)}</td>
                            <td>
                              <div className="tms-ai-row-actions">
                                <button className="btn small" type="button" onClick={() => setOpenTaskId(open ? null : t.id)} aria-expanded={open}>
                                  {open ? 'Ẩn kết quả' : 'Kết quả'}
                                </button>
                                {/* Không có bộ chạy tự động: luôn để người vận hành thấy nút chạy lại,
                                    chỉ khóa trong đúng khoảng backoff để tránh gọi lặp vô ích. */}
                                {t.status === 'cho_giao' && canAttempt(can, 'assign').allowed && (
                                  <button
                                    className="btn small"
                                    type="button"
                                    disabled={busy || !!retryNote}
                                    title={retryNote ?? 'Chạy nhiệm vụ bằng Worker thật (Gemini của nhà xe)'}
                                    onClick={() => void executeTask(t)}
                                  >
                                    {typeof t.attempt_count === 'number' && t.attempt_count > 0 ? 'Chạy lại' : 'Chạy'}
                                  </button>
                                )}
                                {(t.status === 'dang_chay' || t.status === 'cho_giao') && canAttempt(can, 'assign').allowed && (
                                  <button className="btn small" type="button" disabled={busy} onClick={() => void stopTask(t)}>Dừng</button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {open && (
                            <tr className="tms-ai-result-row">
                              <td colSpan={7}>
                                <div className="tms-ai-result-row-inner">
                                  <strong>Kết quả nhiệm vụ</strong>
                                  <TaskResultBlock result={t.result} />
                                  {t.finished_at && <p className="tms-ai-muted">Kết thúc: {fmt(t.finished_at)}</p>}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
        </>
      )}

      {tab === 'phe_duyet' && (
        <>
          <div className="tms-ai-toolbar">
            <select aria-label="Lọc trạng thái phê duyệt" value={approvalFilter} onChange={(e) => setApprovalFilter(e.target.value as ApprovalStatus | 'all')}>
              <option value="cho_duyet">Chờ duyệt</option>
              <option value="da_duyet">Đã duyệt</option>
              <option value="tu_choi">Từ chối</option>
              <option value="het_han">Hết hạn</option>
              <option value="all">Tất cả</option>
            </select>
            <button className="btn small" type="button" onClick={() => void load()} disabled={loading}>{loading ? 'Đang tải…' : '↻ Làm mới'}</button>
          </div>
          {!canAttempt(can, 'approve').allowed && <p className="tms-ai-hint">{canAttempt(can, 'approve').reason} Bạn vẫn xem được hàng đợi.</p>}
          {approvals.length === 0 ? <StateBox kind="empty" title="Không có yêu cầu nào" detail="Hành động nhạy cảm của AI sẽ dừng ở đây chờ người có thẩm quyền quyết định." />
            : (
              <div className="tms-ai-approvals">
                {approvals.map((a) => (
                  <article key={a.id} className="tms-ai-approval">
                    <div className="tms-ai-approval-head">
                      <div>
                        <strong>{a.action}</strong>
                        <div className="tms-ai-muted">{agentName(a.agent_id)} · yêu cầu {fmt(a.requested_at)}</div>
                      </div>
                      <Badge tone={statusTone(a.status)}>{APPROVAL_LABEL[a.status] ?? a.status}</Badge>
                    </div>
                    {a.impact && <p className="tms-ai-impact">Tác động: {a.impact}</p>}
                    {a.status === 'cho_duyet' && canAttempt(can, 'approve').allowed && (
                      <div className="tms-ai-card-actions">
                        <button className="btn small" type="button" onClick={() => setDecide({ row: a, approve: true, note: '' })}>Phê duyệt</button>
                        <button className="btn small" type="button" onClick={() => setDecide({ row: a, approve: false, note: '' })}>Từ chối</button>
                      </div>
                    )}
                    {a.decided_at && (
                      <div className="tms-ai-muted">Quyết định {fmt(a.decided_at)}{a.decided_by ? ` bởi ${deciderLabel(deciderNames.get(a.decided_by), a.decided_by)}` : ''}{a.decision_note ? ` — ${a.decision_note}` : ''}</div>
                    )}
                  </article>
                ))}
              </div>
            )}
        </>
      )}

      {tab === 'nhat_ky' && (
        <>
          {perf.withMetrics > 0 && (
            <div className="tms-ai-perf" role="status" aria-label="Hiệu suất thực thi AI">
              <strong>Hiệu suất thực thi</strong>
              <span>{perf.withMetrics} nhiệm vụ có số liệu · tổng {perf.totalTokens.toLocaleString('vi-VN')} token · tổng {formatDurationMs(perf.totalDurationMs)} · trung bình {perf.avgDurationMs === null ? '—' : formatDurationMs(perf.avgDurationMs)}</span>
              <span className="tms-ai-muted">Chỉ tính số liệu Worker đã ghi nhận; không ước tính chi phí tiền.</span>
            </div>
          )}
          {activity.length === 0 ? <StateBox kind="empty" title="Chưa có hoạt động nào" detail="Thao tác của nhân viên AI được ghi lại ở đây để phục vụ giám sát." /> : (
            <ul className="tms-ai-log">
              {activity.map((x) => (
                <li key={String(x.id)} className={`tms-ai-log-item is-${x.level}`}>
                  <span className="tms-ai-log-dot" aria-hidden="true" />
                  <div>
                    <div>{x.message}</div>
                    <div className="tms-ai-muted">{agentName(x.agent_id)} · {fmt(x.created_at)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {/* ---- Hồ sơ nhân viên AI */}
      {selected && (
        <div className="tms-ai-modal-backdrop" role="presentation" onClick={() => setSelected(null)}>
          <div className="tms-ai-modal" role="dialog" aria-modal="true" aria-label={`Hồ sơ ${selected.name}`} onClick={(e) => e.stopPropagation()}>
            <header className="tms-ai-modal-head">
              <h2>{selected.name}</h2>
              <button className="tms-ai-modal-x" type="button" aria-label="Đóng" onClick={() => setSelected(null)}>×</button>
            </header>
            <dl className="tms-ai-dl">
              <dt>Mã định danh</dt><dd>{selected.code}</dd>
              <dt>Vai trò</dt><dd>{selected.role}</dd>
              <dt>Chuyên môn</dt><dd>{selected.expertise?.length ? selected.expertise.join(', ') : '—'}</dd>
              <dt>Mô tả</dt><dd>{selected.description || '—'}</dd>
              <dt>Năng lực (nghiệp vụ AI)</dt>
              <dd>
                {selected.capabilities?.length
                  ? <span className="tms-ai-chips">{selected.capabilities.map((c) => <span className="tms-ai-chip" key={c}>{c}</span>)}</span>
                  : selected.scope?.length ? selected.scope.join(', ') : '—'}
              </dd>
              <dt>Model AI</dt>
              <dd>
                {connection.error ? 'Chưa đọc được cấu hình kết nối AI của nhà xe.'
                  : connection.data?.connected ? `${connection.data.model ?? 'Đã kết nối'} (cấu hình chung của nhà xe)`
                  : connection.data ? 'Nhà xe chưa kết nối Gemini API Key riêng.' : 'Đang kiểm tra…'}
              </dd>
              <dt>Trạng thái</dt><dd><Badge tone={statusTone(selected.status)}>{AGENT_LABEL[selected.status] ?? selected.status}</Badge></dd>
              {selected.status === 'thu_hoi' && selected.revoked_reason && (
                <><dt>Lý do thu hồi</dt><dd>{selected.revoked_reason}</dd></>
              )}
            </dl>
            <h3 className="tms-ai-modal-sub">Nhật ký của nhân viên này</h3>
            {activity.filter((x) => x.agent_id === selected.id).slice(0, 10).map((x) => (
              <div key={String(x.id)} className="tms-ai-muted">{fmt(x.created_at)} · {x.message}</div>
            ))}
            {activity.filter((x) => x.agent_id === selected.id).length === 0 && <p className="tms-ai-muted">Chưa có hoạt động.</p>}
          </div>
        </div>
      )}

      {/* ---- Tạo nhân viên AI */}
      {createAgentForm && (
        <div className="tms-ai-modal-backdrop" role="presentation" onClick={() => (createAgentForm.saving ? undefined : setCreateAgentForm(null))}>
          <div className="tms-ai-modal" role="dialog" aria-modal="true" aria-label="Tạo nhân viên AI" onClick={(e) => e.stopPropagation()}>
            <header className="tms-ai-modal-head">
              <h2>Tạo nhân viên AI</h2>
              <button className="tms-ai-modal-x" type="button" aria-label="Đóng" onClick={() => setCreateAgentForm(null)} disabled={createAgentForm.saving}>×</button>
            </header>
            <p className="tms-ai-muted">
              Nhân viên AI mới ở trạng thái <strong>bản nháp</strong>. Nghiệp vụ lấy theo vị trí đã chọn;
              bạn chỉ tạo được khi có đủ quyền của các nghiệp vụ đó (backend kiểm lại khi lưu).
            </p>
            <form
              onSubmit={(e) => { e.preventDefault(); void submitCreateAgent(); }}
              style={{ display: 'grid', gap: 10 }}
            >
              <label>
                Mã nhân viên AI
                <input
                  aria-label="Mã nhân viên AI"
                  value={createAgentForm.code}
                  onChange={(e) => setCreateAgentForm({ ...createAgentForm, code: e.target.value, error: null })}
                  placeholder="dieu_hanh_a1"
                  maxLength={60}
                  disabled={createAgentForm.saving}
                />
              </label>
              <label>
                Tên hiển thị
                <input
                  aria-label="Tên nhân viên AI"
                  value={createAgentForm.name}
                  onChange={(e) => setCreateAgentForm({ ...createAgentForm, name: e.target.value, error: null })}
                  placeholder="Điều hành A1"
                  maxLength={120}
                  disabled={createAgentForm.saving}
                />
              </label>
              <label>
                Vị trí nghiệp vụ
                <select
                  aria-label="Vị trí nghiệp vụ"
                  value={createAgentForm.template}
                  onChange={(e) => setCreateAgentForm({ ...createAgentForm, template: e.target.value, error: null })}
                  disabled={createAgentForm.saving}
                >
                  <option value="">Chọn vị trí…</option>
                  {roleTemplates.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
                </select>
              </label>
              <label>
                Mô tả (không bắt buộc)
                <input
                  aria-label="Mô tả nhân viên AI"
                  value={createAgentForm.description}
                  onChange={(e) => setCreateAgentForm({ ...createAgentForm, description: e.target.value })}
                  placeholder="Phụ trách lịch chạy và điều phối xe"
                  maxLength={500}
                  disabled={createAgentForm.saving}
                />
              </label>
              {createAgentForm.error && <p className="tms-ai-cell-error" role="alert">{createAgentForm.error}</p>}
              <div className="tms-ai-row-actions" style={{ justifyContent: 'flex-end' }}>
                <button className="btn small" type="button" onClick={() => setCreateAgentForm(null)} disabled={createAgentForm.saving}>Hủy</button>
                <button className="btn primary small" type="submit" disabled={createAgentForm.saving}>{createAgentForm.saving ? 'Đang tạo…' : 'Tạo nhân viên AI'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ---- Nghiệp vụ nhân viên AI */}
      {capEdit && (
        <div className="tms-ai-modal-backdrop" role="presentation" onClick={() => (capEdit.saving ? undefined : setCapEdit(null))}>
          <div className="tms-ai-modal" role="dialog" aria-modal="true" aria-label={`Nghiệp vụ của ${capEdit.agent.name}`} onClick={(e) => e.stopPropagation()}>
            <header className="tms-ai-modal-head">
              <h2>Nghiệp vụ: {capEdit.agent.name}</h2>
              <button className="tms-ai-modal-x" type="button" aria-label="Đóng" onClick={() => setCapEdit(null)} disabled={capEdit.saving}>×</button>
            </header>
            <p className="tms-ai-muted">
              Chỉ chọn được nghiệp vụ thuộc vị trí <strong>{capEdit.agent.template_code ?? '—'}</strong> và bạn phải có đúng quyền tương ứng.
              Máy chủ kiểm lại toàn bộ khi lưu và ghi nhật ký; nghiệp vụ không cấp thì nhân viên AI không làm được.
            </p>
            {capEdit.loading && <p className="tms-ai-muted">Đang tải danh mục nghiệp vụ…</p>}
            {capEdit.error && <StateBox kind="error" title="Không cập nhật được nghiệp vụ" detail={capEdit.error} />}
            {!capEdit.loading && !capEdit.error && capEdit.options.length === 0 && (
              <p className="tms-ai-muted">Vị trí này không có nghiệp vụ nào để cấp.</p>
            )}
            {capEdit.options.map((o) => (
              <label key={o.code} className="tms-ai-cap-option" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 0', opacity: o.allowed ? 1 : 0.55 }}>
                <input
                  type="checkbox"
                  checked={capEdit.selected.includes(o.code)}
                  disabled={!o.allowed || capEdit.saving}
                  onChange={() => toggleCapability(o.code)}
                  aria-label={`Nghiệp vụ ${o.code}`}
                />
                <span>
                  <strong>{o.name}</strong> <span className="tms-ai-card-code">{o.code}</span>
                  {o.readOnly && <> · <span className="tms-ai-muted">chỉ đọc</span></>}
                  {o.description && <div className="tms-ai-muted">{o.description}</div>}
                  {!o.allowed && <div className="tms-ai-cell-note">{o.reason}</div>}
                </span>
              </label>
            ))}
            <div className="tms-ai-row-actions" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button className="btn small" type="button" onClick={() => setCapEdit(null)} disabled={capEdit.saving}>Hủy</button>
              <button
                className="btn primary small"
                type="button"
                onClick={() => void saveCapabilities()}
                disabled={capEdit.saving || capEdit.loading || !!capEdit.error || !capabilitiesChanged(capEdit.selected, capEdit.agent.capabilities ?? [])}
              >
                {capEdit.saving ? 'Đang lưu…' : 'Lưu nghiệp vụ'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---- Giao nhiệm vụ */}
      {assign && (
        <div className="tms-ai-modal-backdrop" role="presentation" onClick={() => setAssign(null)}>
          <form className="tms-ai-modal" role="dialog" aria-modal="true" aria-label="Giao nhiệm vụ" onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); void submitAssign(); }}>
            <header className="tms-ai-modal-head">
              <h2>Giao nhiệm vụ cho {assign.agent.name}</h2>
              <button className="tms-ai-modal-x" type="button" aria-label="Đóng" onClick={() => setAssign(null)}>×</button>
            </header>
            <label className="tms-ai-field">
              <span>Nội dung nhiệm vụ</span>
              <textarea rows={3} required value={assign.title} onChange={(e) => setAssign({ ...assign, title: e.target.value })}
                placeholder="Ví dụ: rà soát lịch chạy ngày mai và báo chuyến thiếu lái xe" />
            </label>
            <p className="tms-ai-hint">Nhiệm vụ chỉ được thực hiện trong phạm vi đã cấp cho nhân viên này. Hành động nhạy cảm sẽ chuyển sang chờ phê duyệt.</p>
            <div className="tms-ai-modal-actions">
              <button className="btn" type="button" onClick={() => setAssign(null)}>Hủy</button>
              <button className="btn primary" type="submit" disabled={busy || !assign.title.trim()}>{busy ? 'Đang gửi…' : 'Giao nhiệm vụ'}</button>
            </div>
          </form>
        </div>
      )}

      {/* ---- Phê duyệt / từ chối */}
      {decide && (
        <div className="tms-ai-modal-backdrop" role="presentation" onClick={() => setDecide(null)}>
          <form className="tms-ai-modal" role="dialog" aria-modal="true" aria-label={decide.approve ? 'Phê duyệt' : 'Từ chối'} onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); void submitDecide(); }}>
            <header className="tms-ai-modal-head">
              <h2>{decide.approve ? 'Phê duyệt hành động' : 'Từ chối hành động'}</h2>
              <button className="tms-ai-modal-x" type="button" aria-label="Đóng" onClick={() => setDecide(null)}>×</button>
            </header>
            <p><strong>{decide.row.action}</strong></p>
            {decide.row.impact && <p className="tms-ai-impact">Tác động: {decide.row.impact}</p>}
            <label className="tms-ai-field">
              <span>Ghi chú (không bắt buộc)</span>
              <textarea rows={2} value={decide.note} onChange={(e) => setDecide({ ...decide, note: e.target.value })} />
            </label>
            <div className="tms-ai-modal-actions">
              <button className="btn" type="button" onClick={() => setDecide(null)}>Hủy</button>
              <button className={`btn ${decide.approve ? 'primary' : ''}`} type="submit" disabled={busy}>{busy ? 'Đang gửi…' : decide.approve ? 'Phê duyệt' : 'Từ chối'}</button>
            </div>
          </form>
        </div>
      )}

      {/* ---- Thu hồi quyền nhân viên AI */}
      {revoke && (
        <div className="tms-ai-modal-backdrop" role="presentation" onClick={() => setRevoke(null)}>
          <form className="tms-ai-modal" role="dialog" aria-modal="true" aria-label="Thu hồi quyền nhân viên AI" onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); void submitRevoke(); }}>
            <header className="tms-ai-modal-head">
              <h2>Thu hồi quyền {revoke.agent.name}</h2>
              <button className="tms-ai-modal-x" type="button" aria-label="Đóng" onClick={() => setRevoke(null)}>×</button>
            </header>
            <p className="tms-ai-impact">Tác động: dừng ngay nhân viên AI này, xóa toàn bộ nghiệp vụ đã cấp và hủy mọi nhiệm vụ đang chạy. Lịch sử được giữ lại để giám sát. Có thể khôi phục sau (về trạng thái tạm dừng).</p>
            <label className="tms-ai-field">
              <span>Lý do thu hồi (bắt buộc, ít nhất 3 ký tự)</span>
              <textarea rows={2} required minLength={3} value={revoke.reason} onChange={(e) => setRevoke({ ...revoke, reason: e.target.value })}
                placeholder="Ví dụ: không còn phù hợp nghiệp vụ quý IV" />
            </label>
            <div className="tms-ai-modal-actions">
              <button className="btn" type="button" onClick={() => setRevoke(null)}>Hủy</button>
              <button className="btn" type="submit" disabled={busy || revoke.reason.trim().length < 3}>{busy ? 'Đang gửi…' : 'Thu hồi quyền'}</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
