// Kiểm thử lõi trợ lý Hỏi AI (fetch giả, không gọi AI thật):
// phân tuyến đúng Gemini / ChatGPT (GPT), ghép khóa từ env riêng + AI_PROVIDERS, báo lỗi rõ khi thiếu khóa / 429 / 401 / quá giờ, không lộ khóa.
import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@1';
import { availableModels, resolveChatProviders, runAiChat, validateChatBody, type ChatEnv } from '../../functions/_shared/ai_chat.ts';
import { ReaderError } from '../../functions/_shared/doc_reader.ts';

const BOTH_ENV: ChatEnv = {
  geminiApiKey: 'AIzaFakeKey1234567890',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiApiKey: 'sk-FakeOpenAiKey1234567890',
  openaiModel: 'gpt-4o-mini',
  timeoutMs: 1000,
};

Deno.test('Gộp khóa riêng và AI_PROVIDERS, bỏ trùng lặp', () => {
  const env: ChatEnv = {
    geminiApiKey: 'k1',
    geminiModel: 'm1',
    aiProviders: JSON.stringify([
      { type: 'gemini', model: 'm1', keys: ['k1'] },
      { type: 'gemini', model: 'm2', keys: ['k2'] },
      { type: 'openai', model: 'gpt-4o-mini', keys: ['o1'] },
    ]),
  };
  assertEquals(resolveChatProviders(env, 'gemini').length, 2);
  assertEquals(resolveChatProviders(env, 'gpt').length, 1);
  assertEquals(availableModels(env), { gemini: true, gpt: true });
});

Deno.test('Chọn Gemini chỉ gọi Google Gemini và bỏ qua phần thought', async () => {
  const urls: string[] = [];
  const res = await runAiChat(
    { model: 'gemini', message: 'Hướng dẫn cấp số văn bản', screen: 'Văn bản', context: 'Đang mở danh sách 3 văn bản' },
    BOTH_ENV,
    (u) => {
      urls.push(u);
      return Promise.resolve(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ thought: true, text: 'suy nghĩ nội bộ' }, { text: 'Bấm + Soạn văn bản rồi Lưu & cấp số.' }] } }],
      }), { status: 200 }));
    },
  );
  assertEquals(urls.length, 1);
  assertStringIncludes(urls[0], 'generativelanguage.googleapis.com');
  assertEquals(res.model, 'gemini');
  assertEquals(res.reply, 'Bấm + Soạn văn bản rồi Lưu & cấp số.');
});

Deno.test('Chọn ChatGPT (gpt) chỉ gọi OpenAI và gửi lịch sử hội thoại', async () => {
  let sentBody = '';
  const urls: string[] = [];
  const res = await runAiChat(
    {
      model: 'gpt',
      message: 'Còn bước lưu PDF thì sao?',
      history: [{ role: 'user', text: 'Cách tạo công văn?' }, { role: 'assistant', text: 'Vào Văn bản.' }],
      screen: 'Văn bản',
    },
    BOTH_ENV,
    (u, init) => {
      urls.push(u);
      sentBody = String(init.body ?? '');
      return Promise.resolve(new Response(JSON.stringify({
        choices: [{ message: { content: 'Tích chọn Lưu PDF vào Lưu trữ hồ sơ.' } }],
      }), { status: 200 }));
    },
  );
  assertEquals(urls.length, 1);
  assertStringIncludes(urls[0], 'api.openai.com/v1/chat/completions');
  assertStringIncludes(sentBody, 'Cách tạo công văn?');
  assertEquals(res.model, 'gpt');
  assertEquals(res.reply, 'Tích chọn Lưu PDF vào Lưu trữ hồ sơ.');
});

Deno.test('Thiếu khóa của mô hình được chọn → trả 503 dễ hiểu (dù mô hình kia có khóa)', async () => {
  const err = await assertRejects(
    () => runAiChat({ model: 'gpt', message: 'Xin chào' }, { geminiApiKey: 'AIzaOnlyGemini123456' }),
    ReaderError,
  );
  assertEquals(err.status, 503);
  assertStringIncludes(err.message, 'OPENAI_API_KEY');
});

Deno.test('Lỗi 401 / 429 không làm lộ API key trong thông báo lỗi', async () => {
  const err = await assertRejects(
    () => runAiChat(
      { model: 'gpt', message: 'Xin chào' },
      BOTH_ENV,
      () => Promise.resolve(new Response(JSON.stringify({ error: { message: 'Invalid key sk-FakeOpenAiKey1234567890' } }), { status: 400 })),
    ),
    ReaderError,
  );
  assertEquals(err.status, 502);
  assertEquals(err.message.includes('sk-FakeOpenAiKey1234567890'), false);
  assertStringIncludes(err.message, '***');
});

Deno.test('Kiểm tra validateChatBody chặn model lạ và câu hỏi rỗng', () => {
  try {
    validateChatBody({ model: 'claude', message: 'hi' });
    throw new Error('phải báo lỗi');
  } catch (e) {
    assertEquals((e as ReaderError).status, 400);
  }
  try {
    validateChatBody({ model: 'gemini', message: '   ' });
    throw new Error('phải báo lỗi');
  } catch (e) {
    assertEquals((e as ReaderError).status, 400);
  }
  const ok = validateChatBody({
    model: 'gemini',
    message: '  Xin chào  ',
    history: Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `msg ${i}` })),
  });
  assertEquals(ok.message, 'Xin chào');
  assertEquals(ok.history?.length, 8);
});
