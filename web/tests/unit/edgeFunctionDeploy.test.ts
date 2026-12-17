// Chống tái diễn sự cố "hàm Edge Function có mã nguồn nhưng KHÔNG BAO GIỜ được deploy":
// banner AI hằng ngày từng mất ảnh trên production vì daily-ai-banner được thêm vào
// danh sách deno check nhưng quên dòng `supabase functions deploy` trong CI.
// Test này quét supabase/functions/ và đối chiếu với .github/workflows/ci.yml.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const functionsDir = path.join(repoRoot, 'supabase/functions');
const ciPath = path.join(repoRoot, '.github/workflows/ci.yml');

// Hàm legacy còn deploy nhưng chưa từng vào danh sách deno check — ghi nhận rõ ràng,
// không âm thầm bỏ sót như daily-ai-banner trước đây.
const LEGACY_NOT_DENO_CHECKED = new Set(['banner-ai']);

function functionSlugs(): string[] {
  return fs.readdirSync(functionsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== '_shared')
    .map((e) => e.name)
    .filter((slug) => fs.existsSync(path.join(functionsDir, slug, 'index.ts')))
    .sort();
}

test('mọi Edge Function trong repo đều có dòng deploy trong CI', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  const missing = functionSlugs().filter((slug) => !ci.includes(`supabase functions deploy ${slug} `));
  assert.deepEqual(missing, [],
    'thiếu dòng `supabase functions deploy <slug>` trong .github/workflows/ci.yml — hàm sẽ không bao giờ lên production');
});

test('mọi Edge Function trong repo đều được deno check trong CI (trừ danh sách legacy ghi nhận)', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  const missing = functionSlugs()
    .filter((slug) => !LEGACY_NOT_DENO_CHECKED.has(slug))
    .filter((slug) => !ci.includes(`supabase/functions/${slug}/index.ts`));
  assert.deepEqual(missing, [],
    'thiếu supabase/functions/<slug>/index.ts trong bước deno check của CI');
});
