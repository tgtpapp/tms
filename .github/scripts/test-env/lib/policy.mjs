// Project policy contract for the reusable TMS test environment.
// The canonical rules remain in CLAUDE.md, AGENTS.md and the module registry.
// This module makes those sources mandatory inputs to every environment run.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const POLICY_VERSION = 'tms-project-policy-v1';

export const POLICY_SOURCES = Object.freeze([
  'CLAUDE.md',
  'AGENTS.md',
  'docs/MODULE-REGISTRY.md',
  'docs/TEST_ENVIRONMENT.md',
  'docs/rules/TMS-DOC-BASELINE-01.md'
]);

const REQUIRED_MARKERS = Object.freeze({
  'CLAUDE.md': [
    '## 0.', '## 1.', '## 2.', '## 3.', '## 4.', '## 5.', '## 6.',
    '## 7A.', '## 12.', '## 15.', '## 19.', '## 20.', '## 21.', '## 22.', '## 23.'
  ],
  'AGENTS.md': ['CLAUDE.md', 'docs/MODULE-REGISTRY.md', 'Do not guess'],
  'docs/MODULE-REGISTRY.md': ['M01', 'M10', 'SA01', 'SA11'],
  'docs/TEST_ENVIRONMENT.md': ['Tái sử dụng', 'Cô lập dữ liệu', 'Bảo vệ Production'],
  'docs/rules/TMS-DOC-BASELINE-01.md': ['TMS-DOC-BASELINE-01']
});

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Read and fingerprint every canonical project-policy source.
 * Missing or incomplete policy is a hard failure: a test environment must
 * never silently run with only a partial rule set.
 */
export function loadProjectPolicy(repoRoot) {
  const files = {};
  const errors = [];
  for (const relativePath of POLICY_SOURCES) {
    const absolutePath = path.resolve(repoRoot, relativePath);
    if (!fs.existsSync(absolutePath)) {
      errors.push(`Thiếu tài liệu quy tắc bắt buộc: ${relativePath}`);
      continue;
    }
    const content = fs.readFileSync(absolutePath, 'utf8');
    if (!content.trim()) {
      errors.push(`Tài liệu quy tắc rỗng: ${relativePath}`);
      continue;
    }
    const missing = (REQUIRED_MARKERS[relativePath] ?? []).filter((marker) => !content.includes(marker));
    if (missing.length) {
      errors.push(`${relativePath} thiếu mục bắt buộc: ${missing.join(', ')}`);
    }
    files[relativePath] = { sha256: digest(content), bytes: Buffer.byteLength(content) };
  }

  const claude = fs.existsSync(path.resolve(repoRoot, 'CLAUDE.md'))
    ? fs.readFileSync(path.resolve(repoRoot, 'CLAUDE.md'), 'utf8')
    : '';
  const registry = fs.existsSync(path.resolve(repoRoot, 'docs/MODULE-REGISTRY.md'))
    ? fs.readFileSync(path.resolve(repoRoot, 'docs/MODULE-REGISTRY.md'), 'utf8')
    : '';
  const tmsModules = Array.from({ length: 10 }, (_, index) => `M${String(index + 1).padStart(2, '0')}`);
  const adminModules = Array.from({ length: 11 }, (_, index) => `SA${String(index + 1).padStart(2, '0')}`);
  const missingTms = tmsModules.filter((id) => !registry.includes(id));
  const missingAdmin = adminModules.filter((id) => !claude.includes(id));
  if (missingTms.length) errors.push(`Danh mục TMS thiếu module: ${missingTms.join(', ')}`);
  if (missingAdmin.length) errors.push(`Danh mục Super Admin thiếu module: ${missingAdmin.join(', ')}`);

  const canonical = POLICY_SOURCES
    .map((relativePath) => `${relativePath}:${files[relativePath]?.sha256 ?? 'MISSING'}`)
    .join('\n');
  return {
    version: POLICY_VERSION,
    ok: errors.length === 0,
    errors,
    sources: files,
    fingerprint: digest(`${POLICY_VERSION}\n${canonical}`),
    modules: { tms: tmsModules, superAdmin: adminModules },
    domains: [
      'quyền chủ đầu tư và thứ tự ưu tiên',
      'phạm vi module/app và ownership',
      'multi-tenant, RLS/RBAC, Auth và secrets',
      'vé, ghế, tiền và tính toàn vẹn giao dịch',
      'cách ly môi trường, cache và tái sử dụng',
      'Production guard, migration và rollback',
      'root-cause, fail-fast và giữ kết quả PASS hợp lệ',
      'SV1/SV2 parity, replication, fencing và failover',
      'deploy, smoke test và giám sát hậu triển khai',
      'Super Admin Self-Healing và giới hạn AI worker'
    ]
  };
}

export function assertProjectPolicy(repoRoot) {
  const policy = loadProjectPolicy(repoRoot);
  if (!policy.ok) {
    throw new Error('Không thể chạy môi trường TMS vì bộ quy tắc dự án chưa đầy đủ:\n- ' + policy.errors.join('\n- '));
  }
  return policy;
}
