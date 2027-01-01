/** Quản lý tài khoản Super Admin cấp nền tảng.
 * Chỉ tài khoản Chủ đầu tư tối cao được mời, phê duyệt, cấp quyền và thu hồi tài khoản phụ.
 * Quyền được kiểm tra lại tại RPC/Edge Function; giao diện không phải ranh giới bảo mật.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../lib/toast';
import {
  approvePlatformAdminInvite,
  invitePlatformAdmin,
  isPlatformOwner,
  lockPlatformAdminAccount,
  unlockPlatformAdminAccount,
  revokePlatformAdminAccount,
  listPlatformAdminAccounts,
  listPlatformAdminInvites,
  listPlatformAdminPermissionCatalog,
  setPlatformAdminPermissions,
  type PlatformAdminAccountRow,
  type PlatformAdminInviteRow,
  type PlatformAdminPermissionOption,
} from '../lib/superAdminAccounts';
import { formatPlatformError } from '../lib/platformLocale';
import { Modal } from '../components/Modal';

type PermissionTarget =
  | { kind: 'invite'; invite: PlatformAdminInviteRow }
  | { kind: 'account'; account: PlatformAdminAccountRow };

export function SuperAdminAccounts() {
  const toast = useToast();
  const [owner, setOwner] = useState(false);
  const [accounts, setAccounts] = useState<PlatformAdminAccountRow[]>([]);
  const [invites, setInvites] = useState<PlatformAdminInviteRow[]>([]);
  const [catalog, setCatalog] = useState<PlatformAdminPermissionOption[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [search, setSearch] = useState('');
  const [permissionTarget, setPermissionTarget] = useState<PermissionTarget | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [accountActionTarget, setAccountActionTarget] = useState<{
    kind: 'lock' | 'unlock' | 'revoke';
    account: PlatformAdminAccountRow;
  } | null>(null);
  const [accountActionReason, setAccountActionReason] = useState('');
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setBusy(true);
    setLoadError(null);
    try {
      const isOwner = await isPlatformOwner();
      if (mine !== seq.current) return;
      setOwner(isOwner);
      if (!isOwner) {
        setAccounts([]);
        setInvites([]);
        setCatalog([]);
        setLoadError('Chỉ tài khoản Chủ đầu tư tối cao được quản lý tài khoản Super Admin.');
        return;
      }
      const [accountRows, inviteRows, permissionRows] = await Promise.all([
        listPlatformAdminAccounts(),
        listPlatformAdminInvites(),
        listPlatformAdminPermissionCatalog(),
      ]);
      if (mine !== seq.current) return;
      setAccounts(accountRows);
      setInvites(inviteRows);
      setCatalog(permissionRows);
    } catch (error) {
      if (mine !== seq.current) return;
      const message = 'Không tải được dữ liệu quản lý tài khoản: ' + formatPlatformError(error);
      setLoadError(message);
      toast('error', message);
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
    return () => { seq.current += 1; };
  }, [load]);

  const filteredAccounts = useMemo(
    () => accounts.filter((row) => !search || row.email.toLowerCase().includes(search.toLowerCase())),
    [accounts, search],
  );
  const filteredInvites = useMemo(
    () => invites.filter((row) => !search || row.email.toLowerCase().includes(search.toLowerCase())),
    [invites, search],
  );

  async function sendInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = inviteEmail.trim().toLowerCase();
    if (!email) return;
    setSaving(true);
    try {
      await invitePlatformAdmin(email);
      toast('ok', 'Đã gửi lời mời xác minh email. Tài khoản chưa có quyền SA cho đến khi được Chủ đầu tư phê duyệt.');
      setInviteEmail('');
      await load();
    } catch (error) {
      toast('error', formatPlatformError(error));
    } finally {
      setSaving(false);
    }
  }

  function openInviteApproval(invite: PlatformAdminInviteRow) {
    setSelectedPermissions([]);
    setPermissionTarget({ kind: 'invite', invite });
  }

  function openAccountPermissions(account: PlatformAdminAccountRow) {
    setSelectedPermissions(account.permission_codes ?? []);
    setPermissionTarget({ kind: 'account', account });
  }

  async function savePermissionTarget() {
    if (!permissionTarget) return;
    setSaving(true);
    try {
      if (permissionTarget.kind === 'invite') {
        await approvePlatformAdminInvite(permissionTarget.invite.id, selectedPermissions);
        toast('ok', 'Đã phê duyệt tài khoản. Quyền chỉ gồm các phân hệ vừa chọn.');
      } else {
        await setPlatformAdminPermissions(permissionTarget.account.user_id, selectedPermissions);
        toast('ok', 'Đã cập nhật quyền Super Admin.');
      }
      setPermissionTarget(null);
      setSelectedPermissions([]);
      await load();
    } catch (error) {
      toast('error', formatPlatformError(error));
    } finally {
      setSaving(false);
    }
  }

  async function confirmAccountAction() {
    if (!accountActionTarget || !accountActionReason.trim()) return;
    const { kind, account } = accountActionTarget;
    const reason = accountActionReason.trim();
    setSaving(true);
    try {
      if (kind === 'lock') {
        await lockPlatformAdminAccount(account.user_id, reason);
        toast('ok', 'Đã tạm khóa tài khoản ' + account.email);
      } else if (kind === 'unlock') {
        await unlockPlatformAdminAccount(account.user_id, reason);
        toast('ok', 'Đã mở khóa tài khoản ' + account.email);
      } else {
        await revokePlatformAdminAccount(account.user_id, reason);
        toast('ok', 'Đã thu hồi quyền Super Admin của ' + account.email);
      }
      setAccountActionTarget(null);
      setAccountActionReason('');
      await load();
    } catch (error) {
      toast('error', formatPlatformError(error));
    } finally {
      setSaving(false);
    }
  }

  function togglePermission(code: string, checked: boolean) {
    setSelectedPermissions((current) => checked
      ? (current.includes(code) ? current : [...current, code])
      : current.filter((item) => item !== code));
  }

  const groupedPermissions = useMemo(() => {
    const groups = new Map<string, PlatformAdminPermissionOption[]>();
    for (const permission of catalog) {
      const rows = groups.get(permission.module_code) ?? [];
      rows.push(permission);
      groups.set(permission.module_code, rows);
    }
    return [...groups.entries()];
  }, [catalog]);

  if (!owner && !busy) {
    return (
      <section className="card">
        <h2>Quản lý tài khoản Super Admin</h2>
        <p role="alert" className="error-text">{loadError ?? 'Chỉ Chủ đầu tư tối cao được truy cập chức năng này.'}</p>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="item-head">
        <div>
          <h2>Quản lý tài khoản nền tảng</h2>
          <p className="muted small">Chỉ Chủ đầu tư tối cao được mời, phê duyệt, phân quyền và thu hồi tài khoản phụ.</p>
        </div>
        <button type="button" className="btn small" onClick={() => void load()} disabled={busy}>Tải lại</button>
      </div>

      {loadError && <p role="alert" className="error-text">{loadError}</p>}
      {busy && <p className="muted small">Đang đồng bộ danh sách tài khoản…</p>}

      <form className="form" onSubmit={(event) => void sendInvite(event)} style={{ margin: '14px 0 20px' }}>
        <h3>Mời tài khoản Super Admin phụ</h3>
        <p className="muted small">Hệ thống chỉ gửi email mời. Người nhận phải xác minh email và tự tạo mật khẩu; tài khoản vẫn bị chặn cho đến khi Chủ đầu tư phê duyệt và cấp quyền.</p>
        <label>Email cần mời
          <input
            type="email"
            autoComplete="email"
            value={inviteEmail}
            onChange={(event) => setInviteEmail(event.target.value)}
            placeholder="admin@donvi.vn"
            required
          />
        </label>
        <div>
          <button type="submit" className="btn primary" disabled={saving || !inviteEmail.trim()}>
            {saving ? 'Đang gửi lời mời…' : 'Gửi lời mời xác minh email'}
          </button>
        </div>
      </form>

      <h3>Lời mời đang chờ</h3>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Tìm theo email…"
          style={{ flex: 1, padding: '6px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: '0.9rem' }}
        />
        {search && <button type="button" className="btn small" onClick={() => setSearch('')}>Xóa</button>}
      </label>
      <table className="table">
        <thead><tr><th>Email</th><th>Trạng thái</th><th>Hết hạn</th><th>Thao tác</th></tr></thead>
        <tbody>
          {filteredInvites.length === 0 ? (
            <tr><td colSpan={4} className="muted">Không có lời mời đang chờ.</td></tr>
          ) : filteredInvites.map((invite) => {
            const expired = new Date(invite.expires_at).getTime() <= Date.now();
            const status = expired ? 'Đã hết hạn' : invite.status === 'sent' ? 'Đã gửi – chờ xác minh/phê duyệt' : invite.status === 'failed' ? 'Gửi thất bại' : 'Đang xử lý';
            return (
              <tr key={invite.id}>
                <td>{invite.email}</td>
                <td>{status}</td>
                <td>{new Date(invite.expires_at).toLocaleString('vi-VN')}</td>
                <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {invite.status === 'sent' && !expired && (
                    <button type="button" className="btn small primary" onClick={() => openInviteApproval(invite)}>
                      Phê duyệt & cấp quyền
                    </button>
                  )}
                  {(invite.status === 'failed' || expired) && (
                    <button type="button" className="btn small" disabled={saving} onClick={() => { setInviteEmail(invite.email); }}>
                      Điền email để mời lại
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h3 style={{ marginTop: 24 }}>Tài khoản Super Admin đã phê duyệt</h3>
      <table className="table">
        <thead><tr><th>Email đăng nhập</th><th>Ngày tạo</th><th>Trạng thái</th><th>Quyền được cấp</th><th>Thao tác</th></tr></thead>
        <tbody>
          {filteredAccounts.length === 0 ? (
            <tr><td colSpan={5} className="muted">Chưa có tài khoản phụ nào được phê duyệt.</td></tr>
          ) : filteredAccounts.map((account) => {
            const isRoot = account.is_owner;
            return (
              <tr key={account.user_id}>
                <td>{account.email}{isRoot && <span className="muted small"> · Chủ đầu tư tối cao</span>}</td>
                <td>{account.created_at ? new Date(account.created_at).toLocaleString('vi-VN') : '—'}</td>
                <td>{isRoot ? 'Tài khoản tối cao' : account.is_locked ? 'Đang tạm khóa' : 'Đang hoạt động'}</td>
                <td>{isRoot ? 'Toàn quyền tối cao' : account.permission_codes.length ? account.permission_codes.join(', ') : 'Chưa cấp quyền phân hệ'}</td>
                <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {!isRoot && (
                    <>
                      <button type="button" className="btn small" onClick={() => openAccountPermissions(account)}>Phân quyền</button>
                      <button type="button" className="btn small" disabled={saving} onClick={() => { setAccountActionTarget({ kind: account.is_locked ? 'unlock' : 'lock', account }); setAccountActionReason(''); }}>
                        {account.is_locked ? 'Mở khóa' : 'Tạm khóa'}
                      </button>
                      <button type="button" className="btn small danger" disabled={saving} onClick={() => { setAccountActionTarget({ kind: 'revoke', account }); setAccountActionReason(''); }}>Thu hồi</button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {permissionTarget && (
        <Modal
          title={permissionTarget.kind === 'invite' ? 'Phê duyệt tài khoản: ' + permissionTarget.invite.email : 'Phân quyền: ' + permissionTarget.account.email}
          onClose={() => { if (!saving) { setPermissionTarget(null); setSelectedPermissions([]); } }}
        >
          <div className="form">
            <p className="muted small">
              {permissionTarget.kind === 'invite'
                ? 'Chỉ phê duyệt khi người nhận đã xác minh email. Phải chọn ít nhất một quyền phân hệ; không chọn quyền nào thì hệ thống sẽ không phê duyệt.'
                : 'Thay đổi có hiệu lực phía máy chủ. Tài khoản phụ không thể tự cấp hoặc nâng quyền.'}
            </p>
            {groupedPermissions.map(([moduleCode, options]) => (
              <fieldset key={moduleCode} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 10 }}>
                <legend>{moduleCode}</legend>
                {options.map((option) => (
                  <label key={option.permission_code} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={selectedPermissions.includes(option.permission_code)}
                      onChange={(event) => togglePermission(option.permission_code, event.target.checked)}
                    />
                    <span>{option.display_name}</span>
                  </label>
                ))}
              </fieldset>
            ))}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn primary" disabled={saving || (permissionTarget.kind === 'invite' && selectedPermissions.length === 0)} onClick={() => void savePermissionTarget()}>
                {saving ? 'Đang lưu…' : permissionTarget.kind === 'invite' ? 'Phê duyệt tài khoản' : 'Lưu phân quyền'}
              </button>
              <button type="button" className="btn" disabled={saving} onClick={() => { setPermissionTarget(null); setSelectedPermissions([]); }}>Hủy</button>
            </div>
          </div>
        </Modal>
      )}

      {accountActionTarget && (
        <Modal
          title={
            (accountActionTarget.kind === 'lock' ? 'Tạm khóa tài khoản: '
              : accountActionTarget.kind === 'unlock' ? 'Mở khóa tài khoản: '
                : 'Thu hồi quyền Super Admin: ') + accountActionTarget.account.email
          }
          onClose={() => { if (!saving) { setAccountActionTarget(null); setAccountActionReason(''); } }}
        >
          <div className="form">
            <p>
              {accountActionTarget.kind === 'lock'
                ? <>Tạm khóa <b>{accountActionTarget.account.email}</b>. Membership và quyền được giữ nguyên; tài khoản không thể đăng nhập hoặc gọi các chức năng nền tảng cho đến khi được mở khóa.</>
                : accountActionTarget.kind === 'unlock'
                  ? <>Mở khóa <b>{accountActionTarget.account.email}</b>. Các quyền đã cấp trước đó sẽ được khôi phục.</>
                  : <>Thu hồi membership Super Admin của <b>{accountActionTarget.account.email}</b>. Muốn cấp lại, Chủ đầu tư phải thực hiện quy trình mời và phê duyệt mới.</>}
            </p>
            <label>Lý do (bắt buộc)
              <textarea value={accountActionReason} onChange={(event) => setAccountActionReason(event.target.value)} rows={3} required maxLength={500} />
            </label>
            <p className="muted small">Tài khoản Chủ đầu tư tối cao được bảo vệ ở tầng database và không thể bị khóa hoặc thu hồi.</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className={'btn primary' + (accountActionTarget.kind === 'revoke' ? ' danger' : '')}
                disabled={saving || !accountActionReason.trim()}
                onClick={() => void confirmAccountAction()}
              >
                {saving ? 'Đang xử lý…' : accountActionTarget.kind === 'lock' ? 'Xác nhận tạm khóa'
                  : accountActionTarget.kind === 'unlock' ? 'Xác nhận mở khóa' : 'Xác nhận thu hồi'}
              </button>
              <button type="button" className="btn" disabled={saving} onClick={() => { setAccountActionTarget(null); setAccountActionReason(''); }}>Hủy</button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
