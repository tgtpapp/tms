# Đối chiếu Bộ hồ sơ bảo dưỡng 2026 với app TMS

**Nguồn đối chiếu:** "Bộ hồ sơ kế hoạch bảo dưỡng kỹ thuật và sửa chữa phương tiện xe ô tô kinh doanh vận tải hành khách theo tuyến cố định, năm 2026" (18 trang, mẫu tham khảo).
**Ngày lập:** 30/11/2026. **Nhánh:** `arena/a0b1a809-tms`.

Ký hiệu: ✅ đã có · ⚠️ có một phần · ❌ chưa có.

---

## 1. Tóm tắt

- **Đã có khá đầy đủ:** danh mục xe, lý lịch phương tiện, kế hoạch bảo dưỡng theo km / tháng (có cảnh báo quá hạn và sắp đến hạn), phiếu sửa chữa và bảo dưỡng, kiểm tra trước chuyến, hạn giấy tờ xe và bảo hiểm, thống kê km xe, lưu trữ hồ sơ.
- **Còn thiếu rõ ràng:** biên bản nghiệm thu (BM-05), biên bản bàn giao và bảo hành (BM-06), phiếu kiểm tra trước bảo dưỡng (BM-02), lịch bảo dưỡng 12 tháng (HS-04), tổng hợp cuối năm (PL-03), hạn bình chữa cháy và búa thoát hiểm (PL-02), căn cứ pháp lý.
- **Cần lưu ý:** app cho đặt chu kỳ bảo dưỡng từ 500 đến 200.000 km, trong khi hồ sơ khuyến nghị mốc kiểm soát nội bộ tối đa 4.000 km hoặc 3 tháng cho xe kinh doanh vận tải. Nên có cảnh báo hoặc hướng dẫn trong app.

---

## 2. Bảng đối chiếu theo mục lục hồ sơ

| Mã | Nội dung trong bộ hồ sơ | Trạng thái | Ghi chú trong app hiện tại |
| --- | --- | --- | --- |
| HS-01 | Quyết định ban hành kế hoạch bảo dưỡng | ⚠️ | Đã có mục Văn bản (quyền `doc.view`), chưa thấy mẫu quyết định bảo dưỡng. Cần kiểm tra nội dung mẫu hiện có. |
| HS-02 | Kế hoạch tổng thể và quy trình thực hiện | ⚠️ | Có phân quyền theo vai trò. Chưa có văn bản kế hoạch và quy trình. |
| HS-03 | Danh mục phương tiện và thông số quản lý | ✅ | Màn Xe: biển số, số km đầu kỳ, ngày kiểm định. |
| HS-04 | Lịch bảo dưỡng định kỳ 12 tháng + bảng kiểm soát chu kỳ từng xe | ⚠️ | Có bảng chu kỳ từng xe với trạng thái Quá hạn / Sắp đến hạn / Chưa có mốc. **Chưa có lịch dự kiến theo 12 tháng.** |
| BM-01 | Phiếu kiểm tra kỹ thuật trước chuyến / đầu ngày | ✅ | Checklist trước khi giao chuyến (Đ / K / N.A.) và bảng kiểm tra an toàn của lái xe. **Cần rà đủ 12 hạng mục của BM-01.** |
| BM-02 | Phiếu kiểm tra tình trạng xe trước bảo dưỡng | ❌ | Chưa có. |
| BM-03 | Phiếu yêu cầu / đề nghị sửa chữa | ⚠️ | Phiếu sửa chữa có trường lái xe. **Chưa có mức ưu tiên, đề xuất (dừng xe / sửa trước chuyến / theo dõi) và bước phê duyệt.** |
| BM-04 | Phiếu giao việc và theo dõi bảo dưỡng, sửa chữa | ⚠️ | Có hạng mục công việc, ĐVT, đơn giá, gara. **Chưa có người thực hiện theo từng dòng, thời gian, mã và tình trạng phụ tùng cũ, phát sinh được duyệt.** |
| BM-05 | Biên bản kiểm tra, nghiệm thu sau bảo dưỡng / sửa chữa | ❌ | Chưa có. |
| BM-06 | Biên bản bàn giao xe sau bảo dưỡng / sửa chữa, kèm bảo hành | ❌ | Chưa có. **Phiếu sửa chữa không có trường bảo hành** (thời hạn tháng hoặc km). |
| BM-07 | Sổ theo dõi bảo dưỡng, sửa chữa toàn đội xe | ⚠️ | Danh sách phiếu sửa chữa với lựa chọn "Tất cả xe" và lọc theo tháng. Chưa có sổ in theo mẫu. |
| PL-01 | Hồ sơ lý lịch phương tiện (Phụ lục I Thông tư 36/2024) | ✅ | Có lý lịch phương tiện và hồ sơ xe. **Cần đối chiếu từng trường với Phụ lục I** (ví dụ tuyến khai thác chính, nước sản xuất, km tại thời điểm lập hồ sơ). |
| PL-01 | Bảng theo dõi km, chuyến, bảo dưỡng, sửa chữa theo 12 tháng | ⚠️ | Có thống kê km xe. Chưa có bảng 12 tháng tổng hợp đủ các cột. |
| PL-02 | Bảng kiểm soát hạn đăng kiểm, bảo hiểm và thiết bị an toàn | ⚠️ | Có hạn đăng kiểm, bảo hiểm TNDS / vật chất / hành khách, phù hiệu, cảnh báo hết hạn. **Chưa có hạn bình chữa cháy, búa thoát hiểm và thiết bị bắt buộc khác.** |
| PL-03 | Bảng tổng hợp thực hiện kế hoạch và đánh giá cuối năm | ❌ | Chưa có: số lần bảo dưỡng theo kế hoạch / đã làm, số lần trễ hạn, km cuối năm. |
| — | Căn cứ pháp lý và nguồn tra cứu | ❌ | App không có phần căn cứ. Các điểm pháp lý cần ghi rõ **"cần xác minh"** (CLAUDE.md mục 6). |
| — | Chu kỳ: nội bộ tối đa 4.000 km hoặc 3 tháng; ưu tiên chu kỳ của hãng; rút ngắn khi xe chạy cường độ cao | ⚠️ | App cho cấu hình chu kỳ km (500–200.000) và tháng (1–36), báo trước theo km và ngày. **Chưa có cảnh báo khi đặt chu kỳ dài hơn khuyến nghị, chưa có ô ghi chu kỳ của hãng.** |

