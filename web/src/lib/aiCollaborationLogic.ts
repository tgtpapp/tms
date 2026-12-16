// Pure helpers for Phase 02.8 Collaboration. No Supabase or browser dependencies.
export type CollaborationTaskState = {
  key: string;
  status: string;
  depends_on: string[];
  retry_after?: string | null;
};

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
