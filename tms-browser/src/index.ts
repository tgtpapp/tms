// Chế độ dòng lệnh (không có giao diện). Mặc định từ chối mọi yêu cầu phiên vì không có người dùng để chấp thuận.
// Ứng dụng Desktop là cách vận hành chính; dùng chế độ này để kiểm tra kỹ thuật.
import path from 'node:path';
import { startRuntime } from './runtime.js';

async function main(): Promise<void> {
  const dataDir = process.env.TMS_BROWSER_DATA_DIR ?? path.join(process.cwd(), 'data');
  const handle = await startRuntime({
    dataDir,
    consent: async () => false,
    chromiumPath: process.env.TMS_CHROMIUM_PATH || undefined,
    headless: process.env.TMS_HEADLESS !== '0',
  });
  process.stdout.write(`TMS Browser (dòng lệnh) đang chạy tại 127.0.0.1:${handle.config.port}\n`);
  const shutdown = async () => {
    await handle.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err: Error) => {
  process.stderr.write(`Không khởi động được TMS Browser: ${err.message}\n`);
  process.exit(1);
});
