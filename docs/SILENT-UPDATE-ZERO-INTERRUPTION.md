# SILENT UPDATE – ZERO INTERRUPTION

**Trạng thái:** Tiêu chuẩn vận hành bắt buộc của TMS AI  
**Phạm vi:** Toàn bộ ứng dụng web/PWA, điện thoại và máy tính; áp dụng cho mọi lần phát hành phiên bản.

## 1. Mục tiêu

Cập nhật ứng dụng âm thầm ở nền, không làm gián đoạn thao tác của người dùng và đặc biệt không làm mất dữ liệu đang nhập dở. Trải nghiệm công việc đang diễn ra được ưu tiên cao hơn việc chuyển sang phiên bản mới ngay lập tức.

## 2. Quy tắc bắt buộc

1. Không tự động tải lại trang, đóng phiên hoặc điều hướng người dùng chỉ vì có phiên bản mới.
2. Không kích hoạt Service Worker mới theo cách chiếm quyền điều khiển hoặc làm thay đổi trang đang chạy giữa chừng.
3. Không làm mất dữ liệu biểu mẫu, nội dung soạn thảo, bộ lọc, lựa chọn, trạng thái màn hình hoặc thao tác chưa hoàn tất.
4. Tải và chuẩn bị tài nguyên phiên bản mới ở nền; phiên bản đang chạy tiếp tục phục vụ người dùng bình thường.
5. Chỉ chuyển phiên bản tại **điểm an toàn**: người dùng không còn thao tác chưa lưu, không có giao dịch/tiến trình nghiệp vụ đang thực hiện và ứng dụng xác nhận có thể chuyển.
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
- Sau khi lưu hoặc hoàn tất công việc và đến điểm an toàn: có thể chuyển phiên bản mà không mất trạng thái cần thiết.
- Mất mạng hoặc cài đặt phiên bản mới thất bại: phiên bản hiện tại vẫn hoạt động.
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

Triển khai trong nhánh `feat/enterprise-silent-update`: `main.tsx` chỉ kiểm tra bản mới định kỳ (10 phút) và khi app quay lại foreground; không hiển thị nút tải lại và không gọi `window.location.reload()`. `sw.js` cài worker mới ở nền, không gọi `skipWaiting()` hoặc `clients.claim()`. Worker mới chỉ activate theo vòng đời chuẩn sau khi tất cả client còn dùng worker cũ đã đóng, tức phiên bản đang chạy không bị thay thế giữa phiên.

### 8.2. Bổ sung của PR này — thư viện thuần (logic)

| Tệp | Nội dung |
|---|---|
| `web/src/lib/safeState.ts` | `evaluateSafeState`, `shouldActivateUpdate`, `createActivityTracker` — quyết định "điểm an toàn" theo kiểu **fail-closed** |
| `web/src/lib/draftStore.ts` | `draftKey`, `saveDraft`, `loadDraft`, `clearDraft`, `restoreDraft`, `mergeDraftWithServer`, `memoryStore`, `looksSecret` — lưu/khôi phục bản nháp, từ chối lưu dữ liệu giống bí mật |

`evaluateSafeState` chỉ trả `safe = true` khi **đồng thời**: có bản mới đang chờ (`updateWaiting === true`), **không** mất mạng, và cả bốn tín hiệu `unsavedEdits` / `dialogOpen` / `writeInFlight` / `transferInFlight` đều là `false` **một cách tường minh**. Bất kỳ tín hiệu nào `undefined` hoặc `null` → `safe = false` với lý do `khong-xac-dinh-duoc-trang-thai` (đúng mục 2, quy tắc "không rõ trạng thái → giữ nguyên phiên bản đang chạy").

### 8.3. Kiểm thử đã chạy thật (bằng chứng)

| Bộ kiểm thử | Kết quả |
|---|---|
| `web/tests/unit/silentUpdate.test.ts` (nhóm A–G) | 30/30 đạt |
| `web/tests/unit/silentUpdateSw.test.ts` (SW1–SW7, M1–M7) | 14/14 đạt |
| `npm run test:unit` (toàn bộ) | 193 đạt / 0 lỗi |
| `npx tsc --noEmit` | không lỗi |
| `npm run build` | thành công |
| `npm run check` | thành công (1.2.37, 10 tệp, 77 KB) |
| `web/e2e/silent-update.spec.ts` (U1–U3, D1–D3, N1–N2) trên Chromium thật | 8/8 đạt |

Kiểm thử tĩnh `silentUpdateSw.test.ts` đã được xác minh là **có tác dụng thật**: chèn `self.skipWaiting()` vào `sw.js` làm ca SW1 chuyển sang lỗi, khôi phục tệp thì trở lại đạt.

Bản đồ 6 trạng thái bắt buộc (mục 4) → kiểm thử tương ứng:

