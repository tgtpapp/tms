/**
 * Nhật ký kiểm toán cấp nền tảng.
 * Chỉ hiển thị các trường chi tiết đã được cho phép; không render JSON tùy ý vì có thể chứa bí mật.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/toast';
import { listPlatformAuditLogs, type PlatformAuditRow } from '../lib/superAdmin';
import { formatPlatformError, platformActionLabel, platformPlanLabel, platformStatusLabel } from '../lib/platformLocale';

const PAGE = 50;

const ACTION_LABEL: Record<string, string> = {
  insert: 'Thêm',
  create: 'Tạo',
  update: 'Cập nhật',
  delete: 'Xóa',
  approve: 'Duyệt',
  reject: 'Từ chối',
  lock: 'Tạm khóa tài khoản Super Admin',
  unlock: 'Mở khóa tài khoản Super Admin',
  revoke: 'Thu hồi tài khoản Super Admin',
  lock_admin: 'Thu hồi quyền Super Admin',
};

export function SuperAdminAudit() {
  const toast = useToast();
  const [rows, setRows] = useState<PlatformAuditRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [search, setSearch] = useState('');
  const seq = useRef(0);

  const load = useCallback((nextOffset: number) => {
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
        toast('error', 'Không tải được nhật ký kiểm toán: ' + formatPlatformError(e));
      })
      .finally(() => {
        if (mine === seq.current) setBusy(false);
      });
  }, [toast]);

  useEffect(() => {
    void load(0);
  }, [load]);

  const filtered = rows.filter((r) => {
    if (!search) return true;
    const s = search.toLowerCase();
    return (r.actor_email ?? '').toLowerCase().includes(s) ||
      r.entity.toLowerCase().includes(s) ||
      (r.entity_id ?? '').toLowerCase().includes(s) ||
      (r.action ?? '').toLowerCase().includes(s);
  });

  const actor = (r: PlatformAuditRow) => r.actor_email ?? r.actor_id ?? '—';
  const detailText = (r: PlatformAuditRow) => {
    if (!r.detail) return '';
    const d = r.detail as Record<string, unknown>;
    const parts: string[] = [];
    const add = (label: string, value: unknown) => {
      if (typeof value === 'string' && value.trim()) parts.push(label + ': ' + value.slice(0, 300));
      else if (typeof value === 'number' || typeof value === 'boolean') parts.push(label + ': ' + String(value));
    };
    // Allowlist: không stringify toàn bộ detail để tránh lộ API key, endpoint credential hoặc dữ liệu nhạy cảm.
    add('Trạng thái', platformStatusLabel(d.status));
    add('Lý do', d.reason);
    add('Ghi chú', d.note);
    add('Gói dịch vụ', typeof d.plan === 'string' ? platformPlanLabel(d.plan) : d.plan);
    add('Nhà cung cấp', d.provider);
    add('Mô hình AI', d.model);
    add('Đã cập nhật bí mật', d.secret_updated);
    add('Số ngày dùng thử', d.trial_days);
    if (d.old !== undefined || d.new !== undefined) {
      const oldValue = typeof d.old === 'string' || typeof d.old === 'number' || typeof d.old === 'boolean' ? String(d.old) : '[chi tiết]';
      const newValue = typeof d.new === 'string' || typeof d.new === 'number' || typeof d.new === 'boolean' ? String(d.new) : '[chi tiết]';
      parts.push('Cũ: ' + oldValue.slice(0, 200) + ' → mới: ' + newValue.slice(0, 200));
    }
    return parts.join(' · ');
  };

  return (
    <section className="card">
      <div className="item-head">
        <h2>Nhật ký kiểm toán – Nền tảng</h2>
        <button className="btn small" onClick={() => { setOffset(0); setSearch(''); void load(0); }}>Tải lại</button>
      </div>
      <p className="muted small">
        Ghi lại thao tác cấp nền tảng: người thực hiện, thời điểm, hành động, đối tượng và lý do.
        Chi tiết chỉ hiển thị theo danh sách trường an toàn; không hiển thị dữ liệu JSON hoặc khóa API tùy ý.
      </p>
      <label style={{ display: 'flex', flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm kiếm email, đối tượng, hành động…"
          style={{ flex: 1, padding: '6px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: '0.9rem' }}
        />
        {search && <button type="button" className="btn small" onClick={() => setSearch('')}>Xóa</button>}
      </label>
      {busy && <p className="muted small">Đang tải…</p>}
      <p className="sa-table-hint">Kéo ngang bảng để xem thêm cột →</p>
      <div className="sa-table-wrap">
      <table className="table sa-table-wide">
        <thead><tr>
          <th>Thời điểm</th><th>Người thực hiện</th><th>Hành động</th><th>Đối tượng</th><th>Mã đối tượng</th><th>Chi tiết</th>
        </tr></thead>
        <tbody>
          {filtered.length === 0 && <tr><td colSpan={6} className="muted">Chưa có sự kiện kiểm toán nào.</td></tr>}
          {filtered.map((r) => <tr key={r.id}>
            <td>{r.created_at ? new Date(r.created_at).toLocaleString('vi-VN') : '—'}</td>
            <td>{actor(r)}</td>
            <td>{ACTION_LABEL[r.action] ?? platformActionLabel(r.action)}</td>
            <td>{r.entity}</td>
            <td>{r.entity_id ?? '—'}</td>
            <td className="small">{detailText(r)}</td>
          </tr>)}
        </tbody>
      </table>
      </div>
      {!search && more && <button className="btn small" onClick={() => void load(offset)}>Xem thêm</button>}
    </section>
  );
}
