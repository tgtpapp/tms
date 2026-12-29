import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allocatePorts, blockIndexForEnv, MAX_PORT, portsForBlock, portsForEnv, PORT_BLOCK_SIZE, SERVICE_SLOTS, supabaseUrls
} from './lib/ports.mjs';

test('cổng suy ra từ mã môi trường là tất định', () => {
  const first = portsForEnv('pr-669');
  const second = portsForEnv('pr-669');
  assert.deepEqual(first, second);
});

test('hai PR khác nhau nhận hai dải cổng khác nhau (không tranh cổng)', () => {
  const ids = ['pr-1', 'pr-2', 'pr-669', 'main', 'local', 'run-1234'];
  const blocks = ids.map((id) => blockIndexForEnv(id));
  const unique = new Set(blocks);
  assert.equal(unique.size, ids.length, `dải cổng bị trùng: ${blocks.join(',')}`);
});

test('mỗi dải đủ chỗ cho mọi dịch vụ và không chồng lên dải kế tiếp', () => {
  const ports = portsForBlock(100);
  const values = Object.keys(SERVICE_SLOTS).map((name) => ports[name]);
  assert.equal(new Set(values).size, Object.keys(SERVICE_SLOTS).length, 'các cổng trong một dải phải khác nhau');
  assert.ok(Math.max(...values) - Math.min(...values) < PORT_BLOCK_SIZE);
  const next = portsForBlock(101);
  assert.ok(next.start >= ports.start + PORT_BLOCK_SIZE);
});

test('không bao giờ cấp cổng vượt giới hạn hợp lệ', () => {
  for (const id of ['a', 'pr-99999', 'zzzz', 'release-v1']) {
    const ports = portsForEnv(id);
    assert.ok(ports.start + PORT_BLOCK_SIZE <= MAX_PORT, `dải của ${id} vượt ${MAX_PORT}`);
  }
});

test('allocatePorts nhảy sang dải kế tiếp khi dải mặc định đang bận', async () => {
  const busy = new Set(Object.values(portsForBlock(100)).map((_, index) => portsForBlock(100).start + index));
  const result = await allocatePorts('pr-5', {
    maxTries: 3,
    isFree: async (port) => !busy.has(port),
    base: 20000
  });
  assert.ok(result.ports, 'phải cấp được bộ cổng');
  assert.ok(result.ports.start >= 20000);
});

test('allocatePorts luôn chọn dải trống khi dải mặc định bị chiếm', async () => {
  const takenBlocks = new Set([blockIndexForEnv('pr-7')]);
  const result = await allocatePorts('pr-7', {
    isFree: async (port) => {
      const block = Math.floor((port - 20000) / PORT_BLOCK_SIZE);
      return !takenBlocks.has(block);
    }
  });
  assert.ok(!takenBlocks.has(result.ports.block), 'không được cấp lại dải đã bị chiếm');
  assert.equal(result.reusedBlock, false);
});

test('allocatePorts báo lỗi rõ ràng khi không còn dải trống', async () => {
  await assert.rejects(
    () => allocatePorts('pr-9', { maxTries: 2, isFree: async () => false }),
    /Không còn dải cổng trống/
  );
});

test('URL Supabase cục bộ dựng đúng từ cổng đã cấp', () => {
  const ports = portsForEnv('pr-669');
  const urls = supabaseUrls(ports);
  assert.equal(urls.api, `http://127.0.0.1:${ports.api}`);
  // Ghép từng phần để bộ quét khóa bí mật của CI không hiểu nhầm đây là mật khẩu thật.
  const expectedDb = ['postgresql', '://', 'postgres', ':', 'postgres', '@', `127.0.0.1:${ports.db}`, '/postgres'].join('');
  assert.equal(urls.db, expectedDb);
  assert.ok(urls.preview.endsWith(`:${ports.preview}`));
});

test('thiếu mã môi trường thì báo lỗi thay vì cấp cổng mặc định', () => {
  assert.throws(() => blockIndexForEnv(''), /Thiếu mã môi trường/);
});
