import { test } from 'node:test';
import { supabase } from '../../src/lib/supabase.ts';
import assert from 'node:assert/strict';
import { ICON_PACKS, ICON_PACK_DEF, ICON_PACK_CHANGED_EVENT, getIconPack, resetIconPack, setIconPack, type IconPackChangeDetail } from '../../src/lib/iconPack.ts';
import { readFileSync } from 'node:fs';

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

    setIconPack('user-a', 'ai-holographic');
    setIconPack('user-b', 'ai-soft-clay-3d');
    assert.equal(getIconPack('user-a'), 'ai-holographic');
    assert.equal(getIconPack('user-b'), 'ai-soft-clay-3d');
    assert.equal(attributes.get('data-icon-pack'), 'ai-soft-clay-3d');
    assert.deepEqual(changes, [
      { userId: 'user-a', pack: 'ai-holographic' },
      { userId: 'user-b', pack: 'ai-soft-clay-3d' },
    ]);

    resetIconPack('user-a');
    assert.equal(getIconPack('user-a'), 'material-rounded');
    assert.equal(getIconPack('user-b'), 'ai-soft-clay-3d');
    assert.equal(values.has('tms_icon_pack_user-a'), false);
    assert.equal(values.get('tms_icon_pack_user-b'), 'ai-soft-clay-3d');
    assert.equal(attributes.get('data-icon-pack'), 'material-rounded');
    assert.deepEqual(changes[2], { userId: 'user-a', pack: 'material-rounded' });
  } finally {
    for (const [key, descriptor] of originalGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});


test('icon pack: giữ Material Symbols làm mặc định và đủ 10 bộ preview theo đúng thứ tự', () => {
  assert.deepEqual(ICON_PACKS.map((pack) => pack.id), ['ai-outline','ai-solid','ai-3d-realistic','ai-glassy-pastel','ai-chrome-3d','ai-holographic','ai-liquid-glass','ai-sculpted-ceramic','ai-iridescent-titanium','ai-soft-clay-3d']);
  assert.deepEqual(ICON_PACKS.map((pack) => pack.name), ['AI Outline','AI Solid','AI 3D Realistic','AI Glassy Pastel','AI Chrome 3D','AI Holographic','AI Liquid Glass','AI Sculpted Ceramic','AI Iridescent Titanium','AI Soft Clay 3D']);
  const artworkSource = readFileSync(new URL('../../src/components/IconPackArtwork.tsx', import.meta.url), 'utf8');
  assert.match(artworkSource, /CORE_ICON_GLYPHS\s*:\s*string\[\]\s*=\s*\['home','ticket','bus','chart','settings'\]/);
  assert.doesNotMatch(artworkSource.match(/CORE_ICON_GLYPHS[^;]+;/)?.[0] ?? '', /camera/);
  assert.equal(ICON_PACK_DEF, 'material-rounded');
  assert.equal(ICON_PACKS.length, 10);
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
      assert.equal(getIconPack(userId), 'material-rounded', `legacy pack ${pack} should normalize to Material Symbols Rounded`);
      assert.equal(values.get(`tms_icon_pack_${userId}`), 'material-rounded');
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});


test('icon pack: persist and restore selection through authenticated account metadata', async () => {
  const auth = supabase.auth as unknown as {
    getUser: () => Promise<{ data: { user: { id: string; user_metadata: Record<string, unknown> } | null }; error: null }>;
    updateUser: (args: { data: Record<string, unknown> }) => Promise<{ data: { user: { id: string; user_metadata: Record<string, unknown> } }; error: null }>;
  };
  const originalGetUser = auth.getUser;
  const originalUpdateUser = auth.updateUser;
  const originalGlobals = new Map<string, PropertyDescriptor | undefined>();
  for (const key of ['localStorage', 'document', 'window']) originalGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  const values = new Map<string, string>();
  const attrs = new Map<string, string>();
  const user = { id: 'account-a', user_metadata: { display_name: 'Test user' } };
  const eventTarget = new EventTarget();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  }});
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { setAttribute: (key: string, value: string) => attrs.set(key, value) } } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: eventTarget });
  auth.getUser = async () => ({ data: { user }, error: null });
  auth.updateUser = async ({ data }) => { user.user_metadata = data; return { data: { user }, error: null }; };
  try {
    const { loadIconPackForAccount, saveIconPackForAccount } = await import('../../src/lib/iconPack.ts');
    await saveIconPackForAccount('account-a', 'ai-chrome-3d');
    assert.equal(user.user_metadata.tms_icon_pack, 'ai-chrome-3d');
    assert.equal(getIconPack('account-a'), 'ai-chrome-3d');

    user.user_metadata.tms_icon_pack = 'ai-liquid-glass';
    values.clear();
    assert.equal(await loadIconPackForAccount('account-a'), 'ai-liquid-glass');
    assert.equal(getIconPack('account-a'), 'ai-liquid-glass');

    await saveIconPackForAccount('account-a', ICON_PACK_DEF);
    assert.equal(user.user_metadata.tms_icon_pack, ICON_PACK_DEF);
    assert.equal(getIconPack('account-a'), ICON_PACK_DEF);
  } finally {
    auth.getUser = originalGetUser;
    auth.updateUser = originalUpdateUser;
    for (const [key, descriptor] of originalGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
