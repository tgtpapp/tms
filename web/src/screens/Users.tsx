import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { MIN_PASSWORD, PHONE_RE, weakPassword } from '../lib/login';
import type { Permissions } from '../lib/permissions';
import { adminUsers, errMsg, rpc, supabase, type AccountContext } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { PermMatrix } from '../components/PermMatrix';
import { Avatar, useAvatars } from '../components/StaffAvatar';
import { isPersonal } from './Roles';
import { Modal } from '../components/Modal';

interface UserRow { id: string; phone: string; full_name: string; status: 'active' | 'locked'; device_check: 'can' | 'khong' | null }
interface RoleRow { id: string; code: string; name: string }
interface UserRoleRow { id: string; user_id: string; role_id: string; scope_type: string; scope_id: string | null }
interface BranchRow { id: string; name: string }
interface OfficeRow { id: string; name: string; branch_id: string }

interface Data {
  users: UserRow[];
  roles: RoleRow[];
  userRoles: UserRoleRow[];
  branches: BranchRow[];
  offices: OfficeRow[];
  rolePerms: { role_id: string; permission_code: string }[];
  catalog: Set<string>;
}

const EMPTY: Data = { users: [], roles: [], userRoles: [], branches: [], offices: [], rolePerms: [], catalog: new Set() };

