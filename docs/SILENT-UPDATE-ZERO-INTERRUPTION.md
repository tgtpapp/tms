# SILENT UPDATE – ZERO INTERRUPTION

**Trạng thái:** Tiêu chuẩn vận hành bắt buộc của TMS AI
**Phạm vi:** Toàn bộ ứng dụng web/PWA, điện thoại và máy tính; áp dụng cho mọi lần phát hành phiên bản.

## 1. Mục tiêu

Cập nhật ứng dụng âm thầm ở nền, không làm gián đoạn thao tác của người dùng và đặc biệt không làm mất dữ liệu đang nhập dở. Trải nghiệm công việc đang diễn ra được ưu tiên cao hơn việc chuyển sang phiên bản mới ngay lập tức.

## 2. Quy tắc bắt buộc

1. Không tự động tải lại trang, đóng phiên hoặc điều hướng người dùng chỉ vì có phiên bản mới. Khi worker mới đã tải đủ ở nền, phải hiện thông báo không chặn công việc để người dùng biết có phiên bản mới.
2. Không kích hoạt Service Worker mới theo cách chiếm quyền điều khiển hoặc làm thay đổi trang đang chạy giữa chừng.
3. Không làm mất dữ liệu biểu mẫu, nội dung soạn thảo, bộ lọc, lựa chọn, trạng thái màn hình hoặc thao tác chưa hoàn tất.
4. Tải và chuẩn bị tài nguyên phiên bản mới ở nền; phiên bản đang chạy tiếp tục phục vụ người dùng bình thường.
5. Với cơ chế Service Worker hiện tại, không có nút ép chuyển phiên bản ngay. Worker mới ở trạng thái waiting cho đến khi **tất cả tab TMS đang dùng worker cũ đã đóng**; sau đó người dùng mở lại TMS để nhận phiên bản mới.
6. Nếu chưa xác định được trạng thái an toàn, tiếp tục giữ phiên bản hiện tại; không ép cập nhật theo thời gian chờ.
7. Nếu tải/cài đặt phiên bản mới thất bại, tiếp tục dùng phiên bản ổn định hiện tại. Không để ứng dụng rơi vào trạng thái nửa cũ nửa mới.
8. Có khả năng khôi phục bản ổn định trước đó khi phiên bản mới gặp lỗi nghiêm trọng.
9. Không âm thầm thay đổi dữ liệu nghiệp vụ, quyền truy cập, cấu hình quan trọng hoặc hành vi nghiệp vụ. Những thay đổi này phải theo quy trình phê duyệt riêng.
10. Mọi cập nhật phải tương thích ngược trong giai đoạn chuyển tiếp; không xóa/đổi cấu trúc dữ liệu đang được phiên bản cũ sử dụng khi vẫn còn phiên hoạt động.

## 3. Bảo vệ dữ liệu đang nhập

- Tự lưu nháp cục bộ hoặc cơ chế lưu nháp phù hợp cho biểu mẫu dài và nội dung soạn thảo; không coi việc tải lại trang là cách lưu dữ liệu.
- Khôi phục được bản nháp sau khi đóng/mở lại ứng dụng hoặc khi trình duyệt/thiết bị gặp sự cố, trong giới hạn dữ liệu và quyền truy cập cho phép.
- Chỉ xóa bản nháp sau khi máy chủ xác nhận lưu thành công hoặc người dùng chủ động hủy.
- Tránh ghi đè bản nháp mới hơn bằng dữ liệu cũ; xử lý xung đột rõ ràng.
- Không lưu bí mật, token hoặc dữ liệu nhạy cảm vào nơi lưu trữ phía trình duyệt nếu không có thiết kế bảo mật phù hợp.

## 4. Luồng phát hành, phê duyệt và triển khai Production

### 4.1. Phát triển và Preview

1. AI/nhà phát triển làm việc trên nhánh riêng; không commit trực tiếp lên `main`.
2. Mở Pull Request ở trạng thái Draft. GitHub Actions chạy CI, kiểm thử và tạo Preview theo workflow hiện hành.
3. Người có thẩm quyền kiểm tra Preview trên điện thoại và máy tính; rà soát diff, bảo mật, tương thích API/database và kết quả CI.
4. Chỉ chuyển PR khỏi Draft và merge sau khi nghiệm thu, có phê duyệt theo quy định bảo vệ nhánh. Preview không phải Production và không được dùng dữ liệu thật ngoài phạm vi đã cho phép.

### 4.2. Cổng an toàn trước Production

