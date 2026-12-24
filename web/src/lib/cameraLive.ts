// Bộ máy phát trực tiếp dùng chung cho toàn phiên nhà xe (giống music.ts + MusicDock).
// Mỗi camera sở hữu MỘT thẻ <video> (HLS / WebRTC) hoặc <img> (MJPEG) bền vững và giữ nó
// trong lớp media cố định dưới <body>. Đổi lưới, lọc, chuyển tab TMS hay đóng/mở modal chỉ đổi
// vị trí lớp phủ theo ô nhìn thấy — KHÔNG re-parent thẻ media, KHÔNG khởi tạo lại kết nối.
// Tự kết nối lại vô hạn theo backoff 2s→5s→10s→20s→30s khi lỗi thật; dừng hẳn chỉ khi người
// dùng bấm Dừng, camera bị tắt, quyền bị thu hồi, hoặc phiên nhà xe kết thúc.
// Không đọc / trả / log mật khẩu camera: chỉ nhận stream_url an toàn từ RPC cam_list.
import type Hls from 'hls.js';
import { config } from '../config.ts';
import { supabase } from './supabase.ts';
import {
  CONNECT_TIMEOUT_MS, addRemoteTrackOnce, friendlyRpcError, hideCameraStreamUrl, humanStreamError, isMixedContentUrl,
  nextReconnectDelayMs, safeWhepResponseSessionUrl, shouldReconnectIce, statusBadgeLabel, stunIceServers, streamKindOf,
} from './camera.ts';
import type { CameraProtocol, CameraProxyMode, CamStatus, PlaceCamera } from './camera.ts';

export interface CamGroupPlace {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  is_active: boolean;
  kind: 'branch' | 'office';
  branchId: string;
  officeId: string | null;
  branchName?: string;
}

export interface LiveSessionView {
  id: string;
  branch_id: string;
  office_id: string | null;
  name: string;
  channel_no: number;
  protocol: CameraProtocol;
  proxy_mode: CameraProxyMode;
  kind: CameraProxyMode;
  stream_url: string;
  serial_no: string;
  is_active: boolean;
  sort_order: number;
  note: string;
  status: CamStatus;
  label: string;
  reason: string;
  muted: boolean;
  userStopped: boolean;
  reconnects: number;
  retryInSec: number;
  seq: number;
}

export interface LiveStoreSnapshot {
  group: CamGroupPlace | null;
  modalOpen: boolean;
  initialTab: 'camera' | 'info';
  cams: PlaceCamera[];
  camsLoading: boolean;
  camsError: string;
  sessions: LiveSessionView[];
}

interface Session {
  meta: PlaceCamera;
  kind: CameraProxyMode;
  el: HTMLVideoElement | HTMLImageElement;
  layer: HTMLDivElement;
  unbindMedia: () => void;
  slots: Map<HTMLElement, number>;
  muted: boolean;
  userStopped: boolean;
  retryBlocked: boolean;
  status: CamStatus;
  reason: string;
  reconnects: number;
  seq: number;
  startedOnce: boolean;
  failStreak: number;
  retryAt: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
  connectTimer: ReturnType<typeof setTimeout> | null;
  settleTimer: ReturnType<typeof setTimeout> | null;
  hls: Hls | null;
  pc: RTCPeerConnection | null;
  iceGraceTimer: ReturnType<typeof setTimeout> | null;
  whepAbort: AbortController | null;
  whepSessionUrl: string | null;
  /** Fetch run IDs whose WHEP POST may have reached the gateway but has no response yet. */
  whepPostRunIds: Set<number>;
  lastProgressAt: number;
  lastVideoTime: number;
  stalledAt: number;
  runId: number;
}

const groupKeyOf = (g: { branchId: string; officeId: string | null }) => `${g.branchId}:${g.officeId ?? ''}`;
let st: LiveStoreSnapshot = {
  group: null, modalOpen: false, initialTab: 'camera',
  cams: [], camsLoading: false, camsError: '', sessions: [],
};
const subs = new Set<(s: LiveStoreSnapshot) => void>();
const sessions = new Map<string, Session>();
const isCurrentSession = (s: Session) => sessions.get(s.meta.id) === s;
const loadingToken = { seq: 0 };
let clientCanViewCamera = (_branchId: string, _officeId: string | null): boolean => false;
let clientCanEditCamera = (_branchId: string, _officeId: string | null): boolean => false;
let slotSeq = 0;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let hooksReady = false;
let offlineHandler: (() => void) | null = null;
let onlineHandler: (() => void) | null = null;
let visibilityHandler: (() => void) | null = null;
let placementObserver: ResizeObserver | null = null;
let placementMutationObserver: MutationObserver | null = null;
let placementRaf = 0;

function toView(s: Session): LiveSessionView {
  const m = s.meta;
  const label = !m.is_active ? 'Ngừng phát' : s.userStopped ? 'Đã dừng' : statusBadgeLabel(s.status);
  return {
    id: m.id, branch_id: m.branch_id, office_id: m.office_id, name: m.name, channel_no: m.channel_no,
    protocol: m.protocol, proxy_mode: m.proxy_mode, kind: s.kind, stream_url: m.stream_url,
    serial_no: m.serial_no, is_active: m.is_active, sort_order: m.sort_order, note: m.note,
    status: m.is_active ? s.status : 'offline', label, reason: s.reason, muted: s.muted,
    userStopped: s.userStopped, reconnects: s.reconnects,
    retryInSec: s.retryAt > Date.now() ? Math.max(1, Math.ceil((s.retryAt - Date.now()) / 1000)) : 0,
    seq: s.seq,
  };
}

function notify() {
  st = {
    ...st,
    sessions: st.cams.map((c) => sessions.get(c.id)).filter((s): s is Session => !!s).map(toView),
  };
  subs.forEach((f) => f(st));
}

export const cameraLiveState = () => st;
export function onCameraLive(f: (s: LiveStoreSnapshot) => void): () => void {
  subs.add(f);
  // Subscription may be installed after a layout effect already changed the module store.
  // Deliver the current snapshot immediately so React consumers cannot remain stale forever.
  f(st);
  return () => { subs.delete(f); };
}

function styleMediaEl(el: HTMLVideoElement | HTMLImageElement) {
  el.style.display = 'block';
  el.style.width = '100%';
  el.style.height = '100%';
  el.style.objectFit = 'contain';
  el.style.background = '#070d18';
  el.style.pointerEvents = 'none';
}

