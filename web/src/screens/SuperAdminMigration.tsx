/** Trung tâm di dời server (Host Migration Center) - Giai đoạn 3.
 *  Quy trình 8 bước: chọn nguồn/đích → kiểm tra tương thích → lập kế hoạch
 *  → backup & dry run → di dời → kiểm thử → cutover → rollback.
 *  Phạm vi di dời: frontend, backend, database, storage, auth, tenant được chọn, hoặc toàn nền tảng.
 */
import { useCallback, useState, type FormEvent } from 'react';
import { useToast } from '../lib/toast';
import { invokeMigration, platformWriteAudit } from '../lib/superAdmin';

const STEPS: Record<number, { title: string; hint: string }> = {
  1: { title: 'Chọn máy chủ nguồn và đích', hint: 'Xác định máy chủ hiện tại và máy chủ mới, kiểm tra quyền kết nối và khả năng tương thích' },
  2: { title: 'Kiểm tra trước khi di dời', hint: 'Môi trường chạy, thư viện phụ thuộc, biến môi trường, phiên bản cơ sở dữ liệu, tiện ích mở rộng, cấu trúc dữ liệu, chính sách phân quyền, xác thực, lưu trữ, hàm máy chủ, tác vụ định kỳ, webhook, tên miền, TLS, AI và dịch vụ bên ngoài' },
  3: { title: 'Lập kế hoạch di dời', hint: 'Thành phần có thể chuyển, cần cấu hình lại hoặc không tương thích; dữ liệu cần sao lưu, khóa bí mật cần cung cấp và các bước cần phê duyệt' },
  4: { title: 'Sao lưu và chạy thử', hint: 'Sao lưu nguồn, kiểm tra khả năng khôi phục, thử di dời, kiểm tra tính toàn vẹn dữ liệu và cách ly nhà xe; không ghi đè dữ liệu nguồn' },
  5: { title: 'Di dời hệ thống', hint: 'Chuyển ứng dụng, cơ sở dữ liệu, kho lưu trữ và tệp; cấu hình xác thực, dịch vụ phụ trợ, AI và các tích hợp; đồng bộ phần dữ liệu thay đổi nếu được hỗ trợ' },
  6: { title: 'Kiểm thử máy chủ mới', hint: 'Đăng nhập, phân quyền, dữ liệu từng nhà xe, API, AI, tải lên/tải xuống, tác vụ nền, tính toàn vẹn dữ liệu, hiệu năng và kiểm tra tình trạng hệ thống' },
  7: { title: 'Chuyển hệ thống sang máy chủ mới', hint: 'Chuyển lưu lượng sang máy chủ mới (chỉ khi chủ sở hữu phê duyệt), tránh hai máy chủ cùng ghi dữ liệu, đồng bộ dữ liệu lần cuối và theo dõi sau chuyển đổi' },
  8: { title: 'Khôi phục máy chủ cũ', hint: 'Nếu xảy ra lỗi nghiêm trọng: dừng chuyển đổi, khôi phục nguồn đã xác nhận an toàn và đối chiếu dữ liệu phát sinh' },
};

const MIGRATION_CHECKS = [
  'Môi trường chạy (Node.js / Deno / Python)', 'Thư viện phụ thuộc (tên và phiên bản)',
  'Biến môi trường', 'Phiên bản cơ sở dữ liệu', 'Tiện ích mở rộng cơ sở dữ liệu',
  'Cấu trúc dữ liệu và chính sách phân quyền', 'Xác thực (Supabase Auth, …)', 'Kho lưu trữ và tệp',
  'Hàm xử lý phía máy chủ', 'Tác vụ nền và lịch chạy định kỳ', 'Webhook và kết nối tích hợp', 'Tên miền và TLS',
  'Dịch vụ AI', 'Dịch vụ phụ thuộc bên ngoài',
] as const;

