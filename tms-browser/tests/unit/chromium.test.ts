import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findBundledChromium } from '../../desktop/chromium.js';

test('tìm chrome đi kèm trong thư mục browsers, không dùng Chrome do người dùng cài', () => {
  const res = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-res-'));
  const exe = process.platform === 'win32' ? 'chrome.exe' : 'chrome';
  const dir = path.join(res, 'browsers', 'chromium-1155', 'chrome-linux');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, exe), '');
  assert.equal(findBundledChromium(res), path.join(dir, exe));
  assert.equal(findBundledChromium(path.join(res, 'khong-co')), undefined);
  assert.equal(findBundledChromium(undefined), undefined);
  fs.rmSync(res, { recursive: true, force: true });
});
