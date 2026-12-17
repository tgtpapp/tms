# Daily AI Banner — TMS AI Command Center

## Mục tiêu và phạm vi

Banner ở đầu **AI Command Center** gồm 7 hình ảnh AI khác nhau, cùng một bộ và cùng thứ tự cho mọi người dùng. Bộ ảnh mới được dựng trước rồi mới đủ điều kiện kích hoạt vào 12:00 `Asia/Ho_Chi_Minh`; trang đang mở tự đồng bộ, không cần reload. Artwork là ảnh tạo mới, không phải ảnh Wikimedia/stock.

Đây là tài sản hình ảnh chung, không chứa tenant/user data. Prompt không nhận tên nhà xe, dữ liệu chuyến, người dùng, biển số hoặc cấu hình tenant; do đó việc dùng chung không trộn lẫn dữ liệu riêng.

## Luồng backend

1. `pg_cron` gọi `app.svc_daily_ai_banner_tick()` mỗi 30 phút; hàm chỉ gửi request trong cửa sổ 02:00–11:30 giờ Việt Nam và chỉ khi `daily_ai_banner_runtime.enabled=true`.
2. Edge Function `daily-ai-banner` xác thực request scheduler bằng khóa riêng trong bảng runtime (chỉ `service_role` đọc được). Yêu cầu user bình thường vẫn cần phiên Supabase hợp lệ; frontend không thể gọi tác vụ tạo ảnh.
3. `@cf/google/gemma-4-26b-a4b-it` tạo đúng 7 ý tưởng/prompt. Prompt và lịch sử ý tưởng gần đây được kiểm tra tính khác biệt; text/logo/biển số bị cấm trong ảnh.
4. `@cf/black-forest-labs/flux-1-schnell` tạo ảnh tuần tự ở backend. Mỗi ảnh phải là JPEG có chữ ký hợp lệ, tối thiểu 768×512, 25 KB–8 MB; so sánh SHA-256 để loại trùng.
5. `@cf/moondream/moondream3.1-9B-A2B` kiểm tra từng ảnh với prompt/alt text để xác nhận đúng chủ đề, bố cục rõ, không chữ/logo/watermark và không lỗi hình nghiêm trọng; chỉ nhận điểm 7–10. Đây là bộ lọc tự động, không thay thế kiểm tra bằng mắt.
6. Tệp được tải lên bucket private `daily-ai-banners`; Edge Function ký URL thời hạn 7 ngày sau khi xác thực người dùng. Metadata gồm prompt, model tạo ảnh, model kiểm tra, điểm chất lượng, thời điểm, kích thước và SHA-256 chỉ được đọc/ghi bởi `service_role`.
7. Ảnh được lưu dạng staging theo ngày. Chỉ khi có đủ 7 vị trí, 7 hash duy nhất và tất cả vượt kiểm tra mới chuyển trạng thái bộ sang `ready`; nếu lỗi, bộ `ready` cũ vẫn nguyên và chỉ các vị trí thiếu được thử lại. Tối đa 3 lượt generation/ngày.
8. Sau 12:00, API chỉ trả bộ mới nhất `ready` có ngày không vượt ngày banner Việt Nam. Khi chưa sẵn sàng, trả bộ `ready` gần nhất; không lấy ảnh Internet thay thế.
9. Giao diện định vị slide theo thời gian máy chủ và mốc 12:00, mỗi slide 10 giây. Tại giờ đổi, component tự gọi lại endpoint, tiếp tục thử mỗi phút nếu bộ mới chưa sẵn sàng, giữ cache/bộ hợp lệ trước đó và fallback gradient nếu không tải được ảnh.

## Chi phí, quota và trạng thái phê duyệt

**Model/API xác định từ mã nguồn:** Workers AI REST API, model ảnh FLUX.1 [schnell] (4 steps) và model tạo prompt Gemma 4 26B. Secrets Cloudflare `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN` hiện có trong Supabase; giá trị không được đọc hay in ra.

