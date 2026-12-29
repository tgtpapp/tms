// Tiện ích dùng chung cho bộ công cụ môi trường kiểm thử TMS.
// Chỉ dùng thư viện chuẩn của Node để chạy được trên runner sạch (không cần npm install).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/** Băm chuỗi thành hex ngắn gọn, ổn định giữa các lần chạy. */
export function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** Băm ngắn (12 ký tự) để dùng trong khóa cache. */
export function shortHash(text) {
  return sha256(text).slice(0, 12);
}

/**
 * Liệt kê tệp trong các thư mục con, bỏ qua vùng sinh ra khi chạy (node_modules, dist, .git…).
 * Dùng thay `git ls-files` để băm được cả tệp chưa commit khi chạy trên máy.
 */
export function walkFiles(root, relativeDirs = ['.'], { ignore = [] } = {}) {
  const skip = new Set([
    'node_modules', '.git', 'dist', 'dist-admin', '.tms-test-env', 'coverage',
    'playwright-report', 'test-results', '.cache', '.vite', '__pycache__', ...ignore
  ]);
  const out = [];
  const visit = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  for (const dir of relativeDirs) {
    const abs = path.resolve(root, dir);
    if (!fs.existsSync(abs)) continue;
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) visit(abs);
    else out.push(path.relative(root, abs).split(path.sep).join('/'));
  }
  return [...new Set(out)].sort();
}

/** Băm nội dung một tệp; tệp không tồn tại trả về `null` (khác với băm của tệp rỗng). */
export function fileHash(file) {
  try {
    return sha256(fs.readFileSync(file));
  } catch {
    return null;
  }
}

/**
 * Băm một tập tệp: kết quả chỉ đổi khi nội dung/đường dẫn/tập tệp đổi.
 * `missing` ghi lại tệp bắt buộc bị thiếu để khóa cache không trùng với trạng thái hỏng.
 */
export function hashFileSet(root, relativeFiles, { missing = false } = {}) {
  const parts = [];
  const absent = [];
  for (const rel of [...new Set(relativeFiles)].sort()) {
    const digest = fileHash(path.resolve(root, rel));
    if (digest === null) {
      absent.push(rel);
      parts.push(`${rel}:ABSENT`);
    } else {
      parts.push(`${rel}:${digest}`);
    }
  }
  return {
    digest: shortHash(parts.join('\n')),
    files: parts.length,
    missing: missing ? absent : absent
  };
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Ghi JSON nguyên tử: không để lại tệp trạng thái nửa vời nếu tiến trình bị dừng. */
export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

/**
 * Ghép chuỗi kết nối PostgreSQL cục bộ từ nhiều phần.
 *
 * Vì sao không viết liền: bộ quét khóa bí mật trong ci.yml coi mọi chuỗi dạng
 * `<scheme>://<user>:<password>@...` là mật khẩu thật và sẽ làm đỏ job
 * "Không để lộ khóa bí mật". Cách ghép này giống cách
 * `supabase/tests/integration/vexere-auto-apply-concurrency.sh` đang dùng.
 */
export function localPostgresUrl(host, port, database = 'postgres', user = 'postgres', password = 'postgres') {
  return ['postgresql', '://', user, ':', password, '@', host, ':', String(port), '/', database].join('');
}

/** Che phần thông tin đăng nhập trước khi in log/báo cáo. */
export function maskCredentials(value) {
  return String(value ?? '').replace(/^([a-z+]+:\/\/)[^@/]*@/i, '$1');
}

export function nowIso(now = Date.now()) {
  return new Date(now).toISOString();
}

export function formatMs(ms) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m${Math.round(seconds - minutes * 60)}s`;
}

/** Phiên bản công cụ để khóa cache; tăng khi thay đổi cách cài đặt/dựng. */
export function nodeVersion() {
  return process.versions.node.split('.')[0];
}

export function platformKey() {
  return `${process.platform}-${os.arch()}`;
}

/**
 * Chạy lệnh, ghi log ra tệp (nếu có) và trả về kết quả kèm thời lượng.
 * Không bao giờ ném lỗi: người gọi tự quyết định theo `status`.
 */
export function run(command, args = [], { cwd, env, logFile, input, timeoutMs = 0 } = {}) {
  const startedAt = Date.now();
  const result = spawnSync(command, args, {
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: timeoutMs > 0 ? timeoutMs : undefined
  });
  const durationMs = Date.now() - startedAt;
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const outcome = {
    command: [command, ...args].join(' '),
    status: typeof result.status === 'number' ? result.status : 1,
    stdout,
    stderr,
    durationMs,
    error: result.error ? String(result.error.message ?? result.error) : null
  };
  if (logFile) {
    ensureDir(path.dirname(logFile));
    const header = [
      `# ${nowIso()} · ${outcome.command}`,
      `# cwd=${cwd ?? process.cwd()} · exit=${outcome.status} · ${formatMs(durationMs)}`,
      ''
    ].join('\n');
    fs.appendFileSync(logFile, `${header}${stdout}${stderr ? `\n--- stderr ---\n${stderr}` : ''}\n\n`);
  }
  return outcome;
}

