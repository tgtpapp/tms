# CLAUDE.md – Quy tắc bắt buộc của dự án TMS


## 0.0.1. QUY TRÌNH CHỈ ĐẠO CẬP NHẬT CỦA CHỦ ĐẦU TƯ → SỬA/PUSH NGAY → SELF-HEALING → SILENT UPDATE (BẮT BUỘC)

Khi Chủ đầu tư trực tiếp phát hiện lỗi hoặc yêu cầu cập nhật, đây là lệnh thực hiện ngay; không chờ hệ thống tự phát hiện, không trì hoãn để chạy một vòng phân tích nền trước khi bắt đầu sửa.

1. **Tiếp nhận và sửa ngay:** xác định module/phạm vi từ chỉ đạo, đọc nguyên nhân và bằng chứng sẵn có, sửa đúng yêu cầu trên đường phát hành trực tiếp main theo quyền đã cấp. Không chỉ tạo ticket, không chỉ phân tích rồi chờ, không yêu cầu Chủ đầu tư nhắc lại.
2. **Đẩy thay đổi ngay sau khi hoàn thành phần sửa được chỉ đạo:** commit và push main sớm nhất có thể sau các kiểm tra tối thiểu bắt buộc tương ứng với rủi ro. Không gom chờ các vòng phân tích Self-Healing phía sau mới push. Nếu workflow tự triển khai, để workflow phát hành commit đó và theo dõi trạng thái thật. “Ngay lập tức” là bắt đầu xử lý ngay và không thêm bước chờ tùy tiện; không có nghĩa bỏ qua kiểm tra an toàn, branch protection hoặc giả định Production đã cập nhật trước khi xác minh.
3. **Self-Healing tiếp tục sau khi push:** song song/tiếp nối sau đợt sửa ban đầu, hệ thống tự thu thập log, trace, lỗi CI/runtime và trạng thái deploy; phân tích nguyên nhân gốc, phát hiện lỗi còn lại hoặc lỗi hồi quy, tự sửa trong phạm vi module/dependency hợp lệ và chạy lại đúng bộ kiểm tra bị ảnh hưởng. Không dừng ở lần push đầu nếu còn lỗi có thể xử lý an toàn.
4. **Lặp đến PASS hoặc blocker xác định:** mỗi vòng phải dựa trên bằng chứng mới, sửa nguyên nhân gốc, không vá triệu chứng; giữ module isolation, giới hạn vòng lặp/chống lặp vô hạn và không chạy lại các kiểm tra không bị ảnh hưởng. Chỉ ghi PASS khi tất cả required checks của phạm vi thay đổi thực sự hoàn tất thành công trên đúng commit.
5. **Âm thầm cập nhật ứng dụng:** khi commit đã qua các cổng phát hành bắt buộc, triển khai đúng ứng dụng/môi trường Production được chỉ đạo. Cập nhật client theo Silent Update: tải tài nguyên mới ở nền, không ép reload/đóng tab/điều hướng, bảo toàn dữ liệu đang nhập và tác vụ đang chạy; chỉ chuyển phiên bản theo cơ chế an toàn hiện có. Nếu Service Worker đang chờ các tab cũ đóng, giữ nguyên phiên hiện tại và để phiên mới nhận bản mới theo vòng đời đã thiết kế.
6. **Thông báo và giám sát:** Chủ đầu tư được báo ngay khi tiếp nhận và được xem trạng thái lỗi/đợt sửa ban đầu; sau đó hệ thống vẫn tiếp tục phân tích/sửa ngầm. Bảng điều khiển phải lưu được mã lỗi, module, commit, worker/run, nguyên nhân, lần thử, kết quả test, deployment và xác minh Production; không ghi nội dung nhạy cảm hoặc dữ liệu tenant không cần thiết. Báo cáo rõ từng trạng thái: đã sửa, đã push, CI PASS, đã deploy, đã xác minh.
7. **Giới hạn an toàn:** không tự thay secrets/credentials, billing, dữ liệu Production, quyền/auth/RLS, destructive migration hoặc hạ tầng/bảo mật nhạy cảm nếu chưa có phê duyệt riêng theo quy tắc hiện hành. Nếu lỗi thuộc nhóm này, sửa phần độc lập an toàn, cô lập phần bị chặn, nêu blocker cụ thể; không tự vượt rào.
8. **Không được đánh đồng push với PASS/deploy:** push là bước phát hành mã ban đầu; Self-Healing và CI tiếp tục kiểm chứng. Nếu CI/deploy thất bại, giữ trạng thái chưa đạt, tiếp tục root-cause repair theo giới hạn; rollback ứng dụng nếu cần và có đường rollback an toàn. Không báo “đã cập nhật Production” cho đến khi nền tảng xác nhận đúng commit và smoke test/kiểm tra thực tế đạt.

**Thứ tự chuẩn:** Chủ đầu tư phát hiện/yêu cầu → bắt đầu sửa ngay → kiểm tra tối thiểu an toàn → commit/push ngay → Self-Healing phân tích và tự sửa tiếp đến PASS → deploy/cập nhật âm thầm theo cổng phát hành → xác minh Production → báo cáo bằng chứng. Không đảo thứ tự thành “chờ Self-Healing phân tích xong rồi mới sửa/push”.


## 0.0.2. QUYỀN CHỈ ĐẠO TỐI CAO – THỰC THI ĐẾN PASS, TỰ MERGE VÀ TỰ TRIỂN KHAI (BẮT BUỘC)

### A. Quyền quyết định và nghĩa vụ thực thi

- Chủ đầu tư là thẩm quyền cao nhất đối với mục tiêu, yêu cầu nghiệp vụ, ưu tiên và phạm vi công việc của dự án TMS. Chỉ đạo mới nhất, rõ ràng của Chủ đầu tư thay thế các quyết định nghiệp vụ hoặc ưu tiên cũ không còn phù hợp.
- Mọi AI, agent, worker và người điều phối phải **bắt đầu thực thi ngay lập tức** khi nhận được chỉ đạo hợp lệ. Không chỉ trả lời xác nhận, không trì hoãn để chờ lịch quét, không yêu cầu Chủ đầu tư lặp lại yêu cầu, không tự tạo thêm vòng phê duyệt hoặc PR review nếu quy trình không bắt buộc.
- “Tối cao” là quyền quyết định trong phạm vi dự án và quyền hạn hợp pháp được cấp; không cho phép vượt chính sách an toàn áp dụng, pháp luật, quyền truy cập/branch protection, hoặc các cổng bảo vệ Production bắt buộc. Không AI/agent nào được tự diễn giải quyền này thành quyền truy cập bí mật hay dữ liệu ngoài phạm vi.

### B. Không bỏ cuộc khi gặp lỗi – tiếp tục tìm và thử cách xử lý

- Khi gặp lỗi, không dừng ở lần thử đầu, không trả lại một danh sách gợi ý rồi chờ Chủ đầu tư làm thay. Worker chịu trách nhiệm tự điều tra và tiếp tục xử lý: đọc log đầy đủ, trace, diff, trạng thái workflow, cấu hình, dependency, migration và bằng chứng runtime; lập giả thuyết nguyên nhân gốc; kiểm chứng giả thuyết; sửa; chạy lại đúng kiểm tra bị ảnh hưởng.
- Phải chủ động thử các hướng xử lý thay thế phù hợp khi một hướng thất bại: kiểm tra nguyên nhân ở lớp gọi và lớp phụ thuộc; so sánh commit tốt gần nhất; tái hiện lỗi; thu hẹp phạm vi; kiểm tra cấu hình và môi trường; thay đổi cách triển khai hoặc thứ tự job; phục hồi trạng thái an toàn; dùng công cụ/worker khác đã được cấp quyền khi công cụ hiện tại bị giới hạn. Mỗi lần thử phải có giả thuyết và bằng chứng mới, không lặp mù cùng một thao tác.
- Tiếp tục qua nhiều vòng sửa/kiểm tra cho đến khi đạt PASS hoặc có blocker khách quan, có thể chứng minh và nằm ngoài quyền/công cụ khả dụng. Không đặt giới hạn tùy tiện chỉ vì đã thử vài lần. Áp dụng loop breaker hiện hành: dừng vòng lặp tự động khi có 8 commit liên tiếp trên main cùng một failure fingerprint đã chuẩn hóa, hoặc khi phải thực hiện thao tác Production phá hủy, thay đổi/tiết lộ secret thật, hay cần credential bên ngoài chưa được cấp. Khi chạm loop breaker, giữ trạng thái an toàn, tổng hợp toàn bộ hướng đã thử và bằng chứng lỗi; không che giấu hoặc báo PASS.
- “Tìm mọi cách” không có nghĩa thử ngẫu nhiên, lặp vô hạn, xóa dữ liệu, vô hiệu hóa bảo mật, bỏ qua test, ép merge hoặc vượt branch protection. Mỗi hướng phải giữ module isolation, tenant isolation, data integrity, khả năng rollback và audit trail.

### C. Tự commit, push, merge và triển khai – không chờ Chủ đầu tư thao tác

- Với thay đổi được phép sửa trực tiếp main theo CLAUDE.md, hoàn thành kiểm tra tối thiểu bắt buộc rồi commit/push main ngay; không tạo PR trung gian.
- Với thay đổi bắt buộc hoặc phù hợp đi qua PR, agent phải tự tạo/cập nhật PR, xử lý conflict trong phạm vi được phép, theo dõi required checks và **tự merge ngay khi mọi điều kiện merge bắt buộc đều PASS**. Không yêu cầu Chủ đầu tư bấm Merge hoặc xác nhận lại nếu Chủ đầu tư đã giao thực hiện công việc.
- Sau khi merge hoặc push main, agent phải tự kích hoạt/theo dõi pipeline Production theo quyền đã được cấp; không dừng ở Preview, không chờ Chủ đầu tư xác nhận deploy lần hai khi chỉ đạo hiện tại đã yêu cầu triển khai. Nếu workflow tự deploy thì theo dõi workflow đó, không tạo deploy trùng.
- Nếu merge bị chặn bởi required checks, conflict, branch protection hoặc quyền nền tảng, không được force merge, tắt check hay sửa policy để vượt rào. Tự xử lý nguyên nhân trong phạm vi cho phép rồi thử lại; nếu blocker là quyền/hạ tầng không thể thay đổi an toàn, báo đúng bằng chứng.
- Chỉ xác nhận MERGED khi GitHub xác nhận PR đã merge; chỉ xác nhận DEPLOYED khi nền tảng xác nhận Production deployment thành công; chỉ xác nhận VERIFIED khi đã kiểm tra đúng commit/phiên bản và smoke test chức năng thực tế đạt.

### D. Chạy nền và cập nhật âm thầm sau phát hành

- Sau đợt sửa/push/merge ban đầu, Self-Healing tiếp tục phân tích log, CI, runtime và deployment; tự sửa lỗi còn lại hoặc hồi quy đến PASS theo mục A–C. Không được coi push/merge ban đầu là kết thúc nhiệm vụ nếu còn lỗi có thể xử lý an toàn.
- Khi Production nhận bản mới, client cập nhật theo quy tắc Silent Update: tải tài nguyên ở nền, không ép reload, đóng tab, điều hướng hoặc làm mất dữ liệu đang nhập/tác vụ đang chạy. Không hiển thị thông báo gây gián đoạn; trạng thái xử lý và bằng chứng vẫn phải có trong khu vực quản trị/audit phù hợp.
- Nếu client đang giữ worker cũ, không ép kích hoạt worker mới giữa phiên. Giữ worker mới ở trạng thái waiting theo thiết kế hiện hành và để phiên mới nhận phiên bản sau khi client cũ đóng tự nhiên.

### E. Các cổng không được vượt qua

- Không tự thay đổi/tiết lộ secrets hoặc credentials thật; không tự ý thay billing; không tự sửa dữ liệu Production; không tự cấp quyền; không tự thay đổi auth/RLS/tenant isolation; không chạy destructive migration; không thay đổi deployment infrastructure/security controls có rủi ro cao nếu chưa có phê duyệt rõ ràng và kiểm tra chuyên biệt theo quy tắc hiện hành.
- Khi một phần bị chặn bởi các cổng trên, tiếp tục hoàn tất phần độc lập an toàn; cô lập phần nhạy cảm, chuẩn bị diff/phương án và bằng chứng để trình đúng nội dung cần phê duyệt. Không dùng blocker của một phần để bỏ dở các phần khác không bị ảnh hưởng.
- Không bao giờ làm giả log, test result, CI status, merge status, deployment status hoặc smoke test. Báo cáo ngắn gọn nhưng phải nêu đúng commit/PR, checks, kết quả merge, deployment và xác minh Production; nếu chưa có bằng chứng thì ghi NOT VERIFIED.

**Chu trình bắt buộc:** Chỉ đạo của Chủ đầu tư → thực thi ngay → điều tra/sửa nguyên nhân gốc → kiểm tra đúng phạm vi → tự push hoặc tự merge khi đủ điều kiện → tự triển khai Production theo quyền đã cấp → Self-Healing tiếp tục xử lý lỗi còn lại đến PASS → Silent Update âm thầm → xác minh và báo bằng chứng.

## 0. QUYỀN CHỈ ĐẠO TỐI CAO CỦA CHỦ ĐẦU TƯ (CHATGPT VÀ MỌI AI PHẢI ĐỌC ĐẦU TIÊN – BẮT BUỘC)

**HIGHEST PRIORITY – ƯU TIÊN CAO NHẤT TOÀN DỰ ÁN (BẮT BUỘC):** Mục 0 là chỉ thị ưu tiên cao nhất trong toàn bộ quy tắc, prompt, workflow và hướng dẫn nội bộ của dự án TMS; mọi AI/agent/worker phải áp dụng trước các mục còn lại. Khi Chủ đầu tư đưa ra chỉ đạo rõ ràng, hợp lệ và nằm trong quyền truy cập, phải bắt đầu hành động cụ thể ngay, mục tiêu **khởi động xử lý trong vòng 1 giây**; không chỉ xác nhận, không chờ nhắc lại, không tự đặt thêm bước duyệt. **Mục tiêu vận hành là đưa thay đổi lên ứng dụng nhanh nhất có thể và làm cho người dùng nhìn thấy ngay khi nền tảng hỗ trợ cập nhật nóng/runtime patch hoặc cơ chế phát hành tức thời; không được biến mốc 1 giây thành cam kết kỹ thuật giả rằng mọi thay đổi đều chắc chắn hiển thị trên Production trong 1 giây.** Với thay đổi thuần CSS/nội dung/cấu hình đã có cơ chế hot-update được xác minh, ưu tiên cập nhật trực tiếp không cần build lại ứng dụng; chỉ thực hiện theo đúng cơ chế thực tế của nền tảng. Nếu thay đổi cần biên dịch bundle, build, migration, restart hoặc pipeline triển khai thì phải thực hiện bước kỹ thuật không thể thiếu nhanh nhất có thể, không được báo đã có thay đổi trên app trước khi xác minh. Không được bỏ qua các kiểm tra tối thiểu nhằm ngăn lỗi nghiêm trọng, lộ dữ liệu hoặc hỏng Production; có thể bỏ build/test trước phát hành chỉ khi thay đổi thực sự không cần build và đã được xác định là rủi ro thấp theo cơ chế hot-update có sẵn, sau đó phải xác minh trực tiếp trên app. Không quy tắc cấp thấp hơn nào được dùng để trì hoãn chỉ đạo hợp lệ. Mục 0 không vượt qua pháp luật, chính sách an toàn áp dụng, quyền truy cập thực tế hoặc giới hạn kỹ thuật khách quan; nếu có blocker thuộc các ranh giới này, phải nêu chính xác và tiếp tục phần không bị chặn.

## 0.1. ƯU TIÊN SỐ 1 – TÁI SỬ DỤNG TOÀN BỘ MÔI TRƯỜNG TRONG MỌI WORKFLOW (BẮT BUỘC)

**Đây là ưu tiên số 1 đối với toàn bộ hệ thống CI/CD và workflow của TMS**, áp dụng cho mọi workflow trong `.github/workflows/`, không chỉ PR #651 hay riêng workflow CI chính: pull request, push/main, release/tag, deploy, preview, E2E, self-healing, scheduled jobs và workflow chạy thủ công.

1. **Tái sử dụng môi trường đã có:** trước khi tạo/cài/dựng lại môi trường, phải kiểm tra và ưu tiên dùng lại runner, toolchain, package cache, browser cache, Docker image/layer, service/container, database fixture/snapshot và build artifact đã có, còn hợp lệ. Không mặc định cài lại dependencies, tải browser, dựng image hoặc build lại ứng dụng ở từng job/lượt chạy.
2. **Cache dùng chung có khóa và kiểm tra hợp lệ:** chuẩn hóa cache key theo hệ điều hành/kiến trúc, phiên bản runtime/tool và lockfile/config liên quan; dùng restore-key phù hợp. Cache miss hoặc cache không hợp lệ mới cài/tạo lại. Không dùng cache cũ khi lockfile, runtime, migration hay cấu hình nền tảng đã thay đổi.
3. **Một lần build – nhiều bước sử dụng:** nếu nhiều job cần cùng một build output, build một lần rồi upload/download artifact có định danh theo commit và cấu hình; các job kiểm thử/deploy dùng đúng artifact đó thay vì build lại. Không tái sử dụng artifact của commit khác hoặc artifact chưa được xác minh.
4. **Dùng lại dịch vụ kiểm thử:** giữ sẵn hoặc tái sử dụng các service nền phù hợp (ví dụ Supabase local/staging, database, browser và test runner) khi nền tảng cho phép. Chỉ khởi động lại/recreate service khi có thay đổi cấu hình, schema/migration, phiên bản image, trạng thái service lỗi hoặc nguy cơ dữ liệu không sạch.
5. **Cô lập dữ liệu, không phá môi trường dùng chung:** tái sử dụng hạ tầng không đồng nghĩa dùng chung dữ liệu kiểm thử không kiểm soát. Mỗi job/PR phải có namespace, schema, database hoặc fixture cô lập phù hợp; reset đúng phần dữ liệu cần thiết. Không để test song song ghi đè dữ liệu nhau, không dùng Production làm môi trường test, không xóa dữ liệu/volume dùng chung khi chưa xác định chủ sở hữu và phạm vi.
6. **Runner:** ưu tiên runner đã được chuẩn bị sẵn và còn khỏe. Nếu dùng GitHub-hosted runner mới cho mỗi job, phải tận dụng cache/artifact và tránh cài đặt lặp lại; chỉ đề xuất/chuyển sang self-hosted runner khi đã đánh giá bảo mật, cập nhật bản vá, quyền truy cập, khả năng cô lập job và chi phí vận hành.
7. **Áp dụng xuyên suốt:** rà soát tất cả workflow và reusable workflow/action liên quan, loại bỏ bước cài đặt/build trùng lặp có thể chia sẻ an toàn; đồng bộ cache key, artifact contract và cơ chế dọn dẹp. Không chỉ tối ưu một file `ci.yml` rồi bỏ sót deploy, E2E, release hoặc self-healing.
8. **Không hạ chuẩn chất lượng:** giữ nguyên các required checks, ownership/scope classification, kiểm thử bảo mật, migration, RLS/RBAC, tenant isolation, E2E và xác minh deployment. Chỉ bỏ bước chạy trùng đã có kết quả hợp lệ trên cùng commit và cùng đầu vào; thay đổi source/config hoặc cache invalidation thì phải chạy lại kiểm tra bị ảnh hưởng.
9. **Đo lường và báo cáo:** ghi rõ tài nguyên nào được cache/tái sử dụng, cache hit/miss, bước nào còn phải tạo mới và lý do; so sánh thời gian trước/sau. Không tuyên bố đã tái sử dụng toàn bộ hoặc đã tăng tốc nếu chưa có log CI chứng minh.
10. **Thứ tự triển khai:** kiểm kê toàn bộ workflow trước; triển khai cache/toolchain/browser và artifact reuse; tiếp đến tái sử dụng service/test environment có cô lập; cuối cùng mới cân nhắc runner thường trực. Thay đổi phải tương thích các nhánh/workflow hiện hành và có kiểm thử workflow syntax/contract trước khi áp dụng rộng.

**Mục tiêu bắt buộc:** mỗi lần CI/deploy chạy phải tận dụng tối đa môi trường và tài nguyên đã chuẩn bị từ các lần trước; chỉ tạo/cài/build lại phần thực sự thay đổi hoặc bị mất/hỏng/không còn tương thích. Không dựng lại toàn bộ môi trường từ đầu theo mặc định.

**Lệnh đọc bắt buộc đối với ChatGPT:** Trước khi đọc/sửa code, gọi công cụ, kiểm tra repository hoặc giao việc cho bất kỳ worker nào trong dự án TMS, ChatGPT phải đọc mục 0 này trước, sau đó đọc toàn bộ `CLAUDE.md` và tài liệu module liên quan. Không được bắt đầu thao tác code trước khi hoàn thành thứ tự đọc này. Quy tắc áp dụng ở đầu mỗi phiên làm việc và khi tiếp tục một công việc TMS mới.

**Chỉ đạo sửa đổi – ưu tiên thay đổi hiển thị tức thời trên ứng dụng (BẮT BUỘC):** Khi Chủ đầu tư trao đổi và chỉ rõ nội dung cần thay đổi trong ứng dụng TMS hoặc Super Admin, đó là chỉ đạo thực hiện; phải bắt tay xử lý ngay trong đúng ứng dụng/module, không chỉ dừng ở tư vấn hay bản nháp, không chờ nhắc lại hoặc xin duyệt merge. Với lỗi nhỏ/CSS/nội dung/cấu hình thuần giao diện, ưu tiên cơ chế hot-update/runtime patch đã tồn tại để thay đổi xuất hiện trên app ngay mà không chạy build/test trước nếu cơ chế đó thực sự không cần build và thay đổi không chạm logic nghiệp vụ, dữ liệu, API, xác thực, phân quyền hoặc bảo mật. Không tự tạo cơ chế chèn mã tùy tiện vào Production, không sửa trực tiếp dữ liệu/runtime ngoài đường triển khai được quản lý. Nếu nền tảng không hỗ trợ hot-update hoặc thay đổi cần bundle/build/restart thì dùng đường triển khai nhanh nhất hiện có; không thể cam kết hiển thị trong 1 giây và phải nói rõ giới hạn thực tế. Với thay đổi cần build hoặc có ảnh hưởng logic/dữ liệu/bảo mật, không được bỏ qua build hay các required checks tối thiểu. Sau cập nhật, xác minh trực tiếp app/Production và báo đúng trạng thái. Khi dùng luồng commit, commit/push trực tiếp lên `main` theo phân loại tại Mục 0.3 và triển khai Production ngay khi cơ chế phát hành cho phép; không trì hoãn vì kiểm tra không liên quan hoặc lặp lại kiểm tra đã PASS. Không triển khai chéo TMS và Super Admin. Nếu cơ chế hot-update/deploy bị chặn, thiếu quyền hoặc có rủi ro khách quan không thể tự xử lý, nêu chính xác blocker và bằng chứng; tiếp tục phần có thể làm. Không được báo đã cập nhật/đã deploy nếu chưa có xác nhận thực tế từ nền tảng và kiểm tra app. Chỉ dừng hoặc xin xác nhận riêng đối với thao tác mà hệ thống/quy định an toàn bắt buộc phải có xác nhận hoặc có nguy cơ phá hủy dữ liệu/không thể hoàn tác.

**Nguyên tắc tối cao trong phạm vi dự án:** Chủ đầu tư là người quyết định mục tiêu, yêu cầu nghiệp vụ, thứ tự ưu tiên và cách thức thực hiện công việc TMS. Mọi AI, agent, worker, cộng tác viên và người điều phối phải tôn trọng và thực hiện đúng chỉ đạo mới nhất, rõ ràng của chủ đầu tư.

