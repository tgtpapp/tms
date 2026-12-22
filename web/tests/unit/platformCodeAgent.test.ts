import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canRetryRun,
  edgeFunctionErrorMessage,
  isApprovalRequiredConclusion,
  isApprovalRequiredRun,
} from '../../src/lib/platformCodeAgent.ts';

test('edgeFunctionErrorMessage: đọc lỗi thật trong JSON của FunctionsHttpError', async () => {
  const error = {
    message: 'Edge Function returned a non-2xx status code',
    context: { json: async () => ({ error: 'GITHUB_AGENT_TOKEN phải thuộc tài khoản Owner tgtpapp.' }) },
  };
  assert.equal(
    await edgeFunctionErrorMessage(error),
    'GITHUB_AGENT_TOKEN phải thuộc tài khoản Owner tgtpapp.',
  );
});

test('edgeFunctionErrorMessage: không hiển thị câu chung non-2xx khi body không đọc được', async () => {
  const error = {
    message: 'Edge Function returned a non-2xx status code',
    context: { json: async () => { throw new Error('invalid json'); } },
  };
  assert.equal(await edgeFunctionErrorMessage(error, 'Không gọi được AI Code Agent.'), 'Không gọi được AI Code Agent.');
});

test('edgeFunctionErrorMessage: giữ lỗi mạng thật và fallback khi rỗng', async () => {
  assert.equal(await edgeFunctionErrorMessage(new Error('Failed to fetch'), 'Dự phòng'), 'Failed to fetch');
  assert.equal(await edgeFunctionErrorMessage(null, 'Dự phòng'), 'Dự phòng');
  assert.equal(await edgeFunctionErrorMessage({ context: { json: async () => ({ error: '   ' }) } }, 'Dự phòng'), 'Dự phòng');
});

test('phân biệt action_required với lỗi code và cho phép gửi lại khi lượt chạy thất bại', () => {
  assert.equal(isApprovalRequiredConclusion('action_required'), true);
  assert.equal(isApprovalRequiredRun('action_required', null), true);
  assert.equal(isApprovalRequiredRun('completed', 'action_required'), true);
  assert.equal(isApprovalRequiredRun('completed', 'failure'), false);
  assert.equal(canRetryRun('action_required', null), false);
  assert.equal(canRetryRun('completed', 'action_required'), false);
  assert.equal(canRetryRun('completed', 'success'), false);
  assert.equal(canRetryRun('completed', 'failure'), true);
  assert.equal(canRetryRun('completed', 'timed_out'), true);
  assert.equal(canRetryRun('completed', 'startup_failure'), true);
  assert.equal(canRetryRun('completed', null), false);
  assert.equal(canRetryRun('completed', 'unknown'), false);
  assert.equal(canRetryRun('in_progress', 'failure'), false);
});
