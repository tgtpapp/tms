import assert from 'node:assert/strict';
import { test } from 'node:test';
import { supabase } from '../../src/lib/supabase.ts';

class FakeTarget {
  private listeners = new Map<string, Set<(event: { type: string }) => void>>();

  addEventListener(type: string, callback: (event: { type: string }) => void) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(callback);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, callback: (event: { type: string }) => void) {
    this.listeners.get(type)?.delete(callback);
  }

  dispatchEvent(event: { type: string }): boolean {
    for (const callback of this.listeners.get(event.type) ?? []) callback(event);
    return true;
  }
}

class FakeElement extends FakeTarget {
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  isConnected = true;
  className = '';

  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  appendChild(child: FakeElement) { child.parentElement = this; this.children.push(child); return child; }
  replaceChild(next: FakeElement, previous: FakeElement) {
    const index = this.children.indexOf(previous);
    if (index >= 0) { this.children[index] = next; next.parentElement = this; previous.parentElement = null; }
    return previous;
  }
  remove() {
    this.isConnected = false;
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
  }
  closest() { return null; }
  getBoundingClientRect() { return { left: 0, right: 100, top: 0, bottom: 100, width: 100, height: 100 }; }
}

class FakeVideo extends FakeElement {
  crossOrigin = '';
  autoplay = false;
  playsInline = false;
  muted = true;
  paused = true;
  srcObject: unknown = null;
  src = '';
  currentTime = 0;
  videoWidth = 0;
  readyState = 0;
  error: unknown = null;
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  load() {}
  canPlayType() { return ''; }
}

class FakeImage extends FakeElement {
  crossOrigin = '';
  naturalWidth = 0;
  src = '';
}

class FakeObserver {
  constructor(_callback: () => void) {}
  observe() {}
  unobserve() {}
  disconnect() {}
}

