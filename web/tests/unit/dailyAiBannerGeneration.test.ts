import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DAILY_BANNER_SIZE,
  DAILY_BANNER_QUALITY_MODEL,
  extractIdeaResponse,
  generateMissingBannerImages,
  imageDimensions,
  parseBannerIdeas,
  validateBannerImage,
} from '../../../supabase/functions/_shared/daily_ai_banner_generation.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function fixtureJpeg(variation: number, length = 30_000): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.fill(variation & 0xff);
  bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x00, 0x04, 0x00, 0x00, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00], 0);
  return bytes;
}

function validIdeas() {
  return [
    ['Panoramic command hall', 'Wide command center with layered data walls', 'A sweeping panoramic control room, vast high-tech observatory with a huge curved wall of abstract luminous data panels, viewed from an elevated side angle.'],
    ['Neural horizon', 'A glowing network of neural pathways across a deep blue space', 'An abstract neural network visualized as branching luminous filaments over a deep cobalt horizon, macro perspective with distinct glowing nodes and substantial spatial depth.'],
    ['Robotics atelier', 'Industrial robotic arms assembling precision components', 'A premium robotics laboratory with several autonomous industrial arms assembling intricate components, low camera angle and warm amber rim lighting against steel-blue architecture.'],
    ['Digital twin city', 'A miniature city model rendered as a real-time digital twin', 'A sophisticated digital twin of a coastal city suspended in a vast dark visualization studio, aerial isometric composition and clean teal holographic contours around buildings.'],
    ['Secure cloud vault', 'A secure cloud data vault with layered light corridors', 'A dramatic secure cloud infrastructure vault with endless illuminated server corridors and subtle geometric security fields, centered vanishing point and crisp cinematic contrast.'],
    ['Mobility control room', 'A future mobility room tracking connected transportation networks', 'A next-generation mobility operations room showing abstract route networks on broad transparent displays, wide architectural composition with red and cyan light accents, no literal maps.'],
    ['Orbital analytics', 'A planetary-scale analytics view with satellites and data streams', 'An elegant orbital analytics scene above a blue planet, graceful satellite silhouettes and flowing data streams, spacious composition with a bright horizon and deep atmospheric perspective.'],
  ].map(([title, alt_text, prompt]) => ({ title, alt_text, prompt }));
}

