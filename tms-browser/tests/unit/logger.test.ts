import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFileLogger } from '../../src/logger.js';

test('nhật ký ghi JSON, che cookie/token, và xoay vòng khi vượt dung lượng', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-log-'));
  const file = path.join(dir, 'logs', 'app.log');
  const log = createFileLogger(file, { maxBytes: 300, keep: 2, buffer: 5 });
  log.log('login', { cookie: 'SECRET-COOKIE', tenantId: 'x' });
  const first = fs.readFileSync(file, 'utf8');
  assert.ok(!first.includes('SECRET-COOKIE'), 'cookie không được có trong log');
  assert.ok(first.includes('[đã ẩn]'));
  for (let i = 0; i < 20; i++) log.log('tick', { i, pad: 'x'.repeat(40) });
  assert.ok(fs.existsSync(`${file}.1`), 'phải có file xoay vòng .1');
  assert.ok(log.recent(100).length <= 5, 'bộ đệm bị giới hạn');
  fs.rmSync(dir, { recursive: true, force: true });
});
