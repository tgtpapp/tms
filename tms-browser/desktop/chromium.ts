// Tìm Chromium đi kèm bản cài (thư mục browsers trong resources). Không dùng Chrome do người dùng cài.
import fs from 'node:fs';
import path from 'node:path';

// Duyệt tối đa 4 cấp thư mục để tìm chrome.exe (Windows) hoặc chrome (Linux/macOS) của Playwright.
export function findBundledChromium(resourcesDir: string | undefined): string | undefined {
  if (!resourcesDir) return undefined;
  const root = path.join(resourcesDir, 'browsers');
  if (!fs.existsSync(root)) return undefined;
  const exe = process.platform === 'win32' ? 'chrome.exe' : 'chrome';
  const queue: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
  while (queue.length > 0) {
    const { dir, depth } = queue.shift()!;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name === exe) return full;
      if (entry.isDirectory() && depth < 4) queue.push({ dir: full, depth: depth + 1 });
    }
  }
  return undefined;
}