Production phải là thao tác chủ động, có phê duyệt riêng; không được xem việc merge vào `main` là đồng nghĩa với cho phép triển khai.

1. Trước tiên phải hoàn tất PR **#320 – explicit Production deploy guard**. PR này phải được nghiệm thu, merge và xác minh workflow trên `main` thực sự chỉ cho phép Production qua `workflow_dispatch` với input `deploy_production=true`. Khi chưa hoàn tất bước này, **không merge PR chứa thay đổi ứng dụng lên `main`**, vì workflow đang có trên `main` vẫn kích hoạt deploy theo sự kiện push.
2. Chủ dự án phải xác minh thủ công trong GitHub Settings rằng Environment `production` có Required reviewers phù hợp và ruleset bảo vệ `main` yêu cầu review/status checks cần thiết. Không được suy đoán rằng khai báo `environment: production` tự động đồng nghĩa đã có người duyệt.
3. Workflow Production phải kiểm tra trước rằng Cloudflare Pages Git production auto-deploy đã được tắt. Kiểm tra này phải fail-closed: thiếu secret, API lỗi, không đọc được cấu hình hoặc không xác nhận rõ trạng thái tắt thì dừng; không tự sửa cấu hình Cloudflare.
4. Chỉ chủ dự án/người được ủy quyền mới được chạy **Actions → CI → Run workflow** trên ref `main`, chọn `deploy_production=true` sau khi đã phê duyệt rõ ràng. Giá trị mặc định phải là `false`; push, merge, PR hoặc chạy workflow với giá trị mặc định không được triển khai Production.
5. Khi được cho phép, thứ tự triển khai là: CI/test thành công → Production preflight thành công → migration/Edge Function Supabase (nếu có thay đổi) → giao diện Cloudflare Pages. Giao diện chỉ được phát hành sau khi backend tương ứng đã triển khai thành công hoặc được xác nhận không cần triển khai.
6. Nếu bất kỳ bước bắt buộc nào thất bại hoặc bị bỏ qua ngoài trường hợp được workflow cho phép rõ ràng, dừng chuỗi triển khai; không tự bỏ qua cổng kiểm tra, không chạy lệnh deploy thủ công để né workflow.
7. Theo dõi lỗi sau phát hành và chuẩn bị phương án rollback đã kiểm thử. Rollback Production cũng là một thao tác Production, cần người có thẩm quyền phê duyệt và phải bảo đảm tương thích dữ liệu.

### 4.3. Chuyển phiên bản ở phía người dùng

Sau khi bản Production mới được phát hành, người dùng đang mở ứng dụng tiếp tục làm việc trên phiên bản hiện tại. Phiên bản mới chỉ được sử dụng theo vòng đời Service Worker an toàn: worker mới chờ các client cũ đóng; không ép reload, không chiếm quyền giữa phiên. Người dùng mở phiên mới có thể nhận bản mới.

## 5. Điểm an toàn khi chuyển phiên bản

Ứng dụng chỉ được chuyển phiên bản khi tất cả điều kiện liên quan đều đạt:

- Không có biểu mẫu hoặc trình soạn thảo đang có thay đổi chưa lưu.
- Không có hộp thoại nghiệp vụ đang xử lý hoặc xác nhận.
- Không có yêu cầu ghi dữ liệu/giao dịch đang chờ hoàn tất.
- Không có tác vụ tải lên/tải xuống hoặc quy trình nhiều bước đang chạy.
- Bản nháp cần thiết đã được lưu và xác minh có thể khôi phục.
- Phiên bản mới và phiên bản hiện tại tương thích với API/dữ liệu trong giai đoạn chuyển tiếp.

Nếu không thể xác minh một điều kiện, **không chuyển phiên bản**.

## 6. Tiêu chí nghiệm thu

