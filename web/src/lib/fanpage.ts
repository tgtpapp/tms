// Fanpage Facebook: gọi Edge Function `fanpage` (mã truy cập Fanpage chỉ nằm ở máy chủ).
import { config } from '../config';
import { supabase } from './supabase';

/** Địa chỉ Meta gọi về sau khi nhà xe cấp quyền (khai báo trong ứng dụng Meta: Valid OAuth Redirect URI) */
export const fanpageRedirectUri = `${config.supabaseUrl.replace(/\/$/, '')}/functions/v1/fanpage`;

export async function fanpageCall<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('fanpage', { body });
  if (error) throw new Error(await fnError(error));
  return data as T;
}

export const fanpageConnectUrl = async (): Promise<string> =>
  (await fanpageCall<{ url: string }>({ action: 'connect', return_url: `${window.location.origin}${window.location.pathname}` })).url;

/** Giờ Việt Nam (UTC+7) cho ô nhập datetime-local, và ngược lại */
export function toVnInput(iso: string): string {
  return new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 16);
}
export function fromVnInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(`${v}:00+07:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

async function fnError(e: unknown): Promise<string> {
  const ctx = (e as { context?: Response }).context;
  if (ctx && typeof ctx.json === 'function') {
    const j = await ctx.json().catch(() => null) as { error?: string } | null;
    if (j?.error) return j.error;
  }
  return e instanceof Error ? e.message : String(e);
}
