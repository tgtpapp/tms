import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasPermissionAtScope, hasPermissionAnywhere } from '../../src/lib/permissionAliases.ts';
import {
  DEFAULT_SPLIT, SPLIT_OPTIONS, splitColumns, splitSlotCount, streamKindOf, statusBadgeLabel,
  hasUrlUserinfo, isMixedContentUrl, validateCameraForm, buildCameraPayload, buildGatewayStreamUrl,
  buildDmssAndroidIntentUrl, buildDmssMarketUrl, DMSS_ANDROID_PACKAGE, DMSS_APP_STORE_URL, DMSS_PLAY_STORE_URL,
  platformHint, buildSystemQrUrl, stunIceServers, snapshotFileName, humanStreamError, isValidHttpUrl,
  safeWhepSessionUrl, safeWhepResponseSessionUrl,
  emptyCameraForm, cameraFormFromConfig, hideCameraStreamUrl, addRemoteTrackOnce, parseCameraQrPayload,
} from '../../src/lib/camera.ts';

test('Lưới chia màn mặc định 2x2 và các mốc 1x1, 2x2, 3x3, 4x4', () => {
  assert.equal(DEFAULT_SPLIT, '2x2');
  assert.deepEqual([...SPLIT_OPTIONS], ['1x1', '2x2', '3x3', '4x4']);
  assert.deepEqual(SPLIT_OPTIONS.map(splitColumns), [1, 2, 3, 4]);
  assert.deepEqual(SPLIT_OPTIONS.map(splitSlotCount), [1, 4, 9, 16]);
});

test('Nhãn trạng thái không gán Online giả cho kênh chưa kết nối hoặc bị tắt', () => {
  assert.equal(statusBadgeLabel('online'), 'Online');
  assert.equal(statusBadgeLabel('offline'), 'Offline');
  assert.equal(statusBadgeLabel('connecting'), 'Đang kết nối…');
  assert.equal(streamKindOf({ protocol: 'rtsp_proxy', proxy_mode: 'webrtc' }), 'webrtc');
  assert.equal(streamKindOf({ protocol: 'rtsp_proxy', proxy_mode: 'mjpeg' }), 'mjpeg');
  assert.equal(streamKindOf({ protocol: 'mjpeg', proxy_mode: 'hls' }), 'mjpeg');
});

test('Chặn userinfo tài khoản/mật khẩu trong URL nhưng cho phép @ ở đoạn path/query hợp lệ', () => {
  assert.equal(hasUrlUserinfo('https://user:pass@cam.local/x.m3u8'), true);
  assert.equal(hasUrlUserinfo('rtsp://admin:pass@10.0.0.2:554/Streaming/Channels/101'), true);
  assert.equal(hasUrlUserinfo('https://user@cam.local/x.m3u8'), true);
  assert.equal(hasUrlUserinfo('https://cam.local/hls/x.m3u8?a=1'), false);
  assert.equal(hasUrlUserinfo('https://cam.local/snap@2x.jpg'), false);
});

test('WHEP gộp audio/video streamless vào cùng MediaStream và không thêm track trùng', () => {
  const tracks: Array<{ id: string }> = [];
  const stream = {
    getTracks: () => [...tracks],
    addTrack: (track: { id: string }) => { tracks.push(track); },
  };
  const video = { id: 'remote-video' };
  const audio = { id: 'remote-audio' };
  assert.equal(addRemoteTrackOnce(stream, video), true);
  assert.equal(addRemoteTrackOnce(stream, audio), true);
  assert.equal(addRemoteTrackOnce(stream, video), false);
  assert.deepEqual(tracks, [video, audio]);
});