async function select<T>(table: string, columns: string, order: string): Promise<T[]> {
  const { data, error } = await supabase.from(table).select(columns).order(order);
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

/** Giá trị ô "Phạm vi": tenant | branch:<id> | ticket_office:<id> */
function parseScope(v: string): { scope_type: string; scope_id: string | null } {
  if (v === 'tenant') return { scope_type: 'tenant', scope_id: null };
  const [type, id] = v.split(':');
  return { scope_type: type, scope_id: id };
}

const NO_BRANCH = 'Chưa có chi nhánh';

export function UsersScreen({ ctx, perms }: { ctx: AccountContext; perms: Permissions }) {
  const toast = useToast();
  const [data, setData] = useState<Data>(EMPTY);
  const canManage = perms.has('user.edit');
  const canAdd = perms.has('user.add');
  const canPerm = perms.has('user.edit');

  const load = useCallback(async () => {
    try {
      const [users, roles, userRoles, branches, offices, rp, cat] = await Promise.all([
        select<UserRow>('app_users', 'id, phone, full_name, status, device_check', 'full_name'),
        select<RoleRow>('roles', 'id, code, name', 'created_at'),
        select<UserRoleRow>('user_roles', 'id, user_id, role_id, scope_type, scope_id', 'created_at'),
        select<BranchRow>('branches', 'id, name', 'name'),
        select<OfficeRow>('ticket_offices', 'id, name, branch_id', 'name'),
        select<{ role_id: string; permission_code: string }>('role_permissions', 'role_id, permission_code', 'role_id'),
        select<{ code: string }>('permissions', 'code', 'code'),
      ]);
      setData({ users, roles, userRoles, branches, offices, rolePerms: rp, catalog: new Set(cat.map((x) => x.code)) });
    } catch (e) {
      toast('error', errMsg(e));
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Ảnh đại diện lấy từ hồ sơ nhân viên / lái xe gắn với tài khoản (hoặc trùng số điện thoại); không có ảnh thì hiện chữ viết tắt.
  const avatars = useAvatars(ctx.tenant_id);
  const [staffOf, setStaffOf] = useState<Record<string, { id: string; branch: string | null }>>({});
  useEffect(() => {
    if (!data.users.length) return;
    void supabase.from('staff_members').select('id, user_id, phone, branch_id').then(({ data: rows }) => {
      const list = (rows ?? []) as { id: string; user_id: string | null; phone: string | null; branch_id: string | null }[];
      const m: Record<string, { id: string; branch: string | null }> = {};
      for (const u of data.users) {
        const s = list.find((x) => x.user_id === u.id) ?? list.find((x) => !x.user_id && x.phone === u.phone);
        if (s) m[u.id] = { id: s.id, branch: s.branch_id };
      }
      setStaffOf(m);
    });
  }, [data.users]);

  // Thẻ theo chi nhánh: theo hồ sơ nhân viên; chưa ghi thì theo chi nhánh / phòng vé của nhóm quyền. Chọn kiểu hiển thị thẻ / bảng, nhớ trên máy
  const branchOf = (id: string): string => {
    const own = staffOf[id]?.branch;
    if (own && data.branches.some((b) => b.id === own)) return own;
    for (const ur of data.userRoles.filter((r) => r.user_id === id)) {
      if (ur.scope_type === 'branch' && ur.scope_id) return ur.scope_id;
      if (ur.scope_type === 'ticket_office') { const o = data.offices.find((x) => x.id === ur.scope_id); if (o) return o.branch_id; }
    }
    return '-';
  };
  const branchName = (k: string) => data.branches.find((b) => b.id === k)?.name ?? NO_BRANCH;
  const depts = useMemo(() => {
    const m = new Map<string, { key: string; label: string; n: number }>();
    for (const u of data.users) {
      const key = branchOf(u.id);
      const t = m.get(key) ?? { key, label: branchName(key), n: 0 };
      t.n++;
      m.set(key, t);
    }
    return [...m.values()].sort((a, b) => Number(a.key === '-') - Number(b.key === '-') || a.label.localeCompare(b.label, 'vi'));
  }, [data, staffOf]);
  const [tab, setTab] = useState('');
  const cur = depts.some((t) => t.key === tab) ? tab : '';
  const shown = cur ? data.users.filter((u) => branchOf(u.id) === cur) : data.users;
  const [view, setViewState] = useState<'the' | 'bang'>(() => { try { return localStorage.getItem('tms-users-view') === 'bang' ? 'bang' : 'the'; } catch { return 'the'; } });
  const setView = (v: 'the' | 'bang') => { setViewState(v); try { localStorage.setItem('tms-users-view', v); } catch { /* bỏ qua */ } };

  const scopeLabel = useCallback((type: string, id: string | null) => {
    if (type === 'branch') return `CN ${data.branches.find((b) => b.id === id)?.name ?? '?'}`;
    if (type === 'ticket_office') return `PV ${data.offices.find((o) => o.id === id)?.name ?? '?'}`;
    return 'Toàn nhà xe';
  }, [data.branches, data.offices]);

  return (
    <>
      {canAdd && <CreateUserForm data={data} onCreated={load} />}
      <section className="card">
        <div className="item-head">
          <h2>Người dùng ({data.users.length})</h2>
          <div className="seg" role="tablist" aria-label="Kiểu hiển thị">
            {([['the', 'Thẻ'], ['bang', 'Bảng']] as const).map(([k, l]) =>
              <button key={k} type="button" role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}
          </div>
        </div>
        <div className="vx-tabs" role="tablist" aria-label="Chi nhánh">
          {[{ key: '', label: 'Tất cả', n: data.users.length }, ...depts].map((t) => (
            <button key={t.key || '*'} type="button" role="tab" aria-selected={cur === t.key} className={cur === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>
              {t.label} ({t.n})
            </button>
          ))}
        </div>
        {view === 'the' ? (
          <div className="nsx-emps">
            {shown.map((u) => (
              <UserItem key={u.id} view="the" dept={branchOf(u.id) === '-' ? '' : branchName(branchOf(u.id))} user={u} avatar={avatars[staffOf[u.id]?.id ?? '']} data={data} isSelf={u.id === ctx.user_id} canManage={canManage} canPerm={canPerm}
                        allowed={(c) => perms.has(c)} scopeLabel={scopeLabel} onChanged={load} />
            ))}
          </div>
        ) : (
          <table className="plist users-tbl">
            <thead><tr><th>Họ tên</th><th>Chi nhánh</th><th>Nhóm quyền</th><th>Trạng thái</th>{canManage && <th>Thao tác</th>}</tr></thead>
            <tbody>
              {shown.map((u) => (
                <UserItem key={u.id} view="bang" dept={branchName(branchOf(u.id))} user={u} avatar={avatars[staffOf[u.id]?.id ?? '']} data={data} isSelf={u.id === ctx.user_id} canManage={canManage} canPerm={canPerm}
                          allowed={(c) => perms.has(c)} scopeLabel={scopeLabel} onChanged={load} />
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function ScopeSelect({ data, value, onChange }: { data: Data; value: string; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Phạm vi">
      <option value="tenant">Toàn nhà xe</option>
      {data.branches.map((b) => <option key={b.id} value={`branch:${b.id}`}>Chi nhánh {b.name}</option>)}
      {data.offices.map((o) => <option key={o.id} value={`ticket_office:${o.id}`}>Phòng vé {o.name}</option>)}
    </select>
  );
}

function CreateUserForm({ data, onCreated }: { data: Data; onCreated: () => Promise<void> }) {
  const toast = useToast();
  const [f, setF] = useState({ fullName: '', phone: '', password: '', roleId: '', scope: 'tenant' });
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!PHONE_RE.test(f.phone)) return toast('error', 'Số điện thoại phải gồm 10 số, bắt đầu bằng 0');
    if (f.password.length < MIN_PASSWORD) return toast('error', `Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
    { const w = weakPassword(f.password); if (w) return toast('error', w); }
    setBusy(true);
    try {
      const scope = f.roleId ? parseScope(f.scope) : null;
      await adminUsers<{ user_id: string }>({
        action: 'create_user',
        phone: f.phone,
        full_name: f.fullName,
        password: f.password,
        ...(f.roleId && scope ? {
          role_id: f.roleId,
          scope_type: scope.scope_type,
          scope_id: scope.scope_id,
        } : {}),
      });
      toast('ok', `Đã tạo tài khoản ${f.fullName}`);
      setF({ fullName: '', phone: '', password: '', roleId: '', scope: 'tenant' });
      await onCreated();
    } catch (e2) {
      toast('error', errMsg(e2));
      await onCreated();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card form" onSubmit={submit}>
      <h2>Thêm người dùng</h2>
      <div className="grid2">
        <label>Họ tên
          <input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required />
        </label>
        <label>Số điện thoại
          <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value.trim() })} inputMode="tel" required />
        </label>
        <label>Mật khẩu ban đầu
          <input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })}
                 autoComplete="new-password" required />
        </label>
        <label>Nhóm quyền
          <select value={f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value })}>
            <option value="">(Chưa gán)</option>
            {data.roles.filter((r) => !isPersonal(r)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        {f.roleId && (
          <label>Phạm vi
            <ScopeSelect data={data} value={f.scope} onChange={(v) => setF({ ...f, scope: v })} />
          </label>
        )}
      </div>
      <button className="btn primary" disabled={busy}>{busy ? 'Đang tạo…' : 'Tạo tài khoản'}</button>
    </form>
  );
}

function UserItem(props: {
  user: UserRow; avatar?: string; view: 'the' | 'bang'; dept?: string; data: Data; isSelf: boolean; canManage: boolean; canPerm: boolean; allowed: (c: string) => boolean;
  scopeLabel: (type: string, id: string | null) => string; onChanged: () => Promise<void>;
}) {
  const { user, data, isSelf, canManage, scopeLabel, onChanged } = props;
  const toast = useToast();
  const [panel, setPanel] = useState<'none' | 'password' | 'role' | 'perm'>('none');
  const [rowOpen, setRowOpen] = useState(false);   // bảng trên màn hẹp: mở các thao tác ngay dưới dòng
  const narrow = useNarrow();
  const [newPassword, setNewPassword] = useState('');
  const [roleId, setRoleId] = useState('');
  const [scope, setScope] = useState('tenant');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const myRoles = useMemo(() => data.userRoles.filter((r) => r.user_id === user.id), [data.userRoles, user.id]);
  const canEdit = canManage && !isSelf;

  async function run(fn: () => Promise<unknown>, okText: string) {
    setBusy(true);
    try {
      await fn();
      toast('ok', okText);
      window.dispatchEvent(new Event('tms-quyen'));
      setPanel('none');
      await onChanged();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const name = (
    <div className="user-head">
      <Avatar name={user.full_name} url={props.avatar} />
      <div>
        <b>{user.full_name}</b> {isSelf && <span className="muted">(bạn)</span>}
        <div className="muted small">{user.phone}</div>
      </div>
    </div>
  );
  const badge = <span className={`badge ${user.status}`}>{user.status === 'active' ? 'Hoạt động' : 'Đã khóa'}</span>;
  const chips = (
      <div className="chips">
        {myRoles.length === 0 && <span className="muted small">Chưa có nhóm quyền</span>}
        {myRoles.map((ur) => {
          const r = data.roles.find((x) => x.id === ur.role_id);
          return (
          <span key={ur.id} className={`chip${r && isPersonal(r) ? ' chip-own' : ''}`}>
            {r ? (isPersonal(r) ? 'Quyền riêng' : r.name) : '?'} · {scopeLabel(ur.scope_type, ur.scope_id)}
            {canEdit && (
              <button className="chip-x" title="Gỡ khỏi nhóm" aria-label={`Gỡ ${r?.name ?? ''}`} disabled={busy}
                      onClick={() => void run(() => rpc('revoke_role', { p_user_role_id: ur.id }), 'Đã gỡ khỏi nhóm')}>×</button>
            )}
          </span>
          );
        })}
      </div>
  );
  const actions = canEdit ? (
        <div className="actions">
          <button className="btn small" disabled={busy} onClick={() => setPanel(panel === 'role' ? 'none' : 'role')}>Thêm vào nhóm</button>
          {!myRoles.some((ur) => data.roles.find((r) => r.id === ur.role_id)?.code === 'owner') && (
            <button className="btn small" disabled={busy} onClick={() => setPanel(panel === 'perm' ? 'none' : 'perm')}>Phân quyền {user.full_name}</button>
          )}
          <button className="btn small" disabled={busy} onClick={() => setPanel(panel === 'password' ? 'none' : 'password')}>Đặt lại mật khẩu</button>
          <label className="small">Duyệt thiết bị lạ
            <select value={user.device_check ?? ''} disabled={busy}
                    onChange={(e) => void run(() => rpc('set_user_device_check', { p_user_id: user.id, p_mode: e.target.value || null }), 'Đã lưu')}>
              <option value="">Theo cài đặt nhà xe</option>
              <option value="can">Luôn cần duyệt</option>
              <option value="khong">Không cần duyệt</option>
            </select>
          </label>
          <button className="btn small" disabled={busy}
                  onClick={() => void run(() => rpc('set_user_status', { p_user_id: user.id, p_status: user.status === 'active' ? 'locked' : 'active' }),
                                          user.status === 'active' ? 'Đã khóa tài khoản' : 'Đã mở khóa')}>
            {user.status === 'active' ? 'Khóa' : 'Mở khóa'}
          </button>
        </div>
  ) : null;
  const panels = (
    <>
      {panel === 'password' && (
        <form className="inline-form" onSubmit={(e) => {
          e.preventDefault();
          if (newPassword.length < MIN_PASSWORD) return toast('error', `Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
          { const w = weakPassword(newPassword); if (w) return toast('error', w); }
          void run(() => adminUsers({ action: 'reset_password', user_id: user.id, password: newPassword }), 'Đã đặt lại mật khẩu')
            .then(() => setNewPassword(''));
        }}>
          <input type="password" placeholder="Mật khẩu mới" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                 aria-label="Mật khẩu mới" autoComplete="new-password" required />
          <button className="btn small primary" disabled={busy}>Lưu</button>
        </form>
      )}
      {panel === 'role' && (
        <form className="inline-form" onSubmit={(e) => {
          e.preventDefault();
          const s = parseScope(scope);
          void run(() => rpc('assign_role', { p_user_id: user.id, p_role_id: roleId, p_scope_type: s.scope_type, p_scope_id: s.scope_id }),
                   'Đã thêm vào nhóm');
        }}>
          <select value={roleId} onChange={(e) => setRoleId(e.target.value)} aria-label="Nhóm quyền" required>
            <option value="">Chọn nhóm</option>
            {data.roles.filter((r) => !isPersonal(r)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <ScopeSelect data={data} value={scope} onChange={setScope} />
          <button className="btn small primary" disabled={busy}>Gán</button>
        </form>
      )}
      {panel === 'perm' && <UserPerms {...props} myRoles={myRoles} onDone={() => { setPanel('none'); void onChanged(); }} />}
    </>
  );

  if (props.view === 'bang') return (
    <>
      <tr>
        <td>{name}</td>
        <td>{props.dept}</td>
        <td>{chips}</td>
        <td>{badge}</td>
        {canManage && <td>{narrow ? <button type="button" className="btn small" aria-expanded={rowOpen} aria-label={`Thao tác ${user.full_name}`} onClick={() => setRowOpen(!rowOpen)}>{rowOpen ? 'Đóng' : 'Thao tác'}</button> : actions}</td>}
      </tr>
      {narrow && rowOpen && canManage && <tr className="users-panel"><td colSpan={5}>{chips}{actions}{panels}</td></tr>}
      {!(narrow && rowOpen) && panel !== 'none' && <tr className="users-panel"><td colSpan={canManage ? 5 : 4}>{panels}</td></tr>}
    </>
  );
  // Dạng thẻ giống Lái xe & Nhân viên: bấm thẻ mở cửa sổ nhóm quyền và thao tác
  const groups = myRoles.map((ur) => data.roles.find((x) => x.id === ur.role_id)).filter((r): r is RoleRow => !!r && !isPersonal(r)).map((r) => r.name);
  const dev = user.device_check === 'can' ? 'Luôn cần duyệt' : user.device_check === 'khong' ? 'Không cần duyệt' : 'Theo cài đặt nhà xe';
  return (
    <>
      <div className={`nsx-emp can${user.status === 'active' ? '' : ' off'}`} onClick={() => setOpen(true)}>
        <span className="nsx-emp-cov" />
        <span className="nsx-emp-ph"><Avatar name={user.full_name} url={props.avatar} size={112} /></span>
        <button type="button" className="nsx-emp-nm" aria-label={`Xem tài khoản ${user.full_name}`} onClick={(e) => { e.stopPropagation(); setOpen(true); }}>{user.full_name}</button>
        <span className="nsx-emp-rl">{[...new Set(groups)].join(', ') || 'Chưa có nhóm quyền'}</span>
        <span className="nsx-emp-tags">
          {props.dept && <span className="nsx-dtag">{props.dept}</span>}
          {user.status === 'active' ? <span className="nsx-stag ok">Hoạt động</span> : <span className="nsx-stag off">Đã khóa</span>}
          {isSelf && <span className="nsx-stag">Tôi</span>}
        </span>
        <span className="nsx-emp-ct">
          <a href={`tel:${user.phone}`} aria-label={`Gọi ${user.full_name} ${user.phone}`} onClick={(e) => e.stopPropagation()}>{user.phone}</a>
        </span>
        <span className="nsx-emp-ft">
          <span><small>Nhóm quyền</small>{myRoles.length}</span>
          <span><small>Thiết bị lạ</small>{dev}</span>
        </span>
      </div>
      {open && (
        <Modal xwide title={user.full_name} onClose={() => { setOpen(false); setPanel('none'); }}>
          <div className="item-head">{name}{badge}</div>
          {chips}
          {actions}
          {panels}
        </Modal>
      )}
    </>
  );
}

/** Bảng quyền của 1 người: hiện đủ quyền đang có (từ các nhóm + riêng), sửa được mọi ô.
 *  Tích thêm ngoài nhóm = quyền riêng; bỏ tích ô của nhóm = chặn riêng người này (người khác trong nhóm không ảnh hưởng). */
function UserPerms(props: {
  user: UserRow; data: Data; canPerm: boolean; allowed: (c: string) => boolean; myRoles: UserRoleRow[]; onDone: () => void;
}) {
  const { user, data, canPerm, allowed, myRoles, onDone } = props;
  const toast = useToast();
  const own = data.roles.find((r) => r.code === `rieng_${user.id.replace(/-/g, '').slice(0, 24)}`);
  const groupKey = myRoles.map((r) => r.role_id).filter((id) => id !== own?.id).sort().join(',');
  const inherited = useMemo(() => {
    const ids = new Set(groupKey.split(','));
    return new Set(data.rolePerms.filter((x) => ids.has(x.role_id)).map((x) => x.permission_code));
  }, [data.rolePerms, groupKey]);
  const [value, setValue] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void supabase.from('user_permission_denies').select('permission_code').eq('user_id', user.id).then(({ data: d }) => {
      const deny = new Set(((d ?? []) as { permission_code: string }[]).map((x) => x.permission_code));
      const mine = data.rolePerms.filter((x) => x.role_id === own?.id).map((x) => x.permission_code);
      setValue(new Set([...inherited, ...mine].filter((c) => !deny.has(c))));
    });
  }, [user.id, own?.id, data.rolePerms, inherited]);

  async function save() {
    if (!value) return;
    setBusy(true);
    try {
      await rpc('set_user_permissions', { p_user_id: user.id, p_grants: [...value].filter((c) => !inherited.has(c)), p_denies: [...inherited].filter((c) => !value.has(c)) });
      toast('ok', `Đã lưu quyền của ${user.full_name}`);
      window.dispatchEvent(new Event('tms-quyen'));
      onDone();
    } catch (e) { toast('error', errMsg(e)); } finally { setBusy(false); }
  }
  const groups = myRoles.filter((r) => r.role_id !== own?.id).map((r) => data.roles.find((x) => x.id === r.role_id)?.name).filter(Boolean).join(', ');
  return (
    <div className="sub">
      <p className="small muted">Quyền đang có của {user.full_name} (từ nhóm: {groups || 'chưa vào nhóm nào'}). Sửa được mọi ô:
        tích thêm là quyền riêng; bỏ tích ô của nhóm thì chỉ người này mất ô đó, người khác trong nhóm không ảnh hưởng.
        <span className="perm-key"><i className="k-inh" /> có từ nhóm <i className="k-own" /> quyền riêng <i className="k-deny" /> đã bỏ riêng</span></p>
      {value ? <PermMatrix catalog={data.catalog} value={value} onChange={setValue} allowed={allowed} inherited={inherited} readOnly={!canPerm} />
        : <p className="muted">Đang tải…</p>}
      {canPerm && <div className="actions"><button className="btn primary" disabled={busy || !value} onClick={() => void save()}>Lưu quyền {user.full_name}</button></div>}
    </div>
  );
}

/** Màn hình hẹp (điện thoại, tablet dọc): dùng để đổi bảng Người dùng sang nút Thao tác gọn. */
function useNarrow(q = '(max-width: 1024px)'): boolean {
  const [n, setN] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setN(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [q]);
  return n;
}
