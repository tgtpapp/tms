import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchSelfHealRepairHistory,
  normalizeSelfHealRepairHistory,
  type SelfHealRepairHistory,
  type SelfHealRpc,
} from '../../src/lib/selfHealRepairHistory.ts';

test('repair history normalization rejects missing or non-array payloads', () => {
  assert.deepEqual(normalizeSelfHealRepairHistory(null), []);
  assert.deepEqual(normalizeSelfHealRepairHistory(undefined), []);
  assert.deepEqual(normalizeSelfHealRepairHistory({ rows: [] }), []);
});

test('repair history loader calls the dedicated RPC with bounded paging and preserves rows', async () => {
  const expected: SelfHealRepairHistory[] = [{
    id: 7,
    source_run_id: 'run-7',
    requested_at: '2027-01-01T00:00:00Z',
    completed_at: '2027-01-01T00:02:00Z',
    mode: 'manual',
    repair_items: [{ branch: 'fix/example', conclusion: 'success' }],
  }];
  const calls: Array<{ name: string; params?: Record<string, unknown> }> = [];
  const fakeRpc: SelfHealRpc = async <T>(name, params) => {
    calls.push({ name, params });
    return expected as T;
  };

  const result = await fetchSelfHealRepairHistory(fakeRpc, 25, 10);
  assert.deepEqual(calls, [{
    name: 'platform_self_heal_repair_history_list',
    params: { p_limit: 25, p_offset: 10 },
  }]);
  assert.deepEqual(result, expected);
});
