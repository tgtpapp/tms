// Kiểm thử hợp đồng của watcher: chỉ theo dõi DOM và gửi fingerprint; không đụng clipboard/phím Ctrl.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../auto-watch.js', import.meta.url), 'utf8');
assert.match(source, /new MutationObserver\\(schedule\\)/);
assert.match(source, /chrome\\.runtime\\.sendMessage\\(\\{ type: 'tms-vexere-auto-change', signature \\}\\)/);
assert.match(source, /2000/);
assert.doesNotMatch(source, /navigator\\.clipboard|document\\.execCommand|keyCode|keydown|keyup|Ctrl\\+A|Ctrl\\+C|Ctrl\\+V/i);
console.log('Đạt: watcher tự động độc lập, không truy cập clipboard hoặc phím Ctrl.');
