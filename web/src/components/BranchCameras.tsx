import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { Modal } from './Modal';
import type { Permissions } from '../lib/permissions';
import { supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import {
  DMSS_ANDROID_PACKAGE, DMSS_APP_STORE_URL, DMSS_PLAY_STORE_URL,
  PROTOCOL_OPTIONS, SPLIT_OPTIONS,
  buildCameraPayload, buildDmssAndroidIntentUrl, buildGatewayStreamUrl, buildSystemQrUrl,
  cameraFormFromConfig, emptyCameraForm, friendlyRpcError, platformHint,
  protocolLabel, snapshotFileName, splitColumns, splitSlotCount, validateCameraForm,
} from '../lib/camera';
import type { CameraFormState, CameraProtocol, CameraProxyMode, PlaceCamera } from '../lib/camera';
import {
  attachCameraSlot, closePlaceCameraModal, detachCameraSlot, getCameraLayerElement, getCameraMediaElement,
  manualReloadCameraStreams, openPlaceCameraModal, refreshCameraConfigList, refreshCameraList, refreshCameraSlots, retryOneCameraStream,
  setCameraMuted, stopCameraStream,
} from '../lib/cameraLive';
import type { CamGroupPlace, LiveSessionView, LiveStoreSnapshot } from '../lib/cameraLive';
import { cameraLiveState, onCameraLive } from '../lib/cameraLive';

export { openPlaceCameraModal };

function useLiveStore(): LiveStoreSnapshot {
  const [st, setSt] = useState(() => cameraLiveState());
  useEffect(() => onCameraLive(setSt), []);
  return st;
}

async function camRpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(friendlyRpcError(error.code, error.message));
  return data as T;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* thử cách dự phòng bên dưới (khi truy cập qua http LAN) */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '0';
    ta.style.top = '0';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function toggleFullscreenOn(el: HTMLElement | null, active: boolean): Promise<void> {
  const video = (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement) ? el : el?.querySelector('video');
  const legacyVideo = video as (HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitExitFullscreen?: () => void; webkitDisplayingFullscreen?: boolean }) | null;
  try {
    if (active || document.fullscreenElement) {
      if (document.fullscreenElement) await document.exitFullscreen();
      else legacyVideo?.webkitExitFullscreen?.();
    } else if (el?.requestFullscreen) {
      await el.requestFullscreen();
    } else if (legacyVideo?.webkitEnterFullscreen) {
      // Safari iPhone chỉ cho phép video element vào fullscreen native.
      legacyVideo.webkitEnterFullscreen();
    }
  } catch {
    // Trình duyệt không cho phép fullscreen ở ngữ cảnh này: bỏ qua, giao diện vẫn dùng bình thường.
  }
}

function statusIconLabel(status: string, active: boolean): string {
  if (!active) return 'Ngừng phát';
  return status;
}