---

## 3. Điểm cần xác minh trước khi áp dụng

1. **Chu kỳ bảo dưỡng.** Theo chính hồ sơ, chu kỳ tham chiếu là 4.000–8.000 km / 3–6 tháng (Thông tư 53/2014/TT-BGTVT, Phụ lục II); nội bộ kiểm soát tối đa 4.000 km hoặc 3 tháng. Hồ sơ cũng ghi rằng cần đối chiếu nội dung Thông tư 36/2024 đã được sửa đổi. Mình chưa kiểm chứng văn bản gốc và trạng thái hiệu lực, nên các con số này phải được xác minh trước khi áp dụng.
2. **Bảo hành.** Hồ sơ ghi bảo hành tối thiểu 2 tháng hoặc 1.500 km cho bảo dưỡng định kỳ và sửa chữa theo Thông tư 53/2014. Cần xác minh trước khi đưa vào app.
3. **Mẫu chỉ là tham khảo.** Theo chính hồ sơ, đây không phải biểu mẫu ban hành kèm văn bản quy phạm. Cần điền thông tin doanh nghiệp, danh sách xe và chu kỳ theo hướng dẫn của hãng.

---

## 4. Đề xuất bổ sung (chưa làm, chờ duyệt)

**Ưu tiên 1: cần cho vận hành hằng ngày**

- Biên bản nghiệm thu sau bảo dưỡng / sửa chữa (BM-05) và biên bản bàn giao (BM-06), gắn vào phiếu sửa chữa, có in.
- Trường bảo hành trên phiếu sửa chữa: thời hạn (tháng hoặc km) và cảnh báo khi sắp hết bảo hành.
- Phiếu kiểm tra trước bảo dưỡng (BM-02).
- Yêu cầu sửa chữa của lái xe có mức ưu tiên và bước duyệt (BM-03).

**Ưu tiên 2: quản lý và báo cáo**

- Lịch bảo dưỡng 12 tháng của năm kế hoạch (HS-04), tự tính từ bảng chu kỳ từng xe.
- Hạn bình chữa cháy, búa thoát hiểm và thiết bị bắt buộc khác trong bảng kiểm soát hạn (PL-02).
- Tổng hợp cuối năm (PL-03): số lần kế hoạch / đã làm, trễ hạn, km cuối năm.

