// Trạng thái môi trường kiểm thử: thứ duy nhất cho biết "đã cài/đã chạy/đã dựng" gì.
//
// Nguyên tắc an toàn: trạng thái KHÔNG phải bằng chứng test đạt. Nó chỉ dùng để
// bỏ qua công việc cài đặt/dựng lại khi đầu vào không đổi; mọi kiểm thử bắt buộc
// vẫn phải chạy lại theo đúng phạm vi (xem docs/TEST_ENVIRONMENT.md).
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, nowIso, readJson, writeJsonAtomic } from './util.mjs';

export const STATE_VERSION = 1;
export const DEFAULT_ROOT_NAME = '.tms-test-env';

/** Chỉ cho phép mã môi trường an toàn cho tên thư mục và tên docker project. */
export const ENV_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function normalizeEnvId(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  const slug = value
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const id = slug || 'local';
  if (!ENV_ID_PATTERN.test(id)) throw new Error(`Mã môi trường không hợp lệ sau khi chuẩn hóa: "${id}"`);
  return id;
}

/**
 * Mã môi trường mặc định: trên CI lấy theo PR/ref để mỗi PR có vùng riêng;
 * trên máy cá nhân dùng `local`.
 */
export function resolveEnvId(explicit, env = process.env) {
  if (explicit) return normalizeEnvId(explicit);
  if (env.TMS_TEST_ENV_ID) return normalizeEnvId(env.TMS_TEST_ENV_ID);
  if (env.GITHUB_ACTIONS === 'true') {
    if (env.GITHUB_EVENT_NAME === 'pull_request' && /^\d+$/.test(env.GITHUB_REF_NAME ?? '')) return normalizeEnvId(`pr-${env.GITHUB_REF_NAME}`);
    if (env.GITHUB_EVENT_PATH) {
      try {
        const event = readJson(env.GITHUB_EVENT_PATH, null);
        const number = event?.pull_request?.number ?? event?.issue?.number;
        if (number) return normalizeEnvId(`pr-${number}`);
      } catch {
        /* ignore */
      }
    }
    if (env.GITHUB_RUN_ID) return normalizeEnvId(`run-${env.GITHUB_RUN_ID}`);
    if (env.GITHUB_JOB) return normalizeEnvId(`job-${env.GITHUB_JOB}`);
  }
  return 'local';
}

export function rootDir(repoRoot, env = process.env) {
  return path.resolve(repoRoot, env.TMS_TEST_ENV_ROOT || DEFAULT_ROOT_NAME);
}

export function envDir(repoRoot, envId, env = process.env) {
  return path.join(rootDir(repoRoot, env), 'envs', envId);
}

export function stateFile(repoRoot, envId, env = process.env) {
  return path.join(envDir(repoRoot, envId, env), 'state.json');
}

export function lockRoot(repoRoot, env = process.env) {
  return path.join(rootDir(repoRoot, env), 'locks');
}

export function logDir(repoRoot, envId, env = process.env) {
  return path.join(envDir(repoRoot, envId, env), 'logs');
}

export function reportDir(repoRoot, envId, env = process.env) {
  return path.join(envDir(repoRoot, envId, env), 'reports');
}

export function emptyState(envId, now = Date.now()) {
  return { version: STATE_VERSION, envId, createdAt: nowIso(now), updatedAt: nowIso(now), components: {}, runs: {} };
}

export function readState(repoRoot, envId, env = process.env) {
  const file = stateFile(repoRoot, envId, env);
  const state = readJson(file, null);
  if (!state || state.version !== STATE_VERSION || state.envId !== envId) return emptyState(envId);
  return { ...emptyState(envId), ...state, components: state.components ?? {}, runs: state.runs ?? {} };
}

export function writeState(repoRoot, envId, state, env = process.env) {
  const file = stateFile(repoRoot, envId, env);
  ensureDir(path.dirname(file));
  writeJsonAtomic(file, { ...state, version: STATE_VERSION, envId, updatedAt: nowIso() });
}

/**
 * Quyết định tái sử dụng — hàm thuần để kiểm thử:
 * chỉ dùng lại khi khóa đầu vào trùng khớp VÀ trạng thái thực tế còn hợp lệ.
 * `force` luôn thắng (dùng khi cần clean setup).
 */
export function decideReuse({ record, key, valid, force = false, invalidReason = 'state-invalid' }) {
  if (force) return { reuse: false, reason: 'forced-clean-setup' };
  if (!record) return { reuse: false, reason: 'no-record' };
  if (record.key !== key) return { reuse: false, reason: `fingerprint-changed (${record.key ?? 'none'} → ${key})` };
  // `invalidReason` do nơi gọi truyền vào (ví dụ cây node_modules hỏng) để log nói
  // đúng nguyên nhân, không gộp chung thành "state-invalid".
  if (!valid) return { reuse: false, reason: invalidReason };
  return { reuse: true, reason: 'fingerprint-match' };
}

export function markComponent(state, name, payload, now = Date.now()) {
  state.components[name] = { ...payload, recordedAt: nowIso(now) };
  state.updatedAt = nowIso(now);
  return state;
}

export function clearComponent(state, name, now = Date.now()) {
  delete state.components[name];
  state.updatedAt = nowIso(now);
  return state;
}

/** Ghi lại một lần chạy (thời lượng, trạng thái) để so sánh lần đầu / lần tái sử dụng. */
export function recordRun(state, { phase, status, durationMs, reused = false, detail }, now = Date.now()) {
  state.runs = { ...(state.runs ?? {}) };
  const previous = state.runs[phase] ?? [];
  state.runs[phase] = [...previous.slice(-9), { status, durationMs, reused, detail: detail ?? null, at: nowIso(now) }];
  state.updatedAt = nowIso(now);
  return state;
}

export function stateSummary(state) {
  const components = Object.entries(state.components ?? {}).map(([name, value]) => ({
    component: name,
    key: value.key ?? '-',
    reused: value.reused === true,
    recordedAt: value.recordedAt ?? '-'
  }));
  const runs = Object.entries(state.runs ?? {}).flatMap(([phase, entries]) =>
    (entries ?? []).map((entry) => ({ phase, ...entry }))
  );
  return { components, runs };
}

export function stateExists(repoRoot, envId, env = process.env) {
  return fs.existsSync(stateFile(repoRoot, envId, env));
}
