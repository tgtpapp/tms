/** Nhật ký kiểm toán cấp nền tảng (5.G).
 *  Ai làm gì, lúc nào, đối tượng gì, kết quả thành công/thất bại, lý do thay đổi.
 *  Chỉ đọc; người dùng thường không được sửa/xóa. Không hiển thị API key gốc hay bí mật.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/toast';
import { listPlatformAuditLogs, type PlatformAuditRow } from '../lib/superAdmin';

const PAGE = 50;

const ACTION_LABEL: Record<string, string> = {
  insert: 'Thêm',
  update: 'Sửa',
  delete: 'Xóa',
};

export function SuperAdminAudit() {
  const toast = useToast();
  const [rows, setRows] = useState<PlatformAuditRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const seq = useRef(0);

  const load = useCallback(
    (nextOffset: number) => {
      const mine = ++seq.current;
      setBusy(true);
      void listPlatformAuditLogs({ limit: PAGE, offset: nextOffset })
        .then((list) => {
          if (mine !== seq.current) return;
          setRows((cur) => (nextOffset === 0 ? list : [...cur, ...list]));
          setMore(list.length === PAGE);
          setOffset(nextOffset + list.length);
        })
        .catch((e) => {
          if (mine !== seq.current) return;
          toast('error', 'Không tải được nhật ký kiểm toán: ' + (e instanceof Error ? e.message : String(e)));
        })
        .finally(() => {
          if (mine === seq.current) setBusy(false);
        });
    },
    [toast]
  );

  useEffect(() => {
    void load(0);
  }, [load]);

  const actor = (r: PlatformAuditRow) => r.actor_email ?? r.actor_id ?? '—';
  const detailText = (r: PlatformAuditRow) => {
    if (!r.detail) return '';
    const d = r.detail as { status?: string; reason?: string; old?: unknown; new?: unknown };
    const parts: string[] = [];
    if (d.status) parts.push(`trạng thái: ${d.status}`);
    if (d.reason) parts.push(`lý do: ${d.reason}`);
    if (d.old !== undefined || d.new !== undefined) {
      parts.push(`cũ: ${JSON.stringify(d.old)} → mới: ${JSON.stringify(d.new)}`);
    }
    return parts.join(' · ');
  };

  return (
    <section className="card">
      <div className="item-head">
        <h2>Nhật ký kiểm toán – Nền tảng</h2>
        <button className="btn small" onClick={() => { setOffset(0); void load(0); }}>
          Tải lại
        </button>
      </div>
      <p className="muted small">
        Ghi lại từng thao tác cấp nền tảng: ai thực hiện, lúc nào, hành động, đối tượng, kết quả và lý do.
        Không ghi nội dung bí mật hoặc API key gốc. Người dùng thường không được sửa/xóa nhật ký.
      </p>
      {busy && <p className="muted small">Đang tải…</p>}
      <table className="table">
        <thead>
          <tr>
            <th>Thời điểm</th>
            <th>Người thực hiện</th>
            <th>Hành động</th>
            <th>Đối tượng</th>
            <th>Mã đối tượng</th>
            <th>Chi tiết</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={6} className="muted">Chưa có sự kiện kiểm toán nào.</td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.created_at ? new Date(r.created_at).toLocaleString('vi-VN') : '—'}</td>
              <td>{actor(r)}</td>
              <td>{ACTION_LABEL[r.action] ?? r.action}</td>
              <td>{r.entity}</td>
              <td>{r.entity_id ?? '—'}</td>
              <td className="small">{detailText(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {more && (
        <button className="btn small" onClick={() => void load(offset)}>
          Xem thêm
        </button>
      )}
    </section>
  );
}
