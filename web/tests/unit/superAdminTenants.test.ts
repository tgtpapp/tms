import test from 'node:test';
import assert from 'node:assert/strict';
import { isTenantAiModelAllowed, resolveTenantAiAllocation } from '../../src/lib/tenantAiAllocation.ts';

test('tenant AI allocation is unavailable without an enabled policy or allocated model', () => {
  assert.deepEqual(resolveTenantAiAllocation(false, ['gemini-a'], 'gemini-a'), {
    models: ['gemini-a'], allocated: false, selectedModel: 'gemini-a',
  });
  assert.deepEqual(resolveTenantAiAllocation(true, [], 'gemini-a'), {
    models: [], allocated: false, selectedModel: '',
  });
});

test('tenant AI editor selects only a model in the allocated list', () => {
  assert.deepEqual(resolveTenantAiAllocation(true, [' gemini-a ', 'gemini-b', 'gemini-a'], 'gemini-b'), {
    models: ['gemini-a', 'gemini-b'], allocated: true, selectedModel: 'gemini-b',
  });
  assert.equal(resolveTenantAiAllocation(true, ['gemini-a', 'gemini-b'], 'not-allocated').selectedModel, 'gemini-a');
});

test('tenant AI config cannot be saved while loading or with a model outside allocation', () => {
  assert.equal(isTenantAiModelAllowed('gemini-a', ['gemini-a']), true);
  assert.equal(isTenantAiModelAllowed('gemini-b', ['gemini-a']), false);
  assert.equal(isTenantAiModelAllowed('gemini-a', ['gemini-a'], true), false);
  assert.equal(isTenantAiModelAllowed('  ', ['gemini-a']), false);
});
