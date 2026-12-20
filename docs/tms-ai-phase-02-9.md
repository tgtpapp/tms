# TMS AI – Phase 02.9: AI Knowledge Base

Lưu ý triển khai hiện hành: ghi chú chưa triển khai Production bên dưới chỉ mô tả phạm vi nghiệm thu ban đầu của Phase 02.9; không phải lệnh cấm phát hành các bản sửa tiếp theo. Tuân theo `CLAUDE.md` mục 10.


Migration: `20261227130000_tms_ai_phase_02_9_knowledge.sql`
Forward: `20261227153000_tms_ai_knowledge_atomic_index.sql` (không sửa migration đã áp dụng).
Kiểm thử: `supabase/tests/database/102_tms_ai_phase_02_9.test.sql`

## 1. Phạm vi

Kho tri thức doanh nghiệp phục vụ toàn bộ hệ thống TMS AI. **Không tạo dữ liệu doanh nghiệp giả**:
migration không INSERT tài liệu nào, chỉ nạp danh mục phân loại (cấu trúc).

**Không tạo hệ thống tệp thứ hai.** Tệp gốc dùng lại `public.file_store` và Edge `tep` sẵn có (Google Drive nếu đã kết nối, nếu chưa thì bucket `giay-to`). Kho tri thức quản lý nội dung, chỉ mục, quyền và dẫn nguồn; không tạo kho tệp riêng.

## 2. Bảng

| Bảng | Vai trò |
| --- | --- |
| `ai_kb_categories` | 8 phân loại: quy trình điều hành, quy định nội bộ, hồ sơ phương tiện, hồ sơ nhân sự, tài liệu nghiệp vụ, hợp đồng biểu mẫu, lịch sử xử lý, hướng dẫn TMS |
| `ai_kb_documents` | Tài liệu + mức tin cậy + quyền đọc + phạm vi chi nhánh + phiên bản + trạng thái |
| `ai_kb_chunks` | Đoạn văn để trích dẫn nguồn; chỉ mục full-text GIN |
| `ai_kb_citations` | Dẫn nguồn: bắt buộc trích đoạn **nguyên văn** + mức tin cậy |
| `ai_kb_access_log` | Nhật ký truy cập, bất biến kể cả với `service_role` |

## 3. Ba mức độ tin cậy (yêu cầu 02.9.7)

| Mức | Ý nghĩa | Ràng buộc |
| --- | --- | --- |
| `chinh_thuc` | Dữ liệu chính thức của nhà xe | **Bắt buộc** có `verified_by` và `verified_at` (CHECK ở tầng bảng) |
| `tham_khao` | Tài liệu tham khảo | — |
| `chua_xac_minh` | Nội dung chưa xác minh | — |

## 4. Phân quyền

- Đọc: `ai_kb_can_read(tenant, permission_code, branch_id)` — đúng nhà xe + có `ai.kb.read` (hoặc owner/admin) + có quyền đọc tài liệu + đúng chi nhánh.
- Soạn/xuất bản/lưu trữ: mã quyền riêng **`ai.kb.edit`** (chỉ `owner`/`admin`). Không dùng lại `ai.agent.edit`.
- **Không được đặt mức đọc cao hơn quyền của mình**: người không có `report.view` không tạo được tài liệu yêu cầu `report.view`.
- `authenticated` chỉ có `SELECT`; mọi ghi qua RPC. `anon` không quyền gì.

## 5. Tìm kiếm

`ai_kb_search(p_query, p_limit)` — full-text Postgres (`tsvector` + GIN), bỏ dấu tiếng Việt bằng hàm tất định `app.bo_dau()` ở cả chỉ mục và từ khóa truy vấn. Kết quả **chỉ gồm tài liệu người gọi đọc được** và luôn kèm `document_id`, `title`, `trust`, `version` để dẫn nguồn.

Khi xuất bản tài liệu chỉ có nội dung người nhập, máy chủ tự lập chỉ mục từ chính nội dung đó (không dùng AI); đoạn do người soạn đã có vẫn được giữ. Sửa nội dung làm mới chỉ mục tự lập; đoạn do người soạn khác nội dung vẫn giữ nguyên. Không cho xóa nội dung tài liệu hiệu lực nếu đó là nguồn duy nhất; nháp xóa nội dung sẽ hủy kích hoạt chỉ mục tự lập cũ, không xuất bản được dữ liệu cũ.

**Tìm kiếm ngữ nghĩa (vector) CHƯA bật** — repository chưa có `pgvector`, chưa có pipeline sinh embedding. Ghi rõ là phần chưa hoàn thành, không giả lập.

## 6. RPC