**Ưu tiên 3: văn bản và chi tiết biểu mẫu**

- Mẫu quyết định ban hành kế hoạch (HS-01) và kế hoạch tổng thể (HS-02) trong mục Văn bản.
- Phiếu sửa chữa: người thực hiện theo từng dòng, mã và tình trạng phụ tùng cũ, phát sinh được duyệt (BM-04).
- Cảnh báo trong app khi đặt chu kỳ bảo dưỡng dài hơn mốc khuyến nghị, kèm ô ghi chu kỳ của hãng.

---

## 5. Cần bạn quyết định

1. Làm ưu tiên 1 trước, hay làm cả ưu tiên 1 và 2, hay làm tất cả?
2. Có đặt mốc khuyến nghị 4.000 km / 3 tháng làm giá trị mặc định cho nhà xe không?
3. Các biểu mẫu mới có cần in đúng mã BM-xx như bộ hồ sơ không?

## 6. Trạng thái sau khi bổ sung (30/11/2026)

Bảng ở trên là mốc đối chiếu ban đầu. Sau khi bổ sung:

| Mục | Trạng thái | Ghi chú |
| --- | --- | --- |
| BM-01 | ✅ → đã bỏ khỏi Sửa chữa | Chức năng phiếu theo xe và ngày (12 hạng mục) được gỡ ở migration `20261130140000`: trùng với Điều hành › An toàn giao thông › Checklist trước chuyến. Bảng `vehicle_daily_checks` chưa có phiếu nào nên đã xóa. Biểu mẫu BM-01 in trắng cũng đã bỏ khỏi Bộ hồ sơ năm (theo yêu cầu). |
| BM-02 | ✅ | Lưu trên phiếu sửa chữa (`pre_check`). |
| BM-03 | ⚠️ | Có mức ưu tiên, đề xuất, phê duyệt. **Chưa có luồng lái xe tự gửi yêu cầu**: lái xe không có quyền lưu phiếu, người quản lý ghi thay. |
| BM-04 | ✅ | Người thực hiện, ngày hoàn thành, phụ tùng cũ, kết quả từng dòng; phát sinh và phê duyệt. |
| BM-05 | ✅ | Nghiệm thu 8 hạng mục, kết luận đạt / chưa đạt. |
| BM-06 | ✅ | Ngày bàn giao, bảo hành tháng / km (0–120 tháng, 0–1.000.000 km), cảnh báo sắp hết (≤ 30 ngày hoặc ≤ 500 km). |
| BM-07 | ✅ | In sổ toàn đội theo năm. |
| HS-01, HS-02 | ✅ | Lập trong mục Văn bản › Kế hoạch bảo dưỡng: HS-01 là quyết định (số QĐ), HS-02 là kế hoạch (mã KH). Bộ hồ sơ năm chỉ ghi chú hai mục này. |
| HS-04 | ✅ | Lịch 12 tháng tự tính từ chu kỳ từng xe. |
| PL-02 | ✅ | Có thêm hạn bình chữa cháy (có hạn) và búa thoát hiểm (không hạn). |
| PL-03 | ✅ | Kế hoạch / đã làm, trễ hạn, km cuối năm. |
| Căn cứ pháp lý | ✅ có ghi chú | Ghi "cần xác minh" ở đầu danh sách. Chưa đối chiếu văn bản gốc trong phiên này. |
| Cảnh báo chu kỳ | ✅ | Cảnh báo khi đặt dài hơn 4.000 km hoặc 3 tháng; có ô ghi chú chu kỳ hãng. Mặc định của app vẫn 10.000 km / 3 tháng, chờ quyết định. |

**Đã kiểm chứng:** dựng PostgreSQL 17 cục bộ (giả lập schema Supabase, role `postgres` không phải superuser), chạy đủ 159 migration rồi 57 file pgTAP: đạt toàn bộ. Lỗi làm CI đỏ ở commit `1be9574` là policy BM-01 dùng mã quyền `vehicle.manage` / `trip.manage` đã bị tách từ trước, nên không ai ghi được BM-01; đã sửa sang mã nguyên tử và thêm ca điều hành vào test 56. `npm run check` đạt.
