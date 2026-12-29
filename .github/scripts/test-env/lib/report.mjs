// Báo cáo kết quả: thời lượng từng bước, tái sử dụng hay không, nguyên nhân thất bại.
// Đây là nguồn để trả lời "lần đầu mất bao lâu, lần tái sử dụng mất bao lâu".
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, formatMs, nowIso, renderTable, writeJsonAtomic } from './util.mjs';

export function createReport({ envId, command, reuse = {}, extra = {} } = {}) {
  return {
    generatedAt: nowIso(),
    envId,
    command,
    ok: true,
    reuse,
    steps: [],
    extra
  };
}

export function addStep(report, { name, status = 'ok', durationMs = 0, reused = false, detail = null, command = null }) {
  report.steps.push({
    name,
    status,
    durationMs: Math.round(durationMs),
    reused,
    detail,
    command
  });
  if (status === 'failed') report.ok = false;
  return report;
}

export function totalDurationMs(report) {
  return report.steps.reduce((sum, step) => sum + step.durationMs, 0);
}

export function writeReport(report, directory, filename = 'report.json') {
  ensureDir(directory);
  const file = path.join(directory, filename);
  writeJsonAtomic(file, { ...report, totalDurationMs: totalDurationMs(report) });
  return file;
}

/** Markdown ngắn gọn dùng cho GitHub Step Summary và log cuối. */
export function renderSummary(report) {
  const rows = report.steps.map((step) => [
    step.name,
    step.status === 'ok' ? 'PASS' : step.status === 'skipped' ? 'SKIP' : 'FAIL',
    formatMs(step.durationMs),
    step.reused ? 'reuse' : 'run',
    step.detail ?? ''
  ]);
  const header = `### TMS test environment · ${report.envId} · ${report.command}`;
  const total = `Tổng: ${formatMs(totalDurationMs(report))} · ${report.steps.filter((s) => s.reused).length} bước tái sử dụng / ${report.steps.length} bước`;
  if (!rows.length) return `${header}\n\n${total}`;
  return `${header}\n\n${renderTable(rows, ['Bước', 'Kết quả', 'Thời gian', 'Nguồn', 'Ghi chú'])}\n\n${total}`;
}

/** So sánh hai lần chạy cùng lệnh để chứng minh hiệu quả tái sử dụng. */
export function compareRuns(baseline, current) {
  const rows = [];
  const names = [...new Set([...baseline.steps, ...current.steps].map((step) => step.name))];
  for (const name of names) {
    const before = baseline.steps.find((step) => step.name === name);
    const after = current.steps.find((step) => step.name === name);
    if (!before || !after) {
      rows.push([name, before ? formatMs(before.durationMs) : '-', after ? formatMs(after.durationMs) : '-', 'chỉ có ở một lần chạy']);
      continue;
    }
    const saved = before.durationMs - after.durationMs;
    rows.push([
      name,
      formatMs(before.durationMs),
      formatMs(after.durationMs),
      `${saved >= 0 ? '-' : '+'}${formatMs(Math.abs(saved))}${after.reused ? ' (reuse)' : ''}`
    ]);
  }
  return {
    rows,
    beforeMs: totalDurationMs(baseline),
    afterMs: totalDurationMs(current),
    savedMs: totalDurationMs(baseline) - totalDurationMs(current)
  };
}

export function writeComparisons(report, directory, filename = 'report-lan-hai.json') {
  ensureDir(directory);
  fs.writeFileSync(path.join(directory, filename), `${JSON.stringify(report, null, 2)}\n`);
}
