// AI Studio: lớp GỌI Edge Function `ai-studio` (không chứa logic thuần — xem aiStudioLogic.ts).
// Lỗi HTTP được đọc thân JSON để đưa đúng câu chữ tiếng Việt của máy chủ ra giao diện.
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from './supabase.ts';

/** Gọi Edge Function ai-studio; ném Error có thông điệp tiếng Việt từ máy chủ. */
export async function invokeAiStudio<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('ai-studio', { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = (await error.context.json().catch(() => null)) as { error?: string } | null;
      throw new Error(payload?.error ?? error.message);
    }
    throw new Error(error.message);
  }
  return data as T;
}
