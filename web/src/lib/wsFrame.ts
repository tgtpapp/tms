// Giải khung tin nhắn WebSocket của Gemini Live.
// Máy chủ gửi JSON dạng text HOẶC dạng binary (frame JSON bọc trong Blob/ArrayBuffer —
// SDK chính thức js-genai và ví dụ google-gemini đều tự giải mã cả hai kiểu).
// Trước đây dùng String(ev.data) => "[object Blob]" => JSON.parse lỗi => MỌI message
// (setupComplete, audio, phụ đề, lỗi) bị bỏ qua im lặng: mở mic nhưng không bao giờ
// thấy phản hồi, trạng thái kẹt "Đang kết nối", bảng nhật ký phiên luôn 0 lượt.
export async function decodeWsFrame(data: unknown): Promise<string | null> {
  try {
    if (typeof data === 'string') return data;
    if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
    if (typeof Blob !== 'undefined' && data instanceof Blob) return await data.text();
    return null;
  } catch {
    return null;
  }
}