function visibleRectForSlot(slot: HTMLElement): { rect: DOMRect; clip: { top: number; right: number; bottom: number; left: number } } | null {
  if (!slot.isConnected) return null;
  for (let n: HTMLElement | null = slot; n && n !== document.body; n = n.parentElement) {
    const css = getComputedStyle(n);
    if (css.display === 'none' || css.visibility === 'hidden' || css.visibility === 'collapse') return null;
  }
  const rect = slot.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  let left = Math.max(0, rect.left), top = Math.max(0, rect.top);
  let right = Math.min(window.innerWidth, rect.right), bottom = Math.min(window.innerHeight, rect.bottom);
  for (let n = slot.parentElement; n && n !== document.body; n = n.parentElement) {
    const css = getComputedStyle(n);
    const clipX = /(hidden|clip|scroll|auto)/.test(css.overflowX);
    const clipY = /(hidden|clip|scroll|auto)/.test(css.overflowY);
    if (!clipX && !clipY) continue;
    const r = n.getBoundingClientRect();
    if (clipX) { left = Math.max(left, r.left); right = Math.min(right, r.right); }
    if (clipY) { top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom); }
  }
  if (right - left < 2 || bottom - top < 2) return null;
  return { rect, clip: { top: Math.max(0, top - rect.top), right: Math.max(0, rect.right - right), bottom: Math.max(0, rect.bottom - bottom), left: Math.max(0, left - rect.left) } };
}

function topModalBack(): HTMLElement | null {
  const backs = [...document.querySelectorAll<HTMLElement>('.modal-back')];
  return backs.reduce<HTMLElement | null>((top, cur) => {
    const z = Number.parseInt(getComputedStyle(cur).zIndex, 10) || 0;
    const prev = top ? Number.parseInt(getComputedStyle(top).zIndex, 10) || 0 : -1;
    return z > prev ? cur : top;
  }, null);
}

/** Chỉ dịch chuyển CSS lớp phủ; thẻ video/img luôn nằm nguyên một chỗ trong body qua toàn session. */
function placeMedia(s: Session) {
  if (document.fullscreenElement === s.layer) return;
  let best: HTMLElement | null = null;
  let bestSeq = -1;
  let bestRect: ReturnType<typeof visibleRectForSlot> = null;
  for (const [slot, seq] of s.slots) {
    if (!slot.isConnected) { s.slots.delete(slot); placementObserver?.unobserve(slot); continue; }
    if (seq <= bestSeq) continue;
    const rect = visibleRectForSlot(slot);
    if (rect) { best = slot; bestSeq = seq; bestRect = rect; }
  }
  if (!best || !bestRect) {
    s.layer.style.left = '-9999px';
    s.layer.style.top = '0';
    s.layer.style.width = '6px';
    s.layer.style.height = '6px';
    s.layer.style.opacity = '0.01';
    s.layer.style.zIndex = '0';
    s.layer.style.clipPath = 'none';
    return;
  }

  const slotModal = best.closest<HTMLElement>('.modal-back');
  const topModal = topModalBack();
  if ((slotModal && topModal !== slotModal) || (!slotModal && topModal)) {
    s.layer.style.left = '-9999px';
    s.layer.style.top = '0';
    s.layer.style.width = '6px';
    s.layer.style.height = '6px';
    s.layer.style.opacity = '0.01';
    s.layer.style.zIndex = '0';
    s.layer.style.clipPath = 'none';
    return;
  }

  const { rect, clip } = bestRect;
  s.layer.style.left = `${rect.left}px`;
  s.layer.style.top = `${rect.top}px`;
  s.layer.style.width = `${rect.width}px`;
  s.layer.style.height = `${rect.height}px`;
  s.layer.style.opacity = '1';
  s.layer.style.clipPath = `inset(${clip.top}px ${clip.right}px ${clip.bottom}px ${clip.left}px)`;
  if (slotModal) {
    const modalZ = Number.parseInt(getComputedStyle(slotModal).zIndex, 10) || 10000;
    s.layer.style.zIndex = String(modalZ + 1);
  } else {
    // Dưới modal/toast và MusicDock (z=10000), trên ô Camera nổi (z=9980).
    s.layer.style.zIndex = '9998';
  }
  if (s.el instanceof HTMLVideoElement) {
    s.el.muted = s.muted;
    if (s.meta.is_active && !s.userStopped && !s.retryBlocked && !s.retryAt && s.el.paused && (s.el.srcObject || s.el.src)) {
      void s.el.play().catch(() => undefined);
    }
  }
}

export function refreshCameraSlots(): void {
  if (sessions.size === 0 || placementRaf) return;
  placementRaf = window.requestAnimationFrame(() => {
    placementRaf = 0;
    for (const s of sessions.values()) placeMedia(s);
  });
}

export function attachCameraSlot(id: string, el: HTMLElement): void {
  const s = sessions.get(id);
  if (!s) return;
  s.slots.set(el, ++slotSeq);
  ensureGlobalHooks();
  placementObserver?.observe(el);
  placeMedia(s);
}

export function detachCameraSlot(id: string, el: HTMLElement): void {
  const s = sessions.get(id);
  if (!s) return;
  s.slots.delete(el);
  placementObserver?.unobserve(el);
  placeMedia(s);
}

export function getCameraMediaElement(id: string): HTMLVideoElement | HTMLImageElement | null {
  return sessions.get(id)?.el ?? null;
}

export function getCameraLayerElement(id: string): HTMLElement | null {
  return sessions.get(id)?.layer ?? null;
}

function clearTimers(s: Session) {
  if (s.retryTimer) clearTimeout(s.retryTimer);
  if (s.connectTimer) clearTimeout(s.connectTimer);
  if (s.settleTimer) clearTimeout(s.settleTimer);
  if (s.iceGraceTimer) clearTimeout(s.iceGraceTimer);
  s.retryTimer = null;
  s.connectTimer = null;
  s.settleTimer = null;
  s.iceGraceTimer = null;
}

function deleteWhepSession(url: string) {
  // Camera endpoints are user-configured; never attach same-origin app cookies to them.
  void fetch(url, { method: 'DELETE', keepalive: true, credentials: 'omit', redirect: 'error' }).catch(() => undefined);
}

