// Kiểm thử Menu Admin: nhóm theo quyền, vai trò, phạm vi và tab dưới đáy. Chạy bằng `npm run test:unit`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOTTOM_TABS, bottomTabs, groupMenu, MENU_ICONS, quickExcluded, quickItems, roleBadge, type MenuItemIn } from '../../src/lib/adminMenu.ts';

const item = (key: string): MenuItemIn => ({ key, label: key, icon: 'x' });

test('groupMenu: mục theo đúng nhóm, giữ thứ tự trong nhóm', () => {
  const g = groupMenu([item('users'), item('trips'), item('sell')]);
  assert.deepEqual(g.map((x) => x.title), ['Điều hành & bán vé', 'Tài khoản & hệ thống']);
  assert.deepEqual(g[0].items.map((x) => x.key), ['trips', 'sell']);
  assert.deepEqual(g[1].items.map((x) => x.key), ['users']);
});

test('groupMenu: đúng bảng phân nhóm cố định; mục ngoài bảng vào \"Khác\" cuối', () => {
  const all = ['dash', 'trips', 'vitri', 'driver', 'sell', 'charters', 'support', 'fuel', 'km', 'repairs', 'reports',
    'branches', 'routes', 'vehicles', 'safety', 'gioithieu', 'staff', 'users', 'roles',
    'docs', 'archive', 'scan', 'settings', 'audit', 'ai-center', 'account', 'giaitri', 'labor', 'timesheet', 'parcels'].map(item);
  const g = groupMenu(all);
  assert.deepEqual(g.map((x) => x.items.map((i) => i.key)), [
    ['dash', 'trips', 'vitri', 'driver', 'sell', 'charters', 'safety'],
    ['fuel', 'km', 'repairs', 'reports', 'vehicles', 'routes'],
    ['staff', 'labor', 'timesheet', 'branches', 'gioithieu'],
    ['docs', 'archive', 'scan'],
    ['users', 'roles', 'settings', 'ai-center', 'audit', 'account', 'support', 'giaitri'],
    ['parcels'],
  ]);
  assert.equal(g[g.length - 1].title, 'Khác');
});

test('groupMenu: không hiện nhóm rỗng', () => {
  assert.deepEqual(groupMenu([item('account')]).map((x) => x.title), ['Tài khoản & hệ thống']);
  assert.deepEqual(groupMenu([]), []);
});

test('dash (Tổng quan) được khai báo phân nhóm: không rơi vào "Khác" sinh nhóm thừa trên menu', () => {
  const g = groupMenu([item('dash'), item('trips'), item('parcels')]);
  assert.equal(g[0].title, 'Điều hành & bán vé');
  assert.ok(g[0].items.some((x) => x.key === 'dash'), 'Tổng quan phải nằm nhóm Điều hành & bán vé');
  // ngoài 'dash' đã khai báo thì vẫn còn đúng 1 nhóm "Khác" cho mục lạ (parcels)
  assert.deepEqual(g.filter((x) => x.title === 'Khác').map((x) => x.items.map((i) => i.key)), [['parcels']]);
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

test('quickItems: xếp theo lượt mở, bổ sung mặc định, chỉ mục đang hiện, tối đa 4', () => {
  const shown = ['trips', 'vitri', 'driver', 'sell', 'fuel', 'users'].map(item);
  // Chỉ lấy mục có trong danh sách đang hiện: mặc định "scan" / "support" không có → bỏ qua
  assert.deepEqual(quickItems(shown, {}).map((x) => x.key), ['driver']);
  assert.deepEqual(quickItems(shown, { fuel: 5, users: 2, sell: 1 }).map((x) => x.key), ['fuel', 'users', 'sell', 'driver']);
  assert.deepEqual(quickItems(shown, { mucla: 9, fuel: 1 }).map((x) => x.key), ['fuel', 'driver']);
  assert.deepEqual(quickItems([item('fuel')], { fuel: 3 }).map((x) => x.key), ['fuel']);
});

test('quickItems: không lặp lại mục đã có trên thanh tab dưới đáy', () => {
  const shown = ['trips', 'vitri', 'sell', 'driver', 'scan', 'users'].map(item);
  const excluded = quickExcluded(new Set(shown.map((x) => x.key)));
  assert.deepEqual([...excluded].sort(), ['sell', 'trips', 'vitri']);
  const quick = quickItems(shown, { trips: 9, vitri: 8, sell: 7, users: 3 }, excluded);
  // 3 mục mở nhiều nhất đều nằm ở thanh dưới đáy → loại hết, chỉ còn mục thật sự "nhanh"
  assert.deepEqual(quick.map((x) => x.key), ['users', 'scan', 'driver']);
});

test('quickItems: mục đã có ở thanh dưới đáy không bao giờ xuất hiện trong nhóm Thường dùng', () => {
  const shown = ['trips', 'vitri', 'sell', 'driver', 'scan', 'support'].map(item);
  const excluded = quickExcluded(new Set(shown.map((x) => x.key)));
  for (const it of quickItems(shown, { trips: 99, vitri: 99, sell: 99 }, excluded)) {
    assert.equal(excluded.has(it.key), false, `lặp lại ${it.key} ở nhóm Thường dùng`);
  }
});

test('bottomTabs: nhãn tab dưới đáy không trùng nhãn mục nào khác trong menu', () => {
  // "Điều xe" vs "Điều hành", "Lịch 24h" vs "Điều hành" từng gây lẫn; giờ tab dùng đúng nhãn nghiệp vụ.
  const nhan = BOTTOM_TABS.filter((t) => t.key !== 'menu').map((t) => t.label);
  assert.deepEqual(nhan, ['Vị trí xe', 'Bán vé', 'Điều hành']);
  assert.equal(new Set(nhan).size, nhan.length);
});

test('mỗi chức năng một biểu tượng riêng (không mục nào dùng chung icon)', () => {
  const keys = Object.keys(MENU_ICONS);
  const icons = keys.map((k) => MENU_ICONS[k]);
  const trung = icons.filter((ic, i) => icons.indexOf(ic) !== i);
  assert.deepEqual(trung, [], `biểu tượng bị dùng chung: ${trung.join(', ')}`);
  // Tab dưới đáy dùng đúng biểu tượng của mục tương ứng
  for (const t of BOTTOM_TABS) {
    if (t.key === 'menu') continue;
    assert.equal(t.icon, MENU_ICONS[t.key], `tab ${t.key} dùng icon khác với mục menu`);
  }
  // Mục AI Command Center (main bổ sung) vẫn có icon riêng
  assert.equal(typeof MENU_ICONS['ai-center'], 'string');
  // Ba cặp từng trùng icon nay đã khác nhau
  assert.notEqual(MENU_ICONS.vitri, MENU_ICONS.driver);
  assert.notEqual(MENU_ICONS.trips, 'calendar');
  assert.notEqual(MENU_ICONS.charters, MENU_ICONS.labor);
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