- Có phiên bản mới trong lúc người dùng đang nhập biểu mẫu: không reload, dữ liệu nhập vẫn nguyên vẹn.
- Có phiên bản mới trong lúc đang mở modal, soạn thảo hoặc xử lý nghiệp vụ: không bị đóng hoặc gián đoạn.
- Đang lưu hoặc gửi giao dịch: không bị hủy giữa chừng; không tạo giao dịch trùng.
- Chuyển màn hình/đổi tab/quay lại ứng dụng: không tự ý reload khi còn công việc chưa hoàn tất.
- Khi bản mới đã tải đủ: thông báo hướng dẫn người dùng đóng tất cả tab TMS đang mở rồi mở lại; không có nút `window.location.reload()` giả định rằng worker mới sẽ kích hoạt ngay.
- Mất mạng hoặc cài đặt phiên bản mới thất bại: phiên bản hiện tại vẫn hoạt động.
- Khi bản mới tải đủ ở nền, thông báo “Có phiên bản mới” phải xuất hiện cả khi người dùng đang bận; thông báo hướng dẫn đóng tất cả tab TMS rồi mở lại. Không hiển thị nút “Cập nhật ngay”; “Để sau” chỉ ẩn thông báo trong tab hiện tại.
- Đóng/mở lại ứng dụng sau sự cố: bản nháp chưa lưu được khôi phục theo thiết kế.
- Kiểm tra trên điện thoại và máy tính, cả chế độ cài PWA và trình duyệt.
- Không có cập nhật nào âm thầm sửa dữ liệu nghiệp vụ hoặc nâng quyền người dùng.

## 7. Triển khai kỹ thuật

- Quản lý vòng đời Service Worker theo hướng chờ kích hoạt; không gọi cơ chế ép skip-waiting/claim gây reload ngoài điểm an toàn.
- Dùng vòng đời Service Worker chuẩn: tải/cài ở nền, giữ worker mới ở trạng thái waiting, chỉ activate sau khi mọi client cũ đã đóng. Không dùng `skipWaiting()`/`clients.claim()` để ép chuyển phiên bản.
- Với bản triển khai đầu tiên, chọn chính sách an toàn nhất: không thay worker trong bất kỳ tab đang mở nào; chờ tất cả tab/phiên bản cũ đóng. Chỉ bổ sung chuyển phiên ngay khi rảnh sau này nếu có bộ theo dõi trạng thái bận toàn ứng dụng được kiểm thử đầy đủ.
- Có cơ chế lưu/khôi phục bản nháp theo từng màn hình nghiệp vụ và kiểm thử phục hồi.
- Giữ tương thích API và schema trong thời gian các phiên bản cũ còn hoạt động.
- Có log phiên bản, kết quả cập nhật và lỗi để chẩn đoán; không ghi nội dung nhạy cảm của biểu mẫu vào log.

## 8. Ghi chú hiện trạng

### 8.1. Cơ chế đã có trong mã nguồn (đã xác minh bằng đọc code)

`main.tsx` kiểm tra bản mới định kỳ (10 phút) và khi app quay lại foreground; không tự gọi `window.location.reload()`. Khi worker mới đã tải đủ, `UpdateAvailableNotice` hiện thông báo không chặn và hướng dẫn đóng tất cả tab TMS rồi mở lại. Không còn nút reload tức thời vì worker mới không gọi `skipWaiting()` và phải chờ mọi tab dùng worker cũ đóng. `sw.js` không gọi `skipWaiting()` hoặc `clients.claim()`. Worker mới chỉ activate theo vòng đời chuẩn sau khi tất cả client còn dùng worker cũ đã đóng. `safeActivity.ts` theo dõi hộp thoại, nháp bẩn, Supabase writes và tải lên Storage; `silentUpdate.ts` chỉ gửi tín hiệu an toàn cho worker đang chờ, không ép kích hoạt.

**Bổ sung lần này (hoàn thiện các lỗ hổng còn lại; các bất biến SW1–SW3/M1–M7 giữ nguyên):**

| Lỗ hổng đã rà được | Hoàn thiện trong `sw.js` / `silentUpdate.ts` |
|---|---|
| install chỉ tải sẵn trang gốc — bản mới chưa được "tải đủ ở nền" | `install` đọc HTML bản mới, gom mọi tệp `/assets/` có mã băm rồi **tải sẵn toàn bộ** vào cache khung; thiếu tệp nào → hủy worker mới, giữ nguyên bản cũ (không bao giờ nửa cũ nửa mới) |
| mạng yếu / máy chủ chậm: điều hướng treo lâu mới lỗi | điều hướng có **thời hạn chờ 8s** (AbortController) rồi rớt về bản đã lưu; tài nguyên cài đặt có **thời hạn chờ 10s + thử lại 1 lần** |
| icon / font / worklet ở gốc (không mã băm) không được cache → offline mất icon, worklet | nhóm tệp tĩnh gốc dùng **stale-while-revalidate**: phục vụ bản lưu ngay (offline vẫn có), tự lấy bản mới về nền cho lần sau |
| handshake `TMS_UPDATE_SAFE → TMS_UPDATE_READY` không ai tiêu thụ | client ghi nhận xác nhận của worker (log `[silent-update]`, `tms.update_ready_build`, sự kiện `tms-update-ready`) chỉ để chẩn đoán — **không** reload, không ép kích hoạt |

