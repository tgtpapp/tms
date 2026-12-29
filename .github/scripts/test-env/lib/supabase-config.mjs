// Sinh cấu hình Supabase cho một môi trường kiểm thử riêng.
//
// Vì sao không sửa trực tiếp `supabase/config.toml`: repo có nhiều workflow dùng
// cùng tệp, mỗi bên tự `sed` một kiểu (dấu vết: `sed -i 's/^port = 54322$/port = 55432/'`).
// Ở đây cấu hình được sinh ra từ tệp gốc theo một quy tắc duy nhất, kiểm thử được.
import fs from 'node:fs';
import path from 'node:path';

/** Section → tên cổng tương ứng trong bộ cổng đã cấp. */
export const SECTION_PORT_KEYS = Object.freeze({
  api: 'api',
  db: 'db',
  studio: 'studio',
  // Supabase CLI 3.x bỏ container `inbucket`, thay bằng `local_smtp`/`mailpit`.
  // Khai `[inbucket]` sẽ làm CLI dừng với lỗi "no longer supported" (đã gặp trên CI).
  local_smtp: 'localSmtp',
  'db.pooler': 'pooler',
  edge_runtime: 'edgeInspector'
});

/** Section cũ không còn hợp lệ — phát ra là CLI 3.2.0 dừng ngay. */
export const LEGACY_SECTIONS = Object.freeze(['inbucket']);

/** Tên khóa trong section không phải `port` mà là `inspector_port`. */
const SECTION_PORT_FIELD = Object.freeze({ edge_runtime: 'inspector_port' });

/** Docker project/container name chỉ nhận chữ thường, số, gạch dưới. */
export function projectIdForEnv(envId) {
  const slug = String(envId).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  if (!slug) throw new Error('Không tạo được project_id Supabase từ mã môi trường.');
  return `tms_test_${slug}`;
}

/** Đọc các cổng đang khai báo tường minh trong tệp cấu hình. */
export function parseConfigPorts(toml) {
  const ports = {};
  let section = null;
  for (const rawLine of toml.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;
    const header = line.match(/^\[([^\]]+)\]$/);
    if (header) {
      section = header[1].trim();
      continue;
    }
    if (!section) continue;
    for (const [sectionName, field] of Object.entries(SECTION_PORT_FIELD)) {
      if (sectionName !== section) continue;
      const match = line.match(new RegExp(`^${field}\\s*=\\s*(\\d+)`));
      if (match) ports[section] = Number(match[1]);
    }
    const match = line.match(/^port\s*=\s*(\d+)/);
    if (match && SECTION_PORT_KEYS[section] && SECTION_PORT_FIELD[section] === undefined) {
      ports[section] = Number(match[1]);
    }
  }
  return ports;
}

function stripComment(line) {
  let out = '';
  let inString = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"' && line[i - 1] !== '\\') inString = !inString;
    if (char === '#' && !inString) break;
    out += char;
  }
  return out;
}

/** Đọc `project_id` hiện tại (nếu có). */
export function parseProjectId(toml) {
  const match = toml.match(/^project_id\s*=\s*"([^"]*)"/m);
  return match ? match[1] : null;
}

/**
 * Sinh cấu hình mới.
 * - `isolated: true`  → thêm section còn thiếu để mọi cổng đều nằm trong dải riêng
 *                       (dùng cho môi trường cách ly hoàn toàn).
 * - `isolated: false` → chỉ đổi các cổng đã khai báo tường minh và `project_id`
 *                       (dùng để thay thế bước `sed` hiện có trong ci.yml mà
 *                       không thêm hành vi mới).
 */
