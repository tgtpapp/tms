/** Super Admin AI Command Center – hiển thị chính xác model AI thực tế đang chạy.
 *  - Mỗi lần gọi AI được ghi nhật ký: provider + model + trạng thái fallback (PHẦN V.10).
 *  - Kỹ thuật chi tiết nằm riêng tại đây, tách biệt giao diện AI của tenant.
 *  - Không hiển thị nội dung prompt/response — chỉ metadata kỹ thuật.
 */
import { useEffect, useState } from 'react';
import { listAiModelLogs, geminiRotationList, type AiModelLog } from '../lib/superAdmin';
import { errMsg } from '../lib/superAdmin';

const FALLBACK_LABEL: Record<string, string> = {
  none: 'Không fallback',
  gemini_fallback: 'Fallback Gemini',
  openrouter_fallback: 'Fallback OpenRouter (miễn phí)',
  all_unavailable: 'Không có provider khả dụng',
};

function fmt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', { hour12: false });
}

export function SuperAdminAiCenter() {
  const [logs, setLogs] = useState<AiModelLog[]>([]);
  const [rotation, setRotation] = useState<{ model_id: string; priority: number; is_free_tier: boolean; is_paid: boolean; capability: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setBusy(true);
    setError('');
    try {
      const [ls, rot] = await Promise.all([listAiModelLogs(100), geminiRotationList()]);
      setLogs(ls);
      setRotation(rot.models ?? []);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void refresh(); }, []);

  return (
    <section className="super-admin-panel">
      <header className="row between">
        <div>
          <h2>AI Command Center</h2>
          <p className="muted small">
            Model AI thực tế đang chạy theo từng lần gọi. Fallback được ghi nhận chính xác —
            chỉ dùng model miễn phí đã xác minh.
          </p>
        </div>
        <button className="btn" onClick={refresh} disabled={busy}>{busy ? 'Đang tải…' : 'Làm mới'}</button>
      </header>

      {error && <div className="alert error">{error}</div>}

      <div className="card">
        <h3>Danh sách xoay vòng model Gemini (miễn phí)</h3>
        <p className="muted small">
          Thứ tự ưu tiên khi model hiện tại gặp quota/rate-limit. Neon/Carbon (trả phí) không được đưa vào.
        </p>
        {rotation.length === 0 ? (
          <p className="muted">Chưa có model xoay vòng.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>#</th><th>Model</th><th>Loại</th><th>Năng lực</th></tr>
              </thead>
              <tbody>
                {rotation.map((m) => (
                  <tr key={m.model_id}>
                    <td>{m.priority}</td>
                    <td><code>{m.model_id}</code></td>
                    <td>
                      {m.is_paid ? <span className="badge down">Trả phí — loại trừ</span>
                        : <span className="badge ok">Miễn phí</span>}
                    </td>
                    <td>{m.capability}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h3>Nhật ký model thực tế đang chạy</h3>
        <p className="muted small">Ghi nhận sau mỗi lần gọi AI thành công/thất bại.</p>
        {logs.length === 0 ? (
          <p className="muted">Chưa có nhật ký. Nhà xe gọi AI sẽ xuất hiện tại đây.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Thời điểm</th><th>Mục đích</th><th>Provider</th>
                  <th>Model thực tế</th><th>Fallback</th><th>Kết quả</th>
                </tr>
              </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="small">{fmt(l.created_at)}</td>
                  <td>{l.purpose}</td>
                  <td>{l.provider}</td>
                  <td><code>{l.model}</code></td>
                  <td>
                    <span className={`badge ${l.fallback_state === 'none' ? 'ok' : 'warn'}`}>
                      {FALLBACK_LABEL[l.fallback_state] ?? l.fallback_state}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${l.status === 'ok' ? 'ok' : 'down'}`}>
                      {l.status === 'ok' ? 'Thành công' : 'Lỗi'}
                    </span>
                  </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