Phân loại cache sau bổ sung: HTML điều hướng = network-first no-store + thời hạn chờ + fallback cache; `/assets/*` mã băm = cache-first bất biến; tệp tĩnh gốc (png/jpg/svg/ico/woff/worklet) = stale-while-revalidate; API/cross-origin và mọi yêu cầu không phải GET = đi thẳng máy chủ, không cache. Cache cũ chỉ dọn ở activate tự nhiên (không còn client nào dùng worker cũ). Khôi phục: `tai-lai.js` giữ nguyên — gặp tệp chính vỡ thì unregister + dọn cache + tải lại 1 lần/phiên, có chờ điểm an toàn.

### 8.2. Bổ sung của PR này — thư viện thuần (logic)

| Tệp | Nội dung |
|---|---|
| `web/src/lib/safeState.ts` | `evaluateSafeState`, `shouldActivateUpdate`, `createActivityTracker` — quyết định "điểm an toàn" theo kiểu **fail-closed** |
| `web/src/lib/draftStore.ts` | `draftKey`, `saveDraft`, `loadDraft`, `clearDraft`, `restoreDraft`, `mergeDraftWithServer`, `memoryStore`, `browserDraftStore`, `looksSecret` — lõi lưu/khôi phục; hỗ trợ tenant/user, schema, expiry và validator; adapter localStorage không fallback sang bộ nhớ; từ chối lưu dữ liệu giống bí mật |
| `web/src/lib/businessDraft.ts` | Hook nháp cho biểu mẫu nghiệp vụ; tenant/user/form/scope, baseline, active, xóa sau lưu/hủy, bộ lọc dữ liệu nhạy cảm và giới hạn tệp |
| `web/src/lib/safeActivity.ts` / `silentUpdate.ts` | Theo dõi trạng thái an toàn thực tế, đăng ký flush khi rời trang/ẩn tab và gửi tín hiệu cho worker đang chờ |

`evaluateSafeState` vẫn cung cấp đánh giá fail-closed cho các tích hợp theo dõi thao tác, nhưng UI thông báo cập nhật không dùng kết quả này để bật nút reload. Với Service Worker hiện tại, điểm chuyển phiên bản là vòng đời chuẩn: mọi tab cũ đóng, worker mới tự activate, người dùng mở lại TMS.

### 8.3. Kiểm thử đã chạy thật (bằng chứng)

| Bộ kiểm thử | Kết quả |
|---|---|
| `web/tests/unit/silentUpdate.test.ts` | Nhóm A–H: fail-closed, tracker, merge, expiry, storage và bí mật |
| `web/tests/unit/silentUpdateSw.test.ts` | SW1–SW13, M1–M8: worker, cache, đăng ký, không tự tải lại, tải sẵn tài nguyên bản mới, thời hạn chờ mạng và phân loại cache |
| `web/tests/unit/businessDraft.test.ts` | Tenant/user/form/scope, schema/expiry, validation, dữ liệu nhạy cảm và tệp sửa chữa |
| `npm run test:unit`, `npx tsc --noEmit`, `npm run build`, `npm run check` | Kết quả local và GitHub phải ghi riêng theo HEAD; không kế thừa trạng thái cũ |
| `web/e2e/silent-update.spec.ts` | Có 9 test case Playwright (U1–U4 gồm kiểm chứng cache tải đủ tài nguyên trên trình duyệt thật); kết quả chạy phải đối chiếu đúng CI/commit, không suy ra từ việc test có trong repository |

Kiểm thử tĩnh `silentUpdateSw.test.ts` đã từng được xác minh bằng mutation thử nghiệm: chèn `self.skipWaiting()` vào `sw.js` làm ca SW1 chuyển sang lỗi, khôi phục tệp thì trở lại đạt. Đây là bằng chứng lịch sử, không thay thế lần chạy CI trên HEAD hiện tại.

Bản đồ tình huống logic → kiểm thử hiện có (không đồng nghĩa với tích hợp trên form nghiệp vụ thật):

