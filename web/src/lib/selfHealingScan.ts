export type ScanDepth = 'quick' | 'deep';

type SelfHealingActivityRun = {
  status: string;
  details?: Record<string, unknown>;
};

export function selfHealingActivityLabel(runs: SelfHealingActivityRun[]): string | undefined {
  const run = runs.find(item => ['queued', 'dispatching', 'running'].includes(item.status));
  if (!run) return undefined;

  const details = run.details ?? {};
  const workers = Array.isArray(details.worker_runs)
    ? details.worker_runs as Array<{ status?: string }>
    : [];

  if (workers.some(worker => worker.status === 'in_progress')) return 'ĐANG THỰC THI WORKER';
  if (workers.some(worker => worker.status === 'queued')) return 'WORKER ĐANG CHỜ';

  if (typeof details.scan_depth === 'string' && details.scan_state !== 'paused'
    && details.scan_state !== 'cancelled' && details.scan_state !== 'failure') {
    return `ĐANG QUÉT MÃ NGUỒN · ${details.scan_depth === 'deep' ? 'QUÉT SÂU' : 'QUÉT NHANH'}`;
  }

  if (run.status === 'queued') return 'PHIÊN SELF-HEALING ĐANG CHỜ';
  if (run.status === 'dispatching') return 'ĐANG ĐIỀU PHỐI PHIÊN SELF-HEALING';
  return 'PHIÊN SELF-HEALING ĐANG CHẠY';
}

export function shouldResumePartialScanInNewRun(runStatus: string, scanState: string): boolean {
  return runStatus === 'failure' && scanState === 'partial';
}

export function resumeDepthForPartialScan(depth: ScanDepth, incompleteReasons: string[]): ScanDepth {
  return depth === 'quick' && incompleteReasons.includes('selection_truncated') ? 'deep' : depth;
}