| RPC | Quyền | Ghi chú |
| --- | --- | --- |
| `ai_kb_search(text, int)` | `ai.kb.read` | Ghi nhật ký `tim_kiem` |
| `ai_kb_document_create(...)` | `ai.kb.edit` | Mã trùng → tự tăng phiên bản |
| `ai_kb_document_update(...)` | `ai.kb.edit` | Không sửa được tài liệu đã lưu trữ |
| `ai_kb_document_save(...)` | `ai.kb.edit` | Giao diện dùng một RPC cho tạo/sửa, phạm vi và chỉ mục; lỗi rollback toàn bộ. `p_scope_set=true` cho phép xóa quyền/chi nhánh đã đặt |
| `ai_kb_document_publish(uuid)` | `ai.kb.edit` | Đẩy phiên bản cũ cùng mã sang lưu trữ |
| `ai_kb_document_archive(uuid, text)` | `ai.kb.edit` | |
| `ai_kb_chunk_add(uuid, int, text, text)` | `ai.kb.edit` | Người nhập, không phải AI tự sinh |
| `ai_kb_cite(uuid, uuid, text)` | `ai.kb.read` + đọc được tài liệu | Bắt buộc trích đoạn nguyên văn; chỉ đoạn đang hoạt động; nếu gắn task cần `ai.use` + `ai.task.assign` (hoặc owner/admin) |
| `ai_kb_document_get(uuid)` | `ai.kb.read` + phạm vi tài liệu | Đọc đầy đủ nội dung/tệp, ghi nhật ký |
| `ai_kb_document_scope(uuid, text, uuid)` | `ai.kb.edit` | Quyền bổ sung và chi nhánh |
| `ai_kb_document_chunks_replace(uuid, jsonb)` | `ai.kb.edit` | Thay chỉ mục nguyên tử; giữ đoạn cũ có dẫn nguồn |

## 7. Triển khai

```bash
supabase db push --db-url "$SUPABASE_DB_URL"
```

```sql
select count(*) from public.ai_kb_categories;   -- 8
select count(*) from public.ai_kb_documents;    -- 0 (không seed dữ liệu)
select code, module from public.permissions where code = 'ai.kb.edit';
```

## 8. Rollback

```sql
begin;
drop function if exists public.ai_kb_cite(uuid, uuid, text);
drop function if exists public.ai_kb_chunk_add(uuid, int, text, text);
drop function if exists public.ai_kb_document_publish(uuid);
drop function if exists public.ai_kb_document_archive(uuid, text);
drop function if exists public.ai_kb_document_update(uuid, text, text, text[], text, text);
drop function if exists public.ai_kb_document_create(text, text, text, text, text, uuid, text, text[]);
drop function if exists public.ai_kb_search(text, int);
drop function if exists app.ai_kb_can_read(uuid, text, uuid);
drop function if exists app.ai_kb_require_edit();
drop table if exists public.ai_kb_citations;
drop table if exists public.ai_kb_access_log;
drop table if exists public.ai_kb_chunks;
drop table if exists public.ai_kb_documents;
drop table if exists public.ai_kb_categories;
drop function if exists app.ai_kb_access_log_immutable();
drop function if exists app.ai_kb_documents_guard();
delete from public.role_permissions where permission_code = 'ai.kb.edit';
delete from public.permissions where code = 'ai.kb.edit';
commit;
```

```bash
supabase migration repair --status reverted 20261227130000
```

## 9. Giao diện và tích hợp

- Tab **Kho tri thức** trong AI Command Center; danh mục, tra cứu, soạn, xuất bản, lưu trữ và tạo phiên bản.
- TXT/Markdown đọc trực tiếp; DOCX chuyển sang chữ bằng bộ đọc hiện có; PDF đọc lớp chữ bằng pdf.js (tối đa 100 trang); không OCR bản scan. Tối đa 8 MB/tệp, 20 tệp/tài liệu và 200.000 ký tự nội dung.
- Tệp gốc được lưu trước khi lập chỉ mục. Tạo phiên bản mới sao chép nội dung/quyền/chi nhánh, không tự gắn tệp của phiên bản trước; người sửa có thể tải lại.
- Nháp theo tài khoản qua `useAiDraft`; chỉ khôi phục một lần mỗi lần mở màn hình, giữ nháp khi đóng, xóa sau khi máy chủ xác nhận lưu.
- Chat/Worker chỉ đưa vào ngữ cảnh nguồn đã được RPC `ai_kb_cite` xác nhận ở phiên hiện tại; không tự xác minh pháp lý hoặc bịa nguồn.

## 10. Giới hạn

- Chưa bật tìm kiếm ngữ nghĩa/vector: repository chưa có `pgvector` và pipeline embedding.
- PDF scan không có lớp chữ cần người dùng nhập nội dung; không giả lập OCR.
- Chưa triển khai Production; mọi migration chỉ được kiểm thử trên cơ sở dữ liệu dùng thử/CI.
