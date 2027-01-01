export interface SelfHealRepairHistory {
  id: number;
  source_run_id: string;
  requested_at: string;
  completed_at: string;
  mode: 'scheduled' | 'manual';
  repair_items: Array<{
    worker_id?: number;
    title?: string;
    branch?: string;
    status?: string;
    conclusion?: string;
    workflow_url?: string;
    pull_request_url?: string;
    commit_sha?: string;
    issue_url?: string;
    task_id?: string;
    result_type?: string;
  }>;
}

export type SelfHealRpc = <T>(
  functionName: string,
  params?: Record<string, unknown>,
) => Promise<T>;

/** Normalize an absent or malformed RPC payload without inventing history rows. */
export function normalizeSelfHealRepairHistory(value: unknown): SelfHealRepairHistory[] {
  return Array.isArray(value) ? value as SelfHealRepairHistory[] : [];
}

/** Fetch only verified, durable repair history; transient scan/run rows stay out of this API. */
export async function fetchSelfHealRepairHistory(
  callRpc: SelfHealRpc,
  limit = 50,
  offset = 0,
): Promise<SelfHealRepairHistory[]> {
  const rows = await callRpc<unknown>('platform_self_heal_repair_history_list', {
    p_limit: limit,
    p_offset: offset,
  });
  return normalizeSelfHealRepairHistory(rows);
}
