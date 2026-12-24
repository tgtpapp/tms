import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { devices, expect, test, type Locator, type Page } from '@playwright/test';

/** Chọn ngày trên lịch tháng của màn hình Bán vé (sang tháng sau nếu cần) */
async function pickDay(page: Page, iso: string) {
  const [y, m, d] = iso.split('-');
  const btn = page.getByRole('button', { name: `Ngày ${d}/${m}/${y}` });
  if (await btn.count() === 0) await page.getByRole('button', { name: 'Tháng sau' }).click();
  await btn.click();
}

/** Chờ thông báo tự ẩn để ảnh nghiệm thu không bị che; không thay đổi hành vi thông báo của ứng dụng. */
async function choThongBaoTuAn(page: Page) {
  await expect(page.locator('.toasts .toast')).toHaveCount(0, { timeout: 7000 });
}

/** Mở tab Menu dưới đáy bằng selector cấu trúc ổn định; tên accessible của navigation có thể thay đổi theo markup. */
async function moMenu(page: Page) {
  const nav = page.locator('.mtab-bar');
  await expect(nav, 'Thanh điều hướng dưới đáy phải hiển thị trên mobile').toBeVisible();
  const menu = nav.locator('button.mtab').filter({ hasText: /^Menu$/ }).first();
  await expect(menu, 'Không tìm thấy nút Menu trong thanh điều hướng mobile').toBeVisible();
  await menu.click();
}

/** Chọn cách điều hướng theo breakpoint của ứng dụng, không suy luận từ isVisible() của locator. */
async function mo(page: Page, name: string) {
  const isMobile = await page.evaluate(() => window.innerWidth < 720);
  if (isMobile) {
    await moMenu(page);
    const groups = page.locator('section.adm-grp');
    // So khớp chính xác nhãn menu; tránh "Xe" vô tình khớp "Vị trí xe".
    const exactLabel = name.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const target = groups.locator(`button.adm-row:has(> .adm-lbl:text-is("${exactLabel}"))`).first();
    await expect(target, 'Không tìm thấy mục ' + name + ' trong menu mobile').toBeVisible();
    await target.click();
    return;
  }
  const sideLink = page.locator('.side-nav button.side-link', { hasText: name }).first();
  await expect(sideLink, 'Không tìm thấy mục ' + name + ' trong sidebar ở viewport ' + await page.evaluate(() => window.innerWidth) + 'px').toBeVisible();
  await sideLink.click();
}
async function login(page: Page, phone: string, password: string) {
  await expect(page.getByRole('heading', { name: 'Đăng nhập', exact: true })).toBeVisible();
  await page.getByLabel('Số điện thoại', { exact: true }).fill(phone);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
}

/** Bấm nút cuối form dài trên mobile. Chẩn đoán run 84f9841: khi trang đã cuộn tới đáy
 * (scrollY = scrollHeight − viewport), tâm nút vẫn bị nút nổi AI (.ai-fab, fixed góc phải)
 * đè — không thể cuộn thêm. Người dùng thật bấm phần bên trái còn lộ → thử bấm tâm trước,
 * fail thì bấm lệch trái giữa chiều cao (x=12 nằm ngoài băng của ai-fab). */
async function bamNutCuoiForm(nut: Locator) {
  try {
    await nut.click({ timeout: 15_000 });
  } catch {
    await nut.click({ position: { x: 12, y: 20 }, timeout: 20_000 });
  }
}