/** Ngắt kết nối mạng thật sự; không bao giờ được gọi chỉ vì chuyển màn/lưới/lọc. */
function teardownConnection(s: Session) {
  s.runId += 1;
  clearTimers(s);
  if (s.hls) { try { s.hls.destroy(); } catch { /* bỏ qua */ } s.hls = null; }
  if (s.whepAbort) { s.whepAbort.abort(); s.whepAbort = null; }
  if (s.pc) {
    s.pc.ontrack = null;
    s.pc.oniceconnectionstatechange = null;
    s.pc.onconnectionstatechange = null;
    try { s.pc.close(); } catch { /* bỏ qua */ }
    s.pc = null;
  }
  if (s.whepSessionUrl) {
    const u = s.whepSessionUrl;
    s.whepSessionUrl = null;
    deleteWhepSession(u);
  }
  if (s.el instanceof HTMLVideoElement) {
    try { s.el.pause(); } catch { /* bỏ qua */ }
    s.el.srcObject = null;
    s.el.removeAttribute('src');
    s.el.load();
  } else {
    s.el.removeAttribute('src');
  }
  s.retryAt = 0;
  s.lastVideoTime = 0;
  s.lastProgressAt = 0;
  s.stalledAt = 0;
}

function destroySession(id: string) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  teardownConnection(s);
  s.whepPostRunIds.clear();
  // Drop the configured playback URL from detached Session objects as async work unwinds.
  s.meta = { ...s.meta, stream_url: '' };
  s.unbindMedia();
  for (const slot of s.slots.keys()) placementObserver?.unobserve(slot);
  s.slots.clear();
  s.layer.remove();
  stopGlobalHooksIfIdle();
}

function destroyGroupSessions(group: Pick<CamGroupPlace, 'branchId' | 'officeId'>): void {
  for (const [id, s] of [...sessions.entries()]) {
    if (s.meta.branch_id === group.branchId && (s.meta.office_id ?? null) === (group.officeId ?? null)) destroySession(id);
  }
  stopGlobalHooksIfIdle();
}

function stopGroupInternal() {
  loadingToken.seq += 1;
  for (const id of [...sessions.keys()]) destroySession(id);
  stopGlobalHooksIfIdle();
  st = { ...st, group: null, modalOpen: false, cams: [], camsLoading: false, camsError: '' };
  notify();
}

function markOnline(s: Session) {
  // A queued media event from a connection torn down after an ambiguous WHEP POST must not
  // clear the retry block; only an explicit retry/config change can start a new media run.
  if (!isCurrentSession(s) || s.status === 'offline' || !s.meta.is_active || !s.meta.stream_url
      || s.userStopped || s.retryBlocked) return;
  if (s.el instanceof HTMLVideoElement && !s.el.srcObject && !s.el.src) return;
  if (s.el instanceof HTMLImageElement && !s.el.src) return;
  if (s.el instanceof HTMLVideoElement && (s.el.videoWidth <= 0 || s.el.readyState < 2)) return;
  if (s.el instanceof HTMLImageElement && s.el.naturalWidth <= 0) return;
  if (navigator.onLine === false) return;
  const changed = s.status !== 'online' || s.retryAt !== 0 || !!s.reason;
  s.status = 'online';
  s.reason = '';
  s.failStreak = 0;
  s.retryAt = 0;
  s.lastProgressAt = Date.now();
  if (s.el instanceof HTMLVideoElement) s.lastVideoTime = s.el.currentTime;
  if (s.retryTimer) { clearTimeout(s.retryTimer); s.retryTimer = null; }
  if (s.connectTimer) { clearTimeout(s.connectTimer); s.connectTimer = null; }
  if (s.iceGraceTimer) { clearTimeout(s.iceGraceTimer); s.iceGraceTimer = null; }
  if (s.el instanceof HTMLVideoElement && s.el.paused) void s.el.play().catch(() => undefined);
  if (changed) notify();
}

function streamErrorDetail(kind: CameraProxyMode, url: string, detail?: string) {
  return humanStreamError({ kind, url, pageProtocol: window.location.protocol, online: navigator.onLine, detail });
}

function scheduleReconnect(s: Session, cause: string, autoRetry = true) {
  if (!isCurrentSession(s) || s.userStopped || s.retryBlocked) return;
  if (!s.meta.is_active || !s.meta.stream_url.trim()) {
    teardownConnection(s);
    s.status = 'offline';
    s.reason = s.meta.is_active ? 'Chưa nhập URL luồng (http/https) cho trình duyệt.' : 'Camera đang tắt trong cấu hình.';
    notify();
    return;
  }
  const postMayHaveCreatedUntrackedSession = s.kind === 'webrtc' && !s.whepSessionUrl
    && s.whepPostRunIds.has(s.runId);
  if (!autoRetry || postMayHaveCreatedUntrackedSession) {
    // An unreadable response or in-flight POST can mean the gateway allocated a resource without
    // giving us its Location. This takes precedence over any generic timeout/ICE retry already queued.
    if (s.retryTimer) clearTimeout(s.retryTimer);
    s.retryTimer = null;
    teardownConnection(s);
    s.status = 'offline';
    s.retryBlocked = true;
    const safeCause = postMayHaveCreatedUntrackedSession
      ? `${cause} — POST WHEP chưa trả lời; không xác định gateway đã tạo session hay chưa`
      : cause;
    s.reason = `${safeCause} — đã dừng tự thử lại để tránh tạo session WHEP mới. Kiểm tra gateway/CORS rồi bấm Thử lại ngay.`;
    notify();
    return;
  }
  if (s.retryTimer) return;
  teardownConnection(s);
  s.status = 'offline';
  s.retryBlocked = false;
  if (navigator.onLine === false) {
    s.reason = 'Thiết bị đang mất mạng Internet — tự kết nối lại ngay khi mạng trở lại.';
    notify();
    return;
  }
  const delay = nextReconnectDelayMs(s.failStreak, 0.85 + Math.random() * 0.3);
  s.failStreak = Math.min(s.failStreak + 1, 100);
  s.retryAt = Date.now() + delay;
  s.reason = `${cause} — tự kết nối lại sau ${Math.max(1, Math.round(delay / 1000))} giây.`;
  const myRun = s.runId;
  s.retryTimer = setTimeout(() => {
    s.retryTimer = null;
    s.retryAt = 0;
    if (!isCurrentSession(s) || s.runId !== myRun || s.userStopped) return;
    startSession(s);
  }, delay);
  ensureGlobalHooks();
  notify();
}

