// Kiểm thử cơ chế khôi phục lỗi tải tệp /assets/ (tai-lai.js) và giữ đúng màn đang mở sau khi tự tải lại.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const taiLaiSrc = readFileSync(join(root, 'public', 'tai-lai.js'), 'utf8');
const mainSrc = readFileSync(join(root, 'src', 'main.tsx'), 'utf8');
const appSrc = readFileSync(join(root, 'src', 'App.tsx'), 'utf8');
const shellSrc = readFileSync(join(root, 'src', 'screens', 'TenantShell.tsx'), 'utf8');
const guardSrc = readFileSync(join(root, 'src', 'components', 'ScreenGuard.tsx'), 'utf8');

function createHarness(opts?: {
  build?: string;
  online?: boolean;
  safe?: boolean;
  activeTab?: { key: string; uid: string; tid: string } | null;
  initialStorage?: Record<string, string>;
}) {
  const storage = new Map<string, string>(Object.entries(opts?.initialStorage ?? {}));
  const winListeners = new Map<string, Array<(e: unknown) => void>>();
  const docListeners = new Map<string, Array<(e: unknown) => void>>();
  let reloads = 0;
  let unregistered = 0;
  const deletedCaches: string[] = [];
  const state = { online: opts?.online ?? true, safe: opts?.safe ?? true, build: opts?.build ?? 'build-a' };

  const sessionStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); },
    removeItem: (k: string) => { storage.delete(k); },
  };
  const document = {
    querySelector: (sel: string) => sel === 'meta[name="tms-build"]'
      ? { getAttribute: (attr: string) => (attr === 'content' ? state.build : null) }
      : null,
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener: (type: string, fn: (e: unknown) => void) => {
      const list = docListeners.get(type) ?? [];
      docListeners.set(type, list.filter((x) => x !== fn));
    },
  };
  const navigator = {
    get onLine() { return state.online; },
    serviceWorker: {
      getRegistrations: async () => [{ unregister: async () => { unregistered += 1; } }],
    },
  };
  const caches = {
    keys: async () => ['tms-khung-old', 'tms-share'],
    delete: async (name: string) => { deletedCaches.push(name); return true; },
  };
  const location = { reload: () => { reloads += 1; } };
  const addEventListener = (type: string, fn: (e: unknown) => void) => {
    const list = winListeners.get(type) ?? [];
    list.push(fn);
    winListeners.set(type, list);
  };
  const windowObj: Record<string, unknown> = {
    __tmsSilentUpdate: { safe: () => state.safe },
    __tmsActiveTab: opts?.activeTab ?? null,
    caches,
  };
  const ctx = vm.createContext({
    window: windowObj,
    document,
    navigator,
    caches,
    sessionStorage,
    location,
    addEventListener,
    Promise,
    JSON,
  });
  vm.runInContext(taiLaiSrc, ctx, { filename: 'tai-lai.js' });

  const emitAssetError = (tagName = 'SCRIPT', url = 'https://app.example/assets/Routes-old.js') => {
    const target = tagName === 'SCRIPT' ? { tagName, src: url } : { tagName, href: url };
    for (const fn of [...(winListeners.get('error') ?? [])]) fn({ target });
  };
  const emitSafeState = () => {
    for (const fn of [...(docListeners.get('tms-safe-state') ?? [])]) fn({});
  };
  const emitPreloadError = () => {
    let prevented = false;
    const ev = { preventDefault: () => { prevented = true; } };
    for (const fn of [...(winListeners.get('vite:preloadError') ?? [])]) fn(ev);
    return prevented;
  };
  const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

  return {
    state,
    storage,
    docListeners,
    get reloads() { return reloads; },
    get unregistered() { return unregistered; },
    deletedCaches,
    emitAssetError,
    emitPreloadError,
    emitSafeState,
    flush,
  };
}

test('TL1. Lỗi tải /assets/ trên bản build cũ: xóa cache khung app, lưu tab đang bấm và tải lại đúng 1 lần', async () => {
  const h = createHarness({
    build: 'build-a',
    activeTab: { key: 'routes', uid: 'u1', tid: 't1' },
  });
  h.emitAssetError('SCRIPT', '/assets/Routes-old.js');
  await h.flush();

  assert.equal(h.reloads, 1);
  assert.equal(h.unregistered, 1);
  assert.deepEqual(h.deletedCaches, ['tms-khung-old']);
  assert.equal(h.storage.get('tms.tai_lai_ban_moi'), 'build-a');
  assert.deepEqual(JSON.parse(h.storage.get('tms.tai_lai_tab') ?? 'null'), { key: 'routes', uid: 'u1', tid: 't1' });

  // Gặp lỗi lần 2 trên cùng bản build-a -> KHÔNG lặp tải lại về màn mặc định
  h.emitAssetError('LINK', '/assets/Routes-old.css');
  await h.flush();
  assert.equal(h.reloads, 1);
});

