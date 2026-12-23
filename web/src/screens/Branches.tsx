import { Modal } from '../components/Modal';
import { DeleteButton } from '../components/DeleteButton';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Permissions } from '../lib/permissions';
import { errMsg, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { openPlaceCameraModal } from '../lib/cameraLive';

interface Place {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  is_active: boolean;
}
type Branch = Place;
interface Office extends Place { branch_id: string }

const COLS = 'id, code, name, address, phone, is_active';
const EMPTY_FORM = { code: '', name: '', address: '', phone: '' };
type PlaceForm = typeof EMPTY_FORM;

function canViewPlaceInfo(perms: Permissions, branchId: string, officeId: string | null): boolean {
  // Show the info affordance only where the user has an effective place grant: branch grants
  // carry through to that branch's offices, and camera view/config grants are honored by scope.
  return perms.has('branch.view', branchId, null)
    || perms.has('branch.edit', branchId, null)
    || perms.has('office.view', branchId, officeId)
    || perms.has('office.edit', branchId, officeId);
}

function validatePlaceForm(f: PlaceForm): string {
  if (!f.code.trim()) return 'Vui lòng nhập mã chi nhánh/phòng vé.';
  if (f.code.trim().length > 40) return 'Mã tối đa 40 ký tự.';
  if (!f.name.trim()) return 'Vui lòng nhập tên chi nhánh/phòng vé.';
  if (f.name.trim().length > 120) return 'Tên tối đa 120 ký tự.';
  if (f.address.trim().length > 300) return 'Địa chỉ tối đa 300 ký tự.';
  if (f.phone.trim().length > 40) return 'Số điện thoại tối đa 40 ký tự.';
  return '';
}

function clean(f: PlaceForm) {
  return { code: f.code.trim(), name: f.name.trim(), address: f.address.trim() || null, phone: f.phone.trim() || null };
}

/** Chi nhánh & phòng vé: thêm, sửa, ngừng / mở hoạt động (không xóa). */
export function BranchesScreen({ perms }: { perms: Permissions }) {
  const toast = useToast();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [offices, setOffices] = useState<Office[]>([]);
  const [showInactive, setShowInactive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError('');
    try {
      const [b, o] = await Promise.all([
        supabase.from('branches').select(COLS).order('code'),
        supabase.from('ticket_offices').select(`${COLS}, branch_id`).order('code'),
      ]);
      if (seq !== loadSeq.current) return;
      if (b.error || o.error) throw new Error((b.error ?? o.error)!.message);
      setBranches((b.data ?? []) as Branch[]);
      setOffices((o.data ?? []) as Office[]);
    } catch (error) {
      if (seq !== loadSeq.current) return;
      const message = errMsg(error);
      setLoadError(message);
      toast('error', message);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(table: 'branches' | 'ticket_offices', id: string | null, values: Record<string, unknown>, okText: string) {
    try {
      const q = id ? supabase.from(table).update(values).eq('id', id).select('id') : supabase.from(table).insert(values).select('id');
      const { data, error } = await q;
      if (error) {
        toast('error', error.code === '23505' ? 'Mã đã tồn tại' : error.code === '42501' ? 'Không có quyền' : error.message);
        return false;
      }
      if (!data || data.length === 0) {
        toast('error', 'Không có quyền hoặc không tìm thấy');
        return false;
      }
      toast('ok', okText);
      await load();
      return true;
    } catch (error) {
      toast('error', errMsg(error));
      return false;
    }
  }

  const visible = (p: Place) => showInactive || p.is_active;
  const inactiveCount = branches.filter((b) => !b.is_active).length + offices.filter((o) => !o.is_active).length;

  return (
    <>
      {perms.has('branch.add') && (
        <PlaceFormCard title="Thêm chi nhánh" submitLabel="Thêm chi nhánh"
                       onSubmit={(f) => save('branches', null, clean(f), `Đã thêm chi nhánh ${f.name}`)} />
      )}
      <section className="card">
        <div className="item-head">
          {loading && <span className="small muted" role="status">Đang tải danh sách…</span>}
          <h2>Chi nhánh ({branches.filter((b) => b.is_active).length})</h2>
          {inactiveCount > 0 && (
            <button className="btn small" onClick={() => setShowInactive(!showInactive)}>
              {showInactive ? 'Ẩn mục ngừng hoạt động' : `Hiện mục ngừng hoạt động (${inactiveCount})`}
            </button>
          )}
        </div>
        {loadError && <div className="cam-error-box" role="alert"><span>{loadError}</span><button type="button" className="btn small" onClick={() => void load()}>Thử tải lại</button></div>}
        {!loading && !loadError && branches.length === 0 && <p className="muted">Chưa có chi nhánh.</p>}
        <ul className="list">
          {branches.filter(visible).map((b) => (
            <li key={b.id} className="item">
              <PlaceRow place={b} canEdit={perms.has('branch.edit', b.id)} canDelete={perms.has('branch.delete', b.id)}
                        canViewInfo={canViewPlaceInfo(perms, b.id, null)}
                        canViewCamera={perms.has('office.view', b.id, null)}
                        canEditCamera={perms.has('office.edit', b.id, null)}
                        onOpenCamera={(initialTab) => openPlaceCameraModal(
                          { id: b.id, code: b.code, name: b.name, address: b.address, phone: b.phone, is_active: b.is_active, kind: 'branch', branchId: b.id, officeId: null },
                          initialTab, perms.has('office.view', b.id, null))}
                        onSave={(f) => save('branches', b.id, clean(f), 'Đã lưu chi nhánh')}
                        onToggle={() => save('branches', b.id, { is_active: !b.is_active },
                                             b.is_active ? 'Đã ngừng hoạt động chi nhánh' : 'Đã mở lại chi nhánh')}
                        kind="branch" onDeleted={load} />
              <div className="sub">
                <div className="muted small">Phòng vé</div>
                <ul className="list">
                  {offices.filter((o) => o.branch_id === b.id && visible(o)).map((o) => (
                    <li key={o.id} className="item sub-item">
                      <PlaceRow place={o} canEdit={perms.has('office.edit', b.id, o.id)} canDelete={perms.has('office.delete', b.id, o.id)}
                                canViewInfo={canViewPlaceInfo(perms, o.branch_id, o.id)}
                                canViewCamera={perms.has('office.view', o.branch_id, o.id)}
                                canEditCamera={perms.has('office.edit', o.branch_id, o.id)}
                                onOpenCamera={(initialTab) => openPlaceCameraModal(
                                  { id: o.id, code: o.code, name: o.name, address: o.address, phone: o.phone, is_active: o.is_active, kind: 'office', branchId: o.branch_id, officeId: o.id, branchName: b.name },
                                  initialTab, perms.has('office.view', o.branch_id, o.id))}
                                onSave={(f) => save('ticket_offices', o.id, clean(f), 'Đã lưu phòng vé')}
                                onToggle={() => save('ticket_offices', o.id, { is_active: !o.is_active },
                                                     o.is_active ? 'Đã ngừng hoạt động phòng vé' : 'Đã mở lại phòng vé')}
                                kind="office" onDeleted={load} />
                    </li>
                  ))}
                </ul>
                {perms.has('office.add', b.id) && b.is_active && (
                  <PlaceFormCard title={`Thêm phòng vé cho ${b.name}`} submitLabel="Thêm phòng vé" compact
                                 onSubmit={(f) => save('ticket_offices', null, { ...clean(f), branch_id: b.id },
                                                       `Đã thêm phòng vé ${f.name}`)} />
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function PlaceFields({ f, setF }: { f: PlaceForm; setF: (f: PlaceForm) => void }) {
  return (
    <div className="grid2">
      <label>Mã<input value={f.code} maxLength={40} onChange={(e) => setF({ ...f, code: e.target.value })} required /></label>
      <label>Tên<input value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
      <label>Địa chỉ<input value={f.address} maxLength={300} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
      <label>Điện thoại<input value={f.phone} maxLength={40} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" /></label>
    </div>
  );
}

function PlaceFormCard(props: { title: string; submitLabel: string; compact?: boolean; onSubmit: (f: PlaceForm) => Promise<boolean> }) {
  const [f, setF] = useState<PlaceForm>(EMPTY_FORM);
  const [open, setOpen] = useState(!props.compact);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    const validation = validatePlaceForm(f);
    if (validation) { setFormError(validation); return; }
    setBusy(true); setFormError('');
    try { const ok = await props.onSubmit(f); if (ok) setF(EMPTY_FORM); }
    catch (error) { setFormError(errMsg(error)); }
    finally { setBusy(false); }
  }

  if (!open) return <button className="btn small" onClick={() => setOpen(true)}>+ {props.submitLabel}</button>;
  return (
    <form className={props.compact ? 'form inline-block' : 'card form'} onSubmit={submit}>
      <h3>{props.title}</h3>
      {formError && <p className="error-text small" role="alert">{formError}</p>}
      <PlaceFields f={f} setF={(next) => { setF(next); setFormError(''); }} />
      <div className="actions">
        <button className="btn primary" disabled={busy}>{props.submitLabel}</button>
        {props.compact && <button type="button" className="btn link" onClick={() => setOpen(false)}>Đóng</button>}
      </div>
    </form>
  );
}

function PlaceRow(props: { place: Place; canEdit: boolean; canViewInfo: boolean; canViewCamera: boolean; canEditCamera: boolean;
  onOpenCamera: (initialTab: 'camera' | 'info') => void;
  onSave: (f: PlaceForm) => Promise<boolean>; onToggle: () => Promise<boolean>; canDelete: boolean;
  kind: 'branch' | 'office'; onDeleted: () => Promise<void> }) {
  const { place, canEdit, canDelete, canViewInfo, canViewCamera, canEditCamera, onOpenCamera } = props;
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState<PlaceForm>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  if (editing) {
    return (
      <Modal wide title={`Sửa ${place.name}`} onClose={() => setEditing(false)}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const validation = validatePlaceForm(f);
        if (validation) { setFormError(validation); return; }
        setBusy(true);
        try { if (await props.onSave(f)) setEditing(false); }
        finally { setBusy(false); }
      }}>
        {formError && <p className="error-text small" role="alert">{formError}</p>}
        <PlaceFields f={f} setF={(next) => { setF(next); setFormError(''); }} />
        <div className="actions">
          <button className="btn small primary" disabled={busy}>Lưu</button>
          <button type="button" className="btn small link" onClick={() => setEditing(false)}>Hủy</button>
        </div>
      </form>
      </Modal>
    );
  }

  return (
    <div className="item-head branch-place-row">
      <div>
        <b>{place.name}</b> <span className="muted small">· {place.code}</span>
        {!place.is_active && <span className="badge locked">Ngừng hoạt động</span>}
        <div className="muted small">{[place.address, place.phone].filter(Boolean).join(' · ')}</div>
      </div>
      <div className="actions branch-place-actions">
        {(canViewCamera || canEditCamera) && (
          <button className="btn small primary" data-testid="open-camera" onClick={() => onOpenCamera(canViewCamera ? 'camera' : 'info')}>
            <i className="fi fi-rr-camera" aria-hidden="true" /> Camera
          </button>
        )}
        {canViewInfo && (
          <button className="btn small" data-testid="open-place-info" onClick={() => onOpenCamera('info')}>
            <i className="fi fi-rr-info" aria-hidden="true" /> Thông tin
          </button>
        )}
        {canEdit && (
          <>
            <button className="btn small secondary" onClick={() => {
              setF({ code: place.code, name: place.name, address: place.address ?? '', phone: place.phone ?? '' });
              setFormError('');
              setEditing(true);
            }}>Sửa</button>
            <button className="btn small" disabled={busy} onClick={async () => {
              setBusy(true);
              try { await props.onToggle(); } finally { setBusy(false); }
            }}>{place.is_active ? 'Ngừng hoạt động' : 'Mở lại'}</button>
          </>
        )}
        {canDelete && <DeleteButton kind={props.kind} id={place.id} name={place.name} onDone={props.onDeleted} />}
      </div>
    </div>
  );
}
