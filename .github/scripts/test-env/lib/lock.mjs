// Khóa độc quyền theo từng môi trường.
//
// Mục tiêu: hai workflow/tiến trình không được cùng lúc cài dependency, khởi động
// lại Supabase hay reset dữ liệu của CÙNG một môi trường (làm hỏng/ghi đè lẫn nhau).
// Môi trường KHÁC nhau thì khóa khác nhau → vẫn chạy song song bình thường.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ensureDir, nowIso, readJson, rmrf, writeJsonAtomic } from './util.mjs';

export const DEFAULT_LOCK_TTL_MS = 45 * 60 * 1000;

export function lockPath(lockRoot, name) {
  if (!/^[a-z0-9][a-z0-9._-]{0,80}$/i.test(name)) throw new Error(`Tên khóa không hợp lệ: ${name}`);
  return path.join(lockRoot, `${name}.lock`);
}

function readMeta(dir) {
  return readJson(path.join(dir, 'owner.json'), null);
}

/** Khóa còn hiệu lực hay đã cũ (tiến trình giữ khóa bị chết giữa đường). */
export function isStale(meta, { ttlMs = DEFAULT_LOCK_TTL_MS, now = Date.now() } = {}) {
  if (!meta || typeof meta.timestamp !== 'number') return true;
  return now - meta.timestamp > ttlMs;
}

/**
 * Lấy khóa. Trả về `{ release, broke }`; `broke` = đã thu hồi khóa cũ của tiến trình chết.
 * Ném lỗi khi khóa đang bị một tiến trình còn sống giữ.
 */
export function acquireLock(lockRoot, name, { ttlMs = DEFAULT_LOCK_TTL_MS, now = Date.now(), pid = process.pid } = {}) {
  const dir = lockPath(lockRoot, name);
  ensureDir(lockRoot);
  const meta = { name, pid, host: os.hostname(), timestamp: now, createdAt: nowIso(now) };

  const tryCreate = () => {
    fs.mkdirSync(dir);
    writeJsonAtomic(path.join(dir, 'owner.json'), meta);
    return true;
  };

  let broke = false;
  try {
    tryCreate();
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const owner = readMeta(dir);
    if (!isStale(owner, { ttlMs, now })) {
      const ownerText = owner ? `pid ${owner.pid} @ ${owner.host} từ ${owner.createdAt}` : 'không rõ chủ';
      throw new Error(`Khóa "${name}" đang được giữ (${ownerText}). Không chạy song song trên cùng môi trường.`);
    }
    rmrf(dir);
    tryCreate();
    broke = true;
  }

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      rmrf(dir);
    } catch {
      /* ignore */
    }
  };

  return { name, dir, broke, release };
}

/** Chạy `fn` trong khóa; luôn nhả khóa kể cả khi lỗi. */
export async function withLock(lockRoot, name, fn, options = {}) {
  const lock = acquireLock(lockRoot, name, options);
  try {
    return await fn(lock);
  } finally {
    lock.release();
  }
}

export function lockStatus(lockRoot, name) {
  const dir = lockPath(lockRoot, name);
  if (!fs.existsSync(dir)) return { held: false };
  const owner = readMeta(dir);
  return { held: true, owner, stale: isStale(owner) };
}
