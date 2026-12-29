// Xác minh cây dependency đã cài — MỘT cách duy nhất cho CLI và action dùng chung.
//
// Vì sao phải chặt: `web/node_modules` được khôi phục từ cache. Nếu chỉ kiểm tra
// "thư mục có tồn tại" thì cache bị cắt cụt (hoặc marker bị sửa) vẫn được coi là
// hợp lệ → test chạy trên cây dependency hỏng và có thể báo xanh giả. Vì vậy mọi
// quyết định "dùng lại" phải qua đúng 4 bước dưới đây, giống nhau ở mọi đường:
//   1. thư mục tồn tại
//   2. marker `.tms-node-modules-key` khớp khóa dấu vân tay mong đợi
//   3. có `node_modules/.package-lock.json` (npm đã ghi cây thật)
//   4. `npm ls --depth=0` không báo thiếu/hỏng gói
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const NODE_MODULES_MARKER = '.tms-node-modules-key';

export function nodeModulesDir(repoRoot) {
  return path.join(repoRoot, 'web/node_modules');
}

export function markerPath(repoRoot) {
  return path.join(nodeModulesDir(repoRoot), NODE_MODULES_MARKER);
}

/** Khóa đã cài thật sự (null nếu chưa có marker). */
export function readMarker(repoRoot) {
  try {
    return fs.readFileSync(markerPath(repoRoot), 'utf8').trim();
  } catch {
    return null;
  }
}

export function writeMarker(repoRoot, key) {
  try {
    fs.mkdirSync(nodeModulesDir(repoRoot), { recursive: true });
    fs.writeFileSync(markerPath(repoRoot), `${key}\n`);
    return true;
  } catch {
    // Không chặn bootstrap nếu không ghi được marker (ví dụ quyền hạn lạ).
    return false;
  }
}

/**
 * @returns {{ ok: boolean, reason: string }}
 * `npmCheck` được phép thay để kiểm thử đơn vị không cần npm thật.
 */
export function verifyInstalledTree({ repoRoot, expectedKey, npmCheck } = {}) {
  const dir = nodeModulesDir(repoRoot);
  if (!fs.existsSync(dir)) return { ok: false, reason: 'chưa cài (không có web/node_modules)' };

  const marker = readMarker(repoRoot);
  if (!marker) return { ok: false, reason: `thiếu marker ${NODE_MODULES_MARKER} (cache khôi phục không trọn)` };
  if (expectedKey && marker !== String(expectedKey).trim()) {
    return { ok: false, reason: `marker lệch khóa (${marker.slice(0, 12)}… ≠ ${String(expectedKey).slice(0, 12)}…)` };
  }
  if (!fs.existsSync(path.join(dir, '.package-lock.json'))) {
    return { ok: false, reason: 'thiếu node_modules/.package-lock.json (cây cài bị cắt cụt)' };
  }

  const check = npmCheck ?? defaultNpmCheck;
  try {
    check(repoRoot);
  } catch (error) {
    // Phân biệt "không có npm" với "cây thiếu gói": cùng là đỏ, nhưng người đọc log
    // cần biết sửa cái nào.
    if (error?.code === 'ENOENT') return { ok: false, reason: 'không tìm thấy npm trong PATH' };
    return { ok: false, reason: `npm ls --depth=0 lỗi (thiếu/hỏng gói): ${String(error?.message ?? error).split('\n')[0].slice(0, 160)}` };
  }
  return { ok: true, reason: 'ok' };
}

function defaultNpmCheck(repoRoot) {
  execFileSync('npm', ['ls', '--depth=0', '--silent'], {
    cwd: path.join(repoRoot, 'web'),
    stdio: 'ignore',
    timeout: 120_000
  });
}

/** Xoá cây dependency hỏng để `npm ci` dựng lại từ đầu (không bao giờ tin cache mù). */
export function discardInstalledTree(repoRoot) {
  fs.rmSync(nodeModulesDir(repoRoot), { recursive: true, force: true });
}