const SCOPES: Record<string, string> = {
  frontend: 'Chỉ giao diện',
  frontend_backend: 'Giao diện và máy chủ',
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
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const allChecksComplete = MIGRATION_CHECKS.every((check) => checks[check] === true);
  const [tenantRef, setTenantRef] = useState('');
  const [evidence, setEvidence] = useState({
    backupReference: '', restoreVerificationReference: '', dryRunReference: '',
    migrationReference: '', testReportReference: '', ownerApprovalReference: '',
    cutoverReference: '', rollbackReference: '',
  });
  const [ownerApproved, setOwnerApproved] = useState(false);
  const setEvidenceField = (key: keyof typeof evidence) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setEvidence((current) => ({ ...current, [key]: e.target.value }));
  const cutoverStarted = steps.some((s) => s.step_number === 7 && ['running', 'ok', 'failed'].includes(s.status));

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
    const tenantRefs = tenantRef.split(/[,;\\s]+/).map((value) => value.trim()).filter(Boolean);
    if (form1.scope === 'tenants' && tenantRefs.length === 0) {
      toast('error', 'Chọn ít nhất một nhà xe trước khi tạo tác vụ di dời');
      return;
    }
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
      if (form1.scope === 'tenants') {
        for (const tenant of tenantRefs) {
          await invokeMigration({ action: 'add_tenant', job_id: res.job_id, tenant_id: tenant });
        }
      }
      await invokeMigration({ action: 'update_step', job_id: res.job_id, step_number: 1, status: 'ok', detail: { source_ref: form1.source_ref.trim(), dest_ref: form1.dest_ref.trim() } });
      setJob({ ...newJob, status: 'running' });
      await loadJob(res.job_id);
      await platformWriteAudit({
        action: 'create',
        entity: 'migration_jobs',
        entityId: res.job_id,
        detail: {
          scope: form1.scope,
          source_ref: form1.source_ref.trim() || null,
          dest_ref: form1.dest_ref.trim() || null,
          tenant_refs: form1.scope === 'tenants' ? tenantRefs : [],
        },
      });
      setCurrentStep(2);
      toast('ok', 'Đã tạo tác vụ di dời (' + SCOPES[form1.scope] + ')');
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  }, [form1, loadJob, tenantRef, toast]);

  const updateStep = useCallback(async (stepNumber: number, status: 'ok' | 'failed' | 'running' | 'pending', detail: any = {}, errorMessage: string | null = null): Promise<boolean> => {
    if (!job) return false;
    setBusy(true);
    try {
      await invokeMigration<void>({ action: 'update_step', job_id: job.id, step_number: stepNumber, status, detail, error_message: errorMessage });
      const nextJobStatus = status === 'failed' ? 'failed'
        : status === 'pending' ? 'draft'
        : stepNumber === 8 && status === 'ok' ? 'rolled_back'
        : stepNumber === 7 && status === 'ok' ? 'done'
        : stepNumber === 7 && status === 'running' ? 'cutover'
        : stepNumber === 6 && status === 'running' ? 'testing'
        : stepNumber === 5 && status === 'running' ? 'migrating'
        : stepNumber === 4 && status === 'running' ? 'backing_up' : 'running';
      setJob((current) => current ? { ...current, status: nextJobStatus } : current);
      await loadJob();
      toast(status === 'failed' ? 'error' : 'ok', 'Bước ' + stepNumber + ': ' + ({ok:'Đạt',failed:'Thất bại',pending:'Chờ thực hiện',running:'Đang thực hiện'} as Record<string,string>)[status]);
      return true;
    } catch (e2) {
      toast('error', e2 instanceof Error ? e2.message : String(e2));
      return false;
    } finally {
      setBusy(false);
    }
  }, [job, loadJob]);

  const setField = (k: keyof typeof form1) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm1({ ...form1, [k]: e.target.value });

  const stepDone = (n: number) => steps.some((s) => s.step_number === n && s.status === 'ok');

  return (
    <section className="card">
      <div className="item-head">
        <h2>Trung tâm di dời server</h2>
        <button className="btn small link" onClick={() => { setCurrentStep(1); setJob(null); setSteps([]); setTenants([]); setAssets([]); setChecks({}); setPlanNotes(''); setTenantRef(''); setEvidence({ backupReference: '', restoreVerificationReference: '', dryRunReference: '', migrationReference: '', testReportReference: '', ownerApprovalReference: '', cutoverReference: '', rollbackReference: '' }); setOwnerApproved(false); }}>
          Bắt đầu lại
        </button>
      </div>
      <div className="notice notice-warn" role="note"><b>Lưu ý quan trọng:</b> Trung tâm này hiện quản lý tác vụ, phạm vi và danh sách kiểm tra. Trung tâm chưa tự sao chép cơ sở dữ liệu, kho lưu trữ, xác thực, giao diện hoặc chuyển DNS. Chỉ ghi nhận một bước hoàn tất sau khi thao tác thực tế đã được thực hiện và kiểm chứng bằng công cụ của nhà cung cấp. Việc chuyển sang máy chủ mới vẫn cần phê duyệt riêng.</div>

      {/* Thanh tiến trình */}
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
                Máy chủ nguồn hiện tại
                <input value={form1.source_ref} onChange={setField('source_ref')} placeholder="Ví dụ: Supabase project A" required />
              </label>
              <label>
                Máy chủ đích mới
                <input value={form1.dest_ref} onChange={setField('dest_ref')} placeholder="Ví dụ: Neon project B" required />
              </label>
            </div>
            {form1.scope === 'tenants' && (
              <div style={{ marginTop: 8 }}>
                <label style={{ display: 'block', marginBottom: 4 }}>Mã hoặc ID nhà xe cần di dời (mỗi dòng một nhà xe)</label>
                <textarea value={tenantRef} onChange={(e) => setTenantRef(e.target.value)} placeholder="Ví dụ: tuong-gia-thinh-phat" rows={3} style={{ width: '100%' }} />
                <p className="muted small">Có thể nhập nhiều mã/ID, phân cách bằng dấu phẩy hoặc xuống dòng. Chỉ lưu phạm vi tenant; không hiển thị dữ liệu nghiệp vụ.</p>
              </div>
            )}
            <div className="migration-actions">
              {job ? (
                <button type="button" className="btn primary" onClick={() => setCurrentStep(2)}>Tiếp tục kiểm tra</button>
              ) : (
                <button className="btn primary" disabled={busy}>{busy ? 'Đang tạo tác vụ…' : 'Tạo tác vụ di dời'}</button>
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
              <b>Tài sản hệ thống:</b> {assets.map((a) => a.asset_name + ' (' + a.asset_type + ')').join(', ')}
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
            {MIGRATION_CHECKS.map((check) => (
              <div key={check} className="migration-check">
                <input type="checkbox" id={'check-' + check} checked={checks[check] === true}
                  onChange={(e) => setChecks((current) => ({ ...current, [check]: e.target.checked }))} />
                <label htmlFor={'check-' + check}>{check}</label>
              </div>
            ))}
          </div>
          <div className="migration-actions" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => setCurrentStep(1)}>Trở lại</button>
            <button className="btn primary" disabled={busy || !allChecksComplete}
              onClick={() => void updateStep(2, 'ok', { checks: MIGRATION_CHECKS }).then((ok) => { if (ok) setCurrentStep(3); })}>
              Kiểm tra xong → Kế hoạch
            </button>
            {!allChecksComplete && <p className="muted small">Hãy xác nhận đủ {MIGRATION_CHECKS.length} hạng mục trước khi chuyển bước.</p>}
          </div>
        </div>
      )}

      {/* Bước 3: Lập kế hoạch */}
      {currentStep === 3 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[3].title}</h3>
          <p className="muted small">{STEPS[3].hint}</p>
          <form className="form" onSubmit={(e) => { e.preventDefault(); void updateStep(3, 'ok', { notes: planNotes }).then((ok) => { if (ok) setCurrentStep(4); }); }}>
            <label>
              Ghi chú kế hoạch (thành phần cần chuyển, cấu hình lại, không tương thích, khóa bí mật và bước cần phê duyệt)
              <textarea value={planNotes} onChange={(e) => setPlanNotes(e.target.value)} rows={6} required />
            </label>
            <div className="migration-actions" style={{ marginTop: 12 }}>
              <button type="button" className="btn" onClick={() => setCurrentStep(2)}>Trở lại</button>
              <button className="btn primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu kế hoạch → Sao lưu và chạy thử'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Bước 4: Sao lưu và chạy thử */}
      {currentStep === 4 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[4].title}</h3>
          <p className="muted small">{STEPS[4].hint}</p>
          <div className="form">
            <label>Mã tham chiếu bản sao lưu
              <input value={evidence.backupReference} onChange={setEvidenceField('backupReference')} placeholder="ID bản backup hoặc đường dẫn nhật ký" required />
            </label>
            <label>Mã tham chiếu kiểm tra khôi phục
              <input value={evidence.restoreVerificationReference} onChange={setEvidenceField('restoreVerificationReference')} placeholder="Biên bản restore test" required />
            </label>
            <label>Mã tham chiếu Dry Run
              <input value={evidence.dryRunReference} onChange={setEvidenceField('dryRunReference')} placeholder="ID lần chạy thử / báo cáo" required />
            </label>
          </div>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={busy || !evidence.backupReference.trim() || !evidence.restoreVerificationReference.trim() || !evidence.dryRunReference.trim()}
              onClick={() => void updateStep(4, 'ok', { backup_reference: evidence.backupReference.trim(), restore_verification_reference: evidence.restoreVerificationReference.trim(), dry_run_reference: evidence.dryRunReference.trim() }).then((ok) => { if (ok) setCurrentStep(5); })}>
              Ghi nhận backup và Dry Run đã xác minh
            </button>
            <button className="btn" onClick={() => setCurrentStep(3)}>Trở lại</button>
          </div>
          <p className="muted small" style={{ marginTop: 8 }}>⚠ Trong bước thử nghiệm, không ghi đè dữ liệu nguồn; kiểm tra cách ly dữ liệu giữa các nhà xe trước khi tiếp tục.</p>
        </div>
      )}

      {/* Bước 5: Di dời */}
      {currentStep === 5 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[5].title}</h3>
          <p className="muted small">{STEPS[5].hint}</p>
          <label>Mã tham chiếu / biên bản di dời thực tế
            <input value={evidence.migrationReference} onChange={setEvidenceField('migrationReference')} placeholder="ID tác vụ, commit hoặc biên bản của nhà cung cấp" required />
          </label>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={busy || !evidence.migrationReference.trim()}
              onClick={() => void updateStep(5, 'ok', { migration_reference: evidence.migrationReference.trim() }).then((ok) => { if (ok) setCurrentStep(6); })}>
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
          <label>Mã tham chiếu báo cáo kiểm thử máy chủ mới
            <input value={evidence.testReportReference} onChange={setEvidenceField('testReportReference')} placeholder="ID báo cáo E2E / phân quyền / toàn vẹn dữ liệu" required />
          </label>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={busy || !evidence.testReportReference.trim()}
              onClick={() => void updateStep(6, 'ok', { test_report_reference: evidence.testReportReference.trim() }).then((ok) => { if (ok) setCurrentStep(7); })}>
              Ghi nhận kiểm thử đã đạt
            </button>
            <button className="btn" onClick={() => setCurrentStep(5)}>Trở lại</button>
          </div>
        </div>
      )}

      {/* Bước 7: Chuyển sang máy chủ mới */}
      {currentStep === 7 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[7].title}</h3>
          <p className="muted small">{STEPS[7].hint}</p>
          <p className="muted small" style={{ color: '#b45309' }}>⚠ Chỉ thực hiện khi chủ sở hữu đã phê duyệt. Tránh hai máy chủ cùng ghi dữ liệu đồng thời.</p>
          <div className="form">
            <label className="checkbox">
              <input type="checkbox" checked={ownerApproved} onChange={(e) => setOwnerApproved(e.target.checked)} />
              Tôi xác nhận đã có phê duyệt cutover của chủ sở hữu nền tảng.
            </label>
            <label>Mã tham chiếu phê duyệt của chủ sở hữu
              <input value={evidence.ownerApprovalReference} onChange={setEvidenceField('ownerApprovalReference')} placeholder="Mã yêu cầu / biên bản phê duyệt" required />
            </label>
            <label>Mã tham chiếu biên bản cutover
              <input value={evidence.cutoverReference} onChange={setEvidenceField('cutoverReference')} placeholder="Nhật ký chuyển lưu lượng / xác nhận DNS" required />
            </label>
          </div>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn" disabled={busy || !ownerApproved || !evidence.ownerApprovalReference.trim()}
              onClick={() => void updateStep(7, 'running', { owner_approval_reference: evidence.ownerApprovalReference.trim() })}>
              Bắt đầu cutover đã được phê duyệt
            </button>
            <button className="btn primary" disabled={busy || !cutoverStarted || !ownerApproved || !evidence.ownerApprovalReference.trim() || !evidence.cutoverReference.trim()}
              onClick={() => void updateStep(7, 'ok', { owner_approval_reference: evidence.ownerApprovalReference.trim(), cutover_reference: evidence.cutoverReference.trim() }).then((ok) => { if (ok) setCurrentStep(8); })}>
              Ghi nhận cutover hoàn tất
            </button>
            <button className="btn" onClick={() => setCurrentStep(6)}>Trở lại</button>
            <button className="btn danger" disabled={!cutoverStarted} onClick={() => setCurrentStep(8)}>Chuyển sang khôi phục máy chủ cũ</button>
          </div>
        </div>
      )}

      {/* Bước 8: Khôi phục máy chủ cũ */}
      {currentStep === 8 && job && (
        <div className="migration-step-panel">
          <h3>{STEPS[8].title}</h3>
          <p className="muted small">{STEPS[8].hint}</p>
          <label>Mã tham chiếu biên bản khôi phục máy chủ cũ
            <input value={evidence.rollbackReference} onChange={setEvidenceField('rollbackReference')} placeholder="ID tác vụ / nhật ký rollback và đối chiếu dữ liệu" required />
          </label>
          <div className="migration-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn danger" disabled={busy || !cutoverStarted || !evidence.rollbackReference.trim()}
              onClick={() => void updateStep(8, 'ok', { rollback_reference: evidence.rollbackReference.trim() })}>
              Ghi nhận rollback đã hoàn tất
            </button>
            <button className="btn" onClick={() => setCurrentStep(7)}>Trở lại bước chuyển máy chủ</button>
          </div>
        </div>
      )}

      {/* Chi tiết job + các bước */}
      {job && (
        <div className="migration-job-detail">
          <h3>Chi tiết tác vụ di dời</h3>
          <div className="migration-job-meta">
            <span><b>Mã tác vụ:</b> {job.id}</span>
            <span><b>Phạm vi:</b> {SCOPES[job.scope]}</span>
            <span><b>Trạng thái:</b> {({draft:'Bản nháp',running:'Đang thực hiện',checking:'Đang kiểm tra',planned:'Đã lập kế hoạch',backing_up:'Đang sao lưu',dry_run:'Đã chạy thử',migrating:'Đang di dời',testing:'Đang kiểm thử',cutover:'Đang cutover',done:'Hoàn tất',rolled_back:'Đã rollback',failed:'Thất bại',cancelled:'Đã hủy',pending:'Chờ thực hiện'} as Record<string,string>)[job.status] ?? job.status}</span>
          </div>
          <h4>Các bước</h4>
          <ul className="list">
            {steps.map((s) => (
              <li key={s.step_number} className="item">
                <div className="item-head">
                  <div>
                    <b>Bước {s.step_number} - {s.step_name}</b>
                    <span className={`migration-step-badge ${s.status}`}>{({ok:'Đạt',failed:'Thất bại',pending:'Chờ thực hiện',running:'Đang thực hiện'} as Record<string,string>)[s.status] ?? s.status}</span>
                  </div>
                  <div className="actions" style={{ gap: 6 }}>
                    {s.status === 'ok' && (
                      <button
                        className="btn small link"
                        disabled={busy}
                        onClick={() => void updateStep(s.step_number, 'pending')}
                        title="Đặt lại bước về trạng thái chờ thực hiện"
                      >
                        Chưa làm
                      </button>
                    )}
                  </div>
                </div>
                {s.error_message && <div className="muted small error-text">{s.error_message}</div>}
              </li>
            ))}
          </ul>
          {tenants.length > 0 && (
            <div className="migration-selected">
              <b>Nhà xe trong phạm vi:</b> {tenants.map((t) => t.tenant_id + ' (' + (({active:'Hoạt động',pending:'Chờ xử lý',suspended:'Tạm ngưng'} as Record<string,string>)[t.status] ?? t.status) + ')').join(', ')}
            </div>
          )}
          {assets.length > 0 && (
            <div className="migration-selected">
              <b>Tài sản hệ thống:</b> {assets.map((a) => a.asset_name + ' (' + a.asset_type + ') - ' + (({pending:'Chờ xử lý',completed:'Hoàn tất',failed:'Thất bại'} as Record<string,string>)[a.status] ?? a.status)).join(', ')}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