test('WHEP chỉ gửi DELETE phiên cùng origin, chặn Location chuyển host hoặc nhúng userinfo', () => {
  assert.equal(safeWhepSessionUrl('/whep/session/abc', 'https://media.example.com/cam/whep'), 'https://media.example.com/whep/session/abc');
  assert.equal(safeWhepSessionUrl('session/abc', 'https://media.example.com/cam/whep'), 'https://media.example.com/cam/session/abc');
  assert.equal(safeWhepSessionUrl('https://evil.example/steal', 'https://media.example.com/cam/whep'), null);
  assert.equal(safeWhepSessionUrl('https://user:pass@media.example.com/session', 'https://media.example.com/cam/whep'), null);
  assert.equal(safeWhepSessionUrl('/session', 'ftp://media.example.com/cam/whep'), null);
  assert.equal(safeWhepSessionUrl('/session', 'https://redirect.example.net/cam/whep', 'https://media.example.com/cam/whep'), null,
    'base phân giải của response không được mở rộng allowlist khỏi origin endpoint gốc');
  assert.equal(safeWhepSessionUrl(null, 'https://media.example.com/cam/whep'), null);
});

test('WHEP Location thiếu, sai origin hoặc không đọc được sẽ fail closed', () => {
  const endpointUrl = 'https://media.example.com/cam/whep';
  assert.equal(safeWhepResponseSessionUrl({
    headers: { get: () => '/cam/session/abc' }, url: endpointUrl,
  }, endpointUrl), 'https://media.example.com/cam/session/abc');
  assert.equal(safeWhepResponseSessionUrl({
    headers: { get: () => null }, url: endpointUrl,
  }, endpointUrl), null, 'header Location bị CORS che không được xem là session có thể dọn dẹp');
  assert.equal(safeWhepResponseSessionUrl({
    headers: { get: () => 'https://attacker.example/session' }, url: endpointUrl,
  }, endpointUrl), null, 'Location sai origin không được phép tạo DELETE ngoài gateway');
  assert.equal(safeWhepResponseSessionUrl({
    headers: { get: () => { throw new TypeError('header not exposed'); } }, url: endpointUrl,
  }, endpointUrl), null, 'header getter ném lỗi cũng phải chặn tự reconnect');
  assert.equal(safeWhepResponseSessionUrl({
    get headers() { throw new TypeError('response headers unavailable'); }, url: endpointUrl,
  }, endpointUrl), null, 'headers không đọc được cũng phải fail closed');
});

test('Phát hiện mixed content HTTPS trang -> HTTP luồng', () => {
  assert.equal(isMixedContentUrl('http://192.168.1.20:8888/ch1/index.m3u8', 'https:'), true);
  assert.equal(isMixedContentUrl('http://192.168.1.20:8888/ch1/index.m3u8', 'http:'), false);
  assert.equal(isMixedContentUrl('https://cam.example.com/ch1.m3u8', 'https:'), false);
});