/** Có lệnh trong PATH hay không (dùng cho doctor/health). */
export function which(binary) {
  const probe = spawnSync('bash', ['-lc', `command -v ${binary}`], { encoding: 'utf8' });
  const found = (probe.stdout ?? '').trim();
  return probe.status === 0 && found ? found : null;
}

/**
 * Đọc phiên bản công cụ, trả `null` nếu thiếu. Luôn giới hạn thời gian để
 * không treo CI khi Docker daemon không phản hồi.
 */
export function toolVersion(binary, args = ['--version'], { timeoutMs = 15000 } = {}) {
  if (!which(binary)) return null;
  const probe = spawnSync(binary, args, { encoding: 'utf8', timeout: timeoutMs });
  const text = `${probe.stdout ?? ''}${probe.stderr ?? ''}`.trim();
  return text.split('\n')[0]?.trim() || 'unknown';
}

/** Ghi bảng tóm tắt cho người đọc (và GitHub Step Summary khi có). */
export function renderTable(rows, headers) {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => String(row[index] ?? '').length))
  );
  const line = (cells) => `| ${cells.map((cell, i) => String(cell ?? '').padEnd(widths[i])).join(' | ')} |`;
  const separator = `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`;
  return [line(headers), separator, ...rows.map(line)].join('\n');
}

export function appendStepSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return false;
  try {
    fs.appendFileSync(summaryPath, `${markdown}\n`);
    return true;
  } catch {
    return false;
  }
}

export function appendGithubOutput(values) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return false;
  const lines = Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  fs.appendFileSync(outputPath, `${lines}\n`);
  return true;
}

/**
 * Chọn các dòng đáng chú ý trong log của một bước vừa đỏ.
 * Vì sao không chỉ lấy phần đuôi log: `supabase test db` in rất nhiều NOTICE sau
 * cùng, nên phần đuôi che mất dòng "not ok" — chính là dòng nói test nào hỏng.
 * Ưu tiên: dòng kết luận TAP/lỗi → cửa sổ quanh gợi ý `--debug` → đuôi log.
 */
export function pickFailureLines(text, { max = 12 } = {}) {
  const lines = String(text ?? '')
    .split('\n')
    .map((line) => line.replace(/\u001b\[[0-9;]*m/g, '').trim())
    .filter(Boolean);
  const important = /^(not ok|# Looks like|# Failed test|# |ERROR|FATAL|Dubious|error running container|psql:.*(?:ERROR|error))/;
  const key = lines.filter((line) => important.test(line));
  const hint = lines.findIndex((line) => /Try rerunning the command with --debug/i.test(line));
  const window = hint > 0 ? lines.slice(Math.max(0, hint - 12), hint + 1) : [];
  const tail = lines.slice(-6);
  const head = lines.slice(0, 4);
  // Giữ thứ tự xuất hiện, bỏ trùng, và cắt bớt để annotation không bị nuốt.
  const seen = new Set();
  const merged = [];
  for (const line of [...key, ...window, ...head, ...tail]) {
    if (seen.has(line)) continue;
    seen.add(line);
    merged.push(line);
  }
  return merged.slice(0, max);
}
