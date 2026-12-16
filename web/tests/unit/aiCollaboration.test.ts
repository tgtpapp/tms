import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getReadyCollaborationTasks, getNextCollaborationWave } from '../../src/lib/aiCollaborationLogic.ts';

const tasks = [
  { key: 'research', status: 'succeeded', depends_on: [] },
  { key: 'dispatch', status: 'queued', depends_on: ['research'] },
  { key: 'finance', status: 'queued', depends_on: [] },
  { key: 'summary', status: 'queued', depends_on: ['dispatch', 'finance'] },
];

test('chỉ mở task khi tất cả dependency đã thành công', () => {
  assert.deepEqual(getReadyCollaborationTasks(tasks).map((task) => task.key), ['dispatch', 'finance']);
});

test('task phụ thuộc vào một nhánh đang chờ không được chạy sớm', () => {
  const state = tasks.map((task) => task.key === 'research' ? { ...task, status: 'failed' } : task);
  assert.deepEqual(getReadyCollaborationTasks(state).map((task) => task.key), ['finance']);
});

test('task chờ phê duyệt chưa được xem là dependency hoàn tất', () => {
  const state = tasks.map((task) => task.key === 'research' ? { ...task, status: 'waiting_approval' } : task);
  assert.deepEqual(getReadyCollaborationTasks(state).map((task) => task.key), ['finance']);
});

test('task retry_after ở tương lai không được đưa vào wave hiện tại', () => {
  const state = [
    { key: 'retry', status: 'queued', depends_on: [], retry_after: '2026-12-15T13:00:00.000Z' },
    { key: 'ready', status: 'queued', depends_on: [] },
  ];
  const now = Date.parse('2026-12-15T12:59:00.000Z');
  assert.deepEqual(getReadyCollaborationTasks(state, now).map((task) => task.key), ['ready']);
  assert.deepEqual(getReadyCollaborationTasks(state, Date.parse('2026-12-15T13:01:00.000Z')).map((task) => task.key), ['retry', 'ready']);
});

test('wave tuân thủ giới hạn song song 1..8', () => {
  const independent = Array.from({ length: 10 }, (_, i) => ({ key: 't' + i, status: 'queued', depends_on: [] }));
  assert.equal(getNextCollaborationWave(independent, 3).length, 3);
  assert.equal(getNextCollaborationWave(independent, 99).length, 8);
  assert.equal(getNextCollaborationWave(independent, 0).length, 1);
});

test('task thiếu dependency key không được chạy', () => {
  const state = [{ key: 'child', status: 'queued', depends_on: ['missing'] }];
  assert.deepEqual(getReadyCollaborationTasks(state), []);
});

test('đếm task đang chạy vào giới hạn wave và không cấp thêm slot khi đã đầy', () => {
  const running = [{ key: 'active', status: 'running', depends_on: [] }, ...tasks];
  assert.deepEqual(getNextCollaborationWave(running, 2).map((x) => x.key), ['dispatch']);
  assert.deepEqual(getNextCollaborationWave(running, 1), []);
});
