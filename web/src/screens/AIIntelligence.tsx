import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { Permissions } from '../lib/permissions';
import { dateAgo, intelCsv, METRIC_SETS, metricSuggestion, metricValue, qualityTone, QUALITY, RUN_QUALITY, validDates, type IntelHistory, type IntelRun } from '../lib/aiIntelligence';
import './AIIntelligence.css';

const fmt = (v?: string | null) => v ? new Date(v).toLocaleString('vi-VN') : '—';
const label = (code: string) => METRIC_SETS.find(([key]) => key === code)?.[1] ?? code;
function Badge({ q, children }: { q: string; children: React.ReactNode }) { return <span className={`tms-intel-badge is-${qualityTone(q)}`}>{children}</span>; }

export function AIIntelligenceScreen({ perms }: { perms?: Permissions | null }) {
  const canView = !!perms?.hasAnywhere('ai.intel.view');
  const canExport = !!perms?.hasAnywhere('ai.intel.export');
  const [set, setSet] = useState<string>('tong_quan');
  const [from, setFrom] = useState(() => dateAgo(30));
  const [to, setTo] = useState(() => dateAgo(0));
  const [route, setRoute] = useState('');
  const [branch, setBranch] = useState('');
  const [office, setOffice] = useState('');
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [offices, setOffices] = useState<{ id: string; name: string; branch_id: string }[]>([]);
  const [tenantWide, setTenantWide] = useState(false);
  const [vehicle, setVehicle] = useState('');
  const [routes, setRoutes] = useState<{ id: string; code: string; name: string; branch_id?: string | null; office_id?: string | null; branch_ids?: string[]; office_ids?: string[] }[]>([]);
  const [vehicles, setVehicles] = useState<{ id: string; plate: string; branch_id?: string | null; office_id?: string | null }[]>([]);
  const [history, setHistory] = useState<IntelHistory[]>([]);
  const [run, setRun] = useState<IntelRun | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');

  const historyLoad = useCallback(async () => {
    setLoading(true);
    const { data, error: err } = await supabase.rpc('ai_intel_history', { p_limit: 20 });
    if (err) setError(err.message); else setHistory(Array.isArray(data) ? data as IntelHistory[] : []);
    setLoading(false);
  }, []);
  useEffect(() => {
    if (!canView) return;
    void historyLoad();
    void supabase.rpc('ai_intel_scope_options').then(({ data, error: err }) => {
      if (err) { setError(err.message); return; }
      if (!data || typeof data !== 'object') return;
      setTenantWide(data.tenant_wide === true);
      setBranches(Array.isArray(data.branches) ? data.branches : []);
      setOffices(Array.isArray(data.offices) ? data.offices : []);
      setRoutes(Array.isArray(data.routes) ? data.routes : []);
      setVehicles(Array.isArray(data.vehicles) ? data.vehicles : []);
    });
  }, [canView, historyLoad]);

  async function detail(id: string) {
    const { data, error: err } = await supabase.rpc('ai_intel_get', { p_run_id: id });
    if (err) { setError(err.message); return; }
    if (!data || typeof data !== 'object' || !Array.isArray(data.metrics)) { setError('Kết quả phân tích không hợp lệ.'); return; }
    setRun(data as IntelRun);
  }
  async function calculate(e: React.FormEvent) {
    e.preventDefault();
    if (!canView || busy) return;
    if (!validDates(from, to)) { setError('Khoảng ngày không hợp lệ (tối đa 3 năm).'); return; }
    setBusy(true); setError(''); setExportError('');
    const scope = { ...(branch ? { branch_id: branch } : {}), ...(office ? { office_id: office } : {}), ...(route ? { route_id: route } : {}), ...(vehicle ? { vehicle_id: vehicle } : {}) };
    const { data, error: err } = await supabase.rpc('ai_intel_run', { p_metric_set: set, p_from: from, p_to: to, p_scope: scope });
    if (err) setError(err.message);
    else if (data && typeof data.run_id === 'string') {
      await detail(data.run_id);
      await historyLoad();
    } else setError('Máy chủ không trả mã lượt phân tích.');
    setBusy(false);
  }
  async function exportRun() {
    if (!run || !canExport || busy) return;
    setBusy(true); setExportError('');
    const { data, error: err } = await supabase.rpc('ai_intel_export', { p_run_id: run.run_id });
    if (err || !data || typeof data !== 'object' || !Array.isArray(data.metrics)) { setExportError(err?.message ?? 'Không xuất được báo cáo.'); setBusy(false); return; }
    const url = URL.createObjectURL(new Blob([intelCsv(data as IntelRun)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `tms-intelligence-${run.run_id}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBusy(false);
  }

  if (!canView) return <section className="tms-intel"><div className="tms-intel-empty" role="alert">Tài khoản chưa được cấp quyền xem phân tích (ai.intel.view).</div></section>;
  return <section className="tms-intel">
    <header className="tms-intel-head"><div><span className="tms-ai-kicker">TMS AI · PHASE 03.1</span><h2>Phân tích &amp; dự báo</h2><p>Số liệu nghiệp vụ có căn cứ; phân biệt rõ thực tế, ước tính và dự báo.</p></div><button className="btn small" type="button" disabled={loading || busy} onClick={() => void historyLoad()}>↻ Làm mới lịch sử</button></header>
    <form className="tms-intel-form" onSubmit={(e) => void calculate(e)}>
      <label>Bộ chỉ số<select value={set} onChange={(e) => setSet(e.target.value)}>{METRIC_SETS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
      <label>Từ ngày<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required /></label>
      <label>Đến ngày<input type="date" value={to} onChange={(e) => setTo(e.target.value)} required /></label>
      {(tenantWide || branches.length > 0) && <label>Chi nhánh (không bắt buộc)<select value={branch} onChange={(e) => { setBranch(e.target.value); setOffice(''); setRoute(''); setVehicle(''); }}><option value="">Tất cả chi nhánh được cấp quyền</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
      {offices.length > 0 && <label>Phòng vé (không bắt buộc)<select value={office} onChange={(e) => { setOffice(e.target.value); setRoute(''); setVehicle(''); }}><option value="">Tất cả phòng vé được cấp quyền</option>{offices.filter((o) => !branch || o.branch_id === branch).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
      <label>Tuyến (không bắt buộc)<select value={route} onChange={(e) => setRoute(e.target.value)}><option value="">Tất cả tuyến</option>{routes.filter((r) => !branch || r.branch_id === branch || r.branch_ids?.includes(branch) || !r.branch_id).filter((r) => !office || r.office_id === office || r.office_ids?.includes(office)).map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}</select></label>
      <label>Xe (không bắt buộc)<select value={vehicle} onChange={(e) => setVehicle(e.target.value)}><option value="">Tất cả xe</option>{vehicles.filter((v) => !branch || v.branch_id === branch || !v.branch_id).filter((v) => !office || v.office_id === office).map((v) => <option key={v.id} value={v.id}>{v.plate}</option>)}</select></label>
      <button className="btn primary" disabled={busy} type="submit">{busy ? 'Đang xử lý…' : 'Tính phân tích'}</button>
    </form>
    {error && <div className="tms-intel-empty is-error" role="alert">{error}</div>}
    {exportError && <div className="tms-intel-empty is-error" role="alert">{exportError}</div>}
    {run && <>
      <section className="tms-intel-panel"><div className="tms-intel-panel-head"><div><h3>{label(run.metric_set)}</h3><p>{run.from_date} → {run.to_date} · Tính lúc {fmt(run.as_of)}</p></div><div className="tms-intel-panel-actions"><Badge q={run.quality}>{RUN_QUALITY[run.quality] ?? run.quality}</Badge>{canExport && <button className="btn small" type="button" disabled={busy} onClick={() => void exportRun()}>Xuất CSV</button>}</div></div>
        <p>Độ phủ: {run.coverage == null ? 'Không xác định' : `${run.coverage}%`}. {run.conclusion ?? (run.quality === 'khong_du_du_lieu' ? 'Không đủ dữ liệu để kết luận; các chỉ số có căn cứ riêng vẫn được hiển thị.' : 'Đọc chỉ số cùng căn cứ và mức tin cậy.')}</p>
        <details><summary>Phạm vi dữ liệu</summary><pre>{JSON.stringify(run.scope ?? {}, null, 2)}</pre></details>
      </section>
      <div className="tms-intel-cards">{run.metrics.map((m) => <article className="tms-intel-card" key={m.metric}><div className="tms-intel-card-head"><h3>{m.label}</h3><Badge q={m.quality}>{QUALITY[m.quality] ?? m.quality}</Badge></div><strong className="tms-intel-value">{metricValue(m.value, m.unit)}</strong>
        {m.confidence !== null && <small>Độ tin cậy: {m.confidence}%</small>}
        {m.compare_prev !== null && <small>Cùng kỳ trước: {metricValue(m.compare_prev, m.unit)}</small>}
        {m.value !== null && m.quality !== 'khong_du_du_lieu' && <div className="tms-intel-chart" aria-label={`${m.label}: ${metricValue(m.value, m.unit)}`}><span style={{ width: `${Math.max(2, Math.min(100, Math.abs(m.value) / Math.max(1, ...run.metrics.filter((x) => x.unit === m.unit && x.value !== null).map((x) => Math.abs(x.value!))) * 100))}%` }} /></div>}
        {metricSuggestion(m) && <p>{metricSuggestion(m)}</p>}
        <details><summary>Căn cứ dữ liệu</summary><pre>{JSON.stringify(m.basis ?? {}, null, 2)}</pre></details>
      </article>)}</div>
      {run.metrics.length === 0 && <div className="tms-intel-empty">Không có chỉ số trong phạm vi và kỳ này; chưa thể kết luận.</div>}
      {run.factors.length > 0 && <section className="tms-intel-panel"><h3>Yếu tố ảnh hưởng</h3>{run.factors.map((f, i) => <article className="tms-intel-factor" key={`${f.factor}-${i}`}><strong>{f.detail}</strong><span>{f.impact === null ? 'Chưa định lượng' : metricValue(f.impact, f.impact_unit ?? 'so')}</span><details><summary>Căn cứ</summary><pre>{JSON.stringify(f.evidence, null, 2)}</pre></details></article>)}</section>}
    </>}
    <section className="tms-intel-panel"><div className="tms-intel-panel-head"><h3>Lịch sử phân tích</h3><span>{history.length} lượt gần nhất</span></div>{loading && history.length === 0 ? <p>Đang tải lịch sử…</p> : history.length === 0 ? <p>Chưa có lượt phân tích nào. Bấm “Tính phân tích” để tạo lượt từ dữ liệu thật.</p> : <div className="tms-intel-history">{history.map((h) => <button type="button" key={h.run_id} onClick={() => { setError(''); void detail(h.run_id); }} className={run?.run_id === h.run_id ? 'is-active' : ''}><strong>{label(h.metric_set)}</strong><span>{h.from_date} → {h.to_date}</span><Badge q={h.quality}>{RUN_QUALITY[h.quality] ?? h.quality}</Badge><small>{fmt(h.computed_at)}</small></button>)}</div>}</section>
  </section>;
}
