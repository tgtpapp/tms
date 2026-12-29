// Tiện ích cho bộ kiểm thử của bộ công cụ môi trường (không phải test).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Tạo "repo" tạm với nội dung tệp cho trước để kiểm thử thuần (không chạm repo thật). */
export function makeRepo(files, { prefix = 'tms-testenv-' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return {
    root,
    write(rel, content) {
      const target = path.join(root, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

export function tmpDir(prefix = 'tms-testenv-case-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function readRepoFile(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}