function bindMediaEvents(s: Session, el: HTMLVideoElement | HTMLImageElement): () => void {
  if (el instanceof HTMLImageElement) {
    const onLoad = () => { if (el.naturalWidth > 0) markOnline(s); };
    const onError = () => { scheduleReconnect(s, 'Mất kết nối luồng ảnh MJPEG'); };
    el.addEventListener('load', onLoad);
    el.addEventListener('error', onError);
    return () => { el.removeEventListener('load', onLoad); el.removeEventListener('error', onError); };
  }
  const onFrame = () => {
    if (el.videoWidth > 0 && el.readyState >= 2) {
      s.lastProgressAt = Date.now();
      s.lastVideoTime = el.currentTime;
      s.stalledAt = 0;
      markOnline(s);
    }
  };
  const onTime = () => {
    if (el.videoWidth <= 0 || el.readyState < 2) return;
    if (el.currentTime > s.lastVideoTime + 0.02) {
      s.lastVideoTime = el.currentTime;
      s.lastProgressAt = Date.now();
      s.stalledAt = 0;
    }
    markOnline(s);
  };
  const onStalled = () => { if (s.status === 'online') s.stalledAt = Date.now(); };
  const onEnd = () => { scheduleReconnect(s, 'Luồng camera báo kết thúc (ended)'); };
  const onErr = () => { if (!s.hls) scheduleReconnect(s, 'Lỗi thẻ video khi phát luồng'); };
  el.addEventListener('loadeddata', onFrame);
  el.addEventListener('playing', onFrame);
  el.addEventListener('timeupdate', onTime);
  el.addEventListener('stalled', onStalled);
  el.addEventListener('ended', onEnd);
  el.addEventListener('error', onErr);
  return () => {
    el.removeEventListener('loadeddata', onFrame);
    el.removeEventListener('playing', onFrame);
    el.removeEventListener('timeupdate', onTime);
    el.removeEventListener('stalled', onStalled);
    el.removeEventListener('ended', onEnd);
    el.removeEventListener('error', onErr);
  };
}

function makeSession(meta: PlaceCamera): Session {
  const kind = streamKindOf(meta);
  const el = kind === 'mjpeg' ? document.createElement('img') : document.createElement('video');
  if (el instanceof HTMLVideoElement) {
    // Native HLS remains playable cross-origin; anonymous CORS mode also permits a clean canvas snapshot.
    el.crossOrigin = 'anonymous';
    el.autoplay = true;
    el.playsInline = true;
    el.muted = true;
    el.setAttribute('playsinline', '');
  } else {
    // Anonymous CORS keeps cross-origin MJPEG eligible for canvas snapshots without cookies.
    el.crossOrigin = 'anonymous';
  }
  styleMediaEl(el);
  const layer = document.createElement('div');
  layer.className = 'cam-media-layer';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:fixed;left:-9999px;top:0;width:6px;height:6px;opacity:.01;overflow:hidden;pointer-events:none;background:#070d18;border-radius:6px;z-index:0;';
  layer.appendChild(el);
  document.body.appendChild(layer);
  const s: Session = {
    meta: { ...meta }, kind, el, layer,
    unbindMedia: () => undefined, slots: new Map(), muted: true, userStopped: false, retryBlocked: false,
    status: 'connecting', reason: '', reconnects: 0, seq: 0, startedOnce: false,
    failStreak: 0, retryAt: 0, retryTimer: null, connectTimer: null, settleTimer: null,
    hls: null, pc: null, iceGraceTimer: null, whepAbort: null, whepSessionUrl: null, whepPostRunIds: new Set(),
    lastProgressAt: 0, lastVideoTime: 0, stalledAt: 0, runId: 0,
  };
  s.unbindMedia = bindMediaEvents(s, el);
  sessions.set(meta.id, s);
  return s;
}

function safePlayVideo(v: HTMLVideoElement, s: Session) {
  if (!isCurrentSession(s) || !s.meta.is_active || s.userStopped || s.retryBlocked || s.retryAt) return;
  void v.play().catch(() => {
    // Nếu autoplay bật tiếng bị chặn, hạ về mute để hình vẫn tiếp tục phát.
    s.muted = true;
    v.muted = true;
    void v.play().catch(() => undefined);
    notify();
  });
}

let hlsModulePromise: Promise<typeof import('hls.js')> | null = null;
function loadHlsModule() {
  if (!hlsModulePromise) hlsModulePromise = import('hls.js');
  return hlsModulePromise;
}

async function startHls(s: Session, url: string, runId: number) {
  const video = s.el as HTMLVideoElement;
  try {
    const mod = await loadHlsModule();
    if (s.runId !== runId || !isCurrentSession(s)) return;
    const HlsCtor = mod.default;
    if (HlsCtor.isSupported()) {
      const hls = new HlsCtor({
        // Main thread để tôn trọng worker-src 'self' trong CSP (không cần blob: worker).
        enableWorker: false,
        lowLatencyMode: false,
        maxBufferLength: 20,
        manifestLoadingTimeOut: 12000,
        manifestLoadingMaxRetry: 2,
        levelLoadingMaxRetry: 3,
        fragLoadingMaxRetry: 3,
        fragLoadingTimeOut: 15000,
      });
      s.hls = hls;
      hls.on(HlsCtor.Events.ERROR, (_ev, data) => {
        if (s.runId !== runId || !isCurrentSession(s)) return;
        if (!data.fatal) return;
        if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && s.failStreak < 1) {
          try { hls.recoverMediaError(); return; } catch { /* chuyển sang retry toàn phiên */ }
        }
        const detail = String(data.details || data.type || '').slice(0, 64);
        scheduleReconnect(s, streamErrorDetail('hls', url, detail));
      });
      hls.on(HlsCtor.Events.MANIFEST_PARSED, () => { if (s.runId === runId) safePlayVideo(video, s); });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
      safePlayVideo(video, s);
    } else {
      scheduleReconnect(s, 'Trình duyệt này không hỗ trợ HLS (mở bằng Chrome/Edge trên máy tính hoặc Safari trên iOS).');
    }
  } catch (e) {
    if (s.runId !== runId || !isCurrentSession(s)) return;
    hlsModulePromise = null;
    scheduleReconnect(s, streamErrorDetail('hls', url, e instanceof Error ? e.message.slice(0, 80) : undefined));
  }
}

const WHEP_LOCATION_ERROR = 'WHEP thiếu Location cùng origin hoặc CORS chưa expose header Location';

