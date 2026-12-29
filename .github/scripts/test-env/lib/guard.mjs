// Bảo vệ Production: mọi lệnh có thể GHI vào database/dịch vụ phải chứng minh
// đang trỏ vào môi trường cục bộ. Fail-closed: không nhận diện được → từ chối.
import { readJson } from './util.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Project ref Production của TMS (công khai, thấy trong workflow triển khai). */
export const DEFAULT_PRODUCTION_REFS = Object.freeze(['vnqkmaauqygnckgtshus']);

/** Hostname được coi là cục bộ. */
export const LOCAL_HOSTS = Object.freeze([
  '127.0.0.1', 'localhost', '::1', '0.0.0.0', '[::1]',
  // Tên service trong docker compose của Supabase CLI (chỉ tồn tại trong mạng nội bộ).
  'kong', 'db', 'postgres', 'host.docker.internal'
]);

/** Biến môi trường có thể mang đích kết nối; kiểm tra TẤT CẢ, không chỉ biến đang dùng. */
export const TARGET_ENV_VARS = Object.freeze([
  'SUPABASE_URL', 'SUPABASE_DB_URL', 'DATABASE_URL', 'PGHOST', 'PGHOSTADDR',
  'VITE_SUPABASE_URL', 'SUPABASE_REST_URL', 'TMS_TEST_DB', 'DB_URL',
  'SUPABASE_PROJECT_REF', 'SUPABASE_PROJECT_ID'
]);

const REMOTE_HINTS = ['.supabase.co', '.supabase.in', '.pooler.supabase.com', 'supabase.io', 'pooler.supabase'];

export function loadProductionRefs(root, env = process.env) {
  const extra = (env.TMS_PRODUCTION_PROJECT_REFS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const fileRefs = readJson(path.resolve(root, '.github/scripts/test-env/production-refs.json'), null);
  const fromFile = Array.isArray(fileRefs?.projectRefs) ? fileRefs.projectRefs : [];
  return [...new Set([...DEFAULT_PRODUCTION_REFS, ...fromFile, ...extra])];
}

/** Trích hostname từ URL hoặc chuỗi kết nối Postgres. */
export function hostOf(value) {
  if (!value) return null;
  const text = String(value).trim();
  try {
    if (text.includes('://')) return new URL(text).hostname.replace(/^\[|\]$/g, '');
  } catch {
    /* fallback bên dưới */
  }
  // Chuỗi kết nối Postgres: lấy phần sau '@', hỗ trợ cả địa chỉ IPv6 trong ngoặc vuông.
  const bracketed = text.match(/@(\[[^\]]+\])/);
  if (bracketed) return bracketed[1].replace(/^\[|\]$/g, '');
  const match = text.match(/@([^/:?]+)(?::(\d+))?/);
  if (match) return match[1];
  if (/^[a-z0-9.-]+$/i.test(text)) return text;
  return null;
}

export function isLocalHost(host) {
  if (!host) return false;
  return LOCAL_HOSTS.includes(host.toLowerCase());
}

/**
 * Phân loại một giá trị đích: `local`, `remote` hay `unknown`.
 * `unknown` bị coi như nguy hiểm khi lệnh có ghi dữ liệu.
 */
export function classifyTarget(value, { productionRefs = DEFAULT_PRODUCTION_REFS } = {}) {
  if (!value) return { kind: 'empty', host: null };
  const host = hostOf(value);
  const text = String(value);
  const ref = productionRefs.find((item) => text.includes(item));
  if (ref) return { kind: 'remote', host, reason: `chứa project ref Production (${ref})` };
  if (host && isLocalHost(host)) return { kind: 'local', host };
  if (host && REMOTE_HINTS.some((hint) => host.endsWith(hint) || host.includes(hint))) {
    return { kind: 'remote', host, reason: `host nằm ngoài máy cục bộ (${host})` };
  }
  if (!host) return { kind: 'unknown', host, reason: 'không xác định được host' };
  return { kind: 'remote', host, reason: `host không nằm trong danh sách cục bộ (${host})` };
}

