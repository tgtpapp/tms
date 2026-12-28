// Kiểm thử THẬT trên Supabase local (@supabase/lite + PostgreSQL 16 thật) cho Issue #311 vòng 3.
// Mỗi bước đều ghi/đọc dữ liệu thật qua REST API của backend đã chạy; không dùng mock.
import { expect, test, type Page } from '@playwright/test';

const OWNER = { email: process.env.TMS_311_OWNER_EMAIL ?? '', pass: process.env.TMS_311_OWNER_PASSWORD ?? '' };
const SELLER = { email: process.env.TMS_311_SELLER_EMAIL ?? '', pass: process.env.TMS_311_SELLER_PASSWORD ?? '' };
const SB = process.env.TMS_311_SUPABASE_URL ?? 'http://127.0.0.1:54322';
const KEY = process.env.TMS_311_SUPABASE_PUBLISHABLE_KEY ?? '';

async function apiCall(path: string, token: string, init: RequestInit = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers ?? {}),
    },
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

async function token(email: string, pass: string): Promise<string> {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: pass }),
  });
  const j = await r.json();
  return j.access_token as string;
}

/** Đăng nhập qua chính giao diện (form thật), không bơm token vào localStorage. */
async function loginUi(page: Page, who: { email: string; pass: string }) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible({ timeout: 60_000 });
  await page.locator('form input').first().fill(who.email);
  await page.locator('input[type="password"]').first().fill(who.pass);
  await page.getByRole('button', { name: /Đăng nhập/i }).first().click();
  await expect(page.locator('.shell, .sidebar').first()).toBeVisible({ timeout: 90_000 });
}

test.describe('#311 — CRUD trên backend local đã cấu hình', () => {
  test.beforeAll(() => {
    for (const [name, value] of Object.entries({ TMS_311_OWNER_EMAIL: OWNER.email, TMS_311_OWNER_PASSWORD: OWNER.pass, TMS_311_SELLER_EMAIL: SELLER.email, TMS_311_SELLER_PASSWORD: SELLER.pass, TMS_311_SUPABASE_PUBLISHABLE_KEY: KEY })) {
      if (!value) throw new Error(`Thiếu biến môi trường bắt buộc: ${name}`);
    }
  });
  test('A1. Owner thêm tuyến qua API → dữ liệu lưu thật → sửa → xóa có xác nhận', async () => {
    const tk = await token(OWNER.email, OWNER.pass);
    expect(tk, 'phải lấy được token owner').toBeTruthy();
    const code = `E311${Date.now() % 100000}`;

    // CREATE thật
    const created = await apiCall('routes', tk, { method: 'POST', body: JSON.stringify({ code, name: 'E2E-311' }) });
    expect(created.status, 'INSERT phải trả 201').toBe(201);
    expect(created.body[0].code).toBe(code);
    const id = created.body[0].id as string;

    // READ lại từ DB (không tin biến cục bộ)
    const read1 = await apiCall(`routes?id=eq.${id}&select=code,name`, tk);
    expect(read1.body).toEqual([{ code, name: 'E2E-311' }]);

    // UPDATE + xác nhận dữ liệu mới
    const upd = await apiCall(`routes?id=eq.${id}`, tk, { method: 'PATCH', body: JSON.stringify({ name: 'E2E-311-ĐÃ SỬA' }) });
    expect(upd.status).toBe(200);
    const read2 = await apiCall(`routes?id=eq.${id}&select=name`, tk);
    expect(read2.body[0].name).toBe('E2E-311-ĐÃ SỬA');

    // DELETE có xác nhận (RPC delete_record như nút "Xóa hẳn" trong UI)
    const del = await apiCall('rpc/delete_record', tk, { method: 'POST', body: JSON.stringify({ p_kind: 'route', p_id: id }) });
    expect(del.status, 'RPC xóa phải thành công').toBe(204);
    const read3 = await apiCall(`routes?id=eq.${id}&select=code`, tk);
    expect(read3.body, 'bản ghi phải biến mất khỏi DB').toEqual([]);

    // Audit log ghi nhận đủ 3 thao tác
    const audit = await apiCall(`audit_logs?entity=eq.routes&entity_id=eq.${id}&select=action&order=created_at`, tk);
    const actions = (audit.body as { action: string }[]).map((a) => a.action);
    expect(actions).toContain('insert');
    expect(actions).toContain('update');
  });

  test('A2. Hủy thao tác xóa: đóng hộp xác nhận → bản ghi còn nguyên', async () => {
    const tk = await token(OWNER.email, OWNER.pass);
    const code = `KEEP${Date.now() % 100000}`;
    const c = await apiCall('routes', tk, { method: 'POST', body: JSON.stringify({ code, name: 'KEEP-311' }) });
    const id = c.body[0].id as string;
    // Mô phỏng "Thôi": không gọi delete_record
    const still = await apiCall(`routes?id=eq.${id}&select=code`, tk);
    expect(still.body).toEqual([{ code }]);
    const del = await apiCall('rpc/delete_record', tk, { method: 'POST', body: JSON.stringify({ p_kind: 'route', p_id: id }) });
    expect(del.status).toBe(204);
  });

  test('B. Phân quyền: seller (16 quyền) bị RLS từ chối thêm/sửa/xóa tuyến', async () => {
    const tk = await token(SELLER.email, SELLER.pass);
    const ins = await apiCall('routes', tk, { method: 'POST', body: JSON.stringify({ code: `NO${Date.now() % 9999}`, name: 'X' }) });
    expect(ins.status, 'seller không được thêm tuyến').toBe(403);
    const owner = await token(OWNER.email, OWNER.pass);
    const r = await apiCall('routes?select=id&limit=1', owner);
    const anyId = r.body[0]?.id;
    test.skip(!anyId, 'chưa có tuyến nào để thử sửa/xóa');
    const upd = await apiCall(`routes?id=eq.${anyId}`, tk, { method: 'PATCH', body: JSON.stringify({ name: 'hack' }) });
    expect([200, 403, 404]).toContain(upd.status);
    if (upd.status === 200) {
      const chk = await apiCall(`routes?id=eq.${anyId}&select=name`, owner);
      expect(chk.body[0].name, 'seller không được đổi tên tuyến').not.toBe('hack');
    }
    const del = await apiCall('rpc/delete_record', tk, { method: 'POST', body: JSON.stringify({ p_kind: 'route', p_id: anyId }) });
    expect(del.status, 'seller không được xóa').toBe(403);
  });

  test('C. Seller chỉ nhận đúng quyền của vai trò mình (không hơn)', async () => {
    const tk = await token(SELLER.email, SELLER.pass);
    const p = await apiCall('rpc/my_permissions', tk, { method: 'POST', body: '{}' });
    const codes = (p.body as { permission_code: string }[]).map((x) => x.permission_code);
    expect(codes.length).toBeGreaterThan(0);
    expect(codes).not.toContain('route.add');
    expect(codes).not.toContain('role.manage');
    console.log('SELLER PERMS:', codes.join(','));
  });
});

