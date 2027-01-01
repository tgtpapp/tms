import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { supabase } from '../../src/lib/supabase.ts';
import {
  approvePlatformAdminInvite,
  invitePlatformAdmin,
  isPlatformOwner,
  listMyPlatformAdminPermissions,
  listPlatformAdminAccounts,
  listPlatformAdminInvites,
  listPlatformAdminPermissionCatalog,
  lockPlatformAdminAccount,
  revokePlatformAdminAccount,
  setPlatformAdminPermissions,
  unlockPlatformAdminAccount,
} from '../../src/lib/superAdminAccounts.ts';

test('SA08 owner and account lists call only their dedicated owner-gated RPCs', async () => {
  const calls: Array<{ name: string; args: unknown }> = [];
  mock.method(supabase, 'rpc', async (name: string, args?: unknown) => {
    calls.push({ name, args });
    const data: Record<string, unknown> = {
      platform_admin_is_owner: true,
      platform_admin_accounts_list: [{ user_id: 'secondary-id', email: 'secondary@example.test', created_at: '', permission_codes: ['SA02.view'], is_owner: false }],
      platform_admin_invites_list: [{ id: 'invite-id', email: 'invite@example.test', user_id: null, status: 'pending', created_at: '', expires_at: '' }],
      platform_admin_permission_catalog_list: [{ permission_code: 'SA02.manage', module_code: 'SA02', capability: 'manage', display_name: 'SA02 · Quản lý' }],
      platform_admin_my_permissions: [{ permission_code: 'SA02.view' }, { permission_code: 'SA05.manage' }],
    };
    return { data: data[name], error: null };
  });

  assert.equal(await isPlatformOwner(), true);
  assert.equal((await listPlatformAdminAccounts())[0]?.email, 'secondary@example.test');
  assert.equal((await listPlatformAdminInvites())[0]?.status, 'pending');
  assert.equal((await listPlatformAdminPermissionCatalog())[0]?.permission_code, 'SA02.manage');
  assert.deepEqual(await listMyPlatformAdminPermissions(), ['SA02.view', 'SA05.manage']);
  assert.deepEqual(calls.map((call) => call.name), [
    'platform_admin_is_owner',
    'platform_admin_accounts_list',
    'platform_admin_invites_list',
    'platform_admin_permission_catalog_list',
    'platform_admin_my_permissions',
  ]);
});

test('SA08 permission changes send the exact user and selected permission codes to the owner-only RPC', async () => {
  let call: { name: string; args: unknown } | null = null;
  mock.method(supabase, 'rpc', async (name: string, args?: unknown) => {
    call = { name, args };
    return { data: null, error: null };
  });

  await setPlatformAdminPermissions('secondary-user-id', ['SA02.view', 'SA05.manage']);
  assert.deepEqual(call, {
    name: 'platform_admin_permissions_set',
    args: { p_user_id: 'secondary-user-id', p_permission_codes: ['SA02.view', 'SA05.manage'] },
  });
});

test('SA08 invite and approval use the dedicated Edge Function with explicit actions', async () => {
  const calls: Array<{ url: string; body: unknown }> = [];
  mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const body = await request.clone().json();
    calls.push({ url: request.url, body });
    const payload = (body as { action?: string }).action === 'invite'
      ? { invite_id: 'invite-id', status: 'sent' }
      : { user_id: 'secondary-user-id', status: 'approved' };
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  assert.deepEqual(await invitePlatformAdmin('secondary@example.test'), { invite_id: 'invite-id', status: 'sent' });
  assert.equal(await approvePlatformAdminInvite('invite-id', ['SA02.manage']), 'secondary-user-id');
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.url.endsWith('/functions/v1/platform-admin-accounts')));
  assert.deepEqual(calls.map((call) => call.body), [
    { action: 'invite', email: 'secondary@example.test' },
    { action: 'approve', invite_id: 'invite-id', permission_codes: ['SA02.manage'] },
  ]);
});

test('SA08 approval fails closed when the Edge Function does not confirm approval', async () => {
  mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify({ user_id: null, status: 'pending' }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  ));
  await assert.rejects(
    approvePlatformAdminInvite('invite-id', ['SA02.view']),
    /chưa xác nhận phê duyệt tài khoản/i,
  );
});

test('SA08 temporary lock and unlock preserve separate owner-only RPC contracts', async () => {
  const calls: Array<{ name: string; args: unknown }> = [];
  mock.method(supabase, 'rpc', async (name: string, args?: unknown) => {
    calls.push({ name, args });
    return { data: null, error: null };
  });

  await lockPlatformAdminAccount('secondary-user-id', 'Tạm khóa theo yêu cầu kiểm toán');
  await unlockPlatformAdminAccount('secondary-user-id', 'Đã xác minh và cho phép truy cập lại');
  assert.deepEqual(calls, [
    {
      name: 'platform_admin_account_lock',
      args: { p_target_user_id: 'secondary-user-id', p_reason: 'Tạm khóa theo yêu cầu kiểm toán' },
    },
    {
      name: 'platform_admin_account_unlock',
      args: { p_target_user_id: 'secondary-user-id', p_reason: 'Đã xác minh và cho phép truy cập lại' },
    },
  ]);
  await assert.rejects(lockPlatformAdminAccount('secondary-user-id', '   '), /Bắt buộc nhập lý do/);
  await assert.rejects(unlockPlatformAdminAccount('secondary-user-id', ''), /Bắt buộc nhập lý do/);
});


test('SA08 revoke helper calls the owner-only membership revocation RPC, not temporary lock', async () => {
  let call: { name: string; args: unknown } | null = null;
  mock.method(supabase, 'rpc', async (name: string, args?: unknown) => {
    call = { name, args };
    return { data: null, error: null };
  });
  await revokePlatformAdminAccount('secondary-user-id', 'Đã chấm dứt quyền truy cập');
  assert.deepEqual(call, {
    name: 'platform_admin_account_revoke',
    args: { p_target_user_id: 'secondary-user-id', p_reason: 'Đã chấm dứt quyền truy cập' },
  });
  await assert.rejects(revokePlatformAdminAccount('secondary-user-id', ' '), /Bắt buộc nhập lý do thu hồi/);
});
