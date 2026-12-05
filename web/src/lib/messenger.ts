// Tab "Messenger Fanpage" trong popup Hỏi AI: xem tin khách chưa trả lời và gửi trả lời qua backend hiện có.
// - Danh sách tin chờ trả lời đọc từ bảng fanpage_inbox (RLS: chỉ người có quyền settings.view mới thấy).
// - Gửi trả lời: xếp hàng qua RPC queue_fanpage_reply rồi gọi Edge Function `fanpage` (send_now) để gửi
//   qua Meta Graph API; tin nhập tay (không có trong hộp thư) gửi trực tiếp bằng PSID qua send_direct.
// - Mã truy cập Fanpage chỉ nằm ở máy chủ, không bao giờ ra trình duyệt.
import { fanpageCall } from './fanpage';
import { rpc, supabase } from './supabase';

export interface PendingInbox {
  id: string;
  channel: 'tin_nhan' | 'binh_luan';
  sender_name: string | null;
  message: string;
  state: string;
  reply_error: string | null;
  received_at: string;
}

export interface FanpageStatus {
  connected: boolean;
  page_name: string | null;
  connected_at: string | null;
}

/** Tin nhắn / bình luận đang chờ nhân viên trả lời (mới nhất trước). Không có quyền xem → trả rỗng. */
export async function listPendingInbox(limit = 10): Promise<PendingInbox[]> {
  const { data, error } = await supabase
    .from('fanpage_inbox')
    .select('id, channel, sender_name, message, state, reply_error, received_at')
    .in('state', ['cho_duyet', 'loi'])
    .order('received_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as PendingInbox[];
}

/** Trạng thái kết nối Fanpage của nhà xe (null = không có quyền xem). */
export async function getFanpageStatus(): Promise<FanpageStatus | null> {
  return rpc<FanpageStatus | null>('fanpage_status');
}

/** Xếp trả lời cho một tin trong hộp thư rồi gửi ngay qua Meta Graph API. */
export async function queueAndSendInboxReply(id: string, text: string): Promise<void> {
  await rpc('queue_fanpage_reply', { p_id: id, p_text: text });
  await fanpageCall({ action: 'send_now' });
}

/** Gửi trực tiếp tới khách bằng PSID (tin nhập tay, không có trong hộp thư). */
export async function sendDirectMessage(recipientId: string, text: string): Promise<void> {
  await fanpageCall({ action: 'send_direct', recipient_id: recipientId, text });
}