async function startWebrtc(s: Session, url: string, runId: number) {
  const video = s.el as HTMLVideoElement;
  let peer: RTCPeerConnection | null = null;
  const ac = new AbortController();
  let waitingForWhepPostResponse = false;
  try {
    if (typeof RTCPeerConnection === 'undefined') throw new Error('Trình duyệt không hỗ trợ WebRTC');
    peer = new RTCPeerConnection({ iceServers: stunIceServers(config.cameraStunUrl) });
    const pc = peer;
    s.pc = pc;
    s.whepAbort = ac;
    const remoteStream = new MediaStream();
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });
    pc.ontrack = (ev) => {
      if (s.runId !== runId || !isCurrentSession(s)) return;
      // Some WHEP servers emit streamless tracks. Keep audio and video together instead of
      // replacing srcObject with a new one-track stream on each ontrack event.
      addRemoteTrackOnce(remoteStream, ev.track);
      if (video.srcObject !== remoteStream) video.srcObject = remoteStream;
      ev.track.addEventListener('ended', () => { if (s.runId === runId) scheduleReconnect(s, 'Camera ngừng gửi luồng WebRTC'); });
      safePlayVideo(video, s);
    };
    const checkIce = () => {
      if (s.runId !== runId || !isCurrentSession(s)) return;
      if (shouldReconnectIce(pc.iceConnectionState) || pc.connectionState === 'failed') {
        scheduleReconnect(s, `Kết nối WebRTC bị ngắt (ICE ${pc.iceConnectionState}/${pc.connectionState})`);
        return;
      }
      const disconnected = pc.iceConnectionState === 'disconnected' || pc.connectionState === 'disconnected';
      if (disconnected && !s.iceGraceTimer) {
        s.iceGraceTimer = setTimeout(() => {
          s.iceGraceTimer = null;
          if (s.runId === runId && (pc.iceConnectionState === 'disconnected' || pc.connectionState === 'disconnected')) {
            scheduleReconnect(s, 'Luồng WebRTC mất gói tin liên tục sau thời gian ân hạn');
          }
        }, 8000);
      } else if (!disconnected && s.iceGraceTimer) {
        clearTimeout(s.iceGraceTimer);
        s.iceGraceTimer = null;
      }
    };
    pc.oniceconnectionstatechange = checkIce;
    pc.onconnectionstatechange = checkIce;

    const offer = await pc.createOffer();
    if (s.runId !== runId) return;
    await pc.setLocalDescription(offer);
    await new Promise<void>((resolve) => {
      if (pc.iceGatheringState === 'complete') return resolve();
      const finish = () => {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', onChange);
        resolve();
      };
      const onChange = () => { if (pc.iceGatheringState === 'complete') finish(); };
      const timer = setTimeout(finish, 3500);
      pc.addEventListener('icegatheringstatechange', onChange);
    });
    if (s.runId !== runId) return;
    // A failed fetch can be an opaque CORS error after the gateway has already allocated a
    // resource. Until an HTTP response is received, the client cannot know whether it can retry safely.
    s.whepPostRunIds.add(runId);
    waitingForWhepPostResponse = true;
    const resp = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/sdp' },
      body: pc.localDescription?.sdp ?? offer.sdp ?? '', signal: ac.signal, credentials: 'omit', redirect: 'error',
    });
    waitingForWhepPostResponse = false;
    s.whepPostRunIds.delete(runId);
    if (!resp.ok) throw new Error(`WHEP HTTP ${resp.status}`);
    const sessionUrl = safeWhepResponseSessionUrl(resp, url);
    if (!sessionUrl) {
      // Without a readable, same-origin Location we cannot DELETE this resource on teardown.
      // Also handle a late response after a timeout queued an automatic retry: it still proves the
      // gateway cannot be cleaned up, so cancel that retry if this is the same active configuration.
      const sameActiveConfig = isCurrentSession(s) && s.meta.is_active && !s.userStopped
        && s.kind === 'webrtc' && s.meta.stream_url.trim() === url;
      if (sameActiveConfig) {
        scheduleReconnect(s, streamErrorDetail('webrtc', url, WHEP_LOCATION_ERROR), false);
      }
      return;
    }
    if (s.runId !== runId || !isCurrentSession(s)) {
      // The POST can resolve just as a stop/reconnect aborts it. Clean up the newly-created
      // server-side WHEP resource even though teardown could not yet know its Location.
      deleteWhepSession(sessionUrl);
      return;
    }
    s.whepSessionUrl = sessionUrl;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    const raw = await resp.text();
    if (s.runId !== runId || !isCurrentSession(s)) return;
    const sdp = ct.includes('application/json') ? (JSON.parse(raw) as { sdp?: string }).sdp ?? '' : raw;
    if (!sdp) throw new Error('Phản hồi WHEP thiếu SDP answer');
    await pc.setRemoteDescription({ type: 'answer', sdp });
    if (s.runId !== runId || !isCurrentSession(s)) return;
    safePlayVideo(video, s);
  } catch (e) {
    s.whepPostRunIds.delete(runId);
    if (s.runId !== runId || !isCurrentSession(s)) return;
    if (peer && s.pc === peer) {
      peer.ontrack = null;
      peer.oniceconnectionstatechange = null;
      peer.onconnectionstatechange = null;
    }
    const detail = e instanceof Error ? e.message : undefined;
    // A rejected POST may have reached the gateway before the browser hid the CORS response. Do not
    // create another server resource blindly; only an explicit manual retry or config change unblocks it.
    scheduleReconnect(s, streamErrorDetail('webrtc', url, detail?.slice(0, 80)), !waitingForWhepPostResponse);
  }
}

