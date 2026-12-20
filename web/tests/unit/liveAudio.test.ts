// Sửa sâu lỗi "không nghe thấy tiếng AI" + "giọng lúc nam lúc nữ" của Trợ lý AI Đa phương thức.
//
// Ba nhóm bị khoá lại:
//   (1) méo cao độ khi model trả audio/pcm với tỷ lệ lấy mẫu khác 24kHz (giọng nữ nghe thành
//       giọng nam và ngược lại) — phải đọc rate từ mimeType rồi quy đổi trước khi phát;
//   (2) giọng nói bị chọn ngẫu nhiên mỗi phiên / mỗi lần nối lại mạng — phải khóa giọng ở CẢ
//       HAI đường của VoiceConfig (prebuiltVoiceConfig.voiceName + voice) và lọc giá trị env;
//   (3) giọng TTS của trình duyệt phải chọn TẤT ĐỊNH — thứ tự getVoices() trên Android không
//       ổn định, lấy "giọng đầu tiên" sẽ làm lúc nam lúc nữ.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAudioRate, resamplePcm16, DEFAULT_PLAY_RATE } from '../../src/lib/liveAudio.ts';
import { pickViVoice } from '../../src/lib/voice.ts';
import { buildLiveSetup, normalizeLiveVoice, LIVE_VOICE_DEFAULT } from '../../../supabase/functions/_shared/ai_live.ts';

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

// ---------- (2) Khóa giọng đúng oneof của VoiceConfig ----------

test('buildLiveSetup: chỉ gửi prebuiltVoiceConfig trong oneof VoiceConfig', () => {
  const setup = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Aoede', systemInstruction: 'x', tools: [] });
  const gc = setup.generationConfig as { responseModalities: string[]; speechConfig: { voiceConfig: { prebuiltVoiceConfig?: { voiceName?: string }; voice?: string } } };
  assert.deepEqual(gc.responseModalities, ['AUDIO']);
  assert.equal(gc.speechConfig.voiceConfig.prebuiltVoiceConfig?.voiceName, 'Aoede');
  assert.equal(gc.speechConfig.voiceConfig.voice, undefined, 'oneof không được set đồng thời nhánh voice');
  assert.deepEqual(Object.keys(gc.speechConfig.voiceConfig), ['prebuiltVoiceConfig']);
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
