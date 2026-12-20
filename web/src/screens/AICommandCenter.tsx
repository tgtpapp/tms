import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '../lib/toast';
import type { Permissions } from '../lib/permissions';
import {
  assignTask, cancelTask, decideApproval, realDeps, runTask, setAgentStatus,
  type AiActivity, type AiAgent, type AiApproval, type AiTask, type ApprovalStatus, type BackendProbe,
} from '../lib/aiWorkforce';
import { canAttempt, capabilitiesFrom, runWorkforceLoad, summarizeProbes } from '../lib/aiWorkforceLogic';
import { formatDurationMs, summarizeTaskMetrics } from '../lib/aiMetrics';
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
  // Backward compatibility: earlier Worker results stored the exact model in provider.
  const provider = typeof row.provider === 'string' ? row.provider.trim() : '';
  return provider.startsWith('gemini:') ? provider.slice('gemini:'.length) || null : null;
}

function taskResultText(result: unknown): string | null {
  if (typeof result === 'string') return result.trim() || null;
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const value = (result as Record<string, unknown>).reply;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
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

function NotReadyView({ probes }: { probes: BackendProbe[] }) {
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
            ? 'Một hoặc nhiều mục chưa thể xác minh từ catalog máy chủ. Điều này chưa chứng minh bảng hoặc RPC bị thiếu hay tài khoản thiếu quyền. Kiểm tra cấu hình PostgREST và thử lại; hệ thống không hiển thị dữ liệu mẫu.'
            : 'Trang này không hiển thị dữ liệu mẫu. Khi migration và các hàm RPC của Phase 02.4 được triển khai, danh sách nhân viên AI, nhiệm vụ, nhật ký và hàng đợi phê duyệt sẽ tự xuất hiện ở đây — không cần sửa giao diện.'}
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
  const [activity, setActivity] = useState<AiActivity[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [approvalFilter, setApprovalFilter] = useState<ApprovalStatus | 'all'>('cho_duyet');
  const [selected, setSelected] = useState<AiAgent | null>(null);
  const [assign, setAssign] = useState<{ agent: AiAgent; title: string } | null>(null);
  const [decide, setDecide] = useState<{ row: AiApproval; approve: boolean; note: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Quyền thao tác của CHÍNH tài khoản này — tách hẳn khỏi tình trạng backend.
  // Người chỉ có quyền xem vẫn thấy trạng thái backend bình thường, chỉ không bấm được nút.
  const can = useMemo(() => capabilitiesFrom((code) => !!perms?.hasAnywhere(code)), [perms]);

  // ---- Dò backend, rồi nạp dữ liệu nếu có.
  // Toàn bộ nhánh lỗi (mạng, quyền, thiếu bảng/RPC, máy chủ lỗi) đã được xử lý trong
  // runWorkforceLoad(); hàm đó KHÔNG BAO GIỜ ném ra nên `void load()` không tạo Promise
  // rejection nào. Chỗ này vẫn bọc try/catch lần cuối để một lỗi bất ngờ của React/hạ tầng
  // không làm trắng màn hình.
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const r = await runWorkforceLoad(realDeps, approvalFilter);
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
      setReady(false);
      setError(e instanceof Error ? e.message : 'Không tải được AI Workforce.');
      setErrorCode('unknown');
    } finally {
      setProbing(false);
      setLoading(false);
    }
  }, [approvalFilter]);

  useEffect(() => { void load(); }, [load]);

  // ---- Thao tác
  // `ai_agent_set_status` (02.4) CHỈ nhận 'hoat_dong' | 'tam_dung'. Không được suy ra
  // "khác hoat_dong ⇒ kích hoạt": agent ở 'nhap' hoặc 'thu_hoi' (02.7 thêm 'thu_hoi' bằng
  // `ai_agent_revoke`) sẽ bị gọi sai trạng thái — vô hiệu việc thu hồi quyền. Ở đây chỉ
  // đảo giữa hai trạng thái hợp lệ; trạng thái khác thì báo rõ, không gọi RPC.
  async function toggleAgent(a: AiAgent) {
    if (a.status !== 'hoat_dong' && a.status !== 'tam_dung' && a.status !== 'nhap') {
      return toast('error', a.status === 'thu_hoi'
        ? 'Nhân viên AI đã bị thu hồi quyền; cần khôi phục bằng nghiệp vụ thu hồi/khôi phục.'
        : 'Trạng thái nhân viên AI không hỗ trợ kích hoạt.');
    }
    const next = a.status === 'hoat_dong' ? 'tam_dung' : 'hoat_dong';
    setBusy(true);
    const r = await setAgentStatus(a.id, next);
    setBusy(false);
    if (!r.ok) return toast('error', r.message);
    toast('ok', next === 'tam_dung' ? `Đã tạm dừng ${a.name}` : `Đã kích hoạt ${a.name}`);
    void load(true);
  }

  async function submitAssign() {
    if (!assign) return;
    setBusy(true);
    // Không truyền toàn bộ scope của agent: mặc định Worker chỉ nhận nghiệp vụ đọc.
    // Nghiệp vụ ghi chỉ được yêu cầu rõ ràng và sẽ tạo hàng chờ phê duyệt.
    const assigned = await assignTask(assign.agent.id, assign.title);
    if (!assigned.ok) {
      setBusy(false);
      return toast('error', assigned.message);
    }
    const agentName = assign.agent.name;
    setAssign(null);
    const executed = await runTask(assigned.data.id);
    setBusy(false);
    if (!executed.ok) {
      toast('error', `Đã giao cho ${agentName}, nhưng Worker chưa hoàn tất: ${executed.message}`);
    } else if (executed.data.approval_id) {
      toast('ok', 'AI đã lập đề xuất. Đề xuất đang chờ người có thẩm quyền xem xét.');
    } else {
      toast('ok', `AI đã hoàn tất nhiệm vụ cho ${agentName}`);
    }
    void load(true);
  }

  async function executeTask(t: AiTask) {
    setBusy(true);
    const r = await runTask(t.id);
    setBusy(false);
    if (!r.ok) return toast('error', r.message);
    toast('ok', r.data.approval_id
      ? 'AI đã lập đề xuất, đang chờ người có thẩm quyền xem xét.'
      : 'AI đã hoàn tất nhiệm vụ.');
    void load(true);
  }

  async function submitDecide() {
    if (!decide) return;
    setBusy(true);
    const r = await decideApproval(decide.row.id, decide.approve, decide.note.trim() || undefined);
    setBusy(false);
    if (!r.ok) return toast('error', r.message);
    toast('ok', decide.approve ? 'Đã phê duyệt' : 'Đã từ chối');
    setDecide(null);
    void load(true);
  }

  async function stopTask(t: AiTask) {
    setBusy(true);
    const r = await cancelTask(t.id, 'Người vận hành dừng');
    setBusy(false);
    if (!r.ok) return toast('error', r.message);
    toast('ok', 'Đã dừng nhiệm vụ');
    void load(true);
  }

  // ---- Lọc tại chỗ (dữ liệu đã nạp theo trang 200 dòng)
  const agentName = useCallback((id: string | null) => agents.find((a) => a.id === id)?.name ?? '—', [agents]);

  const shownAgents = useMemo(() => {
    const s = search.trim().toLowerCase();
    return agents.filter((a) => !s || `${a.name} ${a.code} ${a.role}`.toLowerCase().includes(s));
  }, [agents, search]);

  const shownTasks = useMemo(() => (agentFilter ? tasks.filter((t) => t.agent_id === agentFilter) : tasks), [tasks, agentFilter]);
  const pendingCount = approvals.filter((a) => a.status === 'cho_duyet').length;
  // Hiệu suất thực thi: tổng hợp từ result.metrics do Worker ghi (chỉ cộng dữ liệu thật).
  const perf = useMemo(() => summarizeTaskMetrics(tasks), [tasks]);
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

  if (probing) {
    return <section className="tms-ai-center">{independentTabs.length > 0 && <div className="tms-ai-tabs" role="tablist" aria-label="Phân hệ AI">{independentTabs.map(tabButton)}</div>}{independentPanel ?? <StateBox kind="loading" title="Đang kiểm tra máy chủ AI Workforce…" />}</section>;
  }

  if (!ready) {
    return <section className="tms-ai-center">{!independentPanel && <NotReadyView probes={probes} />}{independentTabs.length > 0 && <div className="tms-ai-tabs" role="tablist" aria-label="Phân hệ AI">{independentTabs.map(tabButton)}</div>}{independentPanel}</section>;
  }

  return (
    <section className="tms-ai-center">
      <header className="tms-ai-hero tms-ai-hero-compact">
        <div className="tms-ai-hero-copy">
          <span className="tms-ai-eyebrow"><span aria-hidden="true">TMS</span> TMS INTELLIGENCE</span>
          <h1>AI Command Center</h1>
          <p>Quản lý, giám sát và điều phối đội ngũ nhân viên AI.</p>
          <div className="tms-ai-state"><span className="tms-ai-state-dot tms-ai-state-dot-ok" /> Đã kết nối máy chủ</div>
        </div>
      </header>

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
                      {a.description && <p className="tms-ai-card-desc">{a.description}</p>}
                      <div className="tms-ai-card-actions">
                        <button className="btn small" type="button" onClick={() => setSelected(a)}>Hồ sơ</button>
                        {canAttempt(can, 'assign').allowed && a.status === 'hoat_dong' && <button className="btn small" type="button" onClick={() => setAssign({ agent: a, title: '' })} title={canAttempt(can, 'assign').reason}>Giao việc</button>}
                        {canAttempt(can, 'manage').allowed && (a.status === 'hoat_dong' || a.status === 'tam_dung' || a.status === 'nhap') && <button className="btn small" type="button" disabled={busy} onClick={() => void toggleAgent(a)} title={a.status === 'nhap' ? 'Kích hoạt nhân viên AI với các quyền chỉ đọc đã được cấp' : canAttempt(can, 'manage').reason}>
                          {a.status === 'hoat_dong' ? 'Tạm dừng' : a.status === 'nhap' ? 'Kích hoạt chỉ đọc' : 'Kích hoạt'}
                        </button>}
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
                  <thead><tr><th>Nhiệm vụ</th><th>Nhân viên AI</th><th>Model thực thi</th><th>Kết quả</th><th>Trạng thái</th><th>Tiến độ</th><th>Bắt đầu</th><th /></tr></thead>
                  <tbody>
                    {shownTasks.map((t) => (
                      <tr key={t.id}>
                        <td><strong>{t.title}</strong>{t.error && <div className="tms-ai-cell-error">{t.error}</div>}</td>
                        <td>{agentName(t.agent_id)}</td>
                        <td>{taskActiveModel(t.result) ?? <span className="tms-ai-muted">Chưa có dữ liệu model</span>}</td>
                        <td>{taskResultText(t.result) ? (
                          <details className="tms-ai-result-details">
                            <summary>Xem kết quả</summary>
                            <p className="tms-ai-result-text">{taskResultText(t.result)}</p>
                          </details>
                        ) : <span className="tms-ai-muted">Chưa có kết quả</span>}</td>
                        <td><Badge tone={statusTone(t.status)}>{TASK_LABEL[t.status] ?? t.status}</Badge></td>
                        <td>{typeof t.progress === 'number' ? `${Math.round(t.progress)}%` : '—'}</td>
                        <td className="tms-ai-cell-time">{fmt(t.created_at)}</td>
                        <td>
                          {t.status === 'cho_giao' && (!t.retry_after || new Date(t.retry_after).getTime() <= Date.now()) && canAttempt(can, 'assign').allowed && (
                            <button className="btn small" type="button" disabled={busy} onClick={() => void executeTask(t)}>Chạy</button>
                          )}
                          {(t.status === 'dang_chay' || t.status === 'cho_giao') && canAttempt(can, 'assign').allowed && (
                            <button className="btn small" type="button" disabled={busy} onClick={() => void stopTask(t)}>Dừng</button>
                          )}
                        </td>
                      </tr>
                    ))}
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
                      <div className="tms-ai-muted">Quyết định {fmt(a.decided_at)}{a.decided_by ? ` bởi ${a.decided_by}` : ''}{a.decision_note ? ` — ${a.decision_note}` : ''}</div>
                    )}
                  </article>
                ))}
              </div>
            )}
        </>
      )}

      {tab === 'nhat_ky' && (
        activity.length === 0 ? <StateBox kind="empty" title="Chưa có hoạt động nào" detail="Thao tác của nhân viên AI được ghi lại ở đây để phục vụ giám sát." />
          : (
            <>
              {perf.withMetrics > 0 && (
                <div className="tms-ai-perf" role="status" aria-label="Hiệu suất thực thi AI">
                  <strong>Hiệu suất thực thi</strong>
                  <span>
                    {perf.withMetrics} nhiệm vụ có số liệu · tổng {perf.totalTokens.toLocaleString('vi-VN')} token ·
                    tổng {formatDurationMs(perf.totalDurationMs)} · trung bình {perf.avgDurationMs === null ? '—' : formatDurationMs(perf.avgDurationMs)}
                  </span>
                  <span className="tms-ai-muted">Chỉ tính nhiệm vụ Worker đã ghi số liệu (đo được); hệ thống chưa ước tính chi phí tiền.</span>
                </div>
              )}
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
            </>
          )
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
              <dt>Phạm vi được giao</dt><dd>{selected.scope?.length ? selected.scope.join(', ') : '—'}</dd>
              <dt>Trạng thái</dt><dd><Badge tone={statusTone(selected.status)}>{AGENT_LABEL[selected.status] ?? selected.status}</Badge></dd>
            </dl>
            <h3 className="tms-ai-modal-sub">Nhật ký của nhân viên này</h3>
            {activity.filter((x) => x.agent_id === selected.id).slice(0, 10).map((x) => (
              <div key={String(x.id)} className="tms-ai-muted">{fmt(x.created_at)} · {x.message}</div>
            ))}
            {activity.filter((x) => x.agent_id === selected.id).length === 0 && <p className="tms-ai-muted">Chưa có hoạt động.</p>}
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
    </section>
  );
}
