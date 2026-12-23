export interface PlatformHealth {
  backend: 'ok' | 'degraded' | 'down' | 'unknown';
  database: 'ok' | 'degraded' | 'down' | 'unknown';
  storage: 'ok' | 'degraded' | 'down' | 'unknown';
  auth: 'ok' | 'degraded' | 'down' | 'unknown';
  ai: 'ok' | 'degraded' | 'down' | 'unknown';
  backup: 'ok' | 'degraded' | 'down' | 'unknown';
  hosting: 'ok' | 'degraded' | 'down' | 'unknown';
  updated_at: string | null;
}

/** Derive only health facts supported by telemetry; updated_at is the source timestamp, never response time. */
export function healthFromStats(
  stats: Record<string, unknown>,
  telemetryUpdatedAt: string | null,
  now = new Date(),
): PlatformHealth {
  const neon = stats['neon'] as { bytes?: number; ok?: boolean; configured?: boolean } | undefined;
  const telemetryAgeMs = telemetryUpdatedAt ? now.getTime() - new Date(telemetryUpdatedAt).getTime() : Number.POSITIVE_INFINITY;
  const telemetryFresh = Number.isFinite(telemetryAgeMs) && telemetryAgeMs >= 0 && telemetryAgeMs <= 30 * 60 * 60 * 1000;

  let backup: PlatformHealth['backup'] = 'unknown';
  if (neon?.configured === false) backup = 'degraded';
  else if (neon && neon.ok === false) backup = 'degraded';
  else if (neon?.ok === true && telemetryFresh) backup = 'ok';
  else if (neon) backup = 'degraded';

  // One RPC proves only that the database/RPC path responded; it cannot prove every service is healthy.
  return {
    backend: 'unknown',
    database: 'ok',
    storage: 'unknown',
    auth: 'unknown',
    ai: 'unknown',
    backup,
    hosting: 'unknown',
    updated_at: telemetryUpdatedAt,
  };
}