test('URL phát phải là HTTP(S) tuyệt đối, có host và không chứa userinfo / khoảng trắng', () => {
  assert.equal(isValidHttpUrl('https://media.example.com/cam1/index.m3u8'), true);
  assert.equal(isValidHttpUrl('https://media.example.com/cam1/index.m3u8?token=abc#player'), true);
  assert.equal(isValidHttpUrl('http://192.168.1.50:8888/live'), true);
  assert.equal(isValidHttpUrl('https:///missing-host'), false);
  assert.equal(isValidHttpUrl('https://media.example.com/live stream'), false);
  assert.equal(isValidHttpUrl('https://media.example.com\\\\live'), false);
  assert.equal(isValidHttpUrl('https://media.example.com:abc/live'), false);
  assert.equal(isValidHttpUrl('https://media.example.com:65536/live'), false);
  assert.equal(isValidHttpUrl('https://bad^host.example.com/live'), false);
  assert.equal(isValidHttpUrl('https://foo_bar.example.com/live'), false);
  assert.equal(isValidHttpUrl('https://foo..bar.example.com/live'), false);
  assert.equal(isValidHttpUrl('https://-foo.example.com/live'), false);
  assert.equal(isValidHttpUrl('https://foo-.example.com/live'), false);
  assert.equal(isValidHttpUrl('https://media.example.com./live'), true, 'hostname DNS có dấu chấm cuối hợp lệ');
  assert.equal(isValidHttpUrl('https://example.123/live'), false, 'nhãn cuối số bị URL parser hiểu thành IPv4');
  assert.equal(isValidHttpUrl('https://xn--bcher-kva.example/live'), false,
    'từ chối cả punycode hợp lệ vì PostgreSQL chưa có IDNA parser đồng nhất với browser');
  assert.equal(isValidHttpUrl('https://xn--g.example/live'), false, 'WHATWG từ chối nhãn punycode không hợp lệ');
  assert.equal(isValidHttpUrl('https://xn--invalid-.example/live'), false,
    'không nhận A-label giả/không chuẩn dù WHATWG URL hiện có thể giữ nguyên hostname');
  assert.equal(isValidHttpUrl('https://XN--BCHER-KVA.example/live'), false, 'chặn A-label không phân biệt hoa thường');
  assert.equal(isValidHttpUrl('https://exa%6Dple.example.com/live'), false, 'không nhận percent-encoding trong hostname');
  assert.equal(isValidHttpUrl('https://192.168.001.50/live'), false, 'không nhận IPv4 shorthand/leading zero');
  assert.equal(isValidHttpUrl('https://127.1/live'), false, 'không nhận IPv4 rút gọn');
  assert.equal(isValidHttpUrl('https://0x7f/live'), false, 'không nhận IPv4 hex kiểu legacy');
  assert.equal(isValidHttpUrl('https://media.0x/live'), false, 'không nhận nhãn cuối 0x rỗng mà WHATWG hiểu là IPv4 0');
  assert.equal(isValidHttpUrl('https://192.168.1.1./live'), false, 'không nhận IPv4 có dấu chấm dư');
  assert.equal(isValidHttpUrl('https://192.168.1.50:/live'), false, 'không nhận port khai báo rỗng');
  assert.equal(isValidHttpUrl('https://example.com/\u0000live'), false, 'không nhận NUL mà URL parser âm thầm encode');
  assert.equal(isValidHttpUrl('https://example.com/a\u00a0b'), false, 'không nhận khoảng trắng NBSP trong URL');
  assert.equal(isValidHttpUrl('https://example.com/a\u0085b'), false, 'không nhận ký tự NEL trong URL');
  assert.equal(isValidHttpUrl('https://example.com/a\ufeffb'), false, 'không nhận BOM/FEFF trong URL');
  const urlPrefix = 'https://example.com/';
  assert.equal(isValidHttpUrl(urlPrefix + '😀'.repeat(2000 - [...urlPrefix].length)), true,
    'giới hạn 2000 ký tự Unicode khớp char_length PostgreSQL');
  assert.equal(isValidHttpUrl(urlPrefix + '😀'.repeat(2001 - [...urlPrefix].length)), false,
    'URL vượt 2000 ký tự Unicode bị từ chối');
  assert.equal(isValidHttpUrl('https://[not-ipv6]/live'), false);
  assert.equal(isValidHttpUrl('https://[2001:db8::1]:8443/live'), true);
  assert.equal(isValidHttpUrl('https://user:pass@media.example.com/live'), false);
  assert.equal(isValidHttpUrl('javascript:alert(1)'), false);
  const base = { ...emptyCameraForm(1), protocol: 'hls' as const };
  assert.match(validateCameraForm({ ...base, stream_url: 'https:///missing-host' }) ?? '', /URL luồng không hợp lệ/);
  assert.match(validateCameraForm({ ...base, stream_url: 'https://xn--bcher-kva.example/live' }) ?? '', /IDN\/punycode chưa được hỗ trợ/,
    'lỗi form hướng người dùng dùng hostname DNS ASCII/IP thay vì hostname IDN');
});

test('Kiểm dữ liệu form: RTSP trực tiếp bị chặn khỏi URL trình duyệt, hướng dẫn MediaMTX/Go2RTC', () => {
  const base = { ...emptyCameraForm(1), protocol: 'rtsp_proxy' as const };
  assert.match(validateCameraForm({ ...base, stream_url: 'rtsp://192.168.1.50:554/cam1' }) ?? '', /Trình duyệt không phát trực tiếp RTSP.*MediaMTX\/Go2RTC/);
  assert.equal(validateCameraForm({ ...base, source_ref: 'rtsp://192.168.1.50:554/cam1', stream_url: 'https://proxy.example.com/ch1.m3u8' }), null);
  assert.match(validateCameraForm({ ...base, source_ref: 'rtsp://u:p@192.168.1.50:554/cam1', stream_url: 'https://proxy.example.com/ch1.m3u8' }) ?? '', /không được chứa user:pass/);
  assert.match(validateCameraForm({ ...emptyCameraForm(0), channel_no: '0' }) ?? '', /Số kênh/);
});

