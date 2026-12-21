/** Quản lý tài khoản Super Admin (5.C).
 *  Danh sách tài khoản Super Admin cấp nền tảng. Chỉ xem, không tự nâng quyền.
 *  Không đọc dữ liệu nghiệp vụ bên trong nhà xe.
 *  Có thể thu hồi quyền Super Admin của tài khoản khác (không tự thu hồi mình).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/toast';
import { supabase } from '../lib/supabase';
import { listPlatformAdmins, lockAdmin, type PlatformAdminRow } from '../lib/superAdmin';
import { Modal } from '../components/Modal';

export function SuperAdminAccounts() {
  const toast = useToast();
  const [rows, setRows] = useState<PlatformAdminRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [locking, setLocking] = useState<string | null>(null);
  const [lockTarget, setLockTarget] = useState<{ user_id: string; email: string } | null>(null);
  const [lockReason, setLockReason] = useState('');
  const [search, setSearch] = useState('');
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentPhone, setCurrentPhone] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [phoneStage, setPhoneStage] = useState<'send' | 'verify'>('send');
  const [phoneBusy, setPhoneBusy] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setBusy(true);
    try {
      const [list, { data: session }, { data: userData }] = await Promise.all([
        listPlatformAdmins(),
        supabase.auth.getSession(),
        supabase.auth.getUser(),
      ]);
      if (mine !== seq.current) return;
      setRows(list);
      setCurrentUserId(session?.session?.user.id ?? null);
      setCurrentPhone(userData.user?.phone ?? '');
    } catch (e) {
      if (mine !== seq.current) return;
      toast('error', 'Không tải được danh sách tài khoản Super Admin: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = rows.filter((r) => !search || r.email.toLowerCase().includes(search.toLowerCase()));
  const isSelf = (id: string) => currentUserId ? id === currentUserId : false;

  function phoneE164(value: string): string {
    const digits = value.replace(/[^0-9]/g, '');
    if (digits.startsWith('84')) return '+' + digits;
    if (digits.startsWith('0')) return '+84' + digits.slice(1);
    return '';
  }

  async function sendPhoneLinkOtp() {
    const normalized = phoneE164(phone);
    if (!/^\\+84[0-9]{9}$/.test(normalized)) {
      toast('error', 'Nhập số điện thoại Việt Nam gồm 10 số, bắt đầu bằng 0.');
      return;
    }
    if (normalized === currentPhone) {
      toast('info', 'Số điện thoại này đã liên kết với tài khoản.');
      return;
    }
    setPhoneBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ phone: normalized });
      if (error) throw error;
      setPhoneStage('verify');
      toast('ok', 'Đã gửi OTP. Nhập mã SMS để hoàn tất liên kết số điện thoại.');
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Không gửi được OTP.');
    } finally {
      setPhoneBusy(false);
    }
  }

  async function verifyPhoneLinkOtp() {
    const normalized = phoneE164(phone);
    if (!/^\\+84[0-9]{9}$/.test(normalized) || !/^\\d{6,}$/.test(otp.trim())) {
      toast('error', 'Kiểm tra lại số điện thoại và mã OTP.');
      return;
    }
    setPhoneBusy(true);
    try {
      const { error } = await supabase.auth.verifyOtp({
        phone: normalized,
        token: otp.trim(),
        type: 'phone_change',
      });
      if (error) throw error;
      setCurrentPhone(normalized);
      setPhone('');
      setOtp('');
      setPhoneStage('send');
      toast('ok', 'Đã xác minh và liên kết số điện thoại với tài khoản Super Admin.');
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'OTP không hợp lệ hoặc đã hết hạn.');
    } finally {
      setPhoneBusy(false);
    }
  }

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
      toast('error', e instanceof Error ? e.message : 'Không thu hồi được quyền');
    } finally {
      setLocking(null);
    }
  }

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
      <div className="item" style={{ marginBottom: 16 }}>
        <h3>Liên kết số điện thoại cho tài khoản đang đăng nhập</h3>
        <p className="muted small">
          Số điện thoại chỉ được gắn vào tài khoản sau khi Supabase Auth xác minh OTP SMS.
          {currentPhone ? ` Đã liên kết: ${currentPhone}.` : ' Tài khoản chưa liên kết số điện thoại.'}
        </p>
        {phoneStage === 'send' ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              aria-label="Số điện thoại liên kết Super Admin"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0901234567"
              inputMode="tel"
              autoComplete="tel"
              style={{ flex: '1 1 220px', minWidth: 0 }}
            />
            <button type="button" className="btn small" disabled={phoneBusy} onClick={() => void sendPhoneLinkOtp()}>
              {phoneBusy ? 'Đang gửi…' : 'Gửi OTP liên kết'}
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input value={phone} readOnly aria-label="Số điện thoại chờ xác minh" style={{ flex: '1 1 180px', minWidth: 0 }} />
            <input
              aria-label="Mã OTP liên kết Super Admin"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              placeholder="Mã OTP SMS"
              inputMode="numeric"
              autoComplete="one-time-code"
              style={{ flex: '1 1 150px', minWidth: 0 }}
            />
            <button type="button" className="btn small primary" disabled={phoneBusy} onClick={() => void verifyPhoneLinkOtp()}>
              {phoneBusy ? 'Đang xác minh…' : 'Xác minh'}
            </button>
            <button type="button" className="btn small" disabled={phoneBusy} onClick={() => { setPhoneStage('send'); setOtp(''); }}>
              Hủy
            </button>
          </div>
        )}
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm kiếm email…"
          style={{ flex: 1, padding: '6px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: '0.9rem' }}
        />
        {search && (
          <button type="button" className="btn small" onClick={() => setSearch('')}>
            Xóa
          </button>
        )}
      </label>
      <table className="table">
        <thead>
          <tr>
            <th>Email</th>
            <th>Tạo vào</th>
            <th>Quyền</th>
            <th>Thao tác</th>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 && (
            <tr>
              <td colSpan={4} className="muted">Chưa có tài khoản Super Admin nào.</td>
            </tr>
          )}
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
