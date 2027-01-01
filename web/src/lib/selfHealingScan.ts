export type ScanDepth = 'quick' | 'deep';

export function shouldResumePartialScanInNewRun(runStatus: string, scanState: string): boolean {
  return runStatus === 'failure' && scanState === 'partial';
}

export function resumeDepthForPartialScan(depth: ScanDepth, incompleteReasons: string[]): ScanDepth {
  return depth === 'quick' && incompleteReasons.includes('selection_truncated') ? 'deep' : depth;
}
