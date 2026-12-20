// Sửa sâu lỗi "không nghe thấy tiếng AI" + "giọng lúc nam lúc nữ" của Trợ lý AI Đa phương thức.
//
// Ba nhóm bị khoá lại:
//   (1) méo cao độ khi model trả audio/pcm với tỷ lệ lấy mẫu khác 24kHz (giọng nữ nghe thành
//       giọng nam và ngược lại) — phải đọc rate từ mimeType rồi quy đổi trước khi phát;
//   (2) giọng nói bị chọn ngẫu nhiên mỗi phiên / mỗi lần nối lại mạng — phải khóa giọng bằng
//       prebuiltVoiceConfig.voiceName (VoiceConfig là oneof, chỉ một đường) và lọc giá trị env;
//   (3) giọng TTS của trình duyệt phải chọn TẤT ĐỊNH — thứ tự getVoices() trên Android không
//       ổn định, lấy "giọng đầu tiên" sẽ làm lúc nam lúc nữ.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAudioRate, resamplePcm16, DEFAULT_PLAY_RATE } from '../../src/lib/liveAudio.ts';
import { pickViVoice } from '../../src/lib/voice.ts';
import { buildLiveSetup, buildLiveSpeechConfig, liveSetupProblems, normalizeLiveVoice, LIVE_VOICE_DEFAULT } from '../../../supabase/functions/_shared/ai_live.ts';

// ---------- (1) Tỷ lệ lấy mẫu của đường phát ----------

test('parseAudioRate: đọc rate từ mimeType, không đoán bừa khi thiếu/không hợp lệ', () => {
  assert.equal(parseAudioRate('audio/pcm;rate=16000'), 16000);
  assert.equal(parseAudioRate('audio/pcm;rate=48000'), 48000);
  assert.equal(parseAudioRate('audio/pcm'), DEFAULT_PLAY_RATE);
  assert.equal(parseAudioRate(undefined), DEFAULT_PLAY_RATE);
  assert.equal(parseAudioRate('audio/pcm;rate=999999'), DEFAULT_PLAY_RATE, 'rate ngoài 8–96kHz bị bỏ');
  assert.equal(parseAudioRate('audio/pcm;rate=abc'), DEFAULT_PLAY_RATE);
});

function pcm16(samples: number[]): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  samples.forEach((v, i) => {
    const s = Math.max(-32768, Math.min(32767, v | 0));
    out[i * 2] = s & 0xff;
    out[i * 2 + 1] = (s >> 8) & 0xff;
  });
  return out;
}

test('resamplePcm16: cùng rate trả nguyên gốc; đổi rate đúng tỷ lệ, giữ biên độ', () => {
  const src = pcm16([0, 1000, -1000, 20000, -20000, 0]);
  assert.equal(resamplePcm16(src, 24000, 24000), src, 'cùng rate → nguyên vẹn');

  const up = resamplePcm16(pcm16([0, 16000, -16000, 0]), 16000, 24000);
  assert.equal(up.length, 6 * 2, '16k→24k: 4 mẫu thành 6 mẫu');

  const down = resamplePcm16(pcm16(new Array(16).fill(1234)), 48000, 24000);
  assert.equal(down.length, 8 * 2, '48k→24k: 16 mẫu thành 8 mẫu');

  // Tín hiệu hằng số phải ra hằng số (nội suy không làm hỏng biên độ → không đổi "giới tính" giọng)
  const flat = resamplePcm16(pcm16(new Array(10).fill(20000)), 16000, 24000);
  for (let i = 0; i < flat.length / 2; i++) {
    let v = flat[i * 2] | (flat[i * 2 + 1] << 8);
    if (v & 0x8000) v -= 0x10000;
    assert.ok(Math.abs(v - 20000) <= 1, `mẫu ${i} giữ biên độ ~20000`);
  }

  const one = resamplePcm16(pcm16([5]), 16000, 24000);
  assert.equal(one.length, 2, 'nguồn chỉ 1 mẫu → không nội suy lỗi');
});