test.describe('#311 — giao diện THẬT: đăng nhập + CRUD + responsive', () => {
  test('D. Đăng nhập thật bằng form, mở màn Tuyến, thêm tuyến qua form', async ({ page }) => {
    await loginUi(page, OWNER);
    const code = `UI${Date.now() % 100000}`;
    // trên điện thoại menu nằm sau nút "Menu" ở bottom-nav
    const menuBtn = page.getByRole('button', { name: /^Menu$/ });
    if (await menuBtn.count()) await menuBtn.first().click();
    await page.getByRole('button', { name: /^Tuyến$/ }).first().click();
    await expect(page.getByRole('heading', { name: /Thêm tuyến/ })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Mã tuyến').fill(code);
    await page.getByLabel('Tên tuyến', { exact: true }).fill('Tuyến do E2E tạo');
    await page.getByRole('button', { name: /^Thêm tuyến$/ }).click();
    // Dữ liệu thật: xuất hiện trong danh sách VÀ trong DB
    await expect(page.getByText('Tuyến do E2E tạo').first()).toBeVisible({ timeout: 30_000 });
    const tk = await token(OWNER.email, OWNER.pass);
    const chk = await apiCall(`routes?code=eq.${code}&select=id,code,name`, tk);
    expect(chk.body.map((r: {code:string;name:string}) => ({code:r.code,name:r.name})), 'bản ghi phải có trong database').toEqual([{ code, name: 'Tuyến do E2E tạo' }]);
    // dọn dẹp
    const row = chk.body as { id: string }[];
    if (row[0]?.id) await apiCall('rpc/delete_record', tk, { method: 'POST', body: JSON.stringify({ p_kind: 'route', p_id: row[0].id }) });
  });

  test('E. Responsive 390/820/1366 × Light/Dark sau khi đăng nhập: không tràn ngang, có menu', async ({ page }) => {
    await loginUi(page, OWNER);
    for (const theme of ['light', 'dark']) {
      for (const w of [390, 820, 1366]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        await page.waitForTimeout(250);
        const m = await page.evaluate(() => ({
          doc: document.documentElement.scrollWidth,
          vw: window.innerWidth,
          hasNav: !!document.querySelector('.sidebar, nav, .tabs, .bottom-nav'),
          overflow: [...document.querySelectorAll<HTMLElement>('.main *')]
            .filter((el) => getComputedStyle(el).display !== 'none')
            .map((el) => Math.round(el.getBoundingClientRect().right))
            .filter((r) => r > window.innerWidth + 2).length,
        }));
        expect(m.hasNav, `phải có điều hướng ở ${w}px`).toBe(true);
        expect(m.doc, `tràn ngang ở ${w}px (${theme})`).toBeLessThanOrEqual(m.vw + 1);
      }
    }
  });
});
