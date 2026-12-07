// Kiểm thử Menu Admin: nhóm theo quyền, vai trò, phạm vi và tab dưới đáy. Chạy bằng `npm run test:unit`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bottomTabs, groupMenu, roleBadge, scopeLine, type MenuItemIn } from '../../src/lib/adminMenu.ts';

const item = (key: string): MenuItemIn => ({ key, label: key, icon: 'x' });

test('groupMenu: mục theo đúng nhóm, giữ thứ tự trong nhóm', () => {
  const g = groupMenu([item('users'), item('trips'), item('sell')]);
  assert.deepEqual(g.map((x) => x.title), ['Vận hành & điều phối nhanh', 'Quản trị hệ thống & nhân sự']);
  assert.deepEqual(g[0].items.map((x) => x.key), ['trips', 'sell']);
  assert.deepEqual(g[1].items.map((x) => x.key), ['users']);
});

test('groupMenu: không hiện nhóm rỗng', () => {
  assert.deepEqual(groupMenu([item('account')]).map((x) => x.title), ['Cá nhân']);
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

test('scopeLine: nối tên VP bằng " • ", bỏ khoảng trắng và tên rỗng', () => {
  assert.equal(scopeLine(['VP Hố Nai', ' VP Vũng Tàu ', '', 'VP Biên Hòa']), 'VP Hố Nai • VP Vũng Tàu • VP Biên Hòa');
  assert.equal(scopeLine([]), '');
});

test('bottomTabs: Menu luôn có; tab khác chỉ khi có quyền', () => {
  assert.deepEqual(bottomTabs(new Set()).map((t) => t.key), ['menu']);
  assert.deepEqual(bottomTabs(new Set(['sell', 'trips'])).map((t) => t.key), ['sell', 'trips', 'menu']);
  assert.equal(bottomTabs(new Set(['vitri', 'sell', 'trips'])).length, 4);
});
