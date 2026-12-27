// Nguồn prompt giao việc OpenCode cho Super Admin (SA05).
// Chỉ dùng để nạp/sao chép prompt. Chỉ SA05 được phép giao trực tiếp qua Edge Function;
// các module khác chỉ sao chép, không tạo Issue hay workflow run.
// Lưu ý: file này thuộc phạm vi SA05 trong .github/module-ownership.json.

export const TMS_MODULE_IDS = ['M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07', 'M08', 'M09', 'M10'] as const;
export const SUPER_ADMIN_MODULE_IDS = ['SA01', 'SA02', 'SA03', 'SA04', 'SA05', 'SA06', 'SA07', 'SA08', 'SA09', 'SA10'] as const;
export type TmsModuleId = typeof TMS_MODULE_IDS[number];
export type SuperAdminModuleId = typeof SUPER_ADMIN_MODULE_IDS[number];
export type OpenCodeModuleId = TmsModuleId | SuperAdminModuleId;
export type OpenCodeModulePrompt = { label: string; prompt: string };

// Chỉ các module có trong danh sách này được Edge Function nhận giao trực tiếp.
export const OPENCODE_DISPATCH_MODULES: readonly OpenCodeModuleId[] = ['SA05'];

export function canDispatchOpenCodeModule(moduleId: string): boolean {
  return (OPENCODE_DISPATCH_MODULES as readonly string[]).includes(moduleId);
}

export const MODULE_A_TO_Z_LOOP_PROTOCOL = `QUY TRÌNH A–Z VÀ VÒNG LẶP BẮT BUỘC CHO MODULE ĐƯỢC GIAO
1) Đọc CLAUDE.md (Mục 0 trước, sau đó toàn bộ tài liệu) và docs/MODULE-REGISTRY.md; xác nhận đúng ứng dụng, module owner, PR/branch tracking, path và dependency trực tiếp.
2) QUÉT A–Z trước khi sửa: rà soát chức năng/nghiệp vụ, UI và responsive, luồng dữ liệu, API/RPC/Edge, database/schema/RLS/RBAC, xác thực, tenant isolation, tích hợp, logging/error handling, hiệu năng và bảo mật theo phạm vi module. Đối chiếu test hiện có và ghi rõ phần đã kiểm tra, chưa có test (NOT COVERED/NOT RUN), lỗi và bằng chứng.
3) Lập danh sách lỗi; phân biệt lỗi code, cấu hình/môi trường, hạ tầng, flaky, test sai app/context và lỗi dây chuyền. Với từng lỗi, xác định root cause bằng log/trace/reproduction, caller/callee, path và phạm vi ảnh hưởng; không đoán hoặc sửa triệu chứng.
4) Sửa tận gốc trong đúng module và repair branch/workspace cô lập. Không sửa lan module/app khác; chỉ mở rộng khi chứng minh dependency kỹ thuật trực tiếp và ghi nghiệm thu riêng từng module. Không đọc dữ liệu nghiệp vụ tenant hoặc secrets thật.
5) Sau khi hoàn tất các sửa lỗi đã phát hiện, chạy NGHIỆM THU A–Z LẠI cho chính module: test tái hiện, toàn bộ test module hiện có, unit/integration/API/RPC/DB-RLS/RBAC/security/tenant-isolation, E2E đúng app URL + role, UI responsive, typecheck/build và regression/deep scan hậu sửa theo ma trận bắt buộc. Không lấy build/smoke thay cho test nghiệp vụ; hạng mục chưa có test phải ghi NOT COVERED, không tự ghi PASS.
6) VÒNG LẶP: nếu bất kỳ bước/hạng mục bắt buộc nào FAIL, lưu log/trace/artifact, quay lại root cause của lỗi đó, sửa, chạy lại bước lỗi và các bước phụ thuộc; sau khi PASS, hoàn tất lại bộ nghiệm thu A–Z của module theo yêu cầu. Lặp với giả thuyết mới có bằng chứng cho đến khi tất cả tiêu chí bắt buộc PASS hoặc gặp blocker khách quan/giới hạn an toàn. Không lặp lại giả thuyết đã thất bại nếu không có bằng chứng mới; tuân thủ giới hạn vòng sửa, thời gian, quota và Emergency Stop trong CLAUDE.md.
7) Chỉ kết luận module PASS khi mọi kiểm tra bắt buộc đều PASS và có bằng chứng. Ghi riêng PASS/FAIL/NOT RUN/NOT COVERED, commit, diff, log, test run và lý do. Không chuyển module tiếp theo khi module hiện tại chưa PASS; không gộp trạng thái M01–M10 với SA01–SA10.
8) Cô lập tuyệt đối: TMS tenant (M01–M10) dùng build/E2E/runtime/config của TMS; Super Admin (SA01–SA10) dùng build/E2E/runtime/config của Super Admin. Shared DB/Integration/CI được kiểm tra riêng rồi xác minh tác động từng app; không để lỗi app này đánh trượt app kia nếu không có bằng chứng.
9) Không bỏ test, nới assertion, skip gate, giả lập PASS hoặc sửa dữ liệu Production. Không tự merge/deploy Production, chạy migration Production, thay secrets/quyền hoặc truy cập dữ liệu tenant. Chỉ thực hiện phát hành theo đúng quyền và quy trình được CLAUDE.md cho phép.
10) Giữ kết quả PASS còn hiệu lực; không rerun máy móc. Nếu code/config/dependency/đầu vào thay đổi làm mất hiệu lực, chạy lại các bước bị ảnh hưởng và downstream cần thiết; vẫn phải hoàn tất tiêu chí nghiệm thu A–Z của module trước khi đánh dấu PASS.

BÁO CÁO CUỐI: ứng dụng + module; danh sách lỗi/root cause; file đã sửa; vòng sửa; bảng PASS/FAIL/NOT RUN/NOT COVERED; test/log/commit; blocker còn lại. Trung thực tuyệt đối, không tuyên bố PASS khi thiếu bằng chứng.`;

