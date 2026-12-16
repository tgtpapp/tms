import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { ReaderError } from './doc_reader.ts';

export type CollaborationHandoff = {
  collaboration: boolean;
  run_id?: string;
  goal?: string;
  task_key?: string;
  dependencies?: Array<{ key: string; result: unknown }>;
};

/**
 * Only the service client may call this RPC. Tenant/task are bound by the verified
 * user authorization and claim request; the token is returned by that same claim.
 * No user JWT/creator identity is forwarded to the handoff.
 */
export async function loadWorkerHandoff(
  service: Pick<SupabaseClient, 'rpc'>,
  tenantId: string,
  taskId: string,
  claimToken: string,
): Promise<CollaborationHandoff> {
  if (!tenantId || !taskId || !claimToken) {
    throw new ReaderError(503, 'Worker thiếu ngữ cảnh nhiệm vụ hoặc claim để nhận bàn giao.');
  }
  const { data, error } = await service.rpc('ai_task_worker_handoff_internal', {
    p_tenant: tenantId,
    p_task: taskId,
    p_claim_token: claimToken,
  });
  if (error) {
    const code = typeof error.code === 'string' ? error.code : '';
    if (code === '40001') {
      throw new ReaderError(503, 'Worker mất lease trước khi nhận bàn giao; nhiệm vụ sẽ được thử lại.');
    }
    const status = code === '42501' ? 403 : code === 'P0002' ? 404 : code === '22023' ? 409 : 503;
    throw new ReaderError(status, status >= 500
      ? 'Tạm thời không lấy được dữ liệu bàn giao; Worker sẽ thử lại theo giới hạn.'
      : 'Không được phép hoặc trạng thái task không hợp lệ để nhận dữ liệu bàn giao.');
  }
  if (!data || typeof data !== 'object' || typeof (data as CollaborationHandoff).collaboration !== 'boolean') {
    throw new ReaderError(503, 'Phản hồi bàn giao không hợp lệ; Worker sẽ thử lại.');
  }
  const handoff = data as CollaborationHandoff;
  if (handoff.collaboration && !Array.isArray(handoff.dependencies)) {
    throw new ReaderError(503, 'Dữ liệu bàn giao collaboration không hợp lệ; Worker sẽ thử lại.');
  }
  return handoff;
}
