// Kiểm thử cấu hình phiên Gemini Live (BidiGenerateContentSetup) — KHÔNG gọi mạng thật.
// Khoá lại lỗi auth_tokens từng từ chối trên production:
//   Invalid value at 'auth_token.bidi_generate_content_setup.generation_config.speech_config.voice_config'
//   (oneof), oneof field 'voice_config' is already set. Cannot set 'voice'
// VoiceConfig là một oneof: chỉ được đặt ĐÚNG MỘT trường (prebuiltVoiceConfig.voiceName),
// và toàn bộ generationConfig phải thống nhất camelCase (không lẫn snake_case).
import { assertEquals } from 'jsr:@std/assert@1';
import {
  buildLiveSetup,
  buildLiveSpeechConfig,
  LIVE_VOICE_DEFAULT,
  liveSetupProblems,
  normalizeLiveVoice,
} from '../../functions/_shared/ai_live.ts';

const TOOL = {
  name: 'search_trips',
  description: 'Tìm chuyến theo ngày / tuyến',
  parameters: {
    type: 'object' as const,
    properties: { route_name: { type: 'string', description: 'Tên tuyến' } },
    required: ['route_name'],
  },
};

Deno.test('speechConfig: VoiceConfig chỉ có đúng một trường oneof là prebuiltVoiceConfig.voiceName', () => {
  const sc = buildLiveSpeechConfig('Kore');
  assertEquals(Object.keys(sc.voiceConfig), ['prebuiltVoiceConfig']);
  assertEquals(sc.voiceConfig.prebuiltVoiceConfig.voiceName, 'Kore');
  assertEquals('voice' in sc.voiceConfig, false, 'trường voice là trường oneof khác — không được gửi kèm');
});

Deno.test('speechConfig: tên giọng không hợp lệ bị thay bằng giọng mặc định', () => {
  assertEquals(buildLiveSpeechConfig('giọng lạ').voiceConfig.prebuiltVoiceConfig.voiceName, LIVE_VOICE_DEFAULT);
  assertEquals(normalizeLiveVoice('  Kore  '), 'Kore');
});

Deno.test('generationConfig: thống nhất camelCase, không lỗi cấu trúc', () => {
  const setup = buildLiveSetup({
    model: 'gemini-3.8-live',
    voice: 'Aoede',
    systemInstruction: 'x',
    tools: [TOOL],
  });
  assertEquals(liveSetupProblems(setup), []);
  const gc = setup.generationConfig as { responseModalities: string[]; speechConfig: Record<string, unknown> };
  assertEquals(gc.responseModalities, ['AUDIO']);
  assertEquals(Object.keys(gc.speechConfig), ['voiceConfig']);
});

Deno.test('bộ soi cấu trúc bắt đúng lỗi oneof và lỗi trộn snake_case', () => {
  const dup = buildLiveSetup({ model: 'm', voice: 'Aoede', systemInstruction: 'x', tools: [] }) as {
    generationConfig: { speechConfig: { voiceConfig: Record<string, unknown> } };
  };
  dup.generationConfig.speechConfig.voiceConfig.voice = 'Aoede';
  assertEquals(liveSetupProblems(dup).some((p) => p.includes('oneof')), true);

  const mixed = buildLiveSetup({ model: 'm', voice: 'Aoede', systemInstruction: 'x', tools: [] }) as {
    generationConfig: Record<string, unknown>;
  };
  mixed.generationConfig.speech_config = mixed.generationConfig.speechConfig;
  assertEquals(liveSetupProblems(mixed).some((p) => p.includes('snake_case')), true);

  // Nhánh giọng nhân bản cũng thuộc cùng oneof → phải bị bắt.
  const replicated = buildLiveSetup({ model: 'm', voice: 'Aoede', systemInstruction: 'x', tools: [] }) as {
    generationConfig: { speechConfig: { voiceConfig: Record<string, unknown> } };
  };
  replicated.generationConfig.speechConfig.voiceConfig.replicated_voice_config = { voice_sample_audio: 'AAA' };
  assertEquals(liveSetupProblems(replicated).length > 0, true);
});

Deno.test('setup: đúng tập khóa camelCase theo tài liệu Live API', () => {
  const setup = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Aoede', systemInstruction: 'x', tools: [TOOL] });
  assertEquals(Object.keys(setup).sort(), [
    'contextWindowCompression', 'generationConfig', 'inputAudioTranscription',
    'model', 'outputAudioTranscription', 'realtimeInputConfig', 'systemInstruction', 'tools',
  ]);
  assertEquals(Object.keys(setup.generationConfig as object).sort(), ['responseModalities', 'speechConfig']);
  const ric = setup.realtimeInputConfig as Record<string, unknown>;
  assertEquals(Object.keys(ric).sort(), ['activityHandling', 'automaticActivityDetection', 'turnCoverage']);
});