// ---------- (2) Khóa giọng ở cả hai đường của VoiceConfig ----------

test('buildLiveSetup: giọng khóa đúng MỘT trường oneof (prebuiltVoiceConfig.voiceName), không gửi voice', () => {
  const setup = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Aoede', systemInstruction: 'x', tools: [] });
  const gc = setup.generationConfig as { responseModalities: string[]; speechConfig: { voiceConfig: Record<string, unknown> } };
  assert.deepEqual(gc.responseModalities, ['AUDIO']);
  assert.deepEqual(gc.speechConfig.voiceConfig, { prebuiltVoiceConfig: { voiceName: 'Aoede' } },
    'VoiceConfig là oneof: đặt cả voice cạnh prebuiltVoiceConfig làm auth_tokens từ chối');
  assert.equal('voice' in gc.speechConfig.voiceConfig, false);
});

// ---------- (2b) Chốt chặn cấu trúc: oneof voice_config chỉ một trường, một chuẩn đặt tên ----------

const TOOL_WITH_SNAKE_ARGS = {
  name: 'search_trips',
  description: 'Tìm chuyến theo ngày / tuyến',
  parameters: {
    type: 'object' as const,
    properties: { route_name: { type: 'string', description: 'Tên tuyến' }, date: { type: 'string', description: 'Ngày' } },
    required: ['route_name'],
  },
};

test('buildLiveSpeechConfig: VoiceConfig có đúng MỘT trường oneof, giọng rác về mặc định', () => {
  const sc = buildLiveSpeechConfig('Kore');
  assert.deepEqual(Object.keys(sc.voiceConfig), ['prebuiltVoiceConfig']);
  assert.deepEqual(sc.voiceConfig, { prebuiltVoiceConfig: { voiceName: 'Kore' } });
  assert.deepEqual(buildLiveSpeechConfig('giọng lạ').voiceConfig, { prebuiltVoiceConfig: { voiceName: LIVE_VOICE_DEFAULT } });
  assert.deepEqual(buildLiveSpeechConfig(null).voiceConfig, { prebuiltVoiceConfig: { voiceName: LIVE_VOICE_DEFAULT } });
});

test('buildLiveSetup: không lỗi cấu trúc; tên tham số snake_case trong properties không bị coi là trường API', () => {
  const setup = buildLiveSetup({
    model: 'gemini-3.8-live', voice: 'Aoede', systemInstruction: 'x', tools: [TOOL_WITH_SNAKE_ARGS],
  });
  assert.deepEqual(liveSetupProblems(setup), [], 'payload gửi auth_tokens phải sạch: oneof một trường, toàn camelCase');
});

test('buildLiveSetup: đúng tập khóa camelCase của BidiGenerateContentSetup (không tự thêm/đổi tên)', () => {
  const setup = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Aoede', systemInstruction: 'x', tools: [TOOL_WITH_SNAKE_ARGS] });
  // Khóa cấp 1 theo tài liệu Live API: model, systemInstruction, tools, generationConfig,
  // realtimeInputConfig, inputAudioTranscription, outputAudioTranscription, contextWindowCompression.
  assert.deepEqual(Object.keys(setup).sort(), [
    'contextWindowCompression', 'generationConfig', 'inputAudioTranscription',
    'model', 'outputAudioTranscription', 'realtimeInputConfig', 'systemInstruction', 'tools',
  ]);
  assert.equal(setup.model, 'models/gemini-3.8-live');
  const gc = setup.generationConfig as Record<string, unknown>;
  assert.deepEqual(Object.keys(gc).sort(), ['responseModalities', 'speechConfig']);
  const ric = setup.realtimeInputConfig as Record<string, unknown>;
  assert.deepEqual(Object.keys(ric).sort(), ['activityHandling', 'automaticActivityDetection', 'turnCoverage'],
    'activityHandling/turnCoverage nằm ở cấp realtimeInputConfig, không nằm trong automaticActivityDetection');
  assert.deepEqual(Object.keys(ric.automaticActivityDetection as object).sort(), [
    'disabled', 'endOfSpeechSensitivity', 'prefixPaddingMs', 'silenceDurationMs', 'startOfSpeechSensitivity',
  ]);
  // Trường oneof khác của voice_config cũng phải bị chặn nếu ai đó thêm vào.
  const withReplicated = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Aoede', systemInstruction: 'x', tools: [] }) as {
    generationConfig: { speechConfig: { voiceConfig: Record<string, unknown> } };
  };
  withReplicated.generationConfig.speechConfig.voiceConfig.replicatedVoiceConfig = { voiceSampleAudio: 'AAA' };
  assert.ok(liveSetupProblems(withReplicated).some((p) => p.includes('oneof')),
    'replicatedVoiceConfig là một nhánh khác của cùng oneof → phải bị bắt');
});

