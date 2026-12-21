import { useCallback, useEffect, useState } from 'react';
import { listPlatformAiModels, savePlatformAiModel, type PlatformAiModel } from '../lib/superAdmin';

const empty = {
  provider: 'gemini',
  model_id: '',
  capability: 'text' as PlatformAiModel['capability'],
  free_tier: false,
  enabled: false,
  fallback_priority: 100,
  free_source_url: null as string | null,
  free_verified_by: null as string | null,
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
      setError(e instanceof Error ? e.message : 'Không tải được danh mục model.');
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
      await savePlatformAiModel({
        ...form,
        model_id: form.model_id.trim(),
        free_source_url: form.free_tier ? form.free_source_url?.trim() || null : null,
      });
      setNotice('Đã lưu cấu hình model. Thay đổi có hiệu lực cho các lượt runtime tiếp theo.');
      setForm(empty);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không lưu được cấu hình model.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="super-admin-section" aria-labelledby="platform-ai-models-title">
      <div className="section-heading">
        <div>
          <h2 id="platform-ai-models-title">Danh mục Provider & Model AI</h2>
          <p>Chỉ model bật và được Super Admin xác nhận miễn phí mới được dùng làm dự phòng tự động.</p>
        </div>
        <button className="btn" type="button" onClick={() => void refresh()} disabled={loading}>
          Làm mới
        </button>
      </div>
      <div className="notice notice-warn" role="note">
        Xác nhận miễn phí là quyết định quản trị dựa trên nguồn giá chính thức. Hệ thống lưu URL nguồn và người xác nhận; không tự suy đoán mọi model của provider đều miễn phí.
      </div>
      {error && <div className="notice notice-error" role="alert">{error}</div>}
      {notice && <div className="notice notice-success" role="status">{notice}</div>}

      <form onSubmit={(event) => void submit(event)} className="super-admin-form" style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', padding: 16, border: '1px solid var(--line)', borderRadius: 12 }}>
        <label>Provider<input required maxLength={40} pattern="[a-z][a-z0-9_-]{1,39}" value={form.provider} onChange={(e) => setForm((v) => ({ ...v, provider: e.target.value }))} /></label>
        <label>Model ID<input required maxLength={100} pattern="[a-z0-9][a-z0-9._-]{0,99}" value={form.model_id} onChange={(e) => setForm((v) => ({ ...v, model_id: e.target.value }))} placeholder="gemini-3.5-flash-lite" /></label>
        <label>Năng lực<select value={form.capability} onChange={(e) => setForm((v) => ({ ...v, capability: e.target.value as PlatformAiModel['capability'] }))}><option value="text">Văn bản</option><option value="image">Hình ảnh</option><option value="audio">Âm thanh</option><option value="embedding">Embedding</option></select></label>
        <label>Ưu tiên fallback<input type="number" min={0} max={10000} value={form.fallback_priority} onChange={(e) => setForm((v) => ({ ...v, fallback_priority: Number(e.target.value) }))} /></label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={form.enabled} onChange={(e) => setForm((v) => ({ ...v, enabled: e.target.checked }))} />Đang bật</label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={form.free_tier} onChange={(e) => setForm((v) => ({ ...v, free_tier: e.target.checked, free_source_url: e.target.checked ? v.free_source_url : null }))} />Đã xác minh thuộc hạn mức miễn phí</label>
        {form.free_tier && <label style={{ gridColumn: '1 / -1' }}>URL nguồn giá chính thức<input required type="url" pattern="https://.*" value={form.free_source_url ?? ''} onChange={(e) => setForm((v) => ({ ...v, free_source_url: e.target.value }))} placeholder="https://..." /></label>}
        <div style={{ gridColumn: '1 / -1' }}><button className="btn primary" type="submit" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu model'}</button></div>
      </form>

      <div style={{ overflowX: 'auto', marginTop: 16 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Provider / Model</th>
              <th>Năng lực</th>
              <th>Free-tier</th>
              <th>Trạng thái</th>
              <th>Ưu tiên</th>
              <th>Nguồn xác minh</th>
              <th>Người xác minh</th>
              <th>Cập nhật</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <strong>{row.provider}</strong><br />
                  <code>{row.model_id}</code>
                </td>
                <td>{row.capability}</td>
                <td>{row.free_tier ? 'Đã xác minh' : 'Chưa xác minh'}</td>
                <td>{row.enabled ? 'Bật' : 'Tắt'}</td>
                <td>{row.fallback_priority}</td>
                <td>{row.free_source_url ? <a href={row.free_source_url} target="_blank" rel="noreferrer">Nguồn HTTPS</a> : '—'}</td>
                <td>{row.free_verified_by ? row.free_verified_by.slice(0, 8) : '—'}</td>
                <td>{row.updated_at ? new Date(row.updated_at).toLocaleString() : '—'}</td>
                <td>
                  <button
                    className="btn"
                    type="button"
                    onClick={() =>
                      setForm({
                        provider: row.provider,
                        model_id: row.model_id,
                        capability: row.capability,
                        free_tier: row.free_tier,
                        enabled: row.enabled,
                        fallback_priority: row.fallback_priority,
                        free_source_url: row.free_source_url,
                        free_verified_by: row.free_verified_by,
                      })
                    }
                  >
                    Sửa
                  </button>
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={9}>Chưa có model nào được đăng ký.</td>
              </tr>
            )}
            <tr>
              <td colSpan={9} className="muted small">
                Chỉ lưu tên model, cấp năng lực, trạng thái bật/tắt và nguồn xác minh miễn phí. Không lưu API key gốc; key gốc không bao giờ hiển thị trên giao diện.
              </td>
            </tr>
          </tbody>
        </table>
        {loading && <p role="status">Đang tải danh mục model…</p>}
      </div>
    </section>
  );
}
