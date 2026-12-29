// Cấp cổng cách ly cho từng môi trường kiểm thử.
//
// Vì sao cần: hai PR (hoặc hai workflow) chạy trên cùng một máy sẽ tranh cổng
// 54321/54322 và ghi đè dữ liệu của nhau. Cổng được suy ra từ mã môi trường
// (PR number, ref) nên lần chạy sau của cùng PR luôn nhận đúng dải cổng cũ.
import crypto from 'node:crypto';
import net from 'node:net';
import { localPostgresUrl } from './util.mjs';

/** Số cổng dành cho một môi trường; phải đủ cho mọi dịch vụ bên dưới. */
export const PORT_BLOCK_SIZE = 10;
export const DEFAULT_PORT_BASE = 20000;
export const MAX_PORT = 65000;

/** Vị trí cổng trong một dải (offset cố định, không phụ thuộc thứ tự khai báo). */
export const SERVICE_SLOTS = Object.freeze({
  api: 0,
  db: 1,
  studio: 2,
  pooler: 3,
  localSmtp: 4,
  analytics: 5,
  edgeInspector: 6,
  preview: 7,
  adminPreview: 8
});

/** Băm mã môi trường thành chỉ số dải ổn định trong khoảng [0, maxBlocks). */
export function blockIndexForEnv(envId, { base = DEFAULT_PORT_BASE, maxBlocks = 900 } = {}) {
  if (!envId) throw new Error('Thiếu mã môi trường (env id) để cấp cổng.');
  const digest = crypto.createHash('sha256').update(String(envId)).digest();
  const value = digest.readUInt32BE(0);
  const block = value % maxBlocks;
  // Không vượt quá cổng hợp lệ khi cộng thêm kích thước dải.
  const maxAllowed = Math.floor((MAX_PORT - base - PORT_BLOCK_SIZE) / PORT_BLOCK_SIZE);
  return Math.min(block, maxAllowed);
}

/** Bộ cổng của một dải. */
export function portsForBlock(block, { base = DEFAULT_PORT_BASE } = {}) {
  const start = base + block * PORT_BLOCK_SIZE;
  const ports = {};
  for (const [name, slot] of Object.entries(SERVICE_SLOTS)) ports[name] = start + slot;
  return { ...ports, block, start };
}

/** Bộ cổng suy ra từ mã môi trường (chưa kiểm tra trống). */
export function portsForEnv(envId, options = {}) {
  return portsForBlock(blockIndexForEnv(envId, options), options);
}

/**
 * Chọn dải cổng trống kế tiếp một cách tất định.
 * `isFree` được truyền vào để kiểm thử thuần (không mở socket thật).
 */
export async function allocatePorts(envId, { isFree, maxTries = 50, ...options } = {}) {
  const startBlock = blockIndexForEnv(envId, options);
  const probe = isFree ?? isPortFree;
  const attempts = [];
  for (let i = 0; i < maxTries; i += 1) {
    const block = startBlock + i;
    if ((options.base ?? DEFAULT_PORT_BASE) + block * PORT_BLOCK_SIZE + PORT_BLOCK_SIZE > MAX_PORT) break;
    const ports = portsForBlock(block, options);
    const values = Object.values(SERVICE_SLOTS).map((slot) => ports.start + slot);
    const busy = [];
    for (const value of values) {
      // eslint-disable-next-line no-await-in-loop
      if (!(await probe(value))) busy.push(value);
    }
    attempts.push({ block, busy });
    if (busy.length === 0) return { ports, attempts, reusedBlock: i === 0 };
  }
  const busyHint = attempts.flatMap((attempt) => attempt.busy).slice(0, 8).join(', ');
  throw new Error(
    `Không còn dải cổng trống cho môi trường "${envId}" sau ${attempts.length} lần thử` +
      (busyHint ? ` (đang bận: ${busyHint})` : '')
  );
}

/** Kiểm tra cổng TCP đang trống trên máy hiện tại. */
export function isPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer();
    const finish = (free) => {
      server.removeAllListeners();
      try {
        server.close();
      } catch {
        /* ignore */
      }
      resolve(free);
    };
    server.once('error', () => finish(false));
    server.once('listening', () => finish(true));
    server.listen({ port, host, exclusive: true });
  });
}

/** URL cơ sở của Supabase local cho một bộ cổng. */
export function supabaseUrls(ports, host = '127.0.0.1') {
  return {
    api: `http://${host}:${ports.api}`,
    db: localPostgresUrl(host, ports.db),
    studio: `http://${host}:${ports.studio}`,
    localSmtp: `http://${host}:${ports.localSmtp}`,
    preview: `http://${host}:${ports.preview}`,
    adminPreview: `http://${host}:${ports.adminPreview}`
  };
}
