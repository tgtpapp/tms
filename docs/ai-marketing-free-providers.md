# AI Marketing – cấu hình nhà cung cấp miễn phí

AI Marketing không gọi nhà cung cấp AI chỉ vì có khóa trong `AI_PROVIDERS`. Mỗi nhà cung cấp phải được chủ hệ thống đánh dấu rõ `"free": true`.

Ví dụ cấu hình Gemini Search grounding (không điền khóa thật vào tài liệu hoặc Git):

```json
[
  {
    "type": "gemini",
    "model": "gemini-2.5-flash",
    "keys": ["<GEMINI_API_KEY>"],
    "free": true
  }
]
```

Lưu ý:
- Chỉ đặt `free: true` khi đã xác minh tài khoản/endpoint đang nằm trong hạn mức miễn phí và không phát sinh thanh toán.
- Gemini Search grounding là yêu cầu cho bước tìm sự kiện có nguồn web. Nếu không có Gemini được đánh dấu miễn phí, tính năng dừng tìm kiếm và ghi lý do; không tự chuyển sang API tìm kiếm có thể tính phí.
- Bước phân tích và soạn nội dung thử tối đa ba nhà cung cấp được đánh dấu `free: true`, lần lượt chuyển tiếp khi lỗi/hết lượt.
- Nếu không có AI miễn phí khả dụng, hệ thống không gọi API trả phí; chỉ lưu mẫu phân tích và bài nháp dự phòng dựa trên dữ kiện đã kiểm chứng.
- Kiểm tra hạn mức và điều khoản miễn phí của nhà cung cấp thường xuyên; cờ `free: true` là lựa chọn cấu hình của quản trị viên, không phải bảo đảm nhà cung cấp sẽ không thay đổi chính sách.
- Không lưu API key trong mã nguồn, tài liệu hoặc trình duyệt. Chỉ đặt trong secret môi trường của Supabase Edge Functions.
