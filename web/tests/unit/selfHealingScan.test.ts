import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumeDepthForPartialScan, shouldResumePartialScanInNewRun } from '../../src/lib/selfHealingScan.ts';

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
