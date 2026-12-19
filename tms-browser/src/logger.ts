// Nhật ký hoạt động + chẩn đoán: ghi JSON theo dòng vào file có xoay vòng, giữ bộ đệm gần nhất để hiển thị trong UI.
// Mọi dữ liệu đi qua redactForLog trước khi ghi (không có cookie, token, mật khẩu).
import fs from 'node:fs';
import path from 'node:path';
import { redactForLog } from './security.js';

export interface LogEntry {
  t: string;
  event: string;
  data?: unknown;
}

export interface FileLogger {
  log(event: string, data?: unknown): void;
  recent(limit?: number): LogEntry[];
  filePath: string;
}

export function createFileLogger(file: string, opts: { maxBytes?: number; keep?: number; buffer?: number } = {}): FileLogger {
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
  const keep = opts.keep ?? 3;
  const bufferSize = opts.buffer ?? 500;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const ring: LogEntry[] = [];

  function rotateIfNeeded(): void {
    try {
      if (!fs.existsSync(file) || fs.statSync(file).size < maxBytes) return;
      for (let i = keep - 1; i >= 1; i--) {
        const from = `${file}.${i}`;
        if (fs.existsSync(from)) fs.renameSync(from, `${file}.${i + 1}`);
      }
      fs.renameSync(file, `${file}.1`);
    } catch {
      // Xoay vòng lỗi không được làm hỏng agent.
    }
  }

  return {
    filePath: file,
    log(event, data) {
      const entry: LogEntry = { t: new Date().toISOString(), event, data: redactForLog(data) };
      ring.push(entry);
      if (ring.length > bufferSize) ring.shift();
      try {
        rotateIfNeeded();
        fs.appendFileSync(file, JSON.stringify(entry) + '\n', { mode: 0o600 });
      } catch {
        // Không ghi được file thì vẫn giữ trong bộ đệm.
      }
    },
    recent(limit = 200) {
      return ring.slice(-limit);
    },
  };
}
