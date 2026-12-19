// Sao chép HTML/CSS của giao diện vào dist/ (tsc chỉ biên dịch .ts).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'desktop', 'renderer');
const dst = path.join(root, 'dist', 'desktop', 'renderer');
fs.mkdirSync(dst, { recursive: true });
for (const f of ['index.html', 'style.css']) fs.copyFileSync(path.join(src, f), path.join(dst, f));
console.log('renderer copied');
