// Kiểm thử Menu Admin: nhóm theo quyền, vai trò, phạm vi và tab dưới đáy. Chạy bằng `npm run test:unit`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bottomTabs, frequentItems, groupMenu, roleBadge, type MenuItemIn } from '../../src/lib/adminMenu.ts';

const item = (key: string): MenuItemIn => ({ key, label: key, icon: 'x' });

test('groupMenu: mục theo đúng nhóm, giữ thứ tự trong nhóm', () => {
  const g = groupMenu([item('users'), item('trips'), item('sell')]);
  assert.deepEqual(g.map((x) => x.title), ['Điều hành & bán vé', 'Nhân sự & người dùng']);
  assert.deepEqual(g[0].items.map((x) => x.key), ['trips', 'sell']);
  assert.deepEqual(g[1].items.map((x) => x.key), ['users']);
});

test('groupMenu: đúng bảng phân nhóm cố định; mục ngoài bảng vào \"Khác\" cuối', () => {
  const all = ['trips', 'vitri', 'driver', 'sell', 'charters', 'support', 'fuel', 'km', 'repairs', 'reports',
    'branches', 'routes', 'vehicles', 'safety', 'gioithieu', 'staff', 'users', 'roles',
    'docs', 'archive', 'scan', 'settings', 'audit', 'account', 'giaitri', 'labor', 'timesheet', 'parcels'].map(item);
  const g = groupMenu(all);
  assert.deepEqual(g.map((x) => x.items.map((i) => i.key)), [
    ['trips', 'vitri', 'driver', 'sell', 'charters', 'support'],
    ['fuel', 'km', 'repairs', 'reports'],
    ['branches', 'routes', 'vehicles', 'safety', 'gioithieu'],
    ['staff', 'users', 'roles'],
    ['docs', 'archive', 'scan', 'settings', 'audit', 'account', 'giaitri'],
    ['labor', 'timesheet', 'parcels'],
  ]);
  assert.equal(g[g.length - 1].title, 'Khác');
});

test('groupMenu: không hiện nhóm rỗng', () => {
  assert.deepEqual(groupMenu([item('account')]).map((x) => x.title), ['Văn bản, hồ sơ & cấu hình']);
  assert.deepEqual(groupMenu([]), []);
});

test('groupMenu: mục không thuộc nhóm nào vào "Khác", không mất mục', () => {
  const g = groupMenu([item('trips'), item('mucla')]);
  assert.equal(g[g.length - 1].title, 'Khác');
  assert.deepEqual(g[g.length - 1].items.map((x) => x.key), ['mucla']);
});

test('groupMenu: tổng số mục giữ nguyên sau khi gom', () => {
  const all = ['trips', 'vitri', 'sell', 'staff', 'roles', 'settings', 'support', 'mucla'].map(item);
  const n = groupMenu(all).reduce((s, x) => s + x.items.length, 0);
  assert.equal(n, all.length);
});

test('roleBadge: ưu tiên ADMIN > QUẢN LÝ > LÁI XE > NHÂN VIÊN', () => {
  assert.equal(roleBadge({ isAdmin: true, canViewAll: true, isDriver: true }), 'ADMIN');
  assert.equal(roleBadge({ isAdmin: false, canViewAll: true, isDriver: true }), 'QUẢN LÝ');
  assert.equal(roleBadge({ isAdmin: false, canViewAll: false, isDriver: true }), 'LÁI XE');
  assert.equal(roleBadge({ isAdmin: false, canViewAll: false, isDriver: false }), 'NHÂN VIÊN');
});

test('frequentItems: xếp theo lượt mở, bổ sung mặc định, chỉ mục đang hiện, tối đa 4', () => {
  const shown = ['trips', 'vitri', 'driver', 'sell', 'fuel', 'users'].map(item);
  assert.deepEqual(frequentItems(shown, {}).map((x) => x.key), ['trips', 'vitri', 'driver', 'sell']);
  assert.deepEqual(frequentItems(shown, { fuel: 5, users: 2, sell: 1 }).map((x) => x.key), ['fuel', 'users', 'sell', 'trips']);
  assert.deepEqual(frequentItems(shown, { mucla: 9, fuel: 1 }).map((x) => x.key), ['fuel', 'trips', 'vitri', 'driver']);
  assert.deepEqual(frequentItems([item('fuel')], { fuel: 3 }).map((x) => x.key), ['fuel']);
});

test('groupMenu: có mục thường dùng thì nhóm \"Thường dùng\" đứng đầu, không có thì không thêm', () => {
  const shown = ['trips', 'users'].map(item);
  const g = groupMenu(shown, [item('users')]);
  assert.equal(g[0].title, 'Thường dùng');
  assert.deepEqual(g[0].items.map((x) => x.key), ['users']);
  assert.equal(groupMenu(shown).some((x) => x.title === 'Thường dùng'), false);
});

test('bottomTabs: Menu luôn có; tab khác chỉ khi có quyền', () => {
  assert.deepEqual(bottomTabs(new Set()).map((t) => t.key), ['menu']);
  assert.deepEqual(bottomTabs(new Set(['sell', 'trips'])).map((t) => t.key), ['sell', 'trips', 'menu']);
  assert.equal(bottomTabs(new Set(['vitri', 'sell', 'trips'])).length, 4);
});
