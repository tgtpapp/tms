import { test } from 'node:test';
import assert from 'node:assert/strict';

// Node test không có localStorage/document: getExperienceMode phải trả mặc định qua nhánh catch.
// setExperienceMode/initExperienceMode cần DOM nên chỉ kiểm tra mặc định ở đây.
const { getExperienceMode, initExperienceMode } = await import('../../src/lib/experience.ts');

test('experience: Premium Enterprise là mặc định khi chưa có lựa chọn', () => {
  assert.equal(getExperienceMode(), 'premium');
});

/** Dựng localStorage/document giả (theo mẫu iconPack.test.ts) rồi khôi phục nguyên trạng. */
function withFakeStorage(initial: Record<string, string>, run: (values: Map<string, string>, dataset: Record<string, string>) => void) {
  const originalGlobals = new Map<string, PropertyDescriptor | undefined>();
  for (const key of ['localStorage', 'document']) {
    originalGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  const values = new Map<string, string>(Object.entries(initial));
  const dataset: Record<string, string> = {};
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { documentElement: { dataset } },
  });
  try {
    run(values, dataset);
  } finally {
    for (const [key, descriptor] of originalGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test('experience: lựa chọn Classic đã lưu từ bản cũ không bị mặc định Premium ghi đè', () => {
  // Thiết bị đã chủ động chọn Classic trước khi có dấu 'tms.premium-default-v1':
  // lần đầu chạy bản Premium mặc định phải tôn trọng Classic, chỉ bổ sung dấu flag.
  withFakeStorage({ 'tms.experience-mode': 'classic' }, (values, dataset) => {
    initExperienceMode();
    assert.equal(values.get('tms.experience-mode'), 'classic');
    assert.equal(values.get('tms.premium-default-v1'), '1');
    assert.equal(dataset.experience, 'classic');
    assert.equal(getExperienceMode(), 'classic');
  });
});

test('experience: thiết bị chưa từng chọn thì sang Premium mặc định và đánh dấu flag', () => {
  withFakeStorage({}, (values, dataset) => {
    initExperienceMode();
    assert.equal(values.get('tms.experience-mode'), 'premium');
    assert.equal(values.get('tms.premium-default-v1'), '1');
    assert.equal(dataset.experience, 'premium');
  });
});

test('experience: giá trị lưu không hợp lệ rơi về Premium thay vì giữ nguyên', () => {
  withFakeStorage({ 'tms.experience-mode': 'xac-thuc-la' }, (values, dataset) => {
    initExperienceMode();
    assert.equal(values.get('tms.experience-mode'), 'premium');
    assert.equal(dataset.experience, 'premium');
    assert.equal(getExperienceMode(), 'premium');
  });
});
