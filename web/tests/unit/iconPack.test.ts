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

    setIconPack('user-a', 'glassy');
    setIconPack('user-b', 'glassy');
    assert.equal(getIconPack('user-a'), 'glassy');
    assert.equal(getIconPack('user-b'), 'glassy');
    assert.equal(attributes.get('data-icon-pack'), 'glassy');
    assert.deepEqual(changes, [
      { userId: 'user-a', pack: 'glassy' },
      { userId: 'user-b', pack: 'glassy' },
    ]);

    resetIconPack('user-a');
    assert.equal(getIconPack('user-a'), 'glassy');
    assert.equal(getIconPack('user-b'), 'glassy');
    assert.equal(values.has('tms_icon_pack_user-a'), false);
    assert.equal(values.get('tms_icon_pack_user-b'), 'glassy');
    assert.equal(attributes.get('data-icon-pack'), 'glassy');
    assert.deepEqual(changes[2], { userId: 'user-a', pack: 'glassy' });
  } finally {
    for (const [key, descriptor] of originalGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});


test('icon pack: chỉ giữ duy nhất bộ Kính mờ Pastel và chuẩn hóa lựa chọn cũ', () => {
  assert.deepEqual(ICON_PACKS.map((pack) => pack.id), ['glassy']);
  assert.equal(ICON_PACK_DEF, 'glassy');
  assert.match(ICON_PACKS[0]!.desc, /kính mờ/);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const legacyPacks = ['outline', 'solid', 'rounded', 'colored', 'ai-neural'];
  const values = new Map<string, string>(legacyPacks.map((pack) => [`tms_icon_pack_${pack}-user`, pack] as const));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  }});
  try {
    for (const pack of legacyPacks) {
      const userId = `${pack}-user`;
      assert.equal(getIconPack(userId), 'glassy', `legacy pack ${pack} should normalize to Glassy`);
      assert.equal(values.get(`tms_icon_pack_${userId}`), 'glassy');
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
