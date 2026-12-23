// Hàm thuần dùng chung cho tab Camera (trải nghiệm kiểu DMSS trên web) và unit test.
// Không gọi mạng, không lưu mật khẩu vào state toàn cục, không đưa bí mật vào URL.

export type CameraProtocol = 'hls' | 'webrtc' | 'mjpeg' | 'rtsp_proxy';
export type CameraProxyMode = 'hls' | 'webrtc' | 'mjpeg';
export type CamStatus = 'connecting' | 'online' | 'offline';
export type SplitLayout = '1x1' | '2x2' | '3x3' | '4x4';

export const SPLIT_OPTIONS: readonly SplitLayout[] = ['1x1', '2x2', '3x3', '4x4'];
export const DEFAULT_SPLIT: SplitLayout = '2x2';
export const CONNECT_TIMEOUT_MS = 20_000;

export const PROTOCOL_OPTIONS: readonly { value: CameraProtocol; label: string }[] = [
  { value: 'hls', label: 'HLS' },
  { value: 'webrtc', label: 'WebRTC' },
  { value: 'mjpeg', label: 'MJPEG' },
  { value: 'rtsp_proxy', label: 'RTSP-via-proxy' },
];

export interface PlaceCamera {
  id: string;
  branch_id: string;
  office_id: string | null;
  name: string;
  channel_no: number;
  protocol: CameraProtocol;
  proxy_mode: CameraProxyMode;
  stream_url: string;
  has_stream_url?: boolean;
  stream_url_hidden?: boolean;
  serial_no: string;
  is_active: boolean;
  sort_order: number;
  note: string;
}

export interface CameraFormState {
  name: string;
  channel_no: string;
  protocol: CameraProtocol;
  proxy_mode: CameraProxyMode;
  stream_url: string;
  stream_url_hidden: boolean;
  source_ref: string;
  serial_no: string;
  username: string;
  note: string;
  sort_order: string;
  is_active: boolean;
  password: string;          // chỉ chứa chuỗi user mới gõ trong phiên nhập; không bao giờ đổ từ server
  has_password: boolean;     // server chỉ trả cờ đã có mật khẩu Vault
  clear_password: boolean;
}

export function splitColumns(layout: SplitLayout): number {
  return layout === '1x1' ? 1 : layout === '2x2' ? 2 : layout === '3x3' ? 3 : 4;
}

export function splitSlotCount(layout: SplitLayout): number {
  const c = splitColumns(layout);
  return c * c;
}

export function protocolLabel(p: CameraProtocol): string {
  return PROTOCOL_OPTIONS.find((o) => o.value === p)?.label ?? p;
}

export function streamKindOf(cam: Pick<PlaceCamera, 'protocol' | 'proxy_mode'>): CameraProxyMode {
  return cam.protocol === 'rtsp_proxy' ? cam.proxy_mode : cam.protocol;
}

export function statusBadgeLabel(s: CamStatus): string {
  if (s === 'online') return 'Online';
  if (s === 'offline') return 'Offline';
  return 'Đang kết nối…';
}

