// Pure helpers for Phase 02.8 Collaboration. No Supabase or browser dependencies.
export type CollaborationTaskState = {
  key: string;
  status: string;
  depends_on: string[];
  retry_after?: string | null;
};

export type CollaborationDraft = {
  goal: string;
  tasks: { key: string; agent_id: string; title: string; depends_on?: string[]; scope?: string[] }[];
  maxParallel: number;
  deadline: string;
  key: string;
};
/** A restored DAG (including an empty one) takes precedence over the default first task. */
export function initialCollaborationTasks(restored: CollaborationDraft | null, firstAgentId?: string): CollaborationDraft['tasks'] | null {
  if (restored) return restored.tasks;
  return firstAgentId ? [{ key: 'task_1', agent_id: firstAgentId, title: '', depends_on: [] }] : null;
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const stringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');
export function validCollaborationDraft(value: unknown): value is CollaborationDraft {
  if (!object(value) || typeof value.goal !== 'string' || value.goal.length > 2000 || typeof value.key !== 'string' || value.key.length > 120 || typeof value.deadline !== 'string' || value.deadline.length > 40 || !Number.isInteger(value.maxParallel) || Number(value.maxParallel) < 1 || Number(value.maxParallel) > 8 || !Array.isArray(value.tasks) || value.tasks.length > 32) return false;
  const keys = new Set<string>();
  for (const task of value.tasks) {
    if (!object(task) || typeof task.key !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,59}$/.test(task.key) || keys.has(task.key) || typeof task.agent_id !== 'string' || typeof task.title !== 'string' || task.title.length > 2000 || (task.depends_on !== undefined && (!stringList(task.depends_on) || task.depends_on.length > 31 || task.depends_on.some((key) => !keys.has(key)))) || (task.scope !== undefined && (!stringList(task.scope) || task.scope.length > 16))) return false;
    keys.add(task.key);
  }
  return true;
}

export function getReadyCollaborationTasks<T extends CollaborationTaskState>(
  tasks: T[],
  now = Date.now(),
): T[] {
  const statusByKey = new Map(tasks.map((task) => [task.key, task.status]));
  return tasks.filter((task) => {
    if (task.status !== 'queued') return false;
    if (!task.depends_on.every((key) => statusByKey.get(key) === 'succeeded')) return false;
    if (task.retry_after) {
      const retryAt = Date.parse(task.retry_after);
      if (Number.isFinite(retryAt) && retryAt > now) return false;
    }
    return true;
  });
}

export function getNextCollaborationWave<T extends CollaborationTaskState>(
  tasks: T[],
  maxParallelTasks: number,
  now = Date.now(),
): T[] {
  const limit = Math.max(1, Math.min(8, Math.floor(maxParallelTasks) || 1));
  const active = tasks.filter((task) => task.status === 'claimed' || task.status === 'running').length;
  return getReadyCollaborationTasks(tasks, now).slice(0, Math.max(0, limit - active));
}