test('Payload lưu camera không gửi mật khẩu khi để trống và không mang mật khẩu từ server vào form', () => {
  const cfg = cameraFormFromConfig({
    name: 'Cổng A', channel_no: 2, protocol: 'rtsp_proxy', proxy_mode: 'hls',
    stream_url: 'https://proxy.example.com/c2.m3u8', source_ref: 'rtsp://10.0.0.8:554/ch2',
    serial_no: 'SN123', username: 'u_cam', note: 'ghi chú', is_active: false, sort_order: 4, has_password: true,
  });
  assert.equal(cfg.password, '', 'server không trả password nên form không có password');
  const p = buildCameraPayload(cfg);
  assert.equal('password' in p, false);
  assert.equal(p.is_active, false);
  assert.equal(p.protocol, 'rtsp_proxy');

  const changed = buildCameraPayload({ ...cfg, password: 'NewTypedPass42' });
  assert.equal(changed.password, 'NewTypedPass42');

  const cleared = buildCameraPayload({ ...cfg, password: 'NênBịBỏQua', clear_password: true });
  assert.equal(cleared.clear_password, true);
  assert.equal('password' in cleared, false);

  const hiddenUrl = cameraFormFromConfig({ ...cfg, stream_url: '', has_stream_url: true, stream_url_hidden: true });
  assert.equal('stream_url' in buildCameraPayload(hiddenUrl), false, 'editor không có office.view giữ nguyên URL hiện có khi để trống');
  assert.equal(buildCameraPayload({ ...hiddenUrl, stream_url: 'https://new.example.com/live' }).stream_url, 'https://new.example.com/live');
  const typedThenCleared = { ...hiddenUrl, stream_url: 'https://new.example.com/live', stream_url_hidden: true };
  assert.equal('stream_url' in buildCameraPayload({ ...typedThenCleared, stream_url: '' }), false,
    'editor không có office.view nhập rồi xóa URL mới vẫn giữ URL đang có trên server');
  assert.equal(buildCameraPayload({ ...hiddenUrl, stream_url: '', stream_url_hidden: false }).stream_url, '', 'editor có quyền xem có thể xóa URL');
});

test('Ẩn URL luồng khỏi state sau khi mất office.view nhưng giữ cờ cấu hình', () => {
  assert.deepEqual(hideCameraStreamUrl({
    id: 'cam-1', stream_url: 'https://media.example.com/live?secret=token',
  }), {
    id: 'cam-1', stream_url: '', has_stream_url: true, stream_url_hidden: true,
  });
  assert.deepEqual(hideCameraStreamUrl({ id: 'cam-2', stream_url: '', has_stream_url: false }), {
    id: 'cam-2', stream_url: '', has_stream_url: false, stream_url_hidden: false,
  });
});

