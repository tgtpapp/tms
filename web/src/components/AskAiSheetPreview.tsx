import { useState } from 'react';
import { AskAiSheet, type AskAiContextData } from './AskAiSheet';

/* ============================================================================
   Bản xem trước AskAiSheet — chỉ hiện khi URL có ?askai-preview=1.
   Không ảnh hưởng bất kỳ trang nào khác (trả về null khi không có tham số).
   Nguồn trả lời ở đây là PHẢN HỒI MẪU có ghi rõ "bản xem trước" nhằm đánh giá
   giao diện (markdown, skeleton, thanh tác vụ); khi gắn vào nghiệp vụ thật,
   truyền onSendMessage dẫn vào backend AI thật của TMS.
   ========================================================================== */

export function AskAiSheetPreview() {
  const [open, setOpen] = useState(() => {
    try { return new URLSearchParams(window.location.search).get('askai-preview') === '1'; }
    catch { return false; }
  });

  if (!open) return null;

  const close = () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('askai-preview');
      window.history.replaceState(null, '', url.toString());
    } catch { /* bỏ qua */ }
    setOpen(false);
  };

  const context: AskAiContextData = { screenKey: 'preview', screenLabel: 'Bản xem trước' };

  const reply = (text: string) => new Promise<string>((resolve) => {
    window.setTimeout(() => {
      resolve(
        'Bản xem trước giao diện — nhận được: **' + text + '**\n\n' +
        'Markdown mẫu: mã nhúng dạng pill như `tenant_id`, `branch/...`; danh sách:\n' +
        '- Giữ nguyên layout và logic trang cha\n' +
        '- Không sửa CSS toàn cục\n\n' +
        '> AI có thể mắc sai sót — luôn kiểm tra trước khi dùng.\n\n' +
        '| Cỡ màn hình | Bố cục |\n|---|---|\n| Mobile <768px | Bottom sheet, bo trên 28px |\n| Tablet/Desktop ≥768px | Thẻ nổi căn giữa 680px |\n\n' +
        'Thử thanh tác vụ dưới câu trả lời: Like 👍 / Dislike 👎 / Tạo lại ↻ / Sao chép ⧉ / Thêm ⋯.',
      );
    }, 900);   // chờ 900ms để thấy skeleton trước khi stream chữ
  });

  return <AskAiSheet isOpen onClose={close} contextData={context} onSendMessage={reply} placeholder="Hỏi AI" />;
}
