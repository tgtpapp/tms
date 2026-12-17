// Kiểm thử Trợ lý AI Đa phương thức (Gemini Live): chạy bằng `npm run test:unit`.
//
// Quan trọng nhất là tính ĐỒNG NHẤT hai phía:
//   - Danh sách công cụ trình duyệt (utils/aiTransportTools.ts) phải khớp y hệt khai báo
//     máy chủ khóa trong ephemeral token (supabase/functions/_shared/ai_live.ts).
//   - Setup khóa trong token không được để lối "hồi phục phiên" (sessionResumption) —
//     vì khóa toàn bộ bidiGenerateContentSetup thì client không thể tự ý thay system prompt / tool.
//   - Thao tác ghi dữ liệu đúng 2 công cụ và luôn đi qua xác nhận (AI_CONFIRM_TOOLS).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_CONFIRM_TOOLS,
  AI_TOOL_NAMES,
  buildActionSummary,
  formatTime24,
  isConfirmTool,
  localDayIso,
  normalizePhoneOrCode,
  normalizeQuery,
} from '../../src/utils/aiTransportTools.ts';
import {
  LIVE_MODEL_DEFAULT,
  LIVE_VOICE_DEFAULT,
  LIVE_WS_PATH,
  buildLiveSetup,
  buildLiveSystemInstruction,
  liveToolDeclarations,
  liveToolNames,
  type LivePermissions,
} from '../../../supabase/functions/_shared/ai_live.ts';
import { decodeWsFrame } from '../../src/lib/wsFrame.ts';

const FULL: LivePermissions = { data: true, sell: true, tripEdit: true };

// ---------- Đồng nhất danh sách công cụ hai phía ----------

test('parity: AI_TOOL_NAMES (trình duyệt) khớp liveToolNames (máy chủ)', () => {
  assert.deepEqual([...AI_TOOL_NAMES], liveToolNames(FULL));
});

test('parity: khai báo máy chủ đủ 6 công cụ, đúng tên và có schema object', () => {
  const decls = liveToolDeclarations(FULL);
  assert.equal(decls.length, 6);
  assert.deepEqual(decls.map((d) => d.name).sort(), [...AI_TOOL_NAMES].sort());
  for (const d of decls) {
    assert.equal(typeof d.description, 'string');
    assert.equal(d.parameters.type, 'object');
    assert.ok(Object.keys(d.parameters.properties).length > 0);
  }
});

test('quyền: không có data → không công cụ nào; thiếu sell/tripEdit → thiếu đúng công cụ ghi', () => {
  assert.deepEqual(liveToolNames({ data: false, sell: true, tripEdit: true }), []);
  assert.deepEqual(liveToolNames({ data: true, sell: true, tripEdit: false }), [
    'search_trips', 'check_seat_availability', 'find_ticket_or_parcel', 'get_driver_vehicle_status', 'create_booking_draft',
  ]);
  assert.deepEqual(liveToolNames({ data: true, sell: false, tripEdit: true }), [
    'search_trips', 'check_seat_availability', 'find_ticket_or_parcel', 'get_driver_vehicle_status', 'assign_driver_or_vehicle',
  ]);
});

test('xác nhận: đúng 2 công cụ ghi dữ liệu, mọi công cụ khác không cần xác nhận', () => {
  assert.deepEqual([...AI_CONFIRM_TOOLS], ['create_booking_draft', 'assign_driver_or_vehicle']);
  for (const name of AI_CONFIRM_TOOLS) assert.ok((AI_TOOL_NAMES as readonly string[]).includes(name));
  assert.ok(isConfirmTool('create_booking_draft'));
  assert.ok(isConfirmTool('assign_driver_or_vehicle'));
  assert.ok(!isConfirmTool('search_trips'));
  assert.ok(!isConfirmTool('check_seat_availability'));
  assert.ok(!isConfirmTool('find_ticket_or_parcel'));
  assert.ok(!isConfirmTool('get_driver_vehicle_status'));
});

// ---------- Setup khóa trong token ----------

test('setup: khóa toàn bộ — không có lối sessionResumption, phản hồi AUDIO, VAD ngắt lời', () => {
  const setup = buildLiveSetup({
    model: LIVE_MODEL_DEFAULT,
    voice: LIVE_VOICE_DEFAULT,
    systemInstruction: 'hướng dẫn',
    tools: liveToolDeclarations(FULL),
  });
  assert.equal('sessionResumption' in setup, false);
  assert.equal(setup.model, `models/${LIVE_MODEL_DEFAULT}`);
  const gen = setup.generationConfig as { responseModalities: string[]; speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: string } } } };
  assert.deepEqual(gen.responseModalities, ['AUDIO']);
  assert.equal(gen.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, LIVE_VOICE_DEFAULT);
  // activityHandling ở CẤP RealtimeInputConfig (proto v1beta) — gửi sai cấp vào
  // automaticActivityDetection làm auth_tokens từ chối "Cannot find field".
  const rt = setup.realtimeInputConfig as {
    automaticActivityDetection: { disabled: boolean; startOfSpeechSensitivity: string; prefixPaddingMs: number; silenceDurationMs: number; activityHandling?: string };
    activityHandling: string;
    turnCoverage: string;
  };
  assert.equal(rt.activityHandling, 'START_OF_ACTIVITY_INTERRUPTS');
  assert.equal(rt.turnCoverage, 'TURN_INCLUDES_ONLY_ACTIVITY');
  assert.equal('activityHandling' in rt.automaticActivityDetection, false);
  const vad = rt.automaticActivityDetection;
  assert.equal(vad.disabled, false);
  assert.equal(vad.startOfSpeechSensitivity, 'START_SENSITIVITY_HIGH');
  // Chống nhiễu: bắt đầu cần ≥80ms tiếng rõ, kết thúc lượt cần300ms im lặng.
  assert.equal(vad.prefixPaddingMs, 80);
  assert.equal(vad.silenceDurationMs, 300);
  assert.ok(setup.inputAudioTranscription);
  assert.ok(setup.outputAudioTranscription);
  assert.ok(setup.contextWindowCompression);
  // Công cụ nằm trong setup (khóa theo token) chứ không phải client tự gửi sau.
  assert.equal((setup.tools as { functionDeclarations: unknown[] }[])[0].functionDeclarations.length, 6);
});

