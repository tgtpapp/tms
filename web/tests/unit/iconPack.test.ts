import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ICON_PACKS, ICON_PACK_DEF, ICON_PACK_CHANGED_EVENT, getIconPack, resetIconPack, setIconPack, type IconPackChangeDetail } from '../../src/lib/iconPack.ts';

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

    setIconPack('user-a', 'modern');
    setIconPack('user-b', 'modern');
    assert.equal(getIconPack('user-a'), 'modern');
    assert.equal(getIconPack('user-b'), 'modern');
    assert.equal(attributes.get('data-icon-pack'), 'modern');
    assert.deepEqual(changes, [
      { userId: 'user-a', pack: 'modern' },
      { userId: 'user-b', pack: 'modern' },
    ]);

    resetIconPack('user-a');
    assert.equal(getIconPack('user-a'), 'modern');
    assert.equal(getIconPack('user-b'), 'modern');
    assert.equal(values.has('tms_icon_pack_user-a'), false);
    assert.equal(values.get('tms_icon_pack_user-b'), 'modern');
    assert.equal(attributes.get('data-icon-pack'), 'modern');
    assert.deepEqual(changes[2], { userId: 'user-a', pack: 'modern' });
  } finally {
    for (const [key, descriptor] of originalGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});


test('icon pack: chỉ giữ duy nhất bộ Lucide Modern và chuẩn hóa lựa chọn cũ', () => {
  assert.deepEqual(ICON_PACKS.map((pack) => pack.id), ['modern']);
  assert.equal(ICON_PACK_DEF, 'modern');
  assert.match(ICON_PACKS[0]!.desc, /Lucide/);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const legacyPacks = ['outline', 'solid', 'rounded', 'colored', 'ai-neural', 'glassy'];
  const values = new Map<string, string>(legacyPacks.map((pack) => [`tms_icon_pack_${pack}-user`, pack] as const));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  }});
  try {
    for (const pack of legacyPacks) {
      const userId = `${pack}-user`;
      assert.equal(getIconPack(userId), 'modern', `legacy pack ${pack} should normalize to Glassy`);
      assert.equal(values.get(`tms_icon_pack_${userId}`), 'modern');
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
