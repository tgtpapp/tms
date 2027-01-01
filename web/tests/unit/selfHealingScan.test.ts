import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumeDepthForPartialScan, selfHealingActivityLabel, shouldResumePartialScanInNewRun } from '../../src/lib/selfHealingScan.ts';

test('terminal partial scan resumes in a replacement run, not a closed run', () => {
  assert.equal(shouldResumePartialScanInNewRun('failure', 'partial'), true);
  assert.equal(shouldResumePartialScanInNewRun('running', 'partial'), false);
  assert.equal(shouldResumePartialScanInNewRun('failure', 'failure'), false);
  assert.equal(shouldResumePartialScanInNewRun('cancelled', 'partial'), false);
});

test('quick scan with truncated file selection upgrades to deep coverage', () => {
  assert.equal(resumeDepthForPartialScan('quick', ['selection_truncated']), 'deep');
  assert.equal(resumeDepthForPartialScan('quick', ['deadline_reached']), 'quick');
  assert.equal(resumeDepthForPartialScan('deep', ['selection_truncated']), 'deep');
});

test('persistent coordinator status is derived from the latest active database run', () => {
  assert.equal(selfHealingActivityLabel([]), undefined);
  assert.equal(selfHealingActivityLabel([{ status: 'failure', details: { scan_depth: 'deep', scan_state: 'running' } }]), undefined);
  assert.equal(selfHealingActivityLabel([{ status: 'queued', details: {} }]), 'PHIÊN SELF-HEALING ĐANG CHỜ');
  assert.equal(selfHealingActivityLabel([{ status: 'dispatching', details: {} }]), 'ĐANG ĐIỀU PHỐI PHIÊN SELF-HEALING');
  assert.equal(selfHealingActivityLabel([{ status: 'running', details: { scan_depth: 'deep', scan_state: 'running' } }]), 'ĐANG QUÉT MÃ NGUỒN · QUÉT SÂU');
  assert.equal(selfHealingActivityLabel([{ status: 'running', details: { worker_runs: [{ status: 'in_progress' }] } }]), 'ĐANG THỰC THI WORKER');
});

test('paused scan is not presented as an active source scan', () => {
  assert.equal(selfHealingActivityLabel([{ status: 'running', details: { scan_depth: 'quick', scan_state: 'paused' } }]), 'PHIÊN SELF-HEALING ĐANG CHẠY');
});
