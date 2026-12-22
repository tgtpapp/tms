// CameraDock sống trong TenantShell, ngoài vùng đổi tab màn hình.
// Đóng modal để sang màn hình khác chỉ chuyển ô hiển thị sang dock — luồng HLS/WHEP/MJPEG không bị kết nối lại.
import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react';
const BranchCamerasModal = lazy(() => import('./BranchCameras').then((m) => ({ default: m.BranchCamerasModal })));
import type { Permissions } from '../lib/permissions';
import { attachCameraSlot, detachCameraSlot, pruneUnauthorizedSessions, refreshCameraList, reopenPlaceCameraModal, stopAllCameraStreams } from '../lib/cameraLive';
import { cameraLiveState, onCameraLive } from '../lib/cameraLive';
import type { LiveStoreSnapshot } from '../lib/cameraLive';

// Increment-token thay timer bool: React StrictMode setup→cleanup→setup không được dừng phiên.
let dockLifeToken = 0;
let activeDockSessionKey: string | null = null;

function MiniCamSlot({ id, name, ch }: { id: string; name: string; ch: number }) {
  const [refEl, setRefEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!refEl) return;
    attachCameraSlot(id, refEl);
    return () => detachCameraSlot(id, refEl);
  }, [id, refEl]);
  return (
    <div className="cam-mini-item">
      <div className="cam-mini-name" title={name}>{ch}. {name}</div>
      <div className="cam-mini-screen" ref={setRefEl} />
    </div>
  );
}

export function CameraDock({ perms, sessionKey }: { perms: Permissions; sessionKey: string }) {
  const [st, setSt] = useState<LiveStoreSnapshot>(() => cameraLiveState());
  const [big, setBig] = useState(true);

  useEffect(() => onCameraLive(setSt), []);

  useLayoutEffect(() => {
    // Run before paint: don't leave a previously visible frame on screen after a permission revocation.
    pruneUnauthorizedSessions(
      (branchId, officeId) => perms.has('office.view', branchId, officeId),
      (branchId, officeId) => perms.has('office.edit', branchId, officeId),
    );
  }, [perms]);

  // Đồng bộ trạng thái is_active / xóa camera / thu hồi office.view kể cả khi modal đã đóng.
  // cam_list giữ nguyên session khi URL không đổi, nên polling không làm gián đoạn luồng đang phát.
  useEffect(() => {
    const group = st.group;
    if (!group || st.sessions.length === 0 || !perms.has('office.view', group.branchId, group.officeId)) return;
    let inFlight = false;
    const check = () => {
      if (inFlight || document.visibilityState !== 'visible' || navigator.onLine === false) return;
      inFlight = true;
      void refreshCameraList(group).finally(() => { inFlight = false; });
    };
    const timer = window.setInterval(check, 30_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [st.group, st.sessions.length, perms]);

  // Chỉ dọn phiên camera khi thật sự unmount TenantShell / đổi nhà xe hoặc tài khoản; không ở chu kỳ StrictMode.
  useLayoutEffect(() => {
    if (activeDockSessionKey !== null && activeDockSessionKey !== sessionKey) stopAllCameraStreams();
    activeDockSessionKey = sessionKey;
    dockLifeToken += 1;
    return () => {
      dockLifeToken += 1;
      const unmountToken = dockLifeToken;
      window.setTimeout(() => {
        if (dockLifeToken === unmountToken) {
          stopAllCameraStreams();
          if (activeDockSessionKey === sessionKey) activeDockSessionKey = null;
        }
      }, 250);
    };
  }, [sessionKey]);

  const hasSessions = !!st.group && st.sessions.length > 0;
  const showDock = !st.modalOpen && hasSessions;
  useEffect(() => {
    document.body.classList.toggle('has-cam-dock', showDock);
    document.body.classList.toggle('has-cam-dock-big', showDock && big);
    return () => {
      document.body.classList.remove('has-cam-dock');
      document.body.classList.remove('has-cam-dock-big');
    };
  }, [showDock, big]);

  if (st.modalOpen && st.group) {
    return (
      <Suspense fallback={<div className="cam-loading-modal" role="status">Đang mở Camera…</div>}>
        <BranchCamerasModal key={`${st.group.branchId}:${st.group.officeId ?? ''}`} group={st.group} perms={perms} />
      </Suspense>
    );
  }
  if (!showDock || !st.group) return null;

  const onlineCount = st.sessions.filter((s) => s.status === 'online').length;
  const canView = perms.has('office.view', st.group.branchId, st.group.officeId);
  return (
    <div className={`cam-dock${big ? ' big' : ''}`} role="region" aria-label="Luồng camera đang phát" data-testid="cam-dock">
      <div className="cam-dock-bar">
        <span className="cam-dock-title"><i className="fi fi-rr-video-camera" aria-hidden="true" /> {st.group.name}</span>
        <span className="cam-dock-cnt small">{onlineCount}/{st.sessions.length} Online</span>
        <div className="cam-dock-btns">
          <button type="button" className="btn small primary" data-testid="cam-dock-open" onClick={() => reopenPlaceCameraModal(canView)}>Mở lại</button>
          <button type="button" className="btn small" aria-label={big ? 'Thu nhỏ khung camera' : 'Phóng khung camera'}
                  onClick={() => setBig((b) => !b)}>
            <i className={`fi fi-rr-${big ? 'compress' : 'expand'}`} aria-hidden="true" />
          </button>
          <button type="button" className="btn small danger" data-testid="cam-dock-stop" onClick={stopAllCameraStreams}>Dừng tất cả</button>
        </div>
      </div>
      <div className={big ? 'cam-dock-body' : 'cam-dock-body cam-d-none'}>
        <div className="cam-dock-grid">
          {st.cams.map((c) => <MiniCamSlot key={c.id} id={c.id} name={c.name} ch={c.channel_no} />)}
        </div>
      </div>
    </div>
  );
}