/** Liệt kê mọi đích không phải cục bộ đang xuất hiện trong biến môi trường. */
export function findProductionTargets(env = process.env, options = {}) {
  const productionRefs = options.productionRefs ?? DEFAULT_PRODUCTION_REFS;
  const findings = [];
  for (const name of TARGET_ENV_VARS) {
    const value = env[name];
    if (!value) continue;
    const result = classifyTarget(value, { productionRefs });
    if (result.kind === 'local') continue;
    findings.push({ name, kind: result.kind, host: result.host, reason: result.reason ?? 'không cục bộ' });
  }
  return findings;
}

/**
 * Chặn lệnh có thể ghi dữ liệu khi môi trường đang trỏ ra ngoài máy.
 * `allowRemote` chỉ dùng cho lệnh CHỈ ĐỌC; mặc định luôn chặn.
 */
export function assertLocalOnly({ action, env = process.env, productionRefs, allowRemote = false }) {
  const findings = findProductionTargets(env, { productionRefs });
  if (!findings.length) return { ok: true, findings };
  if (allowRemote) return { ok: true, findings, warning: 'lệnh chỉ đọc, bỏ qua kiểm tra đích cục bộ' };
  const lines = findings.map((item) => `  - ${item.name}: ${item.reason}`).join('\n');
  throw new Error(
    `Từ chối "${action}": môi trường đang trỏ ra ngoài máy cục bộ, có thể là Production.\n${lines}\n` +
      'Gỡ các biến này (hoặc trỏ về 127.0.0.1 của Supabase local) rồi chạy lại. Test không bao giờ được ghi Production.'
  );
}

/** Các lệnh Supabase có thể thay đổi database/dự án thật — môi trường test không được gọi. */
export const FORBIDDEN_COMMANDS = Object.freeze([
  ['supabase', 'link'],
  ['supabase', 'db', 'push'],
  ['supabase', 'db', 'remote'],
  ['supabase', 'db', 'pull'],
  ['supabase', 'functions', 'deploy'],
  ['supabase', 'projects'],
  ['supabase', 'secrets']
]);

/** Chuỗi token con liên tiếp có nằm trong danh sách token không. */
function containsRun(tokens, run) {
  for (let start = 0; start + run.length <= tokens.length; start += 1) {
    if (run.every((part, offset) => tokens[start + offset] === part)) return true;
  }
  return false;
}

export function assertSafeCommand(command, args = [], { productionRefs = DEFAULT_PRODUCTION_REFS } = {}) {
  const normalized = [command.replace(/^.*\//, ''), ...args].map((part) => String(part));
  // So khớp ở BẤT KỲ vị trí nào, không chỉ đầu lệnh: `supabase --project-ref <ref> db push`
  // hay `supabase --debug link` vẫn là thao tác dự án thật.
  // Token "vị trí" (bỏ cờ và giá trị cờ) để bắt cả trường hợp cờ chen giữa:
  // `supabase --project-ref abc db push` hay `supabase --debug link`.
  const positional = normalized.filter((part) => !part.startsWith('-'));
  for (const forbidden of FORBIDDEN_COMMANDS) {
    if (containsRun(normalized, forbidden) || containsRun(positional, forbidden.slice(1))) {
      throw new Error(
        `Từ chối chạy "${forbidden.join(' ')}": lệnh này thao tác dự án thật, không thuộc môi trường kiểm thử.`
      );
    }
  }
  // Tham số chứa project ref Production (kể cả nằm giữa chuỗi) cũng bị chặn.
  const joined = normalized.join(' ');
  const ref = productionRefs.find((item) => joined.includes(item));
  if (ref) {
    throw new Error(`Từ chối chạy "${command}": tham số chứa project ref Production (${ref}).`);
  }
  return true;
}

export const guardModulePath = here;