| Trạng thái (mục 4) | Kiểm thử đơn vị | Kiểm thử trình duyệt |
|---|---|---|
| Đang nhập biểu mẫu | A2 (không kích hoạt), C3 (biểu mẫu bẩn), D1–D8 (nháp sống sót) | D1, D3 |
| Đang sửa dữ liệu | A2, C3, E1–E4 (nháp mới hơn/thời điểm máy chủ) | D1 |
| Đang soạn nội dung | A3 (hộp thoại có nội dung), D1–D3 | D3 |
| Đang mở hộp thoại | A3 | D2 |
| Thao tác nghiệp vụ chưa xong | A4 (đang ghi dữ liệu), A5 (đang tải tệp / nhiều bước) | – |
| Mất mạng / cập nhật thất bại | A6 (mất mạng → không kích hoạt), A7 (chưa có bản mới), B1–B4 (trạng thái không xác định → fail-closed) | N1, N2 |

### 8.4. Tích hợp và giới hạn phải nói rõ

- `safeState.ts` đã được nối qua `safeActivity.ts` vào `main.tsx`, `Modal.tsx`, `ScreenGuard.tsx` và Supabase fetch. Ứng dụng không tự kích hoạt worker mới hoặc tải lại tab; chỉ báo trạng thái an toàn và để vòng đời worker tự xử lý.
- `aiDraft.ts` phục vụ Collaboration/Kho tri thức. `businessDraft.ts` phục vụ phiếu sửa chữa, Km tay/GPS, Staff, chuyến tăng cường/xếp xe và Checkout. Nháp có tenant/user/form/scope; schema/validator và expiry 7 ngày (Checkout 30 phút); không fallback bộ nhớ. Dữ liệu nháp xóa sau khi máy chủ xác nhận lưu hoặc người dùng hủy; tệp sửa chữa: data URL tối đa 2 MiB/tệp và tổng 2 MiB, tối đa 20 tệp; GPS lưu dữ liệu phân tích, không lưu tệp gốc.
- Staff không lưu ảnh giấy tờ, số giấy, ngày sinh, địa chỉ cá nhân/quê quán, BHXH, tài khoản ngân hàng, đặc điểm nhận dạng hoặc kết luận sức khỏe vào nháp. Checkout chỉ lưu lựa chọn vận hành; tên, số điện thoại, địa chỉ/ghi chú khách chỉ giữ trong bộ nhớ cùng phiên để bấm “Chọn thêm ghế” không mất, không lưu qua tải lại. Các trường/tệp không lưu vẫn được theo dõi khi đang mở; phải nhập/chọn lại sau lần tải mới.
- Chưa có kiểm thử trình duyệt đăng nhập riêng cho toàn bộ các biểu mẫu nghiệp vụ trên; unit kiểm tra validator, scope, privacy và file. Bộ Silent Update không cần đăng nhập chỉ chứng minh vòng đời worker và dữ liệu mô phỏng ở trình duyệt, không thay thế kiểm thử form React thật.
- **Giới hạn quan trọng của E2E hiện tại:** D1 tự tạo form bằng cách thay `document.body.innerHTML`; D2 tự tạo modal DOM; D3 ghi trực tiếp một chuỗi vào `localStorage` rồi gọi `page.reload()`. Các ca này chỉ chứng minh trang kiểm tra cập nhật không tự xóa DOM/nháp mô phỏng; chúng **không** kiểm tra component/form React thật hoặc chứng minh phục hồi các biểu mẫu nghiệp vụ qua đăng nhập.
- Unit test H1/H2 kiểm tra `browserDraftStore()` bằng một storage giả được inject, không phải localStorage thật của trình duyệt. E2E D3 kiểm tra localStorage trực tiếp, không đi qua adapter `browserDraftStore()`.
- **Bộ E2E Silent Update riêng không cần đăng nhập; bộ E2E AI chính có đăng nhập và kiểm tra các màn hình mới trên Supabase local nếu môi trường/CI sẵn sàng. Không suy ra kiểm thử cho mọi biểu mẫu từ hai bộ này. Chưa kiểm thử toàn bộ biểu mẫu nghiệp vụ trên trình duyệt thật với Supabase local + đăng nhập** (bộ e2e mới chạy không cần đăng nhập, không cần backend).
- **Chưa kiểm chứng đường rollback trên hạ tầng thật** (Cloudflare/Supabase); phần này chỉ được mô tả ở mục 6 và bảo đảm ở mức thiết kế worker (không `skipWaiting`, giữ worker cũ phục vụ client đang mở).
- Cần chạy CI và kiểm tra Preview thực tế trước khi coi thay đổi đã được nghiệm thu. Tích hợp mã và unit không thay thế kiểm thử đăng nhập/serving thực tế cho mọi biểu mẫu.

