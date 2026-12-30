# E. Cơ chế tự sửa – AI Self-Healing

Tài liệu này chỉ quy định cơ chế tự sửa lỗi của AI Self-Healing trong Super Admin Control Panel. Không tự mở rộng sang nghiệp vụ, panel hoặc phân hệ khác.

## 1. Quy trình bắt buộc

1. **Đọc quy tắc trước khi làm**
   - Đọc đầy đủ theo thứ tự: `CLAUDE.md` → `AGENTS.md` → `docs/MODULE-REGISTRY.md` và hướng dẫn module → `docs/TEST_ENVIRONMENT.md` → test/acceptance criteria liên quan.
   - Ghi nhận tài liệu đã đọc, app/module scope và tier kiểm thử dự kiến trước khi đọc/sửa source hoặc giao việc cho worker. Thiếu tài liệu hoặc có xung đột thì BLOCKED đúng phạm vi, không đoán.

2. **Xác minh lỗi trước khi sửa**
   - Kiểm tra bằng chứng phát hiện, xác định lỗi còn tồn tại và có thể tái hiện hoặc xác minh độc lập.
   - Phân biệt lỗi thực tế với cảnh báo giả, lỗi môi trường tạm thời và lỗi đã được xử lý.
   - Không sửa khi chưa có đủ bằng chứng về lỗi.

3. **Phân tích nguyên nhân**
   - Tìm nguyên nhân gốc, không chỉ che triệu chứng.
   - Xác định phạm vi file, thành phần và phụ thuộc trực tiếp bị ảnh hưởng.
   - Ghi lại giả thuyết, bằng chứng và hướng sửa dự kiến trước khi thay đổi.

4. **Tạo nhánh sửa riêng**
   - Mỗi nhiệm vụ sửa có nhánh làm việc riêng, tách biệt với `main` và các nhiệm vụ khác.
   - Không sửa trực tiếp trên `main`.
   - Lưu dấu mốc trạng thái trước khi sửa để có thể đối chiếu và khôi phục nhánh sửa khi cần.

5. **Sửa lỗi**
   - Chỉ thay đổi phần trực tiếp liên quan đến nguyên nhân đã xác minh.
   - Không tự ý refactor hoặc mở rộng sang lỗi/phân hệ không liên quan.
   - Ghi nhận thay đổi gắn với mã nhiệm vụ/lỗi để chống xử lý trùng.

6. **Kiểm thử sau sửa**
   - Chạy test trong môi trường TEST cô lập bằng CLI `.github/scripts/test-env/cli.mjs` với tier phù hợp (`unit`, `edge`, `db`, `e2e` hoặc `all`); không dùng Production làm test environment.
   - Chạy các kiểm thử hồi quy trực tiếp bị ảnh hưởng và required CI gate cho đúng commit.
   - Quick check/typecheck/build chỉ là kiểm tra sớm, không thay thế TEST/CI và không đủ điều kiện kết thúc thành công.
   - Không được bỏ test, nới assertion, tắt gate hoặc giả lập kết quả để biến kiểm thử thất bại thành thành công.

7. **Tiếp tục sửa khi kiểm thử thất bại**
   - Đọc đầy đủ log và kết quả kiểm thử mới nhất.
   - Xác định lỗi còn lại hoặc lỗi mới do thay đổi vừa rồi gây ra.
   - Cập nhật phân tích nguyên nhân, sửa trên chính nhánh nhiệm vụ và chạy lại kiểm thử liên quan.
   - Không kết thúc nhiệm vụ chỉ vì lần sửa đầu tiên thất bại; tiếp tục trong giới hạn vòng sửa, thời gian và tài nguyên đã được cấu hình.
   - Không lặp lại cùng một cách sửa hoặc cùng giả thuyết đã chứng minh là không hiệu quả.

8. **Kết thúc nhiệm vụ**
   - Chỉ đánh dấu sửa thành công khi lỗi gốc đã được xác minh hết, TEST tier phù hợp và CI của đúng SHA đều PASS.
   - Lưu tài liệu đã đọc, SHA, môi trường/ID, tier/lệnh, kết quả job, log/artifact, số vòng sửa, thời gian, tài nguyên và trạng thái kiểm thử.
   - Nếu TEST/CI chưa chạy hoặc chưa hoàn tất, trạng thái là NOT RUN/BLOCKED; không báo PASS. Nếu đạt yêu cầu, giữ thay đổi trong nhánh sửa riêng/Draft PR theo workflow được cấp; không tự merge hoặc triển khai Production.