test('Dựng URL gateway chuẩn cho Go2RTC và MediaMTX (không bịa MJPEG cho MediaMTX)', () => {
  assert.equal(
    buildGatewayStreamUrl({ vendor: 'go2rtc', gateway: 'https://go2.example.com/', streamName: 'pv1_ch1', mode: 'hls' }),
    'https://go2.example.com/api/stream.m3u8?src=pv1_ch1',
  );
  assert.equal(
    buildGatewayStreamUrl({ vendor: 'go2rtc', gateway: 'https://go2.example.com', streamName: 'pv1 ch2', mode: 'webrtc' }),
    'https://go2.example.com/api/webrtc?src=pv1%20ch2',
  );
  assert.equal(
    buildGatewayStreamUrl({ vendor: 'go2rtc', gateway: 'https://go2.example.com', streamName: 'pv1_ch3', mode: 'mjpeg' }),
    'https://go2.example.com/api/stream.mjpeg?src=pv1_ch3',
  );
  assert.equal(
    buildGatewayStreamUrl({ vendor: 'mediamtx', gateway: 'https://mtx.example.com:8888', streamName: 'cam1', mode: 'hls' }),
    'https://mtx.example.com:8888/cam1/index.m3u8',
  );
  assert.equal(
    buildGatewayStreamUrl({ vendor: 'mediamtx', gateway: 'https://mtx.example.com:8889', streamName: 'cam1', mode: 'webrtc' }),
    'https://mtx.example.com:8889/cam1/whep',
  );
  assert.throws(() => buildGatewayStreamUrl({ vendor: 'mediamtx', gateway: 'https://mtx.example.com', streamName: 'cam1', mode: 'mjpeg' }), /MediaMTX không phát trực tiếp MJPEG/);
  assert.throws(() => buildGatewayStreamUrl({ vendor: 'go2rtc', gateway: 'https://u:p@go2.example.com', streamName: 'c', mode: 'hls' }), /không chứa tài khoản\/mật khẩu/);
  assert.throws(() => buildGatewayStreamUrl({ vendor: 'go2rtc', gateway: 'https:///missing-host', streamName: 'c', mode: 'hls' }), /URL HTTP\(S\) hợp lệ/);
  assert.throws(() => buildGatewayStreamUrl({ vendor: 'go2rtc', gateway: 'https://go2.example.com/?token=x', streamName: 'c', mode: 'hls' }), /không được có query hoặc fragment/);
  assert.throws(() => buildGatewayStreamUrl({ vendor: 'go2rtc', gateway: 'https://go2.example.com?', streamName: 'c', mode: 'hls' }), /không được có query hoặc fragment/);
  assert.throws(() => buildGatewayStreamUrl({ vendor: 'go2rtc', gateway: 'https://go2.example.com#', streamName: 'c', mode: 'hls' }), /không được có query hoặc fragment/);
  assert.throws(() => buildGatewayStreamUrl({ vendor: 'mediamtx', gateway: 'https://mtx.example.com', streamName: '../admin', mode: 'hls' }), /không được chứa đoạn đường dẫn/);
});

test('Liên kết mở DMSS chỉ dùng package/link store đã kiểm chứng, không bịa custom scheme lạ', () => {
  assert.equal(DMSS_ANDROID_PACKAGE, 'com.mm.android.DMSS');
  assert.ok(DMSS_APP_STORE_URL.includes('id1493268178'));
  assert.ok(DMSS_PLAY_STORE_URL.includes('id=com.mm.android.DMSS'));
  const intent = buildDmssAndroidIntentUrl();
  assert.ok(intent.includes(`package=${DMSS_ANDROID_PACKAGE};`));
  assert.ok(intent.includes('S.browser_fallback_url='));
  assert.ok(intent.endsWith(';end'));
  assert.equal(buildDmssMarketUrl(), 'market://details?id=com.mm.android.DMSS');
  assert.equal(platformHint('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit'), 'android');
  assert.equal(platformHint('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Mobile'), 'ios');
  assert.equal(platformHint('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0'), 'desktop');
});

test('QR mã hóa đúng origin của hệ thống và cấu hình STUN cho WebRTC được lọc sạch', () => {
  assert.equal(buildSystemQrUrl('https://tms.example.com:8443/login?token=xyz#abc'), 'https://tms.example.com:8443');
  assert.deepEqual(stunIceServers(''), []);
  assert.deepEqual(stunIceServers('https://evil.example.com'), []);
  assert.deepEqual(stunIceServers('stun:stun.example.com:3478'), [{ urls: 'stun:stun.example.com:3478' }]);
});

test('Tên tệp snapshot lấy mã phòng vé thật và an toàn ký tự', () => {
  const d = new Date(2026, 11, 21, 9, 5, 7);
  assert.equal(snapshotFileName('PV-BH 01', 3, d), 'PV-BH01-kenh3-20261221-090507.png');
  assert.equal(snapshotFileName('***', 1, d), 'cam-kenh1-20261221-090507.png');
});

test('Thông báo lỗi luồng nêu đúng nguyên nhân mixed content, mất mạng, WebRTC/NAT và CORS', () => {
  assert.match(humanStreamError({ kind: 'hls', url: 'http://192.168.1.5/s.m3u8', pageProtocol: 'https:' }), /Mixed Content.*HTTPS/);
  assert.match(humanStreamError({ kind: 'hls', url: 'https://192.168.1.5/s.m3u8', pageProtocol: 'https:', online: false }), /mất kết nối mạng/);
  assert.match(humanStreamError({ kind: 'webrtc', url: 'https://g.example.com/whep', pageProtocol: 'https:' }), /WebRTC.*NAT/);
  assert.match(humanStreamError({ kind: 'hls', url: 'https://g.example.com/s.m3u8', pageProtocol: 'https:' }), /CORS/);
});