// ---------------------------------------------------------------------------
// Modal duy nhất cho phần Camera: hiện thẻ thông tin phòng vé ngay trên, luồng trực tiếp bên dưới,
// và tab Cấu hình camera CHỈ xuất hiện khi canEdit (office.edit đúng địa điểm).
export function BranchCamerasModal({ group, perms }: { group: CamGroupPlace; perms: Permissions }) {
  const st = useLiveStore();
  const canView = perms.has('office.view', group.branchId, group.officeId);
  const canEdit = perms.has('office.edit', group.branchId, group.officeId);
  const [section, setSection] = useState<'info' | 'live' | 'config'>(() => st.initialTab === 'info' ? 'info' : 'live');
  const [autoNew, setAutoNew] = useState(0);
  const groupKey = `${group.branchId}:${group.officeId ?? ''}`;
  const prevCanView = useRef(canView);
  // Giữ đúng tab được yêu cầu khi mở/reopen modal; mở Thông tin không tự kết nối camera.
  useEffect(() => {
    if (st.modalOpen) setSection(st.initialTab === 'info' ? 'info' : 'live');
  }, [groupKey, st.initialTab, st.modalOpen]);
  // Đồng bộ lại đúng RPC khi quyền office.view đổi: vùng Cấu hình phải được scrub/mask;
  // vùng Live phải tạo lại session ngay khi quyền xem vừa được cấp lại.
  useEffect(() => {
    if (prevCanView.current === canView) return;
    prevCanView.current = canView;
    if (!st.modalOpen) return;
    if (section === 'config' && canEdit) {
      void (canView ? refreshCameraList(group) : refreshCameraConfigList(group));
    } else if (section === 'live' && canView) {
      void refreshCameraList(group);
    }
  }, [canView, canEdit, section, st.modalOpen, groupKey]);

  // Nếu quyền office.edit bị thu hồi khi đang ở tab Cấu hình, tránh để modal rơi vào trạng thái trống.
  // Hạ về Live nếu còn quyền office.view, nếu không thì chỉ giữ thẻ Thông tin.
  useLayoutEffect(() => {
    if (canEdit || section !== 'config') return;
    setSection(canView ? 'live' : 'info');
    if (canView && st.modalOpen) void refreshCameraList(group);
  }, [canEdit, canView, section, st.modalOpen, groupKey]);

  // Đổi tab phụ chỉ đổi vị trí lớp phủ; không teardown HLS / WebRTC / MJPEG.
  useEffect(() => { refreshCameraSlots(); }, [section]);

  // Thoát fullscreen trước khi cho Modal xử lý phím Esc (bắt ở capture phase để không đóng luôn modal).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && document.fullscreenElement) {
        e.preventDefault();
        e.stopPropagation();
        void document.exitFullscreen().catch(() => undefined);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, []);

  const title = section === 'info' ? `Thông tin – ${group.name}` : section === 'config' ? `Cấu hình camera – ${group.name}` : `Camera – ${group.name}`;

  return (
    <Modal wide xwide cls="cam-modal" title={title} onClose={closePlaceCameraModal}>
      <div className="cam-root" data-testid="cam-modal-root">
        <section className="cam-info-card" data-testid="cam-place-info" aria-label="Thông tin phòng vé">
          <div className="cam-info-title">
            <h3><i className="fi fi-rr-info" aria-hidden="true" /> {group.kind === 'office' ? 'Thông tin phòng vé' : 'Thông tin chi nhánh / phòng vé'}</h3>
            {group.branchName && group.kind === 'office' && <span className="small muted">Thuộc: {group.branchName}</span>}
          </div>
          <dl className="cam-info-grid">
            <div><dt>Tên</dt><dd data-testid="cam-info-name">{group.name}</dd></div>
            <div><dt>Mã</dt><dd data-testid="cam-info-code">{group.code}</dd></div>
            <div><dt>Địa chỉ</dt><dd data-testid="cam-info-address">{group.address || 'Chưa cập nhật'}</dd></div>
            <div><dt>Số điện thoại</dt><dd data-testid="cam-info-phone">{group.phone || 'Chưa cập nhật'}</dd></div>
            <div>
              <dt>Trạng thái</dt>
              <dd data-testid="cam-info-status">
                <span className={group.is_active ? 'badge cam-badge-m0' : 'badge locked cam-badge-m0'}>
                  {group.is_active ? 'Đang hoạt động' : 'Ngừng hoạt động'}
                </span>
              </dd>
            </div>
          </dl>
        </section>

        <div className="cam-subnav" role="group" aria-label="Chế độ xem camera">
          <button type="button" className={'cam-subbtn' + (section === 'info' ? ' on' : '')} aria-pressed={section === 'info'} onClick={() => setSection('info')}>
            <i className="fi fi-rr-info" aria-hidden="true" /> Thông tin
          </button>
          {canView && (
            <button type="button" className={'cam-subbtn' + (section === 'live' ? ' on' : '')} aria-pressed={section === 'live'}
                    onClick={() => { setSection('live'); void refreshCameraList(group); }}>
              <i className="fi fi-rr-video-camera" aria-hidden="true" /> Luồng trực tiếp
            </button>
          )}
          {canEdit && (
            <button type="button" className={'cam-subbtn' + (section === 'config' ? ' on' : '')} aria-pressed={section === 'config'}
                    data-testid="cam-tab-config" onClick={() => {
                      setSection('config');
                      void (canView ? refreshCameraList(group) : refreshCameraConfigList(group));
                    }}>
              <i className="fi fi-rr-settings" aria-hidden="true" /> Cấu hình camera
            </button>
          )}
        </div>

        {canView && section === 'live' && (
          <div className="cam-live-holder">
            <LiveGrid
              group={group}
              cams={st.cams}
              sessions={st.sessions}
              loading={st.camsLoading}
              loadError={st.camsError}
              canEdit={canEdit}
              onRefreshList={async () => { await refreshCameraList(group); }}
              onAddFirst={canEdit ? () => {
                setAutoNew((n) => n + 1);
                setSection('config');
                void refreshCameraList(group);
              } : undefined}
            />
          </div>
        )}

        {!canView && section !== 'config' && (
          <div className="cam-note-box" data-testid="cam-no-view-perm">
            <i className="fi fi-rr-lock" aria-hidden="true" />
            <p>Tài khoản của bạn chưa được cấp quyền xem camera (<code>office.view</code>) tại địa điểm này nên hệ thống không tải luồng trực tiếp.</p>
          </div>
        )}

        {canEdit && section === 'config' && (
          <CameraConfigPanel group={group} cams={st.cams} canView={canView} autoNewSignal={autoNew}
                             loading={st.camsLoading} loadError={st.camsError}
                             onRefreshList={async () => {
                               if (canView) await refreshCameraList(group);
                               else await refreshCameraConfigList(group);
                             }} />
        )}

        <p className="cam-keepalive-tip small muted">
          <i className="fi fi-rr-shield-check" aria-hidden="true" />{' '}
          Luồng live vẫn phát liền mạch khi bạn chuyển kiểu lưới, xem ô đơn, mở tab phụ trong cửa sổ này, hoặc bấm đóng cửa sổ để chuyển sang màn hình khác của hệ thống (xem ở khung Camera nổi). Mất kết nối sẽ được tự động kết nối lại.
          {canEdit ? '' : ' Bạn đang ở chế độ chỉ xem theo quyền được cấp.'}
        </p>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
interface LiveGridProps {
  group: CamGroupPlace;
  cams: PlaceCamera[];
  sessions: LiveSessionView[];
  loading: boolean;
  loadError: string;
  canEdit: boolean;
  onRefreshList: () => Promise<void>;
  onAddFirst?: () => void;
}

function LiveGrid({ group, cams, sessions, loading, loadError, canEdit, onRefreshList, onAddFirst }: LiveGridProps) {
  const [layout, setLayout] = useState<string>('2x2');
  const [focusId, setFocusId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [hideOff, setHideOff] = useState(false);
  const [dmssOpen, setDmssOpen] = useState(false);
  const [reloadBusy, setReloadBusy] = useState(false);
  const [fsEl, setFsEl] = useState<Element | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onFs = () => setFsEl(document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const sessMap = useMemo(() => {
    const m = new Map<string, LiveSessionView>();
    for (const s of sessions) m.set(s.id, s);
    return m;
  }, [sessions]);

  const pool = useMemo(() => (hideOff ? cams.filter((c) => c.is_active) : cams), [cams, hideOff]);
  const curLayout = (SPLIT_OPTIONS as readonly string[]).includes(layout) ? (layout as (typeof SPLIT_OPTIONS)[number]) : '2x2';
  const shownSet = useMemo(() => {
    const s = new Set<string>();
    if (curLayout === '1x1') {
      const pick = pool.find((c) => c.id === focusId) ?? pool[0];
      if (pick) s.add(pick.id);
    } else {
      const slotCount = splitSlotCount(curLayout);
      const safePage = Math.min(page, Math.max(0, Math.ceil(pool.length / slotCount) - 1));
      for (const c of pool.slice(safePage * slotCount, safePage * slotCount + slotCount)) s.add(c.id);
    }
    return s;
  }, [pool, curLayout, focusId, page]);

  const slotCount = curLayout === '1x1' ? 1 : splitSlotCount(curLayout);
  const totalPages = curLayout === '1x1' ? 1 : Math.max(1, Math.ceil(pool.length / slotCount));
  const safePage = Math.min(page, totalPages - 1);
  const placeholderCount = pool.length === 0 ? 0 : Math.max(0, slotCount - shownSet.size);
  const stageFs = !!fsEl && !!stageRef.current && (fsEl === document.documentElement || fsEl === stageRef.current || stageRef.current.contains(fsEl));

  useEffect(() => { refreshCameraSlots(); }, [curLayout, safePage, hideOff, cams.length, shownSet]);

  async function refreshAll() {
    setReloadBusy(true);
    try {
      await manualReloadCameraStreams();
    } finally {
      setReloadBusy(false);
    }
  }

  return (
    <div className="cam-live-box" data-testid="cam-live-box">
      <div className="cam-toolbar">
        <div className="cam-layout-btns" role="group" aria-label="Kiểu lưới chia màn" data-testid="cam-layout-group">
          {SPLIT_OPTIONS.map((opt) => (
            <button key={opt} type="button" className={'btn small' + (curLayout === opt ? ' primary' : '')}
                    data-layout={opt} aria-pressed={curLayout === opt}
                    onClick={() => { setLayout(opt); setPage(0); }}>{opt}</button>
          ))}
        </div>
        <div className="cam-toolbar-act">
          {curLayout === '1x1' && (
            <button type="button" className="btn small" onClick={() => { setLayout('2x2'); setFocusId(null); }}>
              <i className="fi fi-rr-grid" aria-hidden="true" /> Về lưới
            </button>
          )}
          <button type="button" className="btn small" disabled={reloadBusy || loading} data-testid="cam-reload-all" onClick={() => void refreshAll()}>
            <i className="fi fi-rr-refresh" aria-hidden="true" /> Làm mới
          </button>
          <button type="button" className={'btn small' + (dmssOpen ? ' primary' : '')} aria-pressed={dmssOpen}
                  data-testid="cam-toggle-dmss" onClick={() => setDmssOpen((v) => !v)}>
            <i className="fi fi-rr-qrcode" aria-hidden="true" /> QR &amp; DMSS
          </button>
          <button type="button" className="btn small" data-testid="cam-grid-fullscreen" aria-label="Toàn màn hình lưới"
                  onClick={() => void toggleFullscreenOn(document.documentElement, stageFs)}>
            <i className={`fi fi-rr-${stageFs ? 'compress' : 'expand'}`} aria-hidden="true" /> {stageFs ? 'Thu nhỏ' : 'Toàn màn hình'}
          </button>
        </div>
      </div>

      <div className="cam-subtoolbar">
        <label className="cam-check">
          <input type="checkbox" checked={hideOff} onChange={(e) => setHideOff(e.target.checked)} />
          Ẩn kênh ngừng phát
        </label>
        <span className="small muted">
          Đang hiện {curLayout === '1x1' ? Math.min(1, pool.length) : shownSet.size}/{pool.length} kênh
          {canEdit ? '' : ' · chế độ chỉ xem'}
        </span>
      </div>

      {curLayout === '1x1' && pool.length > 1 && (
        <div className="cam-chip-strip" role="group" aria-label="Chọn camera cho ô đơn">
          {pool.map((c) => (
            <button key={c.id} type="button" className={'cam-chip' + ((focusId ? c.id === focusId : pool[0]?.id === c.id) ? ' on' : '')}
                    onClick={() => setFocusId(c.id)}>
              Kênh {c.channel_no} · {c.name}
            </button>
          ))}
        </div>
      )}

      {dmssOpen && <DmssGuidePanel group={group} cams={cams} canEdit={canEdit} />}

      {loadError && (
        <div className="cam-error-box" role="alert">
          <span><i className="fi fi-rr-exclamation" aria-hidden="true" /> {loadError}</span>
          <button type="button" className="btn small" onClick={() => void onRefreshList()}>Thử tải lại</button>
        </div>
      )}

      {loading && cams.length === 0 && !loadError && <p className="muted">Đang tải danh sách camera…</p>}

      {!loading && !loadError && cams.length === 0 && (
        <div className="cam-empty-box" data-testid="cam-empty-list">
          <p className="muted">Chưa có camera nào được cấu hình cho {group.kind === 'office' ? 'phòng vé' : 'địa điểm'} <b>{group.name}</b>.</p>
          {onAddFirst && (
            <button type="button" className="btn small primary" onClick={onAddFirst}>
              <i className="fi fi-rr-plus" aria-hidden="true" /> Thêm camera đầu tiên
            </button>
          )}
        </div>
      )}

      <div className="cam-stage" ref={stageRef}>
        {pool.length > 0 && (
          <div className={'cam-grid' + (curLayout === '1x1' ? ' one' : '')} data-testid="cam-grid"
               data-layout={curLayout}
               style={{ '--cam-cols': String(curLayout === '1x1' ? 1 : splitColumns(curLayout)) } as React.CSSProperties}>
            {/* Placeholder của mọi camera luôn có mặt; lớp media bền vững canh theo ô đang thấy, không khởi tạo lại luồng khi đổi mode. */}
            {cams.map((c) => {
              const sess = sessMap.get(c.id);
              const visibleInGrid = !hideOff || c.is_active;
              const inSlot = shownSet.has(c.id);
              return (
                <div key={c.id} className={'cam-cell' + (!inSlot || !visibleInGrid ? ' cam-d-none' : '')}>
                  <CameraCard group={group} cam={c} sess={sess} focused={curLayout === '1x1'}
                              onFocus={() => { setFocusId(c.id); setLayout('1x1'); setPage(0); }} />
                </div>
              );
            })}
            {Array.from({ length: placeholderCount }, (_, i) => (
              <div key={`slot-empty-${i}`} className="cam-cell cam-empty-slot" aria-hidden="true">
                <i className="fi fi-rr-camera" />
                <span>Ô trống</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <div className="cam-pager">
          <button type="button" className="btn small" disabled={safePage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Trước</button>
          <span className="small">Trang {safePage + 1}/{totalPages}</span>
          <button type="button" className="btn small" disabled={safePage + 1 >= totalPages} onClick={() => setPage((p) => p + 1)}>Sau</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
interface CardProps {
  group: CamGroupPlace;
  cam: PlaceCamera;
  sess: LiveSessionView | undefined;
  focused: boolean;
  onFocus: () => void;
}

function CameraCard({ group, cam, sess, focused, onFocus }: CardProps) {
  const toast = useToast();
  const [fsHere, setFsHere] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);

  // Gắn phần tử media bền vững của engine vào ô hiển thị này (không tạo/không hủy luồng ở đây).
  useEffect(() => {
    const holder = slotRef.current;
    if (!holder) return;
    attachCameraSlot(cam.id, holder);
    return () => detachCameraSlot(cam.id, holder);
  }, [cam.id, sess?.kind]);

  useEffect(() => {
    const onFs = () => {
      refreshCameraSlots();
      const media = getCameraMediaElement(cam.id);
      const legacy = media as (HTMLVideoElement & { webkitDisplayingFullscreen?: boolean }) | null;
      setFsHere(!!getCameraLayerElement(cam.id) && document.fullscreenElement === getCameraLayerElement(cam.id) || !!legacy?.webkitDisplayingFullscreen);
    };
    const media = getCameraMediaElement(cam.id);
    media?.addEventListener('webkitbeginfullscreen', onFs);
    media?.addEventListener('webkitendfullscreen', onFs);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      media?.removeEventListener('webkitbeginfullscreen', onFs);
      media?.removeEventListener('webkitendfullscreen', onFs);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, [cam.id, sess?.kind]);

  const kind = sess?.kind ?? (cam.protocol === 'rtsp_proxy' ? cam.proxy_mode : cam.protocol);
  const label = statusIconLabel(sess?.label ?? (cam.is_active ? 'Đang kết nối…' : 'Ngừng phát'), cam.is_active);
  const stClass = !cam.is_active ? 'offline' : (sess?.status ?? 'connecting');
  const muted = sess?.muted ?? true;
  const reason = sess?.reason ?? (cam.stream_url ? 'Đang chuẩn bị kết nối…' : 'Chưa nhập URL luồng (http/https) cho trình duyệt.');
  const userStopped = sess?.userStopped ?? false;
  const protoText = cam.protocol === 'rtsp_proxy'
    ? `RTSP-via-proxy (${protocolLabel(cam.proxy_mode as CameraProtocol)})`
    : protocolLabel(cam.protocol);

  async function takeSnapshot() {
    const src = getCameraMediaElement(cam.id);
    if (!src || !cam.is_active || sess?.status !== 'online') {
      toast('error', 'Chỉ chụp được khi luồng đang Online và có khung hình — thao tác đã hủy để không tải ảnh trắng/ảnh cũ.');
      return;
    }
    try {
      let w = 0, h = 0;
      if (src instanceof HTMLVideoElement) {
        if (src.readyState < 2 || src.videoWidth === 0) {
          toast('error', 'Video chưa giải mã được khung hình — hãy đợi luồng có hình rồi chụp lại.');
          return;
        }
        w = src.videoWidth; h = src.videoHeight;
      } else {
        if (!src.complete || src.naturalWidth === 0) {
          toast('error', 'Ảnh luồng chưa sẵn sàng — hãy đợi một nhịp rồi chụp lại.');
          return;
        }
        w = src.naturalWidth; h = src.naturalHeight;
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D không khả dụng');
      ctx.drawImage(src, 0, 0, w, h);

      // Kiểm mẫu 32x32 xem có phải canvas rỗng (alpha 0) hoặc toàn trắng tuyệt đối không.
      const tiny = document.createElement('canvas');
      tiny.width = 32; tiny.height = 32;
      const tctx = tiny.getContext('2d');
      if (!tctx) throw new Error('Canvas kiểm tra lỗi');
      tctx.drawImage(canvas, 0, 0, 32, 32);
      const px = tctx.getImageData(0, 0, 32, 32).data;
      let opaque = 0, pureWhite = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] > 8) opaque += 1;
        if (px[i] === 255 && px[i + 1] === 255 && px[i + 2] === 255) pureWhite += 1;
      }
      if (opaque === 0 || pureWhite === px.length / 4) {
        toast('error', 'Khung hình chụp được đang là nền trống/trắng trơ — đã hủy tải ảnh. Hãy đợi camera có hình thật rồi bấm Chụp màn hình.');
        return;
      }
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = snapshotFileName(group.code, cam.channel_no, new Date());
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('ok', `Đã chụp màn hình kênh ${cam.channel_no} (tệp PNG).`);
    } catch (e) {
      toast('error', 'Không chụp được do trình duyệt chặn CORS (canvas bị khóa khi luồng từ tên miền khác không cho phép). Hãy bật CORS (Access-Control-Allow-Origin) trên MediaMTX/Go2RTC cho địa chỉ web này rồi thử lại.');
    }
  }

  return (
    <article ref={cardRef} className="cam-card" data-testid="cam-card" data-cam-id={cam.id} data-cam-kind={kind} data-session-seq={sess?.seq ?? 0}>
      <div className="cam-card-head">
        <b className="cam-card-name" title={cam.name}>{cam.name}</b>
        <span className="cam-ch-num">Kênh {cam.channel_no}</span>
        <span className={`cam-pill ${stClass}`} data-testid="cam-status" data-status={cam.is_active ? (sess?.status ?? 'connecting') : 'off'}>
          {label}
        </span>
      </div>

      <div className="cam-screen">
        <div className="cam-slot" ref={slotRef} />
        {(stClass !== 'online' || !cam.is_active) && (
          <div className="cam-overlay" data-testid="cam-overlay">
            <i className={`fi fi-rr-${!cam.is_active || userStopped ? 'stop-circle' : (stClass === 'connecting' ? 'clock' : 'wifi-slash')}`} aria-hidden="true" />
            <b>{label}</b>
            {reason && <p>{reason}</p>}
            {cam.is_active && userStopped && (
              <button type="button" className="btn small primary" data-testid="cam-retry-one" onClick={() => retryOneCameraStream(cam.id)}>
                <i className="fi fi-rr-play" aria-hidden="true" /> Tiếp tục
              </button>
            )}
            {cam.is_active && !userStopped && sess?.status === 'offline' && (
              <button type="button" className="btn small primary" data-testid="cam-retry-one" onClick={() => retryOneCameraStream(cam.id)}>
                <i className="fi fi-rr-refresh" aria-hidden="true" /> Thử lại ngay
              </button>
            )}
          </div>
        )}
      </div>

      <div className="cam-card-meta">
        <span className="cam-proto-tag">{protoText}</span>
        {cam.serial_no ? (
          <button type="button" className="cam-sn-chip" title="Sao chép Serial Number để thêm trong DMSS"
                  onClick={() => { void copyTextToClipboard(cam.serial_no).then((ok) => toast(ok ? 'ok' : 'error', ok ? `Đã sao chép Serial ${cam.serial_no}` : 'Không sao chép được — hãy bôi đen và chép thủ công')); }}>
            SN: {cam.serial_no} <i className="fi fi-rr-copy" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="cam-controls">
        <button type="button" className="btn small" disabled={kind === 'mjpeg' || !cam.is_active || userStopped}
                aria-pressed={!muted} title={kind === 'mjpeg' ? 'Luồng MJPEG không truyền âm thanh' : (muted ? 'Bật âm thanh camera' : 'Tắt âm thanh camera')}
                onClick={() => setCameraMuted(cam.id, !muted)}>
          <i className={`fi fi-rr-${muted ? 'volume-mute' : 'volume'}`} aria-hidden="true" /> Âm thanh
        </button>
        <button type="button" className="btn small" disabled={!cam.is_active} onClick={() => void takeSnapshot()}>
          <i className="fi fi-rr-camera" aria-hidden="true" /> Chụp màn hình
        </button>
        <button type="button" className="btn small" onClick={onFocus} title="Xem riêng camera này trong ô đơn">
          <i className="fi fi-rr-eye" aria-hidden="true" /> {focused ? 'Đang ô đơn' : 'Ô đơn'}
        </button>
        {cam.is_active && (
          <button type="button" className="btn small" disabled={userStopped} aria-label={fsHere ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                  title={fsHere ? 'Thoát toàn màn hình' : 'Toàn màn hình kênh này'}
                  onClick={() => void toggleFullscreenOn(getCameraLayerElement(cam.id), fsHere)}>
            <i className={`fi fi-rr-${fsHere ? 'compress' : 'expand'}`} aria-hidden="true" />
          </button>
        )}
        {cam.is_active && !userStopped && (
          <button type="button" className="btn small danger-text" data-testid="cam-stop-one" title="Dừng hẳn luồng camera này"
                  onClick={() => stopCameraStream(cam.id)}>
            <i className="fi fi-rr-stop-circle" aria-hidden="true" /> Dừng
          </button>
        )}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Hướng dẫn DMSS + mã QR mở web hệ thống (thật, không bịa deep link chưa tồn tại).
type NativeQrDetector = {
  detect(source: ImageBitmap | HTMLCanvasElement): Promise<Array<{ rawValue?: string }>>;
};
type NativeQrWindow = Window & {
  BarcodeDetector?: new (options?: { formats?: string[] }) => NativeQrDetector;
};

type CameraQrImport = {
  serial_no?: string;
  name?: string;
  channel_no?: number;
  source_ref?: string;
  stream_url?: string;
  username?: string;
  password?: string;
  protocol?: CameraProtocol;
  proxy_mode?: CameraProxyMode;
};

function cameraConfigFromQrPayload(raw: string): CameraQrImport {
  const text = raw.trim();
  const out: CameraQrImport = {};
  const aliases: Record<string, keyof CameraQrImport> = {
    serial: 'serial_no', serialno: 'serial_no', serial_no: 'serial_no', devicesn: 'serial_no', device_sn: 'serial_no', sn: 'serial_no',
    name: 'name', devicename: 'name', camera_name: 'name',
    channel: 'channel_no', channelno: 'channel_no', channel_no: 'channel_no',
    username: 'username', user: 'username', account: 'username', login: 'username',
    password: 'password', passwd: 'password', pwd: 'password',
    rtsp: 'source_ref', rtspurl: 'source_ref', sourceurl: 'source_ref', source_ref: 'source_ref',
    streamurl: 'stream_url', stream_url: 'stream_url', url: 'stream_url',
    protocol: 'protocol', proxymode: 'proxy_mode', proxy_mode: 'proxy_mode',
  };
  const decodeCredential = (value: string) => {
    try { return decodeURIComponent(value); } catch { return value; }
  };
  const put = (key: string, value: unknown) => {
    if (typeof value !== 'string' && typeof value !== 'number') return;
    const field = aliases[key.toLowerCase().replace(/[\s.-]/g, '')] ?? aliases[key.toLowerCase()];
    if (!field) return;
    const v = String(value).trim();
    if (!v || v.length > (field === 'password' ? 512 : 4000)) return;
    if (field === 'channel_no') {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 1 && n <= 9999) out.channel_no = n;
    } else if (field === 'serial_no') {
      if (/^[A-Za-z0-9_-]{4,120}$/.test(v)) out.serial_no = v;
    } else if (field === 'protocol') {
      if (['hls', 'webrtc', 'mjpeg', 'rtsp_proxy'].includes(v)) out.protocol = v as CameraProtocol;
    } else if (field === 'proxy_mode') {
      if (['hls', 'webrtc', 'mjpeg'].includes(v)) out.proxy_mode = v as CameraProxyMode;
    } else {
      (out as Record<string, unknown>)[field] = v;
    }
  };
  const addObject = (obj: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(obj)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) addObject(value as Record<string, unknown>);
      else put(key, value);
    }
  };
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) addObject(parsed as Record<string, unknown>);
  } catch { /* QR có thể là URL hoặc chuỗi key=value */ }
  try {
    const url = new URL(text);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      url.searchParams.forEach((value, key) => put(key, value));
    } else if (url.protocol === 'rtsp:' || url.protocol === 'rtsps:') {
      if (url.username) put('username', decodeCredential(url.username));
      if (url.password) put('password', decodeCredential(url.password));
      url.username = '';
      url.password = '';
      // Snapshot trước khi xóa: xóa phần tử ngay trong URLSearchParams.forEach có thể làm bỏ qua cặp kế tiếp.
      const queryEntries = Array.from(url.searchParams.entries());
      const credentialKeys = new Set(['username', 'user', 'account', 'login', 'password', 'passwd', 'pwd']);
      for (const [key, value] of queryEntries) {
        put(key, value);
        if (credentialKeys.has(key.toLowerCase())) url.searchParams.delete(key);
      }
      put('rtsp', url.toString());
    }
  } catch { /* Không phải URL đầy đủ */ }
  for (const match of text.matchAll(/(?:^|[&,;\n])\s*([A-Za-z_ .-]+)\s*[:=：]\s*([^&,;\n]+)/g)) {
    const value = match[2].trim().replace(/^["']|["']$/g, '');
    // Bỏ qua phần dư //user:pass@... khi regex bắt nhầm scheme của URL RTSP đã được tách credential ở trên.
    if (value.startsWith('//')) continue;
    put(match[1].trim(), value);
  }
  if (out.source_ref) {
    try {
      const rawSource = out.source_ref.startsWith('//') ? `rtsp:${out.source_ref}` : out.source_ref;
      const source = new URL(rawSource);
      if ((source.protocol === 'rtsp:' || source.protocol === 'rtsps:') && (source.username || source.password)) {
        if (!out.username && source.username) out.username = decodeCredential(source.username);
        if (!out.password && source.password) out.password = decodeCredential(source.password);
        source.username = '';
        source.password = '';
        out.source_ref = source.toString();
      }
    } catch { /* URL nguồn không hợp lệ sẽ được người dùng nhập lại */ }
    if (/^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]*@/i.test(out.source_ref)) out.source_ref = '';
  }
  if (out.source_ref && !out.protocol) out.protocol = 'rtsp_proxy';
  return out;
}

async function decodeDeviceQrImage(file: File): Promise<string> {
  const Detector = (window as NativeQrWindow).BarcodeDetector;
  if (!Detector) throw new Error('Trình duyệt này chưa hỗ trợ đọc QR từ ảnh. Hãy dùng Chrome/Edge phiên bản mới hoặc cập nhật trình duyệt.');
  if (!file.type.startsWith('image/')) throw new Error('Chỉ nhận ảnh QR định dạng PNG, JPG hoặc WebP.');
  if (file.size > 12 * 1024 * 1024) throw new Error('Ảnh QR quá lớn (tối đa 12 MB).');
  const bitmap = await createImageBitmap(file);
  try {
    const detector = new Detector({ formats: ['qr_code'] });
    const hits = await detector.detect(bitmap);
    const value = hits.find((hit) => typeof hit.rawValue === 'string' && hit.rawValue.trim())?.rawValue?.trim();
    if (!value) throw new Error('Không tìm thấy mã QR trong ảnh. Hãy chụp rõ, không cắt mất viền QR.');
    return value;
  } finally {
    bitmap.close();
  }
}

// Hướng dẫn DMSS + QR: hỗ trợ quét bằng camera thiết bị (chụp ảnh) và tải ảnh QR có sẵn.
function DmssGuidePanel({ group, cams, canEdit }: { group: CamGroupPlace; cams: PlaceCamera[]; canEdit: boolean }) {
  const toast = useToast();
  const [selId, setSelId] = useState('');
  const [qr, setQr] = useState('');
  const [qrBusy, setQrBusy] = useState(false);
  const [qrMessage, setQrMessage] = useState('');
  const [qrConfig, setQrConfig] = useState<CameraQrImport | null>(null);
  const [qrFileKey, setQrFileKey] = useState(0);
  const targetUrl = buildSystemQrUrl(window.location.origin);
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const plat = platformHint(ua);

  useEffect(() => {
    if (!selId || !cams.some((c) => c.id === selId)) setSelId(cams[0]?.id ?? '');
  }, [cams, selId]);

  useEffect(() => {
    void QRCode.toDataURL(targetUrl, { margin: 2, width: 240, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(''));
  }, [targetUrl]);

  const sel = cams.find((c) => c.id === selId) ?? cams[0];

  async function applyQrConfig() {
    if (!qrConfig || !canEdit) return;
    setQrBusy(true);
    try {
      const p_data: Record<string, unknown> = {};
      for (const key of ['serial_no', 'name', 'channel_no', 'source_ref', 'stream_url', 'username', 'protocol', 'proxy_mode'] as const) {
        const value = qrConfig[key];
        if (value !== undefined && value !== '') p_data[key] = value;
      }
      // Chưa có camera thì tạo bản ghi mới; tự chọn kênh trống nếu QR không ghi số kênh.
      if (!sel) {
        const used = new Set(cams.map((camera) => camera.channel_no));
        let channel = qrConfig.channel_no ?? 1;
        if (qrConfig.channel_no === undefined) {
          while (channel < 9999 && used.has(channel)) channel += 1;
        }
        if (used.has(channel)) throw new Error(`Kênh ${channel} đã được sử dụng. Hãy chọn/sửa số kênh trong cấu hình trước khi nhập QR.`);
        p_data.channel_no = channel;
        p_data.name = qrConfig.name || `Camera ${channel}`;
      }
      if (qrConfig.password) p_data.password = qrConfig.password;
      await camRpc<string>('cam_save', {
        p_branch_id: group.branchId,
        p_office_id: group.officeId,
        p_id: sel?.id ?? null,
        p_data,
      });
      toast('ok', !sel
        ? (qrConfig.password ? 'Đã tạo camera từ QR; mật khẩu được lưu trong Supabase Vault.' : 'Đã tạo camera từ QR. Các trường QR không có có thể điền tay trong phần Sửa cấu hình.')
        : (qrConfig.password
          ? 'Đã nhập cấu hình QR; mật khẩu được lưu vào Supabase Vault.'
          : 'Đã nhập các thông tin có trong QR. Thông tin QR không có, bạn có thể điền tay trong phần Sửa cấu hình.'));
      setQrConfig(null);
      await refreshCameraList(group);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Không lưu được cấu hình từ QR.');
    } finally {
      setQrBusy(false);
    }
  }

  async function handleQrImage(file?: File) {
    if (!file) return;
    setQrBusy(true);
    setQrMessage('');
    setQrConfig(null);
    try {
      const payload = await decodeDeviceQrImage(file);
      const parsed = cameraConfigFromQrPayload(payload);
      const count = Object.keys(parsed).length;
      if (count) {
        setQrConfig(parsed);
        setQrMessage('Đã đọc QR. Các trường nhận diện được sẽ được nhập vào camera đang chọn; mật khẩu (nếu có) chỉ gửi thẳng tới RPC lưu trong Vault, không ghi vào nhật ký.');
      } else {
        setQrMessage('Đã đọc được QR nhưng không nhận diện được trường cấu hình. Bạn có thể nhập thủ công trong phần Sửa cấu hình camera.');
      }
    } catch (e) {
      setQrMessage(e instanceof Error ? e.message : 'Không đọc được ảnh QR.');
    } finally {
      setQrBusy(false);
      setQrFileKey((n) => n + 1);
    }
  }

  return (
    <section className="cam-dmss-box" data-testid="cam-dmss-panel" aria-label="Mở app DMSS và mã QR">
      <h4><i className="fi fi-rr-mobile" aria-hidden="true" /> Xem trên điện thoại bằng app DMSS</h4>
      <div className="cam-dmss-grid">
        <div className="cam-qr-side">
          {qr && <img className="cam-qr-img" src={qr} alt="Mã QR mở trang web hệ thống TMS" width={180} height={180} />}
          <p className="small muted">
            Quét mã QR này bằng máy ảnh điện thoại để mở <b>trang web hệ thống TMS</b>, đăng nhập và vào <b>Chi nhánh &amp; phòng vé → Camera</b>.
            App chưa hỗ trợ đường link dẫn thẳng tới từng camera nên QR mở địa chỉ gốc của hệ thống ({targetUrl}), không chứa tài khoản/mật khẩu.
          </p>
          {qr && <a className="btn small" href={qr} download="ma-qr-web-tms.png">Tải ảnh mã QR TMS</a>}
          <div className="cam-qr-import">
            <label className="btn small" htmlFor={`cam-device-qr-${group.id}`}>
              <i className="fi fi-rr-camera" aria-hidden="true" /> {qrBusy ? 'Đang đọc QR…' : 'Quét / tải ảnh QR thiết bị'}
            </label>
            <input key={qrFileKey} id={`cam-device-qr-${group.id}`} type="file" accept="image/*" capture="environment"
                   hidden disabled={qrBusy}
                   onChange={(e) => { void handleQrImage(e.target.files?.[0]); }} />
            {qrMessage && <p className="small muted" role="status">{qrMessage}</p>}
            {qrConfig && (
              <div className="cam-sn-row">
                <span>Thông tin nhận diện:</span>
                {qrConfig.serial_no && <code>SN: {qrConfig.serial_no}</code>}
                {qrConfig.name && <code>Tên: {qrConfig.name}</code>}
                {qrConfig.channel_no && <code>Kênh: {qrConfig.channel_no}</code>}
                {qrConfig.source_ref && <code>Địa chỉ RTSP: đã nhận</code>}
                {qrConfig.username && <code>Tài khoản: đã nhận</code>}
                {qrConfig.password && <code>Mật khẩu: đã nhận (ẩn)</code>}
                {qrConfig.stream_url && <code>URL luồng: đã nhận</code>}
                {canEdit && <button type="button" className="btn small primary" disabled={qrBusy}
                  onClick={() => void applyQrConfig()}>{sel ? 'Nhập vào camera đang chọn' : 'Tạo camera từ QR'}</button>}
              </div>
            )}
          </div>
        </div>

        <div className="cam-dmss-info">
          {cams.length > 0 ? (
            <label className="cam-dmss-pick">Camera cần thêm trong DMSS
              <select value={sel?.id ?? ''} onChange={(e) => setSelId(e.target.value)} aria-label="Chọn camera để xem Serial">
                {cams.map((c) => <option key={c.id} value={c.id}>Kênh {c.channel_no} · {c.name}</option>)}
              </select>
            </label>
          ) : <p className="small muted">Địa điểm {group.name} chưa có camera nào được khai Serial.</p>}

          {sel && (
            <div className="cam-sn-row">
              <span>Serial Number (SN):</span>
              <code data-testid="cam-dmss-serial">{sel.serial_no || 'Chưa nhập Serial'}</code>
              <button type="button" className="btn small" disabled={!sel.serial_no}
                      onClick={() => { void copyTextToClipboard(sel.serial_no).then((ok) => toast(ok ? 'ok' : 'error', ok ? 'Đã sao chép Serial Number.' : 'Không sao chép được — hãy nhập tay trong DMSS')); }}>
                <i className="fi fi-rr-copy" aria-hidden="true" /> Sao chép SN
              </button>
            </div>
          )}

          <div className="cam-dmss-links">
            {plat === 'android' && (
              <>
                <a className="btn small primary" href={buildDmssAndroidIntentUrl()}>Mở app DMSS</a>
                <a className="btn small" href={DMSS_PLAY_STORE_URL} target="_blank" rel="noopener noreferrer">DMSS trên CH Play</a>
              </>
            )}
            {plat === 'ios' && (
              <a className="btn small primary" href={DMSS_APP_STORE_URL} target="_blank" rel="noopener noreferrer">Trang DMSS trên App Store</a>
            )}
            {plat === 'desktop' && (
              <>
                <a className="btn small" href={DMSS_PLAY_STORE_URL} target="_blank" rel="noopener noreferrer">DMSS cho Android (CH Play)</a>
                <a className="btn small" href={DMSS_APP_STORE_URL} target="_blank" rel="noopener noreferrer">DMSS cho iPhone (App Store)</a>
              </>
            )}
          </div>

          <ol className="cam-steps small">
            <li>Tải app <b>DMSS</b> từ Google Play hoặc App Store (tên gói Android chính thức: <code>{DMSS_ANDROID_PACKAGE}</code>). DMSS là ứng dụng điện thoại, không chạy trực tiếp trên trình duyệt máy tính.</li>
            {plat === 'ios' && <li>Trên iPhone/iPad: hệ điều hành không hỗ trợ cơ chế intent mở thẳng app đã cài như Android. Nếu bạn đã cài DMSS, hãy mở sẵn app DMSS trên máy; nút App Store bên trên để tải/cập nhật app chính hãng.</li>}
            {plat === 'android' && <li>Nút <b>Mở app DMSS</b> dùng intent Android giới hạn đúng gói DMSS. Nếu máy chưa cài hoặc app không nhận liên kết mở ngoài, hãy bấm liên kết CH Play bên cạnh để tải rồi mở app trực tiếp.</li>}
            <li>Mở DMSS → chạm <b>+</b> (góc trên màn hình) → chọn <b>Quét mã QR</b> để quét mã trên thân đầu ghi/camera, hoặc chọn nhập <b>Số serial (SN)</b> và dán Serial đã copy ở trên.</li>
            <li>Nhập tên đăng nhập và mật khẩu thiết bị <b>trực tiếp trong DMSS</b>. Mật khẩu camera lưu trong Vault của TMS không bao giờ gửi lại trình duyệt và không nằm trong mã QR hay liên kết DMSS.</li>
            <li>Sau khi lưu thiết bị trong DMSS, chọn <b>kênh {sel ? sel.channel_no : ''}</b> để xem. DMSS không công bố định dạng liên kết mở thẳng một kênh cho mọi phiên bản nên bạn chọn kênh ngay trên danh sách của DMSS.</li>
          </ol>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
interface CfgProps {
  group: CamGroupPlace;
  cams: PlaceCamera[];
  canView: boolean;
  autoNewSignal: number;
  loading: boolean;
  loadError: string;
  onRefreshList: () => Promise<void>;
}

function CameraConfigPanel({ group, cams, canView, autoNewSignal, loading, loadError, onRefreshList }: CfgProps) {
  const toast = useToast();
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CameraFormState>(() => emptyCameraForm(1));
  const [formErr, setFormErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const canViewRef = useRef(canView);

  // Dùng ref để cả RPC đang bay cũng thấy quyền mới nhất, không đưa URL cũ vào form sau khi mất office.view.
  useLayoutEffect(() => { canViewRef.current = canView; }, [canView]);

  // Trợ giúp dựng URL từ MediaMTX / Go2RTC
  const [gwVendor, setGwVendor] = useState<'go2rtc' | 'mediamtx'>('go2rtc');
  const [gwBase, setGwBase] = useState('');
  const [gwStream, setGwStream] = useState('kenh-1');
  const [gwMode, setGwMode] = useState<CameraProxyMode>('hls');
  const [gwMsg, setGwMsg] = useState('');

  function openNewForm() {
    const used = new Set(cams.map((c) => c.channel_no));
    let ch = 1;
    while (ch < 9999 && used.has(ch)) ch += 1;
    setForm(emptyCameraForm(ch));
    setGwStream(`kenh-${ch}`);
    setGwMsg('');
    setEditingId(null);
    setFormErr('');
    setFormOpen(true);
    setConfirmDelId(null);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
    setForm((cur) => ({ ...cur, stream_url: '', stream_url_hidden: false, password: '', clear_password: false }));
    setFormErr('');
  }

  useEffect(() => {
    if (autoNewSignal > 0) openNewForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoNewSignal]);

  useEffect(() => {
    if (formOpen && formRef.current) formRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [formOpen, editingId]);

  // Quyền xem bị thu hồi ngay khi đang sửa: xóa URL đã đọc khỏi form và giữ nguyên giá trị ở server nếu bỏ trống.
  useLayoutEffect(() => {
    if (!canView && formOpen && editingId) {
      setForm((cur) => cur.stream_url_hidden ? cur : { ...cur, stream_url: '', stream_url_hidden: true });
    }
  }, [canView, formOpen, editingId]);

  async function openEdit(id: string) {
    setRowBusy(id);
    try {
      const cfg = await camRpc<Record<string, unknown>>('cam_get_config', { p_id: id });
      const f = cameraFormFromConfig(cfg);
      if (!canViewRef.current) {
        // RPC có thể trả URL hợp lệ lúc bắt đầu nhưng quyền bị thu hồi trước khi phản hồi tới trình duyệt.
        f.stream_url_hidden = cfg.stream_url_hidden === true || cfg.has_stream_url === true || f.stream_url !== '';
        f.stream_url = '';
      }
      setForm(f);   // f.password luôn là '' (server không trả mật khẩu)
      setGwStream(`kenh-${f.channel_no}`);
      setGwMsg('');
      setEditingId(id);
      setFormErr('');
      setFormOpen(true);
      setConfirmDelId(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      setRowBusy(null);
    }
  }

  async function saveForm(e: FormEvent) {
    e.preventDefault();
    const err = validateCameraForm(form);
    if (err) { setFormErr(err); return; }
    setBusy(true);
    setFormErr('');
    try {
      await camRpc<string>('cam_save', {
        p_branch_id: group.branchId,
        p_office_id: group.officeId,
        p_id: editingId,
        p_data: buildCameraPayload(form),
      });
      toast('ok', editingId ? `Đã cập nhật cấu hình camera kênh ${form.channel_no}.` : `Đã thêm camera kênh ${form.channel_no} vào ${group.name}.`);
      closeForm();
      await onRefreshList();
    } catch (e2) {
      setFormErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(c: PlaceCamera) {
    setRowBusy(c.id);
    try {
      await camRpc<string>('cam_save', {
        p_branch_id: group.branchId, p_office_id: group.officeId, p_id: c.id, p_data: { is_active: !c.is_active },
      });
      toast('ok', c.is_active ? `Đã tạm ngừng kênh ${c.channel_no}.` : `Đã bật lại kênh ${c.channel_no}.`);
      await onRefreshList();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      setRowBusy(null);
    }
  }

  async function deleteCamera(c: PlaceCamera) {
    setRowBusy(c.id);
    try {
      await camRpc('cam_delete', { p_id: c.id });
      toast('ok', `Đã xóa camera kênh ${c.channel_no} (mật khẩu trong Vault cũng được xóa theo).`);
      setConfirmDelId(null);
      if (editingId === c.id) closeForm();
      await onRefreshList();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      setRowBusy(null);
    }
  }

  function applyGatewayUrl() {
    try {
      const built = buildGatewayStreamUrl({ vendor: gwVendor, gateway: gwBase, streamName: gwStream, mode: gwMode });
      setForm((f) => f.protocol === 'rtsp_proxy'
        ? { ...f, stream_url: built, proxy_mode: gwMode }
        : { ...f, stream_url: built, protocol: gwMode });
      setGwMsg('Đã điền vào ô URL luồng — kiểm tra lại rồi bấm Lưu.');
    } catch (e) {
      setGwMsg(e instanceof Error ? e.message : String(e));
    }
  }

  const streamPlaceholders: Record<string, string> = {
    hls: 'https://media.example.com/cam1/index.m3u8',
    webrtc: 'https://media.example.com/cam1/whep',
    mjpeg: 'https://media.example.com/api/stream.mjpeg?src=cam1',
  };

  return (
    <section className="cam-cfg-box" data-testid="cam-config-panel" aria-label="Quản lý cấu hình camera">
      <div className="cam-cfg-head">
        <h3><i className="fi fi-rr-settings" aria-hidden="true" /> Cấu hình camera cho {group.name}</h3>
        <button type="button" className="btn small primary" onClick={openNewForm}>
          <i className="fi fi-rr-plus" aria-hidden="true" /> Thêm camera
        </button>
      </div>
      <p className="small muted">
        Quyền sửa cấu hình áp dụng đúng cho {group.kind === 'office' ? 'phòng vé' : 'chi nhánh/phòng vé'} này. Mật khẩu lưu mã hóa trong Vault; mỗi camera một số kênh riêng không trùng nhau.
      </p>

      {loadError && (
        <div className="cam-error-box" role="alert">
          <span>{loadError}</span>
          <button type="button" className="btn small" onClick={() => void onRefreshList()}>Thử tải lại</button>
        </div>
      )}
      {loading && !loadError && <p className="small muted" role="status">Đang tải danh sách cấu hình camera…</p>}
      {!loading && !loadError && !canView && (
        <p className="small muted">Bạn có quyền cấu hình nhưng không có quyền xem luồng live. Danh sách này chỉ dùng để quản lý cấu hình.</p>
      )}
      {!loading && !loadError && cams.length === 0 && (
        <p className="small muted">Chưa có camera nào. Bấm <b>Thêm camera</b> để gắn kênh đầu tiên.</p>
      )}
      {!loading && !loadError && cams.length > 0 && (
        <ul className="cam-cfg-list">
          {cams.map((c) => (
            <li key={c.id} className="cam-cfg-item">
              <div className="cam-cfg-main">
                <div>
                  <b>{c.channel_no}. {c.name}</b>{' '}
                  <span className="badge">{protocolLabel(c.protocol)}{c.protocol === 'rtsp_proxy' ? ` → ${c.proxy_mode.toUpperCase()}` : ''}</span>{' '}
                  <span className={c.is_active ? 'badge' : 'badge locked'}>{c.is_active ? 'Đang bật' : 'Đang tắt'}</span>
                </div>
                <div className="small muted cam-break">URL: {canView
                  ? (c.stream_url || '(chưa nhập URL luồng cho trình duyệt)')
                  : (c.has_stream_url ? 'Đã cấu hình (ẩn do thiếu quyền office.view)' : '(chưa nhập URL luồng cho trình duyệt)')}</div>
                {c.serial_no && <div className="small muted">Serial: {c.serial_no}</div>}
              </div>
              <div className="cam-cfg-acts">
                <button type="button" className="btn small" disabled={rowBusy === c.id} onClick={() => void openEdit(c.id)}>Sửa</button>
                <button type="button" className="btn small" disabled={rowBusy === c.id} onClick={() => void toggleActive(c)}>{c.is_active ? 'Tạm tắt' : 'Bật lại'}</button>
                {confirmDelId === c.id ? (
                  <span className="cam-del-ask">
                    <button type="button" className="btn small danger" disabled={rowBusy === c.id} onClick={() => void deleteCamera(c)}>Xóa hẳn</button>
                    <button type="button" className="btn small" onClick={() => setConfirmDelId(null)}>Thôi</button>
                  </span>
                ) : (
                  <button type="button" className="btn small danger-text" onClick={() => setConfirmDelId(c.id)}>Xóa</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {formOpen && (
        <form ref={formRef} className="cam-form" onSubmit={(e) => void saveForm(e)}>
          <h4>{editingId ? 'Sửa cấu hình camera' : 'Thêm camera mới'}</h4>
          {formErr && <div className="cam-error-box" role="alert">{formErr}</div>}

          <div className="cam-form-grid">
            <label className="cam-lbl">Tên camera
              <input value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ví dụ: Cổng phòng vé, Quầy bán vé 1" />
            </label>
            <label className="cam-lbl">Số kênh
              <input type="number" min={1} max={9999} value={form.channel_no}
                     onChange={(e) => setForm({ ...form, channel_no: e.target.value })} required />
            </label>
            <label className="cam-lbl">Giao thức
              <select value={form.protocol} onChange={(e) => setForm({ ...form, protocol: e.target.value as CameraProtocol })}>
                {PROTOCOL_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            {form.protocol === 'rtsp_proxy' && (
              <label className="cam-lbl">Định dạng luồng sau proxy
                <select value={form.proxy_mode} onChange={(e) => setForm({ ...form, proxy_mode: e.target.value as CameraProxyMode })}>
                  <option value="hls">HLS</option>
                  <option value="webrtc">WebRTC</option>
                  <option value="mjpeg">MJPEG</option>
                </select>
              </label>
            )}
            <label className="cam-lbl">Thứ tự hiển thị
              <input type="number" min={0} max={1000000} value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: e.target.value })} />
            </label>
            <label className="cam-lbl cam-check-inline">
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
              Bật camera này (cho phép xem trực tiếp)
            </label>
          </div>

          {form.protocol === 'rtsp_proxy' && (
            <div className="cam-field-block">
              <label className="cam-lbl">Địa chỉ RTSP nguồn (tham khảo cho gateway, không chứa mật khẩu)
                <input value={form.source_ref} maxLength={500} inputMode="url" autoCapitalize="off" spellCheck={false}
                       placeholder="rtsp://192.168.1.50:554/Streaming/Channels/101"
                       onChange={(e) => setForm({ ...form, source_ref: e.target.value })} />
              </label>
              <p className="small muted cam-help">
                Trình duyệt không mở trực tiếp <code>rtsp://</code>. Camera RTSP cần được <b>MediaMTX</b> hoặc <b>Go2RTC</b> chạy trên máy chủ kéo phía server và phát lại thành HLS, WebRTC (WHEP) hoặc MJPEG qua địa chỉ <code>http(s)://</code> bên dưới.
                Ô này chỉ lưu địa chỉ nguồn để người quản trị gateway tham khảo, không đưa ra trình duyệt người xem.
              </p>
            </div>
          )}

          <div className="cam-field-block">
            <label className="cam-lbl">URL luồng cho trình duyệt (http/https)
              <input value={form.stream_url} maxLength={4000} inputMode="url" autoCapitalize="off" autoComplete="off" spellCheck={false}
                     placeholder={form.stream_url_hidden
                       ? 'URL hiện có được ẩn do thiếu office.view — để trống nếu giữ nguyên, nhập URL mới nếu muốn thay'
                       : (form.protocol === 'rtsp_proxy' ? streamPlaceholders[form.proxy_mode] : streamPlaceholders[form.protocol])}
                     onChange={(e) => setForm({ ...form, stream_url: e.target.value })} />
            </label>
            {/^rtsps?:\/\//i.test(form.stream_url.trim()) && (
              <p className="small error-text" role="alert">URL trình duyệt không nhận <code>rtsp://</code>. Hãy nhập URL đầu ra của MediaMTX/Go2RTC (http/https).</p>
            )}
            <p className="small muted cam-help">
              Nhập URL luồng đầu ra của gateway mà trình duyệt phát được: <code>.m3u8</code> cho HLS, URL endpoint WHEP cho WebRTC, luồng MJPEG HTTP cho MJPEG.
              Hostname chỉ nhận DNS ASCII hoặc IP; IDN/punycode chưa được hỗ trợ. Không được chứa <code>tài khoản:mật khẩu@</code> trong URL.
              Luồng trên HTTPS chỉ mở được URL <code>https://</code> (hoặc phải mở trang web bằng HTTP cùng mạng LAN).
            </p>
          </div>

          <details className="cam-gw-details">
            <summary>Tự dựng URL từ địa chỉ MediaMTX / Go2RTC</summary>
            <div className="cam-form-grid">
              <label className="cam-lbl">Gateway
                <select value={gwVendor} onChange={(e) => {
                  const v = e.target.value as 'go2rtc' | 'mediamtx';
                  setGwVendor(v);
                  if (v === 'mediamtx' && gwMode === 'mjpeg') setGwMode('hls');
                }}>
                  <option value="go2rtc">Go2RTC</option>
                  <option value="mediamtx">MediaMTX</option>
                </select>
              </label>
              <label className="cam-lbl">Địa chỉ gateway
                <input value={gwBase} placeholder={gwVendor === 'go2rtc' ? 'https://media.example.com:1984' : 'https://media.example.com:8888'} autoCapitalize="off" spellCheck={false}
                       onChange={(e) => setGwBase(e.target.value)} />
              </label>
              <label className="cam-lbl">Tên stream trên gateway
                <input value={gwStream} onChange={(e) => setGwStream(e.target.value)} />
              </label>
              <label className="cam-lbl">Kiểu luồng lấy
                <select value={gwMode} onChange={(e) => setGwMode(e.target.value as CameraProxyMode)}>
                  <option value="hls">HLS</option>
                  <option value="webrtc">WebRTC</option>
                  {gwVendor === 'go2rtc' && <option value="mjpeg">MJPEG</option>}
                </select>
              </label>
            </div>
            <div className="actions cam-mt8">
              <button type="button" className="btn small" onClick={applyGatewayUrl}>Điền URL vào ô phía trên</button>
            </div>
            {gwMsg && <p className="small muted cam-mt4" role="status">{gwMsg}</p>}
            <p className="small muted cam-help">
              MediaMTX HLS thường dùng cổng <code>8888</code> (đuôi <code>/tên-stream/index.m3u8</code>), WebRTC/WHEP cổng <code>8889</code> (đuôi <code>/whep</code>); Go2RTC API mặc định cổng <code>1984</code>. MediaMTX không phát MJPEG trực tiếp — chọn HLS/WebRTC hoặc dùng Go2RTC cho MJPEG.
              Nếu gateway khác nguồn với trang web, khai <code>VITE_CAMERA_GATEWAY_ORIGINS</code> để mở CSP của TMS và cấu hình CORS trên gateway: trả <code>Access-Control-Allow-Origin</code> đúng origin TMS; WHEP cần preflight <code>OPTIONS</code> cho phép <code>POST/DELETE</code>, header <code>Content-Type</code> và expose <code>Location</code>. MJPEG / snapshot dùng CORS ẩn danh, không gửi cookie/credential cross-origin.
            </p>
          </details>

          <div className="cam-form-grid cam-mt8">
            <label className="cam-lbl">Serial Number (cho app DMSS)
              <input value={form.serial_no} maxLength={120} placeholder="Serial in trên thân camera / trang thông tin DMSS"
                     autoCapitalize="off" onChange={(e) => setForm({ ...form, serial_no: e.target.value })} />
            </label>
            <label className="cam-lbl">Tài khoản camera (username)
              <input value={form.username} maxLength={120} autoComplete="off" autoCapitalize="off" placeholder="Tên đăng nhập trên thiết bị/gateway"
                     onChange={(e) => setForm({ ...form, username: e.target.value })} />
            </label>
          </div>

          <div className="cam-field-block">
            <label className="cam-lbl">Mật khẩu camera (lưu Vault)
              <input type="password" value={form.password} maxLength={512} autoComplete="new-password"
                     placeholder={form.has_password ? 'Đã lưu mật khẩu trong Vault — để trống nếu giữ nguyên' : 'Để trống nếu luồng phát không cần mật khẩu'}
                     onChange={(e) => setForm({ ...form, password: e.target.value, clear_password: false })} />
            </label>
            {form.has_password && (
              <label className="cam-check cam-mt4">
                <input type="checkbox" checked={form.clear_password} onChange={(e) => setForm({ ...form, clear_password: e.target.checked, password: e.target.checked ? '' : form.password })} />
                Gỡ và xóa mật khẩu đang lưu trong Vault
              </label>
            )}
            <p className="small muted cam-help">
              Mật khẩu được mã hóa trong <b>Supabase Vault</b> trên máy chủ, không nằm ở cột thường, không ghi vào nhật ký thao tác và <b>không bao giờ trả về trình duyệt</b>.
              Mật khẩu này dành cho máy chủ/gateway kéo RTSP — trình duyệt chỉ phát URL luồng HTTP(S) mở nên không gọi Basic Auth chứa mật khẩu.
            </p>
          </div>

          <label className="cam-lbl">Ghi chú
            <textarea rows={2} maxLength={1000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Ví dụ: kênh 1 đầu ghi, góc nhìn cửa chính..." />
          </label>

          <div className="actions cam-mt8">
            <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Đang lưu…' : (editingId ? 'Lưu thay đổi' : 'Lưu camera')}</button>
            <button type="button" className="btn" onClick={closeForm}>Hủy</button>
          </div>
        </form>
      )}
    </section>
  );
}
