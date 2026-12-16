import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAiDraft } from '../lib/aiDraft';
import { useToast } from '../lib/toast';
import {
  cancelCollaborationRun, createCollaborationRun, getCollaborationRun, listCollaborationRuns, runTask,
  type AiAgent, type CollaborationRun, type CollaborationRunSummary, type CollaborationTaskInput,
} from '../lib/aiWorkforce';
import { getNextCollaborationWave, validCollaborationDraft, type CollaborationDraft } from '../lib/aiCollaborationLogic';

const RUN_LABEL: Record<string, string> = {
  queued: 'Chờ chạy', running: 'Đang chạy', waiting_approval: 'Chờ phê duyệt',
  succeeded: 'Hoàn tất', partial: 'Hoàn tất một phần', failed: 'Thất bại', cancelled: 'Đã hủy',
};
const TASK_LABEL: Record<string, string> = {
  queued: 'Chờ chạy', claimed: 'Đã nhận', running: 'Đang chạy', waiting_approval: 'Chờ duyệt',
  succeeded: 'Hoàn tất', failed: 'Thất bại', cancelled: 'Đã hủy',
};
const terminal = (status: string) => ['succeeded', 'partial', 'failed', 'cancelled'].includes(status);
const fmt = (iso?: string | null) => iso ? new Date(iso).toLocaleString('vi-VN') : '—';

function ToneBadge({ status, children }: { status: string; children: React.ReactNode }) {
  const tone = status === 'succeeded' ? 'ok'
    : status === 'failed' || status === 'partial' ? 'bad'
      : status === 'cancelled' ? 'muted' : 'warn';
  return <span className={`tms-ai-badge tms-ai-badge-${tone}`}>{children}</span>;
}

type DraftTask = CollaborationTaskInput;
type RunDraft = CollaborationDraft;
const newKey = (): string => globalThis.crypto?.randomUUID?.() ?? `tms-collab-${Date.now()}-${Math.random()}`;