test('liveSetupProblems: bắt đúng lỗi "Cannot set voice" và lỗi trộn snake_case', () => {
  // (a) đúng lỗi production: thêm `voice` cạnh prebuiltVoiceConfig
  const withVoice = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Aoede', systemInstruction: 'x', tools: [] }) as {
    generationConfig: { speechConfig: { voiceConfig: Record<string, unknown> } };
  };
  withVoice.generationConfig.speechConfig.voiceConfig.voice = 'Aoede';
  assert.ok(liveSetupProblems(withVoice).some((p) => p.includes('oneof')),
    'phải phát hiện voice_config đặt hai trường oneof');

  // (b) trùng lặp giữa camelCase và snake_case của cùng một object
  const mixed = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Aoede', systemInstruction: 'x', tools: [] }) as {
    generationConfig: Record<string, unknown>;
  };
  mixed.generationConfig.speech_config = mixed.generationConfig.speechConfig;
  assert.ok(liveSetupProblems(mixed).some((p) => p.includes('snake_case')),
    'phải phát hiện khóa snake_case lẫn trong payload REST');

  // (c) chỉ snake_case cũng không được: payload thống nhất một chuẩn
  const snakeOnly = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Aoede', systemInstruction: 'x', tools: [] }) as {
    generationConfig: Record<string, unknown>;
  };
  snakeOnly.generationConfig.speechConfig = { voiceConfig: { prebuilt_voice_config: { voice_name: 'Aoede' } } };
  assert.ok(liveSetupProblems(snakeOnly).length > 0);
});

test('nguồn: đúng bộ ba wire của ephemeral token (v1beta/auth_tokens + bidiGenerateContentSetup + Constrained)', async () => {
  const fs = await import('node:fs');
  const token = fs.readFileSync('../supabase/functions/gemini-live-token/index.ts', 'utf8');
  assert.ok(token.includes('/v1beta/auth_tokens'), 'ephemeral token chỉ dùng được ở v1beta');
  assert.ok(token.includes('bidiGenerateContentSetup: setup'),
    'REST nhận đúng trường bidiGenerateContentSetup (liveConnectConstraints chỉ là tên tùy chọn của SDK)');
  assert.equal(token.includes('liveConnectConstraints'), false,
    'gửi liveConnectConstraints lên REST sẽ bị 400 — không phải tên trường của API');
  assert.ok(token.includes('liveSetupProblems(setup)'), 'phải soi cấu trúc setup trước khi gửi Google');
  const hook = fs.readFileSync('../web/src/hooks/useGeminiLive.ts', 'utf8');
  assert.ok(hook.includes('BidiGenerateContentConstrained'), 'token chỉ dùng được với endpoint …Constrained');
  assert.ok(hook.includes('?access_token='), 'token truyền qua access_token khi mở WebSocket');
  assert.ok(hook.includes("binaryType = 'arraybuffer'"), 'Gemini gửi khung nhị phân — phải đọc dạng ArrayBuffer');
});

