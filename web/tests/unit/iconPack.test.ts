import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ICON_PACKS, ICON_PACK_CHANGED_EVENT, getIconPack, resetIconPack, setIconPack, type IconPackChangeDetail } from '../../src/lib/iconPack.ts';

test('icon pack: lưu riêng theo user, áp dụng ngay và phát sự kiện khi chọn/khôi phục', () => {
  const originalGlobals = new Map<string, PropertyDescriptor | undefined>();
  for (const key of ['localStorage', 'document', 'window']) {
    originalGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }

  const values = new Map<string, string>();
  const attributes = new Map<string, string>();
  const localStorageMock = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  const windowMock = new EventTarget();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: localStorageMock });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { documentElement: { setAttribute: (key: string, value: string) => attributes.set(key, value) } },
  });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: windowMock });

  try {
    const changes: IconPackChangeDetail[] = [];
    windowMock.addEventListener(ICON_PACK_CHANGED_EVENT, (event) => {
      changes.push((event as CustomEvent<IconPackChangeDetail>).detail);
    });

    setIconPack('user-a', 'solid');
    setIconPack('user-b', 'colored');
    assert.equal(getIconPack('user-a'), 'solid');
    assert.equal(getIconPack('user-b'), 'colored');
    assert.equal(attributes.get('data-icon-pack'), 'colored');
    assert.deepEqual(changes, [
      { userId: 'user-a', pack: 'solid' },
      { userId: 'user-b', pack: 'colored' },
    ]);

    resetIconPack('user-a');
    assert.equal(getIconPack('user-a'), 'outline');
    assert.equal(getIconPack('user-b'), 'colored');
    assert.equal(values.has('tms_icon_pack_user-a'), false);
    assert.equal(values.get('tms_icon_pack_user-b'), 'colored');
    assert.equal(attributes.get('data-icon-pack'), 'outline');
    assert.deepEqual(changes[2], { userId: 'user-a', pack: 'outline' });
  } finally {
    for (const [key, descriptor] of originalGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});


test('icon pack: AI Neural thay thế Rounded và giữ nguyên các pack còn lại', () => {
  const ids = ICON_PACKS.map((pack) => pack.id);
  assert.deepEqual(ids, ['outline', 'solid', 'ai-neural', 'colored', 'glassy']);
  assert.equal(ids.includes('rounded'), false);
  assert.match(ICON_PACKS.find((pack) => pack.id === 'ai-neural')?.desc ?? '', /mạch kết nối dạng node/);
});


test('icon pack: tự chuyển lựa chọn Rounded đã lưu sang AI Neural', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>([['tms_icon_pack_legacy-user', 'rounded']]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    },
  });
  try {
    assert.equal(getIconPack('legacy-user'), 'ai-neural');
    assert.equal(values.get('tms_icon_pack_legacy-user'), 'ai-neural');
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