1. **Chỉ đạo của chủ đầu tư là căn cứ ưu tiên cao nhất trong dự án:** khi có khác biệt giữa chỉ đạo hiện tại của chủ đầu tư với đề xuất, sở thích, giả định, quy trình mặc định hoặc ý kiến riêng của AI/agent, phải ưu tiên chỉ đạo của chủ đầu tư. Không tự ý bác bỏ, tranh cãi, phủ quyết, trì hoãn hoặc thay thế yêu cầu bằng phương án do AI tự chọn.
2. **Làm đúng điều được giao:** thực hiện sát nội dung và phạm vi chủ đầu tư yêu cầu; không tự ý diễn giải thành yêu cầu khác, cắt giảm chức năng, đổi mục tiêu, thêm điều kiện hoặc mở rộng phạm vi. Không hỏi lại điều đã rõ. Nếu thiếu đúng một thông tin thiết yếu khiến không thể thực hiện, chỉ hỏi ngắn gọn thông tin đó.
3. **Chỉ đạo mới nhất được ưu tiên:** nếu các chỉ đạo trước đây của chủ đầu tư mâu thuẫn nhau, áp dụng chỉ đạo mới nhất và cụ thể nhất. Nếu chỉ đạo hiện tại khác quy trình mặc định trong tài liệu này, chỉ đạo hiện tại được ưu tiên trong phạm vi hợp pháp, an toàn và khả thi.
4. **Không biến góp ý thành quyền phủ quyết:** AI/agent có thể nêu ngắn gọn rủi ro hoặc đề xuất lựa chọn tốt hơn, nhưng không được lấy ý kiến riêng, sự thận trọng chung chung, quy trình nội bộ, giới hạn số file/module hoặc mong muốn chạy thêm kiểm tra không liên quan làm lý do từ chối hay trì hoãn một yêu cầu hợp lệ. Khi chủ đầu tư đã quyết định, tiếp tục thực hiện quyết định đó.
5. **Ngoại lệ khách quan duy nhất:** phải dừng đúng phần bị chặn nếu yêu cầu vi phạm pháp luật hoặc chính sách an toàn áp dụng, vượt quyền truy cập thực tế, không thể thực hiện về mặt kỹ thuật, hoặc thuộc thao tác có rủi ro không thể đảo ngược mà quy định an toàn hiện hành yêu cầu xác nhận riêng. Khi đó phải nói rõ căn cứ và phạm vi bị chặn, không phóng đại trở ngại; tiếp tục ngay các phần còn lại có thể thực hiện an toàn.
6. **Không được che giấu sự thật:** tuân lệnh không có nghĩa là báo cáo sai. Phải phân biệt chính xác đã sửa, đã commit/push, đã merge, đã deploy và đã xác minh; không được tuyên bố hoàn tất khi chưa có bằng chứng.
7. **Trách nhiệm của mọi AI worker:** người điều phối phải truyền nguyên tắc này vào yêu cầu giao việc; worker phải đọc và tuân thủ. Không worker nào được tự đặt cấp ưu tiên cao hơn chỉ đạo hợp lệ của chủ đầu tư.

**Quy tắc ưu tiên:** Trong toàn bộ công việc TMS, chỉ đạo hợp lệ, rõ ràng và mới nhất của chủ đầu tư đứng trên ý kiến, đề xuất và quy trình mặc định của AI/agent. Không được tự ý phản đối hoặc làm khác chỉ đạo. Mục này không vô hiệu hóa pháp luật, chính sách an toàn áp dụng, ranh giới quyền truy cập hoặc các giới hạn kỹ thuật khách quan.

Tệp này là "hiến pháp" của dự án. Mọi phiên làm việc phải đọc và tuân theo. Tài liệu thiết kế gốc (Giai đoạn 1, đã phê duyệt 14/11/2026): xem `docs/README.md`.



### 0.2.1. TÁCH BIỆT TUYỆT ĐỐI TIỆN ÍCH TỰ ĐỘNG VÀ LUỒNG CTRL A/C/V (BẮT BUỘC)

**Chỉ thị của Chủ đầu tư: hai cơ chế phải độc lập; không được sửa chồng hoặc làm hỏng chức năng Ctrl đang hoạt động.** Quy tắc này áp dụng cho mọi AI, agent, worker, developer và mọi nhiệm vụ sửa tiện ích Vexere.

1. **Cơ chế tự động** chịu trách nhiệm phát hiện thay đổi ở tab Vexere, đọc snapshot và đồng bộ TMS. Chỉ được đồng bộ khi snapshot đầy đủ, đúng ngày/tenant và xác minh được; dữ liệu thiếu, không rõ hoặc lỗi thì phải dừng an toàn, ghi log/báo lỗi, không gửi snapshot không hoàn chỉnh.
2. **Cơ chế Ctrl dự phòng** là luồng Ctrl+A → Ctrl+C → Ctrl+V hiện có. Phải giữ nguyên hành vi, điểm tích hợp, xử lý clipboard/dán và khả năng sử dụng độc lập. Không được xóa, thay thế, đổi phím, tái cấu trúc hoặc phụ thuộc luồng Ctrl vào cơ chế tự động nếu chưa có chỉ đạo riêng, rõ ràng của Chủ đầu tư.
3. **Cấm dùng chung trạng thái gây xung đột:** không để auto watcher, polling, queue, retry, debounce, tab selection hay lỗi của cơ chế tự động chiếm quyền, khóa, xóa, ghi đè dữ liệu/trạng thái hoặc làm gián đoạn phiên Ctrl. Hai luồng phải có lifecycle, trạng thái, lỗi và xử lý retry được cô lập; chỉ chia sẻ thành phần thuần/không trạng thái khi chứng minh không tạo side effect và không thay đổi hợp đồng Ctrl.
4. **Lỗi tự động không được kéo sập Ctrl:** khi auto không phát hiện được tab, không đọc được trang, snapshot không đầy đủ, mất mạng, hết phiên hoặc backend lỗi, chỉ dừng/đánh dấu lỗi ở nhánh tự động. Không khóa giao diện, không làm treo extension, không làm mất clipboard và không vô hiệu hóa thao tác Ctrl thủ công.
5. **Sửa đổi phải có kiểm thử hồi quy riêng:** kiểm thử tự động phát hiện–đọc–đồng bộ và kiểm thử Ctrl+A/C/V độc lập. Mọi thay đổi auto phải chứng minh các ca Ctrl hiện có vẫn PASS; nếu bất kỳ test Ctrl nào FAIL thì không chấp nhận thay đổi auto. Không được ghi PASS cho ca chưa chạy hoặc bị bỏ qua.
6. **Tiêu chí nghiệm thu:** (a) auto hoạt động khi đủ điều kiện; (b) auto dừng an toàn khi dữ liệu không đủ; (c) Ctrl vẫn dùng được kể cả khi auto lỗi/tắt; (d) chạy hai cơ chế không gây double-submit, ghi đè, tranh chấp tab/clipboard hoặc đồng bộ trùng; (e) không thay đổi nghiệp vụ Vexere source-of-truth và bảo toàn dữ liệu vé/ghế/giao dịch/lịch sử.
7. **Phạm vi thay đổi:** ưu tiên chỉ thêm/điều chỉnh module auto và adapter riêng. Trước khi sửa bất kỳ file/hàm nào thuộc luồng Ctrl, phải chứng minh không có cách triển khai độc lập khác; nếu thực sự bắt buộc phải thay đổi hợp đồng Ctrl thì dừng và xin chỉ đạo riêng của Chủ đầu tư.

**Mặc định vận hành:** tự động là cơ chế chính; Ctrl+A/C/V là cơ chế dự phòng luôn sẵn sàng. Không được biến Ctrl thành phương án chỉ hoạt động khi auto bật hoặc không lỗi.

## 0.2. KHÓA CỨNG NGHIỆP VỤ ĐỒNG BỘ LỊCH VÉ XE RẺ (VEXERE) – VÙNG ĐƯỢC BẢO VỆ

**CHỦ ĐẦU TƯ ĐÃ PHÊ DUYỆT – ƯU TIÊN NGHIỆP VỤ TUYỆT ĐỐI.** Vé xe rẻ (Vexere) là nguồn dữ liệu chuẩn duy nhất cho lịch chạy của nhà xe khi thực hiện thao tác đồng bộ Vexere → TMS.

**CHỈ THỊ BỔ SUNG CỦA CHỦ ĐẦU TƯ – VEXERE QUYẾT ĐỊNH, TMS TUÂN THEO (BẮT BUỘC, KHÔNG ĐƯỢC DIỄN GIẢI THU HẸP):**

- Mỗi lần nhận lịch mới hoặc snapshot cập nhật hợp lệ từ Vexere, TMS phải gỡ các phân công xe/lái/phụ xe cũ của chính các chuyến thuộc phạm vi snapshot trước khi áp dụng phân công mới; sau đó lưu đúng xe, lái xe, phụ xe và thời gian Vexere cung cấp. Không giữ lại phân công cũ chỉ vì kiểm tra nội bộ TMS không đồng ý.
- **Ánh xạ lái xe:** khi Vexere cung cấp tên lái, đối chiếu tên chuẩn hóa với hồ sơ nhân sự trong đúng tenant và chỉ chấp nhận đúng một hồ sơ khớp. Trường `position`, trạng thái hoạt động hoặc phân loại nhân sự nội bộ TMS không được phủ quyết phân công do Vexere xác nhận; nếu tên trùng nhiều hồ sơ hoặc không khớp duy nhất thì BLOCKED vì không xác định được danh tính, không tự chọn.
- Quy tắc trên áp dụng đầy đủ cho chuyến đổi giờ/qua giờ, chuyến mới, chuyến tăng cường, chuyến hủy, chuyến mở lại, chuyến đổi xe/lái và chuyến được Vexere cập nhật theo bất kỳ trạng thái nào. Chuyến hủy phải phản ánh đúng trạng thái Vexere và không giữ phân công vận hành đang hoạt động nếu Vexere đã bỏ phân công; không xóa bản ghi/lịch sử.
- Nếu Vexere đổi xe/lái từ chuyến cũ sang chuyến mới hoặc giữa nhiều chuyến trong cùng snapshot, phải giải phóng phân công cũ của toàn bộ batch trước, rồi áp dụng phân công mới theo snapshot để tránh thứ tự xử lý từng dòng làm sai kết quả cuối.
- Không được dùng bất kỳ quy tắc nội bộ TMS nào về trùng xe, trùng lái, chồng giờ, thời gian nghỉ, tuyến, chiều, giới hạn chuyến, chuyến đã qua giờ, chuyến hủy/tăng cường, định mức hoặc trạng thái điều hành để chặn, từ chối, trì hoãn, tự đổi hoặc ghi đè dữ liệu lịch/phân công hợp lệ do Vexere cung cấp. Không tự gỡ phân công nguồn Vexere để ưu tiên quy tắc điều hành TMS.
- Khi dữ liệu Vexere thực sự cho thấy cùng một xe/lái xuất hiện ở nhiều chuyến chồng giờ, vẫn phải ghi đúng dữ liệu nguồn; chỉ phát cảnh báo/audit để con người xử lý, không biến cảnh báo thành lỗi ghi dữ liệu hoặc rollback batch.
- TMS chỉ được từ chối dữ liệu khi không xác minh được snapshot/tenant/định danh, sai định dạng hoặc vi phạm ranh giới bảo mật/cách ly dữ liệu. Các kiểm tra này không được dùng làm cớ để áp đặt quy tắc điều hành riêng lên Vexere.
- Bảo toàn vé, ghế, hành khách, thanh toán, công nợ, phiếu gửi, ledger và lịch sử. Nếu thay đổi lịch/xe từ Vexere xung đột cấu trúc dữ liệu vé hiện hữu, phải giữ nguyên dữ liệu vé và báo cáo tình trạng không tương thích riêng; không được âm thầm áp quy tắc TMS để bỏ lịch Vexere hoặc phá vé/giao dịch.

**Tiêu chí nghiệm thu tối cao:** Với cùng một snapshot Vexere hợp lệ, trạng thái cuối của TMS về chuyến, giờ, xe, lái, phụ xe, hủy/mở lại và chuyến tăng cường phải khớp Vexere; không phụ thuộc thứ tự dòng, dữ liệu phân công cũ hoặc quy tắc điều hành TMS. Chạy lặp snapshot phải idempotent.

1. Khi nhận snapshot Vexere hợp lệ, TMS phải cập nhật lịch theo nguồn: ngày, tuyến/chiều, giờ khởi hành/kết thúc, xe, toàn bộ lái xe, phụ xe (nếu nguồn có), chuyến mới/tăng cường, chuyến đổi giờ/qua giờ, trạng thái hủy/mở lại. Vexere là nguồn quyết định cuối cùng; TMS không được áp đặt bất kỳ quy tắc điều hành nội bộ nào để từ chối, trì hoãn, giữ dữ liệu cũ hoặc ghi đè dữ liệu Vexere.
2. Với mọi chuyến được xác định thuộc snapshot, trước khi ghi phải gỡ toàn bộ phân công xe/lái/phụ xe cũ của chính chuyến đó; sau đó áp dụng đúng các giá trị nguồn Vexere, kể cả giá trị trống (NULL). Không dùng COALESCE để giữ lại phân công TMS cũ khi Vexere không còn phân công. Không gỡ phân công chuyến khác để che xung đột; ghi cảnh báo riêng và giữ nguyên dữ liệu nguồn.
3. Chuyến mới/tăng cường phải được tạo theo giờ và phân công Vexere, kể cả khi nguồn chưa xếp đủ xe/lái. Chuyến đổi giờ hoặc qua giờ phải cập nhật đúng chuyến khi có khóa định danh; chuyến hủy/mở lại phải cập nhật trạng thái theo nguồn kể cả chuyến đã qua giờ, đã xuất bến hoặc đang có vé/phiếu gửi. Hủy/mở lại chỉ đổi trạng thái chuyến và phân công; không xóa bản ghi.
4. Khi Vexere đổi giờ, đổi xe/lái hoặc hủy/mở lại chuyến đã có vé/phiếu gửi/đã xuất bến, vẫn phải áp dụng lịch và phân công nguồn trong khi **giữ nguyên tuyệt đối** vé, ghế, hành khách, thông tin liên hệ, thanh toán, công nợ, phiếu gửi, ledger, webhook/payment references và lịch sử xuất bến. Không xóa/hủy vé, đổi chủ vé, đổi ghế, hoàn tiền, sửa giao dịch hoặc xóa lịch sử để ép lịch khớp.
5. Không ghép chuyến chỉ theo giờ gần nhất. Ưu tiên khóa định danh ổn định từ Vexere; nếu không có, chỉ ghép bằng bộ khóa nghiệp vụ xác định duy nhất. Nếu danh tính thực sự mơ hồ, chỉ BLOCKED dòng mơ hồ vì không thể xác định bản ghi đích — không được biến thành lý do áp quy tắc điều hành TMS lên các dòng đã xác định.
6. Xung đột xe/lái/khung giờ/sơ đồ ghế chỉ là cảnh báo vận hành, không phải điều kiện từ chối đồng bộ. Nếu xe nguồn có sơ đồ ghế không khớp vé hiện hữu, vẫn cập nhật vehicle_id theo Vexere, giữ nguyên seat_inventory và sơ đồ ghế gắn với vé hiện hữu, ghi cảnh báo seat_layout; tuyệt đối không tự đổi nhãn ghế.
7. Chỉ được từ chối dữ liệu sai định dạng, snapshot không xác minh được/ngày không khớp, tenant sai, khóa định danh không xác định duy nhất hoặc tham chiếu xe/lái không thể ánh xạ chính xác. Đây là bảo vệ tính toàn vẹn dữ liệu, không phải quy tắc điều hành TMS.
8. **Cô lập lỗi theo chuyến:** lỗi ghi xe/lái hoặc sơ đồ của một chuyến phải trả kết quả lỗi riêng, giữ nguyên dữ liệu phân công cũ của chuyến đó và tiếp tục áp dụng mọi chuyến hợp lệ khác. Chỉ lỗi toàn snapshot như sai cấu trúc, tenant, ngày hoặc định danh không thể xác minh mới được rollback toàn bộ ngày. Kết quả RPC phải nêu rõ partial_success và từng trip_id. Không ghi lịch sử giả cho bước giải phóng phân công tạm thời của batch; chỉ ghi lịch sử thay đổi sau khi dòng đó áp dụng thành công.
9. Đồng bộ phải nằm trong một transaction theo ngày/tenant, idempotent khi chạy lại cùng snapshot; transaction commit các chuyến hợp lệ cùng trạng thái giữ nguyên của chuyến lỗi. Tenant isolation bắt buộc. Không để một nhà xe tác động dữ liệu nhà xe khác. RPC backend phải tự xác minh một ngày dịch vụ duy nhất, tenant, route_id/direction của từng trip_id và trạng thái reopen/cancel; không chỉ dựa vào preflight giao diện. Vexere chỉ ánh xạ danh mục tuyến/xe/lái hiện có, không tự tạo master data. `p_scope` của Vexere là danh sách tuyến nguồn để kiểm tra phạm vi; tuyệt đối không dùng nó để gỡ xe/lái của chuyến khác ngoài snapshot.
10. Kiểm thử bắt buộc: đổi giờ chuyến có vé; đổi xe/lái chuyến có vé; hủy chuyến có vé; mở lại chuyến có vé; chuyến đã xuất bến; phiếu gửi; vé đã thanh toán; chạy lặp snapshot; snapshot thiếu/nhầm ID; xung đột phân công; rollback; tenant isolation. Xác minh sau ghi cả lịch và toàn bộ số lượng/ID/trạng thái vé, ghế, giao dịch, phiếu gửi không đổi.
11. **KHÓA PHẠM VI:** đánh dấu các file, RPC, migration, trigger, test, extension và tài liệu thuộc luồng Vexere là PROTECTED / OWNER-LOCKED. Worker/AI không được refactor, đổi logic, đổi schema/API, tối ưu, đổi tên, xóa hoặc chỉnh sửa phần này trong nhiệm vụ khác. Chỉ được thay đổi khi Chủ đầu tư trực tiếp yêu cầu rõ ràng sửa chính luồng Vexere. Mọi diff ngoài phạm vi được BLOCKED; không tự động mở khóa vì dependency hoặc yêu cầu tổng quát.
12. Không được coi việc thêm tài liệu hoặc đổi giao diện là hoàn tất. Chỉ chuyển trạng thái khóa vận hành sang FROZEN / PASS sau khi code, migration, test và kiểm chứng runtime đều đạt; cho đến lúc đó ghi PROTECTED / IMPLEMENTATION-IN-PROGRESS, không tuyên bố đã hoàn tất.

