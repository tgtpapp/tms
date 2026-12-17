import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const screen = readFileSync('src/screens/AIOperations.tsx', 'utf8');
const commandCenter = readFileSync('src/screens/AICommandCenter.tsx', 'utf8');
const migration = readFileSync('../supabase/migrations/20261227140000_tms_ai_phase_03_0_autonomous.sql', 'utf8');
const forward = readFileSync('../supabase/migrations/20261227154000_tms_ai_operations_service_guard.sql', 'utf8');

test('AIOperations is integrated into Command Center as a dedicated tab', () => {
  assert.match(commandCenter, /import \{ AIOperationsScreen \} from '\.\/AIOperations'/);
  assert.match(commandCenter, /'giam_sat', 'Giám sát'/);
  assert.match(commandCenter, /tab === 'giam_sat' && <AIOperationsScreen perms=\{perms\} \/>/);
});

test('operations UI calls only the defined Phase 03.0 RPCs for mutations', () => {
  for (const rpc of [
    'ai_ops_settings_get', 'ai_ops_rule_upsert', 'ai_ops_rule_set_auto',
    'ai_ops_emergency_stop', 'ai_ops_run', 'ai_ops_alert_update',
  ]) assert.ok(screen.includes(rpc), `Missing RPC ${rpc}`);
  assert.match(screen, /canEdit = !!perms\?\.hasAnywhere\('ai\.ops\.edit'\)/);
  assert.match(screen, /canRun = !!perms\?\.hasAnywhere\('ai\.ops\.run'\)/);
  assert.match(screen, /canApprove = !!perms\?\.hasAnywhere\('ai\.ops\.approve'\)/);
});

test('new rules default to disabled and scheduled execution is not silently enabled', () => {
  assert.match(screen, /useState\(false\)/);
  assert.match(screen, /Chưa triển khai lịch định kỳ/);
  assert.match(screen, /Không tự bật extension/);
  assert.match(migration, /scheduler_enabled boolean not null default false/);
  assert.match(migration, /scheduler_dry_run boolean not null default true/);
});

test('server preserves completed alert history and only deduplicates open alerts', () => {
  assert.match(migration, /create unique index ai_ops_alerts_active_dedup_idx[\s\S]*?where dedup_key is not null and status in \('moi', 'dang_xu_ly'\)/);
  assert.doesNotMatch(migration, /delete from public\.ai_ops_alerts/i);
  assert.match(migration, /a\.created_at > now\(\) - make_interval\(hours => v_rule\.cooldown_hours\)/);
});

test('service worker identity is read from the outer PostgreSQL role, not a spoofable JWT claim', () => {
  assert.match(forward, /current_setting\('role',true\)/);
  assert.match(forward, /session_user\)='service_role'/);
  assert.doesNotMatch(forward, /if auth\.role\(\)\s*=\s*'service_role' then/);
  assert.doesNotMatch(forward, /if current_user = 'service_role'::name then/);
  assert.match(forward, /if p_dry_run is null then/);
  assert.match(forward, /if p_source='ai' and p_requester is null then/);
});

test('run history rejects both updates and deletes, including service role', () => {
  assert.match(migration, /create trigger ai_ops_runs_immutable before update or delete on public\.ai_ops_runs/);
});

test('automatic task routing uses read-only capability matching the detected subject', () => {
  assert.match(migration, /when 'vehicle' then 'vehicle\.read'[\s\S]*?when 'document' then 'vehicle\.read'[\s\S]*?when 'trip' then 'dispatch\.read'/);
  assert.match(migration, /array\[v_capability\], 'cho_duyet', 'waiting_approval'/);
  assert.match(migration, /now\(\)\+interval '24 hours','action'/);
  assert.match(migration, /revoke all on function app\.ai_ops_run_internal/);
});

test('maintenance thresholds use km range while other detectors retain day/hour limits', () => {
  assert.match(screen, /detector === 'bao_duong_qua_han' \? 1000000 : 3650/);
  assert.match(migration, /threshold between 0 and 1000000/);
  assert.match(migration, /p_detector = 'bao_duong_qua_han' and p_threshold > 1000000/);
  assert.match(migration, /p_detector <> 'bao_duong_qua_han' and p_threshold > 3650/);
});