function startSession(s: Session, force = false) {
  if (!isCurrentSession(s)) return;
  if ((s.userStopped || s.retryBlocked) && !force) return;
  if (force) {
    s.userStopped = false;
    s.retryBlocked = false;
    s.failStreak = 0;
  }
  teardownConnection(s);
  s.seq += 1;
  if (s.startedOnce) s.reconnects += 1;
  s.startedOnce = true;
  s.retryAt = 0;
  s.reason = '';

  if (!s.meta.is_active) {
    s.userStopped = false;
    s.status = 'offline';
    s.reason = 'Camera đang tắt (is_active).';
    notify();
    return;
  }
  const url = s.meta.stream_url.trim();
  if (!url) {
    s.status = 'offline';
    s.reason = 'Chưa nhập URL luồng (http/https) cho trình duyệt. Người có quyền sửa phòng vé cập nhật ở phần cấu hình camera.';
    notify();
    return;
  }
  if (isMixedContentUrl(url, window.location.protocol)) {
    s.status = 'offline';
    s.reason = humanStreamError({ kind: s.kind, url, pageProtocol: window.location.protocol });
    notify();
    return;
  }
  if (navigator.onLine === false) {
    s.status = 'offline';
    s.reason = 'Thiết bị đang mất mạng Internet — tự kết nối lại ngay khi mạng trở lại.';
    notify();
    ensureGlobalHooks();
    return;
  }

  s.status = 'connecting';
  s.connectTimer = setTimeout(() => {
    s.connectTimer = null;
    scheduleReconnect(s, `Quá thời gian chờ nhận hình sau ${Math.round(CONNECT_TIMEOUT_MS / 1000)} giây`);
  }, CONNECT_TIMEOUT_MS);
  ensureGlobalHooks();
  placeMedia(s);
  if (s.kind === 'hls') {
    void startHls(s, url, s.runId);
  } else if (s.kind === 'webrtc') {
    void startWebrtc(s, url, s.runId);
  } else {
    const img = s.el as HTMLImageElement;
    const runId = s.runId;
    s.settleTimer = setTimeout(() => {
      s.settleTimer = null;
      if (s.runId === runId && isCurrentSession(s)) img.src = url;
    }, 30);
  }
  notify();
}

function ensureGlobalHooks() {
  ensureTick();
  if (hooksReady || typeof window === 'undefined') return;
  hooksReady = true;
  placementObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => refreshCameraSlots()) : null;
  placementMutationObserver = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => refreshCameraSlots()) : null;
  placementMutationObserver?.observe(document.body, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
  window.addEventListener('scroll', refreshCameraSlots, true);
  window.addEventListener('resize', refreshCameraSlots);
  window.visualViewport?.addEventListener('scroll', refreshCameraSlots);
  window.visualViewport?.addEventListener('resize', refreshCameraSlots);
  document.addEventListener('fullscreenchange', refreshCameraSlots);

  offlineHandler = () => {
    for (const s of sessions.values()) {
      if (!s.meta.is_active || !s.meta.stream_url.trim() || s.userStopped) continue;
      const pendingWhepPost = s.kind === 'webrtc' && !s.whepSessionUrl && s.whepPostRunIds.has(s.runId);
      const wasRetryBlocked = s.retryBlocked;
      teardownConnection(s);
      s.status = 'offline';
      if (pendingWhepPost) {
        s.retryBlocked = true;
        s.reason = 'Mất mạng khi POST WHEP đang chờ phản hồi; không biết gateway đã tạo session hay chưa. Đã dừng tự thử lại — kiểm tra gateway/CORS rồi thử lại thủ công.';
      } else if (wasRetryBlocked) {
        s.reason = `${s.reason} Thiết bị hiện đang mất mạng Internet.`;
      } else {
        s.reason = 'Thiết bị đang mất mạng Internet — tự kết nối lại ngay khi mạng trở lại.';
      }
    }
    notify();
  };
  window.addEventListener('offline', offlineHandler);
  onlineHandler = () => {
    // Sự kiện online có thể phát lặp; chỉ khởi động lại phiên đang Offline, không cắt phiên đang kết nối/phát.
    for (const s of sessions.values()) {
      if (s.meta.is_active && !s.userStopped && !s.retryBlocked && s.meta.stream_url.trim()
          && s.status === 'offline' && !s.retryTimer && !s.retryAt) startSession(s);
    }
  };
  window.addEventListener('online', onlineHandler);
  visibilityHandler = () => {
    if (document.visibilityState !== 'visible') return;
    for (const s of sessions.values()) {
      if (!s.meta.is_active || s.userStopped || s.retryBlocked || !s.meta.stream_url.trim()) continue;
      if (s.status === 'offline') {
        // Giữ nguyên backoff đã lên lịch; chỉ thử ngay nếu Offline không có timer retry.
        if (!s.retryTimer && !s.retryAt && navigator.onLine !== false) startSession(s);
        continue;
      }
      if (s.status !== 'online') continue; // Không khởi tạo lại phiên đang Connecting.
      if (s.el instanceof HTMLVideoElement) {
        if (s.el.currentTime > s.lastVideoTime + 0.02) {
          s.lastVideoTime = s.el.currentTime;
          s.lastProgressAt = Date.now();
        } else if (s.lastProgressAt && Date.now() - s.lastProgressAt > 15000) {
          scheduleReconnect(s, 'Luồng video đứng hình khi quay lại tab');
        }
        if (s.status === 'online' && (s.el.paused || s.el.readyState < 2)) safePlayVideo(s.el, s);
      } else if (s.lastProgressAt && Date.now() - s.lastProgressAt > 60_000) {
        scheduleReconnect(s, 'Luồng MJPEG không nhận ảnh mới sau khi quay lại tab');
      }
    }
    refreshCameraSlots();
  };
  document.addEventListener('visibilitychange', visibilityHandler);
}

function stopGlobalHooksIfIdle() {
  if (sessions.size !== 0) return;
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  if (placementRaf) {
    window.cancelAnimationFrame(placementRaf);
    placementRaf = 0;
  }
  placementObserver?.disconnect();
  placementObserver = null;
  placementMutationObserver?.disconnect();
  placementMutationObserver = null;
  if (hooksReady && typeof window !== 'undefined') {
    window.removeEventListener('scroll', refreshCameraSlots, true);
    window.removeEventListener('resize', refreshCameraSlots);
    window.visualViewport?.removeEventListener('scroll', refreshCameraSlots);
    window.visualViewport?.removeEventListener('resize', refreshCameraSlots);
    document.removeEventListener('fullscreenchange', refreshCameraSlots);
    if (offlineHandler) window.removeEventListener('offline', offlineHandler);
    if (onlineHandler) window.removeEventListener('online', onlineHandler);
    if (visibilityHandler) document.removeEventListener('visibilitychange', visibilityHandler);
  }
  offlineHandler = null;
  onlineHandler = null;
  visibilityHandler = null;
  hooksReady = false;
}