/** Phát hiện userinfo (tài khoản/mật khẩu nhúng sau `://` trước dấu `/`, `?`, `#`). */
export function hasUrlUserinfo(url: string): boolean {
  return /:\/\/[^/?#]*@/.test(url);
}

function isCanonicalIpv4(host: string): boolean {
  const octets = host.split('.');
  return octets.length === 4 && octets.every((part) => /^(?:0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255);
}

function isDnsHostname(hostname: string): boolean {
  // URL has already validated bracketed IPv6 syntax; PostgreSQL validates the same inet literal.
  if (hostname.startsWith('[') && hostname.endsWith(']')) return true;
  const host = hostname.endsWith('.') ? hostname.slice(0, -1) : hostname;
  if (!host || host.length > 253) return false;
  const labels = host.split('.');
  if (labels.every((label) => /^[0-9]+$/.test(label))) return isCanonicalIpv4(host);
  // PostgreSQL has no IDNA/WHATWG-compatible A-label decoder. Reject punycode in both layers
  // rather than letting SQL store a host that the browser cannot parse (or disagree about).
  if (labels.some((label) => /^xn--/i.test(label))) return false;
  if (labels.some((label) => label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return false;
  const last = labels[labels.length - 1];
  // WHATWG treats numeric/hex final labels as IPv4, not DNS. Reject ambiguous legacy IP forms.
  return !/^[0-9]+$/.test(last) && !/^0x[0-9a-f]+$/i.test(last);
}

function rawHttpAuthorityHost(url: string): string | null {
  const schemeEnd = url.indexOf('://');
  if (schemeEnd < 0) return null;
  const authority = url.slice(schemeEnd + 3).split(/[/?#]/, 1)[0];
  if (!authority || authority.includes('@')) return null;
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    if (close < 0) return null;
    const suffix = authority.slice(close + 1);
    if (suffix && !/^:[0-9]+$/.test(suffix)) return null;
    return authority.slice(0, close + 1);
  }
  const colon = authority.indexOf(':');
  if (colon < 0) return authority;
  if (colon !== authority.lastIndexOf(':') || !/^[0-9]+$/.test(authority.slice(colon + 1))) return null;
  return authority.slice(0, colon);
}

/** Accept only absolute HTTP(S) URLs with a standard ASCII DNS/IP host and no embedded credentials. */
export function isValidHttpUrl(url: string): boolean {
  // Match the database's 2000-character limit (PostgreSQL counts Unicode code points) and reject
  // NUL, which JavaScript URL would percent-encode but PostgreSQL text/jsonb cannot store.
  if (!url || [...url].length > 2000 || url.includes('\u0000')) return false;
  // WHATWG URL silently normalizes malformed authorities (backslashes, numeric IPv4 shorthands,
  // percent-encoded host characters); validate the raw authority before trusting its normalized form.
  if (/[\s\u0085\\]/.test(url) || !/^https?:\/\/[^\s/?#\\]+(?:[/?#]|$)/i.test(url)) return false;
  try {
    const rawHost = rawHttpAuthorityHost(url);
    if (!rawHost || rawHost.includes('%') || /[^\x00-\x7f]/.test(rawHost)) return false;
    if (/^[0-9.]+$/.test(rawHost) && !isCanonicalIpv4(rawHost)) return false;
    const parsed = new URL(url);
    if (!rawHost.startsWith('[') && parsed.hostname.toLowerCase() !== rawHost.toLowerCase()) return false;
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && parsed.hostname.length > 0 && isDnsHostname(parsed.hostname)
      && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

/** Add each WHEP track once to a shared MediaStream; streamless audio/video track events are valid. */
export function addRemoteTrackOnce<T extends { id: string }>(
  stream: { getTracks: () => readonly T[]; addTrack: (track: T) => void },
  track: T,
): boolean {
  if (stream.getTracks().some((existing) => existing.id === track.id)) return false;
  stream.addTrack(track);
  return true;
}

export function safeWhepSessionUrl(
  location: string | null,
  resolutionBase: string,
  allowedEndpoint: string = resolutionBase,
): string | null {
  if (!location) return null;
  try {
    const base = new URL(resolutionBase);
    const allowed = new URL(allowedEndpoint);
    const isHttp = (u: URL) => u.protocol === 'http:' || u.protocol === 'https:';
    if (!isHttp(base) || !isHttp(allowed) || base.origin !== allowed.origin
        || base.username || base.password || allowed.username || allowed.password) return null;
    const session = new URL(location, base);
    // Resolve relative Location against the response URL, but pin both it and DELETE to the original
    // endpoint origin; a redirected response must never expand the allowlist to an attacker origin.
    if (session.origin !== allowed.origin || session.username || session.password) return null;
    return session.href;
  } catch {
    return null;
  }
}

/** Read and validate WHEP Location defensively. CORS-hidden or unreadable headers fail closed. */
export function safeWhepResponseSessionUrl(
  response: { headers: { get: (name: string) => string | null }; url: string },
  endpointUrl: string,
): string | null {
  try {
    return safeWhepSessionUrl(response.headers.get('location'), response.url || endpointUrl, endpointUrl);
  } catch {
    // A missing/unreadable resource URL means teardown cannot DELETE the server-side WHEP session.
    // The caller must stop automatic retries instead of creating more orphan sessions.
    return null;
  }
}

export function isMixedContentUrl(streamUrl: string, pageProtocol: string): boolean {
  if (pageProtocol !== 'https:') return false;
  try {
    return new URL(streamUrl).protocol === 'http:';
  } catch {
    return false;
  }
}

export function emptyCameraForm(channelNo: number, sortOrder?: number): CameraFormState {
  return {
    name: `Kênh ${channelNo}`,
    channel_no: String(channelNo),
    protocol: 'rtsp_proxy',
    proxy_mode: 'hls',
    stream_url: '',
    stream_url_hidden: false,
    source_ref: '',
    serial_no: '',
    username: '',
    note: '',
    sort_order: String(sortOrder ?? channelNo),
    is_active: true,
    password: '',
    has_password: false,
    clear_password: false,
  };
}

/** Remove a stream URL from client state while preserving only whether one is configured. */
export function hideCameraStreamUrl<T extends { stream_url: string; has_stream_url?: boolean; stream_url_hidden?: boolean }>(cam: T): T {
  const hasUrl = Boolean(cam.has_stream_url || cam.stream_url);
  return { ...cam, stream_url: '', has_stream_url: hasUrl, stream_url_hidden: hasUrl };
}

export function cameraFormFromConfig(c: Record<string, unknown>): CameraFormState {
  return {
    name: String(c.name ?? ''),
    channel_no: String(c.channel_no ?? ''),
    protocol: (['hls', 'webrtc', 'mjpeg', 'rtsp_proxy'].includes(String(c.protocol)) ? String(c.protocol) : 'hls') as CameraProtocol,
    proxy_mode: (['hls', 'webrtc', 'mjpeg'].includes(String(c.proxy_mode)) ? String(c.proxy_mode) : 'hls') as CameraProxyMode,
    stream_url: String(c.stream_url ?? ''),
    stream_url_hidden: c.stream_url_hidden === true,
    source_ref: String(c.source_ref ?? ''),
    serial_no: String(c.serial_no ?? ''),
    username: String(c.username ?? ''),
    note: String(c.note ?? ''),
    sort_order: String(c.sort_order ?? c.channel_no ?? 1),
    is_active: c.is_active !== false,
    password: '',
    has_password: c.has_password === true,
    clear_password: false,
  };
}

/** Chỉ gửi `password` khi tài khoản quản lý thực sự gõ mật khẩu mới (không gửi lại chuỗi rỗng để lỡ xóa Vault). */
export function buildCameraPayload(f: CameraFormState): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: f.name.trim(),
    channel_no: Number(f.channel_no.trim()),
    protocol: f.protocol,
    proxy_mode: f.protocol === 'rtsp_proxy' ? f.proxy_mode : 'hls',
    source_ref: f.source_ref.trim(),
    serial_no: f.serial_no.trim(),
    username: f.username.trim(),
    note: f.note.trim(),
    sort_order: Number(f.sort_order.trim() || f.channel_no.trim() || '0'),
    is_active: f.is_active,
  };
  // If office.view is absent, the server masks an existing URL. Omit it to preserve the stored value
  // unless the editor deliberately enters a replacement URL.
  if (!f.stream_url_hidden || f.stream_url.trim() !== '') body.stream_url = f.stream_url.trim();
  if (f.clear_password) body.clear_password = true;
  else if (f.password !== '') body.password = f.password;
  return body;
}

export function validateCameraForm(
  f: Pick<CameraFormState, 'channel_no' | 'protocol' | 'proxy_mode' | 'stream_url' | 'source_ref' | 'password'>,
): string | null {
  if (!/^[0-9]{1,4}$/.test(f.channel_no.trim()) || Number(f.channel_no) < 1 || Number(f.channel_no) > 9999) {
    return 'Số kênh phải là số nguyên từ 1 đến 9999.';
  }
  if (!PROTOCOL_OPTIONS.some((o) => o.value === f.protocol)) {
    return 'Giao thức luồng không hợp lệ (chọn HLS, WebRTC, MJPEG hoặc RTSP-via-proxy).';
  }
  if (!['hls', 'webrtc', 'mjpeg'].includes(f.proxy_mode)) return 'Luồng sau proxy phải là HLS, WebRTC hoặc MJPEG.';
  const url = f.stream_url.trim();
  if (url !== '') {
    if (/^rtsps?:\/\//i.test(url)) {
      return 'Trình duyệt không phát trực tiếp RTSP. Hãy chạy MediaMTX/Go2RTC để đổi RTSP sang HLS, WebRTC hoặc MJPEG và nhập URL đầu ra đó vào ô URL luồng.';
    }
    if (!/^https?:\/\//i.test(url)) {
      return 'URL luồng cho trình duyệt phải bắt đầu bằng https:// (hoặc http:// khi cả trang web và máy xem đều chạy nội bộ LAN).';
    }
    if (hasUrlUserinfo(url)) {
      return 'Không nhúng tài khoản/mật khẩu (user:pass@) vào URL luồng. Hãy nhập mật khẩu ở ô Mật khẩu để hệ thống lưu trong Vault.';
    }
    if (!isValidHttpUrl(url)) {
      return 'URL luồng không hợp lệ: dùng HTTP(S) với hostname DNS ASCII hoặc IP chuẩn; IDN/punycode chưa được hỗ trợ, port phải hợp lệ và không có khoảng trắng.';
    }
  }
  if (hasUrlUserinfo(f.source_ref.trim())) {
    return 'Địa chỉ RTSP nguồn không được chứa user:pass@... Hãy bỏ phần mật khẩu ra khỏi URL và nhập vào ô Mật khẩu.';
  }
  if (f.password.length > 512) return 'Mật khẩu tối đa 512 ký tự.';
  return null;
}

/** Dựng URL luồng trình duyệt từ địa chỉ gateway MediaMTX hoặc Go2RTC (do quản trị viên cung cấp). */
export function buildGatewayStreamUrl(opts: {
  vendor: 'go2rtc' | 'mediamtx';
  gateway: string;
  streamName: string;
  mode: CameraProxyMode;
}): string {
  const rawGateway = opts.gateway.trim();
  if (!isValidHttpUrl(rawGateway) || hasUrlUserinfo(rawGateway)) {
    throw new Error('Địa chỉ gateway phải là URL HTTP(S) hợp lệ có máy chủ và không chứa tài khoản/mật khẩu.');
  }
  const gatewayUrl = new URL(rawGateway);
  if (gatewayUrl.href.includes('?') || gatewayUrl.href.includes('#')) {
    throw new Error('Địa chỉ gateway gốc không được có query hoặc fragment; hãy nhập riêng URL gốc của gateway.');
  }
  const rawBase = gatewayUrl.href.replace(/\/+$/, '');
  const name = opts.streamName.trim();
  if (!name) throw new Error('Nhập tên stream trên gateway (ví dụ mã camera bạn đã khai trong go2rtc.yaml hoặc mediamtx.yml).');
  if (name.split(/[\\/]/).some((segment) => segment === '.' || segment === '..')) {
    throw new Error('Tên stream không được chứa đoạn đường dẫn . hoặc ..');
  }
  const q = encodeURIComponent(name);
  if (opts.vendor === 'go2rtc') {
    if (opts.mode === 'hls') return `${rawBase}/api/stream.m3u8?src=${q}`;
    if (opts.mode === 'webrtc') return `${rawBase}/api/webrtc?src=${q}`;
    return `${rawBase}/api/stream.mjpeg?src=${q}`;
  }
  if (opts.mode === 'mjpeg') {
    throw new Error('MediaMTX không phát trực tiếp MJPEG. Hãy chọn luồng sau proxy là HLS hoặc WebRTC, hoặc dùng Go2RTC để lấy đầu ra MJPEG.');
  }
  const pathName = encodeURIComponent(name);
  if (opts.mode === 'hls') return `${rawBase}/${pathName}/index.m3u8`;
  return `${rawBase}/${pathName}/whep`;
}

// --- Liên kết mở app DMSS (đã kiểm chứng từ CH Play / App Store, không bịa custom scheme chưa xác minh) ---
export const DMSS_ANDROID_PACKAGE = 'com.mm.android.DMSS';
export const DMSS_PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.mm.android.DMSS';
export const DMSS_APP_STORE_URL = 'https://apps.apple.com/app/id1493268178';

/** Intent URL chuẩn Chrome Android, giới hạn đúng package DMSS và có fallback CH Play khi app không mở được. */
export function buildDmssAndroidIntentUrl(): string {
  return `intent://dmss#Intent;scheme=https;package=${DMSS_ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(DMSS_PLAY_STORE_URL)};end`;
}

export function buildDmssMarketUrl(): string {
  return `market://details?id=${DMSS_ANDROID_PACKAGE}`;
}

export function platformHint(userAgent: string): 'android' | 'ios' | 'desktop' {
  if (/android/i.test(userAgent)) return 'android';
  if (/iPad|iPhone|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && /Mobile/i.test(userAgent))) return 'ios';
  return 'desktop';
}

// --- Mã QR mở trang web hệ thống ---
// TenantShell chọn màn bằng state nội bộ (chưa có router sâu tới từng phòng vé),
// nên QR mã hóa đúng địa chỉ gốc của hệ thống và hướng dẫn ngườI quét vào Chi nhánh & phòng vé → Camera.
export function buildSystemQrUrl(origin: string): string {
  return new URL(origin).origin;
}

export interface CameraQrPayload {
  serial_no?: string; name?: string; channel_no?: string; username?: string; password?: string;
  source_ref?: string; stream_url?: string; protocol?: string; note?: string;
}

/** Đọc QR thiết bị hoặc QR cấu hình do người dùng lưu; không tự tạo thông tin còn thiếu. */
export function parseCameraQrPayload(raw: string): CameraQrPayload {
  const text = raw.trim();
  if (!text) throw new Error('Mã QR không có dữ liệu.');
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch {
    let url: URL | null = null;
    try { url = new URL(text); } catch { /* mã QR không phải URL */ }
    if (url) {
      if (/^rtsps?:$/i.test(url.protocol)) data = { source_ref: text };
      else {
        url.searchParams.forEach((value, key) => { data[key] = value; });
        if (!Object.keys(data).length) throw new Error('QR chứa URL nhưng không có trường cấu hình được nhận diện.');
      }
    } else {
      const pairs = text.split(/[;\n&]/).map((part) => part.split(/[:=]/, 2)).filter((pair) => pair.length === 2);
      if (pairs.length) for (const [key, value] of pairs) data[key.trim()] = value.trim();
      else data = { serial_no: text };
    }
  }
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = Object.entries(data).find(([name]) => name.toLowerCase() === key.toLowerCase())?.[1];
      if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
    }
    return '';
  };
  const result: CameraQrPayload = {
    serial_no: pick('serial_no', 'serial', 'sn', 'deviceid', 'device_id', 'serialnumber', 'device_serial', '序列号'),
    name: pick('name', 'device_name', 'camera_name'),
    channel_no: pick('channel_no', 'channel', 'channelid'),
    username: pick('username', 'user', 'account'),
    password: pick('password', 'passwd', 'pwd'),
    source_ref: pick('source_ref', 'rtsp', 'rtsp_url'),
    stream_url: pick('stream_url', 'hls', 'mjpeg', 'webrtc'),
    protocol: pick('protocol'),
    note: pick('note', 'remark'),
  };
  const genericUrl = pick('url');
  if (genericUrl) {
    if (/^rtsps?:\/\//i.test(genericUrl)) result.source_ref = result.source_ref || genericUrl;
    else result.stream_url = result.stream_url || genericUrl;
  }
  if (result.source_ref && /^rtsps?:\/\//i.test(result.source_ref)) {
    try {
      const source = new URL(result.source_ref);
      if (source.username && !result.username) result.username = decodeURIComponent(source.username);
      if (source.password && !result.password) result.password = decodeURIComponent(source.password);
      source.username = ''; source.password = '';
      result.source_ref = source.toString();
    } catch { /* validateCameraForm sẽ báo URL nguồn sai định dạng */ }
  }
  const cleaned = Object.fromEntries(Object.entries(result).filter(([, value]) => value !== '')) as CameraQrPayload;
  if (!Object.keys(cleaned).length) throw new Error('Không nhận diện được thông tin camera trong mã QR.');
  return cleaned;
}

export function stunIceServers(stunUrl: string): RTCIceServer[] {
  const s = stunUrl.trim();
  if (!s || !/^stuns?:[^\s/]+(:\d+)?$/i.test(s)) return [];
  return [{ urls: s }];
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

export function snapshotFileName(placeCode: string, channelNo: number, now: Date): string {
  const code = placeCode.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'cam';
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  return `${code}-kenh${channelNo}-${stamp}.png`;
}

export function friendlyRpcError(code: string | undefined, message: string): string {
  if (message && message.trim() !== '') return message;
  if (code === '42501') return 'Bạn không có quyền thực hiện thao tác này.';
  if (code === 'P0002') return 'Không tìm thấy phòng vé hoặc cấu hình camera (có thể vừa bị xóa).';
  if (code === '23505') return 'Số kênh này đã được sử dụng.';
  return 'Không thực hiện được thao tác với máy chủ.';
}

/** Thông báo lỗi luồng thực tế + gợi ý MediaMTX / Go2RTC / NAT / Mixed Content, không giả Online. */
export function humanStreamError(opts: { kind: CameraProxyMode; url: string; pageProtocol: string; online?: boolean; detail?: string }): string {
  const { kind, url, pageProtocol } = opts;
  if (opts.online === false) {
    return 'Thiết bị đang mất kết nối mạng Internet (trình duyệt báo offline). Kiểm tra Wi-Fi/4G rồi bấm Thử lại.';
  }
  if (isMixedContentUrl(url, pageProtocol)) {
    return 'Trình duyệt đang chặn luồng (Mixed Content): trang TMS mở bằng HTTPS nhưng URL luồng là HTTP. Hãy cấp chứng chỉ TLS/HTTPS cho máy chủ MediaMTX/Go2RTC (hoặc đặt reverse proxy HTTPS trỏ về gateway) rồi bấm Thử lại.';
  }
  if (kind === 'webrtc') {
    return (opts.detail ? `WebRTC lỗi (${opts.detail}). ` : 'Không kết nối được luồng WebRTC/WHEP. ')
      + 'Nguyên nhân thường gặp: sai URL endpoint WHEP, gateway không bật CORS cho origin web, NAT/firewall chặn cổng media WebRTC (mặc định UDP/TCP 8555 cho Go2RTC hoặc UDP 8189 cho MediaMTX) khi xem từ mạng khác/LAN khác, hoặc đầu ghi đang tắt luồng.';
  }
  if (kind === 'mjpeg') {
    return 'Không nhận được khung hình MJPEG. Kiểm tra URL luồng có đúng định dạng multipart MJPEG do Go2RTC/proxy cấp không (trình duyệt không mở được rtsp://), CORS nếu phát từ domain khác, và kết nối mạng tới máy chủ proxy.';
  }
  return (opts.detail ? `Lỗi HLS (${opts.detail}). ` : 'Không tải được luồng HLS (.m3u8). ')
    + 'Kiểm tra URL playlist truy cập được từ thiết bị này, máy chủ đã bật CORS (Access-Control-Allow-Origin) cho HLS/segment, mở NAT cổng HTTPS từ ngoài phòng vé nếu xem ngoài LAN. Lưu ý camera/đầu ghi nên xuất sub-stream H.264 (không phải H.265/HEVC nếu trình duyệt không hỗ trợ giải mã).';
}

// --- Cơ chế tự kết nối lại khi mất kết nối ---
export const RECONNECT_DELAYS_MS: readonly number[] = [2_000, 5_000, 10_000, 20_000, 30_000];

/** Giãn cách lần thử kết nối lại: tăng dần rồi trần 30s để không dồn tải gateway, có hệ số jitter điều chỉnh quanh 1. */
export function nextReconnectDelayMs(retryIndex: number, jitterFactor = 1): number {
  const i = Math.max(0, Math.min(RECONNECT_DELAYS_MS.length - 1, Math.floor(retryIndex)));
  const base = RECONNECT_DELAYS_MS[i];
  const j = Math.min(1.3, Math.max(0.7, jitterFactor));
  return Math.round(base * j);
}

/** Trạng thái ICE của WebRTC cần bắt tay lại (disconnected thường là tạm thởi, xử lý riêng bằng bộ đếm giờ ân hạn). */
export function shouldReconnectIce(state: string): boolean {
  return state === 'failed' || state === 'closed';
}