test('setup: đường dẫn WebSocket đúng chuẩn BidiGenerateContentConstrained', () => {
  assert.ok(LIVE_WS_PATH.includes('BidiGenerateContentConstrained'));
  assert.ok(LIVE_WS_PATH.startsWith('/ws/'));
});

test('decode khung WS: string / ArrayBuffer / Blob đều ra đúng chuỗi; kiểu lạ về null', async () => {
  const json = '{"setupComplete":true}';
  assert.equal(await decodeWsFrame(json), json);
  assert.equal(await decodeWsFrame(new TextEncoder().encode(json).buffer), json);
  assert.equal(await decodeWsFrame(new Blob([json])), json);
  assert.equal(await decodeWsFrame(123), null);
  assert.equal(await decodeWsFrame(null), null);
});

// ---------- System instruction ----------

test('system instruction: đủ ngữ cảnh, tiếng Việt, 24h, quy tắc xác nhận', () => {
  const txt = buildLiveSystemInstruction({
    tenantName: 'Nhà xe TMS',
    userName: 'Cường',
    screen: 'Bảng điều hành',
    day: '05/12/2026',
    perm: FULL,
  });
  assert.ok(txt.includes('Nhà xe TMS'));
  assert.ok(txt.includes('Bảng điều hành'));
  assert.ok(txt.includes('05/12/2026'));
  assert.ok(txt.includes('24h'));
  assert.ok(txt.includes('Xác nhận'));
  assert.ok(txt.includes('create_booking_draft'));
  assert.ok(txt.includes('[Phiên mới]'));
  assert.ok(!txt.includes('CHƯA được cấp quyền'));
});

test('system instruction: không có quyền data thì cấm đoán số liệu', () => {
  const txt = buildLiveSystemInstruction({
    tenantName: 'Nhà xe TMS',
    userName: 'Cường',
    screen: 'Tổng quan',
    day: '05/12/2026',
    perm: { data: false, sell: false, tripEdit: false },
  });
  assert.ok(txt.includes('CHƯA được cấp quyền'));
});

// ---------- Hàm thuần của trình duyệt ----------

test('localDayIso: YYYY-MM-DD theo giờ máy', () => {
  assert.equal(localDayIso(new Date(2026, 11, 5)), '2026-12-05');
  assert.equal(localDayIso(new Date(2026, 0, 9)), '2026-01-09');
});

test('normalizeQuery: thường hóa + gộp khoảng trắng', () => {
  assert.equal(normalizeQuery('  Hà   Nội '), 'hà nội');
  assert.equal(normalizeQuery(undefined), '');
});

test('normalizePhoneOrCode: không nuốt ký tự mã đơn', () => {
  assert.equal(normalizePhoneOrCode(' 0901 234 567 '), '0901 234 567');
  assert.equal(normalizePhoneOrCode('PX-2026-001'), 'PX-2026-001');
});

test('formatTime24: định dạng giờ 24h, thiếu dữ liệu → dấu —', () => {
  assert.equal(formatTime24('2026-12-05T17:05:00'), '17:05');
  assert.equal(formatTime24('2026-12-05T07:09:00'), '07:09');
  assert.equal(formatTime24(''), '—');
  assert.equal(formatTime24(null), '—');
});

test('buildActionSummary: giữ chỗ đủ 4 dòng, điều phối chỉ hiện phần có giá trị', () => {
  const hold = buildActionSummary('create_booking_draft', {
    trip_id: 't1', seat: 'A12', from_stop: 'BX Miền Đông', to_stop: 'BX Đà Lạt', name: 'Nguyễn Văn A', phone: '0901',
  }, { tripLabel: '08:30 Hà Nội — Đà Lạt' });
  assert.equal(hold.title, 'Giữ chỗ / tạo đơn nháp');
  assert.equal(hold.lines[0], 'Chuyến: 08:30 Hà Nội — Đà Lạt');
  assert.ok(hold.lines.some((l) => l.includes('A12')));
  assert.ok(hold.lines.some((l) => l.includes('Nguyễn Văn A')));

  const assign = buildActionSummary('assign_driver_or_vehicle', {
    trip_id: 't1', vehicle_plate: '51B-12345', driver1: 'Trần B', driver2: '', assistant: '',
  }, { tripLabel: '08:30 Hà Nội' });
  assert.equal(assign.title, 'Điều phối xe / tài xế');
  assert.ok(assign.lines.some((l) => l.includes('51B-12345')));
  assert.ok(assign.lines.some((l) => l.includes('Trần B')));
  assert.ok(!assign.lines.some((l) => l.includes('Phụ xe')));
});
