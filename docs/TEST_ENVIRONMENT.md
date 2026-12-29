# TMS Reusable Test Environment

## Mục tiêu

Xây dựng một nền tảng kiểm thử TMS dùng chung, được chuẩn hóa và tái sử dụng qua các PR/lần sửa lỗi. Khởi tạo và cài đặt công cụ một lần; các lần sau chỉ cập nhật phần thay đổi, tránh dựng lại toàn bộ môi trường.

## Phạm vi kiến trúc

- **Frontend:** môi trường chạy ứng dụng, preview và kiểm thử giao diện.
- **Backend:** API, RPC, services và các tác vụ nền cần thiết.
- **Database:** Supabase/local database hoặc môi trường test chuyên biệt; dữ liệu test phải độc lập Production.
- **Browser automation:** Playwright hoặc công cụ E2E hiện có trong repo.
- **Quality tools:** unit/integration/E2E, lint, typecheck, build, migration validation và kiểm tra bảo mật.
- **CI/CD:** GitHub Actions, cache dependency/build, artifact và báo cáo kết quả.
- **Observability:** log, trace khi có, ảnh/video lỗi E2E và báo cáo test.

## Nguyên tắc tái sử dụng

1. Kiểm kê workflow, scripts, dependencies, services và môi trường hiện tại trước khi thay đổi.
2. Tạo baseline có thể tái lập bằng cấu hình version-controlled (ví dụ Docker Compose/devcontainer nếu phù hợp với kiến trúc repo).
3. Tái sử dụng dependency cache, Docker layer cache, build cache và artifacts khi khóa đầu vào còn nguyên vẹn.
4. Chỉ chạy lại các job bị ảnh hưởng và các job phụ thuộc trực tiếp; giữ lại kết quả job không bị ảnh hưởng khi commit, dependency lockfile, cấu hình và input tương ứng không đổi.
5. Cache là tối ưu hiệu năng, không phải nguồn chân lý: có khóa cache rõ ràng, fallback cài đặt sạch và cơ chế invalidation.
6. Không bỏ qua kiểm thử bắt buộc, kiểm thử bảo mật, migration hoặc kiểm thử hồi quy chỉ vì lần trước đã xanh.
7. Cho phép nhiều PR chạy song song nhưng phải cô lập workspace, port, database/schema, credentials và dữ liệu test.
8. Có lệnh/script chuẩn để bootstrap, start, health-check, test, reset và teardown môi trường.
9. Ghi lại thời gian từng job để đo hiệu quả trước/sau tối ưu.

## Phân tầng kiểm thử

- **PR nhanh:** format/lint, typecheck, unit tests và các test liên quan đến vùng thay đổi.
- **PR tích hợp:** integration tests, API/RPC, database/migrations và contract checks.
- **E2E:** chạy các luồng nghiệp vụ trọng yếu trên môi trường đã khởi động; lưu trace, screenshot/video khi thất bại.
- **Pre-deploy:** build production, migration dry-run/validation, security checks và smoke tests.
- **Post-deploy:** smoke test có kiểm soát trên Preview; Production chỉ sau khi đạt điều kiện phê duyệt hiện hành.

## Cô lập và an toàn

- Tuyệt đối không dùng chung database hoặc dữ liệu thật Production với test.
- Không đưa Production secrets vào runner hoặc môi trường test.
- Dùng secrets tối thiểu quyền, dữ liệu giả lập/đã ẩn danh và tài khoản test chuyên biệt.
- Migration phải được kiểm tra tương thích, khả năng rollback/forward-fix và tác động dữ liệu trước khi áp dụng.
- Không tự động triển khai Production chỉ vì CI xanh; giữ nguyên các bước phê duyệt và quy trình release hiện có.

## Tiêu chí nghiệm thu

- [ ] Có tài liệu sơ đồ môi trường và hướng dẫn bootstrap.
- [ ] Có một baseline môi trường test tái lập được.
- [ ] Công cụ và dependencies được cache/tái sử dụng đúng khóa.
- [ ] Có cơ chế chạy chọn lọc theo phạm vi thay đổi nhưng không bỏ sót test bắt buộc.
- [ ] Có cô lập dữ liệu/workspace khi nhiều PR chạy đồng thời.
- [ ] Có health-check và lệnh reset môi trường.
- [ ] Có báo cáo CI rõ ràng, lưu artifacts khi test thất bại.
- [ ] Đo được thời gian trước/sau; chứng minh giảm thời gian mà không giảm độ bao phủ.
- [ ] Preview smoke tests đạt trước khi xem xét triển khai Production.

## Kế hoạch triển khai PR

1. Audit toàn bộ GitHub Actions, scripts, package managers, Docker assets, test suites và dịch vụ đang dùng.
2. Xác định phần nào có thể tái sử dụng ngay; không thay thế hoặc dựng lại công cụ đang hoạt động nếu không có lý do kỹ thuật.
3. Thiết lập cache keys theo lockfile, runtime, OS và cấu hình; thêm cache cho build/tooling phù hợp.
4. Chuẩn hóa các job dùng chung và dependency graph; bật concurrency/cancellation an toàn.
5. Bổ sung môi trường test cô lập, dữ liệu seed và health-check dựa trên kiến trúc hiện hữu.
6. Chạy thử trên PR riêng, so sánh thời gian và xác nhận kết quả với cache hit/miss.
7. Chỉ mở rộng sang workflow khác sau khi có bằng chứng không làm giảm độ tin cậy.

## Ngoài phạm vi

PR này không được tự ý thay đổi logic nghiệp vụ TMS, không gộp với PR tính năng khác, không sửa Production data, không tắt test để làm CI xanh và không tự merge/deploy Production.