test('nguồn ai_live.ts: voiceConfig chỉ được dựng ở đúng một chỗ', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync('../supabase/functions/_shared/ai_live.ts', 'utf8');
  assert.equal((src.match(/return \{ voiceConfig: \{ prebuiltVoiceConfig:/g) ?? []).length, 1,
    'chỉ buildLiveSpeechConfig được dựng voiceConfig — thêm chỗ thứ hai là nguy cơ tái diễn lỗi oneof');
  assert.equal((src.match(/speechConfig\s*:/g) ?? []).length, 1, 'speechConfig chỉ được gán trong buildLiveSetup');
  assert.ok(src.includes('speechConfig: buildLiveSpeechConfig(input.voice)'));
});

test('normalizeLiveVoice: giá trị rác không được lọt vào speechConfig', () => {
  assert.equal(normalizeLiveVoice('Puck'), 'Puck');
  assert.equal(normalizeLiveVoice('  Kore  '), 'Kore', 'bỏ khoảng trắng thừa');
  assert.equal(normalizeLiveVoice(''), LIVE_VOICE_DEFAULT);
  assert.equal(normalizeLiveVoice(undefined), LIVE_VOICE_DEFAULT);
  assert.equal(normalizeLiveVoice('giọng của tôi'), LIVE_VOICE_DEFAULT, 'có khoảng trắng/ký tự lạ → mặc định');
  assert.equal(normalizeLiveVoice('<script>'), LIVE_VOICE_DEFAULT);
});

// ---------- (3) Giọng TTS trình duyệt phải tất định ----------

test('pickViVoice: không phụ thuộc thứ tự trình duyệt trả về — không còn lúc nam lúc nữ', () => {
  const a = { voiceURI: 'vi-nam' };
  const b = { voiceURI: 'vi-nu' };
  const c = { voiceURI: 'vi-khac' };
  const p1 = pickViVoice([a, b, c], '');
  const p2 = pickViVoice([c, b, a], '');
  assert.equal(p1?.voiceURI, 'vi-khac', 'chọn theo thứ tự đã sắp (voiceURI nhỏ nhất)');
  assert.equal(p2?.voiceURI, p1?.voiceURI, 'đảo thứ tự đầu vào vẫn ra cùng một giọng');
  assert.equal(pickViVoice([a, b, c], 'vi-nu')?.voiceURI, 'vi-nu', 'đúng giọng người dùng đã chọn thì giữ');
  assert.equal(pickViVoice([], 'x'), null);
});

// ---------- Guard nguồn: các đường sửa lỗi không bị gỡ nhầm ----------

test('màn hình giữ nguyên các khóa sửa lỗi âm thanh', async () => {
  const fs = await import('node:fs');
  const hook = fs.readFileSync('src/hooks/useGeminiLive.ts', 'utf8');
  assert.ok(hook.includes('parseAudioRate(mime)'), 'đường phát đọc rate từ mimeType');
  assert.ok(hook.includes('resamplePcm16('), 'đường phát quy đổi tỷ lệ lấy mẫu');
  assert.ok(hook.includes('unblockAudio'), 'có nút chạm để bật tiếng khi trình duyệt chặn');
  const dock = fs.readFileSync('src/components/AiChatDock.tsx', 'utf8');
  assert.ok(dock.includes('primeLiveAudio()'), 'vào chế độ giọng nói là prime AudioContext trong gesture');
  const gla = fs.readFileSync('src/components/GeminiLiveAssistant.tsx', 'utf8');
  assert.ok(gla.includes('live.unblockAudio'), 'hiện nút bật tiếng khi audio bị chặn');
  const token = fs.readFileSync('../supabase/functions/gemini-live-token/index.ts', 'utf8');
  assert.ok(token.includes('normalizeLiveVoice(Deno.env.get'), 'env GEMINI_LIVE_VOICE được lọc trước khi dùng');
});