### 8.5. Bằng chứng CI — phân biệt kết quả lịch sử và HEAD hiện tại

Các kết quả cũ dưới đây là **bằng chứng lịch sử**, không được hiểu là CI của HEAD hiện tại:

| Hạng mục | Commit / run | Kết quả và phạm vi |
|---|---|---|
| Bộ CI đầy đủ + Gemini + Watchdog + Preview | Commit `9b76a178fbc1afdbfdf28ee3d19aa19a252a29ab`; runs `49237057768` / `49237057765` / `49237057777` | Đã pass tại thời điểm chạy. Đây là baseline lịch sử, không thay thế kiểm tra HEAD mới. |
| Các thay đổi tài liệu sau baseline | Các commit tài liệu nối tiếp | Không thay đổi mã ứng dụng; tuy nhiên mỗi HEAD vẫn phải có trạng thái CI riêng được xác nhận trước nghiệm thu. |

**Kết quả kiểm tra HEAD ngay trước lần cập nhật bổ sung này (SHA `05848784d214619bf2f9e52c66c02a49104b2322`):**

- Commit được kiểm tra: `05848784d214619bf2f9e52c66c02a49104b2322`.
- CI run `49456810779`: **đang chạy** tại lần kiểm tra gần nhất; các bước typecheck/build và một số kiểm tra ban đầu đã đạt, nhưng chưa có kết luận toàn job.
- Gemini AI Code Review run `49456810740`: **success**; không có phát hiện cần xử lý được báo cáo.
- TMS AI Agent Supervisor Watchdog run `49456810841`: **failure**. Đây là watchdog kiểm tra tình trạng nhiều PR trong toàn repository, không phải bài kiểm thử chức năng Silent Update riêng. Báo cáo của watchdog ghi nhận PR #306 đang FAILED và PR #337 đang IN_PROGRESS; vì vậy không được quy kết lỗi này là lỗi của tài liệu hoặc cơ chế Silent Update nếu chưa có bằng chứng cụ thể.
- Không có lần deploy Production nào được thực hiện trong công việc cập nhật tài liệu này.

Liên kết đối chiếu:
- [CI run 49456810779](https://github.com/tgtpapp/tms/actions/runs/49456810779)
- [Gemini review 49456810740](https://github.com/tgtpapp/tms/actions/runs/49456810740)
- [Watchdog 49456810841](https://github.com/tgtpapp/tms/actions/runs/49456810841)

### 8.6. Điều kiện nghiệm thu tài liệu và phát hành

Các thay đổi tài liệu sau mốc kiểm tra nêu trên phải được xác minh lại bằng Actions gắn với đúng HEAD của PR tại thời điểm nghiệm thu. Không ghi cứng SHA mới nhất hoặc kế thừa trạng thái CI từ commit trước; nếu chưa tìm thấy workflow run cho HEAD hiện tại thì trạng thái phải ghi là **chưa xác nhận**.

1. Không ghi trạng thái CI lịch sử thành trạng thái của HEAD mới. Mỗi lần sửa tài liệu hoặc mã phải đối chiếu đúng SHA của HEAD và kết quả Actions tương ứng.
2. Chỉ kết luận CI đạt khi workflow CI hoàn tất với `success`; trạng thái `in_progress`, `queued`, `cancelled` hoặc thiếu kết quả không được coi là đạt.
3. Watchdog toàn repository phải được đọc theo phạm vi báo cáo của nó. Lỗi từ PR khác không tự động chứng minh Silent Update hỏng, nhưng cũng không được che giấu khi báo cáo trạng thái chung của repository.
4. Gemini review xanh chỉ là một lớp rà soát, không thay thế kiểm thử thực tế, kiểm tra Preview hoặc nghiệm thu độc lập.
5. PR #324 tiếp tục ở trạng thái Draft cho đến khi CI trên HEAD mới hoàn tất và các giới hạn tại mục 8.4 được xử lý hoặc được chủ dự án chấp nhận rõ ràng.
6. PR #320 về Production deploy guard vẫn là điều kiện phụ thuộc. Chưa merge PR #320 và chưa xác minh các cổng bảo vệ Production thì không được merge thay đổi ứng dụng lên `main`, không dispatch Production và không thay đổi cấu hình Cloudflare/GitHub Environment.

**Nguyên tắc cuối cùng:** Không hy sinh dữ liệu đang nhập hoặc thao tác đang diễn ra để cập nhật nhanh hơn. Khi chưa chắc an toàn, giữ nguyên phiên bản hiện tại.
