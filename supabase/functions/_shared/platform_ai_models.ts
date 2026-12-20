// Danh sách model AI miễn phí đã được Super Admin xác minh trên nền tảng, dùng cho các luồng
// AI chạy bằng khóa DÙNG CHUNG của máy chủ (AI_PROVIDERS): đọc giấy tờ, soạn văn bản, fanpage,
// scan lệnh khi lưu Drive. Registry rỗng (chưa cấu hình) ⇒ trả [] để giữ nguyên hành vi cũ.
//
// Chỉ đọc qua RPC service-only `svc_platform_ai_approved_models`; không đọc bảng registry,
// không đụng khóa hay dữ liệu nhà xe nào.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { loadApprovedFreeModels } from './tenant_ai.ts';

export async function loadPlatformApprovedModels(
  supabaseUrl: string,
  serviceKey: string,
  provider = 'gemini',
  capability = 'text',
): Promise<string[]> {
  if (!supabaseUrl.trim() || !serviceKey.trim()) return [];
  const svc = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return await loadApprovedFreeModels(
    serviceKey,
    provider,
    capability,
    async (p, c) => await svc.rpc('svc_platform_ai_approved_models', { p_provider: p, p_capability: c }),
  );
}