class FakePeer extends FakeTarget {
  static instances: FakePeer[] = [];
  iceGatheringState = 'complete';
  iceConnectionState = 'new';
  connectionState = 'new';
  localDescription: { type: string; sdp: string } | null = null;
  ontrack: ((event: { track: { id: string; addEventListener: () => void } }) => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  remoteDescriptionSet = false;

  constructor() { super(); FakePeer.instances.push(this); }
  addTransceiver() {}
  async createOffer() { return { type: 'offer', sdp: 'v=0\\r\\n' }; }
  async setLocalDescription(description: { type: string; sdp: string }) { this.localDescription = description; }
  async setRemoteDescription() { this.remoteDescriptionSet = true; }
  close() { this.connectionState = 'closed'; }
}

test('WHEP retry fail-closed: media cũ không gỡ chặn, response muộn được dọn và không chạm Session cùng ID mới', async () => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
  const install = (name: string, value: unknown) => {
    if (!savedGlobals.has(name)) savedGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  const restoreGlobals = () => {
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globals[name];
    }
  };

  const body = new FakeElement();
  const document = Object.assign(new FakeTarget(), {
    body,
    visibilityState: 'visible',
    fullscreenElement: null,
    createElement: (tag: string) => tag === 'video' ? new FakeVideo() : tag === 'img' ? new FakeImage() : new FakeElement(),
    querySelectorAll: () => [],
  });
  const window = Object.assign(new FakeTarget(), {
    location: { protocol: 'http:', origin: 'http://tms.test' },
    innerWidth: 100,
    innerHeight: 100,
    requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  });
  install('window', window);
  install('document', document);
  install('HTMLVideoElement', FakeVideo);
  install('HTMLImageElement', FakeImage);
  install('ResizeObserver', FakeObserver);
  install('MutationObserver', FakeObserver);
  install('MediaStream', class {
    private tracks: { id: string }[] = [];
    getTracks() { return [...this.tracks]; }
    addTrack(track: { id: string }) { this.tracks.push(track); }
  });
  install('RTCPeerConnection', FakePeer);
  install('getComputedStyle', () => ({ display: 'block', visibility: 'visible', overflowX: 'visible', overflowY: 'visible', zIndex: '0' }));
  const navigatorMock = { onLine: true };
  install('navigator', navigatorMock);

  const client = supabase as unknown as { rpc: (...args: unknown[]) => Promise<unknown> };
  const originalRpc = client.rpc;
  const originalFetch = globalThis.fetch;
  const camera = {
    id: 'whep-retry-test', branch_id: 'branch-test', office_id: 'office-test', name: 'WHEP test', channel_no: 1,
    protocol: 'webrtc', proxy_mode: 'webrtc', stream_url: 'http://media.test/whep', serial_no: '',
    is_active: true, sort_order: 1, note: '',
  };
  client.rpc = async (name: unknown) => {
    assert.equal(name, 'cam_list');
    return { data: [camera], error: null };
  };

  const pendingPosts: Array<{ resolve: () => void; reject: (reason: Error) => void }> = [];
  const deleteUrls: string[] = [];
  let postCount = 0;
  let nextLocation: string | null = null;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'DELETE') {
      deleteUrls.push(String(input));
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    postCount += 1;
    const location = nextLocation;
    nextLocation = null;
    // Deliberately ignore AbortSignal to simulate a late gateway response after the client timed out.
    return new Promise<Response>((resolve, reject) => pendingPosts.push({
      resolve: () => {
        const headers: Record<string, string> = { 'content-type': 'application/sdp' };
        if (location) headers.location = location;
        resolve(new Response('v=0\\r\\n', { status: 201, headers }));
      },
      reject,
    }));
  }) as typeof fetch;

  let stopStreams: (() => void) | null = null;
  let resetViewPermission: (() => void) | null = null;
  try {
    const live = await import('../../src/lib/cameraLive.ts');
    stopStreams = live.stopAllCameraStreams;
    resetViewPermission = () => live.pruneUnauthorizedSessions(() => false);
    live.pruneUnauthorizedSessions(() => true);
    live.openPlaceCameraModal({
      id: 'place-test', code: 'PV', name: 'Phòng vé', address: null, phone: null, is_active: true,
      kind: 'branch', branchId: 'branch-test', officeId: 'office-test',
    }, 'camera', true);

    const waitFor = async (predicate: () => boolean, message: string) => {
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.fail(message);
    };
    const session = () => live.cameraLiveState().sessions[0];

    await waitFor(() => postCount === 1 && FakePeer.instances.length === 1, 'WHEP POST đầu tiên không được gửi');
    navigatorMock.onLine = false;
    window.dispatchEvent({ type: 'offline' });
    await waitFor(() => session()?.reason.includes('Mất mạng khi POST WHEP đang chờ') === true,
      'mất mạng khi POST chưa có response phải dừng auto-retry');
    navigatorMock.onLine = true;
    pendingPosts.shift()?.resolve(); // Response đến trễ nhưng Location bị ẩn/thiếu.
    window.dispatchEvent({ type: 'online' });
    document.dispatchEvent({ type: 'visibilitychange' });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(postCount, 1, 'response trễ, online và visibility không được vượt qua retryBlocked');
    const staleVideo = live.getCameraMediaElement(camera.id);
    assert.ok(staleVideo instanceof FakeVideo);
    staleVideo.videoWidth = 640;
    staleVideo.readyState = 2;
    staleVideo.dispatchEvent({ type: 'loadeddata' });
    assert.equal(session()?.status, 'offline', 'media event xếp hàng từ phiên đã teardown không được đánh dấu Online');
    assert.match(session()?.reason ?? '', /Mất mạng khi POST WHEP đang chờ/,
      'media event cũ không được xóa retryBlocked hoặc thông báo POST mơ hồ');

    nextLocation = '/session/late-after-ice';
    live.retryOneCameraStream(camera.id);
    await waitFor(() => postCount === 2, 'nút Thử lại ngay phải cho phép một POST mới');
    const retryingVideo = live.getCameraMediaElement(camera.id);
    assert.ok(retryingVideo instanceof FakeVideo);
    retryingVideo.dispatchEvent({ type: 'loadeddata' }); // Dữ liệu cũ còn trên thẻ nhưng chưa có source của run mới.
    assert.equal(session()?.status, 'connecting', 'frame cũ không được đánh dấu Online khi WHEP run mới chưa gắn source');
    const secondPeer = FakePeer.instances[1];
    secondPeer.connectionState = 'failed';
    secondPeer.onconnectionstatechange?.();
    await waitFor(() => session()?.reason.includes('POST WHEP chưa trả lời') === true,
      'ICE failure trong lúc POST chưa có response phải hủy timer/retry và block');
    pendingPosts.shift()?.resolve(); // Response đến sau teardown: phải DELETE session mới tạo được.
    await waitFor(() => deleteUrls.includes('http://media.test/session/late-after-ice'),
      'Location hợp lệ đến muộn phải được DELETE sau khi ICE teardown');
    assert.equal(postCount, 2, 'response WHEP đến muộn không được tạo POST thứ ba tự động');

    live.retryOneCameraStream(camera.id);
    await waitFor(() => postCount === 3, 'retry thủ công phải thử lại được sau khi kiểm tra CORS');
    pendingPosts.shift()?.reject(new TypeError('Failed to fetch')); // CORS chặn đọc response sau POST.
    await waitFor(() => session()?.reason.includes('đã dừng tự thử lại') === true, 'POST mơ hồ do CORS vẫn bị tự retry');
    assert.match(session()?.reason ?? '', /Failed to fetch/);
    assert.equal(postCount, 3, 'lỗi CORS không được phát sinh POST thứ tư tự động');

    camera.stream_url = 'http://media.test/whep-updated';
    nextLocation = '/session/recovered';
    await live.refreshCameraList({
      id: 'place-test', code: 'PV', name: 'Phòng vé', address: null, phone: null, is_active: true,
      kind: 'branch', branchId: 'branch-test', officeId: 'office-test',
    });
    await waitFor(() => postCount === 4 && FakePeer.instances.length === 4, 'thay URL mới phải gỡ retryBlocked');
    pendingPosts.shift()?.resolve();
    const recoveredPeer = FakePeer.instances[3];
    await waitFor(() => recoveredPeer.remoteDescriptionSet, 'WHEP response hợp lệ phải được áp dụng');
    const video = live.getCameraMediaElement(camera.id);
    assert.ok(video instanceof FakeVideo);
    video.videoWidth = 640;
    video.readyState = 2;
    recoveredPeer.ontrack?.({ track: { id: 'video-track', addEventListener() {} } });
    video.dispatchEvent({ type: 'loadeddata' });
    await waitFor(() => session()?.status === 'online', 'nhận frame phải chuyển Online và gỡ retryBlocked');
    assert.equal(session()?.reason, '');

    // Destroy the entire store while another POST is pending, then recreate the same camera ID.
    // The detached Session's late response must be deleted, not applied to the replacement Session.
    nextLocation = '/session/detached';
    live.retryOneCameraStream(camera.id);
    await waitFor(() => postCount === 5, 'thử lại từ phiên đang phát phải tạo POST thứ năm');
    live.stopAllCameraStreams();
    nextLocation = '/session/replacement';
    live.openPlaceCameraModal({
      id: 'place-test', code: 'PV', name: 'Phòng vé', address: null, phone: null, is_active: true,
      kind: 'branch', branchId: 'branch-test', officeId: 'office-test',
    }, 'camera', true);
    await waitFor(() => postCount === 6 && FakePeer.instances.length === 6,
      'mở lại địa điểm phải tạo Session mới cùng camera ID');
    const replacementPeer = FakePeer.instances[5];
    pendingPosts.shift()?.resolve();
    await waitFor(() => deleteUrls.includes('http://media.test/session/detached'),
      'WHEP session của Session đã hủy phải được DELETE');
    assert.equal(session()?.status, 'connecting', 'response cũ không được đánh dấu Online Session mới');
    assert.equal(replacementPeer.remoteDescriptionSet, false, 'SDP cũ không được áp dụng vào peer mới');

    pendingPosts.shift()?.resolve();
    await waitFor(() => replacementPeer.remoteDescriptionSet, 'response mới phải được áp dụng cho peer mới');
    const replacementVideo = live.getCameraMediaElement(camera.id);
    assert.ok(replacementVideo instanceof FakeVideo);
    replacementVideo.videoWidth = 640;
    replacementVideo.readyState = 2;
    replacementPeer.ontrack?.({ track: { id: 'replacement-video', addEventListener() {} } });
    replacementVideo.dispatchEvent({ type: 'loadeddata' });
    await waitFor(() => session()?.status === 'online', 'Session mới phải phát bình thường sau response riêng của nó');

    replacementPeer.connectionState = 'failed';
    replacementPeer.onconnectionstatechange?.();
    await waitFor(() => session()?.status === 'offline' && session()?.reason.includes('tự kết nối lại sau') === true,
      'ICE failure có Location hợp lệ phải lên lịch backoff tự động');
    const retryReason = session()?.reason;
    replacementVideo.dispatchEvent({ type: 'loadeddata' }); // Khung hình đã xếp hàng từ phiên vừa teardown.
    assert.equal(session()?.status, 'offline', 'media event cũ không được hủy backoff và giả Online');
    assert.equal(session()?.reason, retryReason, 'media event cũ không được xóa lý do retry đang chờ');

    // Revoking office.edit while cam_config_list is pending must discard its stale response.
    // Chạy sau kịch bản detached Session vì refreshCameraConfigList hủy toàn bộ session của địa điểm.
    let resolveConfig: ((value: unknown) => void) | null = null;
    live.pruneUnauthorizedSessions(() => true, () => true);
    client.rpc = async (name: unknown) => {
      assert.equal(name, 'cam_config_list');
      return new Promise((resolve) => { resolveConfig = resolve; });
    };
    const configRefresh = live.refreshCameraConfigList({
      id: 'place-test', code: 'PV', name: 'Phòng vé', address: null, phone: null, is_active: true,
      kind: 'branch', branchId: 'branch-test', officeId: 'office-test',
    });
    await waitFor(() => live.cameraLiveState().camsLoading, 'cam_config_list phải bắt đầu tải');
    live.pruneUnauthorizedSessions(() => true, () => false);
    resolveConfig?.({ data: [camera], error: null });
    await configRefresh;
    assert.equal(live.cameraLiveState().cams.length, 0,
      'RPC cấu hình trả về sau khi thu hồi office.edit không được khôi phục dữ liệu/URL');
    assert.equal(live.cameraLiveState().camsLoading, false);
    assert.match(live.cameraLiveState().camsError, /office.edit/);

    // Thu hồi office.view khi modal vẫn mở phải dừng stream ngay và xóa URL khỏi snapshot,
    // không phụ thuộc vào lần polling cam_list tiếp theo.
    live.pruneUnauthorizedSessions(() => false);
    assert.equal(live.cameraLiveState().sessions.length, 0,
      'thu hồi office.view phải hủy toàn bộ session thuộc địa điểm');
    assert.equal(live.cameraLiveState().cams.length, 0,
      'không giữ cấu hình camera/URL trong snapshot khi không còn office.view hoặc office.edit');
    assert.equal(live.cameraLiveState().camsLoading, false);
  } finally {
    stopStreams?.();
    resetViewPermission?.();
    client.rpc = originalRpc;
    globalThis.fetch = originalFetch;
    await supabase.auth.stopAutoRefresh();
    restoreGlobals();
  }
});
