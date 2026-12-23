// Khởi chạy Chromium đóng gói cùng ứng dụng (không dùng Chrome người dùng tự cài).
// Mỗi nhà xe (tenant) có một hồ sơ trình duyệt riêng: cookie VeXeRe không bao giờ dùng chung giữa các tenant.
import path from 'node:path';
import fs from 'node:fs';
import { chromium, type BrowserContext } from 'playwright-core';
import { AgentError, ERROR_CODES } from './errors.js';
import { VexereAdapter, VEXERE_URL, type AdapterOptions, type DiagnosticReport, type ReadResult } from './vexereAdapter.js';
import type { BrowserHandle } from './agent.js';
import type { YMD } from './dates.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BrowserLaunchOptions {
  profileRoot: string;
  executablePath?: string;
  headless?: boolean;
  baseUrl?: string;
  adapter?: AdapterOptions;
  log?: (event: string, data?: unknown) => void;
}

export function profileDirFor(profileRoot: string, tenantId: string): string {
  if (!UUID_RE.test(tenantId)) throw new AgentError(ERROR_CODES.BAD_REQUEST, 'Mã nhà xe không hợp lệ.');
  return path.join(profileRoot, tenantId.toLowerCase());
}

export async function launchTenantBrowser(
  tenantId: string,
  onCrash: () => void,
  opts: BrowserLaunchOptions,
): Promise<BrowserHandle> {
  const userDataDir = profileDirFor(opts.profileRoot, tenantId);
  fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
  let context: BrowserContext;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      executablePath: opts.executablePath,
      headless: opts.headless ?? true,
      args: ['--no-first-run', '--no-default-browser-check', '--disable-features=Translate'],
      viewport: { width: 1366, height: 900 },
      acceptDownloads: false,
    });
  } catch (err) {
    opts.log?.('browser.launch_failed', { tenantId, message: String((err as Error).message).slice(0, 200) });
    throw new AgentError(ERROR_CODES.BROWSER_NOT_READY);
  }
  context.on('close', onCrash);
  const adapter = new VexereAdapter(context, tenantId, {
    ...opts.adapter,
    baseUrl: opts.baseUrl ?? VEXERE_URL,
    log: (m) => opts.log?.('vexere', { tenantId, m }),
  });
  return {
    readCalendar: (t: string, d: YMD): Promise<ReadResult> => adapter.readCalendar(t, d),
    async openVexere() {
      const page = await adapter.openOrFocus();
      return { url: new URL(page.url()).origin + new URL(page.url()).pathname };
    },
    diagnose: (): Promise<DiagnosticReport> => adapter.diagnose(),
    async close() {
      await context.close().catch(() => undefined);
    },
  };
}
