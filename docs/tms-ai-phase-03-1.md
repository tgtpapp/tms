# TMS AI – Phase 03.1: TMS AI Intelligence

Migration: `20261227150000_tms_ai_phase_03_1_intelligence.sql`
Forward: `20261227155000_tms_ai_intelligence_data_quality.sql` (không sửa migration đã áp dụng).
Kiểm thử: `supabase/tests/database/104_tms_ai_phase_03_1.test.sql`

## 1. Nguyên tắc

Lớp phân tích **chỉ đọc**. Không một câu lệnh ghi nào vào bảng nghiệp vụ nguồn
(`seat_inventory`, `trips`, `repair_items`, `vehicle_km`, `ledger_lines`…). Mọi con số đều
truy vết được về bảng nguồn + khoảng thời gian + số dòng.

## 2. Ba loại số liệu, luôn phân biệt

| Nhãn `quality` | Nghĩa | Ví dụ |
| --- | --- | --- |
| `thuc_te` | Đo trực tiếp từ dữ liệu | doanh thu vé đã thu, km chạy, số chuyến |
| `uoc_tinh` | Suy ra từ số thực tế nhưng còn thiếu thành phần | lãi gộp (chưa có nhiên liệu/lương) |
| `du_bao` | Ngoại suy từ dữ liệu quá khứ, có `confidence` | số ngày tới mốc bảo dưỡng |
| `khong_du_du_lieu` | Không kết luận, `value = null` | kỳ không có chuyến/vé |

## 3. Không kết luận khi dữ liệu không tin cậy

Độ phủ (`coverage`) = tỷ lệ đối tượng trong kỳ có dữ liệu thực sự đo được:

| Độ phủ | `quality` của lượt | Câu kết luận |
| --- | --- | --- |
| ≥ 90% | `day_du` | số liệu dùng được |
| 50–90% | `mot_phan` | cần đối chiếu trước khi quyết định |
| < 50% hoặc không có dữ liệu | `khong_du_du_lieu` | **KHÔNG KẾT LUẬN** |

Chỉ số có độ phủ 0 trả `value = null`, **không trả 0** để tránh hiểu sai là "không có doanh thu". Tuyến không có vé đã thu không trả bình quân 0; nhu cầu không có vé đặt/thu không trả 0 khách; lãi gộp cần có dữ liệu của cả doanh thu và sửa chữa. Dự báo bảo dưỡng chỉ dùng km đến hôm nay, không dùng dữ liệu tương lai; xe chưa bảo dưỡng tính từ toàn bộ km đã ghi nhận. `ai_intel_get` trả cùng kết luận theo chất lượng snapshot đã lưu; `ai_intel_history` từ chối giới hạn `NULL`.

## 4. Tám bộ chỉ số

`tong_quan`, `doanh_thu`, `chi_phi`, `hieu_suat_xe`, `hieu_qua_tuyen`,
`nhu_cau_van_chuyen`, `du_bao_bao_duong`, `chi_so_quan_tri`.

| Chỉ số | Nguồn thật | Nhãn |
| --- | --- | --- |
| `doanh_thu` | `seat_inventory` (status `da_tt`) × `trips.service_date` | thực tế |
| `chi_phi_sua_chua` | `repair_items.qty × unit_price` × `repair_orders.repaired_on` | thực tế |
| `lai_gop` | doanh thu − chi phí sửa chữa | ước tính |
| `xe_co_chay` / `km_chay` | `trips.vehicle_id`, `vehicle_km` | thực tế |
| `tuyen_<mã>` | `trips` + `seat_inventory` theo tuyến | thực tế |
| `nhu_cau_<thứ>` | số chuyến và số vé đã đặt/thu (`dat`/`da_tt`) theo thứ trong tuần | thực tế; không phải dự báo mùa |
| `xe_sap_toi_moc_bao_duong` | `vehicle_km` + `repair_orders` (`bao_duong`) + cấu hình `bao_duong.chu_ky_km` | dự báo + confidence |

Yếu tố ảnh hưởng (`ai_intel_factors`) đo được: độ phủ bán vé, chi phí trên đầu xe.

## 5. Lưu trữ & kiểm toán

`ai_intel_runs` (ai hỏi, bộ chỉ số, khoảng ngày, phạm vi, chất lượng), `ai_intel_metrics`
(số liệu + căn cứ), `ai_intel_factors` (yếu tố ảnh hưởng). Bảng **chỉ thêm**: UPDATE/DELETE bị
trigger `app.ai_intel_immutable()` chặn (`42501`). Tính lại thì tạo lượt mới.

