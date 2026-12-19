// Điểm vào của TMS Local Agent. Cấu hình qua biến môi trường (không ghi secret trong mã nguồn).
import path from 'node:path';
import fs from 'node:fs';
import { LocalAgent, AGENT_VERSION } from './agent.js';
import { launchTenantBrowser } from './browser.js';
import type { DeviceRecord } from './security.js';

export interface AgentConfig {
  port: number;
  allowedOrigins: string[];
  devicesFile: string;
  profileRoot: string;
  chromiumPath?: string;
  headless: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
  const origins = (env.TMS_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (origins.length === 0) throw new Error('Thiếu TMS_ALLOWED_ORIGINS (ví dụ https://thinhphat.pages.dev).');
  for (const o of origins) {
    const u = new URL(o);
    if (u.protocol !== 'https:' && u.hostname !== 'localhost') throw new Error(`Origin phải dùng https: ${o}`);
  }
  const dataDir = env.TMS_BROWSER_DATA_DIR ?? path.join(process.cwd(), 'data');
  return {
    port: Number(env.TMS_AGENT_PORT ?? 47821),
    allowedOrigins: origins,
    devicesFile: env.TMS_DEVICES_FILE ?? path.join(dataDir, 'devices.json'),
    profileRoot: env.TMS_PROFILE_ROOT ?? path.join(dataDir, 'profiles'),
    chromiumPath: env.TMS_CHROMIUM_PATH || undefined,
    headless: env.TMS_HEADLESS !== '0',
  };
}

export function loadDevices(file: string): DeviceRecord[] {
  if (!fs.existsSync(file)) return [];
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  if (!Array.isArray(parsed)) throw new Error('devices.json phải là một mảng.');
  return parsed as DeviceRecord[];
}

export async function main(): Promise<void> {
  const cfg = loadConfig();
  const log = (event: string, data?: unknown) => {
    // Nhật ký một dòng JSON, không chứa cookie/token/mật khẩu (đã che ở các điểm ghi).
    process.stdout.write(JSON.stringify({ t: new Date().toISOString(), event, data }) + '\n');
  };
  const agent = new LocalAgent({
    devices: loadDevices(cfg.devicesFile),
    allowedOrigins: cfg.allowedOrigins,
    log,
    createBrowser: (tenantId, onCrash) =>
      launchTenantBrowser(tenantId, onCrash, {
        profileRoot: cfg.profileRoot,
        executablePath: cfg.chromiumPath,
        headless: cfg.headless,
        log,
      }),
  });
  await agent.listen(cfg.port);
  log('agent.started', { version: AGENT_VERSION, port: cfg.port, host: '127.0.0.1' });
  const shutdown = async () => {
    await agent.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  main().catch((err: Error) => {
    process.stderr.write(`Không khởi động được TMS Local Agent: ${err.message}\n`);
    process.exit(1);
  });
}