test('TL2. Offline: không gỡ Service Worker, không xóa bộ nhớ đệm, không xếp hàng tải lại', async () => {
  const h = createHarness({ build: 'build-a', online: false });
  h.emitAssetError('SCRIPT', '/assets/Users-old.js');
  await h.flush();

  assert.equal(h.reloads, 0);
  assert.equal(h.unregistered, 0);
  assert.deepEqual(h.deletedCaches, []);
  assert.equal(h.docListeners.get('tms-safe-state')?.length ?? 0, 0);
});

test('TL3. Đang bận: chỉ đăng ký 1 listener tms-safe-state và giữ tab khi trạng thái trở lại an toàn', async () => {
  const h = createHarness({
    build: 'build-a',
    safe: false,
    activeTab: { key: 'account', uid: 'u2', tid: 't1' },
  });
  h.emitAssetError('SCRIPT', '/assets/Account-old.js');
  h.emitAssetError('LINK', '/assets/Account-old.css');
  assert.equal(h.docListeners.get('tms-safe-state')?.length ?? 0, 1);
  assert.equal(h.reloads, 0);

  h.state.safe = true;
  h.emitSafeState();
  await h.flush();
  assert.equal(h.reloads, 1);
  assert.equal(h.docListeners.get('tms-safe-state')?.length ?? 0, 0);
  assert.deepEqual(JSON.parse(h.storage.get('tms.tai_lai_tab') ?? 'null'), { key: 'account', uid: 'u2', tid: 't1' });
});

test('TL4. main.tsx chỉ xóa cờ tai_lai_ban_moi khi mã build đã đổi; App.tsx xóa tab khôi phục khi đăng xuất; TenantShell xác thực quyền/tenant', () => {
  assert.match(mainSrc, /if\s*\(\s*build\s*&&\s*reloaded\s*&&\s*reloaded\s*!==\s*build\s*\)\s*sessionStorage\.removeItem\('tms\.tai_lai_ban_moi'\)/);
  assert.match(appSrc, /event === 'SIGNED_OUT'[\s\S]*sessionStorage\.removeItem\('tms\.tai_lai_tab'\)/);
  assert.match(shellSrc, /pending\.uid === ctx\.user_id && pending\.tid === ctx\.tenant_id/);
  assert.match(shellSrc, /pending\.key === 'menu'/);
  assert.match(shellSrc, /buildTabs\([\s\S]*\)\.some\(\(t\) => t\.show && t\.key === pending\.key\)/);
});

test('TL5. vite:preloadError kích hoạt khôi phục 1 lần/build kèm giữ tab và không preventDefault (tránh treo Suspense)', async () => {
  const h = createHarness({
    build: 'build-v1',
    activeTab: { key: 'users', uid: 'u3', tid: 't1' },
  });
  const prevented1 = h.emitPreloadError();
  await h.flush();
  assert.equal(prevented1, false);
  assert.equal(h.reloads, 1);
  assert.equal(h.storage.get('tms.tai_lai_ban_moi'), 'build-v1');
  assert.deepEqual(JSON.parse(h.storage.get('tms.tai_lai_tab') ?? 'null'), { key: 'users', uid: 'u3', tid: 't1' });

  const prevented2 = h.emitPreloadError();
  await h.flush();
  assert.equal(prevented2, false);
  assert.equal(h.reloads, 1);
});

test('TL6. ScreenGuard lưu tab đang mở trước khi bấm Tải lại; App.tsx giữ TenantShell khi kiểm tra nền gặp lỗi mạng tạm thời', () => {
  assert.match(guardSrc, /saveActiveTabForReload\(\);\s*window\.location\.reload\(\)/);
  assert.match(guardSrc, /sessionStorage\.setItem\('tms\.tai_lai_tab'/);
  assert.match(appSrc, /sameAccountContext\(cur\.ctx,\s*ctx\)/);
  assert.match(appSrc, /cur\.kind === 'tenant' && sessionUserId !== null && cur\.ctx\.user_id === sessionUserId && isTransientContextError\(e\)/);
});

test('TL7. Hủy khôi phục giữa chừng (thành bận sau khi đặt cờ): gỡ cờ để lần lỗi sau thử lại được', async () => {
  const h = createHarness({
    build: 'build-a',
    activeTab: { key: 'trips', uid: 'u4', tid: 't1' },
  });
  h.emitAssetError('SCRIPT', '/assets/Trips-old.js');
  // Đổi trạng thái NGAY (đồng bộ) trước khi microtask chạy: bước tải lại phải hủy và gỡ cờ.
  h.state.safe = false;
  await h.flush();
  assert.equal(h.reloads, 0);
  assert.equal(h.storage.get('tms.tai_lai_ban_moi') ?? null, null);

  // Lần lỗi sau trên cùng bản build: thử lại và tải lại đúng 1 lần.
  h.state.safe = true;
  h.emitAssetError('SCRIPT', '/assets/Trips-old.js');
  await h.flush();
  assert.equal(h.reloads, 1);
  assert.equal(h.storage.get('tms.tai_lai_ban_moi'), 'build-a');
});