function ensureTick() {
  if (tickTimer || typeof window === 'undefined') return;
  tickTimer = setInterval(() => {
    let dirty = false;
    const now = Date.now();
    for (const s of sessions.values()) {
      if (s.retryAt > now) dirty = true;
      if (!s.meta.is_active || !s.meta.stream_url.trim() || s.userStopped) continue;
      if (s.kind === 'mjpeg') {
        const im = s.el as HTMLImageElement;
        if (im.src && im.naturalWidth > 0 && s.status === 'connecting') {
          markOnline(s);
          dirty = true;
        } else if (s.status === 'online' && s.lastProgressAt && now - s.lastProgressAt > 60_000) {
          scheduleReconnect(s, 'Luồng MJPEG không nhận khung hình mới trong 60 giây');
          dirty = true;
        }
      } else {
        const v = s.el as HTMLVideoElement;
        if (s.status === 'online' && document.visibilityState === 'visible') {
          if (v.currentTime > s.lastVideoTime + 0.02) {
            s.lastVideoTime = v.currentTime;
            s.lastProgressAt = now;
            s.stalledAt = 0;
          } else if (s.lastProgressAt && now - s.lastProgressAt > 15000) {
            scheduleReconnect(s, 'Video đứng hình hoặc không nhận frame mới trong 15 giây');
            dirty = true;
            continue;
          }
          if (v.error || (v.readyState === 0 && s.lastProgressAt && now - s.lastProgressAt > 3000)) {
            scheduleReconnect(s, 'Luồng video bị mất frame kết nối');
            dirty = true;
            continue;
          }
          if (s.stalledAt && now - s.stalledAt > 12000) {
            scheduleReconnect(s, 'Luồng video bị stalled liên tục quá 12 giây');
            dirty = true;
            continue;
          }
          if (v.paused && !s.retryAt) safePlayVideo(v, s);
        }
      }
    }
    if (dirty) notify();
  }, 2000);
}

/** Mở cửa sổ Camera / Thông tin. Khi mở Camera, luôn gọi cam_list để đồng bộ is_active mới nhất. */
export function openPlaceCameraModal(place: CamGroupPlace, initialTab: 'camera' | 'info', canView: boolean): void {
  const nextKey = groupKeyOf(place);
  const sameGroup = st.group !== null && groupKeyOf(st.group) === nextKey;
  if (st.group && !sameGroup) {
    for (const id of [...sessions.keys()]) {
      const s = sessions.get(id);
      if (s && (s.meta.branch_id !== place.branchId || s.meta.office_id !== place.officeId)) destroySession(id);
    }
    loadingToken.seq += 1;
  }
  st = sameGroup
    ? { ...st, group: place, modalOpen: true, initialTab }
    : { ...st, group: place, modalOpen: true, initialTab, cams: [], camsLoading: false, camsError: '' };
  notify();
  if (canView && initialTab === 'camera') void refreshCameraList(place);
}

export function closePlaceCameraModal(): void {
  st = { ...st, modalOpen: false };
  notify();
}

export function reopenPlaceCameraModal(canView: boolean): void {
  if (!st.group) return;
  const group = st.group;
  st = { ...st, modalOpen: true, initialTab: 'camera' };
  notify();
  if (canView) void refreshCameraList(group);
}

export function stopAllCameraStreams(): void {
  stopGroupInternal();
}

/** Bấm Dừng trên một ô: giữ metadata, nhưng không tự kết nối lại cho tới khi bấm Tiếp tục. */
export function stopCameraStream(id: string): void {
  const s = sessions.get(id);
  if (!s || !s.meta.is_active) return;
  s.userStopped = true;
  teardownConnection(s);
  s.status = 'offline';
  s.reason = 'Đã dừng theo yêu cầu. Bấm Tiếp tục để mở lại luồng.';
  placeMedia(s);
  notify();
}

/** Tải danh sách từ RPC cam_list; không bao giờ trả source_ref / username / password_secret_id. */
export async function refreshCameraList(group: CamGroupPlace): Promise<void> {
  const key = groupKeyOf(group);
  if (!st.group || groupKeyOf(st.group) !== key) return;
  const mine = ++loadingToken.seq;
  if (!clientCanViewCamera(group.branchId, group.officeId)) {
    destroyGroupSessions(group);
    st = { ...st, cams: [], camsLoading: false, camsError: 'Bạn không có quyền office.view tại địa điểm này.' };
    notify();
    return;
  }
  st = { ...st, camsLoading: true, camsError: '' };
  notify();
  try {
    const { data, error } = await supabase.rpc('cam_list', { p_branch_id: group.branchId, p_office_id: group.officeId });
    if (mine !== loadingToken.seq || !st.group || groupKeyOf(st.group) !== key) return;
    if (error) {
      if (error.code === '42501' || error.code === 'P0002') {
        // Quyền xem bị thu hồi / địa điểm đã xóa: dừng ngay các stream cũ, không giữ hình ngoài quyền.
        destroyGroupSessions(group);
        st = { ...st, cams: [], camsLoading: false, camsError: friendlyRpcError(error.code, error.message) };
      } else {
        // Lỗi mạng tạm thời không làm gián đoạn luồng đang phát; sẽ thử lại ở lần poll sau.
        st = { ...st, camsLoading: false, camsError: friendlyRpcError(error.code, error.message) };
      }
      notify();
      return;
    }
    if (!clientCanViewCamera(group.branchId, group.officeId)) {
      // Permission can be revoked while cam_list is in flight. Never recreate sessions from a stale response.
      destroyGroupSessions(group);
      st = { ...st, cams: [], camsLoading: false, camsError: 'Bạn không còn quyền office.view tại địa điểm này.' };
      notify();
      return;
    }
    const rows = ((data ?? []) as PlaceCamera[]).filter(
      (c) => c.branch_id === group.branchId && (c.office_id ?? null) === (group.officeId ?? null),
    );
    syncSessions(rows);
    st = { ...st, cams: rows, camsLoading: false, camsError: '' };
    notify();
  } catch (e) {
    if (mine !== loadingToken.seq) return;
    st = { ...st, camsLoading: false, camsError: e instanceof Error ? e.message : String(e) };
    notify();
  }
}

