/** Trung tâm di dời server (Host Migration Center) - Giai đoạn 3.
 *  Quy trình 8 bước: chọn nguồn/đích → kiểm tra tương thích → lập kế hoạch
 *  → backup & dry run → di dời → kiểm thử → cutover → rollback.
 *  Phạm vi di dời: frontend, backend, database, storage, auth, tenant được chọn, hoặc toàn nền tảng.
 */
import { useCallback, useState, type FormEvent } from 'react';
import { useToast } from '../lib/toast';
import { invokeInfra, platformWriteAudit } from '../lib/superAdmin';

const STEPS: Record<number, { title: string; hint: string }> = {
  1: { title: 'Chọn nguồn và đích', hint: 'Xác định server hiện tại và server mới, kiểm tra quyền kết nối và tương thích' },
  2: { title: 'Kiểm tra trước khi di dời', hint: 'Runtime, dependencies, environment variables, database version, extensions, schema, RLS/policies, auth, storage, Edge Functions, Worker, cron, webhook, domain, TLS, AI, phụ thuộc bên ngoài' },
  3: { title: 'Lập kế hoạch di dời', hint: 'Thành phần có thể chuyển, cần cấu hình lại, không tương thích, dữ liệu cần sao lưu, secrets cần cung cấp, bước cần phê duyệt' },
  4: { title: 'Backup và Dry Run', hint: 'Sao lưu nguồn, kiểm tra khả năng khôi phục, thử nghiệm di dời, kiểm tra toàn vẹn dữ liệu và tenant isolation, không ghi đè nguồn' },
  5: { title: 'Di dời', hint: 'Chuyển ứng dụng, database, storage và tệp, cấu hình authentication, dịch vụ phụ trợ, AI và integrations, hỗ trợ incremental sync nếu có' },
  6: { title: 'Kiểm thử server mới', hint: 'Đăng nhập, phân quyền, RLS, dữ liệu tenant, API, AI, upload/download, tác vụ nền, toàn vẹn dữ liệu, hiệu năng, health checks' },
  7: { title: 'Cutover', hint: 'Chuyển lưu lượng sang server mới (chỉ khi chủ sở hữu phê duyệt), tránh split-brain, đồng bộ dữ liệu cuối cùng, theo dõi sau chuyển đổi' },
  8: { title: 'Rollback', hint: 'Nếu lỗi nghiêm trọng: dừng chuyển đổi, khôi phục nguồn đã xác nhận an toàn, đối chiếu dữ liệu phát sinh' },
};

const SCOPES: Record<string, string> = {
  frontend: 'Chỉ Frontend',
  frontend_backend: 'Frontend và Backend',
  database: 'Database',
  storage: 'Storage và tệp',
  authentication: 'Xác thực và người dùng',
  tenants: 'Một hoặc nhiều tenant được chọn',
  platform: 'Toàn bộ nền tảng TMS',
};