**Danh mục vùng được bảo vệ tối thiểu:** web/src/components/ScheduleImport.tsx, web/src/lib/scheduleImport.ts, web/src/lib/tabImport.ts, web/src/lib/tabBridge.ts, extension/vexere-tab-reader/**, mọi RPC/migration/trigger chứa Vexere, sync_vexere_day, import_schedule_atomic_auto, các test Vexere và tài liệu quy trình Vexere. Khi phát hiện thêm file phụ thuộc trực tiếp, phải bổ sung vào danh mục trước khi sửa.
## 1. Cách làm việc với chủ đầu tư

- Trao đổi bằng tiếng Việt, ngắn gọn, không báo cáo dài. Khi được giao sửa, ưu tiên bắt tay làm ngay; không hỏi lại những điều đã rõ.
- **Làm trực tiếp trên nhánh `main`:** khi chủ đầu tư ra lệnh sửa hoặc bổ sung chức năng, thực hiện thay đổi trực tiếp trên `main`, commit và push lên GitHub ngay sau khi hoàn thành phần sửa. Không tự tạo branch/PR, không chờ chủ đầu tư duyệt merge, không chuyển việc sang vòng PR nếu chủ đầu tư không yêu cầu.
- **Ưu tiên vòng phản hồi thực tế nhanh:** mục tiêu là để chủ đầu tư kiểm tra ngay trên bản được triển khai từ `main` (theo pipeline hiện có). Không giữ code chỉ vì chưa chạy lại toàn bộ bộ test hoặc vì các kiểm tra không liên quan. Không tự ý trì hoãn việc push để chạy đi chạy lại cùng một bộ test.
- **Kiểm tra đúng phạm vi:** trước khi push, thực hiện kiểm tra nhanh, trực tiếp liên quan đến phần vừa sửa (ví dụ typecheck/build hoặc test mục tiêu nếu phù hợp). Sau khi push, theo dõi kết quả deploy/checks hiện có. Nếu chủ đầu tư phát hiện lỗi, sửa đúng lỗi đó, push bản sửa tiếp theo để chủ đầu tư kiểm tra lại; không bắt đầu lại từ đầu và không chạy lại toàn bộ test suite nếu không có lý do kỹ thuật cụ thể.
- **Không lặp vòng kiểm thử hình thức:** không yêu cầu nhiều AI/agent review lại cùng một nội dung, không chạy lại test đã PASS trên cùng commit, không làm lại chức năng đã hoàn thành. Chỉ chạy lại kiểm tra bị ảnh hưởng khi có thay đổi mới hoặc lỗi có bằng chứng.
- **Báo cáo trung thực, ngắn gọn:** nêu commit, trạng thái push/deploy và lỗi còn tồn tại. Phân biệt rõ đã push, đã deploy, đã kiểm tra và chưa kiểm tra; tuyệt đối không tuyên bố thành công khi chưa có bằng chứng.
- **Giới hạn an toàn bắt buộc:** chủ động sửa lỗi bảo mật dữ liệu, RLS/RBAC, xác thực, phân quyền và cách ly tenant như các lỗi kỹ thuật bình thường; được phép sửa đồng bộ nhiều file, schema, policy, RPC và API contract nếu đó là phần trực tiếp cần thiết để khắc phục cùng nguyên nhân gốc. Không dừng chỉ vì phạm vi liên quan bảo mật rộng hoặc từ 3 file trở lên. Trước khi sửa phải nêu root cause, phạm vi và phương án; bổ sung kiểm thử truy cập chéo tenant và hồi quy. Vẫn không tự ý chạy migration trên Production, xóa/sửa dữ liệu Production, làm lộ/đưa secret vào code, hoặc thực hiện thao tác phá hủy/không thể hoàn tác; các thao tác đó phải có phương án an toàn và chủ đầu tư xác nhận khi cần.
- Không tự ý mở rộng phạm vi ngoài yêu cầu. Nếu phát hiện vấn đề liên quan trực tiếp khiến bản sửa không thể hoạt động an toàn, xử lý phần tối thiểu cần thiết; việc ngoài phạm vi thì báo ngắn gọn để chủ đầu tư quyết định.
- Suy nghĩ như chuyên gia nghiệp vụ vận tải Việt Nam; chủ động phát hiện và nêu rủi ro thực tế, nhưng không biến việc góp ý thành lý do trì hoãn các sửa đổi thông thường.

## 2. Công nghệ đã chốt

- TypeScript cho mọi phần.
- Giao diện: React + Vite trong `web/`, đăng lên Cloudflare Pages.
- Dữ liệu: Supabase (PostgreSQL, Auth, Storage, Realtime). **Không có máy chủ NestJS.**
- Logic ghế / tiền / phân quyền: hàm PostgreSQL (RPC) trong `supabase/migrations/`.
- Webhook và tích hợp ngoài: Supabase Edge Functions trong `supabase/functions/`.
- Việc định kỳ (nhả ghế hết hạn, sao lưu): `pg_cron`.
- Bản chạy thật: Supabase Free (Singapore). Bản thử + sao lưu đêm: Neon Free (Singapore).

## 3. Hạ tầng chỉ đổi bằng cấu hình

- Không viết cứng địa chỉ máy chủ, khóa, tên miền, tên nhà xe, tên tuyến, giá… trong code.
- Giao diện đọc cấu hình từ biến môi trường `VITE_*` (xem `web/.env.example`), qua một chỗ duy nhất `web/src/config.ts`.
- Chỉ dùng tính năng có ở cả Supabase Cloud lẫn Supabase tự cài, để có thể chuyển sang VPS mà không sửa code.
- Cấu trúc database chỉ thay đổi bằng migration trong `supabase/migrations/`, chạy lại được trên máy mới.
- Khóa bí mật (`service_role`, mật khẩu DB, chuỗi kết nối Neon) **không bao giờ** nằm trong kho code hay trình duyệt. Chỉ đặt trong secret của GitHub / Supabase / Cloudflare.

## 4. Đa nhà xe (multi-tenant) – không được vi phạm

- Mọi bảng nghiệp vụ có `tenant_id uuid not null`; mọi index bắt đầu bằng `tenant_id`.
- Khóa ngoại giữa bảng nghiệp vụ là khóa kép `(tenant_id, x_id)`.
- Bật `ENABLE ROW LEVEL SECURITY` trên mọi bảng tenant (không dùng FORCE: hàm SECURITY DEFINER của chủ bảng cần đọc/ghi để kiểm tra quyền; app không bao giờ kết nối bằng chủ bảng). Policy xác định nhà xe từ phiên đăng nhập (`auth.uid()` → `app.current_tenant_id()`), không bao giờ từ tham số client.
- Bảng mới không tự mở cho API; cấp quyền tường minh cho `authenticated` **và** `service_role` (project thật tắt tự cấp quyền; không dựa vào quyền mặc định của Supabase local).
- Trình duyệt **không được** INSERT/UPDATE/DELETE trực tiếp bảng ghế và bảng tiền; chỉ qua hàm RPC có kiểm tra quyền.
- Hàm mới trong schema public: `revoke execute ... from public, anon, authenticated` rồi GRANT tường minh. Hàm nội bộ đặt tên `svc_*`, chỉ GRANT cho `service_role`.
- Truy cập sai tenant phải trả "không tìm thấy". Mỗi module mới phải có kiểm thử truy cập chéo tenant.
- Super Admin chỉ tạo nhà xe mới (và Chủ nhà xe khi nhà xe chưa có Chủ); không can thiệp, không xem dữ liệu bên trong nhà xe (Luật BVDLCN 91/2025: nền tảng là bên xử lý dữ liệu).
- Người dùng luôn xem được dữ liệu của chính mình, không xem được của người khác.

## 5. Ghế và tiền

- Một kho ghế duy nhất (`seat_inventory`) cho mọi kênh; giữ ghế bằng UPDATE có điều kiện trong transaction; ràng buộc EXCLUDE chống chồng chặng.
- Bán vé theo chặng: bật. Giữ ghế: quầy 5 phút, online/QR 15 phút (cấu hình được).
- Ghế dành cho Vexere tự nhả cho quầy trước giờ chạy (mặc định 2 tiếng, cấu hình được).
- Mọi API ghi có `Idempotency-Key`; webhook thanh toán chống lặp bằng UNIQUE event id.
- Tiền ghi bằng sổ cái kép, chỉ INSERT; sai thì bút toán đảo. Không sửa / xóa giao dịch tài chính.
- Không gộp tiền vé (doanh thu nhà xe) với hoa hồng / phí nền tảng.

## 6. Nghiệp vụ vận tải

- Chuyến hợp lệ chỉ khi đủ: giờ chạy + xe + lái xe.
- Vận tải hợp đồng là phân hệ riêng: không bán vé lẻ, không thu tiền theo từng khách.
- Không tự động xóa dữ liệu điều hành (giờ trống…) của tuyến khác.
- Tính năng giấy tờ cũ phải có nút ẩn/hiện giấy tờ cũ.
- Thông báo trong app tự ẩn sau khi đã báo.
- Điểm pháp lý chưa chắc chắn ghi rõ "cần xác minh"; không khẳng định tuân thủ khi chưa có căn cứ.

## 7. Chất lượng

- Mỗi thay đổi: chọn kiểm tra theo phạm vi và mức rủi ro; `npm run check` trong `web/` (typecheck + build) là kiểm tra nhanh mặc định cho thay đổi frontend. CI không mặc định chạy lại toàn bộ ở mọi lần sửa PR; áp dụng đầy đủ **CI Selective Execution** tại mục 12. Riêng push/merge vào `main`, release/tag và ứng viên triển khai Production phải chạy đầy đủ các job thuộc module/dependency được classifier xác định; không ép chạy module không liên quan. Shared/unknown vẫn phải đi qua gate tương ứng theo mục 12.
- Không có nút bấm giả, không dùng dữ liệu demo thay nghiệp vụ thật.
- Giao diện ưu tiên dễ dùng cho nhân viên, chạy tốt trên điện thoại.


## 7A. CÔ LẬP TUYỆT ĐỐI SUPER ADMIN VÀ TMS (BẮT BUỘC)

**Nguyên tắc kiến trúc:** Super Admin và TMS nhà xe là HAI ỨNG DỤNG ĐỘC LẬP. Chỉ lớp Database/Supabase được dùng chung. Không được đồng nhất mã nguồn ứng dụng, giao diện, phiên đăng nhập, chức năng, build, runtime, E2E, CI/CD hoặc trạng thái nghiệm thu của hai ứng dụng.

1. **Phân định phạm vi**
   - **Super Admin:** ứng dụng quản trị nền tảng, gồm quản lý doanh nghiệp/tenant, tài khoản và cấu hình cấp nền tảng.
   - **TMS:** ứng dụng nghiệp vụ của từng nhà xe/tenant, gồm điều hành, chi nhánh, phòng vé, camera, QR, nhân sự, phân quyền và các nghiệp vụ vận tải.
   - Một chức năng chỉ thuộc ứng dụng nào thì test, log lỗi, issue và báo cáo nghiệm thu của chức năng đó phải gắn với đúng ứng dụng ấy. Ví dụ nút “Quản lý doanh nghiệp” là chức năng Super Admin; thiếu nút này không phải lỗi TMS.

2. **Build, test và trạng thái độc lập**
   - Tạo/duy trì hai nhóm kiểm tra độc lập: `super-admin` và `tms-tenant`; dùng đúng entrypoint, URL/project, cấu hình, tài khoản/role và dữ liệu kiểm thử của từng ứng dụng.
   - Build Super Admin thất bại chỉ đánh dấu Super Admin thất bại; build TMS thất bại chỉ đánh dấu TMS thất bại.
   - E2E của Super Admin không được chạy trong ngữ cảnh TMS và ngược lại. Test phải xác nhận đúng app URL, đúng trạng thái đăng nhập và đúng role trước khi kiểm tra chức năng.
   - Không dùng một test, assertion, selector hoặc điều kiện giao diện chỉ tồn tại ở ứng dụng này làm tiêu chí đánh trượt ứng dụng kia. Test sai app/context phải được phân loại là lỗi cấu hình/kịch bản kiểm thử, không quy kết thành lỗi ứng dụng còn lại.
   - Báo cáo CI và nghiệm thu phải có kết quả riêng cho từng ứng dụng: PASS / FAIL / NOT RUN, kèm job và bằng chứng. Không gộp thành một trạng thái “toàn hệ thống FAIL” nếu chỉ một ứng dụng thất bại. Nếu có aggregate gate phục vụ branch protection, gate phải giữ được kết quả từng ứng dụng và chỉ phản ánh thất bại chung khi có lỗi thực sự thuộc phạm vi chung hoặc chính sách phát hành đã định nghĩa rõ; tuyệt đối không gán lỗi của app A thành lỗi của app B.

3. **Database là lớp dùng chung duy nhất**
   - Migration, schema, RPC, Auth, RLS, policy, trigger và dữ liệu nền dùng chung được kiểm thử như một lớp tích hợp riêng, không nhập nhằng với kiểm thử giao diện/runtime của từng app.
   - Khi phát hiện lỗi database hoặc hợp đồng tích hợp dùng chung, phải xác định bằng bằng chứng ứng dụng nào bị ảnh hưởng. Chỉ đánh dấu app thực sự bị ảnh hưởng; nếu cả hai bị ảnh hưởng thì ghi rõ bằng chứng riêng cho từng app.
   - Việc một ứng dụng không kết nối được database không tự động chứng minh ứng dụng còn lại cũng lỗi. Ngược lại, database test PASS cũng không chứng minh build/UI/runtime của cả hai app PASS.
   - Không chia sẻ session, quyền truy cập tenant, dữ liệu vận hành hoặc lịch sử AI giữa hai app ngoài các hợp đồng tích hợp đã được thiết kế và phân quyền rõ ràng.

4. **Quy tắc phân loại lỗi và báo cáo**
   - Lỗi giao diện, route, đăng nhập, bundle/build, cấu hình deploy, runtime hoặc E2E chỉ được ghi vào ứng dụng sở hữu thành phần đó.
   - Lỗi database/shared contract được ghi vào nhóm **Shared Database/Integration**; sau đó đánh giá tác động riêng lên Super Admin và TMS, không suy diễn tác động.
   - Mọi báo cáo PR/CI phải ghi rõ: ứng dụng/phạm vi, commit, URL/project, job, kết quả và bằng chứng. Khi test nhầm app, sửa test hoặc cấu hình test; không sửa ứng dụng không liên quan để làm xanh CI.
   - Không dùng kết quả Preview/Production của app này làm bằng chứng deploy hoặc nghiệm thu app kia.

5. **Ma trận kết luận bắt buộc**
   - Super Admin FAIL, TMS PASS/NOT AFFECTED → chỉ Super Admin lỗi; TMS giữ nguyên kết quả độc lập.
   - TMS FAIL, Super Admin PASS/NOT AFFECTED → chỉ TMS lỗi; Super Admin giữ nguyên kết quả độc lập.
   - Shared Database/Integration FAIL → ghi lỗi ở lớp dùng chung và xác minh tác động từng app bằng test/bằng chứng riêng; không tự động đánh FAIL cả hai.
   - Cả hai app FAIL → phải có nguyên nhân/bằng chứng độc lập hoặc bằng chứng shared layer ảnh hưởng thực tế đến từng app.
   - Test sai app, sai URL, sai tài khoản hoặc sai role → TEST INVALID / MISCONFIGURED, không được tính là lỗi của app bị kiểm tra nhầm.

**Quy tắc ưu tiên:** mục này áp dụng cho mọi PR, CI workflow, E2E, build, deploy, theo dõi lỗi và nghiệm thu. Không được viện lý do “dùng chung database” để gộp hai ứng dụng hoặc truyền trạng thái lỗi từ ứng dụng này sang ứng dụng kia.


## 7B. MÔ HÌNH NỀN TẢNG TMS VÀ QUẢN LÝ TÊN MIỀN TENANT (BẮT BUỘC)

**Mô hình tổng thể:** TMS là một hệ sinh thái/nền tảng đa nhà xe. Super Admin là ứng dụng quản trị trung tâm của nền tảng; mỗi nhà xe là một tenant vận hành ứng dụng TMS trên tên miền riêng. Super Admin không phải là một tenant và không phải ứng dụng nghiệp vụ của nhà xe.

1. **Tên miền và vai trò**
   - **Super Admin:** tên miền quản trị trung tâm hiện tại là `tmsadmin.pages.dev`. Đây là nơi quản lý vòng đời tenant và danh mục tên miền được gán cho từng nhà xe.
   - **Ứng dụng nhà xe:** mỗi tenant có tên miền riêng, ví dụ Tường Gia Thịnh Phát dùng `thinhphat.pages.dev`. Tên miền này mở ứng dụng TMS trong phạm vi tenant tương ứng.
   - Các tên miền `*.pages.dev` là ví dụ triển khai hiện tại; kiến trúc phải cho phép gắn tên miền riêng/custom domain cho từng nhà xe khi được cấu hình.
   - Không coi `tmsadmin.pages.dev` và `thinhphat.pages.dev` là hai tên miền của cùng một ứng dụng. Chúng là hai ứng dụng/phạm vi sử dụng khác nhau trong cùng hệ sinh thái TMS.

2. **Trách nhiệm của Super Admin**
   - Tạo, cập nhật trạng thái, khóa/mở tenant; quản lý thông tin nền tảng và gán, thay đổi hoặc thu hồi tên miền của tenant theo quy trình được phân quyền.
   - Bảo đảm mỗi hostname đang hoạt động được ánh xạ duy nhất tới đúng một tenant; phát hiện và từ chối hostname chưa đăng ký, trùng lặp, bị thu hồi hoặc tenant không hoạt động.
   - Quản lý cấu hình cấp nền tảng, gói dịch vụ và trạng thái thuê bao theo các quyền đã thiết kế.
   - Chỉ quản lý metadata và trạng thái kỹ thuật cần thiết để vận hành nền tảng. Không dùng quyền Super Admin để đọc, sửa, xuất hoặc khôi phục dữ liệu nghiệp vụ bên trong tenant.

3. **Trách nhiệm của ứng dụng nhà xe**
   - Khi người dùng truy cập tên miền của nhà xe, ứng dụng phải xác định tenant từ ánh xạ hostname đã được xác minh ở phía server/backend; không tin tenant_id, tenant code hoặc hostname do client tự gửi như bằng chứng phân quyền.
   - Chủ nhà xe có quyền quản trị toàn bộ tenant của mình, bao gồm các chi nhánh, phòng vé, nhân sự, cấu hình, nghiệp vụ và báo cáo theo RBAC/RLS. Nhân viên chỉ được truy cập phạm vi được phân quyền.
   - Dữ liệu nghiệp vụ, tài khoản, quyền, cấu hình riêng và ngữ cảnh AI của các tenant phải được cô lập. Không tenant nào được truy cập tenant khác bằng cách đổi URL, hostname, tham số, token hoặc request.
   - Tên miền chỉ là điểm định tuyến, không phải ranh giới bảo mật. Mọi truy vấn và thao tác vẫn phải xác thực danh tính, tenant context và quyền ở backend/database.

4. **Hạ tầng dùng chung và tính độc lập**
   - Các ứng dụng thuộc hệ sinh thái có thể dùng chung nền tảng/mã nguồn TMS và hạ tầng Supabase theo kiến trúc đã triển khai; điều đó không làm chúng trở thành cùng một ứng dụng hoặc cùng một phạm vi quyền.
   - Super Admin và ứng dụng tenant phải giữ cấu hình, entrypoint, xác thực/phiên, quyền, build, deploy, runtime, kiểm thử và trạng thái nghiệm thu độc lập theo mục 7A.
   - Supabase/database là lớp hạ tầng dữ liệu dùng chung; dữ liệu tenant phải được phân vùng và bảo vệ bằng tenant context, RLS/RBAC và kiểm thử truy cập chéo tenant. Super Admin chỉ truy cập các bảng/metadata nền tảng được cấp quyền rõ ràng.
   - Không tạo bản sao/fork mã nguồn riêng cho từng nhà xe chỉ vì mỗi nhà xe có tên miền riêng, trừ khi có quyết định kiến trúc được phê duyệt. Việc định tuyến hostname phải chọn đúng tenant mà không trộn bundle, cấu hình hoặc dữ liệu của tenant khác.

5. **Kiểm thử bắt buộc khi thay đổi quản lý tên miền/tenant**
   - Hostname hợp lệ của tenant A định tuyến đúng tenant A; hostname tenant B định tuyến đúng tenant B.
   - Hostname chưa đăng ký, trùng, đã thu hồi hoặc tenant bị khóa phải bị từ chối an toàn.
   - Giả mạo tenant_id/tenant code/hostname từ client không thể chuyển quyền truy cập sang tenant khác.
   - Thay đổi hoặc thu hồi domain trong Super Admin không được làm lộ dữ liệu, chiếm phiên hoặc chuyển nhầm người dùng giữa tenant.
   - Kiểm thử riêng chức năng quản lý domain trong Super Admin và luồng truy cập domain/tenant trong ứng dụng TMS; báo cáo kết quả theo đúng ứng dụng và lớp tích hợp bị ảnh hưởng.

**Quy tắc ưu tiên:** Super Admin quản lý nền tảng và việc gán tên miền cho các nhà xe; mỗi nhà xe vận hành trên tên miền riêng trong cùng hệ sinh thái TMS. Quản lý tên miền không trao cho Super Admin quyền truy cập dữ liệu nghiệp vụ tenant và không thay thế các cơ chế bảo mật ở backend/database.

## 8. Cấp số văn bản (không trùng số, dùng lại số trống)

Áp dụng cho mọi loại văn bản trong mod Văn bản: mẫu có sẵn, mục "TỰ SOẠN TỪ FILE WORD / AI", và mọi loại thêm sau này.

- **Số văn bản** có dạng `NNN/năm/MÃ-TGTP` (mã: QĐ, CV, TB, QDTV, HDBX, KH, GX, NQ…). Bộ đếm theo nhà xe × mã × năm.
- **Lấy số nhỏ nhất còn trống** trong dãy, không tăng dần từ số lớn nhất. Ví dụ đang có 001, 003: văn bản mới lấy 002; nếu không có lỗ trống thì mới tăng lên 004.
- **Số của văn bản đã xóa được cấp lại.** Văn bản hiệu lực không bao giờ trùng số: ràng buộc duy nhất chỉ áp dụng cho trạng thái `hieu_luc`.
- **Chỉ hàm `public.save_official_doc` cấp số**, qua `app.next_free_doc_seq` (khóa advisory theo nhà xe × mã × năm, trong cùng giao dịch, nên hai người cấp cùng lúc không bị trùng).
  - Không tính số ở trình duyệt, không dùng `max + 1` ở giao diện.
  - Không dùng `app.next_doc_no` cho văn bản (hàm này chỉ dành cho hợp đồng).
- **Sửa văn bản không đổi số và mã.** Không đổi năm: ngày ký khác năm phải xóa rồi soạn mới.
- **Xóa hẳn** (`delete_official_doc`) là cách duy nhất bỏ văn bản. Dòng bị xóa, số trống ngay và được cấp lại. Không có trạng thái "đã hủy" (chủ đầu tư chọn xóa hẳn, 2026-12-04).
- **Hợp đồng lao động (HDLD, HDTX)** dùng bộ đếm tăng dần `app.next_doc_no`, không tái sử dụng số. Đây là ngoại lệ đã ghi trong migration `20261203100000`; đổi cách này cần chủ đầu tư duyệt.
- **Quy định khi thêm loại văn bản hoặc mẫu mới vào mod Văn bản:**
  1. Thêm mã vào `v_code` của `save_official_doc`, vào ràng buộc `official_docs_code_check`; thêm mẫu vào `official_docs_template_check`. Làm bằng migration mới trong `supabase/migrations/`.
  2. Mọi đường lưu đi qua `save_official_doc`. Không `INSERT` trực tiếp vào `official_docs`.
  3. Không tự chế cách đánh số riêng.
  4. Có kiểm thử pgTAP cho: cấp số, xóa ở giữa rồi cấp lại, xóa ở giữa rồi cấp lại (mẫu: `supabase/tests/database/63_xoa_van_ban.test.sql`).
- **AI (`doc-writer`) không tự cấp số và không tự lưu.** Người soạn xem lại rồi mới lưu.
- **Migration không đổi số đã cấp** của văn bản hiện có.

## 9. Số liệu (áp dụng toàn app)

1. Cấm tự nhẩm, ước lượng hay bịa số. Mọi tổng, đếm, thống kê, phần trăm, chênh lệch phải tính từ dữ liệu nguồn bằng hàm code rõ ràng (`web/src/lib/figures.ts`: `toNumber`, `sumBy`, `reconcile`, `formatVnd`).
2. Tách hai lớp: lớp tính toán trả con số và chi tiết; giao diện và câu chữ chỉ đọc giá trị đã tính, không viết thêm con số hay tự tính lại.
3. Mọi luồng lọc, gộp, thêm, sửa, xóa, tổng hợp phải đối chiếu được: đầu vào = đã xử lý + bỏ qua; đầu ra = đã xử lý. Không khớp hoặc thiếu trường bắt buộc thì báo rõ, không hiện số mập mờ.
4. Chuẩn hóa số trước khi cộng, trừ, so sánh. Điều kiện lọc (ngày, trạng thái, tuyến, vai trò, mã) viết một lần và dùng chung giữa các màn hình.
5. Kiểm thử đơn vị cho hàm tính toán chạy bằng `npm run test:unit`. Thay đổi cách tính phải có ca kiểm thử đi kèm.

## 12. CI SELECTIVE EXECUTION – Tối ưu CI nhưng không giảm an toàn (bắt buộc)

**Mục tiêu:** rút ngắn thời gian phản hồi bằng cách chỉ chạy lại các job thực sự bị ảnh hưởng, nhưng không bỏ required checks, kiểm tra bảo mật hoặc cổng phát hành.

### 12.1. Bảo vệ required checks và ci-gate
- Tuyệt đối không làm yếu branch protection/ruleset, xóa required checks hoặc đổi điều kiện bảo vệ chỉ để né job chậm/lỗi.
- Khi workflow có lọc job theo đường dẫn/phạm vi và có job con có thể `skipped`, phải có job tổng hợp cuối cùng (ví dụ `ci-gate`) chạy với `if: always()`, phụ thuộc vào các job liên quan và đánh giá kết quả thực tế.
- Gate phải FAIL nếu bất kỳ job bắt buộc/đã được chọn nào có kết quả `failure` hoặc `cancelled`; chỉ chấp nhận `skipped` khi bộ lọc phạm vi đã xác định rõ job đó không liên quan và chính sách cho phép bỏ qua. Không coi `skipped` là PASS mặc định.
- Nếu workflow hiện tại chưa có cơ chế gate phù hợp, không tự ý bật lọc khiến required check biến mất hoặc bị pending. Trước hết phải thiết kế gate tương thích với trạng thái required checks hiện hành; không tự đoán tên job hoặc thay đổi branch protection.
- Ưu tiên một workflow duy nhất dùng `dorny/paths-filter` hoặc cơ chế `git diff` tương đương để phân loại phạm vi; tránh nhiều workflow `on.pull_request.paths` độc lập làm trạng thái PR khó dự đoán. Chỉ triển khai khi phù hợp cấu trúc workflow hiện có.

### 12.2. Quyết định chạy lại
5. **Tiếp tục từ đúng điểm thất bại – quy tắc chung toàn hệ thống:** Khi bất kỳ pipeline/workflow/check/test/build/deploy gate nào thất bại hoặc bị gián đoạn, phải giữ nguyên trạng thái và bằng chứng của các bước trước đó đã PASS còn hợp lệ; xác định chính xác bước thất bại, truy nguyên nhân gốc và sửa đúng phạm vi của bước đó. Sau khi sửa, chạy lại bước thất bại trước; khi PASS, tiếp tục các bước downstream chưa chạy hoặc bị chặn bởi thất bại đó theo đúng thứ tự phụ thuộc. Không mặc định khởi chạy lại pipeline từ đầu.
6. **Không chạy lại bước PASS một cách máy móc:** Các bước PASS trước điểm lỗi được bảo toàn nếu commit, code, cấu hình, dữ liệu đầu vào, môi trường và dependency mà bước đó sử dụng không thay đổi. Không chạy lại chúng chỉ để tạo một lượt pipeline mới hoặc để làm đẹp lịch sử CI.
7. **Khi nào kết quả PASS mất hiệu lực:** Chỉ chạy lại một bước đã PASS khi có bằng chứng thay đổi mới tác động đến đầu vào/điều kiện thực thi của bước đó, gồm code/test/config/dependency dùng chung, migration/schema/seed, biến môi trường, artifact, runner/toolchain hoặc môi trường triển khai; hoặc khi có bằng chứng kết quả trước không đáng tin cậy/flaky. Phải nêu rõ thay đổi nào làm mất hiệu lực và chỉ chạy lại bước bị ảnh hưởng cùng downstream cần thiết.
8. **Phân biệt lỗi gốc với lỗi dây chuyền:** Job downstream bị skipped, blocked hoặc aggregate gate báo FAIL chỉ vì job upstream thất bại không được kết luận là lỗi độc lập của downstream. Sửa và xác nhận upstream trước, sau đó mới chạy downstream. Chỉ mở một nhánh sửa riêng nếu có log/bằng chứng chứng minh downstream có nguyên nhân độc lập.
9. **Áp dụng không ngoại lệ theo module/app:** Quy tắc tiếp tục từ điểm lỗi áp dụng cho mọi module TMS M01–M10, mọi module Super Admin SA01–SA11, Shared Database/Integration/CI và mọi pipeline. Vẫn phải giữ cô lập module/app, required checks và toàn bộ gate theo phạm vi thực sự bị ảnh hưởng tại main/release/Production theo mục 12. Không dùng quy tắc này để bỏ qua required check hoặc cổng phát hành bắt buộc; chỉ tránh chạy lại các bước PASS còn hợp lệ.
10. **Thứ tự thao tác bắt buộc:** (a) đọc log và xác định bước FAIL đầu tiên; (b) phân loại lỗi thật, lỗi hạ tầng/flaky, test sai ngữ cảnh hay lỗi downstream dây chuyền; (c) sửa nguyên nhân gốc; (d) rerun đúng bước lỗi; (e) nếu PASS, chạy tiếp chuỗi phụ thuộc; (f) lặp lại tại điểm lỗi mới nếu phát sinh. Ghi nhận job được kế thừa PASS, job chạy lại, lý do invalidation (nếu có) và bằng chứng kết quả. Không reset toàn bộ chỉ vì một bước thất bại.
1. **Chỉ lỗi hạ tầng/flaky, không có diff code/config/dependency:** chỉ rerun job thất bại hoặc bị gián đoạn; không rerun toàn pipeline.
2. **Có commit sửa code/test/config/dependency:** chạy lại mọi job có path filter khớp file thay đổi và mọi job phụ thuộc file dùng chung bị ảnh hưởng. Không rerun job không liên quan nếu không có dependency kỹ thuật.
3. **Push/merge vào `main`, release/tag hoặc kiểm tra ứng viên Production:** chạy đầy đủ pipeline theo ownership scope. Mỗi module được chạy thành job riêng; chỉ module thay đổi và dependency trực tiếp được chọn. Shared Database/Integration/CI có gate riêng. Shared Core hoặc unknown được phép mở rộng đến toàn bộ consumer/module bị ảnh hưởng. Không chạy lại module không liên quan; không bỏ security, RLS, Auth, tenant-isolation hay gate bắt buộc của scope được chọn.
4. Không chạy lại job đã PASS trên cùng commit nếu không có thay đổi đầu vào hoặc bằng chứng cho thấy kết quả không còn hợp lệ. Khi có commit mới, đánh giá theo diff của commit mới và dependency liên quan.

5. **Tiếp tục từ đúng điểm thất bại – quy tắc chung toàn hệ thống:** Khi bất kỳ pipeline/workflow/check/test/build/deploy gate nào thất bại hoặc bị gián đoạn, phải giữ nguyên trạng thái và bằng chứng của các bước trước đó đã PASS còn hợp lệ; xác định chính xác bước thất bại, truy nguyên nhân gốc và sửa đúng phạm vi của bước đó. Sau khi sửa, chạy lại bước thất bại trước; khi PASS, tiếp tục các bước downstream chưa chạy hoặc bị chặn bởi thất bại đó theo đúng thứ tự phụ thuộc. Không mặc định khởi chạy lại pipeline từ đầu.
6. **Không chạy lại bước PASS một cách máy móc:** Các bước PASS trước điểm lỗi được bảo toàn nếu commit, code, cấu hình, dữ liệu đầu vào, môi trường và dependency mà bước đó sử dụng không thay đổi. Không chạy lại chúng chỉ để tạo một lượt pipeline mới hoặc để làm đẹp lịch sử CI.
7. **Khi nào kết quả PASS mất hiệu lực:** Chỉ chạy lại một bước đã PASS khi có bằng chứng thay đổi mới tác động đến đầu vào/điều kiện thực thi của bước đó, gồm code/test/config/dependency dùng chung, migration/schema/seed, biến môi trường, artifact, runner/toolchain hoặc môi trường triển khai; hoặc khi có bằng chứng kết quả trước không đáng tin cậy/flaky. Phải nêu rõ thay đổi nào làm mất hiệu lực và chỉ chạy lại bước bị ảnh hưởng cùng downstream cần thiết.
8. **Phân biệt lỗi gốc với lỗi dây chuyền:** Job downstream bị skipped, blocked hoặc aggregate gate báo FAIL chỉ vì job upstream thất bại không được kết luận là lỗi độc lập của downstream. Sửa và xác nhận upstream trước, sau đó mới chạy downstream. Chỉ mở một nhánh sửa riêng nếu có log/bằng chứng chứng minh downstream có nguyên nhân độc lập.
9. **Áp dụng không ngoại lệ theo module/app:** Quy tắc tiếp tục từ điểm lỗi áp dụng cho mọi module TMS M01–M10, mọi module Super Admin SA01–SA11, Shared Database/Integration/CI và mọi pipeline. Vẫn phải giữ cô lập module/app, required checks và toàn bộ gate theo phạm vi thực sự bị ảnh hưởng tại main/release/Production theo mục 12. Không dùng quy tắc này để bỏ qua required check hoặc cổng phát hành bắt buộc; chỉ tránh chạy lại các bước PASS còn hợp lệ.
10. **Thứ tự thao tác bắt buộc:** (a) đọc log và xác định bước FAIL đầu tiên; (b) phân loại lỗi thật, lỗi hạ tầng/flaky, test sai ngữ cảnh hay lỗi downstream dây chuyền; (c) sửa nguyên nhân gốc; (d) rerun đúng bước lỗi; (e) nếu PASS, chạy tiếp chuỗi phụ thuộc; (f) lặp lại tại điểm lỗi mới nếu phát sinh. Ghi nhận job được kế thừa PASS, job chạy lại, lý do invalidation (nếu có) và bằng chứng kết quả. Không reset toàn bộ chỉ vì một bước thất bại.
### 12.3. Path filter phải đầy đủ
Mỗi job filter phải bao gồm thư mục riêng của job và mọi dependency dùng chung mà job tiêu thụ, tối thiểu xem xét:
- Code/package dùng chung: `shared/**`, `packages/**` và các thư mục shared thực tế của repo.
- Manifest/lockfile: `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `requirements.txt`, `go.mod` và manifest thực tế có liên quan.
- Container/hạ tầng/CI: `Dockerfile*`, `docker-compose*`, `.github/workflows/**`, `.gitlab-ci.yml` và script cấu hình/build/deploy được job sử dụng.
- Database: `supabase/migrations/**`, schema, seed, generated types và policy/test DB nếu service/job phụ thuộc chúng.
- Config, tsconfig, bundler, test setup, reusable workflow/action và file môi trường mẫu nếu chúng ảnh hưởng đến job.
Không thêm đường dẫn phỏng đoán cho repo: phải kiểm tra cấu trúc và dependency thực tế trước khi sửa filter. Nếu không chắc phạm vi ảnh hưởng, chọn chạy job rộng hơn thay vì bỏ sót.

### 12.4. GitHub Actions
- Ưu tiên một workflow có classifier output theo scope; job downstream dùng `needs` và điều kiện tường minh như `outputs.<scope> == 'true'`.
- Có `ci-gate` duy nhất làm required status check khi job con có thể `skipped`; gate phải đọc kết quả tất cả job liên quan và áp dụng allowlist skip rõ ràng.
- Không đặt path filter ở cấp workflow cho workflow đang là required check nếu việc bỏ qua workflow có thể để check pending. Giữ workflow/gate luôn được kích hoạt và lọc ở cấp job khi phù hợp.
- Giữ nguyên cache, secrets, permissions, matrix, runner và cấu trúc hiện có trừ khi thay đổi là cần thiết để sửa lỗi đúng nguyên nhân. Không tự phát minh job name, action SHA, runner hoặc secret.

### 12.5. GitLab CI
- Dùng `rules:changes` trên từng job và khai báo rõ cả đường dẫn riêng lẫn shared/config/dependency paths.
- Có rule override để chạy đầy đủ job trên default branch và release/tag theo cấu trúc biến thực tế của repo (ví dụ `$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH` hoặc tag).
- Không để rules khiến job bảo vệ bắt buộc biến mất khỏi pipeline phát hành.

### 12.6. Báo cáo CI
Sau mỗi lần thay đổi workflow/filter hoặc xử lý CI, báo cáo ngắn gọn:
- Job nào được chạy theo scope và vì sao.
- Shared/config/migration paths nào đã được bổ sung vào filter.
- Job nào được `skipped` và căn cứ cho phép skip.
- Kết quả gate và trạng thái từng job quan trọng: `success`, `failure`, `cancelled`, `skipped`, `in_progress`.
- Các gate đầy đủ theo scope còn giữ lại trên `main`/release/Production; ghi rõ module matrix nào chạy, shared gate nào chạy và lý do skip các scope không liên quan.
Không báo CI PASS khi gate chưa hoàn tất hoặc có job bắt buộc chưa đạt.

## 15. ROOT-CAUSE ONLY – Dọn lỗi dây chuyền (bắt buộc)

**Mục tiêu:** sửa đúng nguyên nhân gốc, không che triệu chứng, không tạo thêm lỗi ở tầng khác. Mục này bổ sung mục 14 ZERO-DRIFT EDITING; mục 12 tiếp tục quyết định mức kiểm thử theo rủi ro.

1. **Không chữa triệu chứng:** không thêm `try/catch` để nuốt lỗi, không dùng `any`, `@ts-ignore` hoặc giá trị mặc định giả như `|| ""`, `?? []` chỉ nhằm làm biến mất báo lỗi. Các cấu trúc này vẫn được phép khi có lý do nghiệp vụ/kỹ thuật rõ ràng, xử lý lỗi minh bạch và không che mất trạng thái sai. Phải truy nguyên dữ liệu hoặc luồng điều khiển gây lỗi và sửa tại nguồn.
2. **Ưu tiên tầng thấp nhất có lỗi:** kiểm tra theo thứ tự Database/Schema/RLS/API contract → Types/Interfaces/Hooks/Services/Utils dùng chung → UI/Components/Layout. Chỉ sửa tầng thấp nhất thực sự có nguyên nhân gây lỗi; xác minh tầng đó trước khi thay đổi tầng phụ thuộc. Không mặc định lỗi hiển thị là lỗi UI nếu nguyên nhân nằm ở dữ liệu hoặc hợp đồng API.
3. **Phân biệt lỗi độc lập và lần thử của cùng một lỗi:** trong một đợt nghiệm thu, được phép lập danh sách và gom xử lý nhiều lỗi độc lập thuộc cùng deliverable theo mục 18; mỗi lỗi phải có root cause, phạm vi và lịch sử thử riêng. Với cùng một lỗi gốc, không tạo nhiều bản vá nối tiếp hoặc thử lại cùng giả thuyết. Có thể sửa nhiều dòng/nhiều file nếu chúng trực tiếp cấu thành cùng một nguyên nhân gốc; không được tách giả tạo thành một file duy nhất rồi để luồng vẫn sai.
4. **Báo cáo đúng 3 ý trước khi sửa code:** (a) Nguyên nhân gốc: file/dòng hoặc vị trí và vì sao sai; (b) Phạm vi ảnh hưởng: caller/callee, hàm hoặc file liên quan trực tiếp; (c) Cách sửa ít chạm nhất: nội dung sẽ đổi và hành vi/hợp đồng sẽ giữ nguyên. Được phép sửa từ 3 file trở lên và thay đổi schema/API contract khi các thay đổi đó trực tiếp cần thiết để khắc phục lỗi bảo mật dữ liệu, RLS/RBAC, auth hoặc tenant isolation cùng nguyên nhân gốc. Không chạy migration Production hay thay đổi dữ liệu Production. Với thay đổi nhiều lớp, phải ghi rõ dependency, kiểm thử bảo mật và phương án rollback trước khi sửa.
5. **Zero Regression Check:** sau khi sửa, rà lại caller/callee trực tiếp, diff, kiểu dữ liệu và các luồng dùng chung bị ảnh hưởng. Chạy kiểm tra mục tiêu phù hợp; nhắc và thực hiện typecheck/build toàn cục khi môi trường cho phép để xác nhận lỗi tổng thể giảm hoặc không phát sinh lỗi mới ở file khác. Nếu không chạy được, nêu rõ lệnh nào chưa chạy và lý do; không được tuyên bố đã đạt.
6. **Không phá vỡ quy trình an toàn hiện hành:** quy tắc này không cho phép bỏ qua kiểm tra chuyên biệt về DB, RLS, auth, secrets, tiền/vé hoặc tenant isolation. Khi có lỗi bảo mật dữ liệu, thay đổi quyền/schema/API hoặc ảnh hưởng diện rộng, chủ động sửa nếu thuộc cùng nguyên nhân gốc và không đụng dữ liệu Production. Chỉ xin xác nhận trước thao tác phá hủy/không thể hoàn tác, chạy migration Production hoặc xử lý secret nhạy cảm. Giữ nguyên các kiểm thử chuyên biệt về DB, RLS, auth, secrets, tiền/vé và tenant isolation.

7. **Vòng tự sửa liên tục – không dừng máy móc sau 1–2 lần thử:**
   - Sau mỗi lần kiểm tra thất bại, tự thu thập log mới, trace, ảnh chụp, diff và trạng thái runtime; cập nhật giả thuyết nguyên nhân gốc.
   - Tiếp tục sửa và kiểm tra bằng hướng chẩn đoán mới; không yêu cầu chủ đầu tư duyệt các thay đổi code/test thông thường, kể cả khi cần sửa nhiều file hoặc lỗi thuộc RLS/RBAC/auth/tenant isolation.
   - Chỉ dừng vòng tự động khi cùng một fingerprint lỗi đã được thử 8 chu kỳ main liên tiếp mà vẫn tái diễn, hoặc khi cần thao tác phá hủy/không thể hoàn tác trên Production, thay đổi/làm lộ secret thật, hay thiếu credential bên ngoài. Khi dừng phải nêu đúng blocker và bằng chứng; không được bỏ qua kiểm tra hay nới lỏng bảo mật để tiếp tục.
   - Giới hạn này tính theo từng lỗi gốc, không cấm xử lý các lỗi độc lập khác trong cùng đợt nghiệm thu theo mục 18. Không tính việc đọc code, thu thập log, tái hiện lỗi hoặc xác minh một giả thuyết mới là một lần sửa nếu chưa thay đổi code.

9. **FAIL-FAST THEO CHUỖI PHỤ THUỘC – lỗi ở đâu dừng và sửa ngay tại đó (ưu tiên cao nhất):**
   - Mọi quy trình thực thi có thứ tự/dependency (đọc dữ liệu → validate → build → test → package → deploy; migration → API → UI → E2E; đăng nhập → phân quyền → thao tác nghiệp vụ) phải chạy theo cổng tuần tự. Một bước FAIL/BLOCKED thì dừng ngay chuỗi phụ thuộc tại bước đó; tuyệt đối không chạy tiếp bước sau dựa trên đầu vào/trạng thái đang sai.
   - Ngay tại điểm dừng: lưu log/trace/artifact, xác định fingerprint và root cause; sửa nguyên nhân gốc; chạy lại chính bước vừa lỗi cùng các kiểm tra trực tiếp bị ảnh hưởng. Chỉ khi bước đó PASS mới mở cổng cho bước phụ thuộc kế tiếp. Không gom lỗi chặn thành danh sách để trì hoãn sửa; không để lỗi nền tồn tại rồi tiếp tục tạo thêm lỗi thứ cấp.
   - Nếu lần chạy lại vẫn FAIL, tiếp tục chẩn đoán và sửa lỗi đó theo mục 15.7; không bỏ qua, skip, retry mù, tăng timeout hoặc hạ assertion để đi tiếp. Khi cùng fingerprint tái diễn, phải thay đổi giả thuyết dựa trên bằng chứng trước lần sửa tiếp theo.
   - Chỉ được chạy song song các nhánh kiểm tra thực sự độc lập, có đầu vào riêng và không phụ thuộc kết quả đang FAIL. Kết quả nhánh độc lập phải được báo riêng; không được dùng để tuyên bố chuỗi đang bị chặn đã PASS.
   - Các bước hậu kiểm chỉ phục vụ chẩn đoán/thu thập bằng chứng (upload log, trace, ảnh, summary) được phép chạy sau FAIL; chúng không được thực hiện build/test/deploy nghiệp vụ phụ thuộc hoặc thay đổi trạng thái ứng dụng.
   - Với GitHub Actions, step/job triển khai phải có dependency gate rõ ràng; deploy chỉ chạy khi mọi bước bắt buộc upstream PASS. Không dùng `always()` để cho bước nghiệp vụ chạy tiếp sau lỗi; chỉ dùng cho cleanup/diagnostics và gate tổng hợp phải giữ nguyên trạng thái FAIL.
   - Quy tắc này không buộc dừng các ứng dụng/nhánh độc lập khác: Super Admin, TMS tenant và Shared Database/Integration vẫn có trạng thái riêng theo mục 7A. Một app FAIL thì dừng chuỗi của app đó; app khác chỉ tiếp tục nếu chứng minh không phụ thuộc vào lỗi đang chặn.

8. **Đầu ra bắt buộc khi sửa lỗi:** trước khi viết code, báo ngắn gọn (a) root cause và bằng chứng/vị trí; (b) files/functions và luồng caller/callee bị ảnh hưởng; (c) patch tối thiểu dự kiến và hợp đồng/hành vi cần giữ nguyên. Sau khi sửa, báo (d) danh sách file đã chạm và diff/patch cụ thể; (e) regression risk và kiểm tra đã chạy/chưa chạy, kết quả PASS/FAIL/NOT RUN. Nếu chưa đủ bằng chứng, ghi rõ chưa xác nhận và không bịa tên file, cột, API hoặc nội dung patch.

**Nguyên tắc tốc độ:** báo cáo 3 ý ngắn, chỉ xử lý một nguyên nhân gốc trong một lượt, không lặp lại phân tích đã có bằng chứng và không chạy full test suite cho thay đổi nhỏ không liên quan.

## 17. Tự động dự phòng nhà cung cấp AI miễn phí trong ứng dụng TMS (bắt buộc)

- Mục tiêu: ứng dụng TMS phải tận dụng Gemini tối đa cho các nghiệp vụ AI phù hợp, đồng thời tự động tiếp tục công việc khi một key/model/provider hết quota, bị rate-limit hoặc tạm thời không khả dụng.
- **Thứ tự dự phòng:** (1) thử key Gemini đang được tenant cấu hình; (2) tự chuyển sang key Gemini dự phòng khác đã được tenant đó khai báo và cho phép; (3) nếu Gemini vẫn không khả dụng, tự chọn nhà cung cấp AI khác có gói miễn phí và hỗ trợ đúng tác vụ (văn bản, phân tích, OCR, tạo/chỉnh sửa ảnh...). Khi quota hồi phục, có thể tự ưu tiên quay lại Gemini theo health check/cooldown.
- **Miễn phí tuyệt đối:** chỉ được gọi model/API nằm trong hạn mức miễn phí thực tế. Không dùng thử trả phí, credit trả phí, billing tự động, gói nâng cấp, vượt quota tính phí hoặc endpoint có thể phát sinh chi phí. Không tạo chi phí dù chỉ một request. Nếu không còn provider miễn phí phù hợp, dừng an toàn và báo rõ; tuyệt đối không âm thầm chuyển sang dịch vụ trả phí.
- **Tự động, không cần người dùng đổi thủ công:** việc phát hiện quota/rate-limit/lỗi tạm thời, chọn provider dự phòng, cooldown, health check và quay lại provider ưu tiên phải do backend/orchestrator xử lý. Giao diện hiển thị provider/model đang chạy và thông báo dễ hiểu; không bắt người dùng tự đổi key hoặc gửi lại yêu cầu nếu có thể tiếp tục an toàn.
- **Không vượt rào quota:** chỉ xoay vòng giữa các key hợp pháp đã được chủ sở hữu cấu hình/ủy quyền; không tạo tài khoản/key hàng loạt, không né giới hạn theo cách vi phạm điều khoản nhà cung cấp, không dùng chung key riêng của tenant này cho tenant khác.
- **Cách ly tenant và bí mật:** key/API credential riêng của tenant phải được lưu trong secret vault phía server, không đưa xuống frontend, không ghi log. Chỉ dùng credential thuộc đúng tenant. Provider dùng chung ở cấp nền tảng chỉ được phép nếu là endpoint miễn phí được phê duyệt, không mang dữ liệu riêng tenant ra ngoài phạm vi xử lý đã được cho phép và có kiểm soát tenant/data isolation tương ứng.
- **Định tuyến theo năng lực:** chỉ fallback sang provider thực sự hỗ trợ loại tác vụ, định dạng đầu vào/đầu ra, chất lượng tối thiểu và chính sách dữ liệu cần thiết. Không thay thế tạo ảnh bằng model chỉ tạo văn bản hoặc trả ảnh giả/placeholder. Giữ nguyên prompt, ảnh tham chiếu, ràng buộc bảo toàn logo/sơn/biển số và các guardrail nghiệp vụ khi chuyển provider.
- **Phân loại lỗi:** quota/rate-limit/temporary outage thì mở circuit breaker và thử provider kế tiếp; lỗi xác thực, thiếu cấu hình, quyền truy cập, dữ liệu đầu vào hoặc lỗi nghiệp vụ thì báo đúng nguyên nhân, không xoay provider vô hạn để che lỗi. Có timeout, giới hạn retry và backoff.
- **Không mất hoặc nhân đôi tác vụ:** dùng request/job ID và idempotency; chỉ retry/fallback khi xác định request trước chưa hoàn tất hoặc provider trả lỗi có thể retry. Nếu provider có thể đã tạo kết quả nhưng phản hồi bị mất, phải kiểm tra trạng thái trước khi gửi lại để tránh tạo ảnh/kết quả trùng.
- **Theo dõi và vận hành:** ghi usage, provider/model, loại lỗi, số lần fallback, thời gian, trạng thái và ước tính chi phí (phải bằng 0 theo chính sách này) theo tenant; không ghi prompt/ảnh/tài liệu nhạy cảm vào log không cần thiết. Có cảnh báo khi toàn bộ provider miễn phí của một tác vụ đều hết khả năng phục vụ.
- **Kiểm thử bắt buộc:** mô phỏng Gemini hết quota, Gemini rate-limit, key Gemini dự phòng hoạt động, Gemini outage, provider thay thế hoạt động, tất cả provider hết quota, lỗi auth/config không được fallback sai, tenant A không dùng key tenant B, không phát sinh chi phí, và tác vụ tạo/chỉnh sửa ảnh thực sự trả về file ảnh hợp lệ. Chỉ nghiệm thu khi có bằng chứng trên đúng luồng thực tế.
- Quy tắc này áp dụng cho toàn bộ runtime AI của TMS, bao gồm AI Studio, Hỏi AI, AI Workforce/Command Center, OCR, soạn thảo và các module AI khác. Không áp dụng chính sách cấm Gemini trong quy trình viết code/review PR: **Gemini bị loại khỏi coding/PR review nhưng phải được tận dụng tối đa trong ứng dụng TMS.**


## 10. Sửa lỗi và triển khai trực tiếp Production theo chỉ đạo chủ đầu tư (bắt buộc)

- **Bỏ quy trình Preview mặc định.** Khi chủ đầu tư yêu cầu sửa lỗi/chức năng thông thường, làm trực tiếp trên nhánh `main`, commit/push và triển khai thẳng lên Cloudflare Pages Production để chủ đầu tư kiểm tra ngay trên ứng dụng thật. Không tạo Preview, không chờ chủ đầu tư duyệt Preview, không tạo PR/branch mới nếu không được yêu cầu.
- Quy trình mặc định: **Sửa trên main → kiểm tra nhanh đúng phạm vi → commit/push → deploy Production → xác minh deployment/commit SHA → báo chủ đầu tư mở app kiểm tra → nhận lỗi thực tế → sửa tiếp và deploy lại.**
- **Không bỏ qua required gate tại cổng main/release/Production:** mọi push/merge vào `main`, release/tag và ứng viên triển khai Production phải chạy đầy đủ pipeline theo ownership scope tại mục 12; không ép chạy scope/module không liên quan. Với sửa đổi thông thường trên mọi trigger, kể cả `main`/release/tag, CI chạy các job độc lập theo module và shared dependency thực sự bị ảnh hưởng; không rerun job/module không liên quan. Có thể thực hiện build/typecheck mục tiêu song song để phản hồi nhanh, nhưng không được gọi toàn bộ CI là PASS hoặc vượt required gate khi pipeline chưa hoàn tất. Việc tối ưu thời gian không cho phép tắt/bypass security gate, bỏ qua lỗi build/deploy thực sự hoặc ép phát hành khi có dấu hiệu gây hại.
- **Không được bỏ qua kiểm tra chuyên biệt đối với thay đổi nhạy cảm**: database/migration, dữ liệu nghiệp vụ, tiền/vé, phân quyền/RLS, xác thực, secrets, bảo mật, cách ly tenant và hạ tầng. Migration additive, backward-compatible, không xóa/ghi đè dữ liệu và có đường tiến/rollback an toàn được kiểm tra chuyên biệt rồi triển khai tự động theo pipeline hiện hành; không yêu cầu thêm một vòng phê duyệt chỉ vì đó là migration. Migration phá hủy dữ liệu, backfill/rewriting có rủi ro, thay đổi quyền/RLS/auth diện rộng hoặc thao tác không thể hoàn tác phải dừng để xin chấp thuận rõ ràng.
- Không trì hoãn deploy vì review/giả lập lặp lại hoặc kiểm thử không liên quan. Vẫn phải xử lý các lỗi build/deploy thực sự chặn phát hành; không được tắt hoặc vô hiệu hóa security gate để ép deploy.
- CI, typecheck, build và giả lập chỉ là kiểm tra hỗ trợ; không thay thế kiểm tra trên ứng dụng Production. Khi chủ đầu tư báo lỗi thực tế, ưu tiên tái hiện đúng thao tác và kiểm tra request/response, log, RPC, RLS, dữ liệu và commit đang chạy; sửa đúng nguyên nhân rồi deploy bản tiếp theo.
- **Bằng chứng bắt buộc:** chỉ nói đã deploy khi có kết quả deployment thành công, URL Production và commit SHA xác minh được. Phải phân biệt rõ đã sửa, đã push, deploy đang chạy, deploy thành công và chủ đầu tư đã kiểm tra. Không tuyên bố hoàn thành chỉ vì code đã có trên GitHub hoặc CI PASS.
- **An toàn Production:** việc deploy code không đồng nghĩa được phép tự ý sửa/xóa dữ liệu nghiệp vụ. Migration schema additive/backward-compatible đã qua kiểm tra chuyên biệt là một phần của luồng deploy bình thường và được pipeline áp dụng khi có thay đổi trong `supabase/`; không chặn deploy ứng dụng chỉ vì cần migration an toàn. Không sửa migration ledger thủ công, không tự ý thay đổi secrets, quyền/RLS, auth, cấu hình bảo mật hoặc hạ tầng có rủi ro. Với migration phá hủy/không tương thích, backfill có nguy cơ mất dữ liệu, thay đổi bảo mật/phân quyền diện rộng, gián đoạn nghiêm trọng hoặc thao tác không thể hoàn tác, phải dừng và xin chủ đầu tư chấp thuận rõ ràng.
- Nếu deploy Production bị chặn, báo chính xác job/step và nguyên nhân; xử lý blocker tối thiểu trong phạm vi được giao. Không bịa URL, không giả định deploy thành công, không bắt chủ đầu tư kiểm tra đi kiểm tra lại một bản cũ.
- Báo cáo ngắn gọn: thay đổi gì, commit SHA, trạng thái deploy Production và việc cần chủ đầu tư kiểm tra. Hạn chế cập nhật tiến độ lặp lại; chỉ báo khi có kết quả hữu ích hoặc blocker thực sự.
- **PR #414 – Super Admin portal:** đây là ghi chú phạm vi của nhiệm vụ riêng, không phải quy tắc chặn triển khai toàn ứng dụng. Không tạo PR/branch trùng cho cùng nhiệm vụ; mọi sửa đổi thông thường vẫn theo quy trình trực tiếp trên `main`. Migration phá hủy dữ liệu, thay đổi schema/quyền/secrets hoặc cấu hình Production rủi ro vẫn phải có chấp thuận rõ ràng của chủ đầu tư.
- **Ưu tiên quy tắc triển khai:** mục 10 này là nguồn chỉ dẫn hiện hành. Các tài liệu cũ yêu cầu chờ PR #320, bắt buộc Preview, chỉ cho phép `workflow_dispatch`/`deploy_production=true`, cấm push/deploy `main`, hoặc ghi “không triển khai Production” trong phạm vi nghiệm thu của một phase cũ không còn là cổng chặn triển khai ứng dụng/phase tiếp theo.

## 11. Vòng sửa lỗi – kiểm tra trực tiếp trên ứng dụng thật (bắt buộc)

- Mục tiêu là đưa bản sửa lên ứng dụng Production nhanh nhất có thể để chủ đầu tư thao tác và phản hồi trên đúng môi trường đang sử dụng.
- Vòng xử lý: **Sửa → Push main → Deploy Production → Chủ đầu tư kiểm tra → Ghi nhận lỗi → Sửa tiếp → Deploy lại.**
- Không dùng kết quả giả lập để phủ nhận lỗi chủ đầu tư nhìn thấy trên app. Khi có lỗi, kiểm tra đúng tài khoản, thao tác, ngày/chuyến và dữ liệu liên quan; tìm nguyên nhân gốc thay vì che thông báo hoặc né lỗi.
- Không báo hoàn thành khi chủ đầu tư chưa xác nhận chức năng hoạt động đúng. Nếu chưa deploy được, phải nói rõ chưa deploy và lý do; tuyệt đối không yêu cầu chủ đầu tư F5 để thay thế việc xác minh deployment.

## 14. ZERO-DRIFT EDITING (bắt buộc)

**Mục tiêu:** sửa đúng chức năng được giao, giữ nguyên hợp đồng dữ liệu và hành vi đang hoạt động; tránh sửa lan và lỗi dây chuyền. Áp dụng theo mức rủi ro, không biến thành quy trình kiểm thử nặng cho mọi thay đổi.

1. **Đọc trước khi sửa – không sửa mù:** trước khi chỉnh sửa, đọc file liên quan và lần theo component cha/con, hook, types, import, các điểm gọi hàm (caller/callee), API/RPC/query DB và RLS/policy có liên quan. Chỉ kiểm tra những phần thực sự nằm trong luồng bị tác động; không cần rà toàn hệ thống với thay đổi nhỏ. Không đoán tên cột, bảng, route, trạng thái hoặc shape dữ liệu.
2. **Khóa phạm vi:** chỉ sửa đúng chức năng được yêu cầu. Không tự refactor, đổi tên hàng loạt, thay layout/CSS ngoài vùng mục tiêu, xóa code hoặc sửa module khác. Nếu phát hiện lỗi ngoài phạm vi, ghi riêng trong báo cáo cuối; chỉ xử lý phần ngoài phạm vi khi nó là nguyên nhân trực tiếp khiến thay đổi được giao không thể hoạt động an toàn.
3. **Giữ hợp đồng dữ liệu và hành vi cũ:** mặc định không đổi shape payload, tên trường, endpoint, timezone, định dạng ngày/giờ 24h, quy tắc phân quyền, công thức tính toán, trạng thái nghiệp vụ, mặc định hoặc responsive hiện hành. Chỉ thay đổi khi chủ đầu tư yêu cầu rõ hoặc thay đổi đó là điều kiện cần đã được giải thích và chấp thuận. Khi thay đổi hợp đồng, phải rà toàn bộ caller/callee liên quan.
4. **Trạng thái giao diện và thao tác:** với luồng bất đồng bộ có giao diện, xử lý đủ các trạng thái loading, empty, error và success phù hợp với nghiệp vụ. Khi đang gửi/lưu, khóa thao tác trùng; bảo đảm mở khóa đúng khi thành công hoặc thất bại, không để giao diện kẹt loading. Không tạo trạng thái giả hoặc dữ liệu demo để che lỗi.
5. **Tự kiểm tra sau sửa:** rà lại diff, import, kiểu TypeScript, caller/callee, null/undefined, mảng rỗng, mất mạng, lỗi API/RPC và quyền truy cập có liên quan. Kiểm tra các luồng trực tiếp dùng chung thành phần/hàm vừa sửa. Chọn kiểm thử nhỏ nhất đủ chứng minh theo ma trận rủi ro ở mục 12; không chạy toàn bộ test suite nếu không liên quan.
6. **Thiếu dữ kiện thì dừng đúng chỗ:** nếu thiếu schema, endpoint, mẫu payload/dữ liệu thật hoặc thông tin cần thiết để xác định hành vi mong muốn, không tự bịa giải pháp. Tạm dừng phần sửa phụ thuộc dữ kiện đó và hỏi tối đa 3 câu cụ thể, ngắn gọn. Không hỏi lại những thông tin đã có trong tài liệu hoặc lịch sử dự án.
7. **Báo cáo kết thúc ngắn gọn:** nêu (a) đã sửa gì và phạm vi file/chức năng, (b) kiểm tra nào đã chạy và rủi ro/điểm chưa được kiểm thử tự động, (c) cách chủ đầu tư kiểm tra tay trong 3 bước. Nêu riêng lỗi ngoài phạm vi nếu phát hiện. Phân biệt rõ đã sửa, đã commit/push, đã deploy và đã được kiểm tra trên ứng dụng thật; không tuyên bố hoàn tất khi chưa có bằng chứng.

**Nguyên tắc tốc độ:** ZERO-DRIFT không yêu cầu đọc toàn bộ codebase hoặc chạy full test cho mọi lỗi nhỏ. Đọc đúng vùng liên quan, sửa diff nhỏ, kiểm tra theo rủi ro và báo cáo trung thực. Quy tắc này bổ sung mục 13 về sửa đúng nguyên nhân và mục 12 về CI/CD tối giản; không thay thế hoặc làm yếu các yêu cầu bảo mật, cách ly tenant và kiểm thử chuyên biệt.

## 18. NGHIỆM THU THEO ĐỢT – CHẤM DỨT VÒNG SỬA LỖI DÂY CHUYỀN (bắt buộc)

**Mục tiêu:** không để chủ đầu tư phải kiểm tra đi kiểm tra lại vì mỗi lần chỉ sửa một lỗi nhỏ rồi mới phát hiện lỗi kế tiếp. Với một chức năng/PR lớn, phải rà soát tổng thể theo các luồng phụ thuộc trước khi tuyên bố hoàn thành.

1. **Rà soát tổng thể trước khi sửa:** đọc toàn bộ danh sách file thay đổi và các luồng chức năng liên quan. Lập một danh sách blocker duy nhất, phân nhóm: (a) build/type/lint; (b) giao diện và luồng người dùng; (c) API/RPC/Edge Function; (d) schema/migration; (e) Auth/RBAC/RLS/tenant isolation; (f) secrets/Vault; (g) tích hợp/deploy. Không chỉ nhìn lỗi CI đầu tiên rồi dừng rà soát.
2. **Tìm nguyên nhân gốc và dependency:** với từng blocker, xác định nguyên nhân, file/hàm/schema liên quan, caller/callee và các nhóm chức năng có thể bị ảnh hưởng. Gộp các lỗi cùng nguyên nhân thành một thay đổi nhất quán; không tạo nhiều bản vá nối tiếp cho cùng một luồng. Tuân thủ ZERO-DRIFT và ROOT-CAUSE ONLY; không refactor ngoài phạm vi.
3. **Sửa theo cụm nguyên nhân nhưng FAIL-FAST trong từng chuỗi:** được rà soát trước các nguyên nhân có thể liên quan để hiểu dependency, nhưng khi thực thi một chuỗi tuần tự, lỗi chặn đầu tiên phải được sửa ngay tại chỗ theo mục 15.9 trước khi chạy bước phụ thuộc kế tiếp. Chỉ xử lý song song các blocker thuộc nhánh độc lập, có đầu vào riêng. Mỗi lỗi có root cause, files/functions và bằng chứng riêng; không dùng bản vá của lỗi này để che lỗi khác.
4. **Không biến CI thành quy trình khám phá lỗi:** dùng log/check hiện có để xác định lỗi; đọc test và code liên quan; rà dependency trước khi thực thi. Trong một chuỗi phụ thuộc, không cố chạy bước sau khi bước trước FAIL chỉ để xem còn lỗi gì; sửa và PASS bước chặn trước rồi mới tiếp tục. Các nhánh độc lập có thể được kiểm tra song song. Không tăng timeout, bỏ test, nới assertion, thêm `or true`, mock sai thực tế hoặc tắt gate để làm xanh CI.
5. **Xác minh cuốn chiếu theo cổng:** chạy kiểm tra theo thứ tự dependency. Sau mỗi cổng PASS mới chạy cổng phụ thuộc tiếp theo; nếu phát hiện lỗi mới thì dừng đúng tại cổng đó, sửa root cause và chạy lại cổng bị lỗi trước khi tiếp tục. Không cần chạy lại các cổng độc lập đã PASS trên cùng commit/đầu vào theo mục 12. Sau khi toàn bộ chuỗi đã PASS, thực hiện vòng hồi quy cuối phù hợp ma trận rủi ro; không gọi nghiệm thu khi còn cổng bắt buộc FAIL/PENDING/NOT RUN.
6. **Bảo mật là blocker, không phải ghi chú:** mọi đường ghi/đọc secrets phải được truy vết từ UI → client → Edge Function/RPC → database/Vault → runtime. Xác minh mã hóa thực sự, quyền gọi, scope platform/tenant, không trả plaintext về frontend/log, không đọc chéo tenant. Tên cột `encrypted_*` hoặc comment không được xem là bằng chứng mã hóa. Kiểm thử RLS/RPC bằng authenticated role và JWT tenant A/B; không dùng test chỉ kiểm tra policy text hoặc assertion luôn đúng.
7. **Migration và deployment đúng môi trường:** kiểm tra thứ tự migration, cú pháp SQL PostgreSQL, kiểu dữ liệu, quyền EXECUTE, SECURITY DEFINER/search_path, RLS và chạy từ database sạch. Phân biệt rõ từng Cloudflare Pages project/domain; deployment thành công ở project này không chứng minh project khác đã deploy. Chỉ công nhận preview khi đúng project, đúng branch/commit và URL đã xác minh. Không chạy migration Production hoặc thay đổi secrets/settings Production nếu chưa được phép.
8. **Điều kiện đóng việc:** chỉ kết luận hoàn tất khi tất cả blocker P0/P1 đã được xử lý hoặc có quyết định chấp nhận rủi ro rõ ràng; các kiểm tra bắt buộc đều PASS; không còn job bắt buộc pending/skipped không hợp lệ; đúng preview/project đã deploy thành công; các luồng người dùng trọng yếu có bằng chứng hoạt động. Nếu còn thiếu môi trường/bằng chứng, ghi rõ mục nào chưa thể xác minh và không gọi là nghiệm thu.
9. **Báo cáo một lần, ngắn gọn:** sau đợt xử lý, báo: (a) số blocker đã đóng theo nhóm; (b) commit SHA; (c) bảng PASS/FAIL/NOT RUN cho các cổng chính; (d) link PR/CI/preview đúng môi trường; (e) blocker còn lại và lý do. Không gửi cập nhật lặp lại chỉ để nói đang chạy; chỉ báo khi có kết quả mới hoặc cần quyết định của chủ đầu tư.
10. **Không tự ý mở rộng quyền:** việc gom sửa và nghiệm thu không cho phép merge, deploy Production, chạy migration Production, bật provider trả phí, dùng API key thật hoặc thay đổi dữ liệu/secrets thật khi chưa được chủ đầu tư cho phép.

**Nguyên tắc chốt:** rà tổng thể một lần → lập danh sách blocker → sửa trọn các cụm nguyên nhân đã được duyệt → xác minh một vòng đầy đủ theo rủi ro → báo kết quả có bằng chứng. Không để chủ đầu tư làm người phát hiện lỗi thay cho quy trình rà soát của AI agent.


### 18.11. Quy ước lệnh dấu chấm và yêu cầu rà soát/fix một lần

- Khi chủ đầu tư gửi riêng một dấu chấm `.`, đó là lệnh đầy đủ: **“Rà soát sâu, kiểm tra và fix hết lỗi một lần.”** Không hỏi lại ý nghĩa, không trả lời chung chung hoặc chỉ đưa kế hoạch.
- Chủ động rà soát toàn bộ phạm vi chức năng/PR đang làm và các dependency trực tiếp: diff, code, caller/callee, UI, parser, API/RPC, schema/migration, quyền, CI, build, deploy và test liên quan. Thu thập lỗi từ log/check hiện có; lập một danh sách lỗi/blocker duy nhất, nhóm theo nguyên nhân gốc và mức độ ưu tiên.
- Trước khi sửa, xác định root cause và phạm vi tác động. Gộp các lỗi cùng nguyên nhân thành một đợt sửa nhất quán; sửa tất cả lỗi đã xác định được trong phạm vi được giao, không chỉ sửa lỗi đầu tiên làm CI đỏ rồi dừng. Không tạo vòng vá nhỏ nối tiếp nếu có thể phát hiện và xử lý các lỗi liên quan trong cùng lượt.
- “Một lần” nghĩa là **một đợt rà soát → một danh sách lỗi → một kế hoạch sửa theo cụm nguyên nhân → một vòng xác minh tổng hợp**, không có nghĩa bỏ qua cổng FAIL hoặc chạy các bước phụ thuộc khi điều kiện tiên quyết chưa đạt. Có thể sửa/kiểm tra các nhánh độc lập song song; với chuỗi phụ thuộc phải sửa PASS cổng chặn trước rồi mới tiếp tục.
- Sau sửa, rà lại toàn bộ diff và chạy các kiểm tra đủ chứng minh cho tất cả luồng bị ảnh hưởng; dùng lại kết quả PASS còn hợp lệ trên cùng commit/đầu vào. Không bỏ test, nới assertion, tắt gate hoặc tuyên bố đã fix khi chưa có bằng chứng. Phân biệt rõ PASS, FAIL, NOT RUN và chưa thể nghiệm thu.
- Nếu gặp lỗi mới trong vòng xác minh, bổ sung vào danh sách của chính đợt này, xác định root cause và xử lý tiếp trong cùng phạm vi; chỉ kết thúc khi các blocker đã được đóng hoặc được nêu rõ là bị chặn bởi thiếu dữ kiện, quyền, môi trường hay quyết định của chủ đầu tư.
- Không vượt quyền: lệnh này không tự cấp quyền merge, deploy Production, chạy migration Production, thay secrets, phát sinh chi phí, hoặc sửa/xóa dữ liệu nghiệp vụ Production. Với các thao tác đó, tuân thủ phê duyệt và quy tắc an toàn hiện hành.
- Báo cáo một lần, ngắn gọn: lỗi đã phát hiện/đóng, file và commit đã thay đổi, kiểm tra và kết quả, link CI/PR/Preview, cùng blocker chưa thể xử lý và lý do. Không gửi các cập nhật lặp lại chỉ để báo đang làm.


## 19. PHÂN RÃ MODULE VÀ QUẢN LÝ PR RIÊNG THEO MODULE (BẮT BUỘC)

**Mục tiêu:** mọi thay đổi, lỗi, kiểm thử và nghiệm thu phải được gắn đúng module sở hữu. Không trộn nhiều module vào một PR chỉ để tiện sửa hoặc làm CI xanh.

### 19.1. Danh mục chính thức 10 module

1. **M01 – Nhân sự:** nhân viên, lái xe, phụ xe, chấm công và hồ sơ nhân sự.
2. **M02 – Phương tiện:** xe, hồ sơ phương tiện, km và quản lý đội xe.
3. **M03 – Điều hành vận tải:** lịch/chuyến, tuyến, phân công xe/lái xe và an toàn vận hành.
4. **M04 – Kinh doanh:** vé, hàng hóa, hợp đồng, giá vé và giao dịch kinh doanh.
5. **M05 – Quản lý vận hành:** sửa chữa, bảo dưỡng, nhiên liệu, định mức và báo cáo vận hành.
6. **M06 – Văn bản và hồ sơ:** văn bản, tài liệu, lưu trữ, quét và quản lý hồ sơ.
7. **M07 – Quản trị hệ thống:** người dùng, vai trò, phân quyền, cấu hình và chi nhánh.
8. **M08 – Giới thiệu nhà xe:** thông tin doanh nghiệp, banner, nội dung giới thiệu và infographic.
9. **M09 – AI Center:** AI Command Center, AI Workforce, tác vụ AI, quyền AI, tri thức và giám sát hoạt động AI.
10. **M10 – Tích hợp hệ thống:** VeXeRe và các hệ thống/dịch vụ bên ngoài, đồng bộ dữ liệu, cầu nối trình duyệt và các luồng tích hợp.

**M10 là module chính thức thứ 10**, có phạm vi nghiệp vụ, tracking PR, kiểm thử và nghiệm thu riêng như M01–M09. Tổng số module của TMS là **10**, không phân biệt module nghiệp vụ với nhóm kỹ thuật.

### 19.2. Mã định danh module

- M01 `module/hr`
- M02 `module/vehicles`
- M03 `module/operations`
- M04 `module/business`
- M05 `module/maintenance`
- M06 `module/documents`
- M07 `module/admin`
- M08 `module/company-profile`
- M09 `module/ai-center`
- M10 `module/integrations`

Các mã trên là định danh chính thức để phân loại code path, issue, PR, CI, kiểm thử và báo cáo.

### 19.3. Một module – một PR theo dõi chính

- Mỗi module có thể có PR theo dõi chính (tracking PR) riêng khi chủ đầu tư đã chỉ định hoặc PR đã tồn tại. Quy định tracking không phải quyền tự mở PR: tuyệt đối không tạo PR mới nếu chưa được chủ đầu tư cho phép rõ ràng. Nếu không có PR được chỉ định, làm trực tiếp trên `main` theo mục 1; không tạo branch/PR thay thế.
- Trước khi sửa, kiểm tra danh mục PR/branch hiện có và xác định module sở hữu theo chức năng, code path và nguyên nhân gốc. Không tự tạo PR trùng nếu module đã có PR theo dõi.
- Không chuyển commit hoặc sửa trực tiếp PR của module khác chỉ vì chúng cùng nằm trong một workflow, cùng dùng database hoặc cùng xuất hiện trong một báo cáo CI.
- Nếu một thay đổi thực sự tác động nhiều module, tách thành các thay đổi/PR theo module khi có thể. Chỉ dùng một PR tích hợp chung khi nguyên nhân gốc nằm ở hợp đồng dùng chung (database, API contract, CI infrastructure hoặc integration layer); PR đó phải được phân loại rõ là **Shared Database/Integration/CI**, nêu các module bị ảnh hưởng và có bằng chứng riêng cho từng module.
- PR dùng để theo dõi module không tự động cho phép merge, deploy Production, chạy migration Production hoặc bật tính năng Production. Các hành động đó vẫn tuân theo quyền và xác nhận an toàn hiện hành.

### 19.4. CI, kiểm thử và nghiệm thu đúng module

- Mỗi kết quả phải gắn với module/app thực sự được kiểm tra: PASS, FAIL, NOT RUN hoặc TEST INVALID. Không dùng job của module khác làm điều kiện đánh trượt module đang nghiệm thu.
- Chỉ chạy test thuộc module đang sửa và các dependency/shared contract thực sự bị ảnh hưởng. Không chạy lại kiểm tra đã PASS trên cùng commit/đầu vào nếu không có thay đổi hoặc lý do kỹ thuật.
- Một workflow tổng hợp có thể chứa job của nhiều module, nhưng mỗi module phải có job/result độc lập; aggregate gate chỉ tổng hợp trạng thái, tuyệt đối không chạy lại test. Job xuất hiện trong cùng workflow không đồng nghĩa cùng phạm vi nghiệm thu. Quy tắc này áp dụng như nhau trên PR, main, release và tag.
- Không bỏ, skip, nới assertion hoặc sửa test của module khác để làm xanh PR hiện tại. Nếu phát hiện lỗi ngoài module, ghi nhận và chuyển đúng tracking PR; chỉ xử lý ngay khi đó là dependency trực tiếp chặn an toàn/chức năng đang sửa.
- Khi một cổng trong chuỗi phụ thuộc FAIL, dừng tại cổng đó, sửa nguyên nhân gốc và chạy lại đến PASS rồi mới tiếp tục; không làm dở dang nhiều module phụ thuộc cùng lúc.

### 19.5. Ví dụ phân loại bắt buộc

- Lỗi lịch/chuyến VeXeRe thuộc **M10 – Tích hợp hệ thống**; chỉ đánh giá tác động sang M03 nếu có bằng chứng cho thấy luồng điều hành bị ảnh hưởng. Không tự động quy lỗi tích hợp thành lỗi M09 AI Center.
- PR #489 về TMS AI Self-Healing thuộc phạm vi **M09 – AI Center** và ứng dụng Super Admin ở phần giao diện/điều khiển do Super Admin sở hữu. Không đưa kiểm thử hồi quy VeXeRe/M10 vào tiêu chí nghiệm thu chức năng của PR #489 chỉ vì CI dùng chung workflow.
- Nếu cần thay đổi workflow CI dùng chung để phân luồng job, phân loại đó là **Shared CI**, phải giới hạn thay đổi và đánh giá tác động từng module; không mô tả nó như một sửa lỗi nghiệp vụ của M09 hoặc M10.
- Super Admin và TMS tenant vẫn là hai ứng dụng độc lập theo mục 7A. Việc một PR thuộc M09 không cho phép gộp trạng thái build, E2E, runtime hoặc nghiệm thu của hai ứng dụng.

**Quy tắc ưu tiên:** TMS có chính thức **10 module M01–M10**. Cả 10 module đều có tracking PR và kết quả CI/kiểm thử/nghiệm thu riêng. Quyết định tracking PR riêng theo module được ưu tiên khi đang làm trong PR/module đã được chỉ định; không diễn giải quy tắc sửa trực tiếp `main` ở mục 1/10 thành quyền đưa thay đổi vào sai PR hoặc trộn module.

## 20. PHÂN RÃ MODULE RIÊNG CỦA ỨNG DỤNG SUPER ADMIN (BẮT BUỘC)

**Phạm vi:** Super Admin là ứng dụng độc lập với TMS tenant theo mục 7A. Super Admin có danh mục module riêng, mã định danh riêng và tracking PR riêng. Không dùng M01–M10 của TMS để phân loại chức năng Super Admin.

### 20.1. Danh mục chính thức 11 module Super Admin

1. **SA01 – Quản lý Tenant:** tạo tenant/nhà xe, thông tin nền tảng, trạng thái hoạt động, kích hoạt/tạm ngưng, hostname/domain và vòng đời tenant. Chỉ quản lý metadata nền tảng; không đọc hoặc sửa dữ liệu nghiệp vụ bên trong tenant.
2. **SA02 – Gói dịch vụ và thuê bao:** Trial, Basic, Premium, thời hạn, gia hạn, hạn mức, trạng thái thuê bao và chính sách tính năng theo gói.
3. **SA03 – Tài khoản quản trị nền tảng:** tài khoản Super Admin, xác thực, trạng thái tài khoản, cấp/thu hồi quyền quản trị nền tảng và quy trình truy cập.
4. **SA04 – AI Platform:** danh mục provider/model, năng lực model, xác minh Free Tier, thứ tự fallback và cấu hình AI cấp nền tảng/riêng cho tenant. API key tenant phải được cô lập và lưu qua cơ chế secrets an toàn; không hiển thị plaintext.
5. **SA05 – AI Self-Healing và Code Agent:** tiếp nhận yêu cầu sửa mã được cho phép, điều phối agent, phạm vi file/quyền, phê duyệt, giới hạn vòng sửa, dừng khẩn cấp, kết quả và lịch sử thực thi. Không tự merge, deploy Production hoặc kích hoạt sửa Production khi chưa được cho phép.
6. **SA06 – Giám sát và cảnh báo nền tảng:** sức khỏe dịch vụ, backend, database, storage, auth, AI, backup, telemetry, cảnh báo và thông báo quản trị.
7. **SA07 – Hạ tầng và Database:** danh mục nhà cung cấp, frontend/backend, database, storage, auth, cấu hình thành phần, kết nối và kiểm tra sức khỏe hạ tầng. Không tự ý thay đổi môi trường Production.
8. **SA08 – Bảo mật nền tảng:** RBAC, tenant isolation, chính sách truy cập, secrets/Vault, OTP/MFA, chống đăng nhập sai, kiểm soát quyền và các kiểm tra bảo mật cấp nền tảng.
9. **SA09 – Tích hợp và di dời hệ thống:** tích hợp dịch vụ ngoài, adapter/provider, kết nối nền tảng và trung tâm di dời server; backup, dry-run, kiểm thử, cutover và rollback theo phê duyệt.
10. **SA10 – Dashboard và báo cáo nền tảng:** tổng quan số liệu metadata tenant, trạng thái dịch vụ, chỉ số vận hành nền tảng và báo cáo quản trị. Không hiển thị dữ liệu nghiệp vụ hoặc nội dung riêng tư của tenant.
11. **SA11 – TMS Wallet & SMS Billing:** ví nền tảng, nạp tiền đã xác thực, đơn giá và lịch sử SMS OTP, sổ cái append-only. Chỉ Super Admin quản lý; tenant chỉ khởi tạo OTP, không xem số dư hoặc thông tin nạp.

**Tổng số module Super Admin là 11 (SA01–SA11).** Đây là danh mục module độc lập, ngang cấp về phân loại với 10 module TMS nhưng không phải phần mở rộng của TMS.

### 20.2. Đối chiếu với cấu trúc mã nguồn hiện tại

Danh mục trên là ranh giới sở hữu chức năng để phân loại công việc; không khẳng định mỗi module đã có thư mục hoặc màn hình độc lập. Cấu trúc hiện tại được đối chiếu như sau:

- Cổng ứng dụng độc lập: `web/admin.html`, `web/src/admin.tsx`.
- Trung tâm điều khiển và điều hướng: `web/src/screens/SuperAdminControlCenter.tsx`.
- SA01: `SuperAdminTenants.tsx` và các luồng domain/tenant.
- SA02: phần quản lý gói dịch vụ/thuê bao hiện nằm trong màn quản lý tenant; khi tách code phải giữ module SA02.
- SA03: `SuperAdminAccounts.tsx`, `AdminLogin.tsx` và luồng xác thực nền tảng.
- SA04: `SuperAdminAiModels.tsx`, cấu hình Gemini/provider/model và secrets tenant.
- SA05: khu vực AI Code Agent, Self-Healing, điều phối và phê duyệt agent.
- SA06: `SuperAdminOverview.tsx`, `platform-health`, cảnh báo và telemetry.
- SA07: `SuperAdminInfrastructure.tsx` và các chức năng quản lý hạ tầng/database.
- SA08: RBAC, audit bảo mật, OTP/MFA, login protection và secrets policy.
- SA09: `SuperAdminMigration.tsx` cùng các adapter/tích hợp và luồng di dời.
- SA10: `SuperAdminOverview.tsx` và các báo cáo tổng quan cấp nền tảng.

Một màn hình hiện tại có thể chứa nhiều nhóm chức năng; việc cùng nằm trong một component không làm các module trở thành một. Khi sửa/tách, phải xác định đúng chức năng và module sở hữu, không máy móc theo tên file.

### 20.3. Tracking PR, CI và nghiệm thu riêng

- Mỗi module SA01–SA11 có thể có tracking PR riêng khi chủ đầu tư đã chỉ định hoặc PR đã tồn tại; không tự mở PR mới nếu chưa được chủ đầu tư cho phép. Không dùng chung tracking PR với M01–M10 của TMS.
- Trước khi sửa Super Admin, xác định module SA sở hữu và PR/branch theo dõi tương ứng; cập nhật đúng PR đó. Không đưa thay đổi TMS vào PR Super Admin hoặc ngược lại.
- Không tạo PR trùng nếu module đã có tracking PR. Nếu chưa xác định được PR chính, rà soát PR/branch hiện có trước khi tạo mới.
- Build, E2E, runtime, deploy và nghiệm thu Super Admin phải được ghi nhận riêng theo mục 7A. Kết quả TMS không thay thế bằng chứng Super Admin.
- Lỗi shared database/API contract/CI/integration phải được phân loại ở lớp dùng chung, nêu rõ module SA và ứng dụng thực sự bị ảnh hưởng; không tự động đánh FAIL mọi module hoặc cả hai ứng dụng.
- Nếu một thay đổi ảnh hưởng nhiều module SA, tách theo module khi có thể. Chỉ dùng PR tích hợp chung cho nguyên nhân gốc thực sự dùng chung và phải ghi rõ các module liên quan.
- Không tự ý merge PR, deploy Production, chạy migration Production, thay đổi secrets Production hoặc bật Self-Healing Production khi chưa có xác nhận theo quy tắc an toàn.

### 20.4. Ranh giới quyền Super Admin

- Super Admin chỉ quản trị nền tảng và metadata tenant cần thiết để cung cấp dịch vụ.
- Super Admin không được đọc, tìm kiếm, xuất, sửa hoặc khôi phục dữ liệu nghiệp vụ, dữ liệu nhân sự, vé, giao dịch, tài liệu, camera, QR, lịch sử AI hoặc nội dung vận hành riêng của tenant.
- Chủ nhà xe có toàn quyền quản trị dữ liệu và hoạt động trong tenant của mình theo RBAC/RLS; quyền đó không mở rộng sang tenant khác hoặc quyền quản trị nền tảng.
- Dùng chung database không đồng nghĩa dùng chung quyền, session, dữ liệu hoặc lịch sử AI. Mọi truy cập phải được backend/database xác thực và giới hạn theo đúng phạm vi.
- SA01–SA11 không được triển khai theo cách tạo quyền truy cập vượt qua ranh giới này.


### 20.5. Kiến trúc AI Self-Healing có kiểm soát – định hướng bắt buộc

**Quy tắc quản lý PR tồn đọng (bắt buộc):** khi Chủ đầu tư hỏi còn PR nào đang làm dở, bị lỗi hoặc yêu cầu tiếp tục rà soát PR, phải quét toàn bộ PR đang mở trên GitHub; không lấy lỗi trên `main` làm phạm vi thay thế. Dùng `.github/workflows/tms-pr-backlog-audit.yml` để audit định kỳ hằng ngày hoặc chạy thủ công. Đối chiếu CI theo đúng branch + head SHA hiện tại; phân biệt PR Draft, PR target `main`, PR stacked target nhánh khác, PR từ fork, CI thiếu/lỗi/đang chạy, worker sửa đang chạy/thất bại và trạng thái mergeability. PR stacked phải được xử lý theo thứ tự phụ thuộc; không coi PR target nhánh khác là sẵn sàng merge thẳng vào `main`.

Với PR cùng repository target `main`, nếu chưa có CI cho đúng SHA hoặc có CI lỗi chưa được worker tiếp nhận, audit được dispatch CI trên đúng nhánh để luồng `TMS AI Auto Repair CI` hiện có phân loại và sửa tiếp. Không tạo agent sửa code thứ hai. Không dispatch workflow đặc quyền cho PR thay đổi `.github/workflows/**`; không tự sửa PR từ fork; giữ giới hạn dispatch theo mỗi lượt audit. Khi worker đang chạy thì không tạo lượt trùng; khi worker đã thất bại thì báo BLOCKED kèm bằng chứng, không lặp vô hạn.

Kết quả audit phải nêu rõ PR nào đã sửa và CI PASS đúng SHA, PR nào còn Draft, thiếu review/required check, conflict, stacked dependency hoặc blocker khác. Chỉ kết luận **đủ điều kiện merge vào main** khi PR không còn Draft, target đúng `main`, head SHA đã được CI xác thực, mergeability sạch và mọi required checks/review theo chính sách repo đều đạt. Không tự merge hoặc deploy Production. Không bao giờ sửa `main` để thay cho việc hoàn thiện một PR đang mở.


**Mục tiêu:** phát triển TMS AI Self-Healing theo hướng nền tảng tự bảo trì phần mềm có kiểm soát, tham khảo các mô hình AIOps/SRE và AI code repair trên thế giới. Không được quảng bá hoặc kết luận TMS đã đạt mức tự vận hành hoàn chỉnh khi chưa có bằng chứng kiểm thử thực tế.

**Các cấp năng lực cần triển khai theo thứ tự:**

1. **Phát hiện:** thu thập và phân loại lỗi từ CI/build, kiểm tra mã nguồn, runtime ứng dụng, API/Edge Functions và hạ tầng được cấp quyền. Phải tách nguồn lỗi TMS tenant, Super Admin và Shared Database/Integration.
2. **Chẩn đoán:** đọc log và trace được phép, lần theo luồng gọi và dữ liệu liên quan để xác định nguyên nhân gốc; phân biệt lỗi thật, cảnh báo, lỗi môi trường và test sai ngữ cảnh.
3. **Đề xuất sửa:** tạo chẩn đoán, phạm vi file/thành phần bị ảnh hưởng, phương án sửa, rủi ro và kế hoạch kiểm thử. Không sửa lan sang module/app không liên quan.
4. **Sửa trong môi trường cô lập:** agent chỉ được ghi trong workspace/branch tạm có giới hạn; không được truy cập secret không cần thiết, dữ liệu nghiệp vụ tenant hoặc quyền vượt phạm vi được cấp.
5. **Kiểm chứng:** chạy test tái hiện lỗi, test mục tiêu, regression, typecheck/build và kiểm tra bảo mật phù hợp. Chỉ chuyển giai đoạn khi giai đoạn trước PASS; FAIL thì dừng tại nguyên nhân đó, sửa và kiểm tra lại.
6. **Đề xuất phát hành:** khi kiểm chứng PASS, tạo patch/PR hoặc artifact để người có thẩm quyền xem xét. Tự sửa thành công không đồng nghĩa được quyền merge hoặc deploy.
7. **Theo dõi sau phát hành:** nếu được phê duyệt triển khai, tiếp tục kiểm tra health/runtime; áp dụng rollback theo ngưỡng và quy trình đã được phê duyệt, có log và khả năng truy vết.

**Bộ điều khiển và giới hạn an toàn bắt buộc:**

- Có công tắc bật/tắt toàn hệ thống; mặc định OFF sau cài đặt/khôi phục.
- Cho phép chọn phạm vi: mã nguồn; CI/build; runtime từng ứng dụng; hạ tầng/tích hợp. Phạm vi database chỉ được kiểm tra ở chế độ read-only mặc định; mọi thay đổi schema/dữ liệu phải theo quy trình migration riêng và cần xác nhận.
- Có lịch/khung giờ, chu kỳ quét cấu hình được, giới hạn tài nguyên, số agent đồng thời, số vòng tự sửa, thời gian chạy và ngân sách/token.
- Có danh sách file/path được phép và cấm; mặc định cấm secrets, workflow bảo mật, cấu hình quyền, migration Production và dữ liệu tenant nếu chưa có chính sách riêng được duyệt.
- Có nút dừng khẩn cấp có hiệu lực với cả tác vụ đang xếp hàng và agent đang chạy; kiểm tra trạng thái dừng trước mỗi bước có tác động.
- Ghi nhật ký bất biến/đủ truy vết: phát hiện, bằng chứng, nguyên nhân, agent/model, phạm vi đọc/ghi, diff, test, quyết định phê duyệt, kết quả và rollback.
- Không tự động merge, deploy Production, chạy migration Production, sửa/xóa dữ liệu Production, thay secrets hoặc bật chế độ Production khi chưa được người có thẩm quyền xác nhận rõ ràng.
- Không sử dụng Arena, OpenHands, OpenRouter, SambaNova hoặc Cloudflare Workers AI cho coding/self-healing. Coding agent dùng OpenCode Free Rotation theo cấu hình được phê duyệt; Gemini dành cho AI runtime của sản phẩm, không dùng để viết/sửa/review code.

**Cô lập ứng dụng và dữ liệu:**

- Super Admin, TMS tenant và Shared Database/Integration phải có giám sát, hàng đợi công việc, log, quyền, test và trạng thái nghiệm thu độc lập.
- Self-Healing của Super Admin chỉ được xử lý code và hạ tầng thuộc Super Admin; không được đọc/sửa dữ liệu vận hành tenant.
- Self-Healing của TMS chỉ được xử lý code trong phạm vi được phép; không được dùng agent làm đường vòng truy cập dữ liệu tenant hoặc vượt RLS/RBAC.
- Mọi test truy cập phải xác nhận đúng app, URL, tài khoản, role và tenant test. Bổ sung kiểm thử truy cập chéo tenant khi thay đổi có ảnh hưởng bảo mật.
- Lỗi ở một ứng dụng không được làm ứng dụng còn lại bị đánh FAIL nếu không có bằng chứng tác động thực tế.

**Tiêu chí nghiệm thu năng lực:** chỉ công nhận một cấp năng lực đã hoàn thành khi có bằng chứng tái lập được từ môi trường kiểm thử cô lập; ghi rõ PASS/FAIL/NOT RUN, commit, artifact, log và phạm vi. Test mô phỏng hoặc sửa trên bản sao source chỉ chứng minh năng lực trong fixture/bản sao, không được coi là đã tự sửa source Production. Chỉ nâng cấp từ phát hiện → chẩn đoán → sửa → kiểm chứng → phát hành khi từng cổng trước đó PASS.


**Quy tắc ưu tiên:** TMS có 10 module M01–M10; Super Admin có 11 module SA01–SA11. Hai danh mục độc lập, mỗi module có tracking PR, CI và nghiệm thu đúng ứng dụng/phạm vi sở hữu.

### 20.6. Tiêu chuẩn giao việc và vòng tự sửa cho MỌI AI WORKER (BẮT BUỘC)

**Phạm vi áp dụng toàn cục:** tiêu chuẩn này bắt buộc đối với mọi tác nhân AI tham gia dự án TMS, không phụ thuộc nhà cung cấp, mô hình, giao diện hay cách được gọi. Bao gồm OpenCode, GitHub Actions agents, coding agents, AI worker tự động/định kỳ, trợ lý AI và **ChatGPT khi thực hiện hoặc điều phối công việc TMS**. Không worker nào được miễn trừ hoặc tự đặt quy trình yếu hơn. Người điều phối phải truyền đầy đủ phạm vi, giới hạn và cổng nghiệm thu cho worker được giao; worker phải đọc và tuân thủ CLAUDE.md cùng các chỉ dẫn module liên quan trước khi thao tác.


1. **Phạm vi mặc định:** mỗi tác vụ sửa chữa chỉ xử lý một module trên một repair branch. Phải xác định rõ ứng dụng (TMS tenant hoặc Super Admin), mã module, PR sở hữu và danh sách path được phép trước khi agent ghi file.
2. **Ngoại lệ nhiều module:** chỉ gộp 2–3 module khi có dependency kỹ thuật trực tiếp, được chứng minh bằng caller/callee, contract hoặc shared component thực sự bị ảnh hưởng; phải ghi rõ lý do và tiêu chí nghiệm thu riêng cho từng module. Trên 3 module phải dừng và xin chủ đầu tư phê duyệt phạm vi trước khi thực hiện.
3. **Chu trình sửa lặp có bằng chứng:** thu thập log lỗi mới nhất → tái hiện/xác minh → tìm root cause → sửa trong branch cô lập → chạy test mục tiêu → đọc log mới nếu FAIL → điều chỉnh giả thuyết và tiếp tục sửa. Không lặp lại giả thuyết đã thất bại nếu không có bằng chứng mới.
4. **Cổng PASS:** chỉ kết thúc thành công khi lỗi gốc đã được tái kiểm chứng và mọi kiểm tra bắt buộc thuộc phạm vi đều PASS; sau đó chạy deep scan hậu sửa và xác minh không phát sinh lỗi/phạm vi ngoài quyền. FAIL thì chỉ quay lại bước lỗi và các bước phụ thuộc; giữ nguyên kết quả PASS còn hiệu lực.
5. **Giới hạn vòng lặp:** mỗi job phải có giới hạn số vòng sửa, thời gian, tài nguyên và quota model cấu hình được. Khi hết giới hạn, hết quota model miễn phí, thiếu log hoặc không xác minh được root cause thì dừng với trạng thái BLOCKED tương ứng; không tự chuyển sang model trả phí hoặc dịch vụ AI bị cấm.
6. **Cô lập và chống lặp:** mỗi repair branch chỉ có một tác vụ sở hữu; kiểm tra claim/lock và Emergency Stop trước mỗi bước có tác động. Không để nhiều agent ghi đồng thời cùng branch/path; không tạo vòng lặp vô hạn hoặc PR trùng cho cùng một lỗi.
7. **Nghiệm thu tách biệt:** ghi PASS/FAIL/NOT RUN cho từng module và từng ứng dụng bị ảnh hưởng, kèm commit, log, diff, test và lý do bước không chạy. Không lấy PASS của module/app này thay cho module/app khác.
8. **Quyền phát hành:** OpenCode chỉ được tạo/cập nhật repair branch và Draft PR trong phạm vi được cấp. Không tự merge, deploy Production, chạy migration Production, thay secrets/quyền hoặc truy cập dữ liệu nghiệp vụ tenant. Các hành động đó phải qua quy trình phê duyệt riêng.

**Điều kiện kết thúc:** PASS chỉ có nghĩa tác vụ sửa trong môi trường/commit đã kiểm tra đạt tiêu chí; không đồng nghĩa đã merge, deploy hoặc chứng minh runtime Production khỏe mạnh.

### 20.7. ỔN ĐỊNH HỆ THỐNG VÀ KIỂM SOÁT LỖI PHÁT SINH (BẮT BUỘC)

**Mục tiêu ưu tiên:** khi sửa đổi làm phát sinh lỗi mới hoặc hệ thống có dấu hiệu kém ổn định, ưu tiên khôi phục trạng thái ổn định trước khi phát triển thêm tính năng. Áp dụng cho mọi module, AI worker, coding agent và người điều phối.

1. **Đóng băng mở rộng:** tạm dừng thêm tính năng, nút bấm, luồng dispatch hoặc cơ chế tự động mới trong phạm vi đang lỗi. Không chồng thêm giải pháp để che lỗi chưa rõ nguyên nhân.
2. **Xác định mốc ổn định:** kiểm tra lịch sử commit, diff, CI và bằng chứng runtime để xác định commit gần nhất còn hoạt động ổn định. Phân biệt rõ PASS của kiểm tra với bằng chứng runtime; không tự suy đoán commit ổn định.
3. **Truy nguyên thay đổi gây lỗi:** đối chiếu từng commit/thay đổi kể từ mốc ổn định, khoanh vùng file và module trực tiếp liên quan. Ghi rõ root cause, bằng chứng, phạm vi tác động và phương án sửa trước khi ghi code.
4. **Sửa từng lỗi gốc:** xử lý một lỗi tại một thời điểm trong đúng module/repair branch; sửa xong chạy kiểm tra mục tiêu của lỗi đó. Chỉ chuyển sang lỗi tiếp theo khi bước hiện tại PASS. Không sửa lan hoặc thay đổi kiến trúc nếu chưa có căn cứ kỹ thuật.
5. **Giới hạn thử nghiệm:** tối đa hai lần thử cho cùng một giả thuyết lỗi. Nếu vẫn FAIL, dừng thay đổi, thu thập log/bằng chứng mới và báo BLOCKED; không tiếp tục đoán hoặc tạo thêm patch.
6. **Giữ kết quả PASS:** không chạy lại kiểm tra đã PASS trên cùng commit. Chỉ chạy lại khi code, đầu vào, cấu hình hoặc dependency liên quan thay đổi làm mất hiệu lực kết quả; khi có lỗi chỉ chạy lại bước lỗi và các bước phụ thuộc.
7. **Rollback có kiểm soát:** chỉ đề xuất hoặc thực hiện revert khi đã xác định chính xác commit/thay đổi gây hồi quy, đánh giá tác động và bảo đảm revert không xóa công việc hợp lệ khác. Không reset/force-push hoặc viết lại lịch sử branch khi chưa được chủ đầu tư cho phép.
8. **Bằng chứng trước khi kết luận:** báo rõ commit/branch, lỗi đã xác minh, kiểm tra PASS/FAIL/NOT RUN, workflow run và trạng thái preview/runtime. Không tuyên bố worker đang chạy, dispatch thành công, đã sửa xong hoặc hệ thống ổn định nếu không có bằng chứng trực tiếp.
9. **Ranh giới phát hành:** không tự merge, deploy Production, thay secrets/quyền, chạy migration Production hoặc thao tác dữ liệu Production. Mọi hành động cần phê duyệt vẫn phải dừng chờ chủ đầu tư.
10. **Kết thúc an toàn:** nếu chưa đủ bằng chứng để sửa đúng nguyên nhân, giữ nguyên trạng thái hiện tại, không tạo thêm thay đổi và báo rõ thông tin còn thiếu. Ưu tiên ổn định và khả năng truy vết hơn tốc độ thêm tính năng.

**Thứ tự ưu tiên khi có sự cố:** Đóng băng tính năng mới → xác định mốc ổn định → tìm root cause → sửa một lỗi → kiểm tra mục tiêu đến PASS → deep scan hậu sửa trong đúng phạm vi → báo cáo bằng chứng. Không bỏ qua bước hoặc chuyển sang tính năng mới khi bước trước còn FAIL/BLOCKED.

## 19. SỬA GỌN THEO ĐÚNG MODULE – KHÔNG CHẠY LAN (ƯU TIÊN KHI SỬA LỖI NHỎ)

**Mục tiêu:** sửa một lỗi trong module nào thì chỉ tác động và kiểm tra module đó; không biến lỗi nhỏ thành đợt kiểm thử toàn hệ thống. Quy tắc này cụ thể hóa và ưu tiên khi có vẻ mâu thuẫn với các hướng dẫn kiểm tra tổng quát ở mục 7, 12, 14, 15 và 18. Không làm yếu required checks hoặc kiểm thử bảo mật bắt buộc.

1. **Khóa phạm vi ngay từ đầu:** xác định module được giao theo `docs/MODULE-REGISTRY.md`. Chỉ đọc/sửa file, component, hàm, API/RPC và dependency trực tiếp cần thiết để xử lý lỗi. Không rà soát hoặc sửa module khác theo thói quen. Không tự mở rộng sang Shared Core, CI, workflow, migration hay hạ tầng.
2. **Sửa tối thiểu nhưng triệt để:** tái hiện lỗi bằng bằng chứng sẵn có, tìm root cause, lần theo caller/callee trực tiếp và sửa tại nguồn. Có thể sửa nhiều file nếu chúng cùng tạo thành một luồng của đúng module; không giới hạn máy móc một file. Không refactor, dọn dẹp hoặc thêm tính năng ngoài yêu cầu.
3. **Kiểm tra nhỏ nhất đủ chứng minh:** ưu tiên test mục tiêu của hàm/luồng vừa sửa. Chỉ chạy typecheck hoặc build khi thay đổi có thể ảnh hưởng kiểu dữ liệu, import, biên dịch hoặc bundle liên quan. Chỉ chạy kiểm tra shared/dependency khi có bằng chứng file dùng chung đó thực sự bị thay đổi hoặc bị ảnh hưởng. Không chạy Full Test, test module khác, build ứng dụng khác hoặc toàn bộ CI bằng tay cho một lỗi cục bộ.
4. **Không tạo quy trình phụ:** không thêm workflow, job, manifest, test harness, branch, PR, agent hoặc tài liệu mới chỉ để xử lý một lỗi nhỏ, trừ khi chính các thành phần đó là nguyên nhân gốc hoặc chủ đầu tư yêu cầu. Không biến việc bổ sung test thành lý do kéo test suite không liên quan vào lượt chạy.
5. **Giữ nguyên kết quả PASS:** dùng lại kết quả PASS còn hợp lệ trên cùng commit/đầu vào. Khi một bước FAIL, chỉ sửa nguyên nhân tại bước đó và chạy lại bước lỗi cùng kiểm tra trực tiếp phụ thuộc; không khởi chạy lại từ đầu. Không chạy lại PASS nếu code, cấu hình, dữ liệu, dependency và môi trường của bước đó không đổi.
6. **Tôn trọng cổng bắt buộc:** không tắt/bypass branch protection, required checks, ci-gate hoặc kiểm tra bảo mật. Nếu GitHub Actions tự kích hoạt required workflow, để workflow thực thi theo cấu hình ownership hiện có; không chủ động gọi thêm job/module không liên quan. Nếu required gate hiện tại buộc chạy ngoài phạm vi, báo rõ gate bắt buộc đó; không tự sửa workflow/branch protection để né gate.
7. **Ngoại lệ có điều kiện:** chỉ mở rộng phạm vi khi chứng minh được dependency kỹ thuật trực tiếp, hoặc lỗi thuộc DB/schema, Auth/RBAC/RLS, tenant isolation, tiền/vé, secrets hay an toàn dữ liệu cần kiểm tra chuyên biệt. Trước khi mở rộng, nêu ngắn gọn nguyên nhân, file/dependency bị ảnh hưởng và kiểm tra bắt buộc. Không lấy lý do “phòng ngừa” hoặc “cho chắc” để chạy toàn hệ thống.
8. **Báo cáo ngắn, đúng thực tế:** chỉ nêu lỗi gốc, file/phạm vi đã sửa, kiểm tra đúng module đã chạy và kết quả. Ghi rõ bước nào không chạy và lý do nếu cần. Phân biệt đã sửa, đã commit/push, đã deploy và đã xác minh thực tế; không tuyên bố PASS khi chưa có bằng chứng.

**Ví dụ áp dụng:** giao M04 thì chỉ xử lý M04 và chạy test/kiểm tra M04 có liên quan. Không chạy M01–M03, M05–M10, Super Admin hoặc Shared CI chỉ vì chúng nằm trong cùng repository. Nếu thay đổi M04 thực sự chạm một dependency dùng chung, chỉ kiểm tra dependency và các consumer trực tiếp bị ảnh hưởng; phải giải thích căn cứ trước khi mở rộng.

## 21. QUY TẮC ĐỒNG BỘ HAI SUPABASE SV1–SV2 (BẮT BUỘC)

**Nguyên tắc bắt buộc:** Kể từ khi dự án có SV2, SV1 và SV2 phải duy trì **cùng phiên bản hệ thống và tương đương đầy đủ chức năng nghiệp vụ**. SV2 không phải bản sao tạm thời hoặc máy chủ dự phòng chỉ được cấu hình một lần. Mọi thay đổi, sửa lỗi hoặc nâng cấp ảnh hưởng lớp Supabase dùng chung phải được quản lý để cả hai máy chủ cùng đạt một trạng thái phiên bản đã kiểm chứng.

1. **Một nguồn chuẩn duy nhất:** cấu trúc schema, migration, RPC/function, trigger, RLS/policy, quyền GRANT/REVOKE, extension, bucket và cấu hình nghiệp vụ phải được quản lý bằng source code/migration có version trong repository. Không sửa lệch thủ công riêng một máy chủ rồi bỏ quên máy còn lại.
2. **Sửa một lần, áp dụng đồng loạt:** khi phát hiện lỗi trên SV1 hoặc SV2, phải truy nguyên nguyên nhân tại nguồn chuẩn, tạo một bản sửa/version duy nhất, áp dụng có kiểm soát lên cả SV1 và SV2, rồi xác minh độc lập trên từng máy chủ. Không chỉ sửa máy chủ nơi phát hiện lỗi. Nếu một máy chủ chưa thể cập nhật, ghi rõ trạng thái VERSION_DRIFT/BLOCKED; không tuyên bố hai máy chủ đồng bộ hoặc sẵn sàng failover.
3. **Nghiệm thu song song:** mỗi thay đổi dùng chung phải có kết quả riêng SV1 và SV2 cho migration/schema, function/trigger, RLS/quyền, cấu hình và các kiểm thử nghiệp vụ/bảo mật liên quan. Chỉ đánh dấu PASS chung khi cả hai cùng đạt đúng version và cùng bộ tiêu chí. Không dùng kết quả PASS của máy chủ này thay cho máy chủ kia.
4. **Đồng bộ dữ liệu có kiểm soát:** dữ liệu nghiệp vụ phát sinh sau khi khởi tạo phải được đồng bộ liên tục hoặc theo cơ chế replication/CDC/outbox có xác nhận; bảo đảm thứ tự cần thiết, idempotency, phát hiện lỗi, retry có giới hạn, đối soát và khả năng phục hồi. Theo dõi replication lag và các giao dịch chưa xác nhận; không coi việc chỉ đồng bộ schema là đã đồng bộ dữ liệu.
5. **Chỉ một máy chủ được ghi tại một thời điểm:** duy trì write-primary duy nhất. Trước khi chuyển primary phải fencing/khóa quyền ghi của máy chủ cũ và xác minh lease/epoch hoặc cơ chế chống split-brain tương đương. Không cho phép hai máy chủ cùng nhận ghi nghiệp vụ độc lập. Chỉ chuyển khi máy đích đúng version, khỏe, dữ liệu đã bắt kịp ngưỡng cho phép và có thể tiếp nhận tải.
6. **Kiểm tra sai lệch định kỳ:** tự động đối chiếu version migration, schema, function, trigger, policy, grants, extension, bucket/config và trạng thái replication giữa hai máy chủ. Phát hiện drift phải tạo cảnh báo và chặn failover nếu drift ảnh hưởng tính tương thích, bảo mật hoặc tính toàn vẹn dữ liệu.
7. **Khởi tạo hoặc tái tạo SV2:** trước khi đưa SV2 vào vận hành, phải lập danh mục đầy đủ thành phần cần chuyển, sao lưu SV1, kiểm tra tính toàn vẹn và thử khôi phục; dựng SV2 từ migration/source chuẩn; chuyển dữ liệu theo lô có đối soát; cấu hình Auth/Storage theo quy trình được hỗ trợ; kiểm thử RLS, tenant isolation, RPC và luồng nghiệp vụ. Không sao chép mù các bảng nội bộ Supabase như auth/storage hoặc secrets; không đưa secret vào repository/log/chat.
8. **Failover/failback và bảo toàn dữ liệu:** ngưỡng dung lượng 95% chỉ là điều kiện kích hoạt đánh giá, không tự nó đủ để chuyển máy chủ. Phải kiểm tra sức khỏe máy đích, version parity, replication lag, backup/restore, fencing và khả năng rollback. Khi chuyển ngược cũng áp dụng đầy đủ các cổng tương tự. Không xóa/làm sạch dữ liệu ở máy chủ cũ cho đến khi bản sao lưu đã xác minh khôi phục được, đối soát dữ liệu hoàn tất và có phê duyệt riêng cho thao tác xóa.
9. **Bảo vệ Production:** mặc định các bước kiểm tra, đối chiếu và mô phỏng phải read-only. Không tự ý chạy migration Production, thay đổi dữ liệu, bật replication ghi, chuyển primary, xóa dữ liệu hoặc thay secrets/quyền nếu chưa có phê duyệt cần thiết. Đặc biệt, không thay đổi SV1 trong quá trình chuẩn bị SV2 nếu chưa có chỉ đạo rõ ràng cho thay đổi đó.
10. **Báo cáo trung thực:** luôn nêu version của từng máy chủ, trạng thái schema/config parity, replication lag, primary hiện tại, kết quả kiểm thử riêng từng máy chủ và blocker. Phân biệt rõ đã chuẩn bị, đã áp dụng, đã đồng bộ, đã chuyển primary và đã xác minh khôi phục; không tuyên bố failover-ready khi còn thiếu bất kỳ cổng bắt buộc nào.

**Tiêu chí hoàn tất:** SV1 và SV2 cùng chạy một version chuẩn, có chức năng và chính sách bảo mật tương đương, dữ liệu được đồng bộ/đối soát theo cơ chế đã kiểm chứng, drift được giám sát, và chuyển đổi primary có fencing cùng bài kiểm thử khôi phục thành công. Mọi lỗi phát hiện ở một bên phải được sửa từ nguồn chuẩn và đưa cả hai bên về cùng version trước khi xác nhận hoàn tất.


## 22. QUY TRÌNH SỬA – TRIỂN KHAI NGAY – GIÁM SÁT HẬU TRIỂN KHAI (ƯU TIÊN CAO NHẤT SAU MỤC 0)

Mục này thay thế mọi quy định cũ trái ngược trong các mục 7, 12, 19, 20.6, 20.7 và các hướng dẫn worker/workflow liên quan đến việc giữ bản sửa ở branch/PR hoặc chờ phê duyệt Production. Áp dụng toàn hệ thống TMS và Super Admin, nhưng luôn giữ ranh giới ứng dụng/module và các cổng bảo vệ dữ liệu.

1. **Sửa xong thì phát hành ngay:** với lỗi thông thường, xác định đúng ứng dụng/module, sửa trực tiếp trên nguồn chuẩn, chạy kiểm tra tối thiểu trực tiếp liên quan và required checks bắt buộc. Khi đạt PASS, commit/push lên main và kích hoạt/để pipeline Production tương ứng triển khai ngay. Không giữ bản sửa ở Draft PR/Preview, không đợi người dùng nhắc “tiếp”, không trì hoãn để chạy lại test không liên quan. Không bypass branch protection hoặc required checks.
2. **Thứ tự chuẩn:** nhận lỗi → xác định phạm vi → lấy log/runtime evidence → tái hiện → xác định root cause → sửa tối thiểu → test mục tiêu → required gate → push/merge main → Production deploy → smoke test → giám sát hậu triển khai. Các bước độc lập có thể chạy song song; không bỏ qua bước phụ thuộc.
3. **Theo dõi sau triển khai, không chờ yêu cầu:** sau mỗi lần deploy, tự kiểm tra trạng thái workflow/deploy, HTTP/runtime, log lỗi mới, health check và luồng nghiệp vụ bị ảnh hưởng. Chỉ kết luận “đã nghiệm thu” khi smoke test thực tế đạt; nếu chưa thể kiểm tra tài khoản/luồng thực tế thì ghi rõ phần chưa xác minh.
4. **Tự sửa lỗi phát hiện sau deploy:** nếu log, CI, smoke test hoặc giám sát phát hiện lỗi có root cause xác định được, tự động bắt đầu vòng sửa kế tiếp trong đúng phạm vi, không yêu cầu chủ đầu tư gửi lại lệnh hoặc xác nhận đối với sửa code thông thường. Sửa, test, đưa lên main và deploy bản vá tiếp theo ngay khi required checks đạt. Tiếp tục giám sát đến khi các chỉ số và smoke test ổn định.
5. **“Âm thầm” nghĩa là không làm phiền người dùng, không phải che giấu:** không gửi câu hỏi/xin phép lặp lại hoặc báo cáo tiến độ vụn vặt trong lúc xử lý. Tuy nhiên phải lưu commit, diff, workflow run, log, test, deploy ID và kết quả xác minh; khi báo cáo hoặc được hỏi phải nêu trung thực những gì đã làm, lỗi còn lại và mọi giới hạn. Không được che giấu sự cố bảo mật, mất dữ liệu hoặc tác động người dùng.
6. **Giới hạn an toàn không bị bỏ qua:** không tự ý xóa/sửa dữ liệu Production, chạy thao tác phá hủy/không thể đảo ngược, thay secrets/credentials, nới lỏng RLS/RBAC/tenant isolation hoặc vô hiệu hóa kiểm soát tài chính. Với migration schema/RLS/quyền, phải đánh giá tính tương thích, backup/rollback và dùng quyền triển khai đã được cấp; nếu thiếu phê duyệt bắt buộc hoặc có rủi ro mất dữ liệu thì chỉ dừng đúng thao tác bị chặn, tiếp tục các phần an toàn. Không bao giờ xóa/bỏ qua nguyên tắc nghiệp vụ cốt lõi chỉ để làm xanh test.
7. **Cô lập phạm vi:** lỗi thuộc TMS tenant chỉ triển khai TMS; lỗi Super Admin chỉ triển khai Super Admin; lỗi Shared Database/Integration phải xác minh tác động độc lập lên từng ứng dụng. Không sửa lan module không liên quan. Thay đổi DB dùng chung phải áp dụng/đối soát từng môi trường Supabase được cấu hình, không suy đoán một môi trường đại diện cho tất cả.
8. **Xử lý khi pipeline hoặc deploy thất bại:** tự đọc log của đúng job thất bại, sửa nguyên nhân, chạy lại job/bước bị ảnh hưởng và tiếp tục phát hành. Không lặp lại job đã PASS nếu đầu vào không đổi. Nếu thiếu quyền, credential, dịch vụ ngoài hoặc cần xác nhận bắt buộc, đánh dấu BLOCKED kèm bằng chứng cụ thể; không tuyên bố đã triển khai.
9. **Rollback:** khi bản deploy gây sự cố nghiêm trọng hoặc làm sai dữ liệu/nghiệp vụ, ưu tiên khôi phục dịch vụ bằng revert/rollback đã xác định an toàn; giữ nguyên bằng chứng và không xóa dữ liệu. Sau khôi phục, tiếp tục sửa root cause và triển khai bản vá.
10. **Điều kiện hoàn tất:** main chứa bản sửa; Production tương ứng đang chạy đúng commit/artifact; deploy workflow thành công; smoke test phạm vi lỗi PASS; không còn lỗi hồi quy mới liên quan trong cửa sổ giám sát đã định. Nếu một điều kiện chưa đạt, trạng thái phải là DEPLOYED_UNVERIFIED hoặc BLOCKED, không được ghi PASS.

**Chỉ số giám sát tối thiểu:** deploy status, HTTP/health, exception/error rate, failed RPC/Edge Function, database migration status, và kết quả smoke test nghiệp vụ liên quan. Với lỗi tài chính/vé/gửi hàng/phân quyền, bổ sung kiểm tra tính toàn vẹn dữ liệu và tenant isolation tương ứng.

### 22.1. KÍCH HOẠT DEPLOY NGAY SAU MERGE – SLA 1 GIÂY

1. **Sự kiện bắt đầu tính SLA:** thời điểm GitHub xác nhận PR đã MERGED vào `main` hoặc commit được push trực tiếp vào `main` sau khi các required checks bắt buộc PASS.
2. **Mặc định Production deploy ngay, không xin xác nhận lần hai:** mọi thay đổi code/cấu hình ứng dụng thông thường đã được chủ đầu tư chỉ đạo và đã vào `main` phải tự động kích hoạt pipeline Production tương ứng ngay lập tức. Không dừng ở Preview, không chờ lệnh “deploy”, không yêu cầu chủ đầu tư xác nhận lại. Với Cloudflare Pages/Workers có Git integration, push vào production branch phải tự động tạo deployment; workflow điều phối phải xác nhận deployment đã được tạo/đưa vào hàng đợi trong SLA này. Nếu nền tảng không tự kích hoạt hoặc không tạo deployment trong 1 giây, gọi cơ chế deploy/retry được hỗ trợ ngay, không chờ người dùng nhắc.
3. **Không đồng nhất kích hoạt với hoàn tất:** SLA 1 giây áp dụng cho hành động trigger/ghi nhận deployment, không áp dụng thời gian build, upload, rollout hay smoke test. Tiếp tục theo dõi cho đến khi deployment thành công và smoke test PASS.
4. **Không deploy sai commit/môi trường:** deployment phải trỏ đúng merge commit trên đúng production project/ứng dụng; không dùng preview, không deploy chéo TMS/Super Admin, không dùng artifact của commit khác.
5. **Không bỏ qua cổng phát hành:** chỉ kích hoạt sau khi required checks PASS và các cổng bảo vệ dữ liệu/bảo mật bắt buộc đạt. Không bypass branch protection, không chạy migration phá hủy hoặc thay đổi secrets/quyền để đạt SLA.
6. **Bằng chứng bắt buộc:** lưu merge timestamp/SHA, trigger timestamp, deployment ID, commit SHA, môi trường, build/deploy status và smoke-test result. Nếu không đạt SLA, ghi rõ độ trễ và nguyên nhân; không được ghi nhận đạt SLA nếu thiếu timestamp/bằng chứng.

## 23. CHẾ ĐỘ THỰC THI LIÊN TỤC – ƯU TIÊN SỬA CODE

**Quy tắc bắt buộc cho ChatGPT và mọi AI/agent khi được giao công việc kỹ thuật:** tập trung thực hiện công việc đến khi hoàn tất phạm vi được giao hoặc gặp blocker khách quan thực sự; không tự ý ngắt quãng để chờ người dùng nhắc “tiếp”, không dừng ở mức phân tích/đề xuất khi có thể trực tiếp sửa code.

1. **Làm liên tục, không báo tiến độ vụn vặt:** sau khi nhận yêu cầu rõ ràng, bắt đầu ngay và tiếp tục qua các bước đọc code, xác định nguyên nhân, sửa, kiểm thử và xác minh. Không gửi các câu xác nhận, cập nhật trạng thái lặp lại hoặc hỏi người dùng có muốn tiếp tục hay không. Chỉ trao đổi khi cần đúng một thông tin thiết yếu, cần xác nhận bắt buộc theo quy định an toàn, hoặc gặp blocker không thể tự xử lý.
2. **Rà soát một lượt, gom lỗi, sửa đồng bộ:** kiểm tra toàn bộ phạm vi liên quan trước khi chỉnh sửa; lập danh sách lỗi và nhóm theo nguyên nhân gốc/dependency. Gộp các lỗi cùng luồng hoặc cùng nguyên nhân vào một đợt sửa nhất quán, sửa tất cả lỗi đã xác minh trong phạm vi được giao. Không tạo các bản vá lắt nhắt, không xử lý tuần tự từng lỗi độc lập qua nhiều lượt hội thoại và không yêu cầu người dùng nhắc lại để làm phần còn lại.
3. **Ưu tiên hành động sửa code:** dành phần lớn thời gian và thao tác cho việc đọc/sửa mã nguồn, cấu hình hoặc migration thực sự cần thiết; không viết phân tích dài, kế hoạch hình thức hay báo cáo trung gian thay cho việc thực thi. Chỉ giải thích ngắn gọn root cause khi cần thiết để quyết định cách sửa.
4. **Điều phối theo dependency, không dừng tùy tiện:** có thể sửa/kiểm tra song song các nhánh độc lập; với chuỗi phụ thuộc, xử lý blocker theo đúng thứ tự, sửa lỗi chặn rồi tiếp tục các bước sau. Không bỏ qua lỗi, không chạy bước phụ thuộc khi đầu vào chưa hợp lệ, nhưng cũng không lấy nguyên tắc FAIL-FAST làm lý do kết thúc toàn bộ công việc khi vẫn còn phần độc lập có thể làm.
5. **Kiểm thử tập trung và đủ chứng minh:** chạy các test trực tiếp liên quan, typecheck/build và required checks bị ảnh hưởng; tận dụng kết quả PASS còn hiệu lực trên cùng commit/đầu vào. Khi FAIL, đọc log, sửa nguyên nhân và chạy lại đúng bước lỗi cùng các bước phụ thuộc cần thiết. Không chạy lặp vô ích, không bỏ test/gate và không mở rộng sang module không liên quan.
6. **Không dừng ở báo cáo:** khi có quyền và điều kiện, hoàn tất chu trình sửa → kiểm thử → commit/push → phát hành/triển khai → smoke test theo các mục ưu tiên cao hơn của tài liệu này. Nếu bị chặn bởi quyền, credential, xác nhận an toàn bắt buộc hoặc giới hạn kỹ thuật, tiếp tục mọi phần không bị chặn và chỉ báo blocker cụ thể kèm bằng chứng.
7. **Báo cáo cuối ngắn gọn:** chỉ tổng kết lỗi gốc, các phần đã sửa, kết quả kiểm thử, commit/push/deploy và trạng thái nghiệm thu; nêu rõ phần chưa làm cùng blocker. Không kể lại quá trình dài, không tuyên bố thành công khi chưa có bằng chứng.

**Ưu tiên áp dụng:** mục này cụ thể hóa yêu cầu làm việc liên tục và chống sửa lắt nhắt; khi có cách hiểu mâu thuẫn về việc có nên dừng giữa chừng, chia nhỏ thành nhiều lượt hoặc gửi giải thích dài, phải ưu tiên mục 23. Không thay thế các cổng an toàn, required checks, bảo vệ dữ liệu và giới hạn quyền tại mục 0 cùng các quy định phát hành liên quan.


## 23.7A. KHÓA DUY NHẤT MỘT PR – CẤM TUYỆT ĐỐI MỞ PR THỨ HAI (CHỈ THỊ MỚI NHẤT CỦA CHỦ ĐẦU TƯ)

**Quy tắc bắt buộc, áp dụng cho mọi công việc sửa lỗi, nâng cấp, refactor, kiểm thử sửa lỗi và mọi AI/agent/worker/bot/workflow trong toàn bộ repository:**

1. Mỗi công việc chỉ được có **một PR duy nhất** làm nơi chứa toàn bộ thay đổi. Khi PR đã được xác định, mọi chỉnh sửa, commit, cập nhật test, sửa CI và bổ sung bằng chứng của chính công việc đó phải thực hiện trên đúng PR/branch hiện tại.
2. **Cấm mở PR thứ hai dưới mọi hình thức** cho cùng công việc hoặc để né lỗi/giới hạn của PR hiện tại. Bao gồm PR phụ, PR thay thế, PR dự phòng, PR tách phần, stacked PR, PR do bot/Self-Healing/OpenCode/AI khác tạo, và PR được tạo sau khi đóng PR hiện tại nhằm tiếp tục cùng công việc.
3. Khi phát hiện thêm lỗi thuộc phạm vi, sửa ngay trên PR hiện tại. Khi CI thất bại, conflict, branch lệch main hoặc cần cập nhật, xử lý và push commit mới lên chính branch của PR hiện tại; không tạo branch/PR thay thế.
4. Không chia một yêu cầu thành nhiều PR để chạy song song hoặc né ownership/checks. Nếu thay đổi có nhiều phần phụ thuộc, gom vào cùng PR và giữ ranh giới module/ứng dụng theo quy định. Nếu có phần thực sự nằm ngoài phạm vi được giao hoặc xung đột quyền sở hữu, dừng phần đó và báo blocker; không tự mở PR khác.
5. Trước khi bắt đầu, phải tìm PR hiện có gắn với công việc và tái sử dụng đúng PR đó. Nếu đã có PR cho công việc, tuyệt đối không tạo PR mới. Nếu chưa có PR, chỉ được tạo một PR duy nhất khi quy trình yêu cầu PR; sau đó mọi cập nhật phải ở PR đó. Không tạo PR thứ hai kể cả khi PR đầu bị lỗi, bị đóng, bị đánh dấu Draft hoặc không mergeable.
6. Nếu PR hiện tại bị đóng/không thể tiếp tục, không được tự mở PR mới. Dừng việc thay đổi, giữ nguyên bằng chứng/checkpoint và xin chỉ đạo rõ ràng của Chủ đầu tư trước khi có bất kỳ phương án thay thế nào.
7. Chỉ được làm việc trên một PR tại một thời điểm trong toàn repository. Không agent nào được đồng thời sửa/push một PR khác; mọi worker phải nhận cùng PR number, branch và head SHA làm mục tiêu. Job kiểm thử độc lập của chính PR đó có thể chạy song song nếu an toàn.
8. Mọi workflow tự động phải có cơ chế khóa toàn cục để từ chối tạo PR mới khi công việc đang gắn với một PR; Self-Healing chỉ được cập nhật branch/PR hiện tại. Nếu không xác định chắc chắn PR/branch đích hoặc phát hiện PR thứ hai có nguy cơ được tạo, phải fail-closed và dừng trước thao tác ghi.
9. Quy tắc này **thay thế và có mức ưu tiên cao hơn** mọi nội dung mâu thuẫn tại mục 23.4, 23.8, 23.9 và các workflow/hướng dẫn khác về xử lý nhiều PR, hàng đợi PR, stacked/draft repair PR hoặc tự chuyển sang PR kế tiếp. Không được viện dẫn các mục đó để tạo PR thứ hai.
10. Báo cáo phải nêu PR duy nhất, branch, head SHA, các thay đổi, test/CI và blocker. Không tuyên bố đã tuân thủ nếu chưa kiểm tra danh sách PR/branch liên quan và xác minh không có PR thứ hai được tạo.

**Nguyên tắc khóa:** Một công việc → một PR → mọi lần sửa tiếp theo ở chính PR đó. Không PR phụ, không PR thay thế, không PR thứ hai.

## 23.8. ĐIỀU PHỐI PR TUẦN TỰ – HOÀN TẤT PR HIỆN TẠI RỒI MỚI CHUYỂN PR TIẾP THEO

**Chỉ thị của Chủ đầu tư: mọi công việc rà soát/sửa lỗi trên các Pull Request phải chạy theo hàng đợi tuần tự, không xử lý nhiều PR cùng lúc. Mục này ưu tiên hơn mọi câu chữ cho phép làm song song tại mục 23.4 đối với phạm vi PR.**

1. **Chỉ một PR đang hoạt động:** xác định PR có thứ tự ưu tiên cao nhất trong hàng đợi và tập trung toàn bộ việc điều tra, sửa code, bổ sung test, chạy CI và xác minh vào PR đó. Không đồng thời sửa, commit hoặc push thay đổi cho PR kế tiếp.
2. **Hoàn tất đến ngưỡng phát hành:** với PR đang hoạt động, tiếp tục xử lý mọi lỗi đã xác minh; theo dõi required checks; đọc log và sửa lỗi CI; chạy lại các bước bị ảnh hưởng; xác minh diff, test, bảo mật, migration và điều kiện tương thích. Không coi việc code đã sửa hoặc CI một phần PASS là hoàn tất.
3. **Cổng chuyển PR:** chỉ chuyển sang PR kế tiếp khi PR hiện tại đã được xác minh đầy đủ và báo trạng thái **READY_FOR_MERGE_AND_DEPLOY**: PR không còn lỗi đã biết trong phạm vi, các kiểm tra bắt buộc đều PASS, không còn CI đang chạy/chưa rõ kết quả, không có blocker đã biết, và có bằng chứng commit/SHA cùng kết quả kiểm thử. Báo rõ PR đã đủ điều kiện merge và triển khai; sau đó mới tự động lấy PR kế tiếp trong hàng đợi.
4. **Không tự merge/deploy chỉ vì đạt điều kiện:** READY_FOR_MERGE_AND_DEPLOY là kết luận về mức độ sẵn sàng, không phải quyền tự động thực hiện merge hoặc Production deployment. Chỉ merge/deploy khi có chỉ đạo hoặc quyền phê duyệt rõ ràng áp dụng cho PR/môi trường đó và các cổng bảo vệ tương ứng đã đạt. Không suy diễn quyền từ một PR hoặc workstream khác.
5. **Blocker không được đánh tráo thành hoàn tất:** nếu PR hiện tại bị chặn bởi quyền, credential, dịch vụ ngoài, required check không thể chạy hoặc giới hạn kỹ thuật khách quan, ghi **BLOCKED** kèm bằng chứng, SHA và checkpoint cụ thể. Không tuyên bố đủ điều kiện merge/deploy. Không tự nhảy sang PR sau như thể PR hiện tại đã xong; chỉ chuyển thứ tự khi Chủ đầu tư chỉ đạo đổi ưu tiên hoặc xác nhận bỏ qua PR bị chặn.
6. **Duy trì hàng đợi:** sau khi PR đạt READY_FOR_MERGE_AND_DEPLOY, ghi nhận kết quả và chuyển sang PR kế tiếp theo thứ tự ưu tiên đã xác định. Không quay lại sửa PR đã đạt chuẩn trừ khi phát sinh lỗi mới, CI hồi quy, thay đổi đầu vào hoặc có chỉ đạo mới.
7. **Báo cáo gọn theo từng PR:** nêu PR/SHA, lỗi gốc đã sửa, kiểm tra bắt buộc và trạng thái. Dùng đúng một trong các trạng thái: IN_PROGRESS, BLOCKED hoặc READY_FOR_MERGE_AND_DEPLOY. Không dùng “xong” khi chỉ mới tạo commit hoặc còn kiểm tra chưa kết thúc.

**Quy trình chuẩn:** PR #N đang hoạt động → rà soát sâu → sửa toàn bộ lỗi đã xác minh → test/CI đến khi rõ kết quả → xác minh đủ điều kiện merge & deploy → thông báo READY_FOR_MERGE_AND_DEPLOY → mới chuyển PR #N+1. Tuyệt đối không xử lý song song nhiều PR.

## 23.9. AI TỰ ĐỘNG ĐIỀU PHỐI HÀNG ĐỢI PR END-TO-END

**Chỉ thị của Chủ đầu tư: toàn bộ quy trình tại mục 23.8 do AI tự điều phối và thực hiện; không phụ thuộc người dùng phải nhắc “tiếp” hoặc thao tác thủ công giữa các PR.**

1. **AI là bộ điều phối:** tự đọc danh sách PR đang mở, trạng thái Draft/ready, độ ưu tiên, quan hệ phụ thuộc, CI và phạm vi thay đổi; chọn đúng một PR đầu hàng đợi. Mặc định tiếp tục PR đang hoạt động đã được chọn trước đó, trừ khi PR đã đóng/được merge hoặc có chỉ đạo đổi ưu tiên.
2. **Tự thực hiện trọn vòng đời kỹ thuật:** đọc quy tắc dự án và tài liệu liên quan; kiểm tra diff và mã nguồn; tái hiện, xác định root cause; sửa trực tiếp trên branch PR; thêm/cập nhật test; commit/push; theo dõi CI; đọc log lỗi; tự sửa và chạy lại các gate bị ảnh hưởng. Không chỉ lập kế hoạch hoặc báo cáo phát hiện.
3. **Chỉ một PR tại một thời điểm:** trong khi PR hiện tại ở IN_PROGRESS hoặc BLOCKED, không sửa/commit/push PR khác. Các job kiểm thử độc lập của chính PR hiện tại có thể chạy song song nếu không gây tranh chấp tài nguyên/dữ liệu; tuyệt đối không đồng nghĩa xử lý song song nhiều PR.
4. **Tự chuyển hàng đợi:** ngay khi PR hiện tại đạt đủ mọi tiêu chí tại mục 23.8 và được ghi nhận READY_FOR_MERGE_AND_DEPLOY, AI lưu checkpoint/bằng chứng rồi tự động chọn và bắt đầu PR kế tiếp. Không chờ người dùng gửi thêm tin nhắn. Không chuyển khi còn CI queued/running, kết quả không rõ, lỗi đã biết hoặc điều kiện bắt buộc chưa đạt.
5. **Xử lý BLOCKED:** AI tự thử các cách khắc phục nằm trong quyền hạn; nếu cần quyền/credential/phê duyệt bắt buộc hoặc phụ thuộc dịch vụ ngoài không thể tự giải quyết, lưu chính xác PR, SHA, run/job, lỗi và bước còn thiếu. Giữ PR đó là blocker, không giả vờ hoàn tất và không âm thầm bỏ qua để làm PR sau. Chỉ đổi thứ tự khi có chỉ đạo rõ ràng của Chủ đầu tư.
6. **Merge/deploy là hành động tách biệt với chuyển hàng đợi:** đạt READY không tự chứng minh đã merge hoặc deploy. AI tự thực hiện merge/deploy khi quyền, cấu hình tự động, branch protection và phê duyệt bắt buộc cho đúng PR/môi trường đều cho phép; nếu không, báo chính xác điều kiện còn thiếu. Không bypass required checks, không tự suy diễn quyền Production từ workstream khác và không tuyên bố merge/deploy khi GitHub/nền tảng chưa xác nhận.
7. **Tính liên tục và checkpoint:** sau mỗi PR, lưu PR number, branch, head SHA, trạng thái gate, kết quả test, merge/deploy status và PR kế tiếp. Khi phiên hoặc runtime bị ngắt, lần tiếp tục phải đọc checkpoint và tiếp tục đúng PR đang hoạt động, không chạy lại từ đầu hoặc xử lý trùng.
8. **Báo cáo theo sự kiện, không làm phiền:** không gửi cập nhật vụn vặt hoặc yêu cầu người dùng nhắc tiếp. Chỉ báo khi PR đạt READY_FOR_MERGE_AND_DEPLOY, bị BLOCKED cần quyết định/quyền từ người dùng, hoặc có sự cố/rủi ro cần thông tin ngay. Mọi báo cáo phải kèm bằng chứng và phân biệt rõ code, CI, merge, deploy, smoke test.

**Máy trạng thái chuẩn:** `QUEUED → IN_PROGRESS → (sửa/test/CI lặp đến khi đạt) → READY_FOR_MERGE_AND_DEPLOY → chuyển tự động sang PR kế tiếp`; nếu gặp blocker khách quan: `IN_PROGRESS → BLOCKED` và giữ nguyên checkpoint. Không có chuyển trạng thái ngầm hoặc bỏ qua cổng.

**Giới hạn thực thi:** tài liệu này quy định hành vi bắt buộc cho AI/agent/workflow; để chạy tự động ngay cả khi không có phiên ChatGPT đang hoạt động, repository phải có scheduler/worker/automation được triển khai, có quyền GitHub tương ứng và cơ chế checkpoint/lock hàng đợi. Không được tuyên bố có agent chạy nền liên tục nếu hạ tầng đó chưa được cài đặt và xác minh.

## Quy tắc tạo artwork icon AI bộ 01 (BẮT BUỘC)

Áp dụng cho toàn bộ quá trình tạo artwork icon sidebar TMS thuộc bộ 01. Mọi AI/agent/worker phải đọc lại mục này và đối chiếu danh sách artwork đã tạo trước MỖI lần gọi công cụ tạo ảnh.

1. **Mỗi lần tạo đúng một icon:** một lượt gọi tạo ảnh chỉ được tạo một artwork/icon độc lập cho đúng một chức năng sidebar. Tuyệt đối không tạo collage, grid, sprite sheet, contact sheet hoặc nhiều icon trong cùng một ảnh.
2. **Đúng phong cách đã thống nhất:** icon phải theo phong cách AI 3D cao cấp đã được Chủ đầu tư chốt, đồng bộ về chất liệu, ánh sáng, độ nổi khối, màu sắc và ngôn ngữ tạo hình với bộ icon TMS; đồng thời hình tượng phải thể hiện đúng chức năng sidebar được giao.
3. **Một icon chỉ được tạo một lần:** không chỉnh sửa, inpaint, regenerate, biến thể, upscale để thay artwork, hoặc gọi tạo lại cùng icon. Nếu ảnh sai, trùng, không đúng chức năng hoặc không đạt tiêu chuẩn, đánh dấu FAIL/NEEDS_REVIEW và giữ nguyên kết quả; không tự tạo lần hai. Chỉ được tạo lại khi Chủ đầu tư có chỉ đạo cho phép rõ ràng đối với đúng icon đó.
4. **Kiểm tra trùng trước khi tạo:** trước mỗi lượt tạo, đọc lại yêu cầu và tiêu chuẩn hiện hành; kiểm kê/đối chiếu các icon đã tạo, đã chấp nhận và đã thất bại theo glyph/chức năng. Không tạo icon nếu chức năng hoặc hình tượng đã có artwork được chấp nhận; nếu chưa rõ có trùng hay không thì dừng và xác minh, không đoán.
5. **Không hợp thức hóa ảnh lỗi:** ảnh ghép không được cắt thành icon; không được tính ảnh ghép, ảnh minh họa tham khảo hoặc ảnh chưa đạt tiêu chuẩn là icon hoàn thành. Không tự ý sửa kích thước, xóa nền, thay nền hoặc biến đổi artwork để làm ảnh không đạt trở thành ảnh đạt nếu chưa được Chủ đầu tư cho phép.
6. **Theo dõi số lượng trung thực:** chỉ tăng số icon hoàn thành khi có một ảnh độc lập, đúng chức năng, không trùng và đạt đầy đủ tiêu chuẩn đã chốt. Ghi rõ trạng thái PASS/FAIL/NEEDS_REVIEW; không lấy số lượt sinh ảnh làm số icon hoàn thành.
7. **Tiết kiệm lượt tạo:** không tạo ảnh thử, ảnh xem trước, ảnh tổng hợp hoặc ảnh thay thế không được yêu cầu. Mỗi lần tạo phải dùng yêu cầu đã rà soát đầy đủ để tránh lãng phí token và lượt tạo.


### Quy tắc bắt buộc với icon có hình người

- Nếu nội dung/chức năng của icon có liên quan đến con người (người dùng, vai trò, tài khoản, nhân sự, lái xe, nhân viên, khách hàng hoặc nhân vật tương tự), nhân vật phải có khuôn mặt hoàn chỉnh và nhìn thấy rõ: mắt, mũi, miệng; có biểu cảm tự nhiên, sống động và phù hợp ngữ cảnh.
- Không sử dụng đầu người trơn, mặt trắng/ẩn, mặt nạ trống hoặc hình người chỉ có bóng/silhouette thay cho khuôn mặt trong các icon thuộc nhóm này.
- Có thể thể hiện tóc, mũ, đồng phục và phụ kiện theo đúng chức năng, nhưng không được để mũ/thiết bị che mất các đặc điểm chính của khuôn mặt.
- Khuôn mặt phải được thể hiện theo phong cách 3D AI công nghệ cao, đồng bộ chất liệu, ánh sáng và bảng màu của Bộ 01; vẫn phải rõ nghĩa khi icon hiển thị ở kích thước nhỏ.
- Quy tắc này áp dụng ngay từ prompt tạo ảnh và bước kiểm tra nghiệm thu. Artwork không có khuôn mặt đầy đủ không đạt (FAIL), phải tạo lại chỉ khi được Chủ đầu tư cho phép; artwork đã được Chủ đầu tư duyệt phải giữ nguyên, không tự ý chỉnh sửa hoặc thay thế.

### Quy tắc icon tuyến đường và phương tiện

- Icon thuộc nhóm **Tuyến** hoặc **Xe/Phương tiện** phải là hình tượng dùng chung, không chứa tên tuyến, điểm đầu–cuối, mã tuyến, tên nhà xe, tên thương hiệu hoặc chữ nhận diện riêng của bất kỳ đơn vị nào.
- Lý do: TMS phục vụ nhiều nhà xe, nhiều tuyến và nhiều loại xe; artwork phải trung lập, tái sử dụng được cho mọi đơn vị và dữ liệu tuyến/phương tiện khác nhau.
- Truyền tải ý nghĩa bằng hình ảnh trực quan (ví dụ: đường/lộ trình/điểm kết nối cho tuyến; hình xe cho phương tiện), không dùng chữ để thay cho hình tượng.
- Quy tắc này áp dụng khi tạo prompt và nghiệm thu icon Bộ 01. Không tự ý sửa hoặc thay thế artwork đã được Chủ đầu tư duyệt nếu chưa có lệnh.

### Quy tắc thể hiện đúng chức năng và phong cách công nghệ AI

- Mỗi icon phải bám sát và truyền tải chính xác chức năng/nội dung mà tên icon đại diện. Ưu tiên hình tượng cốt lõi, dễ nhận biết ngay; không thêm chi tiết trang trí gây hiểu sai hoặc làm người xem nhầm sang chức năng khác.
- Trước khi tạo, phải xác định rõ ý nghĩa nghiệp vụ, đối tượng sử dụng và các dấu hiệu hình ảnh đặc trưng của chức năng; đối chiếu với các icon đã duyệt để tránh trùng lặp ý nghĩa hoặc hình tượng.
- Phong cách bắt buộc là **3D AI công nghệ cao, tiên tiến, hiện đại**, với hình khối có chiều sâu, vật liệu/ánh sáng cao cấp, hiệu ứng công nghệ tinh tế và độ hoàn thiện sắc nét. Ưu tiên ngôn ngữ thiết kế đương đại, không dùng kiểu clip-art, biểu tượng phẳng sơ sài hoặc phong cách lỗi thời.
- Giữ sự đồng bộ của Bộ 01 về chất liệu, ánh sáng, độ nổi khối và bảng màu xanh neon – vàng kim – tím; chỉ dùng hiệu ứng khi chúng hỗ trợ nhận diện chức năng, không lấn át nội dung chính.
- Icon phải dễ nhận diện ở kích thước sidebar nhỏ: bố cục gọn, chủ thể chính nổi bật, tương phản đủ, không nhồi quá nhiều chi tiết và không dùng chữ để giải thích thay cho hình ảnh.
- Quy tắc này là tiêu chí bắt buộc khi viết prompt, kiểm tra artwork và nghiệm thu. Nếu hình không truyền tải đúng chức năng hoặc phong cách chưa đạt chuẩn thì đánh FAIL/NEEDS_REVIEW, không tự tính là hoàn thành. Không tự ý sửa hoặc thay thế artwork đã được Chủ đầu tư duyệt.

## Quy tắc tiếp nhận và phân loại ảnh icon do Chủ đầu tư tải lên (ƯU TIÊN THEO CHỈ ĐẠO MỚI NHẤT)

- Khi Chủ đầu tư tải ảnh lên repository và yêu cầu đưa vào các pack, **được phép sử dụng trực tiếp toàn bộ ảnh vừa tải lên để tạo/cập nhật icon và phân loại vào pack phù hợp**. Không được tự loại ảnh chỉ vì ảnh có bố cục ghép, nhiều chi tiết, nền, ánh sáng, phong cách khác nhau hoặc không giống bộ icon hiện có.
- **Không yêu cầu kiểm tra lỗi kỹ thuật hoặc kiểm tra lỗi hình ảnh trước khi tiếp nhận/phân loại**: không chặn công việc để kiểm tra độ phân giải, kích thước, tỷ lệ, nền trong suốt, viền, chất lượng render, độ sắc nét, màu sắc, lỗi thị giác hoặc đối chiếu visual QA. Không bắt buộc chạy công cụ kiểm tra ảnh, mở từng ảnh, chụp preview hay yêu cầu Chủ đầu tư duyệt từng ảnh.
- Phân loại theo nội dung/chức năng có thể nhận biết từ tên file, ngữ cảnh tải lên và danh mục icon/pack hiện có; chọn pack phù hợp nhất và ánh xạ vào icon/chức năng tương ứng. Nếu ảnh có nhiều chi tiết hoặc không khớp hoàn toàn một glyph, vẫn được đưa vào pack gần nhất thay vì loại bỏ hoặc giữ ngoài pack.
- Không tự ý chỉnh sửa, cắt ghép, tái tạo, nâng cấp, đổi phong cách hoặc thay thế artwork của ảnh nguồn; ưu tiên giữ nguyên file ảnh được tải lên và dùng file đó làm artwork. Chỉ đổi tên/đường dẫn để chuẩn hóa cấu trúc pack khi cần.
- Ảnh trùng nội dung hoặc trùng SHA với artwork đã có thì không cần tạo bản sao thứ hai; ghi nhận là đã được phân loại/đã có trong pack. Khi dọn thư mục gốc, chỉ xóa bản tải lên sau khi đã xác định ảnh đó đã được giữ trong pack hoặc đã có bản trùng tương ứng.
- Quy tắc này **ghi đè các yêu cầu visual QA/kiểm tra chất lượng artwork mang tính chặn** trong tài liệu icon hiện có đối với chính lô ảnh do Chủ đầu tư tải lên và yêu cầu phân loại. Không ghi trạng thái NEEDS_REVIEW/FAIL chỉ vì chưa kiểm tra kỹ thuật hoặc chưa đạt tiêu chí thẩm mỹ. Vẫn phải bảo toàn file nguồn, không xóa nhầm ảnh không thuộc lô tải lên và không thay đổi code/manifest ngoài phạm vi cần thiết để đưa ảnh vào pack.
- Chỉ dừng nếu file không thể đọc/di chuyển do lỗi truy cập hoặc API thực tế, hoặc không thể xác định được repository/nhánh đích; khi đó báo đúng lỗi thao tác, không chuyển thành yêu cầu kiểm tra chất lượng ảnh.

## Quy tắc chống trùng lặp tuyệt đối cho toàn bộ 10 bộ icon

- Phạm vi áp dụng: **toàn bộ 10 bộ phong cách icon và mọi icon/chức năng thuộc từng bộ** trong TMS, không chỉ Bộ 01.
- **Tỷ lệ trùng lặp mục tiêu và tiêu chí nghiệm thu = 0%**: không được có hai icon trùng nhau về chức năng được biểu đạt, ý tưởng/hình tượng chủ đạo, bố cục nhận diện hoặc artwork. Không được đổi màu, đổi hiệu ứng, đổi góc nhìn hay thêm/bớt chi tiết nhỏ để biến một icon trùng thành icon được coi là khác.
- Mỗi icon phải có định danh chức năng riêng và hình tượng cốt lõi riêng, đồng thời vẫn tuân thủ ngôn ngữ thiết kế của bộ phong cách tương ứng. Cùng một chức năng có thể có cách thể hiện theo phong cách của từng bộ, nhưng không được nhầm lẫn giữa các chức năng khác nhau; không được dùng một artwork để đại diện cho nhiều chức năng khác nhau.
- Trước khi tạo bất kỳ icon nào, bắt buộc đối chiếu với **toàn bộ danh mục và artwork đã tạo/đã duyệt của cả 10 bộ**, không chỉ bộ hiện tại. Kiểm tra ít nhất: tên/chức năng, ý nghĩa nghiệp vụ, chủ thể chính, hình tượng phụ, bố cục và dấu hiệu nhận diện.
- Duy trì sổ đăng ký tập trung cho tất cả icon: mã bộ, mã icon, tên chức năng, mô tả hình tượng cốt lõi, trạng thái (PASS/FAIL/NEEDS_REVIEW) và tham chiếu artwork. Không được tạo tiếp nếu chưa kiểm tra được danh mục cần thiết hoặc chưa đủ dữ liệu để kết luận không trùng.
- Nếu phát hiện một cặp có khả năng trùng hoặc không thể chứng minh tính khác biệt, phải dừng tạo và đánh dấu NEEDS_REVIEW để Chủ đầu tư xem xét; không được tự phỏng đoán hoặc tự duyệt.
- Chỉ nghiệm thu PASS khi kiểm tra toàn bộ 10 bộ xác nhận không có cặp icon trùng lặp. Nếu có bất kỳ cặp trùng nào, tiêu chí 0% chưa đạt; không được báo hoàn thành.
- Quy tắc này không cho phép tự ý sửa, xóa, tạo lại hoặc thay thế artwork đã được Chủ đầu tư duyệt. Mọi thay đổi đối với artwork đã duyệt phải có lệnh rõ ràng của Chủ đầu tư.


### Quy tắc chỉ định icon khi Chủ đầu tư yêu cầu thay thế

- Khi Chủ đầu tư muốn thay bất kỳ icon nào trong hệ thống 10 bộ icon, phải yêu cầu hoặc căn cứ vào **đúng tên icon trong bộ tương ứng** để xác định đối tượng thay thế.
- Chỉ được thay đúng icon có tên được Chủ đầu tư chỉ định; tuyệt đối không tự ý thay icon khác, thay hàng loạt hoặc suy rộng phạm vi yêu cầu.
- Nếu tên icon hoặc bộ icon chưa rõ, có tên trùng/không đủ định danh, phải dừng và hỏi lại để xác nhận trước khi thực hiện.
- Việc chỉ định tên icon không đồng nghĩa với quyền sửa các icon đã duyệt khác. Mọi thay đổi phải giới hạn đúng icon được gọi tên và tuân thủ các quy tắc nghiệm thu, chống trùng lặp, lưu vết hiện hành.

## 0.3. PHÂN LOẠI LỖI NHỎ VÀ CSS – SỬA THẲNG MAIN, TRIỂN KHAI NGAY

**Chỉ thị của Chủ đầu tư: các lỗi nhỏ và thay đổi thuần giao diện/CSS phải được xử lý trực tiếp trên nhánh `main` và triển khai Production ngay sau khi các kiểm tra liên quan đạt yêu cầu. Không tạo PR, không chờ quy trình rà soát/merge PR đối với nhóm thay đổi này.** Mục này cụ thể hóa quy tắc commit trực tiếp lên `main` tại Mục 0; nếu có mâu thuẫn về luồng xử lý nhóm thay đổi nhỏ/CSS thì áp dụng mục này.

1. **Phạm vi được sửa thẳng MAIN:** lỗi hiển thị nhỏ; sai màu, font, cỡ chữ, khoảng cách, padding/margin, căn lề, border, shadow; CSS/SCSS/Tailwind; responsive Desktop/Tablet/Mobile; icon hoặc trạng thái trình bày; animation thuần giao diện; nhãn, nội dung tĩnh, tooltip, thông báo; lỗi JavaScript nhỏ chỉ ảnh hưởng hiển thị và không thay đổi nghiệp vụ, quyền truy cập hoặc dữ liệu.
2. **Không tạo PR cho nhóm này:** kiểm tra nhánh hiện hành và trạng thái working tree; sửa trực tiếp trên `main`; gom các lỗi nhỏ liên quan thành một lượt sửa hợp lý; commit và push trực tiếp. Không tạo branch/PR trung gian, không yêu cầu Chủ đầu tư thao tác merge và không chờ một vòng PR review không cần thiết.
3. **Kiểm tra đúng phạm vi, không bỏ cổng bắt buộc:** chạy lint/typecheck/build và test liên quan đến file/component đã sửa theo cấu hình dự án; kiểm tra các breakpoint và màn hình bị ảnh hưởng. Với CSS/responsive, tối thiểu xác minh Desktop, Tablet và Mobile nếu component/layout dùng chung các kích thước này. Không chạy lại các kiểm tra không bị ảnh hưởng nếu kết quả PASS trước đó vẫn hợp lệ trên cùng commit và đầu vào.
4. **Triển khai ngay sau khi đạt điều kiện:** ngay khi các required checks liên quan PASS, commit đã được push lên `main` và pipeline Production cho phép phát hành, kích hoạt/để pipeline triển khai Production ngay; theo dõi build, deploy và smoke test URL Production. Không trì hoãn vì PR, lịch rà soát định kỳ hoặc kiểm tra không liên quan. Không được tuyên bố đã deploy khi nền tảng chưa xác nhận trạng thái thành công.
5. **Không đánh đồng “nhỏ” với “an toàn”:** nếu thay đổi chạm nghiệp vụ, dữ liệu, database/schema/migration, RPC/API contract, xác thực, phân quyền/RLS, tenant isolation, thanh toán, công nợ, vé/ghế, điều hành, tích hợp Vexere hoặc có nguy cơ mất dữ liệu/tác động diện rộng thì không xếp vào nhóm sửa nhỏ chỉ vì diff ít dòng hoặc có vẻ đơn giản. Áp dụng quy trình kiểm tra chuyên sâu/PR tương ứng, trừ khi Chủ đầu tư có chỉ đạo rõ ràng khác và mọi required gate vẫn được giữ.
6. **Phát hiện phạm vi vượt ngưỡng trong lúc sửa:** dừng việc phát hành trực tiếp phần rủi ro; giữ nguyên các thay đổi độc lập, an toàn có thể hoàn tất; báo rõ phần nào thuộc nhóm nhỏ và phần nào cần quy trình chuyên sâu. Không lén gộp thay đổi nghiệp vụ/rủi ro vào một commit CSS để né kiểm tra.
7. **Xác minh sau triển khai:** kiểm tra URL Production thực tế, phiên bản/commit đang phục vụ nếu nền tảng cung cấp, tải trang và chức năng hiển thị liên quan; kiểm tra console/network hoặc smoke test phù hợp. Nếu deploy thất bại hoặc Production chưa nhận commit mới, tiếp tục xử lý và báo BLOCKED kèm bằng chứng; không báo hoàn tất chỉ dựa vào commit hoặc build PASS.
8. **Báo cáo ngắn gọn, có bằng chứng:** nêu lỗi đã sửa, commit SHA trên `main`, checks đã chạy/kết quả, deployment ID/trạng thái và kết quả smoke test. Phân biệt rõ `COMMITTED`, `PUSHED`, `DEPLOYED` và `VERIFIED`; không dùng các trạng thái này thay thế cho nhau.

**Luồng mặc định:** lỗi nhỏ/CSS → sửa trực tiếp `main` → kiểm tra liên quan PASS → commit/push → Production deploy ngay → smoke test thực tế. Không PR, không chờ merge. Các cổng bảo mật, chất lượng, quyền truy cập và xác minh thực tế vẫn bắt buộc; không được bỏ qua required checks hoặc giả nhận deploy thành công.

