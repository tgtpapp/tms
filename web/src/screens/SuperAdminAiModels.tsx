import { useCallback, useEffect, useState } from 'react';
import { listPlatformAiModels, savePlatformAiModel, type PlatformAiModel } from '../lib/superAdmin';
import { formatPlatformError, platformCapabilityLabel } from '../lib/platformLocale';

const empty = {
  provider: 'gemini',
  model_id: '',
  capability: 'text' as PlatformAiModel['capability'],
  free_tier: false,
  enabled: false,
  fallback_priority: 100,
  free_source_url: null as string | null,
};

export function SuperAdminAiModels() {
  const [rows, setRows] = useState<PlatformAiModel[]>([]);
  const [form, setForm] = useState(empty);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(await listPlatformAiModels());
    } catch (e) {
      setError(formatPlatformError(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await savePlatformAiModel({ ...form, model_id: form.model_id.trim(), free_source_url: form.free_tier ? form.free_source_url?.trim() || null : null });
      setNotice('Đã lưu cấu hình mô hình. Thay đổi có hiệu lực ở các lượt xử lý tiếp theo.');
      setForm(empty);
      await refresh();
    } catch (e) {
      setError(formatPlatformError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card super-admin-section" aria-labelledby="platform-ai-models-title">
      <div className="section-heading">
        <div><h2 id="platform-ai-models-title">Danh mục nhà cung cấp và mô hình AI</h2><p>Chỉ mô hình đang bật và được Super Admin xác nhận thuộc hạn mức miễn phí mới được dùng làm phương án dự phòng tự động.</p></div>
        <button className="btn" type="button" onClick={() => void refresh()} disabled={loading}>Làm mới</button>
      </div>
      <div className="notice notice-warn" role="note">
        Hệ thống ưu tiên thử lần lượt các mô hình miễn phí đã được xác minh. Mô hình cấu hình riêng cho từng nhà xe chỉ được dùng sau cùng khi nhóm miễn phí hết hạn mức hoặc gặp lỗi tạm thời. Khóa API vẫn thuộc riêng nhà xe. Lưu ý: hạn mức miễn phí phụ thuộc dự án Google của từng nhà xe; nếu dự án đang ở gói trả phí, Google vẫn tính phí theo bảng giá tương ứng.
      </div>
      {error && <div className="notice notice-error" role="alert">{error}</div>}
      {notice && <div className="notice notice-success" role="status">{notice}</div>}

      <form onSubmit={(event) => void submit(event)} className="super-admin-form sa-ai-form" style={{ display: 'grid', gap: 12, padding: 'clamp(12px,2vw,16px)', border: '1px solid var(--sa-line)', borderRadius: 12 }}>
        <label>Nhà cung cấp<input required maxLength={40} pattern="[a-z][a-z0-9_\-]{1,39}" value={form.provider} onChange={(e) => setForm((v) => ({ ...v, provider: e.target.value }))} /></label>
        <label>Mã mô hình<input required maxLength={100} pattern="[a-z0-9][a-z0-9._\-]{0,99}" value={form.model_id} onChange={(e) => setForm((v) => ({ ...v, model_id: e.target.value }))} placeholder="gemini-3.5-flash-lite" /></label>
        <label>Năng lực<select value={form.capability} onChange={(e) => setForm((v) => ({ ...v, capability: e.target.value as PlatformAiModel['capability'] }))}><option value="text">Văn bản</option><option value="image">Hình ảnh</option><option value="audio">Âm thanh</option><option value="embedding">Mô hình vector nhúng</option></select></label>
        <label>Thứ tự ưu tiên dự phòng<input type="number" min={0} max={10000} value={form.fallback_priority} onChange={(e) => setForm((v) => ({ ...v, fallback_priority: Number(e.target.value) }))} /></label>
        <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={form.enabled} onChange={(e) => setForm((v) => ({ ...v, enabled: e.target.checked }))} />Đang bật</label>
        <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={form.free_tier} onChange={(e) => setForm((v) => ({ ...v, free_tier: e.target.checked, free_source_url: e.target.checked ? v.free_source_url : null }))} />Đã xác minh thuộc hạn mức miễn phí</label>
        {form.free_tier && <label style={{ gridColumn: '1 / -1' }}>URL nguồn giá chính thức<input required type="url" pattern="https://.*" value={form.free_source_url ?? ''} onChange={(e) => setForm((v) => ({ ...v, free_source_url: e.target.value }))} placeholder="https://..." /></label>}
        <div style={{ gridColumn: 'auto', justifySelf: 'start' }}><button className="btn primary" type="submit" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu mô hình'}</button></div>
      </form>

      <p className="sa-table-hint" style={{ marginTop: 16 }}>Kéo ngang bảng để xem thêm cột →</p>
      <div className="sa-table-wrap">
        <table className="table sa-table-wide">
          <thead><tr><th>Nhà cung cấp / Mô hình</th><th>Năng lực</th><th>Hạn mức miễn phí</th><th>Trạng thái</th><th>Ưu tiên</th><th>Nguồn xác minh</th><th>Cập nhật</th><th>Thao tác</th></tr></thead>
          <tbody>
            {rows.map((row) => <tr key={row.id}>
              <td><strong>{row.provider}</strong><br /><code>{row.model_id}</code></td>
              <td>{platformCapabilityLabel(row.capability)}</td>
              <td>{row.free_tier ? 'Đã xác minh' : 'Chưa xác minh'}</td>
              <td>{row.enabled ? 'Bật' : 'Tắt'}</td>
              <td>{row.fallback_priority}</td>
              <td>{row.free_source_url ? <a href={row.free_source_url} target="_blank" rel="noreferrer">Nguồn HTTPS</a> : '—'}</td>
              <td>{row.updated_at ? new Date(row.updated_at).toLocaleString() : '—'}</td>
              <td><button className="btn" type="button" onClick={() => setForm({ provider: row.provider, model_id: row.model_id, capability: row.capability, free_tier: row.free_tier, enabled: row.enabled, fallback_priority: row.fallback_priority, free_source_url: row.free_source_url })}>Sửa</button></td>
            </tr>)}
            {!loading && rows.length === 0 && <tr><td colSpan={8}>Chưa có mô hình nào được đăng ký.</td></tr>}
          </tbody>
        </table>
      </div>
      {loading && <p role="status">Đang tải danh mục mô hình…</p>}
    </section>
  );
}