/** Tải danh sách cấu hình cho office.edit mà không cấp quyền phát hoặc khởi tạo session live. */
export async function refreshCameraConfigList(group: CamGroupPlace): Promise<void> {
  const key = groupKeyOf(group);
  if (!st.group || groupKeyOf(st.group) !== key) return;
  const mine = ++loadingToken.seq;
  // Config endpoint requires office.edit. Fail closed before starting the request.
  if (!clientCanEditCamera(group.branchId, group.officeId)) {
    destroyGroupSessions(group);
    st = { ...st, cams: [], camsLoading: false, camsError: 'Bạn không có quyền office.edit tại địa điểm này.' };
    notify();
    return;
  }
  // Dừng phiên cũ và scrub URL không còn quyền xem ngay, không chờ RPC trả về.
  destroyGroupSessions(group);
  const safeCams = st.cams.map((c) => clientCanViewCamera(c.branch_id, c.office_id) ? c : hideCameraStreamUrl(c));
  st = { ...st, cams: safeCams, camsLoading: true, camsError: '' };
  notify();
  try {
    const { data, error } = await supabase.rpc('cam_config_list', { p_branch_id: group.branchId, p_office_id: group.officeId });
    if (mine !== loadingToken.seq || !st.group || groupKeyOf(st.group) !== key) return;
    // Permission may be revoked while the RPC is in flight. Never publish its stale rows.
    if (!clientCanEditCamera(group.branchId, group.officeId)) {
      destroyGroupSessions(group);
      st = { ...st, cams: [], camsLoading: false, camsError: 'Bạn không còn quyền office.edit tại địa điểm này.' };
      notify();
      return;
    }
    if (error) {
      st = { ...st, camsLoading: false, camsError: friendlyRpcError(error.code, error.message) };
      notify();
      return;
    }
    const rows = ((data ?? []) as PlaceCamera[])
      .filter((c) => c.branch_id === group.branchId && (c.office_id ?? null) === (group.officeId ?? null))
      .map((c) => clientCanViewCamera(group.branchId, group.officeId) ? c : hideCameraStreamUrl(c));
    st = { ...st, cams: rows, camsLoading: false, camsError: '' };
    notify();
  } catch (e) {
    if (mine !== loadingToken.seq) return;
    st = { ...st, camsLoading: false, camsError: e instanceof Error ? e.message : String(e) };
    notify();
  }
}

/** Giữ nguyên HLS/PC/IMG nếu URL, protocol và trạng thái bật không đổi. */
function syncSessions(cams: PlaceCamera[]) {
  const wanted = new Set(cams.map((c) => c.id));
  for (const id of [...sessions.keys()]) if (!wanted.has(id)) destroySession(id);
  for (const cam of cams) {
    const cur = sessions.get(cam.id);
    if (!cur) {
      const created = makeSession(cam);
      startSession(created);
      continue;
    }
    const nextKind = streamKindOf(cam);
    const prevUrl = cur.meta.stream_url.trim();
    const prevActive = cur.meta.is_active;
    const prevKind = cur.kind;
    cur.meta = { ...cam };
    cur.kind = nextKind;

    if (prevKind !== nextKind) {
      cur.retryBlocked = false;
      teardownConnection(cur);
      cur.unbindMedia();
      const nextEl = nextKind === 'mjpeg' ? document.createElement('img') : document.createElement('video');
      if (nextEl instanceof HTMLVideoElement) {
        nextEl.crossOrigin = 'anonymous';
        nextEl.autoplay = true; nextEl.playsInline = true; nextEl.muted = cur.muted; nextEl.setAttribute('playsinline', '');
      } else {
        nextEl.crossOrigin = 'anonymous';
      }
      styleMediaEl(nextEl);
      cur.layer.replaceChild(nextEl, cur.el);
      cur.el = nextEl;
      cur.unbindMedia = bindMediaEvents(cur, nextEl);
      startSession(cur);
    } else if (prevUrl !== cam.stream_url.trim() || prevActive !== cam.is_active) {
      // Configuration changes unblock a deterministic WHEP failure and permit a fresh attempt.
      cur.retryBlocked = false;
      // is_active=false làm stop thật; nếu sau đó được bật lại thì tự kết nối.
      if (!cam.is_active) cur.userStopped = false;
      startSession(cur);
    } else {
      placeMedia(cur);
    }
  }
}

export async function manualReloadCameraStreams(): Promise<void> {
  const group = st.group;
  if (!group) return;
  const key = groupKeyOf(group);
  await refreshCameraList(group);
  // Không để lần tải cũ của màn A khởi động lại stream thuộc màn B vừa mở trong lúc chờ RPC.
  if (!st.group || groupKeyOf(st.group) !== key) return;
  for (const s of sessions.values()) {
    if (s.meta.branch_id === group.branchId && (s.meta.office_id ?? null) === (group.officeId ?? null)
      && s.meta.is_active && !s.userStopped) startSession(s, true);
  }
}

export function retryOneCameraStream(id: string): void {
  const s = sessions.get(id);
  if (s) startSession(s, true);
}

export function setCameraMuted(id: string, muted: boolean): void {
  const s = sessions.get(id);
  if (!s) return;
  s.muted = muted;
  if (s.el instanceof HTMLVideoElement) {
    s.el.muted = muted;
    if (!muted && s.meta.is_active && !s.userStopped) safePlayVideo(s.el, s);
  }
  notify();
}

export function pruneUnauthorizedSessions(
  canView: (branchId: string, officeId: string | null) => boolean,
  canEdit: (branchId: string, officeId: string | null) => boolean = () => false,
): void {
  clientCanViewCamera = canView;
  clientCanEditCamera = canEdit;
  let removed = false;
  let camsChanged = false;
  for (const [id, s] of [...sessions.entries()]) {
    if (!canView(s.meta.branch_id, s.meta.office_id)) {
      destroySession(id);
      removed = true;
    }
  }

  // Also scrub stale config-only rows: they may contain a previously visible URL even when no live
  // Session exists (for example, after switching to the config tab before permissions are revoked).
  const safeCams: PlaceCamera[] = [];
  for (const cam of st.cams) {
    if (canView(cam.branch_id, cam.office_id)) {
      safeCams.push(cam);
    } else if (canEdit(cam.branch_id, cam.office_id)) {
      const hidden = hideCameraStreamUrl(cam);
      if (hidden.stream_url !== cam.stream_url || hidden.has_stream_url !== cam.has_stream_url
          || hidden.stream_url_hidden !== cam.stream_url_hidden) camsChanged = true;
      safeCams.push(hidden);
    } else {
      camsChanged = true;
    }
  }
  if (camsChanged) st = { ...st, cams: safeCams };
  if (st.cams.length === 0 && sessions.size === 0 && !st.modalOpen && st.group) {
    st = { ...st, group: null };
    removed = true;
  }
  if (removed || camsChanged) { stopGlobalHooksIfIdle(); notify(); }
}
