// SA08-only helpers for delegated Super Admin accounts and module permissions.
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase, rpc } from './supabase.ts';

async function throwFunctionError(error: unknown): Promise<never> {
  if (error instanceof FunctionsHttpError) {
    const payload = await error.context.json().catch(() => null) as { error?: string } | null;
    throw new Error(payload?.error ?? 'Máy chủ quản lý tài khoản từ chối yêu cầu');
  }
  throw error instanceof Error ? error : new Error(String(error));
}

export interface PlatformAdminRow {
  user_id: string;
  email: string;
  created_at: string;
}

export interface PlatformAdminAccountRow extends PlatformAdminRow {
  permission_codes: string[];
  is_owner: boolean;
  is_locked: boolean;
  locked_at: string | null;
  lock_reason: string | null;
}

export interface PlatformAdminInviteRow {
  id: string;
  email: string;
  user_id: string | null;
  status: 'pending' | 'sent' | 'failed' | 'approved' | 'expired';
  created_at: string;
  expires_at: string;
}

export interface PlatformAdminPermissionOption {
  permission_code: string;
  module_code: string;
  capability: 'view' | 'manage';
  display_name: string;
}

export async function listPlatformAdminAccounts(): Promise<PlatformAdminAccountRow[]> {
  return rpc<PlatformAdminAccountRow[]>('platform_admin_accounts_list');
}

export async function listPlatformAdminInvites(): Promise<PlatformAdminInviteRow[]> {
  return rpc<PlatformAdminInviteRow[]>('platform_admin_invites_list');
}

export async function listPlatformAdminPermissionCatalog(): Promise<PlatformAdminPermissionOption[]> {
  return rpc<PlatformAdminPermissionOption[]>('platform_admin_permission_catalog_list');
}

export async function listMyPlatformAdminPermissions(): Promise<string[]> {
  const rows = await rpc<{ permission_code: string }[]>('platform_admin_my_permissions');
  return (rows ?? []).map((row) => row.permission_code);
}

export async function isPlatformOwner(): Promise<boolean> {
  return rpc<boolean>('platform_admin_is_owner');
}

export async function invitePlatformAdmin(email: string): Promise<{ invite_id: string; status: 'sent' }> {
  const { data, error } = await supabase.functions.invoke('platform-admin-accounts', {
    body: { action: 'invite', email },
  });
  if (error) await throwFunctionError(error);
  return data as { invite_id: string; status: 'sent' };
}

export async function approvePlatformAdminInvite(inviteId: string, permissionCodes: string[]): Promise<string> {
  const { data, error } = await supabase.functions.invoke('platform-admin-accounts', {
    body: { action: 'approve', invite_id: inviteId, permission_codes: permissionCodes },
  });
  if (error) throw error instanceof Error ? error : new Error(String(error));
  const result = data as { user_id?: string; status?: string };
  if (!result.user_id || result.status !== 'approved') throw new Error('Máy chủ chưa xác nhận phê duyệt tài khoản');
  return result.user_id;
}

export async function setPlatformAdminPermissions(userId: string, permissionCodes: string[]): Promise<void> {
  await rpc<void>('platform_admin_permissions_set', {
    p_user_id: userId,
    p_permission_codes: permissionCodes,
  });
}

export async function lockPlatformAdminAccount(userId: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new Error('Bắt buộc nhập lý do tạm khóa tài khoản');
  await rpc<void>('platform_admin_account_lock', {
    p_target_user_id: userId,
    p_reason: reason.trim(),
  });
}

export async function unlockPlatformAdminAccount(userId: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new Error('Bắt buộc nhập lý do mở khóa tài khoản');
  await rpc<void>('platform_admin_account_unlock', {
    p_target_user_id: userId,
    p_reason: reason.trim(),
  });
}

export async function revokePlatformAdminAccount(userId: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new Error('Bắt buộc nhập lý do thu hồi tài khoản');
  // Use the dedicated owner-only RPC so revocation removes membership rather than locking access.
  await rpc<void>('platform_admin_account_revoke', {
    p_target_user_id: userId,
    p_reason: reason.trim(),
  });
}
