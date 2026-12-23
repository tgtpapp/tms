import { assertEquals } from 'jsr:@std/assert@1';
import { healthFromStats } from '../../functions/_shared/platform_health.ts';

Deno.test('platform health: thiếu telemetry thì không giả thời điểm cập nhật', () => {
  const health = healthFromStats({}, null, new Date('2026-12-23T10:00:00.000Z'));
  assertEquals(health.updated_at, null);
  assertEquals(health.backup, 'unknown');
});

Deno.test('platform health: giữ timestamp nguồn và chỉ báo backup OK khi telemetry còn mới', () => {
  const timestamp = '2026-12-23T09:45:00.000Z';
  const health = healthFromStats({ neon: { configured: true, ok: true } }, timestamp, new Date('2026-12-23T10:00:00.000Z'));
  assertEquals(health.updated_at, timestamp);
  assertEquals(health.backup, 'ok');
});

Deno.test('platform health: telemetry cũ không được làm mới giả khi API được gọi', () => {
  const timestamp = '2026-12-21T00:00:00.000Z';
  const health = healthFromStats({ neon: { configured: true, ok: true } }, timestamp, new Date('2026-12-23T10:00:00.000Z'));
  assertEquals(health.updated_at, timestamp);
  assertEquals(health.backup, 'degraded');
});

Deno.test('platform health: cấu hình backup bị tắt không được báo OK', () => {
  const timestamp = '2026-12-23T09:45:00.000Z';
  const health = healthFromStats({ neon: { configured: false, ok: true } }, timestamp, new Date('2026-12-23T10:00:00.000Z'));
  assertEquals(health.backup, 'degraded');
});
