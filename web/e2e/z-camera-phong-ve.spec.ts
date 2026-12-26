import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

async function loginTenant(page: Page, phone: string, code: string, password: string) {
  await page.goto('/');
  // The disposable CI fixture seeds a platform admin directly before the tenant
  // account, so this test exercises tenant login rather than the one-time bootstrap flow.
  await expect(page.getByRole('heading', { name: 'Đăng nhập', exact: true })).toBeVisible({ timeout: 30_000 });
  const codeField = page.getByLabel('Mã nhà xe', { exact: true });
  if (!(await codeField.count())) await page.getByRole('button', { name: 'Đăng nhập nhà xe khác', exact: true }).click();
  await page.getByLabel('Mã nhà xe', { exact: true }).fill(code);
  await page.getByLabel('Số điện thoại', { exact: true }).fill(phone);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('.mtab-bar')).toBeVisible({ timeout: 30_000 });
}

async function openBranches(page: Page) {
  if (await page.evaluate(() => window.innerWidth < 720)) {
    await page.locator('.mtab-bar button.mtab').filter({ hasText: /^Menu$/ }).click();
    const row = page.locator('button.adm-row').filter({ hasText: 'Chi nhánh & phòng vé' }).first();
    await expect(row).toBeVisible();
    await row.click();
    return;
  }
  await page.locator('.side-nav button.side-link').filter({ hasText: 'Chi nhánh & phòng vé' }).click();
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

let activeFixture: { testDb: string; tenantId: string; userId: string; bootstrapUserId: string } | null = null;

test.afterEach(() => {
  const fixture = activeFixture;
  activeFixture = null;
  if (!fixture) return;
  const cleanupSql = `
    begin;
    delete from public.place_cameras where tenant_id = ${sqlLiteral(fixture.tenantId)}::uuid;
    delete from public.ticket_offices where tenant_id = ${sqlLiteral(fixture.tenantId)}::uuid;
    delete from public.branches where tenant_id = ${sqlLiteral(fixture.tenantId)}::uuid;
    delete from public.platform_admins where user_id = ${sqlLiteral(fixture.bootstrapUserId)}::uuid;
    delete from auth.users where id in (${sqlLiteral(fixture.userId)}::uuid, ${sqlLiteral(fixture.bootstrapUserId)}::uuid);
    delete from public.roles where tenant_id = ${sqlLiteral(fixture.tenantId)}::uuid;
    delete from public.tenant_settings where tenant_id = ${sqlLiteral(fixture.tenantId)}::uuid;
    -- audit_logs has no tenant FK today; clean it before tenant removal so a future FK is also safe.
    delete from public.audit_logs where tenant_id = ${sqlLiteral(fixture.tenantId)}::uuid;
    delete from public.tenants where id = ${sqlLiteral(fixture.tenantId)}::uuid;
    commit;
  `;
  execFileSync('psql', [fixture.testDb, '-v', 'ON_ERROR_STOP=1', '-c', cleanupSql], { stdio: 'pipe' });
});

test('Camera phòng vé: chuyển lưới, tab TMS và mở modal lại không khởi tạo lại luồng', async ({ page }) => {
  const testDb = process.env.TMS_TEST_DB;
  test.skip(!testDb, 'E2E Camera cần TMS_TEST_DB để tự seed tenant/phòng vé/user cục bộ.');

  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1_000_000).toString(36)}`;
  const code = `cam-e2e-${suffix}`.slice(0, 38);
  const phone = `09${String(Math.floor(Math.random() * 100_000_000)).padStart(8, '0')}`;
  const password = 'CamE2E!91';
  const domain = process.env.VITE_LOGIN_EMAIL_DOMAIN || 'login.tms.invalid';
  const email = `${phone}.${code}@${domain}`.toLowerCase();
  const tenantId = randomUUID();
  const userId = randomUUID();
  const bootstrapUserId = randomUUID();
  const branchId = randomUUID();
  const officeId = randomUUID();
  const cameraId = randomUUID();
  const branchCode = `br-${suffix}`.slice(0, 30);
  const officeCode = `of-${suffix}`.slice(0, 30);
  const branchName = `Chi nhánh Camera ${suffix}`;
  const officeName = `Phòng vé Camera ${suffix}`;
  const imagePath = `/mock/camera-${suffix}.png`;
  const streamUrl = `http://127.0.0.1:4173${imagePath}`;

  const fixtureSql = `
    begin;
    insert into public.tenants (id, code, name, phone)
    values (${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(code)}, ${sqlLiteral(`TMS E2E Camera ${suffix}`)}, ${sqlLiteral(phone)});

    -- Seed platform initialization in this disposable CI database before the tenant
    -- user is inserted. The CI allowlist trigger grants its one-time slot to this
    -- first Auth user; consume it only in the local fixture, never via app bootstrap.
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      confirmation_token, recovery_token, email_change, email_change_token_new,
      email_change_token_current, reauthentication_token,
      created_at, updated_at, raw_app_meta_data, raw_user_meta_data
    ) values (
      '00000000-0000-0000-0000-000000000000'::uuid,
      ${sqlLiteral(bootstrapUserId)}::uuid, 'authenticated', 'authenticated',
      ${sqlLiteral(`camera-e2e-bootstrap-${suffix}@tms.invalid`)},
      extensions.crypt('CamBootstrap!91', extensions.gen_salt('bf', 12)),
      now(), '', '', '', '', '', '', now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb
    );
    insert into public.platform_admins (user_id) values (${sqlLiteral(bootstrapUserId)}::uuid);
    delete from public.platform_bootstrap_allowlist where user_id = ${sqlLiteral(bootstrapUserId)}::uuid;

    -- GoTrue requires authenticated audience/role and initialized token columns.
    -- The email identity row is also required for password sign-in to resolve this account.
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      confirmation_token, recovery_token, email_change, email_change_token_new,
      email_change_token_current, reauthentication_token,
      created_at, updated_at, raw_app_meta_data, raw_user_meta_data
    )
    values (
      '00000000-0000-0000-0000-000000000000'::uuid,
      ${sqlLiteral(userId)}::uuid, 'authenticated', 'authenticated', ${sqlLiteral(email)},
      extensions.crypt(${sqlLiteral(password)}, extensions.gen_salt('bf', 12)),
      now(), '', '', '', '', '', '',
      now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb
    );

    insert into auth.identities (
      id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), ${sqlLiteral(email)}, ${sqlLiteral(userId)}::uuid,
      jsonb_build_object('sub', ${sqlLiteral(userId)}, 'email', ${sqlLiteral(email)}, 'email_verified', true, 'phone_verified', false),
      'email', now(), now(), now()
    );

    insert into public.app_users (id, tenant_id, phone, full_name)
    values (${sqlLiteral(userId)}::uuid, ${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(phone)}, ${sqlLiteral(`Camera E2E ${suffix}`)});

    select app.seed_system_roles(${sqlLiteral(tenantId)}::uuid);
    insert into public.user_roles (tenant_id, user_id, role_id, scope_type, scope_id, created_by)
    select ${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(userId)}::uuid, r.id, 'tenant', null, ${sqlLiteral(userId)}::uuid
    from public.roles r where r.tenant_id = ${sqlLiteral(tenantId)}::uuid and r.code = 'owner';
    insert into public.user_permission_denies (tenant_id, user_id, permission_code)
    values (${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(userId)}::uuid, 'office.view');

    insert into public.branches (id, tenant_id, code, name, address, phone)
    values (${sqlLiteral(branchId)}::uuid, ${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(branchCode)}, ${sqlLiteral(branchName)}, 'Địa chỉ E2E', ${sqlLiteral(phone)});

    insert into public.ticket_offices (id, tenant_id, branch_id, code, name, address, phone)
    values (${sqlLiteral(officeId)}::uuid, ${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(branchId)}::uuid,
            ${sqlLiteral(officeCode)}, ${sqlLiteral(officeName)}, 'Quầy E2E', ${sqlLiteral(phone)});

    insert into public.place_cameras (
      id, tenant_id, branch_id, office_id, name, channel_no, protocol, proxy_mode,
      stream_url, serial_no, is_active, sort_order
    ) values (
      ${sqlLiteral(cameraId)}::uuid, ${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(branchId)}::uuid, ${sqlLiteral(officeId)}::uuid,
      'Camera cổng E2E', 1, 'mjpeg', 'hls', ${sqlLiteral(streamUrl)}, 'E2E-SERIAL-001', true, 1
    );
    commit;
  `;
  activeFixture = { testDb: testDb!, tenantId, userId, bootstrapUserId };
  execFileSync('psql', [testDb!, '-v', 'ON_ERROR_STOP=1', '-c', fixtureSql], { stdio: 'pipe' });

  let imageRequests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === imagePath) imageRequests += 1;
  });
  await page.route(`**${imagePath}`, (route) => route.fulfill({
    status: 200,
    contentType: 'image/png',
    headers: { 'cache-control': 'no-store' },
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  }));

  await loginTenant(page, phone, code, password);
  await openBranches(page);
  const officeRow = page.locator('.branch-place-row').filter({ hasText: officeName }).first();
  await expect(officeRow).toBeVisible();
  await expect(officeRow.getByTestId('open-place-info')).toBeVisible();
  await officeRow.getByTestId('open-place-info').click();
  await expect(page.getByTestId('cam-place-info')).toContainText(officeName);
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();
  await officeRow.getByTestId('open-camera').click();

  await expect(page.getByTestId('cam-modal-root')).toBeVisible();
  await expect(page.getByTestId('cam-no-view-perm')).toBeVisible();
  await page.getByTestId('cam-tab-config').click();
  await expect(page.getByTestId('cam-config-panel')).toBeVisible();
  await expect(page.getByTestId('cam-config-panel')).toContainText('ẩn do thiếu quyền office.view');
  expect(await page.getByTestId('cam-config-panel').innerText()).not.toContain(streamUrl);

  // Revoking/granting view while only config rows are in memory must not leak URL or leave a dead slot.
  const grantViewSql = `delete from public.user_permission_denies
    where tenant_id = ${sqlLiteral(tenantId)}::uuid and user_id = ${sqlLiteral(userId)}::uuid and permission_code = 'office.view'`;
  execFileSync('psql', [testDb!, '-v', 'ON_ERROR_STOP=1', '-c', grantViewSql], { stdio: 'pipe' });
  await page.route('**/rest/v1/rpc/cam_list**', async (route) => {
    await new Promise<void>((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.evaluate(() => window.dispatchEvent(new Event('tms-quyen')));
  const liveTab = page.getByRole('button', { name: /Luồng trực tiếp/ });
  await expect(liveTab).toBeVisible();
  await liveTab.click();
  await expect(page.getByTestId('cam-grid')).toHaveAttribute('data-layout', '2x2');
  const card = page.locator(`[data-cam-id="${cameraId}"]`);
  await expect(card.getByTestId('cam-status')).toHaveText('Online');
  await expect(card).toHaveAttribute('data-session-seq', '1');
  await expect.poll(() => imageRequests).toBe(1);
  await expect.poll(() => page.locator('.cam-media-layer').evaluate((el) => (el as HTMLElement).style.left)).not.toBe('-9999px');

  // Từng mode/grid chỉ đổi CSS và vị trí lớp phủ; không nạp lại phần tử ảnh hay session.
  for (const layout of ['3x3', '4x4', '1x1', '2x2']) {
    await page.locator(`[data-layout="${layout}"]`).first().click();
    await expect(page.getByTestId('cam-grid')).toHaveAttribute('data-layout', layout);
    await expect(card).toHaveAttribute('data-session-seq', '1');
    expect(imageRequests).toBe(1);
  }
  await card.getByRole('button', { name: /Ô đơn/ }).click();
  await expect(page.getByTestId('cam-grid')).toHaveAttribute('data-layout', '1x1');
  await expect(card).toHaveAttribute('data-session-seq', '1');
  expect(imageRequests).toBe(1);

  // Thu hồi rồi cấp lại quyền ngay khi đang ở tab Live: phiên phải dừng/scrub và tự tải lại khi quyền về.
  const revokeLiveSql = `insert into public.user_permission_denies (tenant_id, user_id, permission_code)
    values (${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(userId)}::uuid, 'office.view')
    on conflict (tenant_id, user_id, permission_code) do nothing`;
  execFileSync('psql', [testDb!, '-v', 'ON_ERROR_STOP=1', '-c', revokeLiveSql], { stdio: 'pipe' });
  await page.evaluate(() => window.dispatchEvent(new Event('tms-quyen')));
  await expect(page.getByTestId('cam-no-view-perm')).toBeVisible();
  await expect(page.locator(`[data-cam-id="${cameraId}"]`)).toHaveCount(0);
  const regrantLiveSql = `delete from public.user_permission_denies
    where tenant_id = ${sqlLiteral(tenantId)}::uuid and user_id = ${sqlLiteral(userId)}::uuid and permission_code = 'office.view'`;
  execFileSync('psql', [testDb!, '-v', 'ON_ERROR_STOP=1', '-c', regrantLiveSql], { stdio: 'pipe' });
  await page.evaluate(() => window.dispatchEvent(new Event('tms-quyen')));
  await expect.poll(() => imageRequests).toBe(2);
  const restoredCard = page.locator(`[data-cam-id="${cameraId}"]`);
  await expect(restoredCard.getByTestId('cam-status')).toHaveText('Online');
  await expect(restoredCard).toHaveAttribute('data-session-seq', '1');

  // Thoát sang tab phụ Cấu hình rồi quay lại Luồng trực tiếp; cam_list đồng bộ nhưng không reconnect session cũ.
  await page.getByTestId('cam-tab-config').click();
  await expect(page.getByTestId('cam-config-panel')).toBeVisible();
  await page.getByRole('button', { name: /Luồng trực tiếp/ }).click();
  const afterConfigCard = page.locator(`[data-cam-id="${cameraId}"]`);
  await expect(afterConfigCard.getByTestId('cam-status')).toHaveText('Online');
  await expect(afterConfigCard).toHaveAttribute('data-session-seq', '1');
  expect(imageRequests).toBe(2);

  // Đóng modal để chuyển sang Bán vé: video/ảnh chạy trong CameraDock và vẫn là cùng một phần tử/session.
  await page.getByRole('button', { name: 'Đóng cửa sổ' }).click();
  await expect(page.getByTestId('cam-dock')).toBeVisible();
  await page.locator('.mtab-bar button.mtab').filter({ hasText: /^Bán vé$/ }).click();
  await expect(page.locator('.mtab-bar button.mtab[aria-current="page"]')).toContainText('Bán vé');
  await expect(page.getByTestId('cam-dock')).toBeVisible();
  expect(imageRequests).toBe(2);

  await page.getByTestId('cam-dock-open').click();
  await expect(page.getByTestId('cam-modal-root')).toBeVisible();
  const reopenedCard = page.locator(`[data-cam-id="${cameraId}"]`);
  await expect(reopenedCard.getByTestId('cam-status')).toHaveText('Online');
  await expect(reopenedCard).toHaveAttribute('data-session-seq', '1');
  expect(imageRequests).toBe(2);

  // Cấu hình có thể trả URL khi quyền xem còn hiệu lực, nhưng nếu quyền bị thu hồi
  // trước lúc RPC về thì URL cũ không được đưa vào form React.
  await page.getByTestId('cam-tab-config').click();
  const configPanel = page.getByTestId('cam-config-panel');
  await expect(configPanel).toBeVisible();
  let signalConfigFetched!: () => void;
  const configFetched = new Promise<void>((resolve) => { signalConfigFetched = resolve; });
  let releaseConfig!: () => void;
  const holdConfig = new Promise<void>((resolve) => { releaseConfig = resolve; });
  await page.route('**/rest/v1/rpc/cam_get_config**', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    expect(body, 'stale RPC response contains the URL while office.view is still granted').toContain(streamUrl);
    signalConfigFetched();
    await holdConfig;
    await route.fulfill({ response, body });
  });
  const configRow = configPanel.locator('.cam-cfg-item').filter({ hasText: 'Camera cổng E2E' });
  await configRow.getByRole('button', { name: 'Sửa', exact: true }).click();

  try {
    await configFetched;
    const revokeViewSql = `insert into public.user_permission_denies (tenant_id, user_id, permission_code)
      values (${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(userId)}::uuid, 'office.view')
      on conflict (tenant_id, user_id, permission_code) do nothing`;
    execFileSync('psql', [testDb!, '-v', 'ON_ERROR_STOP=1', '-c', revokeViewSql], { stdio: 'pipe' });
    await page.evaluate(() => window.dispatchEvent(new Event('tms-quyen')));
    await expect(page.getByRole('button', { name: /Luồng trực tiếp/ })).toHaveCount(0);
  } finally {
    releaseConfig();
  }

  const streamUrlInput = configPanel.getByLabel('URL luồng cho trình duyệt (http/https)');
  await expect(streamUrlInput).toHaveValue('');
  await expect(streamUrlInput).toHaveAttribute('placeholder', /URL hiện có được ẩn/);
  expect(await configPanel.innerText()).not.toContain(streamUrl);

  // Responsive modal Camera: mọi viewport phải nằm gọn trong màn hình, kể cả khi mở QR/DMSS,
  // tab Cấu hình và ở trạng thái 1 camera -> 4 camera -> 0 camera.
  const expectModalFitsViewport = async (vpWidth: number): Promise<void> => {
    await expect.poll(
      () => page.evaluate(() => document.documentElement.scrollWidth),
      { timeout: 15_000 },
    ).toBeLessThanOrEqual(vpWidth + 1);
    const fits = await page.evaluate(() => {
      const modal = document.querySelector('.modal.cam-modal')?.getBoundingClientRect();
      const close = document.querySelector('.modal.cam-modal .modal-x')?.getBoundingClientRect();
      if (!modal || !close) return false;
      const vw = window.innerWidth;
      return modal.left >= 4 && modal.right <= vw - 4
        && close.left >= 0 && close.right <= vw + 1 && close.top >= 0;
    });
    expect(fits, `Modal Camera bị cắt/tràn ngang ở viewport ${vpWidth}px`).toBe(true);
  };
  const expectCardsFitModal = async (): Promise<void> => {
    const fits = await page.evaluate(() => {
      const modal = document.querySelector('.modal.cam-modal')?.getBoundingClientRect();
      if (!modal) return false;
      const cardsOk = [...document.querySelectorAll('.cam-card')].every((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.left >= modal.left - 1 && r.right <= modal.right + 1;
      });
      const screensOk = [...document.querySelectorAll('.cam-screen')].every((el) => {
        const r = el.getBoundingClientRect();
        return r.width < 2 || Math.abs(r.width / r.height - 16 / 9) < 0.06;
      });
      return cardsOk && screensOk;
    });
    expect(fits, 'Thẻ camera/màn hình phải nằm trong modal và giữ tỷ lệ 16/9').toBe(true);
  };

  // Cấp lại office.view (đoạn trên đã thu hồi) để quay về tab Luồng trực tiếp kiểm tra responsive.
  execFileSync('psql', [testDb!, '-v', 'ON_ERROR_STOP=1', '-c', regrantLiveSql], { stdio: 'pipe' });
  await page.evaluate(() => window.dispatchEvent(new Event('tms-quyen')));
  const responsiveLiveTab = page.getByRole('button', { name: /Luồng trực tiếp/ });
  await expect(responsiveLiveTab).toBeVisible();
  await responsiveLiveTab.click();
  await expect(page.getByTestId('cam-grid')).toBeVisible();

  for (const vp of [
    { width: 320, height: 700 },
    { width: 360, height: 740 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
    { width: 768, height: 1024 },
    { width: 1366, height: 900 },
  ]) {
    await page.setViewportSize(vp);
    await expect(page.getByTestId('cam-modal-root')).toBeVisible();
    await expectModalFitsViewport(vp.width);
    await expectCardsFitModal();
  }

  // Panel QR/DMSS mở được và mã QR không bị cắt ở bề hẹp.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('cam-toggle-dmss').click();
  const dmssPanel = page.getByTestId('cam-dmss-panel');
  await expect(dmssPanel).toBeVisible();
  await expect(dmssPanel.locator('.cam-qr-img')).toBeVisible();
  const qrFits = await page.evaluate(() => {
    const modal = document.querySelector('.modal.cam-modal')?.getBoundingClientRect();
    const img = document.querySelector('[data-testid="cam-dmss-panel"] .cam-qr-img')?.getBoundingClientRect();
    return !!modal && !!img && img.width > 0 && img.left >= modal.left - 1 && img.right <= modal.right + 1;
  });
  expect(qrFits, 'Mã QR trong panel DMSS phải nằm gọn trong modal ở viewport 390px').toBe(true);
  await expectModalFitsViewport(390);

  // Tab Cấu hình (danh sách + nút thao tác) cũng không tràn ở bề hẹp/lớn.
  for (const vpWidth of [320, 768]) {
    await page.setViewportSize({ width: vpWidth, height: 900 });
    await page.getByTestId('cam-tab-config').click();
    await expect(page.getByTestId('cam-config-panel')).toBeVisible();
    await expectModalFitsViewport(vpWidth);
    const panelFits = await page.evaluate(() => {
      const modal = document.querySelector('.modal.cam-modal')?.getBoundingClientRect();
      const panel = document.querySelector('[data-testid="cam-config-panel"]')?.getBoundingClientRect();
      return !!modal && !!panel && panel.left >= modal.left - 1 && panel.right <= modal.right + 1;
    });
    expect(panelFits, `Panel cấu hình phải nằm trong modal ở viewport ${vpWidth}px`).toBe(true);
    await page.getByRole('button', { name: /Luồng trực tiếp/ }).click();
    await expect(page.getByTestId('cam-grid')).toBeVisible();
  }

  // Trạng thái 4 camera: thêm 3 kênh vào cùng phòng vé rồi kiểm tra lại các bề tiêu biểu.
  const extraCamerasSql = `
    insert into public.place_cameras (
      id, tenant_id, branch_id, office_id, name, channel_no, protocol, proxy_mode,
      stream_url, serial_no, is_active, sort_order
    ) values
      (${sqlLiteral(randomUUID())}::uuid, ${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(branchId)}::uuid, ${sqlLiteral(officeId)}::uuid,
       'Camera cổng E2E 2', 2, 'mjpeg', 'hls', ${sqlLiteral(streamUrl)}, 'E2E-SERIAL-002', true, 2),
      (${sqlLiteral(randomUUID())}::uuid, ${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(branchId)}::uuid, ${sqlLiteral(officeId)}::uuid,
       'Camera cổng E2E 3', 3, 'mjpeg', 'hls', ${sqlLiteral(streamUrl)}, 'E2E-SERIAL-003', true, 3),
      (${sqlLiteral(randomUUID())}::uuid, ${sqlLiteral(tenantId)}::uuid, ${sqlLiteral(branchId)}::uuid, ${sqlLiteral(officeId)}::uuid,
       'Camera cổng E2E 4', 4, 'mjpeg', 'hls', ${sqlLiteral(streamUrl)}, 'E2E-SERIAL-004', true, 4);
  `;
  execFileSync('psql', [testDb!, '-v', 'ON_ERROR_STOP=1', '-c', extraCamerasSql], { stdio: 'pipe' });
  await page.getByRole('button', { name: /Luồng trực tiếp/ }).click();
  await expect(page.locator('.cam-card')).toHaveCount(4);
  for (const vp of [{ width: 320, height: 700 }, { width: 390, height: 844 }, { width: 768, height: 1024 }]) {
    await page.setViewportSize(vp);
    await expectModalFitsViewport(vp.width);
    await expectCardsFitModal();
  }

  // Trạng thái 0 camera: lưới biến mất, thông báo trống hiển thị và modal vẫn gọn trong màn hình.
  execFileSync('psql', [testDb!, '-v', 'ON_ERROR_STOP=1', '-c',
    `delete from public.place_cameras where tenant_id = ${sqlLiteral(tenantId)}::uuid`], { stdio: 'pipe' });
  await page.getByRole('button', { name: /Luồng trực tiếp/ }).click();
  await expect(page.getByTestId('cam-empty-list')).toBeVisible();
  await expect(page.locator('.cam-card')).toHaveCount(0);
  for (const vpWidth of [320, 768]) {
    await page.setViewportSize({ width: vpWidth, height: 900 });
    await expectModalFitsViewport(vpWidth);
  }
  await page.setViewportSize({ width: 412, height: 915 });
});