export function defaultOpenCodePrompt(moduleId: OpenCodeModuleId): string {
  return `${OPENCODE_MODULE_PROMPTS[moduleId].prompt.trim()}\n\n${MODULE_A_TO_Z_LOOP_PROTOCOL}`;
}

export const OPENCODE_MODULE_PROMPTS: Readonly<Record<OpenCodeModuleId, OpenCodeModulePrompt>> = {
  M01: { label:'M01 – Nhân sự', prompt:`TRA SOÁT & SỬA LỖI SÂU M01 – NHÂN SỰ
Rà soát hồ sơ nhân sự, vai trò, trạng thái làm việc, phân quyền xem/sửa và các luồng liên quan. Truy nguyên lỗi UI/API/RPC/RLS, kiểm tra quyền theo tenant và chi nhánh; ngăn xem chéo dữ liệu. Bổ sung kiểm thử quyền và dữ liệu biên. Chỉ sửa M01, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đọc/sửa dữ liệu nhân sự thật, không truy cập Supabase SV1/SV2, không đổi quyền nhạy cảm/Production, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M02: { label:'M02 – Phương tiện', prompt:`TRA SOÁT & SỬA LỖI SÂU M02 – PHƯƠNG TIỆN
Rà soát danh sách xe, hồ sơ, trạng thái, phân loại, gán xe và liên kết chi nhánh. Tìm nguyên nhân gốc lỗi giao diện, API/RPC, lọc và phân quyền; kiểm tra không trùng định danh và không lộ dữ liệu tenant khác. Chỉ sửa M02, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không sửa dữ liệu xe thật, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M03: { label:'M03 – Điều hành vận tải', prompt:`TRA SOÁT & SỬA LỖI SÂU M03 – ĐIỀU HÀNH VẬN TẢI
Rà soát tuyến, chuyến, lịch chạy, phân công tài xế/phụ xe, phương tiện, giờ chạy và trạng thái chuyến. Truy nguyên lỗi trùng lịch, chặn nhầm chuyến cũ, sai vai trò hoặc sai phân quyền; kiểm thử biên thời gian và luồng cập nhật. Chỉ sửa M03, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không thay đổi chuyến/điều hành thật, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M04: { label:'M04 – Kinh doanh & vé', prompt:`TRA SOÁT & SỬA LỖI SÂU M04 – KINH DOANH & VÉ
Rà soát bán vé, đặt chỗ, trạng thái vé, quầy vé, thanh toán và luồng nghiệp vụ liên quan. Kiểm tra tính nhất quán, chống bán trùng, sai trạng thái, sai quyền quầy/chi nhánh và rò rỉ dữ liệu khách hàng. Bổ sung kiểm thử phân quyền và nghiệp vụ. Chỉ sửa M04, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đọc/sửa vé, giao dịch hoặc thông tin hành khách thật; không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M05: { label:'M05 – Bảo dưỡng, nhiên liệu & vận hành', prompt:`TRA SOÁT & SỬA LỖI SÂU M05 – BẢO DƯỠNG, NHIÊN LIỆU & VẬN HÀNH
Rà soát lịch bảo dưỡng, định mức, nhiên liệu, chi phí, nhắc hạn và lịch sử phương tiện. Tìm lỗi tính toán, ngày hạn, trùng phiếu, liên kết xe và phân quyền. Bổ sung kiểm thử số liệu biên và luồng lỗi. Chỉ sửa M05, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không sửa hồ sơ/chi phí vận hành thật, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M06: { label:'M06 – Tài liệu & tệp', prompt:`TRA SOÁT & SỬA LỖI SÂU M06 – TÀI LIỆU & TỆP
Rà soát tải lên/tải xuống, xem trước, phân loại, dung lượng, quyền truy cập, lưu trữ và vòng đời tệp. Kiểm tra truy cập trái phép, URL công khai, lỗi MIME/kích thước và rò rỉ tệp chéo tenant. Bổ sung kiểm thử bảo mật và lỗi mạng. Chỉ sửa M06, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đọc/xuất/xóa tệp thật, không truy cập SV1/SV2, không thay bucket/Secrets/Production, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M07: { label:'M07 – Quản trị hệ thống TMS', prompt:`TRA SOÁT & SỬA LỖI SÂU M07 – QUẢN TRỊ HỆ THỐNG TMS
Rà soát cấu hình, người dùng, vai trò, quyền, chi nhánh và các chức năng quản trị trong phạm vi TMS. Tìm lỗi bypass UI, API/RPC/RLS, quyền vượt tenant và cấu hình không nhất quán. Bổ sung kiểm thử adversarial theo vai trò. Chỉ sửa M07, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không tự cấp quyền, không thay Secrets/RLS/Production khi chưa duyệt; không truy cập SV1/SV2, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M08: { label:'M08 – Hồ sơ công ty', prompt:`TRA SOÁT & SỬA LỖI SÂU M08 – HỒ SƠ CÔNG TY
Rà soát thông tin doanh nghiệp, cấu hình hồ sơ, chi nhánh, địa chỉ và dữ liệu hiển thị trên hệ thống. Truy nguyên lỗi lưu/đọc, xác thực dữ liệu, phân quyền cập nhật và ảnh hưởng giữa các tenant. Chỉ sửa M08, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không sửa hồ sơ công ty thật, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M09: { label:'M09 – TMS AI Center', prompt:`TRA SOÁT & SỬA LỖI SÂU M09 – TMS AI CENTER
Rà soát giao diện AI Center, cấu hình trợ lý, quyền sử dụng, ngữ cảnh, nhật ký và tích hợp AI runtime. Kiểm tra rò rỉ dữ liệu giữa tenant, lộ prompt/Secrets, xử lý lỗi/quota và hành vi fallback. Không sử dụng AI runtime để tự ý truy cập dữ liệu ngoài quyền người dùng. Chỉ sửa M09, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không dùng Arena/OpenRouter/SambaNova/Cloudflare Workers AI cho coding; không đọc Secrets hoặc dữ liệu tenant thật; không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  M10: { label:'M10 – Tích hợp & VeXeRe', prompt:`TRA SOÁT & SỬA LỖI SÂU M10 – TÍCH HỢP
Rà soát kết nối VeXeRe và các tích hợp ngoài, đồng bộ, ánh xạ dữ liệu, timeout, retry, token và xử lý lỗi. Kiểm tra không lưu mật khẩu trái phép, không đồng bộ trùng hoặc ghi sai tenant; bổ sung kiểm thử mock cho lỗi mạng, token hết hạn và dữ liệu không hợp lệ. Chỉ sửa M10, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đăng nhập hệ thống đối tác thật, không đọc/ghi Secrets, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA01: { label:'SA01 – Quản lý nhà xe/tenant', prompt:`TRA SOÁT & SỬA LỖI SÂU SA01 – QUẢN LÝ TENANT
Rà soát danh sách, tạo, cập nhật, kích hoạt/tạm khóa tenant, phân tách dữ liệu và quản lý domain. Truy nguyên lỗi UI, API, RPC, RLS và quyền truy cập; ngăn tenant này xem/sửa dữ liệu tenant khác. Bổ sung kiểm thử quyền chủ nhà xe và Super Admin. Chỉ sửa SA01, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không truy cập SV1/SV2 hoặc dữ liệu tenant thật; không đổi quyền nhạy cảm, Secrets hay Production khi chưa được duyệt; không tự merge. Báo cáo lỗi gốc, sửa đổi, PASS/FAIL và PR.` },
  SA02: { label:'SA02 – Gói dịch vụ & thuê bao', prompt:`TRA SOÁT & SỬA LỖI SÂU SA02 – GÓI DỊCH VỤ
Rà soát Trial/Basic/Premium, thời hạn, gia hạn, trạng thái thuê bao, giới hạn tính năng và cơ chế thực thi quyền lợi. Truy nguyên lỗi tính gói, hết hạn, nâng/hạ gói và đồng bộ giao diện/API. Bổ sung kiểm thử biên và ngăn tenant dùng vượt quyền lợi. Chỉ sửa SA02, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không giao dịch thật, không thay billing/Secrets/Production, không truy cập SV1/SV2, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA03: { label:'SA03 – Tài khoản quản trị nền tảng', prompt:`TRA SOÁT & SỬA LỖI SÂU SA03 – TÀI KHOẢN QUẢN TRỊ
Rà soát đăng nhập, tạo/mời tài khoản, phiên, thu hồi quyền, khóa/mở khóa và vòng đời tài khoản quản trị. Kiểm tra xác thực phía máy chủ, chống leo thang đặc quyền, phiên hết hạn và audit. Bổ sung kiểm thử người chưa xác thực, admin thường và quyền bị thu hồi. Chỉ sửa SA03, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đọc/sửa tài khoản thật, không thay Secrets/MFA/Production hoặc quyền nhạy cảm khi chưa duyệt; không truy cập SV1/SV2, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA04: { label:'SA04 – AI Platform & mô hình', prompt:`TRA SOÁT & SỬA LỖI SÂU SA04 – AI PLATFORM
Rà soát danh mục provider/model, cấu hình năng lực, bật/tắt, thứ tự fallback, giới hạn Free Tier và xử lý lỗi/quota. Kiểm tra không lộ API key, không gọi provider bị cấm, không tự chuyển sang mô hình trả phí; kiểm thử fallback và trạng thái hết quota. Chỉ sửa SA04, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không đọc/ghi Secrets thật, không phát sinh chi phí, không gọi dịch vụ trả phí, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA05: { label:'SA05 – AI Self-Healing & Code Agent', prompt:`TRA SOÁT & SỬA LỖI SÂU SA05 – AI SELF-HEALING
Rà soát quét nhanh/sâu, phân loại phạm vi, lịch chạy, Emergency Stop, dispatch OpenCode, giới hạn vòng sửa, nhánh sửa riêng và PR. Truy nguyên lỗi khiến agent không nhận việc/không sửa tiếp; ngăn vòng lặp, sửa sai module, lộ secrets và tự merge/deploy. Kiểm thử dừng khẩn cấp, quota, lỗi CI và quyền worker. Chỉ sửa SA05, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không truy cập SV1/SV2, không dùng Arena/OpenRouter/SambaNova/Workers AI, không Production deploy, không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA06: { label:'SA06 – Giám sát & cảnh báo nền tảng', prompt:`TRA SOÁT & SỬA LỖI SÂU SA06 – GIÁM SÁT NỀN TẢNG
Rà soát telemetry, trạng thái dịch vụ, độ mới dữ liệu, cảnh báo, lịch sử sự cố và xử lý nguồn dữ liệu thiếu. Phân biệt rõ healthy/degraded/unknown; không hiển thị xanh khi thiếu dữ liệu. Kiểm thử timeout, stale data, nguồn lỗi và cảnh báo trùng. Chỉ sửa SA06, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Chỉ dùng dữ liệu kỹ thuật tối thiểu; không truy cập dữ liệu nghiệp vụ tenant, SV1/SV2 hoặc Production. Không tự merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA07: { label:'SA07 – Hạ tầng & cơ sở dữ liệu', prompt:`TRA SOÁT & SỬA LỖI SÂU SA07 – HẠ TẦNG & DATABASE
Rà soát cấu hình hiển thị hạ tầng, health check, trạng thái kết nối, cảnh báo và xử lý lỗi nhà cung cấp. Truy nguyên sai lệch trạng thái, timeout và lỗi kiểm tra; bảo đảm fail-closed khi không xác minh được. Chỉ sửa SA07, tạo nhánh/PR riêng, kiểm thử bằng mock/local đến PASS.
An toàn: Tuyệt đối không truy cập/đụng SV1 (tgtpapp), không dùng SV2; không chạy SQL, migration, backup/restore, thay Secrets, cấu hình hoặc hạ tầng thật; không Production/merge. Nếu cần quyền nhạy cảm, dừng xin duyệt.` },
  SA08: { label:'SA08 – Bảo mật nền tảng', prompt:`TRA SOÁT & SỬA LỖI SÂU SA08 – BẢO MẬT NỀN TẢNG
Rà soát RBAC, phân quyền API/RPC, audit, OTP/MFA, lockout, phiên đăng nhập và bảo vệ Secrets. Tìm lỗi bypass giao diện, leo thang quyền, thiếu kiểm tra server-side và lộ thông tin. Bổ sung kiểm thử adversarial cho từng vai trò; mặc định từ chối khi không rõ quyền. Chỉ sửa SA08, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không tự cấp quyền, thay Secrets/MFA thật, không truy cập SV1/SV2, không Production deploy hoặc tự merge. Thay đổi quyền nhạy cảm phải dừng xin chủ sở hữu phê duyệt.` },
  SA09: { label:'SA09 – Di dời hạ tầng', prompt:`TRA SOÁT & SỬA LỖI SÂU SA09 – SUPER ADMIN MIGRATION
Kiểm tra toàn bộ giao diện, RPC, Edge Function, database và phân quyền. Chặn vượt bước, bỏ qua quy trình, xác nhận hoàn tất giả. Bắt buộc bằng chứng xác thực cho Backup, Migration, Testing, Cutover và Rollback. Ngăn Super Admin tự phê duyệt Cutover. Bổ sung audit log và kiểm thử các tình huống vượt quyền. Chỉ sửa SA09, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Không truy cập SV1/SV2; không di dời dữ liệu thật, Cutover hoặc Production deploy; không tự cấp quyền Platform Owner; không tự merge. Nếu cần thay đổi quyền nhạy cảm, dừng xin chủ sở hữu phê duyệt. Báo cáo lỗi gốc, PASS/FAIL và PR.` },
  SA10: { label:'SA10 – Dashboard & báo cáo nền tảng', prompt:`TRA SOÁT & SỬA LỖI SÂU SA10 – DASHBOARD & BÁO CÁO
Rà soát chỉ số tổng quan, số tenant, trạng thái hệ thống, bộ lọc, thời gian cập nhật và tính nhất quán báo cáo. Truy nguyên dữ liệu sai, đếm trùng, thiếu nguồn và trạng thái stale; bảo đảm dashboard không đọc/hiển thị dữ liệu nghiệp vụ riêng tư của tenant. Bổ sung kiểm thử dữ liệu rỗng, lỗi nguồn và quyền truy cập. Chỉ sửa SA10, tạo nhánh/PR riêng, kiểm thử đến PASS.
An toàn: Chỉ dùng metadata nền tảng và số liệu tổng hợp tối thiểu; không đọc/xuất dữ liệu nghiệp vụ tenant, không truy cập SV1/SV2, không Production/merge. Báo cáo lỗi gốc, PASS/FAIL và PR.` }
};