Nguồn giá tham khảo: [Cloudflare Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) và model docs [FLUX.1 schnell](https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/), [Gemma 4 26B](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/), [Moondream 3.1](https://developers.cloudflare.com/workers-ai/models/moondream3.1-9B-A2B/). Cloudflare công bố 10.000 Neurons miễn phí/ngày; trên Workers Paid phần vượt mức có giá 0,011 USD/1.000 Neurons. FLUX.1 schnell: 9,60 Neurons / output tile 512×512 / step (0,0001056 USD / tile / step); Gemma 4: 0,10 USD/M input, 0,30 USD/M output tokens; Moondream: 0,30 USD/M input, 1,00 USD/M output tokens.

Ước lượng **không phải hóa đơn thực tế**: giả sử mỗi ảnh đầu ra bằng 4 tile 512×512, 4 steps; mỗi lần đánh giá ảnh dùng tối đa 4.000 input + 120 output tokens; prompt Gemma dùng 2.000 input + tối đa 2.600 output tokens. Một bộ đủ 7 ảnh có khoảng 1.075 Neurons tạo ảnh + 840 Neurons kiểm định, chưa tính prompt Gemma; chi phí theo niêm yết nếu không còn free quota khoảng 0,022 USD/ngày (~0,66 USD/30 ngày). Cận trên bảo thủ nếu chạm đủ 3 lượt generation/target-day (21 ảnh + 21 lần vision review) khoảng 0,065 USD/ngày / 1,95 USD mỗi 30 ngày. Đây là phép tính từ giả định token/độ phân giải, không phải cost telemetry; độ phân giải mặc định thực tế và quota còn lại của tài khoản chưa xác minh. Các dịch vụ Workers AI khác dùng chung quota.

**Chủ động chặn chi phí:** `daily_ai_banner_runtime.enabled` được tạo với giá trị `false`; migration không bật generation và không gọi model. Chưa bật vì không thể xác minh plan/quota còn lại của tài khoản Cloudflare, và người dùng chưa phê duyệt khoản chi tiềm năng. Muốn chạy thật cần xác nhận plan/billing/quota của chủ tài khoản và phê duyệt ngân sách; sau đó mới bật scheduler. Không chạy thử inference trong CI hoặc sandbox.

## Tenant, quyền và dữ liệu

- Bộ ảnh là artwork chung, không dùng dữ liệu tenant trong prompt; mọi người dùng đã đăng nhập nhận cùng bundle/order.
- DB metadata bật RLS và chỉ cấp quyền `service_role`; API read xác thực JWT. Frontend không nhận service key, cron secret, Cloudflare key hoặc prompt của model.
- Bucket ảnh là private, chỉ `service_role` upload/tạo signed URL; endpoint tạo URL chỉ sau khi xác thực JWT. Signed URL hết hạn sau 7 ngày và không chứa dữ liệu tenant/customer. Không có upload từ người dùng hay dữ liệu nghiệp vụ. Lưu metadata/ảnh tối đa 30 ngày, luôn giữ bundle `ready` mới nhất để làm fallback.
- Scheduler credentials nằm ở bảng runtime chỉ `service_role` đọc; request cron sai khóa bị từ chối. Không ghi secret hoặc prompt vào log.

## Kiểm thử và giới hạn chứng cứ

Unit tests bao quát khóa ngày/12:00, thứ tự luân phiên thống nhất, đúng 7 ý tưởng khác nhau, loại ảnh sai/trùng, retry ảnh thiếu và không đánh dấu bundle `ready` khi chưa đủ 7. CI kiểm tra migration/Edge Function, nhưng test không gọi model thật và không dùng API token.

Để tuân thủ yêu cầu không tự tạo chi phí hoặc deploy Production, chưa chạy 7 ảnh trên Cloudflare thật, chưa bật scheduler, chưa áp migration mới lên Supabase Production. Vì vậy chưa có bằng chứng production về 7 ảnh đã tạo, độ đa dạng/chất lượng bằng mắt, hoặc chuyển bộ mới lúc 12:00. Đây là bước chờ phê duyệt chi phí và deploy, không được tuyên bố hoàn tất trước khi kiểm tra thực tế.
