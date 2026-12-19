// Khởi động agent: đọc cấu hình máy, mở API localhost, nối trình duyệt và nhật ký.
// Được dùng bởi ứng dụng Desktop (Electron) và bởi chế độ dòng lệnh.
import path from 'node:path';
import { LocalAgent } from './agent.js';
import { launchTenantBrowser } from './browser.js';
import { ConsentGate, type ConsentProvider } from './session.js';
import { createFileLogger, type FileLogger } from './logger.js';
import { loadMachineConfig, type MachineConfig, DEFAULT_PORT } from './config.js';

export interface RuntimeOptions {
  dataDir: string;
  consent: ConsentProvider;
  chromiumPath?: string;
  headless?: boolean;
  config?: MachineConfig; // nếu không truyền, đọc từ dataDir/config.json
  baseUrl?: string; // chỉ kiểm thử
}

export interface RuntimeHandle {
  agent: LocalAgent;
  logger: FileLogger;
  config: MachineConfig;
  stop(): Promise<void>;
}

export async function startRuntime(opts: RuntimeOptions): Promise<RuntimeHandle> {
  const logger = createFileLogger(path.join(opts.dataDir, 'logs', 'tms-browser.log'));
  const config = opts.config ?? loadMachineConfig(opts.dataDir);
  if (!config) throw new Error('Chưa cấu hình nhà xe cho TMS Browser.');
  const agent = new LocalAgent({
    config: { tenantId: config.tenantId, allowedOrigins: config.allowedOrigins },
    consent: new ConsentGate(opts.consent),
    log: logger.log,
    createBrowser: (tenantId, onCrash) =>
      launchTenantBrowser(tenantId, onCrash, {
        profileRoot: path.join(opts.dataDir, 'profiles'),
        executablePath: opts.chromiumPath,
        headless: opts.headless ?? true,
        baseUrl: opts.baseUrl,
        log: logger.log,
      }),
  });
  await agent.listen(config.port ?? DEFAULT_PORT);
  logger.log('agent.started', { version: 'ok', port: config.port, tenantId: config.tenantId });
  return {
    agent,
    logger,
    config,
    stop: () => agent.stop(),
  };
}
