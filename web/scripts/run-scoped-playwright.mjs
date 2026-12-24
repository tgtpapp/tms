#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';

const rawTargets = process.argv.slice(2).length > 0
  ? process.argv.slice(2)
  : (process.env.TMS_E2E_FILES || '').trim().split(/\\s+/).filter(Boolean);
if (rawTargets.length === 0) {
  console.error('Cách dùng: npm run test:ui:scope -- e2e/<ten-file>.spec.ts [e2e/<file-khac>.spec.ts]');
  console.error('Không có file đích: từ chối chạy để tránh vô tình khởi động toàn bộ E2E.');
  process.exit(2);
}

const targets = [...new Set(rawTargets.map((value) => value.replaceAll('\\', '/')))];
for (const target of targets) {
  const normalized = target.replace(/^\.\//, '');
  const absolute = resolve(process.cwd(), normalized);
  const e2eRoot = resolve(process.cwd(), 'e2e') + sep;
  if (!normalized.startsWith('e2e/') || !normalized.endsWith('.spec.ts') ||
      !absolute.startsWith(e2eRoot) || !existsSync(absolute)) {
    console.error('File test không hợp lệ hoặc không tồn tại: ' + target);
    console.error('Chỉ chấp nhận file .spec.ts cụ thể nằm trong web/e2e/.');
    process.exit(2);
  }
}

console.log('Phạm vi E2E được chọn (' + targets.length + ' file):');
for (const target of targets) console.log('  - ' + target);
console.log('Playwright chạy --no-deps: không tự chạy test của project/module phụ thuộc.');

const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const child = spawn(command, ['playwright', 'test', '--no-deps', ...targets], {
  cwd: process.cwd(),
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
child.on('error', (error) => {
  console.error('Không khởi chạy được Playwright:', error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  if (signal) {
    console.error('Playwright bị dừng bởi tín hiệu ' + signal);
    process.exitCode = 1;
  } else {
    process.exitCode = code ?? 1;
  }
});