test('scheduler có cơ chế retry/atomic-ready nhưng mặc định không gọi model khi chưa duyệt chi phí', () => {
  const migration = fs.readFileSync(path.join(repoRoot, 'supabase/migrations/20261227160000_daily_ai_banner_sets.sql'), 'utf8');
  const edge = fs.readFileSync(path.join(repoRoot, 'supabase/functions/daily-ai-banner/index.ts'), 'utf8');
  const generation = fs.readFileSync(path.join(repoRoot, 'supabase/functions/_shared/daily_ai_banner_generation.ts'), 'utf8');
  assert.match(migration, /enabled boolean not null default false/);
  assert.match(migration, /attempts < 3/);
  assert.match(migration, /status = 'ready'/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /to service_role/);
  assert.match(migration, /values \('daily-ai-banners', 'daily-ai-banners', false/);
  assert.match(edge, /createSignedUrl/);
  assert.match(migration, /'daily-ai-banner-generate', '\*\/30 \* \* \* \*'/);
  assert.match(edge, /x-daily-banner-cron/);
  assert.match(edge, /!runtime\.enabled/);
  assert.match(edge, /auth\.getUser\(\)/);
  assert.match(edge, /svc_daily_ai_banner_claim/);
  assert.match(edge, /DAILY_BANNER_QUALITY_MODEL/);
  assert.match(generation, new RegExp(DAILY_BANNER_QUALITY_MODEL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(migration, /quality_score smallint not null check \(quality_score between 7 and 10\)/);
  assert.doesNotMatch(migration, /update public\.daily_ai_banner_runtime set enabled\s*=\s*true/i);
});

test('đọc đúng phản hồi chat completion của Cloudflare Workers AI', () => {
  assert.equal(extractIdeaResponse({ result: { choices: [{ message: { content: '{"ideas":[]}' } }] } }), '{"ideas":[]}');
  assert.equal(extractIdeaResponse({ result: { response: 'legacy response' } }), 'legacy response');
  assert.equal(extractIdeaResponse({ result: { generated_text: 'legacy text' } }), 'legacy text');
  assert.equal(extractIdeaResponse({ result: { choices: [] } }), '');
});

test('ý tưởng AI phải có đủ đúng 7 prompt riêng biệt, JSON hợp lệ và không chữ/logo', () => {
  const ideas = parseBannerIdeas(JSON.stringify({ ideas: validIdeas() }));
  assert.equal(ideas?.length, DAILY_BANNER_SIZE);
  assert.ok(ideas?.every((idea) => /No text, letters, numbers, logos/.test(idea.prompt)));
  assert.equal(parseBannerIdeas(JSON.stringify({ ideas: validIdeas().slice(0, 6) })), null);
});

test('từ chối prompt lặp gần như nguyên văn, dù tiêu đề khác', () => {
  const ideas = validIdeas();
  ideas[6] = { ...ideas[0], title: 'A completely different title' };
  assert.equal(parseBannerIdeas(JSON.stringify({ ideas })), null);
});

test('ảnh JPEG cần đúng magic bytes, kích thước tối thiểu và SHA-256', async () => {
  const bytes = fixtureJpeg(7);
  assert.deepEqual(imageDimensions(bytes), { width: 1024, height: 512 });
  const valid = await validateBannerImage({ bytes, mime: 'image/jpeg' });
  assert.ok(valid);
  assert.equal(valid?.sha256.length, 64);
  assert.equal(await validateBannerImage({ bytes: new Uint8Array(30_000), mime: 'image/jpeg' }), null);
  assert.equal(await validateBannerImage({ bytes: fixtureJpeg(1, 500), mime: 'image/jpeg' }), null);
});

test('chỉ đánh dấu bộ hoàn tất sau 7 ảnh hợp lệ, khác nhau; lưu từng ảnh bền vững', async () => {
  const ideas = parseBannerIdeas(JSON.stringify({ ideas: validIdeas() }))!;
  const saved: number[] = [];
  const result = await generateMissingBannerImages({
    ideas,
    existing: [],
    generate: async (_prompt) => ({ bytes: fixtureJpeg(saved.length + 1), mime: 'image/jpeg' }),
    onAccepted: async ({ position }) => { saved.push(position); },
  });
  assert.deepEqual(saved, [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(result, { generated: 7, complete: true });
});

test('đòi hỏi kiểm định hình ảnh đạt ngưỡng trước khi lưu ảnh', async () => {
  const ideas = parseBannerIdeas(JSON.stringify({ ideas: validIdeas() }))!;
  let saved = false;
  await assert.rejects(generateMissingBannerImages({
    ideas,
    existing: [],
    generate: async () => ({ bytes: fixtureJpeg(21), mime: 'image/jpeg' }),
    review: async () => null,
    onAccepted: async () => { saved = true; },
    maxAttemptsPerImage: 1,
  }), /không đạt kiểm tra/);
  assert.equal(saved, false);
});

test('bỏ qua ảnh đã lưu khi retry, thử lại ảnh trùng và không công bố bộ chưa đủ', async () => {
  const ideas = parseBannerIdeas(JSON.stringify({ ideas: validIdeas() }))!;
  const first = await validateBannerImage({ bytes: fixtureJpeg(42), mime: 'image/jpeg' });
  assert.ok(first);
  let calls = 0;
  const saved: number[] = [];
  const result = await generateMissingBannerImages({
    ideas,
    existing: [{ position: 1, sha256: first!.sha256 }],
    generate: async () => {
      calls++;
      return { bytes: fixtureJpeg(calls === 1 ? 42 : calls + 10), mime: 'image/jpeg' };
    },
    onAccepted: async ({ position }) => { saved.push(position); },
  });
  assert.equal(calls, 7); // position 2 retries its duplicate once; the other five missing positions generate once
  assert.deepEqual(saved, [2, 3, 4, 5, 6, 7]);
  assert.equal(result.complete, true);

  await assert.rejects(generateMissingBannerImages({
    ideas,
    existing: [],
    generate: async () => ({ bytes: new Uint8Array(64), mime: 'image/jpeg' }),
    onAccepted: async () => { throw new Error('partial set must not be accepted'); },
    maxAttemptsPerImage: 2,
  }), /không đạt kiểm tra/);
});
