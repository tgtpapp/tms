import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getReadyCollaborationTasks, getNextCollaborationWave, initialCollaborationTasks, validCollaborationDraft } from '../../src/lib/aiCollaborationLogic.ts';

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

test('nháp Collaboration chỉ khôi phục DAG hợp lệ và không nhận dependency chưa tồn tại', () => {
  const draft = { goal: 'Mục tiêu', key: 'request', maxParallel: 2, deadline: '', tasks: [{ key: 'root', agent_id: 'agent', title: 'Gốc' }, { key: 'child', agent_id: 'agent', title: 'Con', depends_on: ['root'] }] };
  assert.equal(validCollaborationDraft(draft), true);
  assert.equal(validCollaborationDraft({ ...draft, tasks: [{ ...draft.tasks[0], depends_on: ['missing'] }] }), false);
  assert.equal(validCollaborationDraft({ ...draft, tasks: [{ ...draft.tasks[0], key: 'bad key' }] }), false);
  assert.equal(validCollaborationDraft({ ...draft, maxParallel: 99 }), false);
  assert.equal(validCollaborationDraft(null), false);
});

test('khôi phục DAG đầy đủ trước mặc định, không ghi đè bằng bước đầu trong cùng effect', () => {
  const restored = { goal: 'Mục tiêu', key: 'request', maxParallel: 2, deadline: '', tasks: [
    { key: 'task_1', agent_id: 'root', title: 'Gốc', depends_on: [] },
    { key: 'task_2', agent_id: 'branch-a', title: 'A', depends_on: ['task_1'] },
    { key: 'task_3', agent_id: 'branch-b', title: 'B', depends_on: ['task_1'] },
  ] };
  assert.deepEqual(initialCollaborationTasks(restored, 'root'), restored.tasks);
  assert.deepEqual(initialCollaborationTasks({ ...restored, tasks: [] }, 'root'), []);
  assert.equal(initialCollaborationTasks(null), null);
  assert.deepEqual(initialCollaborationTasks(null, 'root'), [{ key: 'task_1', agent_id: 'root', title: '', depends_on: [] }]);
});