test('Lịch tự kết nối lại giãn dần và không vượt trần 30 giây', async () => {
  const { RECONNECT_DELAYS_MS, nextReconnectDelayMs, shouldReconnectIce } = await import('../../src/lib/camera.ts');
  assert.deepEqual([...RECONNECT_DELAYS_MS], [2000, 5000, 10000, 20000, 30000]);
  assert.deepEqual([0, 1, 2, 3, 4, 10, 100].map((i) => nextReconnectDelayMs(i)), [2000, 5000, 10000, 20000, 30000, 30000, 30000]);
  assert.ok(nextReconnectDelayMs(0, 1.3) <= 2600 && nextReconnectDelayMs(0, 0.5) >= 1400);
  assert.equal(shouldReconnectIce('failed'), true);
  assert.equal(shouldReconnectIce('closed'), true);
  assert.equal(shouldReconnectIce('disconnected'), false);
  assert.equal(shouldReconnectIce('connected'), false);
});

test('Đọc QR thiết bị và QR cấu hình đã lưu mà không tự bịa trường còn thiếu', () => {
  assert.deepEqual(parseCameraQrPayload('SN-DH-123456'), { serial_no: 'SN-DH-123456' });
  assert.deepEqual(parseCameraQrPayload('{"SN":"ABC123","device_name":"Cổng chính","channel":2}'), {
    serial_no: 'ABC123', name: 'Cổng chính', channel_no: '2',
  });
  const rtsp = parseCameraQrPayload('{"rtsp_url":"rtsp://admin:CamPass@192.168.1.10:554/Streaming/Channels/101"}');
  assert.equal(rtsp.username, 'admin');
  assert.equal(rtsp.password, 'CamPass');
  assert.equal(rtsp.source_ref, 'rtsp://192.168.1.10:554/Streaming/Channels/101');
  const params = parseCameraQrPayload('https://device.example/setup?sn=Q123&username=viewer&url=https%3A%2F%2Fmedia.example.com%2Fcam.m3u8');
  assert.equal(params.serial_no, 'Q123');
  assert.equal(params.username, 'viewer');
  assert.equal(params.stream_url, 'https://media.example.com/cam.m3u8');
  assert.throws(() => parseCameraQrPayload(''), /QR không có dữ liệu/);
  assert.throws(() => parseCameraQrPayload('https://device.example/setup'), /QR chứa URL nhưng không có trường cấu hình/);
});

test('Quyền legacy branch.manage và office.manage vẫn cấp đúng thao tác granular theo phạm vi', () => {
  const branchGrant = [{ permission_code: 'branch.manage', scope_type: 'branch' as const, scope_id: 'branch-1' }];
  assert.equal(hasPermissionAtScope(branchGrant, 'branch.add', 'branch-1'), true);
  assert.equal(hasPermissionAtScope(branchGrant, 'branch.edit', 'branch-1'), true);
  assert.equal(hasPermissionAtScope(branchGrant, 'branch.delete', 'branch-1'), true);
  assert.equal(hasPermissionAtScope(branchGrant, 'branch.edit', 'branch-2'), false);
  const officeGrant = [{ permission_code: 'office.manage', scope_type: 'ticket_office' as const, scope_id: 'office-1' }];
  assert.equal(hasPermissionAtScope(officeGrant, 'office.add', 'branch-1', 'office-1'), true);
  assert.equal(hasPermissionAtScope(officeGrant, 'office.edit', 'branch-1', 'office-1'), true);
  assert.equal(hasPermissionAtScope(officeGrant, 'office.delete', 'branch-1', 'office-1'), true);
  assert.equal(hasPermissionAtScope(officeGrant, 'office.delete', 'branch-1', 'office-2'), false);
  assert.equal(hasPermissionAnywhere(officeGrant, 'office.edit'), true);
  assert.equal(hasPermissionAnywhere(officeGrant, 'office.manage'), true);
});
