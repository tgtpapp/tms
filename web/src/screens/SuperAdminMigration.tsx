/** Trung tâm chuyển đổi máy chủ - Giai đoạn 3.
 *  Quy trình 8 bước: chọn máy chủ nguồn/đích → kiểm tra tương thích → lập kế hoạch
 *  → sao lưu và chạy thử → di dời → kiểm thử → chuyển vận hành → khôi phục.
 *  Phạm vi di dời: giao diện, máy chủ ứng dụng, cơ sở dữ liệu, kho lưu trữ, xác thực, nhà xe được chọn, hoặc toàn nền tảng.
 */
import { useCallback, useState, type FormEvent } from 'react';
import { useToast } from '../lib/toast';
import { invokeMigration } from '../lib/superAdmin';

const STEPS: Record<number, { title: string; hint: string }> = {
  1: { title: 'Chọn nguồn và đích', hint: 'Xác định máy chủ hiện tại và máy chủ mới, kiểm tra quyền kết nối và tương thích' },
  2: { title: 'Kiểm tra trước khi di dời', hint: 'Môi trường chạy, thư viện phụ thuộc, biến môi trường, phiên bản cơ sở dữ liệu, tiện ích mở rộng, cấu trúc dữ liệu, chính sách RLS, xác thực, kho lưu trữ, Chức năng Edge, tác vụ Worker, lịch chạy tự động, Webhook, tên miền, TLS, AI và các phụ thuộc bên ngoài' },
  3: { title: 'Lập kế hoạch di dời', hint: 'Thành phần có thể chuyển, cần cấu hình lại, không tương thích, dữ liệu cần sao lưu, thông tin bí mật cần cung cấp, bước cần phê duyệt' },
  4: { title: 'Sao lưu và chạy thử', hint: 'Sao lưu nguồn, kiểm tra khả năng khôi phục, thử nghiệm di dời, kiểm tra toàn vẹn dữ liệu và tách biệt dữ liệu giữa các nhà xe, không ghi đè nguồn' },
  5: { title: 'Di dời', hint: 'Chuyển ứng dụng, cơ sở dữ liệu, kho lưu trữ và tệp; cấu hình xác thực, dịch vụ phụ trợ, AI và các kết nối dịch vụ; hỗ trợ đồng bộ dữ liệu tăng dần nếu có' },
  6: { title: 'Kiểm thử máy chủ mới', hint: 'Đăng nhập, phân quyền, RLS, dữ liệu nhà xe, API, AI, tải lên/tải xuống, tác vụ nền, toàn vẹn dữ liệu, hiệu năng, kiểm tra tình trạng hệ thống' },
  7: { title: 'Chuyển vận hành', hint: 'Chuyển lưu lượng sang máy chủ mới (chỉ khi chủ sở hữu phê duyệt), tránh xung đột do hai máy chủ cùng ghi dữ liệu, đồng bộ dữ liệu cuối cùng và theo dõi sau chuyển đổi' },
  8: { title: 'Khôi phục', hint: 'Nếu lỗi nghiêm trọng: dừng chuyển đổi, khôi phục nguồn đã xác nhận an toàn, đối chiếu dữ liệu phát sinh' },
};

const MIGRATION_STATUS_LABELS: Record<string, string> = {
  draft: 'Bản nháp',
  pending: 'Đang chờ',
  running: 'Đang thực hiện',
  in_progress: 'Đang thực hiện',
  ok: 'Đã hoàn tất',
  completed: 'Đã hoàn tất',
  checking: 'Đang kiểm tra',
  planned: 'Đã lập kế hoạch',
  backing_up: 'Đang sao lưu',
  dry_run: 'Đang chạy thử',
  migrating: 'Đang chuyển đổi',
  testing: 'Đang kiểm thử',
  cutover: 'Đang chuyển vận hành',
  done: 'Đã hoàn tất',
  rolled_back: 'Đã khôi phục',
  migrated: 'Đã chuyển đổi',
  verified: 'Đã xác minh',
  failed: 'Thất bại',
  error: 'Có lỗi',
  skipped: 'Đã bỏ qua',
};