test('Khởi tạo → tạo nhà xe → chủ xe tạo chi nhánh, nhân viên → nhân viên đăng nhập đúng quyền', async ({ page }) => {
  // Chính sách bảo mật nội dung (CSP) không được chặn nhầm chức năng nào của app
  const cspBlocked: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to (load|connect|execute|frame|apply)/i.test(m.text())) cspBlocked.push(m.text().slice(0, 200)); });
  // Premium Enterprise là mặc định trên thiết bị chưa từng chọn phong cách; Classic là phương án dự phòng.
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("script-src 'self'");
  await page.goto('/');

  // 1. Khởi tạo lần đầu: tạo Super Admin
  await expect(page.getByRole('heading', { name: 'Khởi tạo hệ thống' })).toBeVisible();
  await page.getByLabel('Email Super Admin').fill('superadmin.ui@gmail.com');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('Super@123');
  await page.getByLabel('Nhập lại mật khẩu').fill('Super@123');
  await page.getByRole('button', { name: 'Tạo Super Admin' }).click();

  // Chờ bootstrap_platform_admin hoàn tất và ứng dụng xác nhận quyền nền tảng.
  // Chỉ sau khi nút quản trị xuất hiện mới chuyển sang cổng độc lập; tránh hủy RPC bootstrap đang chạy.
  await expect(page.getByRole('button', { name: 'Quản lý doanh nghiệp', exact: true })).toBeVisible({ timeout: 30_000 });
  await page.goto('/admin.html');
  await expect(page.getByRole('button', { name: 'Quản lý doanh nghiệp', exact: true })).toBeVisible({ timeout: 30_000 });

  // 2. Super Admin mở mục Quản lý doanh nghiệp trong Control Center.
  // Tạo nhà xe và tạo Chủ nhà xe là hai thao tác riêng trong giao diện hiện tại.
  const tenantTab = page.getByRole('button', { name: 'Quản lý doanh nghiệp', exact: true });
  await expect(tenantTab).toBeVisible();
  await tenantTab.click();
  await expect(page.getByRole('heading', { name: 'Quản lý doanh nghiệp', exact: true })).toBeVisible();

  // Các màn quản trị cấp nền tảng phải truy cập được từ cổng độc lập.
  await page.getByRole('button', { name: 'Tài khoản Super Admin', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tài khoản Super Admin', exact: true })).toBeVisible();
  await expect(page.locator('.super-admin-content')).toContainText('superadmin.ui@gmail.com');
  await page.getByRole('button', { name: 'Nhật ký kiểm toán', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Nhật ký kiểm toán – Nền tảng', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Quản lý doanh nghiệp', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Quản lý doanh nghiệp', exact: true })).toBeVisible();

  async function createPlatformTenant(code: string, name: string, ownerName: string, phone: string, password: string) {
    await page.getByRole('button', { name: '+ Tạo nhà xe', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Tạo nhà xe mới', exact: true })).toBeVisible();
    await page.getByLabel('Mã nhà xe', { exact: true }).fill(code);
    await page.getByLabel('Tên nhà xe', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Tạo nhà xe', exact: true }).click();

    const tenant = page.locator('.super-admin-content li.item').filter({ hasText: code });
    await expect(tenant).toBeVisible();
    await tenant.getByRole('button', { name: 'Tạo Chủ nhà xe', exact: true }).click();
    // Form tạo chủ được render cạnh danh sách, không nằm lồng trong <li> nhà xe.
    const ownerForm = page.locator('.super-admin-content form.form').last();
    await expect(ownerForm.getByRole('heading', { name: 'Tạo Chủ nhà xe', exact: true })).toBeVisible();
    await ownerForm.getByLabel('Họ tên', { exact: true }).fill(ownerName);
    await ownerForm.getByLabel('Số điện thoại', { exact: true }).fill(phone);
    await ownerForm.getByLabel('Mật khẩu ban đầu', { exact: true }).fill(password);
    await ownerForm.getByRole('button', { name: 'Tạo Chủ nhà xe', exact: true }).click();
    await expect(tenant.getByRole('button', { name: 'Tạo Chủ nhà xe', exact: true })).toHaveCount(0);
  }

  // Tạo nhà xe Thịnh Phát và Chủ nhà xe.
  await createPlatformTenant('thinh-phat', 'Nhà xe Thịnh Phát', 'Chủ Thịnh Phát', '0901000001', 'chu123');
  await expect(page.locator('.super-admin-content .list > li.item')).toHaveCount(1);

  // 2b. Tạo thêm nhà xe B (không cần tạo project / địa chỉ mới).
  await createPlatformTenant('nha-xe-b', 'Nhà xe B', 'Chủ nhà xe B', '0903000003', 'chub123');
  await expect(page.locator('.super-admin-content .list > li.item')).toHaveCount(2);

  // Phase 02.8: seed only tenant-scoped fixtures in the local CI database.
  // Auth, Vault lookup, Worker, RLS, collaboration RPCs and task transitions remain real.
  const testDb = process.env.TMS_TEST_DB;
  if (!testDb) throw new Error('Thiếu TMS_TEST_DB cho E2E AI Collaboration.');
  const collaborationFixtureSql = String.raw`DO $fixture$
  DECLARE
    v_tenant uuid;
    v_owner uuid;
    v_secret uuid;
  BEGIN
    SELECT tenant_id, id INTO v_tenant, v_owner
      FROM public.app_users WHERE phone = '0901000001';
    IF v_tenant IS NULL OR v_owner IS NULL THEN
      RAISE EXCEPTION 'Không tìm thấy chủ nhà xe fixture cho AI Collaboration';
    END IF;

    SELECT secret_id INTO v_secret
      FROM public.tenant_ai_connections WHERE tenant_id = v_tenant;
    IF v_secret IS NULL THEN
      v_secret := vault.create_secret(
        'AIzaE2EOnlyFakeKeyForLocalTests0000000000',
        'tms-e2e-gemini-' || v_tenant::text,
        'Local CI deterministic provider only'
      );
      INSERT INTO public.tenant_ai_connections (tenant_id, secret_id, model, connected_by)
      VALUES (v_tenant, v_secret, 'gemini-3.5-flash-lite', v_owner)
      ON CONFLICT (tenant_id) DO UPDATE
        SET secret_id = EXCLUDED.secret_id, model = EXCLUDED.model, connected_by = EXCLUDED.connected_by;

      INSERT INTO public.tenant_gemini_model_policies (tenant_id, allowed_models)
      VALUES (v_tenant, ARRAY['gemini-3.5-flash-lite'])
      ON CONFLICT (tenant_id) DO UPDATE
        SET allowed_models = EXCLUDED.allowed_models;
    END IF;

    INSERT INTO public.ai_agents
      (tenant_id, code, name, role, description, status, scope, capabilities, template_code, created_by)
    VALUES
      (v_tenant, 'e2e_root', 'E2E Root Agent', 'AI phân tích', 'CI collaboration root', 'hoat_dong', '{}', ARRAY['report.build'], 'phan_tich_bao_cao', v_owner),
      (v_tenant, 'e2e_branch_a', 'E2E Branch A Agent', 'AI phân tích', 'CI collaboration branch A', 'hoat_dong', '{}', ARRAY['report.build'], 'phan_tich_bao_cao', v_owner),
      (v_tenant, 'e2e_branch_b', 'E2E Branch B Agent', 'AI phân tích', 'CI collaboration branch B', 'hoat_dong', '{}', ARRAY['report.build'], 'phan_tich_bao_cao', v_owner)
    ON CONFLICT (tenant_id, code) DO UPDATE
      SET name = EXCLUDED.name, role = EXCLUDED.role, description = EXCLUDED.description,
          status = 'hoat_dong', capabilities = EXCLUDED.capabilities,
          template_code = EXCLUDED.template_code;
  END;
  $fixture$;`;
  execFileSync('psql', [testDb, '-v', 'ON_ERROR_STOP=1', '-c', collaborationFixtureSql], { stdio: 'pipe' });

  // Super Admin tạo Chủ nhà xe ở trạng thái chờ OTP. E2E này không kiểm thử SMS,
  // nên fixture local mô phỏng trạng thái sau khi OTP đã được xác minh và chủ đã claim.
  // Không thay đổi luồng xác minh hoặc cấp quyền trong ứng dụng/Production.
  const ownerClaimSql = String.raw`begin;
  update auth.users au
  set phone = u.phone, phone_confirmed_at = coalesce(au.phone_confirmed_at, now())
  from public.app_users u
  where u.id = au.id and u.phone in ('0901000001', '0903000003');

  select set_config('request.jwt.claim.sub',
    (select id::text from public.app_users where phone = '0901000001'), true);
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', (select id::text from public.app_users where phone = '0901000001'),
                       'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.platform_claim_owner((select tenant_id from public.app_users where phone = '0901000001'));
  reset role;

  select set_config('request.jwt.claim.sub',
    (select id::text from public.app_users where phone = '0903000003'), true);
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', (select id::text from public.app_users where phone = '0903000003'),
                       'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.platform_claim_owner((select tenant_id from public.app_users where phone = '0903000003'));
  do $verify$
  begin
    if not public.my_is_admin() then
      raise exception 'Fixture OTP chưa cấp đúng quyền Chủ nhà xe';
    end if;
  end
  $verify$;
  commit;`;
  execFileSync('psql', [testDb, '-v', 'ON_ERROR_STOP=1', '-c', ownerClaimSql], { stdio: 'pipe' });

  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  // Chủ nhà xe đăng nhập ở ứng dụng nhà xe, không phải cổng Super Admin.
  await page.goto('/');

  // 3. Đăng nhập sau khi fixture đã xác minh OTP và claim quyền Chủ nhà xe.
  await login(page, '0901000001', 'chu123');


  // Premium is explicitly enabled only for this test, then restored to Classic below.
  await page.evaluate(() => {
    localStorage.setItem('tms.experience-mode', 'premium');
    document.documentElement.dataset.experience = 'premium';
    window.dispatchEvent(new Event('tms-experience'));
  });
  await mo(page, 'AI Command Center');
  await page.getByRole('tab', { name: 'Phối hợp AI', exact: true }).click();
  const collabBuilder = page.locator('.tms-ai-collab-builder');
  await expect(collabBuilder).toBeVisible();
  await collabBuilder.locator('textarea').first().fill('E2E_COLLAB_GOAL: xác minh luồng ba Agent theo DAG.');
  await collabBuilder.getByRole('button', { name: '+ Thêm bước' }).click();
  await collabBuilder.getByRole('button', { name: '+ Thêm bước' }).click();
  const collabDrafts = collabBuilder.locator('.tms-ai-collab-draft');
  await expect(collabDrafts).toHaveCount(3);
  const agentLabels = [
    'E2E Root Agent · AI phân tích',
    'E2E Branch A Agent · AI phân tích',
    'E2E Branch B Agent · AI phân tích',
  ];
  const taskTitles = [
    'E2E_ROOT_MARKER: phân tích dữ liệu nền',
    'E2E_BRANCH_A_MARKER: tổng hợp nhánh A từ kết quả gốc',
    'E2E_BRANCH_B_MARKER: kiểm tra nhánh B độc lập từ kết quả gốc',
  ];
  for (let i = 0; i < 3; i++) {
    await collabDrafts.nth(i).locator('select').first().selectOption({ label: agentLabels[i] });
    await collabDrafts.nth(i).locator('textarea').fill(taskTitles[i]);
  }
  // The third task depends directly on the root, not on its sibling.
  await collabDrafts.nth(2).locator('select[multiple]').selectOption('task_1');
  await expect.poll(() => page.evaluate(() => {
    const value = Object.entries(localStorage).find(([key]) => key.endsWith(':collaboration:new'))?.[1];
    if (!value) return 0;
    try { const tasks = JSON.parse(value).data?.tasks; return tasks?.length === 3 && tasks[2]?.depends_on?.[0] === 'task_1' ? 3 : 0; } catch { return 0; }
  })).toBe(3);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __tmsSilentUpdate?: { safe(): boolean } }).__tmsSilentUpdate?.safe())).toBe(false);
  // Real authenticated React draft: explicit reload is only a test, not an update-triggered reload.
  await page.reload();
  await mo(page, 'AI Command Center');
  await page.getByRole('tab', { name: 'Phối hợp AI', exact: true }).click();
  const restoredBuilder = page.locator('.tms-ai-collab-builder');
  await expect(restoredBuilder.locator('textarea').first()).toHaveValue('E2E_COLLAB_GOAL: xác minh luồng ba Agent theo DAG.');
  await expect(restoredBuilder.locator('.tms-ai-collab-draft')).toHaveCount(3);
  await expect(restoredBuilder.locator('.tms-ai-collab-draft').nth(2).locator('select[multiple]')).toHaveValues(['task_1']);
  await expect.poll(() => page.evaluate(() => {
    const value = Object.entries(localStorage).find(([key]) => key.endsWith(':collaboration:new'))?.[1];
    if (!value) return 0;
    try { return JSON.parse(value).data?.tasks?.length ?? 0; } catch { return 0; }
  })).toBe(3);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __tmsSilentUpdate?: { safe(): boolean } }).__tmsSilentUpdate?.safe())).toBe(false);
  await restoredBuilder.getByRole('button', { name: 'Tạo quy trình', exact: true }).click();
  const collabTasks = page.locator('.tms-ai-collab-task-list .tms-ai-collab-task');
  await expect(collabTasks).toHaveCount(3, { timeout: 30000 });
  await page.getByRole('button', { name: 'Chạy các bước sẵn sàng' }).click();
  await expect(collabTasks.nth(0).locator('.tms-ai-badge')).toContainText('Hoàn tất', { timeout: 90000 });
  await expect(collabTasks.nth(1).locator('.tms-ai-badge')).toContainText('Hoàn tất', { timeout: 90000 });
  await expect(collabTasks.nth(2).locator('.tms-ai-badge')).toContainText('Hoàn tất', { timeout: 90000 });
  const rootResult = await collabTasks.nth(0).locator('.tms-ai-collab-result pre').textContent();
  const branchBResult = await collabTasks.nth(2).locator('.tms-ai-collab-result pre').textContent();
  expect(rootResult).toContain('TMS_E2E_RESULT:');
  expect(rootResult).toContain('E2E_ROOT_MARKER');
  expect(branchBResult).toContain('E2E_ROOT_MARKER');
  expect(branchBResult).not.toContain('E2E_BRANCH_A_MARKER');

  // Explicit discard must survive a reload; it must not delete existing server runs.
  await expect(collabDrafts).toHaveCount(1);
  await collabBuilder.locator('textarea').first().fill('E2E_DISCARD_COLLAB: nháp chỉ để kiểm tra bỏ.');
  await collabBuilder.getByRole('button', { name: 'Bỏ nháp', exact: true }).click();
  // confirmInApp dùng modal HTML của ứng dụng, không phát sinh native browser dialog.
  await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(collabBuilder.locator('textarea').first()).toHaveValue('');
  await page.reload();
  await mo(page, 'AI Command Center');
  await page.getByRole('tab', { name: 'Phối hợp AI', exact: true }).click();
  await expect(collabBuilder.locator('textarea').first()).toHaveValue('');

  // A second real run creates a human approval; cancelling it must expire that approval.
  await expect(collabDrafts).toHaveCount(1);
  await collabBuilder.locator('textarea').first().fill('E2E_APPROVAL_GOAL: kiểm tra hủy đề xuất đang chờ duyệt.');
  await collabDrafts.nth(0).locator('select').first().selectOption({ label: agentLabels[0] });
  await collabDrafts.nth(0).locator('textarea').fill('Tạo đề xuất E2E approval');
  await collabBuilder.getByRole('button', { name: 'Tạo quy trình', exact: true }).click();
  await expect(collabTasks).toHaveCount(1, { timeout: 30000 });
  await page.getByRole('button', { name: 'Chạy các bước sẵn sàng' }).click();
  await expect(collabTasks.nth(0).locator('.tms-ai-badge')).toContainText('Chờ duyệt', { timeout: 90000 });
  await page.getByRole('button', { name: 'Hủy quy trình', exact: true }).click();
  await expect(page.locator('.tms-ai-collab-task-list')).toContainText('Đã hủy', { timeout: 30000 });
  await page.getByRole('tab', { name: 'Chờ phê duyệt' }).click();
  await page.getByLabel('Lọc trạng thái phê duyệt').selectOption('het_han');
  const expiredApproval = page.locator('.tms-ai-approval').filter({ hasText: 'Xem xét đề xuất AI: Tạo đề xuất E2E approval' });
  await expect(expiredApproval).toBeVisible({ timeout: 30000 });
  await expect(expiredApproval).toContainText('Hết hạn');

  // Phase 02.9–03.1: real UI, file-store, permissions, history and CSV (no fake provider for these screens).
  await page.getByRole('tab', { name: 'Kho tri thức', exact: true }).click();
  await page.getByRole('button', { name: '＋ Thêm tài liệu' }).click();
  const kbEditor = page.getByRole('dialog', { name: 'Thêm tài liệu tri thức' });
  await expect(kbEditor).toBeVisible();
  await kbEditor.getByLabel('Mã tài liệu (không dấu, duy nhất theo phiên bản)').fill('quy-trinh-e2e');
  await kbEditor.getByLabel('Tiêu đề', { exact: true }).fill('Quy trình xếp xe E2E');
  await kbEditor.getByLabel('Phân loại', { exact: true }).selectOption('quy_trinh_dieu_hanh', { timeout: 15000 });
  await kbEditor.locator('input[type=file]').setInputFiles({ name: 'quy-trinh.txt', mimeType: 'text/plain', buffer: Buffer.from('Xếp xe theo sức chứa và tuyến. Không xếp lái quá 10 giờ trong 24 giờ.') });
  await expect(kbEditor.getByLabel('Nội dung tài liệu')).toHaveValue(/Xếp xe theo sức chứa/, { timeout: 30000 });
  await expect(kbEditor.getByRole('button', { name: /quy-trinh\.txt/ })).toBeVisible({ timeout: 15000 });
  await expect.poll(() => page.evaluate(() => {
    const value = Object.entries(localStorage).find(([key]) => key.endsWith(':knowledge:new'))?.[1];
    if (!value) return false;
    try { const draft = JSON.parse(value).data; return draft?.title === 'Quy trình xếp xe E2E' && draft?.content?.includes('Xếp xe theo sức chứa') && draft?.files?.length === 1; } catch { return false; }
  })).toBe(true);
  await page.reload();
  await mo(page, 'AI Command Center');
  await page.getByRole('tab', { name: 'Kho tri thức', exact: true }).click();
  const restoredKb = page.getByRole('dialog', { name: 'Thêm tài liệu tri thức' });
  await expect(restoredKb).toBeVisible({ timeout: 30000 });
  await expect(restoredKb.getByLabel('Tiêu đề', { exact: true })).toHaveValue('Quy trình xếp xe E2E');
  await expect(restoredKb.getByLabel('Nội dung tài liệu')).toHaveValue(/Xếp xe theo sức chứa/);
  await expect(restoredKb.getByRole('button', { name: /quy-trinh\.txt/ })).toBeVisible();
  await restoredKb.getByRole('button', { name: 'Lưu tài liệu' }).click();
  await expect(kbEditor).not.toBeVisible({ timeout: 30000 });
  const kbDoc = page.locator('.tms-kb-doc').filter({ hasText: 'Quy trình xếp xe E2E' }).first();
  await expect(kbDoc).toContainText('Phiên bản 1');
  await kbDoc.getByRole('button', { name: 'Xuất bản' }).click();
  await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(kbDoc).toContainText('Đang hiệu lực');
  await page.getByLabel('Tra cứu tri thức').fill('xep xe');
  await page.getByRole('button', { name: 'Tìm kiếm', exact: true }).click();
  await expect(page.locator('.tms-kb-results')).toContainText('Quy trình xếp xe E2E');
  await kbDoc.getByRole('button', { name: 'Tạo phiên bản mới' }).click();
  const kbVersion = page.getByRole('dialog', { name: 'Thêm tài liệu tri thức' });
  await kbVersion.getByLabel('Tiêu đề', { exact: true }).fill('Quy trình xếp xe E2E phiên bản 2');
  await kbVersion.getByRole('button', { name: 'Lưu tài liệu' }).click();
  await expect(kbVersion).not.toBeVisible();
  const kbV2 = page.locator('.tms-kb-doc').filter({ hasText: 'Quy trình xếp xe E2E phiên bản 2' });
  await expect(kbV2).toContainText('Phiên bản 2');
  await kbV2.getByRole('button', { name: 'Xuất bản' }).click();
  await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(kbV2).toContainText('Đang hiệu lực');
  await expect(page.locator('.tms-kb-doc').filter({ hasText: 'Quy trình xếp xe E2E' }).filter({ hasText: 'Phiên bản 1' })).toContainText('Đã lưu trữ');
  await kbV2.getByRole('button', { name: 'Sửa nội dung' }).click();
  const editKb = page.getByRole('dialog', { name: 'Sửa tài liệu tri thức' });
  await editKb.getByLabel('Tiêu đề', { exact: true }).fill('Quy trình xếp xe E2E phiên bản 2 (nháp local)');
  await editKb.getByRole('button', { name: 'Đóng', exact: true }).last().click();
  await expect(editKb).toBeHidden();
  await page.getByRole('button', { name: '＋ Thêm tài liệu' }).click();
  const discardKb = page.getByRole('dialog', { name: 'Thêm tài liệu tri thức' });
  await expect(discardKb.getByLabel('Tiêu đề', { exact: true })).toHaveValue('');
  await discardKb.getByLabel('Tiêu đề', { exact: true }).fill('E2E_DISCARD_KB: nháp kiểm tra');
  await discardKb.getByRole('button', { name: 'Đóng', exact: true }).last().click();
  await expect(discardKb).toBeHidden();
  await kbV2.getByRole('button', { name: 'Sửa nội dung' }).click();
  await expect(editKb.getByLabel('Tiêu đề', { exact: true })).toHaveValue('Quy trình xếp xe E2E phiên bản 2 (nháp local)');
  await editKb.getByRole('button', { name: 'Bỏ nháp', exact: true }).click();
  await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(editKb).toBeHidden();
  await page.getByRole('button', { name: '＋ Thêm tài liệu' }).click();
  await expect(discardKb.getByLabel('Tiêu đề', { exact: true })).toHaveValue('E2E_DISCARD_KB: nháp kiểm tra');
  await discardKb.getByRole('button', { name: 'Bỏ nháp', exact: true }).click();
  await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(discardKb).toBeHidden();
  await page.reload();
  await mo(page, 'AI Command Center');
  await page.getByRole('tab', { name: 'Kho tri thức', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Thêm tài liệu tri thức' })).toBeHidden();

  await page.getByRole('tab', { name: 'Giám sát', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Giám sát vận hành tự động' })).toBeVisible();
  await page.getByRole('button', { name: 'Chạy thử', exact: true }).click();
  await expect(page.locator('.tms-ops [role=status]')).toContainText('Chạy thử:');

  await page.getByRole('tab', { name: 'Phân tích & dự báo', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Phân tích & dự báo' })).toBeVisible();
  const intelHistory = page.locator('.tms-intel-history button');
  await expect.poll(async () => (await intelHistory.count()) > 0 || await page.getByText('Chưa có lượt phân tích nào.', { exact: false }).isVisible()).toBe(true);
  const intelBefore = await intelHistory.count(); // Collaboration may already have requested a real Intelligence run.
  await page.getByRole('button', { name: 'Tính phân tích', exact: true }).click();
  await expect(page.locator('.tms-intel-cards')).toBeVisible({ timeout: 30000 });
  await expect(intelHistory).toHaveCount(intelBefore + 1);
  await expect(page.locator('.tms-intel-history button.is-active')).toHaveCount(1);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Xuất CSV', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^tms-intelligence-.*\.csv$/);

  await page.evaluate(() => {
    localStorage.setItem('tms.experience-mode', 'classic');
    document.documentElement.dataset.experience = 'classic';
    window.dispatchEvent(new Event('tms-experience'));
  });

  // E2E Menu / điều hướng mobile: kiểm tra nhãn tab, nhóm nghiệp vụ và không lặp lối tắt.
  await moMenu(page);
  const mobileNav = page.locator('.mtab-bar');
  await expect(mobileNav.locator('button.mtab')).toHaveCount(4);
  const ownerTabLabels = await mobileNav.locator('button.mtab').allTextContents();
  expect(ownerTabLabels.map((s) => s.trim())).toEqual(['Vị trí xe', 'Bán vé', 'Điều hành', 'Menu']);
  const menuGroups = page.locator('section.adm-grp');
  await expect(menuGroups).toHaveCount(6); // Thường dùng + 5 nhóm nghiệp vụ
  for (const groupName of ['Thường dùng', 'Điều hành & bán vé', 'Xe, nhiên liệu & chi phí', 'Quản lý & hợp đồng', 'Văn bản & hồ sơ', 'Tài khoản & hệ thống']) {
    await expect(menuGroups.filter({ has: page.locator('.adm-grp-t', { hasText: groupName }) })).toHaveCount(1);
  }
  const quickGroup = page.locator('section.adm-grp[aria-label="Thường dùng"]');
  const quickLabels = (await quickGroup.locator('button.adm-row .adm-lbl').allTextContents()).map((s) => s.trim());
  for (const tabLabel of ownerTabLabels.slice(0, 3).map((s) => s.trim())) {
    expect(quickLabels, `Lối tắt bị lặp với tab dưới đáy: ${tabLabel}`).not.toContain(tabLabel);
  }
  // Menu item vẫn là button có tên truy cập được và điều hướng khi được chọn.
  const docsShortcut = quickGroup.getByRole('button', { name: 'Scan tài liệu', exact: true });
  if (await docsShortcut.count()) await expect(docsShortcut).toBeVisible();

  // Creative Studio: kiểm tra trực tiếp ba cỡ màn hình, không chỉ dựa vào breakpoint CSS.
  await mo(page, 'Giới thiệu nhà xe');
  await page.getByRole('tab', { name: 'Thư viện ảnh nhà xe', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Thư viện ảnh nhà xe' })).toBeVisible();
  for (const width of [412, 820, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    const uploadButton = page.getByRole('button', { name: 'Chọn tối đa 10 ảnh' });
    await expect(uploadButton).toBeVisible();
    await uploadButton.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await page.waitForTimeout(150);
    const layout = await page.evaluate(() => {
      const upload = document.querySelector<HTMLElement>('.cp-upload');
      const button = upload?.querySelector<HTMLElement>('button');
      const rect = (el: Element | null | undefined) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      return {
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
        uploadRight: upload ? upload.getBoundingClientRect().right : 0,
        button: rect(button),
        overlays: Array.from(document.querySelectorAll<HTMLElement>('.ai-dock, .mtab-bar'))
          .filter((el) => getComputedStyle(el).display !== 'none')
          .map(rect),
      };
    });
    expect(layout.document, `Creative Studio tràn ngang ở ${width}px`).toBeLessThanOrEqual(width);
    expect(layout.uploadRight, `Khu tải ảnh tràn ngang ở ${width}px`).toBeLessThanOrEqual(width + 1);
    for (const overlay of layout.overlays) {
      if (!layout.button || !overlay) continue;
      const overlap = layout.button.left < overlay.right && layout.button.right > overlay.left
        && layout.button.top < overlay.bottom && layout.button.bottom > overlay.top;
      expect(overlap, `Nút tải ảnh bị lớp điều hướng/trợ lý che ở ${width}px`).toBe(false);
    }
    // Chụp bố cục sau khi các toast tạo dữ liệu kiểm thử tự ẩn, tránh che nội dung.
    await expect(page.locator('.toasts')).toBeHidden({ timeout: 8000 });
    await page.screenshot({ path: `test-results/creative-studio-${width}.png` });
  }
  // Trả viewport về điện thoại trước khi dùng điều hướng dưới đáy cho các bước E2E.
  await page.setViewportSize({ width: 393, height: 852 });
  // Canvas AI workflow: AI brief controls are present and can receive a photo without mutating the source.
  await mo(page, 'Giới thiệu nhà xe');
  await page.getByRole('tab', { name: 'Creative Studio · Canvas', exact: true }).click();
  // Trên điện thoại, AI nằm trong tab công cụ riêng; mở tab trước khi kiểm tra các thao tác AI.
  await page.getByRole('navigation', { name: 'Công cụ Canvas trên điện thoại' }).getByRole('button', { name: 'Trợ lý AI' }).click();
  await expect(page.getByRole('button', { name: 'AI lên ý tưởng và đưa vào Canvas' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Thêm ảnh xe thật' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chọn ảnh từ thư viện nhà xe' })).toBeVisible();
  const photoLibraryDialog = page.getByRole('dialog', { name: 'Chọn ảnh từ thư viện nhà xe' });
  const libraryStatus = photoLibraryDialog.getByRole('status');

  // a) Thư viện còn rỗng: mở được, báo rõ chưa có ảnh, không treo.
  await page.getByRole('button', { name: 'Chọn ảnh từ thư viện nhà xe' }).click();
  await expect(photoLibraryDialog).toBeVisible();
  await expect(libraryStatus).toContainText('Thư viện chưa có ảnh', { timeout: 10000 });
  await photoLibraryDialog.getByRole('button', { name: 'Đóng' }).click();
  await expect(photoLibraryDialog).toBeHidden();

  // b) Tải một ảnh thật lên Thư viện ảnh nhà xe (luồng tải ảnh hiện có, không đổi).
  await page.getByRole('tab', { name: 'Thư viện ảnh nhà xe', exact: true }).click();
  // Ảnh 320×200 có mảng màu lớn để đọc lại đúng điểm ảnh trên canvas sau khi chèn.
  const anhXe = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 200;
    const g = c.getContext('2d')!;
    g.fillStyle = '#1e88e5'; g.fillRect(0, 0, 320, 200);
    g.fillStyle = '#e53935'; g.fillRect(0, 0, 40, 40);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  // Nút "Chọn tối đa 10 ảnh" chỉ mở hộp chọn tệp của máy; đưa tệp vào thẳng ô nhập tệp ẩn của thư viện.
  await page.locator('.cp-upload input[type=file]').setInputFiles(
    { name: 'xe-thu-vien.png', mimeType: 'image/png', buffer: Buffer.from(anhXe, 'base64') });
  await expect(page.getByText('Đã lưu 1 ảnh gốc. Ảnh gốc được giữ nguyên.')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.cp-item')).toHaveCount(1);
  await expect(page.locator('.cp-item img')).toHaveAttribute('src', /.+/);

  // c) Canvas: ảnh của đúng nhà xe hiện trong hộp chọn, chọn được và chèn nguyên bản vào Canvas.
  await page.getByRole('tab', { name: 'Creative Studio · Canvas', exact: true }).click();
  await page.getByRole('navigation', { name: 'Công cụ Canvas trên điện thoại' }).getByRole('button', { name: 'Trợ lý AI' }).click();
  await page.getByRole('button', { name: 'Chọn ảnh từ thư viện nhà xe' }).click();
  await expect(photoLibraryDialog).toBeVisible();
  await expect(photoLibraryDialog.locator('.bc-photo-picker-card')).toHaveCount(1, { timeout: 15000 });
  // Hiển thị đúng ảnh: liên kết xem ảnh của Storage là liên kết có chữ ký, và ảnh tải được thật.
  const theAnh = photoLibraryDialog.locator('.bc-photo-picker-card img');
  await expect(theAnh).toHaveAttribute('src', /\/storage\/v1\/object\/sign\/company-photos\//);
  await expect(photoLibraryDialog.locator('.bc-photo-picker-card')).toContainText('xe-thu-vien.png');
  expect(await theAnh.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await page.screenshot({ path: 'test-results/canvas-thu-vien-anh.png' });
  // Đọc màu tại các điểm cố định trên canvas (toạ độ nội bộ 1200×750).
  // Ảnh 320×200 được vẽ trong khung 450×390 tại (700,215): rộng 450, cao ~281, nên vùng dưới y≈551 là khung trắng.
  const docMau = (diem: Record<string, [number, number]>) => page.evaluate((pts) => {
    const c = document.querySelector<HTMLCanvasElement>('canvas.bc-canvas')!;
    const g = c.getContext('2d')!;
    const out: Record<string, string> = {};
    for (const [ten, [x, y]] of Object.entries(pts)) {
      const d = g.getImageData(x, y, 1, 1).data;
      out[ten] = `${d[0]},${d[1]},${d[2]}`;
    }
    return out;
  }, diem);
  const DIEM = {
    anhGocDo: [720, 300] as [number, number],      // góc đỏ của ảnh 320×200 sau khi co vào khung
    anhNenXanh: [925, 400] as [number, number],    // giữa ảnh (nền xanh)
    khungTrang: [900, 580] as [number, number],    // trong khung trắng nhưng dưới ảnh
    ngoaiKhung: [500, 400] as [number, number],    // ngoài khung ảnh xe
  };
  const truoc = await docMau(DIEM);
  await photoLibraryDialog.getByRole('button', { name: 'Dùng ảnh này' }).click();
  // Chèn thành công ⇒ hộp chọn tự đóng và báo rõ ảnh đã vào Canvas.
  await expect(photoLibraryDialog).toBeHidden({ timeout: 20000 });
  // Câu xác nhận nằm trong panel công cụ (trên điện thoại panel này đang thu gọn) → kiểm nội dung, không đòi hiện.
  const xacNhan = page.getByText(/Đã đưa ảnh xe gốc vào Canvas/).first();
  await expect(xacNhan).toBeAttached();
  await expect(xacNhan).toContainText('Ảnh không bị AI chỉnh sửa');
  await page.screenshot({ path: 'test-results/canvas-dien-thoai-sau-khi-chen.png' });
  const sau = await docMau(DIEM);
  // Ảnh gốc được vẽ nguyên bản đúng vị trí: góc đỏ và nền xanh của ảnh xuất hiện trên canvas.
  expect(sau.anhGocDo, 'góc đỏ của ảnh gốc phải xuất hiện đúng vị trí').toBe('229,57,53');
  expect(sau.anhNenXanh, 'nền xanh của ảnh gốc được giữ nguyên').toBe('30,136,229');
  expect(truoc.anhGocDo, 'trước khi chèn, điểm này chưa có ảnh').not.toBe(sau.anhGocDo);
  // Ảnh không bị kéo giãn phủ kín khung: phần dưới khung vẫn là nền khung sáng (khung chỉ vẽ khi đã có ảnh,
  // nên so với ảnh chứ không so với trạng thái trước khi chèn) và khác hẳn màu ảnh.
  const kenh = sau.khungTrang.split(',').map(Number);
  expect(Math.min(...kenh), `nền khung phải sáng, nhận được ${sau.khungTrang}`).toBeGreaterThan(200);
  expect(sau.khungTrang, 'phần khung dưới ảnh không bị ảnh phủ').not.toBe(sau.anhNenXanh);
  // Vùng ngoài khung ảnh xe không bị ảnh làm thay đổi.
  expect(sau.ngoaiKhung, 'ngoài khung ảnh xe giữ nguyên nền banner').toBe(truoc.ngoaiKhung);
  await page.screenshot({ path: 'test-results/canvas-da-chen-anh.png' });
  // d) Mở lại thư viện: liên kết xem ảnh được tạo mới mỗi lần mở (không dùng lại liên kết cũ đã hết hạn).
  await page.getByRole('button', { name: 'Chọn ảnh từ thư viện nhà xe' }).click();
  await expect(photoLibraryDialog.locator('.bc-photo-picker-card')).toHaveCount(1, { timeout: 15000 });
  await expect(photoLibraryDialog.locator('.bc-photo-picker-card img')).toHaveAttribute('src', /\/storage\/v1\/object\/sign\/company-photos\//);
  await photoLibraryDialog.getByRole('button', { name: 'Đóng' }).click();
  await expect(page.getByRole('button', { name: 'AI tạo phông nền' })).toBeVisible();
  await expect(page.getByText(/Ảnh xe được đặt nguyên bản/)).toBeVisible();
  // e) AI Studio thuộc Trung tâm AI, không còn nằm trong mục Giới thiệu nhà xe.
  await expect(page.getByRole('tab', { name: 'AI Studio', exact: true })).toHaveCount(0);
  await mo(page, 'Người dùng');
  // Mở app vào thẳng Bán vé; chuyển sang Người dùng
  await mo(page, 'Người dùng');
  await expect(page.getByRole('heading', { name: 'Thêm người dùng' })).toBeVisible();

  // 4. Tạo chi nhánh
  await mo(page, 'Chi nhánh & phòng vé');
  await page.getByLabel('Mã', { exact: true }).fill('HN');
  await page.getByLabel('Tên', { exact: true }).fill('Hố Nai');
  await page.getByRole('button', { name: 'Thêm chi nhánh' }).click();
  await expect(page.getByRole('heading', { name: 'Chi nhánh (1)' })).toBeVisible();

  // 5. Tạo nhân viên bán vé
  await mo(page, 'Người dùng');
  await page.getByLabel('Họ tên', { exact: true }).fill('Nhân viên bán vé');
  await page.getByLabel('Số điện thoại', { exact: true }).fill('0902000002');
  await page.getByLabel('Mật khẩu ban đầu').fill('nv1234');
  await page.getByRole('combobox', { name: /^Nhóm quyền/ }).selectOption({ label: 'Bán vé' });
  await page.getByRole('button', { name: 'Tạo tài khoản' }).click();
  await expect(page.getByRole('heading', { name: 'Người dùng (2)' })).toBeVisible();
  // Thẻ người dùng giống Lái xe & Nhân viên: bấm thẻ mở nhóm quyền và thao tác
  await page.getByRole('button', { name: 'Xem tài khoản Nhân viên bán vé' }).click();
  await expect(page.getByText('Bán vé · Toàn nhà xe')).toBeVisible();
  // Quyền riêng từng người: ô có từ nhóm hiện tích mờ, tích thêm ô riêng rồi lưu (kiêm nhiệm cộng dồn)
  await page.getByRole('button', { name: 'Phân quyền Nhân viên bán vé' }).click();
  await expect(page.getByLabel('Bán vé: Xem')).toBeChecked();
  await expect(page.getByLabel('Bán vé: Xem')).toBeEnabled();
  await page.getByLabel('Báo cáo: Xem').check();
  await page.getByRole('button', { name: 'Lưu quyền Nhân viên bán vé' }).click();
  await expect(page.getByText('Đã lưu quyền của Nhân viên bán vé')).toBeVisible();
  await expect(page.getByText('Quyền riêng · Toàn nhà xe')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng cửa sổ' }).click();

  // 5b. Cấu hình bán vé: mặc định 5 phút → đổi 7 phút
  await mo(page, 'Cấu hình');
  await page.getByRole('tab', { name: 'Bán vé', exact: true }).click();
  await expect(page.getByLabel('Giữ ghế tại quầy (phút)')).toHaveValue('5');
  await page.getByLabel('Giữ ghế tại quầy (phút)').fill('7');
  await page.getByRole('button', { name: 'Lưu cấu hình bán vé' }).click();
  await expect(page.getByText('Đã lưu cấu hình bán vé')).toBeVisible();

  // 5c. Tạo vai trò tùy chỉnh
  await mo(page, 'Vai trò');
  await page.getByLabel('Nhóm mới').fill('Thu ngân');
  await page.getByRole('button', { name: '+ Tạo nhóm' }).click();
  await expect(page.getByText('Đã tạo nhóm Thu ngân')).toBeVisible();
  await expect(page.getByRole('tab', { name: /^Thu ngân/ })).toHaveAttribute('aria-selected', 'true');
  // Bảng quyền như app cũ: tích ô, tích cả dòng, rồi lưu
  await page.getByLabel('Người dùng: Xem').check();
  await page.getByLabel('Gửi hàng: tất cả').check();
  await expect(page.getByLabel('Gửi hàng: Xóa')).toBeChecked();
  await page.getByRole('button', { name: 'Lưu quyền nhóm Thu ngân' }).click();
  await expect(page.getByText('Đã lưu quyền nhóm Thu ngân')).toBeVisible();

  // 5e. Tuyến: 3 điểm dừng, tuyến Hố Nai – Vũng Tàu, giá toàn tuyến + giá chặng
  await mo(page, 'Tuyến');
  for (const [code, name, kind] of [['HN', 'BX Hố Nai', 'Bến xe'], ['BR', 'Bà Rịa', 'Điểm đón trả']]) {
    await page.getByLabel('Mã điểm').fill(code);
    await page.getByLabel('Tên điểm').fill(name);
    await page.getByLabel('Loại điểm').selectOption({ label: kind });
    await page.getByRole('button', { name: 'Thêm điểm dừng' }).click();
    await expect(page.getByText(`Đã thêm điểm dừng ${name}`)).toBeVisible();
  }
  await page.getByLabel('Mã tuyến').fill('HN-VT');
  await page.getByLabel('Tên tuyến', { exact: true }).fill('Hố Nai – Vũng Tàu');
  await page.getByRole('button', { name: 'Thêm tuyến' }).click();
  await expect(page.getByRole('heading', { name: 'Tuyến (1)' })).toBeVisible();
  await page.getByRole('button', { name: 'Chi tiết' }).click();
  await page.getByRole('button', { name: 'Sửa điểm dừng' }).click();
  await page.getByLabel('Điểm dừng thứ 1').selectOption({ label: 'BX Hố Nai' });
  await page.getByLabel('Điểm dừng thứ 2').selectOption({ label: 'Bà Rịa' });
  await page.getByLabel('Phút từ điểm đầu, điểm 2').fill('60');
  await page.getByRole('button', { name: '+ Thêm điểm' }).click();
  // Điểm chưa có: tạo ngay trong ô chọn điểm của tuyến
  await page.getByLabel('Điểm dừng thứ 3').selectOption({ label: '+ Điểm mới…' });
  await page.getByLabel('Tên điểm mới, điểm 3').fill('BX Vũng Tàu');
  await page.getByLabel('Loại điểm mới, điểm 3').selectOption({ label: 'Bến xe' });
  await page.getByRole('button', { name: 'Tạo điểm' }).click();
  await expect(page.getByText('Đã thêm điểm dừng BX Vũng Tàu')).toBeVisible();
  await expect(page.getByLabel('Điểm dừng thứ 3')).toHaveValue(/.+/);
  await expect(page.getByLabel('Điểm dừng thứ 3').locator('option:checked')).toHaveText('BX Vũng Tàu');
  await page.getByLabel('Phút từ điểm đầu, điểm 3').fill('90');
  await page.getByRole('button', { name: 'Lưu điểm dừng', exact: true }).click();
  await expect(page.getByText('Đã lưu điểm dừng của tuyến')).toBeVisible();
  // Chiều về: điểm dừng đảo ngược, giờ tính lại
  await expect(page.getByText("BX Vũng Tàu → Bà Rịa (+30') → BX Hố Nai (+90')")).toBeVisible();
  // Giá vé trong cửa sổ Sửa tuyến (dưới hành trình): giá toàn tuyến + giá chặng
  await page.locator('li.item', { hasText: 'Hố Nai – Vũng Tàu' }).getByRole('button', { name: 'Sửa', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: '+ Thêm bảng giá' }).first().click();
  await page.getByLabel('Giá, chặng 1').fill('150000');
  await page.getByRole('button', { name: '+ Thêm chặng' }).click();
  await page.getByLabel('Điểm đi, chặng 2').fill('BX Hố Nai');
  await page.getByLabel('Điểm đến, chặng 2').fill('Bà Rịa');
  await page.getByLabel('Giá, chặng 2').fill('120000');
  await page.getByRole('button', { name: 'Lưu', exact: true }).click();
  await expect(page.getByText('Đã lưu bảng giá')).toBeVisible();
  await expect(page.getByRole('row', { name: 'Giá toàn tuyến 150.000' })).toBeVisible();
  await expect(page.getByRole('row', { name: 'BX Hố Nai Bà Rịa 120.000' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Hủy', exact: true }).click();
  await expect(page.getByText('Giá toàn tuyến: 150.000 đ')).toBeVisible();

  // 5f. Loại xe giường nằm + vẽ sơ đồ ghế bằng "Tạo nhanh", đánh dấu chỗ ưu tiên
  await mo(page, 'Xe');
  await page.getByLabel('Mã loại xe').fill('GN6');
  await page.getByLabel('Tên loại xe').fill('Giường nằm 6 chỗ');
  await page.getByLabel('Kiểu xe').selectOption({ label: 'Giường nằm' });
  await page.getByLabel('Chỗ ngồi', { exact: true }).fill('1');
  await page.getByLabel('Chỗ nằm', { exact: true }).fill('6');
  await page.getByRole('button', { name: 'Thêm loại xe' }).click();
  await expect(page.getByText('Đã thêm loại xe Giường nằm 6 chỗ')).toBeVisible();
  await page.getByRole('button', { name: 'Sơ đồ ghế', exact: true }).click();
  await page.getByRole('button', { name: 'Sửa sơ đồ' }).click();
  await page.getByLabel('Số hàng', { exact: true }).fill('3');
  await page.getByLabel('Số cột', { exact: true }).fill('3');
  await page.getByLabel('Cột lối đi').fill('2');
  await page.getByRole('button', { name: 'Tạo nhanh' }).click();
  await page.getByRole('button', { name: 'Chỗ ưu tiên' }).click();
  await page.getByRole('button', { name: /^Tầng 1 hàng 1 cột 1/ }).click();
  await page.getByRole('button', { name: 'Lưu sơ đồ' }).click();
  await expect(page.getByText('Đã lưu sơ đồ ghế')).toBeVisible();
  await expect(page.getByText('Sơ đồ: 6 giường · 6 chỗ bán · 1 chỗ ưu tiên')).toBeVisible();
  // Tên ghế (cả nhà xe): mặc định hiện số 1, 2, 3 như app cũ; chọn "Chữ và số" thì hiện đúng tên ghế đã lưu (A01…)
  await expect(page.getByRole('button', { name: 'Số 1, 2, 3' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Chữ và số' }).click();
  await expect(page.getByText('Cả nhà xe hiện ghế theo chữ và số')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chữ và số' })).toHaveAttribute('aria-pressed', 'true');

  // 5g. Thêm xe: tải ảnh giấy đăng ký (CI không có AI → báo nhập tay), nhập tay, lưu kèm giấy tờ
  const png = { name: 'giay.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') };
  // Mỗi giấy một ảnh khác nhau: máy chủ không cho lưu cùng một tệp cho 2 giấy
  const pngKd = { name: 'giay.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGM4IScHAAK2AQU0pnWqAAAAAElFTkSuQmCC', 'base64') };
  const pngKd2 = { name: 'giay.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQOyEHAAIMAQUtuDZBAAAAAElFTkSuQmCC', 'base64') };
  const pngCccd = { name: 'giay.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQkzsBAAFiAQURG6MhAAAAAElFTkSuQmCC', 'base64') };
  // ngày theo giờ Việt Nam (UTC+7), không theo giờ UTC của máy chạy kiểm thử
  const ngay = (n: number) => new Date(Date.now() + 7 * 3600000 + n * 86400000).toISOString().slice(0, 10);
  await page.getByLabel('Tải ảnh Đăng ký').setInputFiles(png);
  await expect(page.getByText('Chưa cấu hình AI đọc giấy tờ, vui lòng nhập tay')).toBeVisible();
  await page.getByLabel('Đăng ký: Số đăng ký').fill('012345');
  await page.getByRole('textbox', { name: 'Biển số xe' }).fill('51B-123.45');
  await page.getByRole('combobox', { name: /^Loại xe/ }).selectOption({ label: 'Giường nằm 6 chỗ' });
  await page.getByRole('spinbutton', { name: 'Năm sản xuất', exact: true }).fill('2020');
  await page.getByRole('button', { name: 'Lưu xe' }).click();
  await expect(page.getByText('Đã thêm xe 51B-123.45')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Xe (1)', exact: true })).toBeVisible();

  // 5h. Thêm kiểm định sắp hết hạn → cảnh báo; thêm bản mới → bản cũ vào "giấy cũ"
  // Mục Xe giống Lái xe & nhân viên: thẻ theo loại xe, chuông cảnh báo gộp theo xe, ảnh xe
  await expect(page.getByRole('tab', { name: 'Giường nằm 6 chỗ (1)' })).toBeVisible();
  await page.getByRole('button', { name: /^Cảnh báo: \d+ việc cần xử lý của 1 xe$/ }).click();
  await page.getByRole('button', { name: 'Mở hồ sơ xe 51B-123.45' }).click();
  await expect(page.getByRole('dialog', { name: 'Sửa xe 51B-123.45' })).toBeVisible();
  await page.getByLabel('Ảnh xe', { exact: true }).setInputFiles(png);
  await page.getByRole('button', { name: 'Dùng cả ảnh' }).click();
  await expect(page.getByText('Đã lưu ảnh xe', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();
  await expect(page.locator('.veh-card').getByRole('img', { name: 'Ảnh 51B-123.45' })).toBeVisible();
  await page.getByRole('button', { name: 'Sửa xe 51B-123.45' }).click();
  await expect(page.getByRole('dialog', { name: 'Sửa xe 51B-123.45' })).toBeVisible();
  await expect(page.getByText('Số 012345')).toBeVisible();
  await page.getByRole('button', { name: 'Thêm Kiểm định' }).click();
  await page.getByLabel('Tải ảnh Kiểm định').setInputFiles(pngKd);
  await expect(page.getByText('Chưa cấu hình AI đọc giấy tờ, vui lòng nhập tay')).toBeVisible();
  await page.getByLabel('Kiểm định: Có hiệu lực đến').fill(ngay(10));
  await page.getByRole('button', { name: 'Lưu giấy tờ' }).click();
  await expect(page.getByText('Đã lưu Giấy chứng nhận kiểm định (đăng kiểm)')).toBeVisible();
  // Cảnh báo ở chuông (gộp theo xe), bấm biển số mở lại hồ sơ xe
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();
  await page.getByRole('button', { name: /^Cảnh báo: \d+ việc cần xử lý của 1 xe$/ }).click();
  await expect(page.getByText(/Kiểm định: Sắp hết hạn/)).toBeVisible();
  await page.getByRole('button', { name: 'Mở hồ sơ xe 51B-123.45' }).click();
  await page.getByRole('button', { name: 'Thêm Kiểm định' }).click();
  await page.getByLabel('Tải ảnh Kiểm định').setInputFiles(pngKd2);
  await page.getByLabel('Kiểm định: Có hiệu lực đến').fill(ngay(200));
  await page.getByRole('button', { name: 'Lưu giấy tờ' }).click();
  await expect(page.getByRole('button', { name: 'Hiện giấy cũ (1)' })).toBeVisible();
  await expect(page.getByText(/Kiểm định: Sắp hết hạn/)).toHaveCount(0);
  // Đọc lại ảnh đã lưu (CI không có AI → báo nhập tay, vẫn mở ô sửa)
  await page.getByRole('button', { name: 'Đọc lại Kiểm định' }).click();
  await expect(page.getByText('Chưa cấu hình AI đọc giấy tờ, vui lòng nhập tay')).toBeVisible();
  await expect(page.getByRole('button', { name: 'AI đọc lại ảnh đã lưu' })).toBeVisible();
  // Bản in lý lịch phương tiện: tự lấy thông tin xe + các lần kiểm định
  await page.getByRole('button', { name: '🖨 Xem / in lý lịch phương tiện' }).click();
  const llpt = page.locator('.paper-top');
  await expect(llpt.getByRole('heading', { name: 'LÝ LỊCH PHƯƠNG TIỆN KINH DOANH VẬN TẢI', exact: true })).toBeVisible();
  await expect(llpt.getByText('51B-123.45/LLPT')).toBeVisible();
  await expect(llpt.getByText('Lần 2', { exact: true })).toBeVisible();
  await llpt.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(llpt).toHaveCount(0);
  // Hợp đồng thuê xe (xe thuê của cá nhân): đổi sang Xe thuê → lập hợp đồng (CCCD chủ xe bổ sung sau) → cấp số …/HĐTX → PDF vào hồ sơ xe
  const dlx = page.getByRole('dialog', { name: 'Sửa xe 51B-123.45' });
  await dlx.getByLabel('Hình thức sử dụng').selectOption({ label: 'Xe thuê' });
  await dlx.getByRole('button', { name: 'Lưu thông tin xe' }).click();
  await expect(page.getByText('Đã lưu thông tin xe')).toBeVisible();
  await dlx.getByRole('button', { name: '+ Lập hợp đồng thuê xe' }).click();
  const hdx = page.getByRole('dialog', { name: 'Lập hợp đồng thuê xe' });
  await hdx.getByLabel('Họ tên chủ xe').fill('Nguyễn Văn Chủ');
  await hdx.getByLabel('Giá thuê xe 51B-123.45').fill('8000000');
  await hdx.getByLabel('Nghĩa vụ thuế cho thuê tài sản').selectOption('B');
  await hdx.getByRole('button', { name: 'Lập & cấp số' }).click();
  await expect(page.getByText(/Đã lưu hợp đồng \d{3}\/\d{4}\/HĐTX/)).toBeVisible({ timeout: 30_000 });
  await expect(dlx.getByText('Hợp đồng thuê xe / hợp tác kinh doanh')).toBeVisible();
  await dlx.getByRole('button', { name: /^Xem hợp đồng \d{3}\/\d{4}\/HĐTX/ }).click();
  await expect(page.locator('.paper-top').getByText('HỢP ĐỒNG THUÊ XE Ô TÔ').first()).toBeVisible();
  await expect(page.locator('.paper-top').getByText(/8\.000\.000 VNĐ\/tháng/).first()).toBeVisible();
  await page.locator('.paper-top').getByRole('button', { name: 'Đóng', exact: true }).click();
  // Sơ đồ ghế trong cửa sổ xe: thêm ô tài xế + cửa lên xuống (không bán, không tính chỗ)
  const dlg = page.getByRole('dialog', { name: 'Sửa xe 51B-123.45' });
  await dlg.getByRole('button', { name: 'Sửa sơ đồ' }).click();
  await dlg.getByLabel('Số hàng', { exact: true }).fill('4');
  await dlg.getByRole('button', { name: 'Tài xế' }).click();
  await dlg.getByRole('button', { name: /^Tầng 1 hàng 4 cột 1/ }).click();
  await dlg.getByRole('button', { name: 'Cửa lên xuống' }).click();
  await dlg.getByRole('button', { name: /^Tầng 1 hàng 4 cột 3/ }).click();
  await expect(dlg.getByRole('button', { name: 'Tầng 1 hàng 4 cột 1: tài xế TX' })).toBeVisible();
  await dlg.getByRole('button', { name: 'Lưu sơ đồ' }).click();
  await expect(page.getByText('Đã lưu sơ đồ ghế').first()).toBeVisible();
  await expect(page.getByText('Sơ đồ: 6 giường · 6 chỗ bán · 1 chỗ ưu tiên')).toBeVisible();
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 5i. Lái xe: tải CCCD mặt trước + mặt sau, nhập tay (CI không có AI), có ngày vào công ty
  await mo(page, 'Lái xe & nhân viên');
  await page.getByLabel('Tải ảnh CCCD – Mặt trước').setInputFiles(pngCccd);
  await page.getByLabel('Tải ảnh CCCD – Mặt sau').setInputFiles(pngCccd);
  await expect(page.getByText('Chưa cấu hình AI đọc giấy tờ, vui lòng nhập tay')).toBeVisible();
  await page.getByLabel('CCCD: Số CCCD / số định danh cá nhân').fill('079123456789');
  await page.getByLabel('Họ tên', { exact: true }).fill('Nguyễn Văn Tài');
  await page.getByLabel('Ngày vào công ty').fill('2020-03-15');
  await page.getByRole('button', { name: 'Lưu nhân viên' }).click();
  await expect(page.getByText('Đã thêm Nguyễn Văn Tài')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Lái xe & nhân viên (1)' })).toBeVisible();
  await expect(page.locator('.nsx-emp').getByText('GPLX: Chưa có', { exact: true })).toBeVisible();
  // Thẻ chọn theo chức vụ tự sinh từ dữ liệu: Tất cả + Lái xe
  await page.getByRole('tab', { name: 'Lái xe (1)' }).click();
  await expect(page.getByRole('tab', { name: 'Lái xe (1)' })).toHaveAttribute('aria-selected', 'true');
  // Cảnh báo dạng chuông: bấm → danh sách gộp theo từng người
  await page.getByRole('button', { name: /^Cảnh báo: \d+ việc cần xử lý của 1 người$/ }).click();
  await expect(page.getByRole('button', { name: 'Mở hồ sơ Nguyễn Văn Tài' })).toBeVisible();
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();
  // Danh sách: tìm không dấu ra đúng người, chuyển Thẻ / Bảng
  await page.getByLabel('Tìm lái xe, nhân viên').fill('van tai');
  await expect(page.locator('.nsx-emp')).toHaveCount(1);
  await page.getByLabel('Tìm lái xe, nhân viên').fill('khong co ai');
  await expect(page.getByText('Không tìm thấy ai phù hợp.')).toBeVisible();
  await page.getByLabel('Tìm lái xe, nhân viên').fill('');
  await page.getByRole('button', { name: 'Bảng', exact: true }).click();
  await expect(page.locator('.nsx-tbl').getByText('Nguyễn Văn Tài')).toBeVisible();
  // Xem hồ sơ: chỉ xem (không mở form sửa)
  await page.getByRole('button', { name: 'Xem hồ sơ Nguyễn Văn Tài' }).click();
  await expect(page.getByRole('dialog', { name: 'Hồ sơ Nguyễn Văn Tài' }).getByRole('button', { name: 'Sửa hồ sơ' })).toBeVisible();
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();
  await page.getByRole('button', { name: 'Thẻ', exact: true }).click();
  // Tab module: Tổng quan · Sơ đồ tổ chức · In thẻ · Báo cáo nhân sự
  await page.getByRole('tab', { name: 'Tổng quan', exact: true }).click();
  await expect(page.getByText('NHÂN SỰ ĐANG LÀM VIỆC')).toBeVisible();
  await page.getByRole('tab', { name: 'Sơ đồ tổ chức', exact: true }).click();
  await expect(page.locator('.nsx-tree').getByText('Nguyễn Văn Tài')).toBeVisible();
  // Audit giao diện Premium thật trong module Nhân sự (không chỉ kiểm tra CSS toàn cục).
  // Bật lớp Premium trực tiếp trên phiên E2E hiện tại để giữ nguyên phiên đăng nhập và dữ liệu kiểm thử.
  await page.locator('html').evaluate((el) => { (el as HTMLElement).dataset.experience = 'premium'; });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim())).not.toBe('');
  for (const [width, height] of [[390, 844], [820, 1180], [1366, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120);
    const layout = await page.evaluate(() => {
      const visible = (selector: string) => {
        const el = document.querySelector<HTMLElement>(selector);
        if (!el || getComputedStyle(el).display === 'none') return null;
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) };
      };
      return {
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
        moduleTabs: visible('.nsx-mtabs'),
        staffFilters: visible('.nsx-chips'),
        orgChart: visible('.nsx-tree'),
        activeTab: document.querySelector<HTMLElement>('.nsx-mtabs [aria-selected="true"]')?.innerText ?? '',
      };
    });
    expect(layout.document, `Nhân sự Premium tràn ngang ở ${width}px`).toBeLessThanOrEqual(width + 1);
    for (const [name, rect] of [['tab module', layout.moduleTabs], ['lọc chức vụ', layout.staffFilters], ['sơ đồ tổ chức', layout.orgChart]] as const) {
      if (!rect) continue;
      expect(rect.left, `${name} vượt mép trái ở ${width}px`).toBeGreaterThanOrEqual(-1);
      expect(rect.right, `${name} vượt mép phải ở ${width}px`).toBeLessThanOrEqual(width + 1);
    }
    expect(layout.activeTab).toContain('Sơ đồ tổ chức');
    // Dữ liệu kiểm thử có thể không có hàng lãnh đạo; kiểm tra thẻ nhóm nếu không có nút lãnh đạo.
    const orgCard = page.locator('.nsx-node, .nsx-dcol2').first();
    await expect(orgCard).toBeVisible();
    expect(await orgCard.evaluate((el) => getComputedStyle(el).borderRadius), 'Thẻ sơ đồ tổ chức phải nhận style Premium').toBe('15px');
    await choThongBaoTuAn(page);

    await page.screenshot({ path: `test-results/premium-nhan-su-${width}.png` });
  }
  // Audit thêm Dark Mode ở mobile: kiểm tra token nền tối thật sự được áp dụng và không tràn ngang.
  const originalMode = await page.locator('html').getAttribute('data-mode');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('html').evaluate((el) => {
    (el as HTMLElement).dataset.mode = 'dark';
  });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())).toBe('#080f1d');
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'Nhân sự Premium Dark Mode không được tràn ngang').toBeLessThanOrEqual(391);
  await choThongBaoTuAn(page);
  await page.screenshot({ path: 'test-results/premium-nhan-su-dark-390.png' });
  // Trả lại Classic và đúng theme ban đầu để các bước E2E tiếp theo không bị ảnh hưởng.
  await page.locator('html').evaluate((el, mode) => {
    (el as HTMLElement).dataset.experience = 'classic';
    if (mode === null) delete (el as HTMLElement).dataset.mode;
    else (el as HTMLElement).dataset.mode = mode;
  }, originalMode);
  await page.setViewportSize({ width: 393, height: 852 });
  // Chọn kiểu sơ đồ → Áp dụng (lưu cho cả nhà xe) → Về tự động
  await page.getByRole('button', { name: '⚙ Chọn kiểu sơ đồ' }).click();
  await page.getByRole('button', { name: 'Chức vụ', exact: true }).click();
  await page.getByRole('button', { name: 'Áp dụng', exact: true }).click();
  await expect(page.getByText('Đã áp dụng sơ đồ tổ chức')).toBeVisible();
  await page.getByRole('button', { name: '⚙ Chọn kiểu sơ đồ' }).click();
  await page.getByRole('button', { name: 'Về tự động', exact: true }).click();
  await expect(page.getByRole('button', { name: '⚙ Chọn kiểu sơ đồ' })).toBeVisible();
  await page.getByRole('tab', { name: 'In thẻ', exact: true }).click();
  await page.getByRole('button', { name: 'Chọn tất cả', exact: true }).click();
  await page.getByRole('button', { name: '🖨 In 1 thẻ' }).click();
  await expect(page.locator('.paper-top').getByText('THẺ NHÂN VIÊN').first()).toBeVisible();
  await page.locator('.paper-top').getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('tab', { name: 'Báo cáo nhân sự', exact: true }).click();
  await expect(page.locator('.nsx-rep').getByText('Tỷ lệ nghỉ việc')).toBeVisible();
  // Nghỉ phép: ghi đơn → Chờ duyệt → Duyệt ngay trong bảng
  await page.getByRole('tab', { name: 'Nghỉ phép', exact: true }).click();
  await page.getByRole('button', { name: '+ Thêm đơn nghỉ' }).click();
  await page.getByLabel('Nhân viên nghỉ').selectOption({ label: 'Nguyễn Văn Tài' });
  await page.getByLabel('Lý do nghỉ').fill('Về quê');
  // Ngày nghỉ phải là ngày làm việc (Chủ nhật không tính ngày công): nếu hôm nay (giờ Việt Nam) là Chủ nhật thì nghỉ từ ngày mai
  const ngayNghi = ngay(new Date(Date.now() + 7 * 3600000).getUTCDay() === 0 ? 1 : 0);
  await page.getByRole('dialog').getByLabel('Từ ngày', { exact: true }).fill(ngayNghi);
  await page.getByRole('dialog').getByLabel('Đến ngày', { exact: true }).fill(ngayNghi);
  await page.getByRole('button', { name: 'Gửi đơn nghỉ' }).click();
  await expect(page.getByText('Đã gửi đơn nghỉ')).toBeVisible();
  await page.locator('.lvx-tbl').getByRole('button', { name: 'Duyệt', exact: true }).click();
  await expect(page.locator('.lvx-tbl').getByText('Đã duyệt', { exact: true })).toBeVisible();
  // Đơn xin nghỉ phép: tự điền từ đơn + hồ sơ theo mẫu chuẩn
  await page.locator('.lvx-tbl').getByRole('button', { name: 'Đơn', exact: true }).first().click();
  await expect(page.getByText('ĐƠN XIN NGHỈ PHÉP').first()).toBeVisible();
  await expect(page.getByText(/Lý do xin nghỉ:\s*Về quê/).first()).toBeVisible();
  await page.getByRole('button', { name: /Đóng/ }).first().click();
  await page.getByRole('tab', { name: 'Hồ sơ', exact: true }).click();
  // Nhập Excel: xem trước (người mới → Thêm mới), chưa nhập
  await page.getByRole('button', { name: '⬆ Nhập Excel' }).click();
  await page.getByLabel('Chọn file Excel nhân viên').setInputFiles({ name: 'nv.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Họ và tên,Điện thoại,Ngày vào công ty\nTrần Văn Bình,0912345678,01/02/2024\n') });
  await expect(page.getByRole('cell', { name: 'Trần Văn Bình' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nhập 1 dòng' })).toBeEnabled();
  await page.getByRole('button', { name: 'Hủy', exact: true }).click();
  await expect(page.getByRole('button', { name: '⬇ Xuất Excel' })).toBeVisible();
  await page.getByRole('button', { name: 'Xem hồ sơ Nguyễn Văn Tài', exact: true }).click();
  await page.getByRole('dialog', { name: 'Hồ sơ Nguyễn Văn Tài' }).getByRole('button', { name: 'Sửa hồ sơ' }).click();
  // Hồ sơ chia thẻ: Thông tin / Giấy tờ / Hợp đồng lao động / Lý lịch hành nghề
  await page.getByRole('tab', { name: /^Giấy tờ/ }).click();
  await expect(page.getByText('Số 079123456789')).toBeVisible();
  // 5j. Hạng bằng theo loại xe + ghi lý lịch hành nghề (vi phạm)
  await expect(page.getByRole('heading', { name: /^Loại xe được lái/ })).toBeVisible();
  await expect(page.getByText(/Giường nằm 6 chỗ.*Chưa có GPLX hoặc chưa nhập hạng/)).toBeVisible();
  await page.getByRole('tab', { name: /^Lý lịch hành nghề/ }).click();
  await page.getByRole('button', { name: 'Thêm vào lý lịch' }).click();
  await page.getByLabel('Vi phạm: Ngày vi phạm').fill(ngay(-30));
  await page.getByLabel('Vi phạm: Hành vi vi phạm').fill('Dừng đỗ sai quy định');
  await page.getByRole('button', { name: 'Lưu lý lịch', exact: true }).click();
  await expect(page.getByText('Đã lưu lý lịch: Vi phạm')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Lý lịch hành nghề (1)' })).toBeVisible();
  // Bản in lý lịch hành nghề: tự lấy thông tin lái xe + dòng vi phạm vừa ghi
  await page.getByRole('button', { name: '🖨 Xem / in lý lịch hành nghề' }).click();
  const llhn = page.locator('.paper-top');
  await expect(llhn.getByRole('heading', { name: 'LÝ LỊCH HÀNH NGHỀ NGƯỜI LÁI XE', exact: true })).toBeVisible();
  await expect(llhn.getByText('NGUYỄN VĂN TÀI', { exact: true })).toBeVisible();
  await expect(llhn.getByText('Dừng đỗ sai quy định')).toBeVisible();
  await llhn.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(llhn).toHaveCount(0);
  // 5j2. Chữ ký lái xe trong hồ sơ (đang mở trong cửa sổ): chọn ảnh → khung cắt hiện trên cùng → lưu → ảnh chữ ký hiện trong hồ sơ
  // In sơ yếu lý lịch: bản A4 có tên, số CCCD
  await page.getByRole('button', { name: '🖨 In sơ yếu lý lịch' }).click();
  const syll = page.locator('.paper-top');
  await expect(syll.getByRole('heading', { name: 'SƠ YẾU LÝ LỊCH NHÂN VIÊN' })).toBeVisible();
  await expect(syll.getByText('NGUYỄN VĂN TÀI', { exact: true })).toBeVisible();
  await expect(syll.getByText('079123456789', { exact: true })).toBeVisible();
  await syll.getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('tab', { name: 'Công việc & lương' }).click();
  await expect(page.getByRole('dialog').getByText('Ngày vào làm', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Thông tin cá nhân', exact: true }).click();
  await page.getByLabel('Ảnh chữ ký', { exact: true }).setInputFiles({ name: 'chu-ky-lx.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAASwAAACgCAIAAAA5GsY1AAABQ0lEQVR42u3dwRHAIAhFwW8m/bdMqsCMuFuAB5x3hQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOM3qe7qqzJdRtayWXh6ThX+JEEQIIgRECCIERAgiBEQIIgRECCIERAgiBEQIIgRECCIERAgiBEQIIgRECCIERAgiBEQIIgRECNl5s6XV69tQmghhfmkiRGkiRGlxglaEKE2EKM1ZdRGiNBGiNESoNKWJEKUhQqUpTYQoDREqDREqTWmIUGmIUGmIEKUhQqUhQqUpDREqDRHeQGmIUGkwJUKlEXtHFQiW/4IIARGCCAERgggBEYIIARGCCAERgggBEYIIARGCCAERgggBEYIIARGCCAERgggBEYIIARECAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAf6eBC0PFch8MAAAAASUVORK5CYII=', 'base64') });
  await expect(page.getByRole('img', { name: 'Ảnh cần cắt' })).toBeVisible();
  await page.getByRole('button', { name: 'Dùng cả ảnh' }).click();
  await expect(page.getByText('Đã lưu chữ ký', { exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Chữ ký', exact: true })).toBeVisible();
  await expect(page.getByText('Chữ ký này đã có sẵn họ tên', { exact: false })).toBeVisible();
  // 5j3. Ảnh đại diện: tải trong hồ sơ → hiện trong hồ sơ và trên thẻ của lái xe
  await page.getByLabel('Ảnh đại diện', { exact: true }).setInputFiles({ name: 'anh.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAASwAAACgCAIAAAA5GsY1AAABQ0lEQVR42u3dwRHAIAhFwW8m/bdMqsCMuFuAB5x3hQQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOM3qe7qqzJdRtayWXh6ThX+JEEQIIgRECCIERAgiBEQIIgRECCIERAgiBEQIIgRECCIERAgiBEQIIgRECCIERAgiBEQIIgRECNl5s6XV69tQmghhfmkiRGkiRGlxglaEKE2EKM1ZdRGiNBGiNESoNKWJEKUhQqUpTYQoDREqDREqTWmIUGmIUGmIEKUhQqUhQqUpDREqDRHeQGmIUGkwJUKlEXtHFQiW/4IIARGCCAERgggBEYIIARGCCAERgggBEYIIARGCCAERgggBEYIIARGCCAERgggBEYIIARECAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAf6eBC0PFch8MAAAAASUVORK5CYII=', 'base64') });
  await page.getByRole('button', { name: 'Dùng cả ảnh' }).click();
  await expect(page.getByText('Đã lưu ảnh đại diện', { exact: true })).toBeVisible();
  await expect(page.locator('.ava-field img.sc-ava')).toBeVisible();
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();
  await expect(page.locator('.nsx-emp').getByRole('img', { name: 'Ảnh Nguyễn Văn Tài' })).toBeVisible();

  // 5j4. Văn bản: cấp số tự động 001 trở đi, mỗi loại 1 dãy; xem trước bản in
  await mo(page, 'Văn bản');
  await page.getByRole('button', { name: 'Soạn văn bản mới' }).click(); await page.locator('[data-tpl="cong_van"]').click();
  await page.getByLabel('Trích yếu (V/v …)').fill('đăng ký khai thác tuyến');
  await page.getByLabel('Kính gửi (mỗi dòng một nơi)').fill('Sở Xây dựng Đồng Nai');
  await page.getByLabel('Nội dung (mỗi dòng một đoạn)').fill('Công ty xin đăng ký khai thác tuyến.');
  await page.getByLabel('Lưu PDF vào Lưu trữ hồ sơ').uncheck();
  await page.getByRole('button', { name: 'Lưu & cấp số' }).click();
  await expect(page.getByText(/^Đã cấp số 001\/\d{4}\/CV/)).toBeVisible();
  await page.getByRole('button', { name: 'Soạn văn bản mới' }).click(); await page.locator('[data-tpl="qd_bo_nhiem"]').click();
  await page.getByLabel('Người được bổ nhiệm').selectOption({ label: 'Nguyễn Văn Tài' });
  await page.getByLabel('Lưu PDF vào Lưu trữ hồ sơ').uncheck();
  await page.getByRole('button', { name: 'Lưu & cấp số' }).click();
  await expect(page.getByText(/^Đã cấp số 001\/\d{4}\/QĐ/)).toBeVisible();
  await page.getByRole('button', { name: 'Soạn văn bản mới' }).click(); await page.locator('[data-tpl="cong_van"]').click();
  await page.getByLabel('Trích yếu (V/v …)').fill('báo cáo tình hình');
  await page.getByLabel('Lưu PDF vào Lưu trữ hồ sơ').uncheck();
  await page.getByRole('button', { name: 'Lưu & cấp số' }).click();
  await expect(page.getByText(/^Đã cấp số 002\/\d{4}\/CV/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Văn bản (3)' })).toBeVisible();
  await page.getByRole('button', { name: /^Xem văn bản 001\/\d{4}\/QĐ/ }).click();
  const vb = page.locator('.paper-top');
  await expect(vb.getByRole('heading', { name: 'QUYẾT ĐỊNH', exact: true })).toBeVisible();
  await expect(vb.getByText('Về việc bổ nhiệm Người trực tiếp điều hành hoạt động vận tải')).toBeVisible();
  await expect(vb.getByText('NGUYỄN VĂN TÀI', { exact: true })).toBeVisible();
  await vb.getByRole('button', { name: 'Đóng', exact: true }).click();
  // Văn bản tự soạn: mở file Word, ô {…} tự điền theo người được chọn, cấp số chung dãy Quyết định
  await page.getByRole('button', { name: 'Soạn văn bản mới' }).click(); await page.locator('[data-tpl="word_qd"]').click();
  await page.getByLabel('Mở file Word').setInputFiles('e2e/fixtures/van-ban-mau.docx');
  await expect(page.getByRole('textbox', { name: 'Nội dung văn bản' })).toContainText('Về việc khen thưởng {Ông/Bà} {Họ tên}');
  await page.getByLabel('Trích yếu (Về việc …)').fill('Về việc khen thưởng');
  await page.getByLabel('Người liên quan (nếu có)').selectOption({ label: 'Nguyễn Văn Tài' });
  await page.getByLabel('Lưu PDF vào Lưu trữ hồ sơ').uncheck();
  await page.getByRole('button', { name: 'Lưu & cấp số' }).click();
  await expect(page.getByText(/^Đã cấp số 002\/\d{4}\/QĐ/)).toBeVisible();
  await page.getByRole('button', { name: /^Xem văn bản 002\/\d{4}\/QĐ/ }).click();
  await expect(vb.getByText(/Khen thưởng Ông NGUYỄN VĂN TÀI/)).toBeVisible();
  await expect(vb.getByText(/Số: 002\/\d{4}\/QĐ/)).toBeVisible();
  await vb.getByRole('button', { name: 'Đóng', exact: true }).click();
  // QĐ giao nhiệm vụ giám sát ATGT: tự điền người được giao, số chung dãy QĐ, kèm phụ lục
  await page.getByRole('button', { name: 'Soạn văn bản mới' }).click(); await page.locator('[data-tpl="qd_giam_sat"]').click();
  await page.getByLabel('Người được giao nhiệm vụ').selectOption({ label: 'Nguyễn Văn Tài' });
  await page.getByLabel('Lưu PDF vào Lưu trữ hồ sơ').uncheck();
  await page.getByRole('button', { name: 'Lưu & cấp số' }).click();
  await expect(page.getByText(/^Đã cấp số 003\/\d{4}\/QĐ/)).toBeVisible();
  await page.getByRole('button', { name: /^Xem văn bản 003\/\d{4}\/QĐ/ }).click();
  await expect(vb.getByText(/Giao ông: Nguyễn Văn Tài/)).toBeVisible();
  await expect(vb.getByText('PHỤ LỤC 8 – DANH MỤC HỒ SƠ LƯU TRỮ')).toBeVisible();
  await vb.getByRole('button', { name: 'Đóng', exact: true }).click();
  // Đơn xin nghỉ việc + Quyết định thôi việc: tự điền từ hồ sơ, gợi ý ngày nghỉ theo ngày báo trước, sửa tự do, số dãy riêng QĐTV
  await page.getByRole('button', { name: 'Soạn văn bản mới' }).click(); await page.locator('[data-tpl="qd_thoi_viec"]').click();
  await page.getByLabel('Người nghỉ việc').selectOption({ label: 'Nguyễn Văn Tài' });
  await expect(page.getByText('Ngày nghỉ sớm nhất hợp lệ:')).toBeVisible();
  await expect(page.getByLabel(/^Xin nghỉ từ ngày/)).not.toHaveValue('');
  await page.getByLabel('Ghi rõ lý do (nếu cần)').fill('chuyển về quê');
  await page.getByRole('button', { name: '✏️ Sửa tự do đơn' }).click();
  await expect(page.getByRole('textbox', { name: 'Nội dung văn bản' })).toContainText('ĐƠN XIN NGHỈ VIỆC');
  await expect(page.getByRole('textbox', { name: 'Nội dung văn bản' })).toContainText('chuyển về quê');
  await page.getByLabel(/chuyển hồ sơ nhân viên sang/).uncheck();
  await page.getByLabel('Lưu PDF vào Lưu trữ hồ sơ').uncheck();
  await page.getByRole('button', { name: 'Lưu & cấp số' }).click();
  await expect(page.getByText(/^Đã cấp số 001\/\d{4}\/QĐTV/)).toBeVisible();
  await page.getByRole('button', { name: /^Xem văn bản 001\/\d{4}\/QĐTV/ }).click();
  await expect(vb.getByRole('heading', { name: 'ĐƠN XIN NGHỈ VIỆC', exact: true })).toBeVisible();
  await expect(vb.getByText(/Số: 001\/\d{4}\/QĐTV/)).toBeVisible();
  await expect(vb.getByText(/Chấm dứt hợp đồng lao động và giải quyết cho nghỉ việc/)).toBeVisible();
  await vb.getByRole('button', { name: 'Đóng', exact: true }).click();
  // 5j5. Bảng chấm công › Đóng BHXH & lương chuyển khoản theo tháng (đã gộp từ tab Lương): nhập xong tự lưu, mở lại vẫn còn
  await mo(page, 'Lái xe & nhân viên');
  await page.getByRole('tab', { name: 'Bảng chấm công', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Bảng chấm công tháng/ })).toBeVisible();
  await page.locator('details.cc-pay > summary').click();
  await page.getByLabel('Đóng BHXH Nguyễn Văn Tài').check();
  await page.getByLabel('Lương chuyển khoản Nguyễn Văn Tài').fill('7000000');
  await expect(page.getByLabel('Lương chuyển khoản Nguyễn Văn Tài')).toHaveValue('7.000.000');
  await expect(page.locator('.pay-bar').getByText('Đã lưu', { exact: true })).toBeVisible();
  await mo(page, 'Văn bản');
  await mo(page, 'Lái xe & nhân viên');
  await page.getByRole('tab', { name: 'Bảng chấm công', exact: true }).click();
  await page.locator('details.cc-pay > summary').click();
  await expect(page.getByLabel('Lương chuyển khoản Nguyễn Văn Tài')).toHaveValue('7.000.000');
  await expect(page.getByLabel('Đóng BHXH Nguyễn Văn Tài')).toBeChecked();
  // Xác nhận tab Lương độc lập đã được gỡ khỏi Cấu hình, giữ nguyên Dữ liệu (sao lưu & khôi phục)
  await mo(page, 'Cấu hình');
  await expect(page.getByRole('tab', { name: 'Lương', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Dữ liệu', exact: true }).click();
  // Sao lưu & khôi phục (Chủ nhà xe): tải file .json.gz rồi khôi phục lại từ chính file đó (dữ liệu đủ: không thêm dòng nào)
  const slDl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Tải bản sao lưu về máy' }).click();
  const slFile = await (await slDl).path();
  await expect(page.getByText(/^Đã tải bản sao lưu: [\d.]+ dòng dữ liệu/)).toBeVisible();
  await page.getByLabel('Chọn file sao lưu').setInputFiles(slFile!);
  await page.getByRole('dialog').getByRole('button', { name: 'Khôi phục', exact: true }).click();
  await expect(page.getByText('Dữ liệu đang đủ, không có dòng nào cần khôi phục')).toBeVisible({ timeout: 60000 });
  // 5j5b. Bảng chấm công (như app cũ): lái xe chưa có chuyến nằm ở nhóm "Lái xe chưa có lịch chạy", Lương CK lấy từ bảng tháng
  await mo(page, 'Lái xe & nhân viên');
  await page.getByRole('tab', { name: 'Bảng chấm công', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Bảng chấm công tháng/ })).toBeVisible();
  await expect(page.locator('table.cc').getByText('Lái xe chưa có lịch chạy')).toBeVisible();
  await expect(page.locator('table.cc tr', { hasText: 'Nguyễn Văn Tài' }).getByText('7.000.000')).toBeVisible();
  // điện thoại: bảng 31 ngày phải VUỐT NGANG được (không bị cắt cứng bởi overflow-x: hidden)
  for (const w of [360, 390, 430, 820, 1366]) {
    await page.setViewportSize({ width: w, height: 915 });
    const layout = await page.locator('.cc-screen').evaluate((el) => {
      const r = el.getBoundingClientRect();
      const wrap = el.querySelector('.cc-wrap')!;
      const wr = wrap.getBoundingClientRect();
      return {
        screenLeft: Math.round(r.left),
        screenRight: Math.round(r.right),
        wrapLeft: Math.round(wr.left),
        wrapRight: Math.round(wr.right),
        ox: getComputedStyle(wrap).overflowX,
        sw: wrap.scrollWidth,
        cw: wrap.clientWidth,
      };
    });
    expect(layout.screenLeft, `Màn Chấm công lệch trái ở ${w}px`).toBeGreaterThanOrEqual(-1);
    expect(layout.screenRight, `Màn Chấm công tràn mép phải ở ${w}px`).toBeLessThanOrEqual(w + 1);
    expect(layout.wrapLeft, `Khung bảng lệch trái ở ${w}px`).toBeGreaterThanOrEqual(-1);
    expect(layout.wrapRight, `Khung bảng tràn mép phải ở ${w}px`).toBeLessThanOrEqual(w + 1);
    expect(['auto', 'scroll']).toContain(layout.ox);
    if (w <= 430 && layout.sw > layout.cw + 20) {
      await page.locator('.cc-wrap').evaluate((el) => { el.scrollLeft = 9999; });
      await expect.poll(() => page.locator('.cc-wrap').evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      await page.locator('.cc-wrap').evaluate((el) => { el.scrollLeft = 0; });
    }
    await page.screenshot({ path: `test-results/cham-cong-${w}.png` });
  }
  await page.setViewportSize({ width: 412, height: 915 });   // trả lại khung điện thoại cho các bước sau (tab Menu dưới đáy)
  // 5j5c. Giám sát ATGT: ghi sự việc, đóng là vi phạm (tự ghi lý lịch lái xe), báo cáo tháng tự tổng hợp
  await mo(page, 'Giám sát ATGT');
  await page.getByRole('button', { name: '+ Ghi sự việc' }).click();
    await page.getByLabel('Lái xe liên quan').click();
    await page.getByRole('dialog', { name: 'Chọn tài xế' }).getByRole('option', { name: 'Nguyễn Văn Tài', exact: true }).click();
  await page.getByLabel('Nội dung sự việc').fill('Vượt tốc độ 92/80 km/h trên QL51');
  await page.getByRole('button', { name: 'Ghi vào sổ' }).click();
  await expect(page.getByText('Đã ghi vào sổ giám sát')).toBeVisible();
  await page.getByRole('button', { name: 'Đóng sự việc Vượt tốc độ 92/80 km/h trên QL51' }).click();
  await page.getByLabel('Kết luận').selectOption('vi_pham');
  await page.getByRole('button', { name: 'Đóng sự việc', exact: true }).click();
  await expect(page.getByText('Đã đóng · đã ghi Lý lịch hành nghề lái xe')).toBeVisible();
  await page.getByRole('button', { name: 'Báo cáo tháng' }).click();
  const bc = page.locator('.paper-top');
  await expect(bc.getByText(/BÁO CÁO GIÁM SÁT AN TOÀN THÁNG/)).toBeVisible();
  await expect(bc.getByText(/BẢNG TỔNG HỢP VI PHẠM\/CẢNH BÁO/)).toBeVisible();
  await bc.getByRole('button', { name: 'Đóng', exact: true }).click();
  // 5j5c2. Sửa chữa: hạng mục có ĐVT; ô nhập cân đối trên điện thoại và máy tính (không tràn, đủ rộng)
  await mo(page, 'Sửa chữa');
  await page.getByRole('button', { name: '+ Phiếu sửa chữa' }).click();
  const rl = page.locator('.rep-line:not(.rep-head)').first();
  await page.getByLabel('Nội dung 1').fill('THAY NHỚT');
  await page.getByLabel('ĐVT 1').fill('LÍT');
  await rl.locator('.c-sl input').fill('8');
  await rl.locator('.c-dg input').fill('90000');
  await expect(rl.locator('.c-tt b')).toHaveText(/720\.000/);
  const repBoxes = async () => Promise.all(['.c-nd input', '.c-dvt input', '.c-sl input', '.c-dg input'].map(async (c) => (await rl.locator(c).boundingBox())!));
  for (const vp of [{ width: 412, height: 915 }, { width: 820, height: 1180 }, { width: 1366, height: 800 }]) {
    await page.setViewportSize(vp);
    const b = await repBoxes(), rbox = (await page.locator('.rep-lines').boundingBox())!;
    for (const x of b) { expect(x.width).toBeGreaterThan(50); expect(x.x + x.width).toBeLessThanOrEqual(rbox.x + rbox.width + 1); }
    if (vp.width > 720) expect(Math.abs(b[0]!.y - b[3]!.y)).toBeLessThan(4);   // máy tính / máy tính bảng: 1 hàng
    else expect(b[1]!.y).toBeGreaterThan(b[0]!.y + 20);                       // điện thoại: nội dung 1 hàng, ĐVT / SL / giá hàng dưới
    await page.screenshot({ path: `test-results/sua-chua-${vp.width}.png` });
  }
  await page.setViewportSize({ width: 412, height: 915 });
  await page.getByRole('button', { name: 'Lưu phiếu' }).click();
  await expect(page.getByText('THAY NHỚT (x8)')).toBeVisible();
  // danh sách trên điện thoại / máy tính bảng: dạng thẻ, không tràn ngang, nội dung đọc được
  for (const vp of [{ width: 412, height: 915 }, { width: 820, height: 1180 }]) {
    await page.setViewportSize(vp);
    const card = (await page.locator('.rep-table tbody tr').first().boundingBox())!, nd = (await page.locator('.rep-table .c-nd').first().boundingBox())!;
    expect(card.x + card.width).toBeLessThanOrEqual(vp.width);
    expect(nd.width).toBeGreaterThan(card.width * 0.8);
    await page.screenshot({ path: `test-results/ds-sua-chua-${vp.width}.png` });
  }
  await page.setViewportSize({ width: 412, height: 915 });
  // In phiếu sửa chữa A4: hạng mục có ĐVT, tổng, bằng chữ, chữ ký
  await page.locator('.rep-table .c-act').first().getByRole('button', { name: 'In', exact: true }).click();
  const rp = page.locator('.rp-print');
  await expect(rp.getByText('PHIẾU SỬA CHỮA PHƯƠNG TIỆN')).toBeVisible();
  await expect(rp.getByRole('cell', { name: 'THAY NHỚT' })).toBeVisible();
  await expect(rp.getByRole('cell', { name: 'LÍT' })).toBeVisible();
  await expect(rp.getByText(/Bảy trăm hai mươi nghìn đồng/i)).toBeVisible();
  await expect(rp.getByText('Người lập phiếu')).toBeVisible();
  await page.screenshot({ path: 'test-results/in-phieu-sua-chua.png' });
  // in ra đúng 1 tờ A4 (phần màn hình phía sau không đẩy thêm trang trắng)
  // giả lập danh sách dài phía sau (như nhà xe có hàng chục phiếu) để chắc không sinh trang trắng
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'gia-danh-sach-dai'; d.style.height = '6000px'; document.querySelector('main, .content, #root')!.appendChild(d); });
  const rpPdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  await page.evaluate(() => document.getElementById('gia-danh-sach-dai')?.remove());
  const rpPages = [...rpPdf.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)];
  expect(rpPages.length).toBe(1);
  expect(Math.round(Number(rpPages[0]![1]))).toBe(595);
  await page.locator('.lenh-bar').getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('button', { name: 'Sửa', exact: true }).first().click();
  await expect(page.getByLabel('ĐVT 1')).toHaveValue('LÍT');
  await page.getByRole('button', { name: 'Thôi' }).click();
  // 5j5c3. Scan tài liệu: ảnh tờ giấy trắng chụp nghiêng trên nền tối → tự nhận khung, nắn phẳng, xoay, xuất PDF A4 1 trang, in, AI đọc chữ
  await mo(page, 'Scan tài liệu');
  const giay = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 900;
    const g = c.getContext('2d')!; g.fillStyle = '#3b3027'; g.fillRect(0, 0, 1200, 900);
    g.fillStyle = '#f7f7f2'; g.beginPath(); g.moveTo(360, 90); g.lineTo(860, 120); g.lineTo(840, 820); g.lineTo(330, 790); g.closePath(); g.fill();
    g.fillStyle = '#1e3a8a'; g.font = '28px sans-serif'; for (let i = 0; i < 12; i++) g.fillText('LỆNH VẬN CHUYỂN SỐ 26112101', 390, 190 + i * 48);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  await page.getByLabel('Chọn ảnh tài liệu').setInputFiles({ name: 'giay.png', mimeType: 'image/png', buffer: Buffer.from(giay, 'base64') });
  await expect(page.getByRole('button', { name: 'Trang 1', exact: true })).toBeVisible();
  await expect(page.getByText(/Đang nhận khung/)).toHaveCount(0);
  // khung tự nhận nằm trong tờ giấy (không phải toàn ảnh): góc trên trái cách mép trái ảnh ~ 360/1200
  const st = page.locator('.scn-stage'), stBox = (await st.boundingBox())!, c0 = (await st.locator('circle').first().boundingBox())!;
  expect((c0.x + c0.width / 2 - stBox.x) / stBox.width).toBeGreaterThan(0.22);
  await expect(page.locator('.scn-res img')).toBeVisible();
  await page.getByRole('button', { name: '⟳ Xoay phải' }).click();
  await page.getByRole('button', { name: '⟲ Xoay trái' }).click();
  await page.getByLabel('Tên tài liệu').fill('Thu scan');
  const scDl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Tải về máy' }).click();
  const scPdf = readFileSync((await (await scDl).path())!).toString('latin1');
  const scBoxes = [...scPdf.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)];
  expect(scBoxes.length).toBe(1);
  expect(Math.round(Number(scBoxes[0]![1]))).toBe(595);   // A4 dọc
  await page.locator('.scn-ex').getByRole('button', { name: 'In', exact: true }).click();
  await expect(page.locator('.scn-print img')).toHaveCount(1);
  const scPrint = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect([...scPrint.matchAll(/\/MediaBox/g)].length).toBe(1);
  await page.screenshot({ path: 'test-results/scan-in.png' });
  await page.locator('.lenh-bar').getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('button', { name: '🤖 Đọc chữ (AI)' }).click();
  await expect(page.getByText(/AI chưa đọc được/)).toBeVisible({ timeout: 30000 });   // CI không có khóa AI: báo rõ, không treo
  await page.getByRole('dialog').getByRole('button', { name: /Đóng/ }).first().click();
  await page.screenshot({ path: 'test-results/scan-dien-thoai.png', fullPage: true });
  // 5j5d. Nhiên liệu: giá Petrolimex, nhập bồn tự lưu + in phiếu 80mm, in sổ
  await mo(page, 'Nhiên liệu');
  await expect(page.getByText('Giá bán lẻ Petrolimex vùng 1')).toBeVisible();
  await page.getByRole('button', { name: '+ Nhập bồn' }).click();
  await page.getByLabel('Số lít').fill('1000');
  await page.getByLabel(/^Đơn giá/).fill('25000');
  await page.getByRole('button', { name: 'Lưu & in phiếu 80mm' }).click();
  await expect(page.getByText('PHIẾU NHẬP DẦU')).toBeVisible();
  await page.locator('.lenh-overlay').getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('button', { name: 'In sổ' }).click();
  await expect(page.locator('.paper-top').getByText('SỔ NHẬP XUẤT NHIÊN LIỆU', { exact: true })).toBeVisible();
  await page.locator('.paper-top').getByRole('button', { name: 'Đóng', exact: true }).click();
  // 5j6. Hợp đồng lao động: lập HĐ, số 001 tự cấp, lương lấy từ lương chuyển khoản của tháng bắt đầu (sửa được), xem bản in
  const thang = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
  await mo(page, 'Lái xe & nhân viên');
  await page.getByRole('tab', { name: 'Hợp đồng lao động', exact: true }).click();
  await page.getByRole('button', { name: 'Lập HĐ Nguyễn Văn Tài' }).click();
  await page.getByLabel('Từ ngày', { exact: true }).fill(`${thang}-01`);
  await page.getByRole('button', { name: 'Lấy lại' }).click();
  await expect(page.getByLabel('Lương ghi trên hợp đồng')).toHaveValue('7.000.000');
  await page.getByRole('button', { name: 'Lập & cấp số' }).click();
  await expect(page.getByText(/^Đã lập hợp đồng số 001\/\d{4}\/HĐLĐ/)).toBeVisible();
  await page.getByRole('button', { name: 'Xem HĐ Nguyễn Văn Tài' }).click();
  const hd = page.locator('.paper-top');
  await expect(hd.getByText('NGƯỜI LAO ĐỘNG (BÊN B):')).toBeVisible();
  await expect(hd.getByText(/7\.000\.000 đồng\/tháng/).first()).toBeVisible();
  await expect(hd.getByText(/PHỤ LỤC II/)).toBeVisible();
  await hd.getByRole('button', { name: 'Đóng', exact: true }).click();
  // Hợp đồng lao động ngay trong hồ sơ Lái xe & nhân viên: thấy HĐ đã lập, xem trước được
  await page.getByRole('tab', { name: 'Hồ sơ', exact: true }).click();
  await page.getByRole('button', { name: 'Xem hồ sơ Nguyễn Văn Tài', exact: true }).click();
  await page.getByRole('tab', { name: 'Hợp đồng', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Hợp đồng lao động (1)' })).toBeVisible();
  await page.getByRole('button', { name: /^Xem HĐ 001\/\d{4}\/HĐLĐ/ }).click();
  await expect(page.locator('.paper-top').getByText('NGƯỜI LAO ĐỘNG (BÊN B):')).toBeVisible();
  await page.locator('.paper-top').getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();

  // 5k. Điều hành: thêm nốt 23:55 → tự tạo chuyến; xếp xe + lái xe (có cảnh báo → ghi lý do)
  await mo(page, 'Điều hành');
  // Nhập lịch dán từ Vexere: đọc tuyến / giờ / xe / lái xe, xem trước (chưa có chuyến → tạo chuyến mới), không áp dụng
  await page.getByRole('button', { name: 'Thao tác ▾', exact: true }).click();
  await page.getByRole('menuitem', { name: '⇪ Nhập lịch Vexere / Excel' }).click();
  const vxDay = new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh' });
  await page.getByLabel('Nội dung dán từ Vexere').fill(`ĐHX\n${vxDay}\nHố Nai - Vũng Tàu\nChọn loại xe\n1 Chuyến (0 Hủy)\n23:55\n51B-123.45\nNGUYỄN VĂN TÀI\n0% (0 vé: 0 ĐC, 0 T.t, 0 T)\tChưa XB\n`);
  await expect(page.getByText(/Đọc được 1 chuyến, 1 tuyến/)).toBeVisible();
  await expect(page.getByText('Tạo chuyến mới', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();
  await page.getByLabel('Tuyến lịch chạy').selectOption({ label: 'Hố Nai – Vũng Tàu' });
  await page.getByLabel('Giờ xuất bến').fill('23:55');
  await page.getByRole('button', { name: 'Thêm giờ chạy' }).click();
  await page.getByRole('button', { name: 'Lưu lịch chạy' }).click();
  await expect(page.getByText('Đã lưu lịch chạy: 1 giờ, tạo 8 chuyến')).toBeVisible();
  // Trạng thái khóa luôn hiện trên thẻ ở cùng hàng với giờ chạy và số ghế.
  const tripCard = page.getByRole('button', { name: 'Thao tác chuyến 23:55 Hố Nai – Vũng Tàu' });
  const lockIcon = tripCard.locator('.dh-lock-state');
  await expect(lockIcon).toBeVisible();
  await expect(lockIcon).toHaveAttribute('aria-label', 'Chưa khóa sửa');
  // Chạm vào thẻ chuyến → popup thao tác; bộ chọn xếp xe đã nằm sẵn ngay trong popup.
  await tripCard.click();
  await expect(page.locator('.trip-pop')).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(page.locator('.modal-back')).toHaveCount(1);
  await expect(page.locator('.trip-assign-panel')).toBeVisible(); // không mở thêm popup xếp xe chồng lên
  await expect(page.locator('.sss-back')).toHaveCount(0); // bộ chọn xe/lái nằm ngay trong popup, không có lớp bottom-sheet thứ hai
  await expect(page.locator('.trip-current-status')).toContainText('Đang mở');
  await page.getByLabel('Xe', { exact: true }).click();
  await page.getByLabel('Tìm xe theo biển số').fill('123.45'); // tìm được bằng số đuôi
  await page.getByRole('listbox', { name: 'Chọn xe' }).getByRole('option', { name: '51B-123.45', exact: true }).click();
  await expect(page.getByLabel('Xe', { exact: true })).toContainText('51B-123.45');
  // Popup bung giữ lề và chiều cao trong khung ở Mobile / Tablet / Desktop; desktop đủ rộng thì chia 2 cột.
  const viewportBeforeResize = page.viewportSize();
  for (const { width, height } of [{ width: 390, height: 844 }, { width: 390, height: 500 }, { width: 820, height: 1180 }, { width: 1366, height: 900 }]) {
    await page.setViewportSize({ width, height });
    const box = await page.locator('.trip-pop').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height,
        columns: getComputedStyle(document.querySelector('.trip-detail-layout')!).gridTemplateColumns,
        formColumns: getComputedStyle(document.querySelector('.trip-assign-grid')!).gridTemplateColumns };
    });
    expect(box.left, `Popup tràn trái ở ${width}px`).toBeGreaterThanOrEqual(12);
    expect(box.right, `Popup tràn phải ở ${width}px`).toBeLessThanOrEqual(width - 12);
    expect(box.top, `Popup tràn trên ở ${height}px`).toBeGreaterThanOrEqual(0);
    expect(box.bottom, `Popup tràn dưới ở ${height}px`).toBeLessThanOrEqual(height);
    expect(box.height, `Popup vượt 85dvh ở ${height}px`).toBeLessThanOrEqual(height * .85 + 2);
    if (width >= 1024) expect(box.columns.trim().split(/\s+/)).toHaveLength(2);
    expect(box.formColumns.trim().split(/\s+/)).toHaveLength(width >= 640 ? 2 : 1);
    const scrollRoot = page.locator(width >= 1024 ? '.trip-assign-panel' : '.modal-body');
    await scrollRoot.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const actions = await page.locator('.trip-assign-actions').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    });
    expect(actions.top, `Nút thao tác bị khuất phía trên ở ${width}px`).toBeGreaterThanOrEqual(box.top);
    expect(actions.bottom, `Nút thao tác bị khuất phía dưới ở ${width}px`).toBeLessThanOrEqual(box.bottom);
    await expect(page.getByRole('button', { name: 'Lưu xếp xe' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hủy thay đổi' })).toBeVisible();
  }
  if (viewportBeforeResize) await page.setViewportSize(viewportBeforeResize);
  await page.getByRole('button', { name: 'Lái xe', exact: true }).click();
  await page.getByRole('listbox', { name: 'Chọn lái xe' }).getByRole('option', { name: 'Nguyễn Văn Tài', exact: true }).click();
  await expect(page.locator('.multi-chips[aria-label="Lái xe đã chọn"]')).toContainText('Nguyễn Văn Tài');
  await expect(page.getByText('Khả dụng')).toHaveCount(0); // mọi danh sách chọn không còn chữ "Khả dụng"
  const assignmentCalls: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.includes('/rest/v1/rpc/')) assignmentCalls.push(path);
  });
  const assignmentResponsePromise = page.waitForResponse((response) =>
    response.url().includes('/rpc/assign_trip_multi') && response.request().method() === 'POST', { timeout: 30_000 });
  // Hai click đồng bộ trong cùng một lượt event: khóa ref phải chặn RPC trùng.
  await page.getByRole('button', { name: 'Lưu xếp xe' }).evaluate((element) => {
    (element as HTMLButtonElement).click();
    (element as HTMLButtonElement).click();
  });
  let assignmentResponse;
  try {
    assignmentResponse = await assignmentResponsePromise;
  } catch (error) {
    const buttonDisabled = await page.getByRole('button', { name: 'Lưu xếp xe' }).isDisabled().catch(() => null);
    const modalText = await page.locator('.trip-pop').innerText().catch(() => '<đã đóng>');
    throw new Error(`${String(error)}; RPC đã gọi: ${assignmentCalls.join(', ') || '<không có>'}; nút bị khóa: ${buttonDisabled}; popup: ${modalText}`);
  }
  expect(assignmentCalls.filter((path) => path.endsWith('/assign_trip_multi'))).toHaveLength(1);
  const assignmentResult = await assignmentResponse.json().catch(() => null) as { saved?: boolean; warnings?: unknown } | null;
  expect(assignmentResponse.ok(), `RPC xếp xe lỗi: ${JSON.stringify(assignmentResult)}`).toBe(true);
  // Quy tắc hiện hành (migration 20261219190000): xếp xe không kiểm tra GPLX/hồ sơ, lưu thẳng, không cảnh báo.
  expect(assignmentResult?.saved, `Xếp xe phải lưu thẳng theo quy tắc mới: ${JSON.stringify(assignmentResult)}`).toBe(true);
  await expect(page.getByText('Đã xếp xe cho chuyến')).toBeVisible();
  await expect(page.locator('.trip-pop')).toHaveCount(0); // xếp thành công thì popup tự đóng
  const assignedTrip = page.locator('.rc-grid').getByRole('button', { name: /23:55 Hố Nai – Vũng Tàu$/ });
  await expect(assignedTrip).toHaveClass(/\bok\b/);
  await expect(assignedTrip.locator('.rc-pl')).toHaveAttribute('title', '51B-123.45');
  await expect(assignedTrip.locator('.rc-dr')).toContainText('Nguyễn Văn Tài');
  // Vexere: giờ không có tài xế → áp dụng là xóa chuyến; bản dán sau có tài xế → khôi phục và cập nhật lại
  await page.getByRole('button', { name: 'Thao tác ▾', exact: true }).click();
  await page.getByRole('menuitem', { name: '⇪ Nhập lịch Vexere / Excel' }).click();
  await page.getByLabel('Nội dung dán từ Vexere').fill(`ĐHX\n${vxDay}\nHố Nai - Vũng Tàu\nChọn loại xe\n1 Chuyến (0 Hủy)\nĐổi giờ23:55\nChuyến bán véChuyến chở hàng\nGhế ngồi 14 chỗ\n0% (0 vé: 0 ĐC, 0 T.t, 14 T)\tChưa XB\n`);
  await expect(page.getByText('Không có tài xế: sẽ xóa chuyến này', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^✔ Áp dụng các dòng đã chọn/ }).click();
  await expect(page.getByText(/xóa 1 chuyến không có tài xế/)).toBeVisible();
  await page.getByLabel('Nội dung dán từ Vexere').fill(`ĐHX\n${vxDay}\nHố Nai - Vũng Tàu\nChọn loại xe\n1 Chuyến (0 Hủy)\nĐổi giờ23:55\nChuyến bán véChuyến chở hàng\nVị trí xe\n51B-123.45\nGhế ngồi 14 chỗ\nNGUYỄN VĂN TÀI\n0% (0 vé: 0 ĐC, 0 T.t, 14 T)\tChưa XB\n`);
  await expect(page.getByText('Chuyến đã xóa trước đó, nay có tài xế: khôi phục và cập nhật', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^✔ Áp dụng các dòng đã chọn/ }).click();
  await expect(page.getByText(/khôi phục 1 chuyến/)).toBeVisible();
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();
  await expect(page.getByRole('button', { name: /23:55 Hố Nai – Vũng Tàu$/ })).toHaveClass(/\bok\b/);   // ô 23:55 đủ xe + lái

  // 5l. In lệnh vận chuyển: cấu hình hậu tố TGTP, bấm "In lệnh" → bản in đúng mẫu, số lệnh theo quy ước
  await mo(page, 'Cấu hình');
  await page.getByLabel('Tên pháp lý (theo đăng ký kinh doanh)').fill('Công ty TNHH MTV Tường Gia Thịnh Phát');
  await page.getByLabel('Số CCCD giám đốc').fill('031073026942');
  await page.getByLabel('Số GPKD vận tải').fill('1265/GPKDVT');
  await page.getByLabel('Ảnh Chữ ký giám đốc').setInputFiles(png);
  await page.getByRole('button', { name: 'Dùng cả ảnh' }).click();
  await expect(page.getByText('Đã lưu ảnh')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bỏ ảnh' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Lưu thông tin công ty' }).click();
  await expect(page.getByText('Đã lưu thông tin công ty')).toBeVisible();
  await page.getByRole('tab', { name: 'Điều hành', exact: true }).click();
  await page.getByLabel('Hậu tố số lệnh (viết tắt công ty)').fill('TGTP');
  await page.getByLabel('Họ tên người ký lệnh').fill('Hà Văn Thịnh');
  await page.getByRole('button', { name: 'Lưu cấu hình lệnh vận chuyển' }).click();
  await expect(page.getByText('Đã lưu cấu hình lệnh vận chuyển')).toBeVisible();
  await mo(page, 'Điều hành');
  await page.evaluate(() => { window.print = () => {}; });
  await page.getByRole('button', { name: 'Thao tác chuyến 23:55 Hố Nai – Vũng Tàu' }).click();
  await page.getByRole('button', { name: 'In lệnh 23:55 Hố Nai – Vũng Tàu' }).click();
  // lệnh 4 lượt: lượt đi 1 là chuyến đang chọn (lấy theo lịch xếp), chỉnh tay giờ lượt về 1 rồi cấp
  await page.getByRole('button', { name: 'Chỉnh lượt' }).click();
  await expect(page.getByLabel('Chuyến Lượt đi 1')).not.toHaveValue('');
  await page.getByLabel('Giờ Lượt về 1').fill('12:30');
  await page.getByRole('button', { name: 'Cấp lệnh & in' }).click();
  await expect(page.getByRole('heading', { name: 'LỆNH VẬN CHUYỂN' })).toBeVisible();
  await expect(page.getByText(/Số: 2355-\d{8}-345\/LVC-TGTP/)).toBeVisible();
  await expect(page.locator('.lenh').getByText('Lượt đi', { exact: true })).toHaveCount(1);
  await expect(page.locator('.lenh').getByText('Lượt về', { exact: true })).toHaveCount(1);
  await expect(page.locator('.lenh .lenh-blank', { hasText: '12:30' })).toHaveCount(1);
  const lvcPdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect([...lvcPdf.matchAll(/\/MediaBox/g)].length).toBe(1);   // 4 lượt vừa 1 tờ A4
  await page.screenshot({ path: 'test-results/lenh-4-luot.png' });
  await expect(page.locator('.lenh').getByText('51B-123.45')).toBeVisible();
  await expect(page.locator('.lenh').getByText('CÔNG TY TNHH MTV TƯỜNG GIA THỊNH PHÁT')).toBeVisible();
  await page.getByRole('button', { name: 'Đóng', exact: true }).click();
  // Số lệnh nằm trong popup thao tác của chuyến (chạm thẻ chuyến)
  await page.getByRole('button', { name: 'Thao tác chuyến 23:55 Hố Nai – Vũng Tàu' }).click();
  await expect(page.getByText(/Lệnh số 2355-\d{8}-345\/LVC-TGTP/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();

  // 5m. Bán vé: gắn loại xe cho nốt → bán vé ngày mai ghế A01, thu tiền mặt, in vé, danh sách khách
  await mo(page, 'Điều hành');
  await page.getByLabel('Tuyến lịch chạy').selectOption({ label: 'Hố Nai – Vũng Tàu' });
  await page.getByLabel('Loại xe nốt 23:55').selectOption({ label: 'Giường nằm 6 chỗ' });
  await page.getByRole('button', { name: 'Lưu lịch chạy' }).click();
  await expect(page.getByText('Đã lưu lịch chạy: 1 giờ, tạo 0 chuyến')).toBeVisible();
  await mo(page, 'Bán vé');
  await pickDay(page, ngay(1));
  await page.getByLabel('Tuyến', { exact: true }).selectOption({ label: 'Hố Nai – Vũng Tàu' });
  await page.getByRole('button', { name: 'Chuyến 23:55 Hố Nai – Vũng Tàu' }).click();
  await page.getByRole('button', { name: 'Ghế A01 trống' }).click();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(page.getByRole('heading', { name: 'Đơn vé · 1 ghế · 150.000 đ' })).toBeVisible();
  await page.getByLabel('Số điện thoại khách').fill('0912345678');
  await page.getByLabel('Tên khách').fill('Chị Lan');
  await expect(page.getByRole('complementary', { name: 'Xem trước vé K80' })).toContainText('Chị Lan');
  await page.evaluate(() => { window.print = () => {}; });
  await page.getByRole('button', { name: 'Thu tiền + in vé' }).click();
  await expect(page.getByText(/Đã bán vé [A-Z0-9]{6} · thu 150\.000 đ/)).toBeVisible();
  await expect(page.getByText('VÉ XE KHÁCH')).toBeVisible();
  await page.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(page.getByText(/Tôi thu hôm nay: tiền mặt 150\.000 đ/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ghế A01 trống' })).toHaveCount(0);
  // Điện thoại 390px: màn Bán vé không tràn ngang, sơ đồ ghế vừa màn hình
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: 'Sơ đồ ghế' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const seatBox = (await page.getByRole('button', { name: 'Ghế A02 trống' }).boundingBox())!;
  expect(seatBox.x + seatBox.width).toBeLessThanOrEqual(390);
  // sơ đồ ghế trải gần hết bề ngang màn hình (không co về một nửa)
  const grid = (await page.locator('.vx-seats').first().boundingBox())!;
  expect(grid.width).toBeGreaterThan(300);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('tab', { name: /^Hành khách/ }).click();
  await expect(page.getByText('Chị Lan')).toBeVisible();
  // Tìm vé theo số điện thoại (như app cũ): bấm kết quả mở đúng vé
  await page.getByLabel('Tìm vé', { exact: true }).fill('345678');
  await expect(page.getByText(/Tìm thấy \d+ vé/)).toBeVisible();
  await page.locator('.qs-inline').getByRole('button', { name: /Ghế A01 · Chị Lan · 0912345678/ }).click();
  await expect(page.getByRole('dialog').getByLabel('Tên khách')).toHaveValue('Chị Lan');
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng cửa sổ' }).click();
  // Gửi hàng: chọn tuyến / chuyến như Bán vé, điểm gửi – nhận theo thứ tự tuyến, xem trước và in phiếu K80
  await page.getByRole('button', { name: 'Gửi hàng', exact: true }).click();
  // ô Tuyến luôn có đủ tuyến (kể cả ngày chưa có chuyến)
  await expect(page.getByLabel('Tuyến', { exact: true }).locator('option', { hasText: 'Vũng Tàu – Hố Nai' })).toHaveCount(1);
  await pickDay(page, ngay(1));
  // chọn tuyến là tự chọn chuyến sắp chạy của tuyến
  await page.getByLabel('Tuyến', { exact: true }).selectOption({ label: 'Hố Nai – Vũng Tàu' });
  await expect(page.locator('.gh-cur')).toContainText('23:55');
  // Kiểu chọn tuyến bằng thẻ (như app cũ), không có "Tất cả tuyến"
  await page.getByRole('button', { name: 'Thẻ tuyến' }).click();
  await expect(page.getByRole('button', { name: /^HỐ NAI – VŨNG TÀU\s*\d+ chuyến/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Ô chọn' }).click();
  // Đổi tuyến/chuyến: điểm gửi – nhận về mặc định rỗng, không tự điền đầu tuyến (BX HỐ NAI)
  await expect(page.getByLabel('Gửi tại')).toHaveValue('');
  await expect(page.getByLabel('Nhận tại')).toHaveValue('');
  await page.getByLabel('Gửi tại').fill('BX Hố Nai');
  await page.getByLabel('Nhận tại').fill('BX Vũng Tàu');
  await page.getByLabel('SĐT người gửi', { exact: true }).fill('0911111111');
  await page.getByLabel('Tên người gửi', { exact: true }).fill('Người Gửi Một');
  await page.getByLabel('SĐT người nhận', { exact: true }).fill('0922222222');
  await page.getByLabel('Tên người nhận', { exact: true }).fill('Người Nhận Một');
  await page.getByLabel('Hàng gì').fill('1 thùng trái cây');
  await page.getByLabel('Cân nặng (kg)').fill('2.5');
  await page.getByLabel('Giá trị khai báo (đồng)').fill('500000');
  await page.getByLabel('Thu hộ (COD, đồng)').fill('70000');
  await page.getByLabel('Ghi chú', { exact: true }).fill('ghi chú phiếu một');
  await page.getByLabel('Đơn giá / kiện (đồng)').fill('30000');
  // Người trả cước không còn mặc định: cả hai thao tác phải bị chặn trước khi chọn.
  await expect(page.getByRole('button', { name: 'Nhận hàng', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Nhận hàng + In K80', exact: true })).toBeDisabled();
  await page.getByLabel('Người trả cước').selectOption('nguoi_gui');
  await page.getByLabel('Thu cước bằng').selectOption('chuyen_khoan');
  await expect(page.getByLabel('Thành tiền (đồng)')).toHaveValue('30.000');
  const pv = page.getByRole('complementary', { name: 'Xem trước phiếu K80' });
  await expect(pv).toContainText('PHIẾU GỬI HÀNG');
  await expect(pv).toContainText('1 thùng trái cây');
  await expect(pv).toContainText('23:55');
  await page.evaluate(() => { window.print = () => {}; });
  const createRequestPromise = page.waitForRequest((request) =>
    request.url().includes('/rest/v1/rpc/create_shipment') && request.method() === 'POST');
  const createResponsePromise = page.waitForResponse((response) =>
    response.url().includes('/rest/v1/rpc/create_shipment') && response.request().method() === 'POST');
  const shipmentReadPromise = page.waitForResponse((response) =>
    response.url().includes('/rest/v1/shipments?') && response.request().method() === 'GET');
  await page.getByRole('button', { name: 'Nhận hàng + in K80' }).click();
  const createRequest = await createRequestPromise;
  const rpcBody = createRequest.postDataJSON() as { p?: { fee?: unknown; trip_id?: unknown } };
  expect(rpcBody.p?.fee).toBe(30000);
  expect(Number.isInteger(rpcBody.p?.fee)).toBe(true);
  const createResponse = await createResponsePromise;
  const createdRaw = await createResponse.json() as { code?: string } | { code?: string }[];
  const created = Array.isArray(createdRaw) ? createdRaw[0] : createdRaw;
  expect(created?.code).toBeTruthy();
  const shipmentRead = await shipmentReadPromise;
  const savedRows = await shipmentRead.json() as { code: string; fee: number; trip_id: string | null }[];
  const saved = savedRows.find((row) => row.code === created.code);
  expect(saved, 'GET shipments phải trả đúng phiếu vừa tạo').toBeTruthy();
  expect(saved?.fee).toBe(30000);
  expect(Number.isInteger(saved?.fee)).toBe(true);
  expect(saved?.trip_id).toBe(rpcBody.p?.trip_id);
  await expect(page.getByText(/^Đã nhận hàng, phiếu /)).toBeVisible();
  await expect(page.locator('.ve-list').getByText('PHIẾU GỬI HÀNG')).toBeVisible();
  // In nhiệt như app cũ: lề 0 (không in ngày giờ / địa chỉ web), khổ 80mm, chiều dài vừa đúng nội dung phiếu, mỗi phiếu 1 trang
  await expect(page.getByText(/^Dài dự kiến:/)).toBeVisible();
  await page.getByRole('button', { name: 'In lại' }).click();
  const pages = await page.evaluate(() => [...document.querySelectorAll('style')]
    .flatMap((x) => [...(x.textContent ?? '').matchAll(/@page tpg0\{size:80mm (\d+)mm;margin:0\}/g)]));
  expect(pages.length).toBeGreaterThan(0);
  // Sau lần in tự động và bấm "In lại", có thể còn rule cũ nếu môi trường test giả lập window.print.
  // PDF dùng rule mới nhất, vì vậy so sánh với @page cuối cùng thay vì rule đầu tiên.
  const len = Number(pages.at(-1)![1]);
  expect(len).toBeGreaterThan(40);
  expect(len).toBeLessThan(250);                                  // không kéo giấy dài cố định
  // page.pdf() và nút "In lại" (window.print) có thể đưa viewport về 1280px (CI đo: sau đó sidebar hiện, thanh tab dưới đáy ẩn).
  // Lưu viewport điện thoại và khôi phục bằng hai bước (Playwright cache kích thước đã đặt, đặt lại đúng số cũ là no-op).
  const vp = devices['Pixel 7'].viewport!;
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  await page.setViewportSize({ width: vp.width, height: vp.height + 1 });
  await page.setViewportSize(vp);
  expect(await page.evaluate(() => window.innerWidth)).toBe(vp.width);
  const boxes = [...pdf.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
  expect(boxes.length).toBe(1);                                   // 1 phiếu = 1 trang, không trang trắng
  expect(Math.abs(boxes[0]![0] - 226.77)).toBeLessThan(2);        // rộng 80mm
  // dài đúng chiều dài đã tính (thông báo ghi số liệu để chẩn đoán khi lệch)
  expect(Math.abs(boxes[0]![1] - (len * 72) / 25.4), `PDF cao ${boxes[0]![1]}pt, len ${len}mm = ${((len * 72) / 25.4).toFixed(1)}pt, boxes ${JSON.stringify(boxes)}`).toBeLessThan(2);
  await page.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(page.getByRole('button', { name: /^In phiếu / })).toHaveCount(1);
  // Sau khi lưu phiếu 1: form sạch toàn bộ (điểm gửi/nhận, khách, hàng, tiền, người trả cước, COD, ghi chú) nhưng chuyến 23:55 còn nguyên
  await expect(page.locator('.gh-cur')).toContainText('23:55');
  await expect(page.getByLabel('Gửi tại')).toHaveValue('');
  await expect(page.getByLabel('Nhận tại')).toHaveValue('');
  await expect(page.getByLabel('SĐT người gửi', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Tên người gửi', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('SĐT người nhận', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Tên người nhận', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Hàng gì')).toHaveValue('');
  await expect(page.getByLabel('Số kiện')).toHaveValue('1');
  await expect(page.getByLabel('Đơn giá / kiện (đồng)')).toHaveValue('');
  await expect(page.getByLabel('Thành tiền (đồng)')).toHaveValue('');
  await expect(page.getByLabel('Cân nặng (kg)')).toHaveValue('');
  await expect(page.getByLabel('Giá trị khai báo (đồng)')).toHaveValue('');
  await expect(page.getByLabel('Người trả cước')).toHaveValue('');
  await expect(page.getByLabel('Thu hộ (COD, đồng)')).toHaveValue('');
  await expect(page.getByLabel('Ghi chú', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Nhận hàng', exact: true })).toBeDisabled();
  // Lập phiếu thứ hai cùng chuyến trên khung tablet: phương thức thu về mặc định tiền mặt (phiếu 1 đã chọn chuyển khoản)
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.getByLabel('Gửi tại').fill('BX Hố Nai');
  await page.getByLabel('Nhận tại').fill('Bà Rịa');
  await page.getByLabel('SĐT người gửi', { exact: true }).fill('0933333333');
  await page.getByLabel('SĐT người nhận', { exact: true }).fill('0944444444');
  await page.getByLabel('Hàng gì').fill('hàng phiếu hai');
  await page.getByLabel('Số kiện').fill('2');
  await page.getByLabel('Đơn giá / kiện (đồng)').fill('10000');
  await page.getByLabel('Người trả cước').selectOption('nguoi_gui');
  await expect(page.getByLabel('Thu cước bằng')).toHaveValue('tien_mat');
  await expect(page.getByLabel('Thành tiền (đồng)')).toHaveValue('20.000');
  await page.getByRole('button', { name: 'Nhận hàng', exact: true }).click();
  await expect(page.getByText(/^Đã nhận hàng, phiếu /)).toBeVisible();
  await expect(page.getByRole('button', { name: /^In phiếu / })).toHaveCount(2);
  await expect(page.getByLabel('Gửi tại')).toHaveValue('');
  await expect(page.getByLabel('Hàng gì')).toHaveValue('');
  await expect(page.getByLabel('Số kiện')).toHaveValue('1');
  await expect(page.locator('.gh-cur')).toContainText('23:55');
  await page.setViewportSize(vp);
  // Đổi tuyến: dữ liệu chưa lưu không mang sang; quay lại tuyến cũ thì chuyến 23:55 được chọn lại và form vẫn sạch
  await page.getByLabel('SĐT người gửi', { exact: true }).fill('0955555555');
  await page.getByLabel('Hàng gì').fill('hàng chưa lưu');
  await page.getByLabel('Ghi chú', { exact: true }).fill('không mang sang tuyến khác');
  await page.getByLabel('Tuyến', { exact: true }).selectOption({ label: 'Vũng Tàu – Hố Nai' });
  await expect(page.locator('.gh-cur')).toContainText('Chưa chọn chuyến');
  await expect(page.getByLabel('SĐT người gửi', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Hàng gì')).toHaveValue('');
  await expect(page.getByLabel('Ghi chú', { exact: true })).toHaveValue('');
  await page.getByLabel('Tuyến', { exact: true }).selectOption({ label: 'Hố Nai – Vũng Tàu' });
  await expect(page.locator('.gh-cur')).toContainText('23:55');
  await expect(page.getByLabel('Gửi tại')).toHaveValue('');
  await expect(page.getByLabel('Nhận tại')).toHaveValue('');
  await expect(page.getByLabel('Hàng gì')).toHaveValue('');

  // 5n. Chuyển khoản QR, nhân viên xác nhận thủ công
  await mo(page, 'Cấu hình');
  await expect(page.getByRole('button', { name: 'Đọc lại Giấy phép kinh doanh vận tải' })).toBeDisabled();   // chưa có ảnh

  // 5m2. Nhập dữ liệu từ app cũ (file sao lưu .json): xem trước → nhập → nhập lại không trùng; khóa trong file bị bỏ qua
  const px = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const backup = { buffer: Buffer.from(JSON.stringify({
    _app: 'nhaxe', settings: { ai: { key: 'KHONG-DUOC-LUU' } },
    employees: [{ id: 'e1', ma: 'NV001', ten: 'Lê Văn Cũ', sdt: '0911 222 333', ngayVao: '2019-05-01', gioiTinh: 'Nam', trangThai: 'Đang làm',
                  cccd: '012345678901', cccdTruoc: `data:image/png;base64,${px}`, bangHang: 'D', bangSo: '790123456789', bangHetHan: '2030-01-01' }],
    vehicles: [{ id: 'v1', bks: '60B-999.99', loai: 'Hyundai', soCho: 6, kdSo: 'KD001', hhDangKiem: ngay(300), dangKiem: 'nxdrv:abc' }],
  })), name: 'Sao luu.json', mimeType: 'application/json' };
  await page.getByRole('tab', { name: 'Dữ liệu', exact: true }).click();
  await page.getByLabel('File sao lưu app cũ').setInputFiles(backup);
  await expect(page.getByText(/Nhân viên: 1 mới, 0 đã có · 2 giấy tờ/)).toBeVisible();
  await page.getByLabel('Loại xe cho Hyundai 6 chỗ').selectOption({ label: 'Giường nằm 6 chỗ' });
  // Nút cuối form dài: cuộn vào giữa viewport trước khi bấm — nếu nằm sát đáy viewport mobile
  // thì bị nút nổi Hỏi AI (.ai-fab) / thanh tab đáy (.mtab-bar) che, Playwright không bấm được
  // (bằng chứng CI run 966a521: hit-target fail vô hạn tới timeout test).
  const nutNhapDuLieu = page.getByRole('button', { name: 'Nhập dữ liệu' });
  await nutNhapDuLieu.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  // Chẩn đoán hình học thật trên CI (đính kèm text vào báo cáo JSON → annotation) để xác định
  // vì sao nút vẫn bị che sau khi cuộn: vị trí nút/băng đáy, cái gì đè tại điểm click,
  // phạm vi cuộn, zoom, khóa cuộn, danh sách container cuộn.
  const geo = await nutNhapDuLieu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const bar = document.querySelector('.mtab-bar')?.getBoundingClientRect();
    const fab = document.querySelector('.ai-fab')?.getBoundingClientRect();
    const doc = document.documentElement;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const tren = document.elementFromPoint(cx, cy);
    const khang: string[] = [];
    for (let e: HTMLElement | null = el.parentElement; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (/(auto|scroll)/.test(s.overflowY)) khang.push(`${e.tagName}.${e.className} oy=${s.overflowY} top=${Math.round(e.getBoundingClientRect().top)} h=${Math.round(e.getBoundingClientRect().height)}`);
    }
    return JSON.stringify({
      nut: { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), cao: Math.round(r.height), tam: [Math.round(cx), Math.round(cy)] },
      mtab: bar ? { top: Math.round(bar.top), bottom: Math.round(bar.bottom) } : null,
      fab: fab ? { top: Math.round(fab.top), bottom: Math.round(fab.bottom), left: Math.round(fab.left), right: Math.round(fab.right) } : null,
      trenTaiTam: tren ? `${tren.tagName}.${tren.className}` : null,
      vh: window.innerHeight, scrollY: Math.round(window.scrollY),
      scrollHeight: doc.scrollHeight, clientHeight: doc.clientHeight,
      zoom: getComputedStyle(document.documentElement).getPropertyValue('--ux-zoom') || '(1)',
      bodyOverflow: document.body.style.overflow || '(thuong)',
      khangCuon: khang.slice(0, 6),
    });
  });
  await test.info().attach('chan-doan-geo', { contentType: 'text/plain', body: geo });
  await bamNutCuoiForm(nutNhapDuLieu);
  await expect(page.getByText('Đã nhập 1 nhân viên, 1 xe, 3 giấy tờ').first()).toBeVisible();
  await page.getByLabel('File sao lưu app cũ').setInputFiles(backup);
  await expect(page.getByText(/Nhân viên: 0 mới, 1 đã có/)).toBeVisible();
  await nutNhapDuLieu.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await bamNutCuoiForm(nutNhapDuLieu);
  await expect(page.getByText('Đã nhập 0 nhân viên, 0 xe, 0 giấy tờ').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Bán vé', exact: true }).click();
  await page.getByRole('combobox', { name: /^Ngân hàng/ }).selectOption({ label: 'Vietcombank' });
  await page.getByLabel('Số tài khoản').fill('0123456789');
  await page.getByLabel('Tên chủ tài khoản').fill('CONG TY TNHH TUONG GIA THINH PHAT');
  // Card cuối của tab Bán vé: cùng lý do nút "Nhập dữ liệu" — cuộn vào giữa rồi mới bấm.
  const nutLuuTk = page.getByRole('button', { name: 'Lưu tài khoản nhận' });
  await nutLuuTk.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await bamNutCuoiForm(nutLuuTk);
  await expect(page.getByText('Đã lưu tài khoản nhận chuyển khoản')).toBeVisible();
  await mo(page, 'Bán vé');
  await pickDay(page, ngay(1));
  await page.getByLabel('Tuyến', { exact: true }).selectOption({ label: 'Hố Nai – Vũng Tàu' });
  await page.getByRole('button', { name: 'Chuyến 23:55 Hố Nai – Vũng Tàu' }).click();
  await page.getByRole('button', { name: 'Ghế A02 trống' }).click();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByRole('radio', { name: 'Chuyển khoản (QR)' }).click();
  await page.getByRole('button', { name: 'Tạo QR chuyển khoản' }).click();
  await expect(page.getByAltText('Mã QR chuyển khoản 150.000 đ')).toBeVisible();
  await expect(page.getByText(/^VE [A-Z0-9]{6}$/)).toBeVisible();
  await page.evaluate(() => { window.print = () => {}; });
  await page.getByRole('button', { name: 'Đã nhận chuyển khoản' }).click();
  await expect(page.getByText(/Đã nhận chuyển khoản vé [A-Z0-9]{6} · 150\.000 đ/)).toBeVisible();
  await page.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(page.getByText(/chuyển khoản đã xác nhận 150\.000 đ/)).toBeVisible();

  // 5p. Hủy vé A01 theo mốc phí, hoàn tiền mặt, ghế được nhả
  await page.getByRole('button', { name: 'Ghế A01', exact: true }).click();
  await page.getByRole('button', { name: 'Hủy vé', exact: true }).click();
  await expect(page.getByText(/Phí [\d.]+ đ · hoàn khách [\d.]+ đ/)).toBeVisible();
  await page.getByLabel('Lý do hủy').fill('Khách đổi kế hoạch');
  await page.getByRole('button', { name: 'Xác nhận hủy' }).click();
  await expect(page.getByText(/Đã hủy 1 vé · hoàn [\d.]+ đ · phí [\d.]+ đ/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ghế A01 trống' })).toBeVisible();

  // 5p2. Cấp lệnh ngay ở Bán vé: 4 lượt + chọn in chữ ký Giám đốc / con dấu
  await page.getByRole('button', { name: '🧾 Cấp lệnh' }).click();
  await expect(page.getByLabel('Biển số')).toBeVisible();
  await page.getByRole('button', { name: 'Chỉnh lượt' }).click();
  await expect(page.getByLabel('Chuyến Lượt về 1')).toBeVisible();
  await expect(page.getByLabel('In chữ ký Giám đốc')).toBeChecked();
  await expect(page.getByLabel('In con dấu')).toBeChecked();
  await page.getByRole('button', { name: 'Thôi' }).click();

  // 5q. Nhập vé giấy: trùng ghế → chờ xếp ghế → xếp sang ghế trống; chặn nhập trùng số vé giấy
  await page.getByRole('button', { name: 'Nhập vé giấy' }).click();
  await page.getByLabel('Số vé giấy').fill('VG001');
  await page.getByLabel('Ghế vé giấy').selectOption('A02');
  await page.getByRole('button', { name: 'Lưu vé giấy' }).click();
  await expect(page.getByText(/Đã nhập vé giấy VG001 nhưng trùng ghế/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Vé chờ xếp ghế (1)' })).toBeVisible();
  await page.getByRole('button', { name: /^Ghế A02 · Khách Lẻ/ }).click();
  await page.getByRole('button', { name: 'Chuyển ghế / chuyến' }).click();
  await page.getByLabel('Ghế mới').fill('A01');
  await page.getByRole('button', { name: 'Chuyển', exact: true }).click();
  await expect(page.getByText('Đã chuyển sang ghế A01')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Vé chờ xếp ghế/ })).toHaveCount(0);
  await page.getByLabel('Số vé giấy').fill('VG001');
  await page.getByLabel('Ghế vé giấy').selectOption('A04');
  await page.getByRole('button', { name: 'Lưu vé giấy' }).click();
  await expect(page.getByText(/Vé giấy số VG001 đã nhập rồi/)).toBeVisible();
  await page.getByRole('button', { name: 'Nhập vé giấy' }).click();

  // 5r. Mất mạng: bán trên máy, có mạng tự gửi
  await page.context().setOffline(true);
  await expect(page.getByText(/Mất mạng: đang bán trên máy/)).toBeVisible();
  await page.getByRole('button', { name: 'Ghế A03 trống' }).click();
  await expect(page.getByRole('heading', { name: 'Bán khi mất mạng · 1 ghế' })).toBeVisible();
  await page.getByRole('button', { name: 'Thu tiền, không in' }).click();
  await expect(page.getByText(/Đã bán vé M[A-Z0-9]{5} \(chờ gửi\)/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Vé chờ gửi (1)' })).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByText('Đã gửi 1 đơn vé bán khi mất mạng')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Vé chờ gửi/ })).toHaveCount(0);

  // 5r2. Lưu trữ hồ sơ: thêm năm, tạo cây thư mục mẫu, thêm liên kết có hạn (chưa kết nối Drive → không tải tệp được)
  await mo(page, 'Lưu trữ hồ sơ');
  await expect(page.getByText(/Chưa kết nối Google Drive nên chưa tải tệp lên được/)).toBeVisible();
  await page.getByRole('button', { name: '+ Năm' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Thêm năm' }).click();
  await expect(page.getByText(/^Đã thêm năm \d{4}$/)).toBeVisible();
  await page.getByRole('button', { name: 'Tạo cây thư mục mẫu cho nhà xe' }).click();
  await expect(page.getByText('Đã tạo cây thư mục mẫu, đổi tên, thêm, bớt tùy ý')).toBeVisible();
  await page.getByRole('button', { name: '📁 01. Pháp lý công ty' }).first().click();
  await page.getByRole('button', { name: '🔗 Thêm liên kết' }).click();
  const dl = page.getByRole('dialog');
  await dl.getByLabel('Tên hồ sơ').fill('Giấy phép kinh doanh vận tải');
  await dl.getByLabel('Địa chỉ liên kết (Google Drive, website…)').fill('drive.google.com/file/d/abc');
  await dl.getByLabel('Ngày hết hạn (nếu có)').fill(ngay(20));
  await dl.getByRole('button', { name: 'Lưu' }).click();
  await expect(page.getByText('Đã thêm liên kết')).toBeVisible();
  await expect(page.getByText(/Còn (19|20) ngày/)).toBeVisible();

  // 5s. Không còn thẻ "Chữ ký của tôi" (chữ ký, ảnh đại diện do quản lý nhân sự cập nhật trong hồ sơ)
  await mo(page, 'Tài khoản của tôi');
  await expect(page.getByRole('heading', { name: 'Chữ ký của tôi' })).toHaveCount(0);

  // 5m. Lái xe báo đổ dầu từ app (như app cũ). Thử bằng cách gắn tài khoản chủ vào hồ sơ lái xe Nguyễn Văn Tài:
  // chọn ảnh → (CI không có AI) nhập tay → gửi → Nhiên liệu thấy phiếu chờ duyệt → duyệt thành phiếu đổ ngoài
  await mo(page, 'Lái xe & nhân viên');
  // Bấm "Sửa" là vào sửa luôn toàn bộ hồ sơ
  await page.getByRole('button', { name: 'Xem hồ sơ Nguyễn Văn Tài', exact: true }).click();
  await page.getByRole('dialog', { name: 'Hồ sơ Nguyễn Văn Tài' }).getByRole('button', { name: 'Sửa hồ sơ' }).click();
  const hsTai = page.getByRole('dialog', { name: 'Hồ sơ Nguyễn Văn Tài' });
  const acc = hsTai.getByLabel('Tài khoản đăng nhập (nếu có)');
  await acc.selectOption((await acc.locator('option', { hasText: '0901000001' }).getAttribute('value'))!);
  await hsTai.getByRole('button', { name: 'Lưu hồ sơ' }).click();
  await expect(page.getByText(/Đã lưu/).first()).toBeVisible();
  await page.reload();
  await mo(page, 'Việc của tôi');
  // App cài được (đã đổi tên + biểu tượng theo ảnh người đăng nhập), Chrome không báo lỗi cài đặt
  const mf = await page.evaluate(async () => { const r = await fetch('/manifest.webmanifest'); return { ct: r.headers.get('content-type'), j: await r.json() }; });
  expect(mf.j.display).toBe('standalone');
  const cdp = await page.context().newCDPSession(page);
  await page.waitForTimeout(3000);
  const inst = await cdp.send('Page.getInstallabilityErrors') as { installabilityErrors: { errorId: string }[] };
  console.log('Lỗi cài app:', JSON.stringify(inst.installabilityErrors), 'manifest:', JSON.stringify(await cdp.send('Page.getAppManifest')).slice(0, 300));
  expect(inst.installabilityErrors.map((x) => x.errorId)).toEqual([]);
  await page.getByRole('button', { name: '⛽ Báo đổ dầu' }).click();
  // Chọn ảnh có sẵn xong là tự đọc + gửi, không cần bấm thêm
  await page.getByLabel('Chọn ảnh đổ dầu').setInputFiles(png);
  await expect(page.getByText(/AI chưa đọc được/)).toBeVisible();
  await page.getByLabel('Biển số xe').fill('51B-123.45');
  await page.getByLabel('Số lít').fill('50');
  await page.getByLabel('Đơn giá (đ/lít)').fill('27000');
  await page.getByRole('button', { name: 'Gửi điều hành duyệt' }).click();
  // Gửi xong: khung tóm tắt + nút gửi vào nhóm Zalo
  await expect(page.getByText('✅ Đã gửi điều hành, kế toán duyệt')).toBeVisible();
  await expect(page.getByText(/⛽ BÁO ĐỔ DẦU\s+Xe: 51B-123.45/)).toBeVisible();
  await expect(page.getByRole('button', { name: '📤 Gửi vào nhóm Zalo' })).toBeVisible();
  await page.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(page.getByText('Chờ duyệt', { exact: true })).toBeVisible();
  // App lái xe như app cũ: chuyến hôm nay có 3 thẻ Đón khách / Sơ đồ ghế / Trả & hàng; sơ đồ ghế vừa màn hình điện thoại
  // Tất cả chuyến của tôi trong tháng (như app cũ), có dòng chuyến hôm nay
  await expect(page.getByRole('heading', { name: /^Tất cả chuyến của tôi · tháng/ })).toBeVisible();
  await page.getByRole('button', { name: 'Hiện chi tiết chuyến' }).click();
  await expect(page.locator('tr.me-today').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Chuyến 23:55/ })).toBeVisible();
  if (await page.getByRole('tab', { name: 'Sơ đồ ghế' }).count() === 0) await page.getByRole('button', { name: /^Chuyến 23:55/ }).click();
  await expect(page.getByRole('tab', { name: 'Đón khách' })).toBeVisible();
  await expect(page.getByText('Chưa có khách đặt vé.')).toBeVisible();
  // lái xe scan lệnh của chuyến: mở máy quét riêng cho chuyến, có nút Lưu lệnh vận chuyển
  await page.getByRole('button', { name: '📷 Scan lệnh' }).click();
  await expect(page.getByRole('heading', { name: 'Scan lệnh vận chuyển' })).toBeVisible();
  await page.getByLabel('Chọn ảnh tài liệu').setInputFiles({ name: 'lenh.png', mimeType: 'image/png', buffer: Buffer.from(giay, 'base64') });
  await expect(page.getByRole('button', { name: 'Lưu lệnh vận chuyển' })).toBeVisible();
  await page.getByRole('button', { name: 'Lưu lệnh vận chuyển' }).click();
  await expect(page.getByText(/Chưa lưu được lệnh/)).toBeVisible({ timeout: 30000 });   // CI không có Google Drive / AI: báo rõ, không lưu nhầm
  await page.getByRole('button', { name: '‹ Quay lại Chuyến của tôi' }).click();
  await page.getByRole('tab', { name: 'Sơ đồ ghế' }).click();
  await expect(page.getByLabel('Ghế A01 trống')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('tab', { name: 'Trả & hàng' }).click();
  await expect(page.getByText('Không có hàng gửi.')).toBeVisible();
  await mo(page, 'Nhiên liệu');
  const cho = page.getByRole('region', { name: 'Phiếu đổ dầu lái xe gửi chờ duyệt' });
  await expect(cho.getByText('⛽ 1 phiếu đổ dầu lái xe gửi qua app đang chờ duyệt')).toBeVisible();
  await cho.getByRole('button', { name: 'Xem, duyệt' }).click();
  await page.getByRole('button', { name: 'Duyệt, tạo phiếu' }).click();
  await expect(page.getByText('Đã duyệt phiếu đổ dầu của Nguyễn Văn Tài')).toBeVisible();
  await expect(cho).toHaveCount(0);

  // 5d. Nhật ký thao tác ghi lại việc sửa cấu hình
  await mo(page, 'Nhật ký');
  await page.getByLabel('Lọc theo loại').selectOption({ label: 'Cấu hình' });
  await expect(page.getByText('Sửa Cấu hình').first()).toBeVisible();
  await page.getByLabel('Lọc theo loại').selectOption({ label: 'Sơ đồ ghế' });
  await expect(page.getByText('Sửa Sơ đồ ghế').first()).toBeVisible();
  await mo(page, 'Tài khoản của tôi');
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();

  // 6. Nhân viên đăng nhập: thấy chi nhánh, không có mục Người dùng, không thêm được chi nhánh
  await login(page, '0902000002', 'nv1234');
  await mo(page, 'Chi nhánh & phòng vé');
  await expect(page.getByRole('heading', { name: 'Chi nhánh (1)' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Thêm chi nhánh' })).toHaveCount(0);
  // Các mục quản trị kiểm trong màn Menu (trên điện thoại mục không nằm trên thanh tab)
  await moMenu(page);
  // Menu nhân viên: tab được lọc theo quyền và nhóm/lối tắt không làm lộ chức năng quản trị.
  const employeeTabs = (await page.locator('.mtab-bar button.mtab').allTextContents()).map((s) => s.trim());
  expect(employeeTabs).toContain('Menu');
  const employeeQuick = page.locator('section.adm-grp[aria-label="Thường dùng"]');
  if (await employeeQuick.count()) {
    const quickKeys = await employeeQuick.locator('button.adm-row').evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''));
    for (const forbidden of ['Người dùng', 'Cấu hình', 'Nhật ký']) {
      expect(quickKeys.join(' ')).not.toContain(forbidden);
    }
  }
  await expect(page.getByRole('button', { name: 'Người dùng' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cấu hình', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Nhật ký', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Báo cáo', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Lái xe & nhân viên', exact: true })).toHaveCount(0);
  await mo(page, 'Tuyến');
  await expect(page.getByText('Hố Nai – Vũng Tàu', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Thêm tuyến' })).toHaveCount(0);
  await mo(page, 'Xe');
  await expect(page.getByText('Giường nằm 6 chỗ', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Thêm loại xe' })).toHaveCount(0);
  await expect(page.getByText('51B-123.45').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Thêm xe' })).toHaveCount(0);
  await mo(page, 'Điều hành');
  await expect(page.locator('.rc-cell.ok').first()).toBeVisible();   // ô lưới đủ xe + lái
  await expect(page.getByRole('button', { name: 'Lưu lịch chạy' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Xếp xe/ })).toHaveCount(0);

  // 6b. Khóa chạm ở Giải trí: lớp phủ trong suốt (không che tối màn hình), thanh vuốt nằm sát đáy cho dễ vuốt,
  // và ẩn hẳn mọi thanh điều hướng (thanh dưới điện thoại, thanh bên + thanh trên của tablet / máy tính)
  await mo(page, 'Giải trí');
  await page.getByRole('button', { name: 'Khóa chạm' }).click();
  const khoa = page.getByRole('dialog', { name: 'Khóa chống chạm' });
  await expect(khoa).toBeVisible();
  const overlay = khoa;
  expect(await overlay.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  // Không còn thanh điều hướng nào chiếm chỗ dưới lớp khóa
  for (const sel of ['.mtab-bar', '.sidebar', '.topbar', '.ai-fab', '.ai-dock']) {
    await expect(page.locator(sel).first()).toBeHidden();
  }
  const vh = page.viewportSize()!.height;
  const vw = page.viewportSize()!.width;
  const track = (await khoa.locator('.tl-track').boundingBox())!;
  const thumb = (await khoa.locator('.tl-thumb').boundingBox())!;
  // thanh trượt ở nửa dưới màn hình, cách đáy một khoảng nhỏ (không bị đẩy lên cao)
  expect(track.y).toBeGreaterThan(vh * 0.6);
  expect(vh - (track.y + track.height)).toBeLessThan(120);
  expect(track.x + track.width).toBeLessThanOrEqual(vw);
  // vuốt núm sang phải hết thanh → mở khóa
  await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width - 8, thumb.y + thumb.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(khoa).toHaveCount(0);

  // 7. Sai mật khẩu
  await mo(page, 'Tài khoản của tôi');
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await login(page, '0902000002', 'sai-mat-khau');
  await expect(page.getByText('Sai mã nhà xe, số điện thoại hoặc mật khẩu')).toBeVisible();

  // 8. Chủ nhà xe B đăng nhập cùng địa chỉ bằng mã nhà xe; chỉ thấy dữ liệu nhà xe B
  await page.getByRole('button', { name: 'Đăng nhập nhà xe khác' }).click();
  await page.getByLabel('Mã nhà xe', { exact: true }).fill('nha-xe-b');
  await page.getByLabel('Số điện thoại', { exact: true }).fill('0903000003');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('chub123');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await mo(page, 'Người dùng');
  await expect(page.getByRole('heading', { name: 'Người dùng (1)' })).toBeVisible();
  await mo(page, 'Tài khoản của tôi');
  await expect(page.getByText(/^Nhà xe B · Chủ nhà xe B$/)).toBeVisible();
  await mo(page, 'Chi nhánh & phòng vé');
  await expect(page.getByRole('heading', { name: 'Chi nhánh (0)' })).toBeVisible();
  // 8b. Cách ly thư viện ảnh: nhà xe B không thấy ảnh của Thịnh Phát và Canvas của B không chọn được ảnh đó.
  await mo(page, 'Giới thiệu nhà xe');
  await page.getByRole('tab', { name: 'Thư viện ảnh nhà xe', exact: true }).click();
  await expect(page.getByText('Chưa có ảnh nào. Tải ảnh thật của nhà xe lên để dùng trong banner và infographic.')).toBeVisible();
  await expect(page.locator('.cp-item')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Creative Studio · Canvas', exact: true }).click();
  await page.getByRole('navigation', { name: 'Công cụ Canvas trên điện thoại' }).getByRole('button', { name: 'Trợ lý AI' }).click();
  await page.getByRole('button', { name: 'Chọn ảnh từ thư viện nhà xe' }).click();
  const pickerB = page.getByRole('dialog', { name: 'Chọn ảnh từ thư viện nhà xe' });
  await expect(pickerB).toBeVisible();
  await expect(pickerB.getByRole('status')).toContainText('Thư viện chưa có ảnh', { timeout: 10000 });
  await expect(pickerB.locator('.bc-photo-picker-card')).toHaveCount(0);
  await expect(pickerB.getByText('xe-thu-vien.png')).toHaveCount(0);
  await pickerB.getByRole('button', { name: 'Đóng' }).click();
  // AI Command Center dùng chung cho cả Classic/Premium (cùng menu, khác phong cách) — mở trực tiếp.
  // 8c. AI Studio đã chuyển vào Trung tâm AI; mở đúng phân hệ mới để kiểm tra cách ly tenant.
  // Nhà xe B chưa kết nối khóa riêng → báo lỗi thật, lịch sử trống, không thấy ảnh của nhà xe A.
  await mo(page, 'AI Command Center');
  await page.getByRole('tab', { name: 'AI Studio (Nano Banana)', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'AI Studio · Nano Banana' })).toBeVisible();
  await expect(page.locator('.ai-studio .as-pill')).toContainText('Chưa kết nối Gemini', { timeout: 15000 });
  await page.getByLabel(/Mô tả bằng tiếng Việt/).fill('nền quảng cáo tông xanh');
  await page.getByRole('button', { name: 'Tạo ảnh với Nano Banana' }).click();
  await expect(page.locator('.ai-studio .as-note.error')).toContainText('Nhà xe chưa kết nối Gemini API Key riêng', { timeout: 30000 });
  await expect(page.getByText('Chưa có lần tạo nào.')).toBeVisible();
  await expect(page.locator('.as-item')).toHaveCount(0);

  // 9. Máy nhớ mã nhà xe: đăng xuất ra vẫn hiện sẵn mã nha-xe-b
  await mo(page, 'Tài khoản của tôi');
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await expect(page.getByLabel('Mã nhà xe', { exact: true })).toHaveValue('nha-xe-b');
  // 10. Cài app vào máy (như app cũ): trình duyệt chưa mời cài thì hiện hướng dẫn theo loại máy
  await page.getByRole('button', { name: '📲 Cài app vào máy' }).click();
  await expect(page.getByRole('dialog', { name: /^Cài app/ })).toBeVisible();
  await expect(page.getByText('🤖 Android (Chrome)')).toBeVisible();
  await page.getByRole('dialog', { name: /^Cài app/ }).getByRole('button', { name: 'Đóng', exact: true }).click();
// 11. Bố cục Desktop / tablet / điện thoại: không màn nào tràn ngang (lỗi vỡ bố cục desktop)
  // Ô mã nhà xe còn nhớ 'nha-xe-b' từ bước 9 → nhập lại mã Thịnh Phát rồi đăng nhập
  await page.getByLabel('Mã nhà xe', { exact: true }).fill('thinh-phat');
  await login(page, '0901000001', 'chu123');
  await page.setViewportSize({ width: 1366, height: 800 });
  await expect(page.locator('.side-nav').first()).toBeAttached({ timeout: 60000 });
  for (const [w, h] of [[1366, 800], [1024, 768], [820, 1180], [412, 915]] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const ten of ['Điều hành', 'Bán vé', 'Cấu hình']) {
      // máy tính / tablet: menu bên trái (không có tab Menu dưới đáy) · điện thoại: tab Menu dưới đáy
      const demo = await page.evaluate(() => {
        const bar = document.querySelector<HTMLElement>('.mtab-bar');
        return !!bar && getComputedStyle(bar).display !== 'none';
      });
      if (demo) await mo(page, ten);
      else {
        // menu bên trái có thể đang tự thu gọn (tự ẩn) → bấm thẳng vào nút trong DOM
        const nut = page.locator('.side-nav button.side-link', { hasText: ten }).first();
        await nut.evaluate((el: HTMLElement) => el.click());
      }
      // chờ khung màn hình hiện xong (bảng / thẻ dữ liệu) rồi mới đo
      await page.waitForTimeout(400);
      const r = await page.evaluate(() => {
        const de = document.documentElement;
        const rong = de.scrollWidth - window.innerWidth;
        // phần tử tràn ngang do bố cục (bỏ qua phần tử trang trí cho phép tràn: bản đồ, banner, khung in, lớp phủ)
        // bỏ qua phần tử nằm trong khung được phép cuộn ngang (dải tab, bảng, bản đồ, banner, khung in…)
        const ok = (el: HTMLElement) => {
          if (el.closest('.lm-map, .bn, .lenh, .lenh-overlay, .print-stack, .toasts, .ai-panel, .modal-back')) return true;
          for (let x: HTMLElement | null = el; x; x = x.parentElement) {
            const ox = getComputedStyle(x).overflowX;
            if (ox === 'auto' || ox === 'scroll') return true;
          }
          return false;
        };
        const xau = Array.from(document.querySelectorAll<HTMLElement>('.main *'))
          .filter((el) => !ok(el) && getComputedStyle(el).display !== 'none')
          .map((el) => ({ c: el.className || el.tagName, p: Math.round(el.getBoundingClientRect().right) }))
          .filter((x) => x.p > window.innerWidth + 2)
          .slice(0, 3);
        return { rong, xau };
      });
      expect(r.rong, `Trang bị đẩy ngang ${r.rong}px ở ${w}px · ${ten}`).toBeLessThanOrEqual(1);
      expect(r.xau, `Phần tử tràn ngang ở ${w}px · ${ten}`).toEqual([]);
    }
    await page.screenshot({ path: `test-results/bo-cuc-${w}.png` });
  }


  // 12. Audit Premium thực tế cho Điều hành và Bán vé: không chỉ kiểm tra CSS toàn cục.
  // Bật Premium trực tiếp như trạng thái đã chọn trong tài khoản; không ghi đè cấu hình người dùng.
  await page.locator('html').evaluate((el) => { (el as HTMLElement).dataset.experience = 'premium'; });
  await expect.poll(() => page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()
  )).not.toBe('');
  for (const [w, h] of [[390, 844], [820, 1180], [1366, 800]] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const ten of ['Điều hành', 'Bán vé']) {
      const mobileNav = await page.evaluate(() => {
        const bar = document.querySelector<HTMLElement>('.mtab-bar');
        return !!bar && getComputedStyle(bar).display !== 'none';
      });
      if (mobileNav) await mo(page, ten);
      else {
        const nut = page.locator('.side-nav button.side-link', { hasText: ten }).first();
        await nut.evaluate((el: HTMLElement) => el.click());
      }
      await expect(page.locator('.main')).toBeVisible();
      await page.waitForTimeout(350);
      if (w >= 900) {
        // Tên nhà xe phải theo Chế độ hiển thị + Mẫu giao diện: Sáng → chữ tối trên nền sáng;
        // Tối hoặc Nhân Sự Pro (nền xanh đậm) → chữ trắng. Không hardcode một màu cho mọi theme.
        const darkish = await page.evaluate(() => {
          const h = document.documentElement;
          return h.dataset.mode === 'dark' || h.dataset.preset === 'nhansu';
        });
        const brandNameColor = await page.locator('.side-brand b').evaluate((el) => getComputedStyle(el).color);
        const chan = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
        const m = brandNameColor.match(/\d+(\.\d+)?/g) ?? ['0', '0', '0'];
        const brandNameLum = 0.2126 * chan(Number(m[0])) + 0.7152 * chan(Number(m[1])) + 0.0722 * chan(Number(m[2]));
        if (darkish) {
          expect(brandNameLum, 'Nền tối / Nhân Sự Pro: tên nhà xe phải là chữ sáng').toBeGreaterThan(0.7);
        } else {
          expect(brandNameLum, 'Giao diện Sáng: tên nhà xe phải là chữ tối trên nền sáng').toBeLessThan(0.35);
        }
      }
      const audit = await page.evaluate((moduleName) => {
        const rect = (selector: string) => {
          const el = document.querySelector<HTMLElement>(selector);
          if (!el || getComputedStyle(el).display === 'none') return null;
          const r = el.getBoundingClientRect();
          return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) };
        };
        const selectors = moduleName === 'Điều hành'
          ? ['.dh-day', '.rc-list', '.tt-wrap']
          : ['.dv-sbar', '.vx-trips', '.vx-left', '.vx-right', '.vx-tabs'];
        return {
          documentWidth: document.documentElement.scrollWidth,
          viewport: window.innerWidth,
          regions: Object.fromEntries(selectors.map((s) => [s, rect(s)])),
          activeHeading: document.querySelector<HTMLElement>('.topbar-title h1')?.innerText ?? '',
        };
      }, ten);
      expect(audit.documentWidth, `Premium ${ten} tràn ngang ở ${w}px`).toBeLessThanOrEqual(w + 1);
      for (const [selector, box] of Object.entries(audit.regions)) {
        if (!box) continue;
        expect(box.left, `Premium ${ten} ${selector} vượt mép trái ở ${w}px`).toBeGreaterThanOrEqual(-1);
        expect(box.right, `Premium ${ten} ${selector} vượt mép phải ở ${w}px`).toBeLessThanOrEqual(w + 1);
      }
      await choThongBaoTuAn(page);

      await page.screenshot({ path: `test-results/premium-${ten === 'Điều hành' ? 'dieu-hanh' : 'ban-ve'}-${w}.png` });
      if (ten === 'Điều hành') {
        const routeCard = page.locator('.rc-card').first();
        if (await routeCard.count()) {
          expect(await routeCard.evaluate((el) => getComputedStyle(el).borderRadius), 'Thẻ tuyến phải nhận style Premium').toBe('15px');
        }
      } else {
        const salesTab = page.locator('.vx-tabs > button').first();
        if (await salesTab.count()) {
          expect(await salesTab.evaluate((el) => getComputedStyle(el).borderTopLeftRadius), 'Tab bán vé phải nhận style Premium').toBe('9px');
        }
      }
    }
  }
  // 12b. Audit Premium module Xe: tạo loại xe E2E trong Supabase local, vẽ sơ đồ ghế và kiểm tra responsive.
  // Kịch bản CI dùng database local được tạo mới; không chạm dữ liệu production.
  await page.setViewportSize({ width: 390, height: 844 });
  await mo(page, 'Xe');
  await expect(page.getByRole('heading', { name: /^Xe \(/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Thêm xe', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Thêm loại xe', exact: true })).toBeVisible();
  const typeForm = page.locator('form.card.form').filter({ has: page.getByRole('heading', { name: 'Thêm loại xe', exact: true }) });
  await typeForm.getByLabel('Mã loại xe').fill('E2E-PREMIUM');
  await typeForm.getByLabel('Tên loại xe').fill('E2E Premium 4 chỗ');
  await typeForm.getByLabel('Chỗ ngồi').fill('4');
  await typeForm.getByRole('button', { name: 'Thêm loại xe', exact: true }).click();
  const typeItem = page.locator('li.item').filter({ hasText: 'E2E Premium 4 chỗ' });
  await expect(typeItem).toBeVisible();
  await typeItem.getByRole('button', { name: 'Sơ đồ ghế', exact: true }).click();
  await typeItem.getByRole('button', { name: 'Sửa sơ đồ', exact: true }).click();
  await typeItem.getByLabel('Số hàng').fill('2');
  await typeItem.getByLabel('Số cột').fill('3');
  await typeItem.getByLabel('Cột lối đi').fill('2');
  await typeItem.getByRole('button', { name: 'Tạo nhanh', exact: true }).click();
  await typeItem.getByRole('button', { name: 'Chỗ ưu tiên', exact: true }).click();
  await typeItem.getByRole('button', { name: /Tầng 1 hàng 1 cột 1: ghế/ }).click();
  await typeItem.getByRole('button', { name: 'Lưu sơ đồ', exact: true }).click();
  await expect(typeItem).toContainText('4 ghế');
  // Đóng panel trước vòng responsive; nếu giữ mở thì nút đổi nhãn thành "Đóng"
  // và lần audit kế tiếp không thể mở bằng nút "Sơ đồ ghế".
  await typeItem.getByRole('button', { name: 'Đóng', exact: true }).click();
  for (const [w, h] of [[390, 844], [820, 1180], [1366, 800]] as const) {
    await page.setViewportSize({ width: w, height: h });
    const mobileNav = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>('.mtab-bar');
      return !!bar && getComputedStyle(bar).display !== 'none';
    });
    if (mobileNav) await mo(page, 'Xe');
    else await page.locator('.side-nav button.side-link').evaluateAll((els) => { const el = els.find((node) => node.querySelector('span')?.textContent?.trim() === 'Xe'); if (!el) throw new Error('Không tìm thấy mục menu Xe trong sidebar'); (el as HTMLButtonElement).click(); });
    await expect(page.getByRole('heading', { name: 'Thêm xe', exact: true })).toBeVisible();
    const item = page.locator('li.item').filter({ hasText: 'E2E Premium 4 chỗ' });
    await expect(item).toBeVisible();
    await item.getByRole('button', { name: 'Sơ đồ ghế', exact: true }).click();
    const audit = await page.evaluate(() => {
      const rect = (selector: string) => {
        const el = document.querySelector<HTMLElement>(selector);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) };
      };
      return {
        documentWidth: document.documentElement.scrollWidth,
        viewport: window.innerWidth,
        addVehicle: rect('.content > form.card.form'),
        vehicleTypes: rect('.content > section.card'),
        seatGrid: rect('.seat-grid'),
        seat: rect('.seat-grid .seat'),
      };
    });
    expect(audit.documentWidth, `Premium Xe tràn ngang ở ${w}px`).toBeLessThanOrEqual(w + 1);
    for (const [name, box] of Object.entries(audit)) {
      if (!box || typeof box !== 'object' || !('left' in box)) continue;
      expect(box.left, `Premium Xe ${name} vượt mép trái ở ${w}px`).toBeGreaterThanOrEqual(-1);
      expect(box.right, `Premium Xe ${name} vượt mép phải ở ${w}px`).toBeLessThanOrEqual(w + 1);
    }
    await expect(item.locator('.seat-grid .seat')).toHaveCount(6);
    expect(await item.locator('.seat-grid .seat').first().evaluate((el) => getComputedStyle(el).borderRadius), 'Ô ghế phải nhận style Premium').toBe('9px');
    await choThongBaoTuAn(page);

    await page.screenshot({ path: `test-results/premium-xe-${w}.png` });
    await item.getByRole('button', { name: 'Đóng', exact: true }).click();
  }

  // 12c. Audit Premium cho Nhiên liệu, Sửa chữa và Vị trí xe: đủ mobile/tablet/desktop.
  for (const [w, h] of [[390, 844], [820, 1180], [1366, 800]] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const ten of ['Nhiên liệu', 'Sửa chữa', 'Vị trí xe']) {
      const mobileNav = await page.evaluate(() => {
        const bar = document.querySelector<HTMLElement>('.mtab-bar');
        return !!bar && getComputedStyle(bar).display !== 'none';
      });
      if (mobileNav) await mo(page, ten);
      else {
        const nut = page.locator('.side-nav button.side-link', { hasText: ten }).first();
        await nut.evaluate((el: HTMLElement) => el.click());
      }
      await expect(page.locator('.main')).toBeVisible();
      await choThongBaoTuAn(page);
      if (ten === 'Vị trí xe') await expect(page.locator('.lm-page')).toBeVisible({ timeout: 15000 });
      const audit = await page.evaluate((moduleName) => {
        const root = moduleName === 'Vị trí xe' ? document.querySelector<HTMLElement>('.lm-page') : document.querySelector<HTMLElement>('.main');
        const r = root?.getBoundingClientRect();
        return {
          width: document.documentElement.scrollWidth,
          root: r ? { left: Math.round(r.left), right: Math.round(r.right) } : null,
          mapRadius: document.querySelector<HTMLElement>('.lm-page') ? getComputedStyle(document.querySelector<HTMLElement>('.lm-page')!).borderRadius : null,
        };
      }, ten);
      expect(audit.width, `Premium ${ten} tràn ngang ở ${w}px`).toBeLessThanOrEqual(w + 1);
      expect(audit.root, `Không tìm thấy vùng nội dung Premium ${ten}`).not.toBeNull();
      if (audit.root) {
        expect(audit.root.left, `Premium ${ten} vượt mép trái ở ${w}px`).toBeGreaterThanOrEqual(-1);
        expect(audit.root.right, `Premium ${ten} vượt mép phải ở ${w}px`).toBeLessThanOrEqual(w + 1);
      }
      if (ten === 'Vị trí xe') {
        await expect(page.locator('.lm-page')).toBeVisible();
        expect(audit.mapRadius, 'Khung bản đồ phải nhận style Premium').toBe('16px');
      }
      if (ten === 'Nhiên liệu') {
        const fuelBar = page.locator('.fuel-bar').first();
        if (await fuelBar.count()) {
          expect(await fuelBar.evaluate((el) => getComputedStyle(el).backgroundColor), 'Thanh nhiên liệu phải nhận nền Premium').not.toBe('rgba(0, 0, 0, 0)');
        }
      }
      if (ten === 'Sửa chữa' && w === 390) {
        await page.getByRole('button', { name: '+ Phiếu sửa chữa', exact: true }).click();
        const warranty = page.locator('.rep-warranty');
        const sub = page.locator('.rep-sub').first();
        await expect(warranty).toBeVisible();
        await expect(sub).toBeVisible();
        expect(await warranty.evaluate((el) => getComputedStyle(el).borderRadius), 'Khối bảo hành phải nhận style Premium').toBe('13px');
        expect(await sub.evaluate((el) => getComputedStyle(el).borderRadius), 'Khối chi tiết sửa chữa phải nhận style Premium').toBe('12px');
        await page.getByRole('button', { name: 'Thôi', exact: true }).click();
      }
      await choThongBaoTuAn(page);
      await page.screenshot({ path: `test-results/premium-${ten === 'Nhiên liệu' ? 'nhien-lieu' : ten === 'Sửa chữa' ? 'sua-chua' : 'vi-tri'}-${w}.png` });
    }
  }

  // 12d. Audit Dark Mode Premium trên các module vận hành, bán vé, xe, nhiên liệu, sửa chữa và vị trí xe ở mobile.
  // Giữ nguyên module/phiên đăng nhập, chỉ đổi token theme trong phiên E2E.
  const premiumOriginalMode = await page.locator('html').getAttribute('data-mode');
  await page.locator('html').evaluate((el) => { (el as HTMLElement).dataset.mode = 'dark'; });
  await expect.poll(() => page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
  )).toBe('#080f1d');
  for (const ten of ['Điều hành', 'Bán vé', 'Xe', 'Nhiên liệu', 'Sửa chữa', 'Vị trí xe']) {
    // Đặt viewport mobile trước khi điều hướng: helper mo() chọn tab Menu dưới đáy.
    await page.setViewportSize({ width: 390, height: 844 });
    await mo(page, ten);
    await expect(page.locator('.main')).toBeVisible();
    await choThongBaoTuAn(page);
    const darkAudit = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      background: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
    }));
    expect(darkAudit.background, `Premium Dark Mode chưa áp dụng cho ${ten}`).toBe('#080f1d');
    expect(darkAudit.width, `Premium Dark Mode ${ten} tràn ngang`).toBeLessThanOrEqual(391);
    await page.screenshot({ path: `test-results/premium-dark-${ten === 'Điều hành' ? 'dieu-hanh' : ten === 'Bán vé' ? 'ban-ve' : ten === 'Xe' ? 'xe' : ten === 'Nhiên liệu' ? 'nhien-lieu' : ten === 'Sửa chữa' ? 'sua-chua' : 'vi-tri'}-390.png` });
  }
  await page.locator('html').evaluate((el, mode) => {
    if (mode === null) delete (el as HTMLElement).dataset.mode;
    else (el as HTMLElement).dataset.mode = mode;
  }, premiumOriginalMode);

  // 12e. Audit các module còn lại trên mobile và desktop; chỉ kiểm tra giao diện, không sửa nghiệp vụ.
  const otherModules: [string, string][] = [
    ['Việc của tôi', 'viec-cua-toi'],
    ['Lái xe & nhân viên', 'lai-xe-nhan-vien'],
    ['Hợp đồng', 'hop-dong'],
    ['Tuyến', 'tuyen'],
    ['Giám sát ATGT', 'giam-sat-atgt'],
    ['Giới thiệu nhà xe', 'gioi-thieu'],
    ['Báo cáo', 'bao-cao'],
    ['Km xe', 'km-xe'],
    ['Chi nhánh & phòng vé', 'chi-nhanh'],
    ['Văn bản', 'van-ban'],
    ['Lưu trữ hồ sơ', 'luu-tru'],
    ['Scan tài liệu', 'scan-tai-lieu'],
    ['Người dùng', 'nguoi-dung'],
    ['Vai trò', 'vai-tro'],
    ['Cấu hình', 'cau-hinh'],
    ['Giải trí', 'giai-tri'],
    ['Tài khoản của tôi', 'tai-khoan'],
    ['Báo sự cố', 'bao-su-co'],
    ['Nhật ký', 'nhat-ky'],
  ];
  for (const [ten, slug] of otherModules) {
    const available = await page.locator('.side-nav button.side-link', { hasText: ten }).count();
    if (!available) continue; // Bỏ qua module bị ẩn đúng theo quyền của tài khoản kiểm thử.
    for (const [w, h] of [[390, 844], [820, 1180], [1366, 800]] as const) {
      await page.setViewportSize({ width: w, height: h });
      if (w < 900) await mo(page, ten);
      else await page.locator('.side-nav button.side-link', { hasText: ten }).first().click();
      await expect(page.locator('.main')).toBeVisible();
      await expect(page.getByText('Đang mở màn hình…', { exact: true })).toHaveCount(0, { timeout: 20000 });
      await page.waitForTimeout(300);
      const audit = await page.evaluate(() => {
        const card = document.querySelector<HTMLElement>('.main .card');
        return {
          width: document.documentElement.scrollWidth,
          cardRadius: card ? getComputedStyle(card).borderRadius : null,
          content: !!document.querySelector('.main .content'),
        };
      });
      expect(audit.width, `Premium ${ten} tràn ngang ở ${w}px`).toBeLessThanOrEqual(w + 1);
      expect(audit.content, `Không có vùng nội dung Premium ${ten}`).toBe(true);
      if (audit.cardRadius) expect(parseFloat(audit.cardRadius), `Thẻ ${ten} chưa nhận bo góc Premium`).toBeGreaterThanOrEqual(10);
      await choThongBaoTuAn(page);
      await page.screenshot({ path: `test-results/premium-module-${slug}-${w}.png` });
      if (ten === 'Lái xe & nhân viên') {
        for (const [tabName, selector, tabSlug] of [
          ['Hợp đồng lao động', '.hd-bar', 'hop-dong-lao-dong'],
          ['Bảng chấm công', '.cc-screen', 'bang-cham-cong'],
        ] as const) {
          const tab = page.getByRole('tab', { name: tabName, exact: true });
          if (await tab.count()) {
            await tab.click();
            await expect(page.locator(selector)).toBeVisible({ timeout: 15000 });
            const width = await page.evaluate(() => document.documentElement.scrollWidth);
            expect(width, `Premium ${tabName} tràn ngang ở ${w}px`).toBeLessThanOrEqual(w + 1);
            await page.screenshot({ path: `test-results/premium-module-${tabSlug}-${w}.png` });
          }
        }
      }
    }
  }

  // 12f. Dark Mode cho toàn bộ module nghiệp vụ/quản trị mà tài khoản kiểm thử được cấp quyền.
  const darkModeBeforeRemaining = await page.locator('html').getAttribute('data-mode');
  await page.locator('html').evaluate((el) => { (el as HTMLElement).dataset.mode = 'dark'; });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())).toBe('#080f1d');
  for (const [ten, slug] of otherModules) {
    if (!(await page.locator('.side-nav button.side-link', { hasText: ten }).count())) continue;
    await page.setViewportSize({ width: 390, height: 844 });
    await mo(page, ten);
    await expect(page.locator('.main')).toBeVisible();
    const darkState = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
      surface: getComputedStyle(document.documentElement).getPropertyValue('--surface').trim(),
    }));
    expect(darkState.bg, `Dark Mode chưa áp dụng cho ${ten}`).toBe('#080f1d');
    expect(darkState.surface, `Surface Dark Mode chưa có cho ${ten}`).not.toBe('');
    expect(darkState.width, `Dark Mode ${ten} tràn ngang mobile`).toBeLessThanOrEqual(391);
    await choThongBaoTuAn(page);
    await page.screenshot({ path: `test-results/premium-dark-module-${slug}-390.png` });
  }
  await page.locator('html').evaluate((el, mode) => {
    if (mode === null) delete (el as HTMLElement).dataset.mode;
    else (el as HTMLElement).dataset.mode = mode;
  }, darkModeBeforeRemaining);

  // Khôi phục Classic và viewport điện thoại để không ảnh hưởng phần kiểm thử / trạng thái tiếp theo.
  await page.locator('html').evaluate((el) => { (el as HTMLElement).dataset.experience = 'classic'; });
  await expect.poll(() => page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()
  )).toBe('');
  await page.setViewportSize({ width: 393, height: 852 });


  expect(cspBlocked, 'CSP chặn nhầm').toEqual([]);
});


/**
 * Kiểm tra hồi quy Classic trên Chromium desktop sau khi kịch bản mobile tạo tài khoản chủ nhà xe.
 * Test được chạy riêng trong project desktop, phụ thuộc project mobile để dùng tài khoản E2E vừa tạo.
 */
test('Classic desktop: chuyển Classic/Premium/Classic giữ nguyên hình học @classic-desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/');
  await login(page, '0901000001', 'chu123');

  await page.locator('.sidebar').getByRole('button', { name: 'Tài khoản của tôi', exact: true }).click();
  await page.getByRole('tab', { name: 'Giao diện', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Giao diện của tôi' })).toBeVisible();

  // :text-is so khớp CHÍNH XÁC nhãn gốc trong DOM. Không dùng name:/regex/ vì màn Cài đặt
  // giao diện ở Premium sinh thêm mô tả qua CSS (::before), làm tên accessible dài ra.
  const classicButton = page.locator('.ux-experience > .btn', { hasText: /^Classic · Giao diện hiện tại$/ });
  const premiumButton = page.getByRole('button', { name: 'Premium Enterprise · Trải nghiệm mới', exact: true });
  const measure = async () => page.evaluate(() => {
    // Đo đúng khung cấu trúc và card cài đặt, không lấy .card bất kỳ ở màn khác.
    // Bỏ height vì chiều cao nội dung thay đổi theo dữ liệu/voice list sau reload,
    // không phải thay đổi hình học khung desktop.
    const selectors = ['.sidebar', '.side-brand', '.content', '.main', '.content > .card.form'];
    return Object.fromEntries(selectors.map((selector) => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) return [selector, null];
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return [selector, {
        x: Math.round(r.x * 100) / 100, y: Math.round(r.y * 100) / 100,
        width: Math.round(r.width * 100) / 100,
        display: s.display, position: s.position, padding: s.padding,
        gap: s.gap, maxWidth: s.maxWidth, gridTemplateColumns: s.gridTemplateColumns,
      }];
    }));
  });

  // Đo khi trang đã TĨNH: transition bề rộng thanh bên (.18s) khi chuyển Classic/Premium
  // phải chạy hết trước khi đo, và đưa trang về đầu trang để toạ độ y so sánh được.
  const settledMeasure = async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(280);
    return measure();
  };

  await classicButton.click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'classic');
  const classicBefore = await settledMeasure();
  const classicMenuBefore = await page.locator('.side-nav button.side-link').evaluateAll((els) => els.map((el) => el.querySelector('span')?.textContent?.trim() ?? ''));
  // Menu đồng bộ: Tổng quan + AI Command Center có mặt ở Classic như Premium (cùng tính năng, khác phong cách).
  await expect(page.locator('.side-nav button.side-link').filter({ hasText: /^Tổng quan$/ })).toHaveCount(1);
  await expect(page.locator('.side-nav button.side-link[data-ten="AI Command Center"]')).toHaveCount(1);
  expect(classicBefore['.sidebar'], 'Không tìm thấy sidebar để đo baseline Classic').not.toBeNull();
  expect(classicBefore['.side-brand'], 'Không tìm thấy phần đầu menu để đo baseline Classic').not.toBeNull();
  expect(classicBefore['.content'], 'Không tìm thấy .content để đo baseline Classic').not.toBeNull();
  expect(classicBefore['.main'], 'Không tìm thấy .main để đo baseline Classic').not.toBeNull();
  expect(classicBefore['.content > .card.form'], 'Không tìm thấy card cài đặt để đo baseline Classic').not.toBeNull();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim())).toBe('');

  await premiumButton.click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
  await expect(page.locator('.side-nav button.side-link').filter({ hasText: /^Tổng quan$/ })).toHaveCount(1);
  await expect(page.locator('.side-nav button.side-link[data-ten="AI Command Center"]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim())).not.toBe('');

  await classicButton.click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'classic');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim())).toBe('');
  await expect(page.locator('.side-nav button.side-link').filter({ hasText: /^Tổng quan$/ })).toHaveCount(1);
  await expect(page.locator('.side-nav button.side-link[data-ten="AI Command Center"]')).toHaveCount(1);
  const classicMenuAfter = await page.locator('.side-nav button.side-link').evaluateAll((els) => els.map((el) => el.querySelector('span')?.textContent?.trim() ?? ''));
  expect(classicMenuAfter, 'Danh sách menu Classic thay đổi sau khi bật rồi tắt Premium').toEqual(classicMenuBefore);
  const classicAfter = await settledMeasure();
  expect(classicAfter, 'Hình học Classic thay đổi sau khi chuyển qua lại Premium').toEqual(classicBefore);

  await page.screenshot({ path: 'test-results/classic-desktop-1366.png', fullPage: true });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'classic');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim())).toBe('');
  // Reload đưa người dùng về màn mặc định; quay lại đúng màn cài đặt trước khi so sánh hình học.
  await page.locator('.sidebar').getByRole('button', { name: 'Tài khoản của tôi', exact: true }).click();
  await page.getByRole('tab', { name: 'Giao diện', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Giao diện của tôi' })).toBeVisible();
  await expect(page.locator('.content > .card.form')).toBeVisible();
  await expect.poll(async () => (await page.locator('.content > .card.form').boundingBox())?.width ?? 0).toBeGreaterThan(0);
  expect(await settledMeasure(), 'Hình học Classic thay đổi sau khi tải lại').toEqual(classicBefore);
});

// =====================================================================
// Bố cục Premium desktop: đo DIỆN TÍCH THẬT ở 4 cỡ màn hình.
// Chạy ở đây (cuối kịch bản) vì đã có dữ liệu thật + đã đăng nhập; spec riêng sẽ chạy
// trước bước khởi tạo hệ thống và luôn thấy màn "Khởi tạo".
// Không kiểm "CSS không lỗi" — kiểm bằng số đo và chụp ảnh làm bằng chứng.
// =====================================================================
test('@classic-desktop Premium dùng hết bề rộng desktop ở 1366/1440/1600/1920', async ({ page }) => {
  await page.goto('/');
  // Premium Enterprise là mặc định; test tự nhấn nút Premium để kiểm chuyển đổi từ Classic (nếu máy đã chọn Classic).
  await login(page, '0901000001', 'chu123');

  const sizes = [
    { w: 1366, h: 768, ten: '1366x768' },
    { w: 1440, h: 900, ten: '1440x900' },
    { w: 1600, h: 900, ten: '1600x900' },
    { w: 1920, h: 1080, ten: '1920x1080' },
  ];

  /** Đo mức dùng bề rộng: khung nội dung so với vùng còn lại sau sidebar. */
  async function measureUse() {
    return page.evaluate(() => {
      const q = (s: string) => document.querySelector<HTMLElement>(s);
      const box = (el: HTMLElement | null) => (el ? el.getBoundingClientRect() : null);
      const main = box(q('.main'));
      const content = box(q('.content'));
      const avail = main ? main.width : window.innerWidth;
      const nested = [...document.querySelectorAll<HTMLElement>('.content *')]
        .filter((el) => {
          const s = getComputedStyle(el);
          return ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 8)
            || ((s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 8);
        })
        .map((el) => String(el.className || el.tagName)).slice(0, 6);
      return {
        contentW: content ? Math.round(content.width) : 0,
        availW: Math.round(avail),
        ratio: content && avail > 0 ? content.width / avail : 0,
      // Trang cài đặt bị giới hạn 1100px (đúng yêu cầu) ⇒ đo thêm tỷ lệ lấp đầy của chính
      // khung .ux-page so với bề rộng tối đa của nó để không báo "lãng phí" sai.
      ux: (() => {
        const u = document.querySelector<HTMLElement>('.ux-page');
        if (!u) return null;
        const r = u.getBoundingClientRect();
        return { w: Math.round(r.width), centered: Math.abs((r.left - (document.querySelector<HTMLElement>('.content')?.getBoundingClientRect().left ?? 0))) >= 0 };
      })(),
        gutterL: content && main ? Math.round(content.left - main.left) : 0,
        gutterR: content && main ? Math.round(main.right - content.right) : 0,
        nested,
      };
    });
  }

  // Bật Premium bằng đúng cơ chế của ứng dụng (Tài khoản của tôi → Giao diện).
  await mo(page, 'Tài khoản của tôi');
  await page.getByRole('tab', { name: 'Giao diện', exact: true }).click();
  const premiumBtn = page.getByRole('button', { name: /Premium/i }).first();
  await premiumBtn.click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()), { timeout: 10_000 }).not.toBe('');

  // ---- 1. Khung nội dung chung: không bó hẹp giữa màn hình ----
  const widthReport: Record<string, unknown> = {};
  for (const { w, h, ten } of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(200);
    const m = await measureUse();
    widthReport[ten] = m;
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `Trang bị đẩy ngang ở ${ten}`).toBeLessThanOrEqual(w + 1);
    expect(m.ratio, `Khung nội dung chỉ dùng ${(m.ratio * 100).toFixed(1)}% bề rộng khả dụng ở ${ten} (${m.contentW}/${m.availW}px)`).toBeGreaterThan(0.88);
    const waste = (m.gutterL + m.gutterR) / Math.max(1, m.availW);
    expect(waste, `Lãng phí ${(waste * 100).toFixed(1)}% bề rộng ở ${ten} (trái ${m.gutterL}px, phải ${m.gutterR}px)`).toBeLessThanOrEqual(0.12);
    if (w === 1920) expect(m.contentW, 'Khung ở 1920px phải rộng hơn hẳn 1320px cũ').toBeGreaterThan(1400);
    await page.screenshot({ path: `test-results/premium-bocuc-${ten}.png`, fullPage: false });
  }
  console.log('[bocuc] do be rong:', JSON.stringify(widthReport));

  // ---- 2. Dashboard: KPI thành hàng, vùng phân tích + cảnh báo chia cột ----
  await page.setViewportSize({ width: 1920, height: 1080 });
  await mo(page, 'Tổng quan');
  await expect(page.locator('.tms-db')).toBeVisible();
  const dashReport: Record<string, unknown> = {};
  for (const { w, h, ten } of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(240);
    const m = await measureUse();
    const d = await page.evaluate(() => {
      const kpis = document.querySelector<HTMLElement>('.tms-db-kpis');
      const grid = document.querySelector<HTMLElement>('.tms-db-grid');
      const root = document.querySelector<HTMLElement>('.tms-db');
      const cards = [...document.querySelectorAll<HTMLElement>('.tms-db-kpi')].map((c) => Math.round(c.getBoundingClientRect().width));
      return {
        width: root ? Math.round(root.getBoundingClientRect().width) : 0,
        kpiCols: kpis ? getComputedStyle(kpis).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
        kpiWidths: cards,
        gridCols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      };
    });
    dashReport[ten] = { ...m, ...d };
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `Dashboard tràn ngang ở ${ten}`).toBeLessThanOrEqual(w + 1);
    expect(m.ratio, `Dashboard chỉ dùng ${(m.ratio * 100).toFixed(1)}% bề rộng ở ${ten}`).toBeGreaterThan(0.88);
    expect(d.kpiCols, `KPI chỉ có ${d.kpiCols} cột ở ${ten}`).toBeGreaterThanOrEqual(4);
    for (const cw of d.kpiWidths) {
      expect(cw, `Thẻ KPI hẹp bất thường ở ${ten}: ${cw}px`).toBeGreaterThanOrEqual(120);
      expect(cw, `Thẻ KPI dài bất thường ở ${ten}: ${cw}px`).toBeLessThan(d.width * 0.62);
    }
    if (w >= 1180) expect(d.gridCols, `Vùng phân tích không chia 2 cột ở ${ten}`).toBeGreaterThanOrEqual(2);
    await page.screenshot({ path: `test-results/dashboard-${ten}.png`, fullPage: false });
  }
  console.log('[bocuc] do Dashboard:', JSON.stringify(dashReport));

  // ---- 3. Điều hành: bảng xếp chuyến dùng hết khung, chỉ một vùng cuộn ----
  await page.setViewportSize({ width: 1920, height: 1080 });
  await mo(page, 'Điều hành');
  await expect(page.getByRole('heading', { name: /Chuyến ngày/ })).toBeVisible();
  await page.getByRole('button', { name: 'Dạng bảng', exact: true }).click();
  await expect(page.locator('.dh-grid')).toBeVisible();

  const boardReport: Record<string, unknown> = {};
  for (const { w, h, ten } of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(240);
    const m = await measureUse();
    const b = await page.evaluate(() => {
      const wrap = document.querySelector<HTMLElement>('.dh-grid-wrap');
      const grid = document.querySelector<HTMLElement>('.dh-grid');
      if (!wrap || !grid) return null;
      return {
        wrapW: Math.round(wrap.getBoundingClientRect().width),
        gridW: Math.round(grid.getBoundingClientRect().width),
        rows: grid.querySelectorAll('tbody tr').length,
        canScrollY: wrap.scrollHeight > wrap.clientHeight + 8,
        wrapOverflowY: getComputedStyle(wrap).overflowY,
        stickyHead: getComputedStyle(grid.querySelector('thead th')!).position,
      };
    });
    boardReport[ten] = { ...m, board: b };
    expect(b, `Không đo được bảng xếp chuyến ở ${ten}`).not.toBeNull();
    if (!b) continue;
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `Điều hành tràn ngang ở ${ten}`).toBeLessThanOrEqual(w + 1);
    expect(m.ratio, `Điều hành chỉ dùng ${(m.ratio * 100).toFixed(1)}% bề rộng ở ${ten}`).toBeGreaterThan(0.9);
    if (w >= 1200) {
      expect(b.gridW, `Bảng hẹp hơn khung ở ${ten}: ${b.gridW}/${b.wrapW}px`).toBeGreaterThanOrEqual(b.wrapW - 4);
      expect(b.gridW).toBeLessThanOrEqual(b.wrapW + 4);
      expect(b.stickyHead, `Tiêu đề cột không dính ở ${ten}`).toBe('sticky');
    }
    if (b.rows > 8 && b.canScrollY) {
      expect(b.wrapOverflowY, 'Vùng cuộn bảng phải là auto').toMatch(/auto|scroll/);
      const inner = m.nested.filter((c) => !/dh-grid-wrap|dh-rail|table-wrap/.test(c));
      expect(inner, `Có thanh cuộn lồng ngoài bảng ở ${ten}: ${inner.join(', ')}`).toEqual([]);
    }
    await page.screenshot({ path: `test-results/dieu-hanh-${ten}.png`, fullPage: false });
  }
  console.log('[bocuc] do Dieu hanh:', JSON.stringify(boardReport));

  // Trả lại Classic để các bước sau không bị ảnh hưởng.
  await mo(page, 'Tài khoản của tôi');
  await page.getByRole('tab', { name: 'Giao diện', exact: true }).click();
  await page.getByRole('button', { name: /Classic/i }).first().click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'classic');
});

// =====================================================================
// Trang "Giao diện của tôi" — redesign SaaS Enterprise (chỉ lớp Premium).
// Kiểm đúng 8 mục nghiệm thu: chuyển phong cách, chọn & lưu theme, tải lại giữ
// cấu hình, Light/Dark, hover/focus/active/tooltip, sidebar mở/thu gọn, responsive,
// và không hồi quy Classic.
// =====================================================================
test('@classic-desktop Giao diện: Radio Card, Theme Card, lưu cấu hình, Light/Dark, tooltip, responsive', async ({ page }) => {
  await page.goto('/');
  await login(page, '0901000001', 'chu123');
  await mo(page, 'Tài khoản của tôi');
  // Tablist "Cấu hình" và "Tài khoản của tôi" đều có tab tên "Giao diện" ⇒ phải chỉ rõ nhóm.
  await page.getByRole('tablist', { name: 'Tài khoản của tôi' }).getByRole('tab', { name: 'Giao diện', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Giao diện của tôi' })).toBeVisible();

  /** Chụp ảnh từng bước. */
  const shot = (name: string) => page.screenshot({ path: `test-results/ux-${name}.png`, fullPage: false });

  // ---- Bật Premium ----
  await page.locator('.ux-experience > .btn', { hasText: /^Premium Enterprise · Trải nghiệm mới$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pe-shadow-2').trim()), { timeout: 10_000 }).not.toBe('');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(250);

  // ---- 1. Sidebar: icon phẳng, không ô nền; active nền sáng nhẹ ----
  const side = await page.evaluate(() => {
    const link = document.querySelector<HTMLElement>('.side-link:not(.on)');
    const icon = link?.querySelector<HTMLElement>('.fi');
    const on = document.querySelector<HTMLElement>('.side-link.on');
    const onIcon = on?.querySelector<HTMLElement>('.fi');
    const nav = document.querySelector<HTMLElement>('.side-nav');
    // Chỉ đo mục THẬT SỰ hiển thị (mục "Quét QR" bị ẩn trên máy tính bằng display:none).
    const label = [...document.querySelectorAll<HTMLElement>('.side-link > span')]
      .find((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none');
    const cs = (el: Element | null | undefined) => (el ? getComputedStyle(el) : null);
    return {
      iconBg: icon ? cs(icon)!.backgroundColor : '',
      iconShadow: icon ? cs(icon)!.boxShadow : '',
      iconColor: icon ? cs(icon)!.color : '',
      iconW: icon ? Math.round(icon.getBoundingClientRect().width) : 0,
      onBg: on ? cs(on)!.backgroundColor : '',
      onIconColor: onIcon ? cs(onIcon)!.color : '',
      onRadius: on ? cs(on)!.borderRadius : '',
      navScrollbar: nav ? getComputedStyle(nav).scrollbarWidth : '',
      labelVisible: label ? label.getBoundingClientRect().width > 20 : false,
      labelText: label?.textContent ?? '',
    };
  });
  // Không còn ô vuông nền quanh icon
  expect(side.iconBg, `Icon vẫn có nền: ${side.iconBg}`).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  expect(side.iconShadow, 'Icon vẫn còn bóng đổ').toBe('none');
  expect(side.iconW, `Icon phải ~20px, đang ${side.iconW}px`).toBeLessThanOrEqual(22);
  // Màu thanh bên theo Chế độ hiển thị + Mẫu giao diện (không hardcode RGB):
  // Sáng → icon --muted, active tô tint --primary; đối chiếu đúng token/theme đang chạy.
  const sideTokens = await page.evaluate(() => {
    const probe = (css: string) => {
      const d = document.createElement('div');
      d.style.cssText = 'position:absolute;visibility:hidden;' + css;
      document.body.appendChild(d);
      const cs = getComputedStyle(d);
      const out = { color: cs.color, bg: cs.backgroundColor };
      d.remove();
      return out;
    };
    return {
      muted: probe('color: var(--muted);').color,
      primary: probe('color: var(--primary);').color,
      tint: probe('background: color-mix(in srgb, var(--primary) 12%, #fff);').bg,
    };
  });
  expect(side.iconColor.replace(/\s/g, ''), `Icon menu mặc định phải theo token --muted (${sideTokens.muted})`).toBe(sideTokens.muted.replace(/\s/g, ''));
  // Active: nền tint theo --primary, bo 8px, icon theo --primary
  expect(side.onBg.replace(/\s/g, ''), 'Mục đang mở phải tô nền tint theo --primary').toBe(sideTokens.tint.replace(/\s/g, ''));
  expect(side.onRadius).toBe('8px');
  expect(side.onIconColor.replace(/\s/g, ''), 'Icon mục đang mở phải theo --primary').toBe(sideTokens.primary.replace(/\s/g, ''));
  // Ẩn thanh cuộn nhưng vẫn cuộn được
  expect(side.navScrollbar).toBe('none');
  // Không mất tên menu khi mở rộng
  expect(side.labelVisible, `Nhãn menu bị cắt: "${side.labelText}"`).toBe(true);
  expect(side.labelText.length).toBeGreaterThan(1);

  // ---- 2. Thanh tab: underline, active #059669 ----
  const tabInfo = await page.evaluate(() => {
    // .ux-page bọc TRONG .card (component render <section class="card form ux-page">), nên
    // tablist nằm NGOÀI .ux-page — không dùng .ux-page làm tiền tố.
    const t = document.querySelector<HTMLElement>('.nsx-mtabs[aria-label="Tài khoản của tôi"] > button.on');
    const s = t ? getComputedStyle(t) : null;
    // Màu nhấn của trang là token riêng --ux-accent (#059669), có thể bị chính sách
    // người dùng chuyển sang màu nhấn khác — kiểm theo token, không so cứng RGB.
    const accent = getComputedStyle(document.querySelector<HTMLElement>('.ux-page')!).getPropertyValue('--ux-accent').trim();
    return {
      border: s?.borderBottomColor ?? '', width: s?.borderBottomWidth ?? '',
      text: t?.textContent ?? '', accent,
      underlineOnly: s ? s.borderTopWidth === '0px' && s.borderLeftWidth === '0px' : false,
    };
  });
  expect(tabInfo.text).toContain('Giao diện');
  expect(tabInfo.accent, 'Màu nhấn trang cài đặt phải là #059669').toBe('#059669');
  expect(tabInfo.border, 'Tab active không dùng đúng màu nhấn').toBe('rgb(5, 150, 105)');
  expect(tabInfo.width, 'Underline phải dày 2px').toBe('2px');
  expect(tabInfo.underlineOnly, 'Tab phải là underline (chỉ viền dưới)').toBe(true);

  // ---- 3. Radio Card: 2 thẻ cạnh nhau, ≤320px, dấu check đúng state ----
  const radio = await page.evaluate(() => {
    const wrap = document.querySelector<HTMLElement>('.ux-experience');
    const btns = [...document.querySelectorAll<HTMLElement>('.ux-experience > .btn')];
    return {
      count: btns.length,
      widths: btns.map((b) => Math.round(b.getBoundingClientRect().width)),
      tops: btns.map((b) => Math.round(b.getBoundingClientRect().top)),
      pressed: btns.map((b) => b.getAttribute('aria-pressed')),
      borderActive: btns[1] ? getComputedStyle(btns[1]).borderColor : '',
      desc: btns.map((b) => getComputedStyle(b, '::before').content),
      maxW: wrap ? getComputedStyle(wrap).gridTemplateColumns : '',
    };
  });
  expect(radio.count).toBe(2);
  expect(Math.abs(radio.tops[0] - radio.tops[1]), 'Hai Radio Card phải nằm cùng hàng trên desktop (sai lệch tối đa 1px do làm tròn tọa độ)').toBeLessThanOrEqual(1);
  for (const w of radio.widths) expect(w, `Radio Card rộng ${w}px > 320`).toBeLessThanOrEqual(320);
  // State đồng bộ: Premium đang chọn ⇒ aria-pressed [false, true]
  expect(radio.pressed).toEqual(['false', 'true']);
  expect(radio.borderActive, 'Radio Card đang chọn không có viền màu nhấn').toBe('rgb(5, 150, 105)');
  // Có mô tả ngắn
  for (const d of radio.desc) expect(d).not.toBe('none');
  await shot('premium-desktop');

  // ---- 4. Theme Card: lưới 4 cột, chọn & lưu, có dấu tích ----
  const pres = await page.evaluate(() => {
    const grid = document.querySelector<HTMLElement>('.ux-pres');
    const cards = [...document.querySelectorAll<HTMLElement>('.ux-pre')];
    const on = document.querySelector<HTMLElement>('.ux-pre.on');
    return {
      cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      gap: grid ? getComputedStyle(grid).gap : '',
      count: cards.length,
      previewHasSidebar: !!cards[0]?.querySelector('.ux-pv > i'),
      previewHasButton: !!cards[0]?.querySelector('.ux-pv > em'),
      onBorder: on ? getComputedStyle(on).borderColor : '',
      onBorderW: on ? getComputedStyle(on).borderTopWidth : '',
      onCheck: on ? getComputedStyle(on, '::after').content : '',
      onCount: document.querySelectorAll('.ux-pre.on').length,
    };
  });
  expect(pres.cols, `Theme Card phải 4 cột, đang ${pres.cols}`).toBe(4);
  expect(pres.gap.replace(/\s/g, '')).toBe('16px');
  expect(pres.previewHasSidebar && pres.previewHasButton, 'Mini-preview thiếu sidebar/nút nhấn').toBe(true);
  expect(pres.onBorderW).toBe('2px');
  expect(pres.onBorder, 'Theme Card đang chọn không có viền màu nhấn').toBe('rgb(5, 150, 105)');
  expect(pres.onCheck).not.toBe('none');
  expect(pres.onCount, 'Chỉ đúng một theme được chọn').toBe(1);

  // Chọn một theme khác rồi kiểm trạng thái đổi đúng
  const beforePreset = await page.locator('.ux-pre.on > b').first().textContent();
  const otherCard = page.locator('.ux-pre').nth(1);
  const otherName = await otherCard.locator('> b').textContent();
  expect(otherName, 'Chọn nhầm thẻ đang được chọn sẵn').not.toBe(beforePreset);
  await otherCard.click();
  await expect(otherCard).toHaveClass(/on/);
  await expect(otherCard).toHaveAttribute('aria-checked', 'true');
  expect(await page.locator('.ux-pre.on').count(), 'Chọn theme mới phải bỏ chọn theme cũ').toBe(1);
  expect(await page.locator('.ux-pre.on > b').first().textContent()).not.toBe(beforePreset);
  await choThongBaoTuAn(page);

  // ---- 5. Tải lại trang: cấu hình được giữ ----
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'premium');
  await mo(page, 'Tài khoản của tôi');
  await page.getByRole('tablist', { name: 'Tài khoản của tôi' }).getByRole('tab', { name: 'Giao diện', exact: true }).click();
  await expect(page.locator('.ux-pre.on > b').first()).toHaveText(String(otherName));
  await expect(page.locator('.ux-pre.on')).toHaveCount(1);
  // Trả về theme ban đầu ĐÚNG LÚC NÀY (sau khi đã kiểm việc lưu) để test hình học
  // Classic chạy sau không bị lệch vì theme khác.
  await page.locator('.ux-pre', { hasText: beforePreset ?? '' }).first().click();
  await expect(page.locator('.ux-pre.on > b').first()).toHaveText(String(beforePreset));
  await choThongBaoTuAn(page);

  // ---- 6. Light/Dark: chuyển bằng đúng control của ứng dụng ----
  const bgLight = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  // Nhắm đúng nhóm "Chế độ hiển thị": theme card cũng là role=radio và vài tên chứa "Tối"
  // (vd "Than chì · Tối giản, nền tối") nên /Tối/ sẽ khớp 2 phần tử → strict mode lỗi.
  const modeGroup = page.getByRole('radiogroup', { name: 'Chế độ hiển thị' });
  await modeGroup.getByRole('radio', { name: /Tối/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  const bgDark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bgDark, 'Dark Mode không đổi nền').not.toBe(bgLight);
  await shot('premium-dark');
  await modeGroup.getByRole('radio', { name: /Sáng/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');

  // ---- 7. Hover / focus / active ----
  // Focus ring: :focus-visible chỉ bật khi focus bằng BÀN PHÍM, nên phải đi bằng Tab
  // (gọi .focus() bằng JS không kích hoạt :focus-visible). Đếm số phần tử nhận vòng focus
  // trong khu vực cài đặt — phải có ít nhất một, chứng minh điều hướng bàn phím dùng được.
  await page.locator('.ux-page').first().click({ position: { x: 4, y: 4 } });
  let ringCount = 0;
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      return {
        visible: el.matches(':focus-visible'),
        style: s.outlineStyle,
        width: s.outlineWidth,
        tag: el.tagName,
        cls: String(el.className).slice(0, 40),
      };
    });
    if (r?.visible && r.style !== 'none' && r.width !== '0px') { ringCount++; if (ringCount >= 2) break; }
  }
  expect(ringCount, 'Không có vòng focus nào khi đi bằng phím Tab (a11y)').toBeGreaterThanOrEqual(1);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // Hover: kiểm bằng CSSOM thay vì di chuột — sau vòng Tab, focus có thể nằm trong menu và
  // trình duyệt tự cuộn/che phần tử khiến .hover() treo. Cách này chứng minh quy tắc :hover
  // thực sự được nạp và có nền khác rỗng, không phụ thuộc vị trí con trỏ.
  const hoverRules = await page.evaluate(() => {
    const out: { sel: string; bg: string }[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      const walk = (list: CSSRuleList) => {
        for (const rule of Array.from(list)) {
          const r = rule as CSSStyleRule & { cssRules?: CSSRuleList };
          if (r.selectorText?.includes(':hover') && (r.selectorText.includes('.side-link') || r.selectorText.includes('.ux-pre'))) {
            out.push({ sel: r.selectorText, bg: r.style.backgroundColor || r.style.borderColor || '' });
          }
          if (r.cssRules) walk(r.cssRules);
        }
      };
      walk(rules);
    }
    return out;
  });
  const hoverSidebar = hoverRules.filter((r) => r.sel.includes('.side-link') && r.bg && r.bg !== 'transparent');
  expect(hoverSidebar.length, 'Không nạp quy tắc hover cho mục menu thanh bên').toBeGreaterThan(0);

  // ---- 8. Responsive: 4 → 2 → 1–2 cột; không tràn ngang ----
  const colsAt = async (w: number, h: number) => {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(220);
    return page.evaluate(() => {
      const grid = document.querySelector<HTMLElement>('.ux-pres');
      const btns = [...document.querySelectorAll<HTMLElement>('.ux-experience > .btn')];
      return {
        cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
        radioStacked: btns.length === 2 ? Math.abs(btns[0].getBoundingClientRect().top - btns[1].getBoundingClientRect().top) > 8 : false,
        docW: document.documentElement.scrollWidth,
        vw: window.innerWidth,
        fab: (() => {
          const f = document.querySelector<HTMLElement>('.ai-fab');
          if (!f) return null;
          const r = f.getBoundingClientRect();
          const save = [...document.querySelectorAll<HTMLElement>('.ux-page .btn')].find((b) => /Khôi phục mặc định/.test(b.textContent ?? ''));
          const sr = save?.getBoundingClientRect();
          const probe = document.createElement('div');
          probe.style.cssText = 'position:absolute;visibility:hidden;box-shadow:var(--shadow)';
          document.body.appendChild(probe);
          const expectedShadow = getComputedStyle(probe).boxShadow;
          probe.remove();
          return {
            right: Math.round(window.innerWidth - r.right),
            bottom: Math.round(window.innerHeight - r.bottom),
            radius: getComputedStyle(f).borderRadius,
            shadow: getComputedStyle(f).boxShadow,
            expectedShadow,
            overlapsSave: sr ? (r.left < sr.right && r.right > sr.left && r.top < sr.bottom && r.bottom > sr.top) : false,
          };
        })(),
      };
    });
  };

  const desk = await colsAt(1440, 900);
  expect(desk.cols, `1440px phải 4 cột, đang ${desk.cols}`).toBe(4);
  expect(desk.docW, 'Desktop tràn ngang').toBeLessThanOrEqual(1441);

  // Nút Hỏi AI: pill, bóng nhẹ theo token giao diện, cách mép, không che nút Khôi phục
  expect(desk.fab, 'Không thấy nút Hỏi AI').not.toBeNull();
  if (desk.fab) {
    expect(desk.fab.radius).toBe('999px');
    expect(desk.fab.shadow, 'Nút AI phải dùng bóng nhẹ của theme hiện tại').toBe(desk.fab.expectedShadow);
    expect(desk.fab.shadow).not.toBe('none');
    expect(desk.fab.right, 'Nút AI sát mép phải').toBeGreaterThanOrEqual(12);
    expect(desk.fab.bottom, 'Nút AI sát mép dưới').toBeGreaterThanOrEqual(12);
    expect(desk.fab.overlapsSave, 'Nút AI che nút Khôi phục mặc định').toBe(false);
  }

  await page.setViewportSize({ width: 820, height: 1180 });
  const tablet = await colsAt(820, 1180);
  expect(tablet.cols, `Tablet (820px) phải giảm còn 2 cột, đang ${tablet.cols}`).toBe(2);
  expect(tablet.docW, 'Tablet tràn ngang').toBeLessThanOrEqual(821);
  await shot('premium-tablet');

  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await colsAt(390, 844);
  expect(mobile.cols, `Điện thoại phải 1–2 cột, đang ${mobile.cols}`).toBeLessThanOrEqual(2);
  expect(mobile.docW, 'Điện thoại tràn ngang').toBeLessThanOrEqual(391);
  // Radio Card xếp dọc trên điện thoại
  expect(mobile.radioStacked, 'Radio Card không xếp dọc trên điện thoại').toBe(true);
  await shot('premium-mobile');

  // ---- 9. Sidebar mở rộng/thu gọn + tooltip khi thu gọn ----
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.waitForTimeout(200);
  const toggle = page.locator('.side-pin');
  await expect(toggle, 'Không thấy nút ghim menu').toBeVisible();
  await toggle.click();
  await page.waitForTimeout(320);
  const collapsed = await page.evaluate(() => {
    const shell = document.querySelector('.shell');
    const link = document.querySelector<HTMLElement>('.side-link[data-ten]');
    const pin = document.querySelector<HTMLElement>('.side-pin');
    return {
      unpinned: shell?.classList.contains('unpinned') ?? false,
      tooltipLabel: link?.dataset.ten ?? '',
      tooltipTitle: link?.getAttribute('title') ?? '',
      pinVisible: pin ? getComputedStyle(pin).display !== 'none' : false,
    };
  });
  expect(collapsed.unpinned, 'Bấm ghim nhưng menu không thu gọn').toBe(true);
  expect(collapsed.tooltipLabel.length, 'Mục menu thiếu tên cho tooltip khi thu gọn').toBeGreaterThan(1);
  // Có tên chức năng cho tooltip: qua data-ten (dựng tooltip) hoặc title sẵn có của nút
  expect((collapsed.tooltipTitle || collapsed.tooltipLabel).length, 'Không có tên chức năng cho tooltip').toBeGreaterThan(1);
  expect(collapsed.pinVisible, 'Nút ghim bị ẩn khi thu gọn ⇒ không mở lại được').toBe(true);
  await shot('premium-collapsed');
  // Mở lại: rê chuột vào thanh bên rồi bấm ghim
  await page.locator('.sidebar').hover();
  await page.waitForTimeout(260);
  await toggle.click();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.querySelector('.shell')?.classList.contains('unpinned')), 'Không mở lại được sidebar').toBe(false);
  await page.mouse.move(640, 400);

  // ---- 10. Không hồi quy Classic: đổi về Classic, hình thức cũ trở lại ----
  await page.getByRole('button', { name: /Classic · Giao diện hiện tại/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'classic');
  const classic = await page.evaluate(() => {
    const icon = document.querySelector<HTMLElement>('.side-link .fi');
    const pres = document.querySelector<HTMLElement>('.ux-pres');
    const pre = document.querySelector<HTMLElement>('.ux-pre');
    return {
      iconBg: icon ? getComputedStyle(icon).backgroundColor : '',
      iconRadius: icon ? getComputedStyle(icon).borderRadius : '',
      // .ux-pres vốn 4 cột ở CẢ hai giao diện; khác biệt Premium là gap 16px (Classic 10px),
      // viền 2px màu nhấn và dấu tích ::after.
      presGap: pres ? getComputedStyle(pres).gap : '',
      preBorderW: pre ? getComputedStyle(pre).borderTopWidth : '',
      checkMark: pre ? getComputedStyle(pre, '::after').content : '',
      accentToken: (() => {
        const c = document.querySelector<HTMLElement>('.content');
        return c ? getComputedStyle(c).getPropertyValue('--ux-accent').trim() : '';
      })(),
    };
  });
  // Classic phải quay lại đúng hình thức cũ: icon có ô nền, bo góc; không còn dấu hiệu Premium.
  expect(classic.iconBg, 'Classic bị ảnh hưởng: icon mất ô nền').not.toMatch(/rgba\(0, 0, 0, 0\)/);
  expect(classic.iconRadius, 'Classic bị ảnh hưởng: icon mất bo góc').not.toBe('0px');
  expect(classic.presGap, `Classic bị ảnh hưởng: gap lưới theme = ${classic.presGap} (Classic là 10px)`).toBe('10px');
  expect(classic.preBorderW, 'Classic bị ảnh hưởng: theme card bị đổi viền').toBe('1px');
  expect(classic.accentToken, 'Classic bị ảnh hưởng: còn token --ux-accent của Premium').toBe('');
  await page.screenshot({ path: 'test-results/ux-classic-desktop.png', fullPage: false });
});

/** Desktop AI smoke uses the real owner created by the mobile project, not mocked data. */
test('@ai-desktop AI Command Center: Collaboration, Knowledge, Operations, Intelligence và Workforce', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/');
  await login(page, '0901000001', 'chu123');
  await page.evaluate(() => {
    localStorage.setItem('tms.experience-mode', 'premium');
    document.documentElement.dataset.experience = 'premium';
    window.dispatchEvent(new Event('tms-experience'));
  });
  await mo(page, 'AI Command Center');
  await expect(page.getByRole('heading', { name: 'AI Command Center', exact: true })).toBeVisible();
  const width = async () => page.evaluate(() => document.documentElement.scrollWidth);
  for (const [tab, selector] of [
    ['Phối hợp AI', '.tms-ai-collab'], ['Kho tri thức', '.tms-kb'], ['Giám sát', '.tms-ops'], ['Phân tích & dự báo', '.tms-intel'],
  ] as const) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expect(page.locator(selector)).toBeVisible();
    expect(await width(), `${tab} tràn ngang trên desktop`).toBeLessThanOrEqual(1367);
  }
  await page.getByRole('tab', { name: 'Đội ngũ AI' }).click();
  await expect(page.getByLabel('Tìm nhân viên AI')).toBeVisible();
  await expect(page.getByText('E2E Root Agent', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Nhiệm vụ' }).click();
  await expect(page.getByLabel('Lọc theo nhân viên AI')).toBeVisible();
  await page.getByRole('tab', { name: 'Chờ phê duyệt' }).click();
  await expect(page.getByLabel('Lọc trạng thái phê duyệt')).toBeVisible();

  // The same browser switches to another real tenant: drafts must not leak, then return for the owner.
  await page.getByRole('tab', { name: 'Kho tri thức', exact: true }).click();
  await page.getByRole('button', { name: '＋ Thêm tài liệu' }).click();
  const tenantDraft = page.getByRole('dialog', { name: 'Thêm tài liệu tri thức' });
  await tenantDraft.getByLabel('Tiêu đề', { exact: true }).fill('E2E_TENANT_DRAFT: chỉ chủ nhà xe A');
  await tenantDraft.getByRole('button', { name: 'Đóng', exact: true }).last().click();
  await mo(page, 'Tài khoản của tôi');
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await page.getByRole('button', { name: 'Đăng nhập nhà xe khác' }).click();
  await page.getByLabel('Mã nhà xe', { exact: true }).fill('nha-xe-b');
  await login(page, '0903000003', 'chub123');
  await mo(page, 'AI Command Center');
  await page.getByRole('tab', { name: 'Kho tri thức', exact: true }).click();
  await expect(tenantDraft).toBeHidden();
  await page.getByRole('button', { name: '＋ Thêm tài liệu' }).click();
  await expect(tenantDraft.getByLabel('Tiêu đề', { exact: true })).toHaveValue('');
  await tenantDraft.getByRole('button', { name: 'Đóng', exact: true }).last().click();
  await mo(page, 'Tài khoản của tôi');
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  // Login remembers tenant B; the other-tenant form is already open after logout.
  await expect(page.getByLabel('Mã nhà xe', { exact: true })).toHaveValue('nha-xe-b');
  await page.getByLabel('Mã nhà xe', { exact: true }).fill('thinh-phat');
  await login(page, '0901000001', 'chu123');
  await mo(page, 'AI Command Center');
  await page.getByRole('tab', { name: 'Kho tri thức', exact: true }).click();
  await expect(tenantDraft.getByLabel('Tiêu đề', { exact: true })).toHaveValue('E2E_TENANT_DRAFT: chỉ chủ nhà xe A');
  await tenantDraft.getByRole('button', { name: 'Bỏ nháp', exact: true }).click();
  await page.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(tenantDraft).toBeHidden();
});
