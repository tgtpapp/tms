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
      // Windows không cho rename đè lên tệp đích đã tồn tại. Xóa bản cũ nhất
      // trước, rồi dịch chuyển từ cũ → mới để luôn giữ đúng số bản sao.
      for (let i = keep; i >= 1; i--) {
        const from = i === 1 ? file : `${file}.${i - 1}`;
        const to = `${file}.${i}`;
        if (fs.existsSync(from)) {
          if (fs.existsSync(to)) fs.unlinkSync(to);
          fs.renameSync(from, to);
        }
      }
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