export function AICollaborationPanel({ agents, canAssign, tenantId }: { agents: AiAgent[]; canAssign: boolean; tenantId?: string | null }) {
  const toast = useToast();
  const activeAgents = useMemo(() => agents.filter((agent) => agent.status === 'hoat_dong'), [agents]);
  const [runs, setRuns] = useState<CollaborationRunSummary[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CollaborationRun | null>(null);
  const [goal, setGoal] = useState('');
  const [maxParallel, setMaxParallel] = useState(2);
  const [deadline, setDeadline] = useState('');
  const [requestKey, setRequestKey] = useState(newKey);
  const initialized = useRef(false);
  const draft = useAiDraft<RunDraft>('collaboration', 'new', tenantId, validCollaborationDraft);
  const [draftTasks, setDraftTasks] = useState<DraftTask[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestGeneration = useRef(0);
  useEffect(() => { requestGeneration.current++; setRuns([]); setSelectedRunId(null); setDetail(null); setError(null); setBusy(false); setLoadingRuns(false); setLoadingDetail(false); }, [tenantId, draft.owner]);

  useEffect(() => {
    if (!draft.ready) {
      if (initialized.current) { setGoal(''); setDraftTasks([]); setDeadline(''); setRequestKey(newKey()); setSelectedRunId(null); setDetail(null); setRuns([]); }
      initialized.current = false; return;
    }
    if (initialized.current) return;
    initialized.current = true;
    if (draft.restored) {
      setGoal(draft.restored.goal); setDraftTasks(draft.restored.tasks); setMaxParallel(draft.restored.maxParallel); setDeadline(draft.restored.deadline); setRequestKey(draft.restored.key);
    } else if (activeAgents.length) setDraftTasks([{ key: 'task_1', agent_id: activeAgents[0].id, title: '', depends_on: [] }]);
  }, [draft.ready, draft.restored, activeAgents]);
  useEffect(() => { if (draft.ready && (goal.trim() || draftTasks.some((t) => t.title.trim()))) draft.save({ goal, tasks: draftTasks, maxParallel, deadline, key: requestKey }); }, [goal, draftTasks, maxParallel, deadline, requestKey, draft.ready, draft.save]);
  // Seed 1 bước trống CHỈ cho nháp mới: khi khôi phục nháp, init effect ở trên đã đặt lại
  // danh sách — nếu seed cũng chạy trong cùng commit (agents + draft.ready tới một lượt),
  // state cũ `draftTasks = []` khiến seed ghi đè nháp đã khôi phục (E2E thấy 1 thay vì 3).
  useEffect(() => { if (draft.ready && initialized.current && !draft.restored && draftTasks.length === 0 && activeAgents.length) setDraftTasks([{ key: 'task_1', agent_id: activeAgents[0].id, title: '', depends_on: [] }]); }, [draft.ready, draft.restored, draftTasks.length, activeAgents]);

  const loadRuns = useCallback(async () => {
    const generation = requestGeneration.current;
    setLoadingRuns(true);
    const result = await listCollaborationRuns();
    if (generation !== requestGeneration.current) return;
    setLoadingRuns(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(null);
    setRuns(result.data);
    if (!selectedRunId && result.data[0]) setSelectedRunId(result.data[0].id);
  }, [selectedRunId]);

  const loadDetail = useCallback(async (runId: string) => {
    const generation = requestGeneration.current;
    setLoadingDetail(true);
    const result = await getCollaborationRun(runId);
    if (generation !== requestGeneration.current) return null;
    setLoadingDetail(false);
    if (!result.ok) {
      setError(result.message);
      setDetail(null);
      return null;
    }
    setError(null);
    setDetail(result.data);
    return result.data;
  }, []);

  useEffect(() => { if (draft.ready) void loadRuns(); }, [loadRuns, draft.ready]);
  useEffect(() => {
    if (selectedRunId && draft.ready) void loadDetail(selectedRunId);
    else setDetail(null);
  }, [selectedRunId, loadDetail, draft.ready]);

  function discardDraft() {
    if (busy || !window.confirm('Bỏ nháp quy trình này? Nội dung chưa gửi sẽ bị xóa.')) return;
    draft.clear(); setGoal(''); setMaxParallel(2); setDeadline(''); setRequestKey(newKey());
    setDraftTasks([{ key: 'task_1', agent_id: activeAgents[0]?.id ?? '', title: '', depends_on: [] }]);
  }

  function updateDraft(index: number, patch: Partial<DraftTask>) {
    setRequestKey(newKey());
    setDraftTasks((current) => current.map((task, i) => i === index ? { ...task, ...patch } : task));
  }

  function addDraftTask() {
    if (draftTasks.length >= 32 || activeAgents.length === 0) return;
    setRequestKey(newKey());
    const previous = draftTasks[draftTasks.length - 1];
    const nextIndex = draftTasks.length + 1;
    setDraftTasks((current) => [...current, {
      key: `task_${nextIndex}`,
      agent_id: activeAgents[0].id,
      title: '',
      // Mặc định nối thành chuỗi; người vận hành có thể bỏ dependency để chạy song song.
      depends_on: previous ? [previous.key] : [],
    }]);
  }

  async function submitCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!canAssign) return toast('error', 'Tài khoản chưa có quyền giao nhiệm vụ AI.');
    if (draftTasks.some((task) => !task.agent_id || !task.title.trim())) {
      return toast('error', 'Mỗi bước cần chọn nhân viên AI và nhập nội dung.');
    }
    setBusy(true);
    const result = await createCollaborationRun(goal, draftTasks, requestKey, maxParallel, deadline ? new Date(deadline).toISOString() : null);
    setBusy(false);
    if (!result.ok) return toast('error', result.message);
    toast('ok', result.data.existing ? 'Đã nhận lại quy trình theo khóa idempotency.' : 'Đã tạo quy trình phối hợp AI.');
    setSelectedRunId(result.data.run_id);
    draft.clear(); setRequestKey(newKey()); setDeadline('');
    setGoal('');
    setDraftTasks([{ key: 'task_1', agent_id: activeAgents[0]?.id ?? '', title: '', depends_on: [] }]);
    void loadRuns();
  }

  async function executeReadyTasks() {
    if (!detail || !detail.can_execute || !canAssign || busy) return;
    const generation = requestGeneration.current;
    setBusy(true);
    let rounds = 0;
    let failureMessage = '';
    while (rounds < 32 && generation === requestGeneration.current) {
      const current = await getCollaborationRun(detail.id);
      if (generation !== requestGeneration.current) return;
      if (!current.ok) {
        failureMessage = current.message;
        break;
      }
      setDetail(current.data);
      if (terminal(current.data.status)) break;
      const wave = getNextCollaborationWave(current.data.tasks, current.data.max_parallel_tasks);
      if (wave.length === 0) break;
      const results = await Promise.all(wave.map((task) => runTask(task.task_id)));
      if (generation !== requestGeneration.current) return;
      const failed = results.find((result) => !result.ok);
      rounds += 1;
      if (failed && !failed.ok) {
        failureMessage = failed.message;
        break;
      }
    }
    const refreshed = await getCollaborationRun(detail.id);
    if (generation !== requestGeneration.current) return;
    if (refreshed.ok) setDetail(refreshed.data);
    await loadRuns();
    setBusy(false);
    if (failureMessage) toast('error', failureMessage);
    else toast('ok', 'Đã xử lý các bước sẵn sàng. Bước chờ duyệt hoặc chờ retry vẫn được giữ nguyên.');
  }

  async function cancelRun() {
    if (!detail || !canAssign || busy || terminal(detail.status)) return;
    setBusy(true);
    const result = await cancelCollaborationRun(detail.id, 'Người vận hành hủy quy trình phối hợp');
    setBusy(false);
    if (!result.ok) return toast('error', result.message);
    toast('ok', 'Đã gửi yêu cầu hủy quy trình phối hợp.');
    await loadDetail(detail.id);
    await loadRuns();
  }

  const agentName = (id: string) => agents.find((agent) => agent.id === id)?.name ?? 'Nhân viên AI';

  return (
    <div className="tms-ai-collab">
      <section className="tms-ai-section">
        <div className="tms-ai-section-heading">
          <div><span className="tms-ai-kicker">PHASE 02.8 · MULTI-AGENT</span><h2>Tạo quy trình phối hợp</h2></div>
          <span className="tms-ai-tag">DAG · HUMAN APPROVAL</span>
        </div>
        {!canAssign && <p className="tms-ai-hint">Bạn có thể xem các quy trình trong nhà xe, nhưng cần quyền giao nhiệm vụ AI để tạo, chạy hoặc hủy.</p>}
        {activeAgents.length === 0 ? (
          <div className="tms-ai-statebox tms-ai-statebox-not_ready"><span className="tms-ai-statebox-icon">🧩</span><div><strong>Chưa có nhân viên AI hoạt động</strong><p>Kích hoạt ít nhất một nhân viên AI trước khi tạo quy trình phối hợp.</p></div></div>
        ) : (
          <form className="tms-ai-collab-builder" onSubmit={(event) => void submitCreate(event)}>
            <label className="tms-ai-field">
              <span>Mục tiêu tổng thể</span>
              <textarea rows={2} required maxLength={2000} disabled={!draft.ready} value={goal} onChange={(event) => { setRequestKey(newKey()); setGoal(event.target.value); }} placeholder="Ví dụ: phân tích tình hình vận hành ngày mai và đề xuất phương án điều phối." />
            </label>
            <div className="tms-ai-collab-drafts">
              {draftTasks.map((task, index) => (
                <article className="tms-ai-collab-draft" key={task.key}>
                  <div className="tms-ai-collab-draft-head"><strong>Bước {index + 1}</strong><code>{task.key}</code></div>
                  <label className="tms-ai-field">
                    <span>Nhân viên AI</span>
                    <select disabled={!draft.ready} value={task.agent_id} onChange={(event) => updateDraft(index, { agent_id: event.target.value })}>
                      {activeAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name} · {agent.role}</option>)}
                    </select>
                  </label>
                  <label className="tms-ai-field">
                    <span>Nội dung nhiệm vụ</span>
                    <textarea rows={2} required maxLength={2000} disabled={!draft.ready} value={task.title} onChange={(event) => updateDraft(index, { title: event.target.value })} placeholder="Mô tả rõ đầu việc và kết quả cần bàn giao." />
                  </label>
                  {index > 0 && (
                    <label className="tms-ai-field">
                      <span>Chỉ chạy sau khi hoàn tất</span>
                      <select multiple size={Math.min(4, index)} disabled={!draft.ready} value={task.depends_on ?? []}
                        onChange={(event) => updateDraft(index, { depends_on: Array.from(event.currentTarget.selectedOptions).map((option) => option.value) })}>
                        {draftTasks.slice(0, index).map((parent) => <option key={parent.key} value={parent.key}>{parent.key} · {parent.title || 'Chưa đặt tên'}</option>)}
                      </select>
                    </label>
                  )}
                </article>
              ))}
            </div>
            <div className="tms-ai-collab-form-footer">
              <label className="tms-ai-field">
                <span>Số Agent chạy đồng thời</span>
                <select disabled={!draft.ready} value={maxParallel} onChange={(event) => { setRequestKey(newKey()); setMaxParallel(Number(event.target.value)); }}>
                  {Array.from({ length: 8 }, (_, index) => index + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <label className="tms-ai-field"><span>Hạn chót (tối đa 24 giờ)</span><input type="datetime-local" disabled={!draft.ready} value={deadline} onChange={(event) => { setRequestKey(newKey()); setDeadline(event.target.value); }} /></label>
              <div className="tms-ai-card-actions">
                <button className="btn small" type="button" onClick={addDraftTask} disabled={!draft.ready || draftTasks.length >= 32 || busy}>+ Thêm bước</button>
                <button className="btn small" type="button" onClick={discardDraft} disabled={!draft.ready || busy || (!goal.trim() && !draftTasks.some((task) => task.title.trim()))}>Bỏ nháp</button>
                <button className="btn primary" type="submit" disabled={!draft.ready || busy || !canAssign || !goal.trim() || draftTasks.length === 0}>{busy ? 'Đang xử lý…' : 'Tạo quy trình'}</button>
              </div>
            </div>
            <p className="tms-ai-hint">Mặc định không cấp thêm scope ghi dữ liệu. Mọi dependency phải hoàn tất và mọi đề xuất nhạy cảm phải được con người phê duyệt trước khi bước sau được chạy.</p>
          </form>
        )}
      </section>

      <div className="tms-ai-collab-grid">
        <section className="tms-ai-section">
          <div className="tms-ai-section-heading">
            <div><span className="tms-ai-kicker">RUNS</span><h2>Quy trình gần đây</h2></div>
            <button className="btn small" type="button" onClick={() => void loadRuns()} disabled={loadingRuns}>{loadingRuns ? 'Đang tải…' : '↻ Làm mới'}</button>
          </div>
          {error && <div className="tms-ai-cell-error" role="alert">{error}</div>}
          {loadingRuns ? <div className="tms-ai-muted">Đang tải quy trình…</div>
            : runs.length === 0 ? <div className="tms-ai-muted">Chưa có quy trình phối hợp trong nhà xe.</div>
              : <div className="tms-ai-collab-run-list">
                {runs.map((run) => (
                  <button key={run.id} type="button" className={`tms-ai-collab-run ${selectedRunId === run.id ? 'is-active' : ''}`} onClick={() => setSelectedRunId(run.id)}>
                    <span className="tms-ai-collab-run-title">{run.goal}</span>
                    <ToneBadge status={run.status}>{RUN_LABEL[run.status] ?? run.status}</ToneBadge>
                    <span className="tms-ai-muted">{fmt(run.created_at)}</span>
                  </button>
                ))}
              </div>}
        </section>

        <section className="tms-ai-section">
          <div className="tms-ai-section-heading">
            <div><span className="tms-ai-kicker">EXECUTION GRAPH</span><h2>Chi tiết quy trình</h2></div>
            {detail && <ToneBadge status={detail.status}>{RUN_LABEL[detail.status] ?? detail.status}</ToneBadge>}
          </div>
          {!selectedRunId ? <div className="tms-ai-muted">Chọn một quy trình để xem các bước và kết quả.</div>
            : loadingDetail && !detail ? <div className="tms-ai-muted">Đang tải chi tiết…</div>
              : detail ? (
                <>
                  <p className="tms-ai-collab-goal">{detail.goal}</p>
                  <div className="tms-ai-collab-meta"><span>Tạo lúc: {fmt(detail.created_at)}</span><span>Song song tối đa: {detail.max_parallel_tasks}</span>{detail.deadline_at && <span>Hạn: {fmt(detail.deadline_at)}</span>}</div>
                  {detail.error && <div className="tms-ai-cell-error">{detail.error}</div>}
                  <div className="tms-ai-collab-task-list">
                    {detail.tasks.map((task) => (
                      <article className="tms-ai-collab-task" key={task.task_id}>
                        <div className="tms-ai-collab-task-head">
                          <div><strong>{task.title}</strong><span className="tms-ai-muted">{task.key} · {agentName(task.agent_id)}</span></div>
                          <ToneBadge status={task.status}>{TASK_LABEL[task.status] ?? task.status}</ToneBadge>
                        </div>
                        {task.depends_on.length > 0 && <div className="tms-ai-muted">Phụ thuộc: {task.depends_on.join(', ')}</div>}
                        {typeof task.progress === 'number' && <div className="tms-ai-progress"><span style={{ width: `${Math.max(0, Math.min(100, task.progress))}%` }} /></div>}
                        {task.retry_after && <div className="tms-ai-muted">Thử lại sau: {fmt(task.retry_after)}</div>}
                        {task.error && <div className="tms-ai-cell-error">{task.error}</div>}
                        {task.result != null && <details className="tms-ai-collab-result"><summary>Xem kết quả bàn giao</summary><pre>{typeof task.result === 'string' ? task.result : JSON.stringify(task.result, null, 2)}</pre></details>}
                      </article>
                    ))}
                  </div>
                  {!detail.can_execute && <p className="tms-ai-hint">Chỉ người tạo quy trình hoặc quản trị nhà xe được chạy các bước trong quy trình này. Người có quyền giao nhiệm vụ vẫn có thể yêu cầu hủy.</p>}
                  <div className="tms-ai-card-actions">
                    <button className="btn primary" type="button" disabled={busy || !canAssign || !detail.can_execute || terminal(detail.status)} onClick={() => void executeReadyTasks()}>{busy ? 'Đang chạy…' : 'Chạy các bước sẵn sàng'}</button>
                    <button className="btn small" type="button" disabled={busy || !canAssign || terminal(detail.status)} onClick={() => void cancelRun()}>Hủy quy trình</button>
                    <button className="btn small" type="button" disabled={busy} onClick={() => void loadDetail(detail.id)}>↻ Làm mới chi tiết</button>
                  </div>
                </>
              ) : <div className="tms-ai-muted">Không tải được chi tiết quy trình.</div>}
        </section>
      </div>
    </div>
  );
}