export function SuperAdminMigration() {
  const toast = useToast();
  const [currentStep, setCurrentStep] = useState(1);
  const [job, setJob] = useState<{ id: string; scope: string; status: string } | null>(null);
  const [steps, setSteps] = useState<Array<{ step_number: number; step_name: string; status: string; detail: any; error_message: string | null }>>([]);
  const [tenants, setTenants] = useState<Array<{ id: string; tenant_id: string; status: string }>>([]);
  const [assets, setAssets] = useState<Array<{ id: string; asset_type: string; asset_name: string; status: string }>>([]);
  const [busy, setBusy] = useState(false);

  const [form1, setForm1] = useState({ scope: 'platform', source_ref: '', dest_ref: '' });
  const [planNotes, setPlanNotes] = useState('');

  const loadJob = useCallback(async (jobId?: string) => {
    const targetJobId = jobId ?? job?.id;
    if (!targetJobId) return;
    const [s, t, a] = await Promise.all([
      invokeInfra<any[]>({ action: 'get_steps', job_id: targetJobId }),
      invokeInfra<any[]>({ action: 'get_tenants', job_id: targetJobId }),
      invokeInfra<any[]>({ action: 'get_assets', job_id: targetJobId }),
    ]);
    setSteps(s);
    setTenants(t);
    setAssets(a);
  }, [job]);

  const createJob = useCallback(async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await invokeInfra<{ job_id: string }>({
        action: 'create_job',
        scope: form1.scope,
        source_ref: form1.source_ref.trim() || null,
        dest_ref: form1.dest_ref.trim() || null,
        config: {},
      });
      const newJob = { id: res.job_id, scope: form1.scope, status: 'draft' };
      setJob(newJob);
      await loadJob(res.job_id);
      await platformWriteAudit({
        action: 'create',
        entity: 'migration_jobs',
        entityId: res.job_id,
        detail: {
          scope: form1.scope,
          source_ref: form1.source_ref.trim() || null,
          dest_ref: form1.dest_ref.trim() || null,
        },
      });
      setCurrentStep(2);
      toast('ok', 'Đã tạo job di dời (' + SCOPES[form1.scope] + ')');
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  }, [form1, loadJob]);

  const updateStep = useCallback(async (stepNumber: number, status: 'ok' | 'failed' | 'skipped', detail: any = {}, errorMessage: string | null = null) => {
    if (!job) return;
    setBusy(true);
    try {
      await invokeInfra<void>({ action: 'update_step', job_id: job.id, step_number: stepNumber, status, detail, error_message: errorMessage });
      await loadJob();
      toast(status === 'ok' ? 'ok' : 'error', 'Bước ' + stepNumber + ': ' + status);
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  }, [job, loadJob]);

  const addTenant = useCallback(async (tenantId: string) => {
    if (!job || !tenantId.trim()) return;
    try {
      await invokeInfra<void>({ action: 'add_tenant', job_id: job.id, tenant_id: tenantId.trim() });
      await loadJob();
      toast('ok', 'Đã thêm tenant vào phạm vi di dời');
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    }
  }, [job, loadJob]);

  const handleAddTenant = useCallback(() => {
    if (form1.source_ref.trim()) {
      void addTenant(form1.source_ref.trim());
      setForm1({ ...form1, source_ref: '' });
    }
  }, [form1.source_ref, addTenant]);

  const setField = (k: keyof typeof form1) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm1({ ...form1, [k]: e.target.value });

  const stepDone = (n: number) => steps.some((s) => s.step_number === n && s.status === 'ok');

  return (
    <section className="card">
      <div className="item-head">
        <h2>Trung tâm di dời server</h2>
        <button className="btn small link" onClick={() => { setCurrentStep(1); setJob(null); setSteps([]); setTenants([]); setAssets([]); }}>
          Bắt đầu lại
        </button>
      </div>
      <div className="notice notice-warn" role="note"><b>Lưu ý quan trọng:</b> Trung tâm này hiện quản lý job, phạm vi và nhật ký checklist. Nó chưa tự sao chép database, storage, Auth, frontend hay chuyển DNS. Chỉ ghi nhận một bước hoàn tất sau khi thao tác thực tế đã được thực hiện và kiểm chứng bằng công cụ của nhà cung cấp. Cutover vẫn cần phê duyệt riêng.</div>

      {/* Progress bar */}
      <div className="migration-progress">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
          <div key={n} className={`migration-step ${n <= currentStep ? 'active' : ''} ${stepDone(n) ? 'done' : ''} ${n === currentStep ? 'current' : ''}`}>
            <div className="migration-step-number">{n}</div>
            <div className="migration-step-title">{STEPS[n].title}</div>
          </div>
        ))}
      </div>

      {/* Bước 1: Chọn nguồn và đích */}
      {currentStep === 1 && (
        <div className="migration-step-panel">
          <h3>{STEPS[1].title}</h3>
          <p className="muted small">{STEPS[1].hint}</p>
          <form className="form" onSubmit={createJob}>
            <div className="grid2">
              <label>
                Phạm vi di dời
                <select value={form1.scope} onChange={setField('scope')} required>
                  {Object.entries(SCOPES).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                Nguồn (server/provider hiện tại)
                <input value={form1.source_ref} onChange={setField('source_ref')} placeholder="Ví dụ: Supabase project A" />
              </label>
              <label>
                Đích (server/provider mới)
                <input value={form1.dest_ref} onChange={setField('dest_ref')} placeholder="Ví dụ: Neon project B" />
              </label>
            </div>
            {form1.scope === 'tenants' && (
              <div style={{ marginTop: 8 }}>
                <label style={{ display: 'block', marginBottom: 4 }}>Chọn tenant (thêm theo mã nhà xe)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input value={form1.source_ref} onChange={setField('source_ref')} placeholder="ID hoặc mã nhà xe" style={{ flex: 1 }} />
                  <button className="btn small" type="button" onClick={handleAddTenant}>
                    Thêm tenant
                  </button>
                </div>
              </div>
            )}
            <div className="migration-actions">
              {job ? (
                <button className="btn primary" onClick={() => setCurrentStep(2)}>Tiếp tục kiểm tra</button>
              ) : (
                <button className="btn primary" disabled={busy}>{busy ? 'Đang tạo job…' : 'Tạo job di dời'}</button>
              )}
            </div>
          </form>
          {job && tenants.length > 0 && (
            <div className="migration-selected">
              <b>Tenant đã chọn:</b> {tenants.map((t) => t.tenant_id).join(', ')}
            </div>
          )}
          {assets.length > 0 && (
            <div className="migration-selected">
              <b>Tài sản:</b> {assets.map((a) => a.asset_name + ' (' + a.asset_type + ')').join(', ')}
            </div>
          )}
        </div>
      )}

      {/* Bước 2: Kiểm tra trước khi di dời */}
      {currentStep === 2 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[2].title}</h3>
          <p className="muted small">{STEPS[2].hint}</p>
          <div className="migration-checks">
            {[
              'Runtime (Node.js / Deno / Python)',
              'Dependencies (thư viện, phiên bản)',
              'Environment variables',
              'Phiên bản Database',
              'Extensions cơ sở dữ liệu',
              'Schema và RLS / policies',
              'Xác thực (Supabase Auth, …)',
              'Storage và tệp',
              'Edge Functions',
              'Worker và cron jobs',
              'Webhook và tích hợp',
              'Domain và TLS',
              'Dịch vụ AI',
              'Phụ thuộc bên ngoài',
            ].map((check) => (
              <div key={check} className="migration-check">
                <input type="checkbox" id={'check-' + check} />
                <label htmlFor={'check-' + check}>{check}</label>
              </div>
            ))}
          </div>
          <div className="migration-actions" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => setCurrentStep(1)}>Trở lại</button>
            <button className="btn primary" onClick={() => void updateStep(2, 'ok', { checks: 'completed' })}>
              Kiểm tra xong → Kế hoạch
            </button>
          </div>
        </div>
      )}

      {/* Bước 3: Lập kế hoạch */}
      {currentStep === 3 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[3].title}</h3>
          <p className="muted small">{STEPS[3].hint}</p>
          <form className="form" onSubmit={(e) => { e.preventDefault(); void updateStep(3, 'ok', { notes: planNotes }); }}>
            <label>
              Ghi chú kế hoạch (thành phần chuyển, cần cấu hình lại, không tương thích, secrets, bước phê duyệt)
              <textarea value={planNotes} onChange={(e) => setPlanNotes(e.target.value)} rows={6} required />
            </label>
            <div className="migration-actions" style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => setCurrentStep(2)}>Trở lại</button>
              <button className="btn primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu kế hoạch → Backup & Dry Run'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Bước 4: Backup và Dry Run */}
      {currentStep === 4 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[4].title}</h3>
          <p className="muted small">{STEPS[4].hint}</p>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => void updateStep(4, 'ok', { backup: 'completed', dry_run: 'completed' })}>
              Ghi nhận đã backup + dry-run
            </button>
            <button className="btn" onClick={() => setCurrentStep(3)}>Trở lại</button>
          </div>
          <p className="muted small" style={{ marginTop: 8 }}>⚠ Trong bước thử nghiệm, không ghi đè dữ liệu nguồn; kiểm tra tenant isolation trước khi tiếp tục.</p>
        </div>
      )}

      {/* Bước 5: Di dời */}
      {currentStep === 5 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[5].title}</h3>
          <p className="muted small">{STEPS[5].hint}</p>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => void updateStep(5, 'ok', { migrated: 'completed' })}>
              Ghi nhận đã di dời thực tế
            </button>
            <button className="btn" onClick={() => setCurrentStep(4)}>Trở lại</button>
          </div>
        </div>
      )}

      {/* Bước 6: Kiểm thử server mới */}
      {currentStep === 6 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[6].title}</h3>
          <p className="muted small">{STEPS[6].hint}</p>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => void updateStep(6, 'ok', { tested: 'passed' })}>
              Ghi nhận kiểm thử đã đạt
            </button>
            <button className="btn" onClick={() => setCurrentStep(5)}>Trở lại</button>
          </div>
        </div>
      )}

      {/* Bước 7: Cutover */}
      {currentStep === 7 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[7].title}</h3>
          <p className="muted small">{STEPS[7].hint}</p>
          <p className="muted small" style={{ color: '#b45309' }}>⚠ Chỉ thực hiện khi chủ sở hữu đã phê duyệt. Tránh hai server cùng ghi dữ liệu (split-brain).</p>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => void updateStep(7, 'ok', { cutover: 'approved_and_done' })}>
              Ghi nhận cutover đã được phê duyệt và thực hiện
            </button>
            <button className="btn" onClick={() => setCurrentStep(6)}>Trở lại</button>
            <button className="btn danger" onClick={() => setCurrentStep(8)}>Chuyển sang Rollback</button>
          </div>
        </div>
      )}

      {/* Bước 8: Rollback */}
      {currentStep === 8 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[8].title}</h3>
          <p className="muted small">{STEPS[8].hint}</p>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn danger" onClick={() => void updateStep(8, 'ok', { rollback: 'completed' })}>
              Ghi nhận đã rollback thực tế
            </button>
            <button className="btn" onClick={() => setCurrentStep(7)}>Trở lại Cutover</button>
          </div>
        </div>
      )}

      {/* Chi tiết job + các bước */}
      {job && (
        <div className="migration-job-detail">
          <h3>Chi tiết job di dời</h3>
          <div className="migration-job-meta">
            <span><b>Job ID:</b> {job.id}</span>
            <span><b>Phạm vi:</b> {SCOPES[job.scope]}</span>
            <span><b>Trạng thái:</b> {job.status}</span>
          </div>
          <h4>Các bước</h4>
          <ul className="list">
            {steps.map((s) => (
              <li key={s.step_number} className="item">
                <div className="item-head">
                  <div>
                    <b>Bước {s.step_number} - {s.step_name}</b>
                    <span className={`migration-step-badge ${s.status}`}>{s.status}</span>
                  </div>
                  <div className="actions" style={{ gap: 6 }}>
                    <button
                      className="btn small link"
                      onClick={() => void updateStep(s.step_number, s.status === 'ok' ? 'skipped' : 'ok')}
                      title={s.status === 'ok' ? 'Đánh dấu chưa làm' : 'Đánh dấu đã làm'}
                    >
                      {s.status === 'ok' ? 'Chưa làm' : 'Đã làm'}
                    </button>
                  </div>
                </div>
                {s.error_message && <div className="muted small error-text">{s.error_message}</div>}
              </li>
            ))}
          </ul>
          {tenants.length > 0 && (
            <div className="migration-selected">
              <b>Tenant trong phạm vi:</b> {tenants.map((t) => t.tenant_id + ' (' + t.status + ')').join(', ')}
              <button className="btn small" style={{ marginLeft: 12 }} onClick={() => setCurrentStep(1)}>Thêm tenant khác</button>
            </div>
          )}
          {assets.length > 0 && (
            <div className="migration-selected">
              <b>Tài sản:</b> {assets.map((a) => a.asset_name + ' (' + a.asset_type + ') - ' + a.status).join(', ')}
              <button className="btn small" style={{ marginLeft: 12 }} onClick={() => setCurrentStep(1)}>Thêm tài sản khác</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
