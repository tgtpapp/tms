import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';

// Kiểm thử thật cho smoke test Preview: dựng HTTP server cục bộ rồi chạy chính
// script mà hai job Preview trong ci.yml gọi. Không phụ thuộc mạng/Cloudflare.
const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, '../verify-pages-preview.sh');

function serve(body, { status = 200 } = {}) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(body);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

// Phải chạy BẤT ĐỒNG BỘ: execFileSync sẽ chặn event loop nên HTTP server trong
// chính tiến trình này không trả lời được (curl treo tới hết thời gian chờ).
function run(url, marker, label = 'Preview test') {
  return new Promise((resolve) => {
    execFile(
      'bash',
      [script, url, marker, label],
      { encoding: 'utf8', env: { ...process.env, PREVIEW_ATTEMPTS: '2', PREVIEW_DELAY: '0' }, timeout: 30_000 },
      (error, stdout, stderr) => {
        const status = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
        resolve({ status, stdout: `${stdout}${stderr}` });
      }
    );
  });
}

test('Preview đúng trang → đạt', async () => {
  const { server, url } = await serve('<html><head><title>TMS · Preview</title></head><body><div id="root"></div></body></html>');
  try {
    const result = await run(url, '<title>TMS · Preview</title>');
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Preview test OK/);
  } finally {
    server.close();
  }
});

test('Preview trả 200 nhưng sai trang → THẤT BẠI (không cho xét Production)', async () => {
  const { server, url } = await serve('<html><title>Trang lạ</title></html>');
  try {
    const result = await run(url, '<title>TMS · Preview</title>');
    assert.equal(result.status, 1);
    assert.match(result.stdout, /không chứa dấu nhận dạng/);
  } finally {
    server.close();
  }
});

test('Preview trả 404 → THẤT BẠI', async () => {
  const { server, url } = await serve('<html>not found</html>', { status: 404 });
  try {
    const result = await run(url, '<title>TMS · Preview</title>');
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Không truy cập được/);
  } finally {
    server.close();
  }
});

test('Preview bị Cloudflare Access bảo vệ → bỏ qua kiểm tra HTML, không đánh đỏ', async () => {
  const { server, url } = await serve('<html><title>Cloudflare Access</title><body>Zero Trust</body></html>');
  try {
    const result = await run(url, '<title>TMS · Preview</title>');
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Cloudflare Access/);
  } finally {
    server.close();
  }
});

test('Thiếu tham số → mã thoát 2 (không im lặng đạt)', async () => {
  const result = await run('', '<title>x</title>');
  assert.equal(result.status, 2);
});

test('ci.yml: cả hai job Preview đều smoke test qua script dùng chung', () => {
  const ci = fs.readFileSync(path.resolve(here, '../../workflows/ci.yml'), 'utf8');
  const calls = ci.match(/verify-pages-preview\.sh/g) ?? [];
  assert.equal(calls.length, 2, 'phải có đúng 2 lời gọi (nhà xe + Super Admin)');
  assert.match(ci, /Smoke test Preview nhà xe/);
  assert.match(ci, /Smoke test Preview Super Admin/);
  // Không được quay lại kiểu mỗi job tự viết vòng lặp curl riêng.
  assert.doesNotMatch(ci, /status="\$\(curl -sS -L -o \/tmp\/admin-preview\.html/);
});
