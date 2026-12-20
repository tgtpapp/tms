/** Quản lý tài khoản Super Admin (5.C).
 *  Danh sách tài khoản Super Admin cấp nền tảng. Chỉ xem, không tự nâng quyền.
 *  Không đọc dữ liệu nghiệp vụ bên trong nhà xe.
 */
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../lib/toast';
import { listPlatformAdmins, type PlatformAdminRow } from '../lib/superAdmin';

export function SuperAdminAccounts() {
  const toast = useToast();
  const [rows, setRows] = useState<PlatformAdminRow[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setRows(await listPlatformAdmins());
    } catch (e) {
      toast('error', 'Không tải được danh sách tài khoản Super Admin: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="card">
      <div className="item-head">
        <h2>Tài khoản Super Admin</h2>
        <button className="btn small" onClick={() => void load()}>Tải lại</button>
      </div>
      {busy && <p className="muted small">Đang tải…</p>}
      <p className="muted small">
        Danh sách tài khoản có quyền Super Admin của nền tảng. Mỗi tài khoản được tạo trực tiếp trong Supabase Auth;
        Super Admin không tự nâng quyền và không tự cấp quyền Chủ nhà xe cho bất kỳ tài khoản nào.
      </p>
      <table className="table">
        <thead>
          <tr>
            <th>Email</th>
            <th>Tạo vào</th>
            <th>Quyền</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={3} className="muted">Chưa có tài khoản Super Admin nào.</td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.user_id}>
              <td>{r.email}</td>
              <td>{r.created_at ? new Date(r.created_at).toLocaleString('vi-VN') : '—'}</td>
              <td>Super Admin (nền tảng)</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
