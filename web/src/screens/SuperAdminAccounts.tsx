/** Quản lý tài khoản Super Admin (5.C).
 *  Danh sách tài khoản Super Admin cấp nền tảng. Chỉ xem, không tự nâng quyền.
 *  Không đọc dữ liệu nghiệp vụ bên trong nhà xe.
 *  Có thể thu hồi quyền Super Admin của tài khoản khác (không tự thu hồi mình).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/toast';
import { supabase } from '../lib/supabase';
import { listPlatformAdmins, lockAdmin, type PlatformAdminRow } from '../lib/superAdmin';
import { formatPlatformError } from '../lib/platformLocale';
import { Modal } from '../components/Modal';

export function SuperAdminAccounts() {
  const toast = useToast();
  const [rows, setRows] = useState<PlatformAdminRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locking, setLocking] = useState<string | null>(null);
  const [lockTarget, setLockTarget] = useState<{ user_id: string; email: string } | null>(null);
  const [lockReason, setLockReason] = useState('');
  const [search, setSearch] = useState('');
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setBusy(true);
    setLoadError(null);
    try {
      const [list, { data: session }] = await Promise.all([
        listPlatformAdmins(),
        supabase.auth.getSession(),
      ]);
      if (mine !== seq.current) return;
      setRows(list);
      setCurrentUserId(session?.session?.user.id ?? null);
    } catch (e) {
      if (mine !== seq.current) return;
      const message = 'Không tải được danh sách tài khoản Super Admin: ' + (formatPlatformError(e));
      setLoadError(message);
      toast('error', message);
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = rows.filter((r) => !search || r.email.toLowerCase().includes(search.toLowerCase()));
  const isSelf = (id: string) => currentUserId ? id === currentUserId : false;

  async function confirmLock() {
    if (!lockTarget) return;
    if (lockReason.trim() === '') return toast('error', 'Nhập lý do thu hồi quyền');
    setLocking(lockTarget.user_id);
    try {
      await lockAdmin(lockTarget.user_id, lockReason.trim());
      toast('ok', 'Đã thu hồi quyền Super Admin của ' + lockTarget.email);
      setLockTarget(null);
      setLockReason('');
      await load();
    } catch (e) {
      toast('error', formatPlatformError(e));
    } finally {
      setLocking(null);
    }
  }

  return (
    <section className="card">
      <div className="item-head">
        <h2>Danh sách tài khoản nền tảng</h2>
        <button className="btn small" onClick={() => void load()}>Tải lại</button>
      </div>
      {busy && <p className="muted small">Đang tải…</p>}
      <p className="muted small">
        Danh sách tài khoản có quyền Super Admin của nền tảng. Mỗi tài khoản được tạo trực tiếp trong Supabase Auth;
        Super Admin không tự nâng quyền và không tự cấp quyền Chủ nhà xe cho bất kỳ tài khoản nào.
      </p>
      <label style={{ display: 'flex', flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm theo email đăng nhập…"
          style={{ flex: 1, padding: '6px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: '0.9rem' }}
        />
        {search && (
          <button type="button" className="btn small" onClick={() => setSearch('')}>
            Xóa
          </button>
        )}
      </label>
      <p className="sa-table-hint">Kéo ngang bảng để xem thêm cột →</p>
      <div className="sa-table-wrap">
      <table className="table sa-table-compact">
        <thead>
          <tr>
            <th>Email đăng nhập</th>
            <th>Tạo vào</th>
            <th>Quyền</th>
            <th>Thao tác</th>
          </tr>
        </thead>
        <tbody>
          {loadError ? (
            <tr>
              <td colSpan={4} className="error-text">{loadError}</td>
            </tr>
          ) : filtered.length === 0 ? (
            <tr>
              <td colSpan={4} className="muted">Chưa có tài khoản Super Admin nào.</td>
            </tr>
          ) : null}
          {filtered.map((r) => (
            <tr key={r.user_id}>
              <td>{r.email}</td>
              <td>{r.created_at ? new Date(r.created_at).toLocaleString('vi-VN') : '—'}</td>
              <td>Super Admin (nền tảng)</td>
              <td>
                {!isSelf(r.user_id) && (
                  <button
                    className="btn small danger"
                    disabled={locking === r.user_id}
                    onClick={() => { setLockTarget(r); setLockReason(''); }}
                    title={'Thu hồi quyền Super Admin của ' + r.email}
                  >
                    {locking === r.user_id ? 'Đang xử lý…' : 'Thu hồi quyền'}
                  </button>
                )}
                {isSelf(r.user_id) && <span className="muted small">(bạn)</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {lockTarget && (
        <Modal
          title={'Thu hồi quyền Super Admin: ' + lockTarget.email}
          onClose={() => { setLockTarget(null); setLockReason(''); }}
        >
          <div className="form">
            <p>
              Bạn đang thu hồi quyền Super Admin của <b>{lockTarget.email}</b>. Tài khoản này sẽ không thể truy cập Trung tâm Kiểm soát Nền tảng.
            </p>
            <label>
              Lý do (bắt buộc)
              <textarea
                value={lockReason}
                onChange={(e) => setLockReason(e.target.value)}
                rows={3}
                required
              />
            </label>
            <p className="muted small">Hành động này sẽ được ghi vào nhật ký kiểm toán cấp nền tảng. Không thể thu hồi quyền của chính mình.</p>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button className="btn primary danger" disabled={busy || locking === lockTarget.user_id || lockReason.trim() === ''} onClick={confirmLock}>
                {locking === lockTarget.user_id ? 'Đang xử lý…' : 'Xác nhận thu hồi'}
              </button>
              <button className="btn" type="button" onClick={() => { setLockTarget(null); setLockReason(''); }}>
                Hủy
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