## 6. RPC

| RPC | Việc |
| --- | --- |
| `ai_intel_run(metric_set, from, to, scope)` | Tính và lưu một lượt; `scope` nhận `route_id`, `vehicle_id`, `branch_id`, `office_id` (UUID) |
| `ai_intel_get(run_id)` | Đọc lại một lượt (chỉ số + yếu tố) |
| `ai_intel_history(limit)` | Danh sách lượt gần đây |
| `ai_intel_export(run_id)` | Người có `ai.intel.export` xuất snapshot; ghi `audit_logs` |

## 7. Quyền

| Mã | owner/admin | kế toán, điều hành, quản lý | lái xe, bán vé |
| --- | --- | --- | --- |
| `ai.intel.view` | ✅ | ✅ | ❌ |
| `ai.intel.export` | ✅ | ❌ | ❌ |

Không có quyền ⇒ `42501`. Đọc lượt của nhà xe khác ⇒ `P0002`.

## 8. Triển khai

```bash
supabase db push --db-url "$SUPABASE_DB_URL"
```
```sql
select public.ai_intel_run('tong_quan', current_date - 30, current_date);
select public.ai_intel_history(5);
```

## 9. Rollback

```sql
begin;
drop function if exists public.ai_intel_export(uuid);
drop function if exists public.ai_intel_history(int);
drop function if exists public.ai_intel_get(uuid);
drop function if exists public.ai_intel_run(text, date, date, jsonb);
drop function if exists app.ai_intel_du_bao_bao_duong(uuid, int, uuid, uuid);
drop function if exists app.ai_intel_nhu_cau(uuid, date, date, uuid, uuid);
drop function if exists app.ai_intel_hieu_qua_tuyen(uuid, date, date, uuid, uuid);
drop function if exists app.ai_intel_hieu_suat_xe(uuid, date, date, uuid, uuid);
drop function if exists app.ai_intel_chi_phi(uuid, date, date, uuid, uuid);
drop function if exists app.ai_intel_doanh_thu(uuid, date, date, uuid, uuid);
drop function if exists app.ai_intel_require(text);
drop function if exists app.ai_intel_immutable();
drop table if exists public.ai_intel_factors;
drop table if exists public.ai_intel_metrics;
drop table if exists public.ai_intel_runs;
delete from public.role_permissions where permission_code like 'ai.intel.%';
delete from public.permissions where code like 'ai.intel.%';
commit;
```
```bash
supabase migration repair --status reverted 20261227150000
```

## 10. Giới hạn

- Có tab **Phân tích & dự báo** trong Command Center: chọn bộ chỉ số/khoảng ngày/tuyến/xe/chi nhánh/văn phòng, xem lịch sử, căn cứ, biểu đồ và xuất CSV có BOM/escape công thức. Bộ lọc văn phòng lấy từ `public.ticket_offices` thật, giữ đúng chi nhánh khi chọn.
- Bộ lọc tuyến/xe/chi nhánh/văn phòng được xác minh thuộc nhà xe và áp dụng vào các nguồn có thể gắn trực tiếp (chuyến/vé/xe/km/sửa chữa); phạm vi được lưu cùng lượt. Xe có thể gắn theo `vehicles.branch_id`/`office_id`; chuyến theo `trips.branch_id`/`office_id` nếu có; không tự gán dữ liệu không có quan hệ rõ ràng. Danh sách phạm vi chỉ trả mã chi nhánh/phòng vé mà tài khoản được cấp; tuyến chia sẻ không lộ mã phòng vé/chi nhánh anh em.
- Chi phí chỉ gồm sửa chữa (sổ quỹ chi phí chưa có trong hệ thống), nên `lai_gop` là **ước tính**.
- Chưa có dự báo nhu cầu theo mùa (mới là thống kê thực tế theo thứ).
- Trong phạm vi phase 03.1, chức năng tính chỉ số chỉ ghi snapshot kiểm toán và không sửa dữ liệu nghiệp vụ; ghi chú không triển khai Production là giới hạn của đợt nghiệm thu phase này, không phải lệnh cấm deploy các bản sửa/phát triển tiếp theo. Tuân theo `CLAUDE.md` mục 10.