## 2. Theo dõi và giới hạn

Với mỗi nhiệm vụ, phải theo dõi tối thiểu:
- Mã lỗi/mã nhiệm vụ và dấu hiệu nhận diện để phát hiện trùng lặp.
- Trạng thái: chờ xử lý, đang xác minh, đang phân tích, đang sửa, đang kiểm thử, tạm dừng, thành công, thất bại hoặc cần xử lý thủ công.
- Số vòng sửa đã thực hiện và giới hạn tối đa được cấu hình.
- Thời gian đã sử dụng và giới hạn thời gian được cấu hình.
- Tài nguyên đã sử dụng và giới hạn tài nguyên được cấu hình.
- Nhánh sửa, các lần thay đổi, log lỗi và kết quả kiểm thử tương ứng.

Không tự đặt một hạn mức cố định trong mã nếu hạn mức phải do Super Admin cấu hình. Khi chạm bất kỳ giới hạn nào, dừng sửa an toàn, giữ nguyên bằng chứng và báo trạng thái cùng nguyên nhân.

## 3. Chống sửa trùng và vòng lặp vô hạn

- Dùng mã lỗi/mã nhiệm vụ ổn định kết hợp dấu vết nguyên nhân để nhận diện các lần phát hiện cùng một lỗi.
- Không khởi tạo nhiều nhiệm vụ sửa đồng thời cho cùng một lỗi nếu nhiệm vụ hiện tại vẫn đang hoạt động.
- Lưu lịch sử giả thuyết và cách sửa đã thử; không lặp lại cách sửa đã thất bại nếu chưa có bằng chứng hoặc nguyên nhân mới.
- Phân biệt lỗi gốc, lỗi phát sinh từ bản sửa và lỗi độc lập; liên kết lỗi phát sinh với nhiệm vụ gây ra chúng.
- Có giới hạn vòng sửa, thời gian và tài nguyên; bắt buộc dừng khi chạm giới hạn.
- Việc quét lại không được tự tạo bản sửa trùng cho lỗi đã có nhiệm vụ đang xử lý.

## 4. Tạm dừng, tiếp tục và quét lại

- **Tạm dừng:** ngừng cấp công việc sửa mới; tác vụ đang chạy phải dừng tại điểm an toàn, lưu trạng thái và log.
- **Tiếp tục:** khôi phục đúng nhiệm vụ, nhánh, vòng sửa và giới hạn còn lại; không khởi động lại từ đầu hoặc nhân đôi tác vụ.
- **Quét lại:** kiểm tra lỗi còn tồn tại hay không; đối chiếu với nhiệm vụ/lịch sử hiện có trước khi tạo nhiệm vụ mới.
- Mọi thao tác điều khiển phải được ghi nhật ký, gồm thời điểm, trạng thái trước/sau và kết quả.

## 5. Ranh giới an toàn bắt buộc

- Không tự động merge bất kỳ nhánh sửa nào vào `main`.
- Không tự triển khai hoặc phát hành lên Production.
- Không tự thực hiện thao tác phá hủy dữ liệu hoặc thao tác không thể hoàn tác.
- Không tự ý chạy migration Production, sửa/xóa dữ liệu Production, thay đổi secrets hoặc cấu hình bảo mật Production.
- Nếu phát hiện thao tác cần các quyền trên, dừng đúng thao tác đó, giữ nguyên nhánh và bằng chứng, báo rõ lý do; không tự tìm cách vượt rào.
- Việc sửa lỗi bảo mật trong mã nguồn vẫn phải được phân tích và xử lý trong phạm vi nhánh sửa riêng; không được dùng lý do bảo mật để bỏ qua kiểm thử.
- Mọi sửa đổi phải tuân thủ các quy tắc bảo vệ dữ liệu và cách ly tenant hiện hành của dự án.

## 6. Điều kiện báo cáo

Báo cáo ngắn gọn theo từng nhiệm vụ, gồm:
- Lỗi và nguyên nhân đã xác minh.
- Nhánh sửa và phạm vi thay đổi.
- Số vòng sửa, thời gian và tài nguyên đã dùng.
- Kết quả kiểm thử gần nhất.
- Trạng thái cuối: thành công, tạm dừng, chạm giới hạn, thất bại hoặc cần xử lý thủ công.

Không tuyên bố sửa thành công khi kiểm thử chưa đạt hoặc chưa có bằng chứng xác minh.
