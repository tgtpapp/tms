// Cấu hình máy: nhà xe (tenant), origin TMS được phép, cổng agent. Lưu trong thư mục dữ liệu ứng dụng.
// Không chứa secret. Khi đổi cấu hình, ứng dụng cần khởi động lại.
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_PORT = 47821;
export const DEFAULT_TMS_ORIGIN = 'https://thinhphat.pages.dev';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MachineConfig {
  tenantId: string;
  allowedOrigins: string[];
  port: number;
}

export function validateConfig(c: MachineConfig): MachineConfig {
  if (!UUID_RE.test(c.tenantId)) throw new Error('Mã nhà xe không hợp lệ.');
  if (c.allowedOrigins.length === 0) throw new Error('Cần ít nhất một địa chỉ TMS được phép.');
  for (const o of c.allowedOrigins) {
    const u = new URL(o);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error(`Địa chỉ TMS phải dùng https: ${o}`);
    if (u.pathname !== '/' || u.search || u.hash) throw new Error(`Địa chỉ TMS chỉ gồm origin: ${o}`);
  }
  if (!Number.isInteger(c.port) || c.port < 1024 || c.port > 65535) throw new Error('Cổng không hợp lệ.');
  return { ...c, tenantId: c.tenantId.toLowerCase(), allowedOrigins: [...new Set(c.allowedOrigins)] };
}

export function configFilePath(dataDir: string): string {
  return path.join(dataDir, 'config.json');
}

export function loadMachineConfig(dataDir: string): MachineConfig | null {
  const file = configFilePath(dataDir);
  if (!fs.existsSync(file)) return null;
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<MachineConfig>;
  return validateConfig({
    tenantId: String(raw.tenantId ?? ''),
    allowedOrigins: Array.isArray(raw.allowedOrigins) ? raw.allowedOrigins.map(String) : [DEFAULT_TMS_ORIGIN],
    port: Number(raw.port ?? DEFAULT_PORT),
  });
}

export function saveMachineConfig(dataDir: string, c: MachineConfig): MachineConfig {
  const valid = validateConfig(c);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(configFilePath(dataDir), JSON.stringify(valid, null, 2), { mode: 0o600 });
  return valid;
}