export function generateConfig({ source, envId, ports, isolated = false, projectId, preserveProjectId = false }) {
  if (!ports || typeof ports.api !== 'number') throw new Error('generateConfig cần bộ cổng đã cấp.');
  const lines = source.split(/\r?\n/);
  const out = [];
  const seenSections = new Set();
  const resolvedProjectId = projectId ?? projectIdForEnv(envId);
  let section = null;
  const writtenPortFields = new Map();

  const replacePortField = (line, field, value) => {
    const match = line.match(new RegExp(`^(\\s*)${field}\\s*=\\s*\\d+`));
    if (!match) return null;
    return `${match[1]}${field} = ${value}`;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const header = trimmed.match(/^\[([^\]]+)\]$/);
    if (header) {
      section = header[1].trim();
      seenSections.add(section);
      out.push(rawLine);
      continue;
    }
    if (/^project_id\s*=/.test(trimmed)) {
      // Chế độ chỉ đổi cổng (thay `sed` trong ci.yml) phải giữ nguyên project_id:
      // tên docker project thay đổi sẽ làm hỏng bước dọn container hiện có.
      out.push(preserveProjectId ? rawLine : `project_id = "${resolvedProjectId}"`);
      continue;
    }
    const key = SECTION_PORT_KEYS[section];
    if (key && ports[key] !== undefined) {
      const field = SECTION_PORT_FIELD[section] ?? 'port';
      const replaced = replacePortField(rawLine, field, ports[key]);
      if (replaced !== null) {
        writtenPortFields.set(section, true);
        out.push(replaced);
        continue;
      }
    }
    out.push(rawLine);
  }

  if (isolated) {
    const missing = [];
    // Bỏ mọi section cũ không còn hợp lệ (nếu tệp gốc có) để CLI không dừng.
    for (const legacy of LEGACY_SECTIONS) {
      if (!out.some((line) => line.trim() === `[${legacy}]`)) continue;
      const index = out.findIndex((line) => line.trim() === `[${legacy}]`);
      let end = index + 1;
      while (end < out.length && !/^\s*\[/.test(out[end])) end += 1;
      out.splice(index, end - index);
    }
    for (const [sectionName, key] of Object.entries(SECTION_PORT_KEYS)) {
      if (seenSections.has(sectionName)) {
        if (!writtenPortFields.has(sectionName)) {
          // Section có nhưng chưa khai báo cổng → bổ sung ngay sau tiêu đề.
          const index = out.findIndex((line) => line.trim() === `[${sectionName}]`);
          if (index >= 0) out.splice(index + 1, 0, `${SECTION_PORT_FIELD[sectionName] ?? 'port'} = ${ports[key]}`);
        }
        continue;
      }
      missing.push(`[${sectionName}]`, `${SECTION_PORT_FIELD[sectionName] ?? 'port'} = ${ports[key]}`, '');
    }
    if (missing.length) out.push('', '# Cổng cách ly do .github/scripts/test-env sinh cho môi trường kiểm thử', ...missing);
  }

  return `${out.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

/** Các cổng mặc định còn sót lại — cảnh báo khi chạy cách ly (dấu hiệu chưa đổi hết). */
export const SUPABASE_DEFAULT_PORTS = Object.freeze([54321, 54322, 54323, 54324, 54325, 54327, 54329]);

export function leftoverDefaultPorts(configText) {
  const ports = parseConfigPorts(configText);
  return Object.entries(ports)
    .filter(([, port]) => SUPABASE_DEFAULT_PORTS.includes(port))
    .map(([section, port]) => ({ section, port }));
}

/**
 * Tạo "workdir" riêng cho Supabase: config sinh riêng + liên kết (hoặc chép)
 * migrations/functions/tests từ repo. Nhờ vậy hai môi trường có docker project
 * và volume riêng, không ghi đè dữ liệu của nhau.
 */
export function materializeWorkdir({
  repoRoot, workdir, envId, ports, mode = 'symlink', configSource
}) {
  const supabaseDir = path.join(workdir, 'supabase');
  fs.mkdirSync(supabaseDir, { recursive: true });
  const source = configSource ?? fs.readFileSync(path.join(repoRoot, 'supabase/config.toml'), 'utf8');
  const config = generateConfig({ source, envId, ports, isolated: true });
  fs.writeFileSync(path.join(supabaseDir, 'config.toml'), config);

  const entries = ['migrations', 'functions', 'tests', 'seed.sql'];
  for (const entry of entries) {
    const target = path.join(supabaseDir, entry);
    const from = path.join(repoRoot, 'supabase', entry);
    if (!fs.existsSync(from)) continue;
    if (fs.existsSync(target) || isLink(target)) fs.rmSync(target, { recursive: true, force: true });
    if (mode === 'copy') {
      fs.cpSync(from, target, { recursive: true });
    } else {
      fs.symlinkSync(path.relative(supabaseDir, from), target, fs.statSync(from).isDirectory() ? 'dir' : 'file');
    }
  }
  return { supabaseDir, configPath: path.join(supabaseDir, 'config.toml'), config };
}

function isLink(target) {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}