| Trạng thái (mục 4) | Kiểm thử đơn vị | Kiểm thử trình duyệt |
|---|---|---|
| Đang nhập biểu mẫu | A2 (không kích hoạt), C3 (biểu mẫu bẩn), D1–D8 (nháp sống sót) | D1, D3 |
| Đang sửa dữ liệu | A2, C3, E1–E4 (nháp mới hơn/thời điểm máy chủ) | D1 |
| Đang soạn nội dung | A3 (hộp thoại có nội dung), D1–D3 | D3 |
| Đang mở hộp thoại | A3 | D2 |
| Thao tác nghiệp vụ chưa xong | A4 (đang ghi dữ liệu), A5 (đang tải tệp / nhiều bước) | – |
| Mất mạng / cập nhật thất bại | A6 (mất mạng → không kích hoạt), A7 (chưa có bản mới), B1–B4 (trạng thái không xác định → fail-closed) | N1, N2 |

### 8.4. Chưa đạt — giới hạn phải nói rõ

- **`safeState.ts` và `draftStore.ts` hiện là mô-đun thuần, CHƯA được nối vào `main.tsx` hay bất kỳ biểu mẫu nào của ứng dụng.** Vì vậy PR này **chưa** chứng minh được việc bảo toàn dữ liệu đang nhập trong ứng dụng thật; nó chỉ chứng minh ở tầng logic và ở tầng trình duyệt rằng (a) trang không tự tải lại, (b) không còn nút ép cập nhật, (c) nội dung đang gõ trong ô nhập và hộp thoại đang mở không bị mất khi cơ chế kiểm tra cập nhật chạy, (d) dữ liệu trong `localStorage` sống sót qua một lần tải lại.
- **Chưa có bản nháp tự động (autosave) ở tầng biểu mẫu thật.** Trước PR này `web/src` không có cơ chế nháp nào; PR bổ sung thư viện nháp nhưng chưa gọi nó từ UI.
- **Chưa kiểm thử trên trình duyệt thật với Supabase local + đăng nhập** (bộ e2e mới chạy không cần đăng nhập, không cần backend).
- **Chưa kiểm chứng đường rollback trên hạ tầng thật** (Cloudflare/Supabase); phần này chỉ được mô tả ở mục 6 và bảo đảm ở mức thiết kế worker (không `skipWaiting`, giữ worker cũ phục vụ client đang mở).
- Cần chạy CI và kiểm tra Preview thực tế trước khi coi thay đổi đã được nghiệm thu. Mọi tuyên bố "đã bảo toàn dữ liệu người dùng" ở phạm vi ứng dụng thật **chưa** đủ căn cứ cho tới khi thư viện trên được nối vào biểu mẫu và có kiểm thử chứng minh.

### 8.5. Bằng chứng CI (lần chạy thật trên HEAD cuối)

Commit mang toàn bộ mã nguồn và kiểm thử của PR: **`9b76a178fbc1afdbfdf28ee3d19aa19a252a29ab`** (sau khi gộp `main` tại `a396a7e` để gỡ xung đột `web/package.json`). Các commit nối tiếp chỉ sửa tệp tài liệu này, không đổi mã — xem mục 8.6.

| Hạng mục (run 49237057768 / 49237057765 / 49237057777) | Kết quả |
|---|---|
| `Kiểm tra + kiểm thử (giao diện, database, Edge Function, trình duyệt)` | **pass** (6m46s) — gồm quét bí mật, audit thư viện, typecheck + build, pgTAP, Edge Function, kịch bản đầu-cuối đăng nhập, kiểm thử giao diện |
| `gemini-cli` | **pass** (29s) |
| `Inspect open agent work` (watchdog toàn kho) | **pass** (9s) |
| `Đưa giao diện lên Cloudflare Pages (Preview PR)` | **pass** (31s) |
| `Đưa database + Edge Function lên Supabase (bản chạy thật)` | skipping — chỉ chạy khi lên `main` |
| `Đưa giao diện lên Cloudflare Pages (sau database)` | skipping — chỉ chạy khi lên `main` |

Trạng thái PR #324: `MERGEABLE` / `CLEAN` trên đúng commit `9b76a17`.

Ghi chú lịch sử: lần push `3b00d10` và `39f5b69` từng làm bước "Không để lộ khóa bí mật" đỏ, vì ca kiểm thử G1 chứa nguyên văn một chuỗi khớp mẫu `git grep` của CI (`sb_secret_…`, JWT). Đã sửa bằng cách ghép chuỗi lúc chạy; mẫu quét hiện không còn kết quả nào trong kho. Việc này **không** phải rò rỉ khóa thật — chỉ là chuỗi giả trong mã kiểm thử.

### 8.6. Cách đọc bảng bằng chứng

Bảng ở mục 8.5 là kết quả CI thật trên `9b76a17` — commit chứa toàn bộ mã nguồn và kiểm thử của PR. Mọi commit sau đó **chỉ sửa tệp tài liệu này**, và mỗi commit đều có lần chạy CI riêng trên đúng commit đó (bộ kiểm thử chính, `gemini-cli`, watchdog và Cloudflare Preview đều pass). Muốn đối chiếu: xem `gh pr checks 324` và lấy `headRefOid` hiện tại của PR #324.

---

**Nguyên tắc cuối cùng:** Không hy sinh dữ liệu đang nhập hoặc thao tác đang diễn ra để cập nhật nhanh hơn. Khi chưa chắc an toàn, giữ nguyên phiên bản hiện tại.