function migrationStatusLabel(status: string): string {
  return MIGRATION_STATUS_LABELS[status] ?? 'Chưa xác định';
}

const ASSET_TYPE_LABELS: Record<string, string> = {
  database: 'Cơ sở dữ liệu',
  storage: 'Kho lưu trữ',
  domain: 'Tên miền',
  tls: 'Chứng chỉ bảo mật TLS',
  auth: 'Xác thực',
  edge_function: 'Chức năng Edge',
  worker: 'Tác vụ Worker',
  cron: 'Lịch chạy tự động',
  webhook: 'Webhook',
  frontend_build: 'Bản dựng giao diện',
};

function assetTypeLabel(value: string): string {
  return ASSET_TYPE_LABELS[value] ?? 'Thành phần khác';
}

function tenantStatusLabel(value: string): string {
  return MIGRATION_STATUS_LABELS[value] ?? 'Chưa xác định';
}

const SCOPES: Record<string, string> = {
  frontend: 'Chỉ giao diện',
  frontend_backend: 'Giao diện và máy chủ ứng dụng',
  database: 'Cơ sở dữ liệu',
  storage: 'Kho lưu trữ và tệp',
  authentication: 'Xác thực và người dùng',
  tenants: 'Một hoặc nhiều nhà xe được chọn',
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
  const [tenantInput, setTenantInput] = useState('');

  const loadJob = useCallback(async (jobId?: string) => {
    const targetJobId = jobId ?? job?.id;
    if (!targetJobId) return;
    const [s, t, a] = await Promise.all([
      invokeMigration<any[]>({ action: 'get_steps', job_id: targetJobId }),
      invokeMigration<any[]>({ action: 'get_tenants', job_id: targetJobId }),
      invokeMigration<any[]>({ action: 'get_assets', job_id: targetJobId }),
    ]);
    setSteps(s);
    setTenants(t);
    setAssets(a);
  }, [job]);

  const createJob = useCallback(async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await invokeMigration<{ job_id: string }>({
        action: 'create_job',
        scope: form1.scope,
        source_ref: form1.source_ref.trim() || null,
        dest_ref: form1.dest_ref.trim() || null,
        config: {},
      });
      const newJob = { id: res.job_id, scope: form1.scope, status: 'draft' };
      setJob(newJob);
      await loadJob(newJob.id);
      setCurrentStep(1);
      toast('ok', `Đã tạo kế hoạch chuyển đổi (${SCOPES[form1.scope]})`);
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
      await invokeMigration<void>({ action: 'update_step', job_id: job.id, step_number: stepNumber, status, detail, error_message: errorMessage });
      await loadJob();
      if (status === 'ok' && stepNumber === currentStep && stepNumber < 8) setCurrentStep(stepNumber + 1);
      toast(status === 'ok' ? 'ok' : 'error', `Bước ${stepNumber}: ${migrationStatusLabel(status)}`);
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  }, [job, loadJob, currentStep]);

  const addTenant = useCallback(async (tenantId: string) => {
    if (!job || !tenantId.trim()) return;
    try {
      await invokeMigration<void>({ action: 'add_tenant', job_id: job.id, tenant_code: tenantId.trim() });
      await loadJob();
      toast('ok', 'Đã thêm nhà xe vào phạm vi chuyển đổi');
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    }
  }, [job, loadJob]);

  const handleAddTenant = useCallback(() => {
    if (tenantInput.trim()) {
      void addTenant(tenantInput.trim());
      setTenantInput('');
    }
  }, [tenantInput, addTenant]);

  const setField = (k: keyof typeof form1) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm1({ ...form1, [k]: e.target.value });

  const stepDone = (n: number) => steps.some((s) => s.step_number === n && s.status === 'ok');

  return (
    <section className="card">
      <div className="item-head">
        <h2>Trung tâm chuyển đổi máy chủ</h2>
        <button className="btn small link" onClick={() => { setCurrentStep(1); setJob(null); setSteps([]); setTenants([]); setAssets([]); }}>
          Bắt đầu lại
        </button>
      </div>
      <p className="muted small">Quy trình 8 bước. Chỉ thực hiện Chuyển vận hành khi chủ sở hữu phê duyệt. Có thể Khôi phục nếu phát hiện lỗi nghiêm trọng.</p>
      <p className="muted small" role="note">Lưu ý: phiên bản hiện tại ghi nhận checklist và trạng thái từng bước; chưa tự động sao lưu, sao chép dữ liệu, chuyển DNS/chuyển vận hành hoặc khôi phục. Chỉ đánh dấu hoàn tất sau khi thao tác thực tế đã được thực hiện và kiểm chứng.</p>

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
                Nguồn (máy chủ/nhà cung cấp hiện tại)
                <input value={form1.source_ref} onChange={setField('source_ref')} placeholder="Ví dụ: Dự án Supabase A" />
              </label>
              <label>
                Đích (máy chủ/nhà cung cấp mới)
                <input value={form1.dest_ref} onChange={setField('dest_ref')} placeholder="Ví dụ: Dự án Neon B" />
              </label>
            </div>
            {form1.scope === 'tenants' && (
              <div style={{ marginTop: 8 }}>
                <label style={{ display: 'block', marginBottom: 4 }}>Chọn nhà xe (thêm theo mã nhà xe)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input value={tenantInput} onChange={(e) => setTenantInput(e.target.value)} placeholder="Mã nhà xe" style={{ flex: 1 }} />
                  <button className="btn small" type="button" onClick={handleAddTenant}>
                    Thêm nhà xe
                  </button>
                </div>
              </div>
            )}
            <div className="migration-actions">
              {job ? (
                <button className="btn primary" onClick={() => setCurrentStep(2)}>Tiếp tục kiểm tra</button>
              ) : (
                <button className="btn primary" disabled={busy}>{busy ? 'Đang tạo kế hoạch…' : 'Tạo kế hoạch chuyển đổi'}</button>
              )}
            </div>
          </form>
          {job && tenants.length > 0 && (
            <div className="migration-selected">
              <b>Nhà xe đã chọn:</b> {tenants.map((t) => t.tenant_id).join(', ')}
            </div>
          )}
          {assets.length > 0 && (
            <div className="migration-selected">
              <b>Tài sản:</b> {assets.map((a) => `${a.asset_name} (${a.asset_type})`).join(', ')}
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
              'Môi trường chạy (Node.js / Deno / Python)',
              'Thư viện phụ thuộc và phiên bản',
              'Biến môi trường',
              'Phiên bản cơ sở dữ liệu',
              'Tiện ích mở rộng cơ sở dữ liệu',
              'Cấu trúc dữ liệu và chính sách RLS',
              'Xác thực (Supabase Auth, …)',
              'Kho lưu trữ và tệp',
              'Chức năng Edge',
              'Tác vụ nền và lịch chạy tự động',
              'Webhook và kết nối dịch vụ',
              'Tên miền và chứng chỉ bảo mật TLS',
              'Dịch vụ AI',
              'Dịch vụ bên ngoài có liên quan',
            ].map((check) => (
              <div key={check} className="migration-check">
                <input type="checkbox" id={`check-${check}`} />
                <label htmlFor={`check-${check}`}>{check}</label>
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
              Ghi chú kế hoạch (thành phần chuyển, cần cấu hình lại, không tương thích, thông tin bí mật, bước phê duyệt)
              <textarea value={planNotes} onChange={(e) => setPlanNotes(e.target.value)} rows={6} required />
            </label>
            <div className="migration-actions" style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => setCurrentStep(2)}>Trở lại</button>
              <button className="btn primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu kế hoạch → Sao lưu & Chạy thử'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Bước 4: Sao lưu và chạy thử */}
      {currentStep === 4 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[4].title}</h3>
          <p className="muted small">{STEPS[4].hint}</p>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => void updateStep(4, 'ok', { backup: 'completed', dry_run: 'completed' })}>
              Đã sao lưu + thử nghiệm → Di dời
            </button>
            <button className="btn" onClick={() => setCurrentStep(3)}>Trở lại</button>
          </div>
          <p className="muted small" style={{ marginTop: 8 }}>⚠ Trong bước thử nghiệm, không ghi đè dữ liệu nguồn; kiểm tra tách biệt dữ liệu giữa các nhà xe trước khi tiếp tục.</p>
        </div>
      )}

      {/* Bước 5: Di dời */}
      {currentStep === 5 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[5].title}</h3>
          <p className="muted small">{STEPS[5].hint}</p>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => void updateStep(5, 'ok', { migrated: 'completed' })}>
              Đã di dời xong → Kiểm thử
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
              Kiểm thử đạt → Chuyển vận hành
            </button>
            <button className="btn" onClick={() => setCurrentStep(5)}>Trở lại</button>
          </div>
        </div>
      )}

      {/* Bước 7: Chuyển vận hành */}
      {currentStep === 7 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[7].title}</h3>
          <p className="muted small">{STEPS[7].hint}</p>
          <p className="muted small" style={{ color: '#b45309' }}>⚠ Chỉ thực hiện khi chủ sở hữu đã phê duyệt. Tránh tình trạng hai máy chủ cùng ghi dữ liệu gây xung đột.</p>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => void updateStep(7, 'ok', { cutover: 'approved_and_done' })}>
              Tôi đã phê duyệt → Chuyển vận hành
            </button>
            <button className="btn" onClick={() => setCurrentStep(6)}>Trở lại</button>
            <button className="btn danger" onClick={() => setCurrentStep(8)}>Chuyển sang Khôi phục</button>
          </div>
        </div>
      )}

      {/* Bước 8: Khôi phục */}
      {currentStep === 8 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[8].title}</h3>
          <p className="muted small">{STEPS[8].hint}</p>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn danger" onClick={() => void updateStep(8, 'ok', { rollback: 'completed' })}>
              Xác nhận Khôi phục về nguồn
            </button>
            <button className="btn" onClick={() => setCurrentStep(7)}>Trở lại Chuyển vận hành</button>
          </div>
        </div>
      )}

      {/* Chi tiết job + các bước */}
      {job && (
        <div className="migration-job-detail">
          <h3>Chi tiết kế hoạch chuyển đổi</h3>
          <div className="migration-job-meta">
            <span><b>Mã kế hoạch:</b> {job.id}</span>
            <span><b>Phạm vi:</b> {SCOPES[job.scope]}</span>
            <span><b>Trạng thái:</b> {migrationStatusLabel(job.status)}</span>
          </div>
          <h4>Các bước</h4>
          <ul className="list">
            {steps.map((s) => (
              <li key={s.step_number} className="item">
                <div className="item-head">
                  <div>
                    <b>Bước {s.step_number} - {s.step_name}</b>
                    <span className={`migration-step-badge ${s.status}`}>{migrationStatusLabel(s.status)}</span>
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
              <b>Nhà xe trong phạm vi:</b> {tenants.map((t) => `${t.tenant_id} (${tenantStatusLabel(t.status)})`).join(', ')}
              <button className="btn small" style={{ marginLeft: 12 }} onClick={() => setCurrentStep(1)}>Thêm nhà xe khác</button>
            </div>
          )}
          {assets.length > 0 && (
            <div className="migration-selected">
              <b>Thành phần hạ tầng:</b> {assets.map((a) => `${a.asset_name} (${assetTypeLabel(a.asset_type)}) - ${migrationStatusLabel(a.status)}`).join(', ')}
              <button className="btn small" style={{ marginLeft: 12 }} onClick={() => setCurrentStep(1)}>Thêm tài sản khác</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
