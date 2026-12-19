// Banner AI hằng ngày — kiểm thử thuần:
//   (1) khóa ngày và chu kỳ đổi ảnh đúng 12:00 trưa giờ Việt Nam;
//   (2) hai bản sao logic dùng chung (web ↔ Edge Function) không được lệch nhau;
//   (3) banner CHỈ gắn ở AI Command Center — không quay lại dạng toàn app shell.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDailyBannerRotationIndex, getNextVietnamNoonDelay, getVietnamCalendarDayKey, getVietnamDayKey } from '../../src/lib/dailyAiBanner.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const webCopy = path.join(repoRoot, 'web/src/lib/dailyAiBanner.ts');
const edgeCopy = path.join(repoRoot, 'supabase/functions/_shared/daily_ai_banner.ts');

test('khóa ngày banner đổi đúng 12:00 trưa giờ Việt Nam', () => {
  assert.equal(getVietnamDayKey(new Date('2026-12-17T04:59:59.000Z')), '2026-12-16'); // 11:59:59
  assert.equal(getVietnamDayKey(new Date('2026-12-17T05:00:00.000Z')), '2026-12-17'); // 12:00:00
  assert.equal(getVietnamDayKey(new Date('2026-12-18T04:59:59.000Z')), '2026-12-17');
  assert.equal(getVietnamDayKey(new Date('2026-12-18T05:00:00.000Z')), '2026-12-18');
});

test('ngày lịch Việt Nam dùng để dựng bộ trước giờ trưa; chỉ số luân phiên thống nhất sau 12:00', () => {
  assert.equal(getVietnamCalendarDayKey(new Date('2026-12-16T20:00:00.000Z')), '2026-12-17'); // 03:00 VN
  assert.equal(getDailyBannerRotationIndex('2026-12-17', new Date('2026-12-17T05:00:00.000Z')), 0);
  assert.equal(getDailyBannerRotationIndex('2026-12-17', new Date('2026-12-17T05:00:10.000Z')), 1);
  assert.equal(getDailyBannerRotationIndex('2026-12-17', new Date('2026-12-17T05:01:00.000Z')), 6);
  assert.equal(getDailyBannerRotationIndex('2026-12-17', new Date('2026-12-17T05:01:10.000Z')), 0);
});

test('đếm ngược đến 12:00 trưa Việt Nam kế tiếp', () => {
  assert.equal(getNextVietnamNoonDelay(new Date('2026-12-17T04:00:00.000Z')), 60 * 60 * 1000);
  assert.equal(getNextVietnamNoonDelay(new Date('2026-12-17T05:00:00.000Z')), 24 * 60 * 60 * 1000);
  assert.equal(getNextVietnamNoonDelay(new Date('2026-12-17T06:30:00.000Z')), 22.5 * 60 * 60 * 1000);
  // Trễ tối thiểu 1 giây để timer không bắn liên tục ở đúng 12:00.
  assert.ok(getNextVietnamNoonDelay(new Date('2026-12-17T04:59:59.999Z')) >= 1000);
});

test('hai bản sao logic dùng chung phải GIỐNG HỆT byte (web ↔ Edge Function)', () => {
  const web = fs.readFileSync(webCopy, 'utf8');
  const edge = fs.readFileSync(edgeCopy, 'utf8');
  assert.equal(web, edge,
    'web/src/lib/dailyAiBanner.ts và supabase/functions/_shared/daily_ai_banner.ts phải giống hệt; lệch thì banner sẽ sai chu kỳ theo ngày');
});

test('bản sao phía Edge Function cho cùng kết quả với bản web', async () => {
  const { getVietnamDayKey: edgeDayKey } = await import(
    new URL('../../../supabase/functions/_shared/daily_ai_banner.ts', import.meta.url).href
  );
  for (const iso of [
    '2026-12-17T04:59:59.000Z', '2026-12-17T05:00:00.000Z',
    '2026-06-30T16:30:00.000Z', '2027-01-01T00:00:00.000Z',
    '2026-02-13T23:59:59.000Z', '2026-12-31T12:34:56.000Z',
  ]) {
    const d = new Date(iso);
    assert.equal(edgeDayKey(d), getVietnamDayKey(d), iso);
  }
});

test('banner CHỈ gắn ở AI Command Center, không quay lại toàn app shell', async () => {
  const center = fs.readFileSync(path.join(repoRoot, 'web/src/screens/AICommandCenter.tsx'), 'utf8');
  const shell = fs.readFileSync(path.join(repoRoot, 'web/src/screens/TenantShell.tsx'), 'utf8');
  assert.match(center, /<DailyAiHeroBanner\s*\/>/, 'AI Command Center phải gắn banner hằng ngày');
  assert.equal(shell.includes('DailyAiHeroBanner'), false,
    'TenantShell không được gắn banner — banner chỉ thuộc AI Command Center (quyết định đã duyệt)');
});

test('mã nguồn banner không chứa khóa bí mật', async () => {
  for (const f of [webCopy, edgeCopy, path.join(repoRoot, 'web/src/components/DailyAiHeroBanner.tsx')]) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /AIza[0-9A-Za-z_-]{20,}/, `${f}: khóa API`);
    assert.doesNotMatch(src, /SERVICE_ROLE_KEY|service_role_key/, `${f}: service_role`);
    assert.doesNotMatch(src, /sk-[A-Za-z0-9]{20,}/, `${f}: khóa sk-`);
  }
});
