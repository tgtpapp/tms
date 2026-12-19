// Ghép nối thiết bị: tạo deviceId + secret cho một nhà xe. Secret chỉ in MỘT LẦN, không ghi log.
// Dùng: node dist/src/pair.js <tenantId> <tênMáy> [--revoke <deviceId>]
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { newSecret, type DeviceRecord } from './security.js';
import { loadConfig, loadDevices } from './index.js';

function main(): void {
  const args = process.argv.slice(2);
  const cfg = loadConfig();
  const devices = loadDevices(cfg.devicesFile);
  const revokeIdx = args.indexOf('--revoke');
  if (revokeIdx >= 0) {
    const id = args[revokeIdx + 1];
    const d = devices.find((x) => x.deviceId === id);
    if (!d) throw new Error('Không tìm thấy thiết bị.');
    d.revoked = true;
    write(cfg.devicesFile, devices);
    process.stdout.write(`Đã thu hồi thiết bị ${id}.\n`);
    return;
  }
  const tenantId = args[0];
  if (!tenantId || !/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error('Cần mã nhà xe (UUID).');
  const record: DeviceRecord = { deviceId: randomUUID(), tenantId: tenantId.toLowerCase(), secret: newSecret(), revoked: false };
  devices.push(record);
  write(cfg.devicesFile, devices);
  process.stdout.write(`deviceId: ${record.deviceId}\nsecret (chỉ hiển thị một lần): ${record.secret}\n`);
}

function write(file: string, devices: DeviceRecord[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(devices, null, 2), { mode: 0o600 });
}

try {
  main();
} catch (err) {
  process.stderr.write(`${(err as Error).message}\n`);
  process.exit(1);
}
