# TMS AI – Phase 02.9: AI Knowledge Base

Migration: `20261214210002_tms_ai_phase_02_9_knowledge.sql`
Kiểm thử: `supabase/tests/database/102_tms_ai_phase_02_9.test.sql`

## 1. Phạm vi

Kho tri thức doanh nghiệp phục vụ toàn bộ hệ thống TMS AI. **Không tạo dữ liệu doanh nghiệp giả**:
migration không INSERT tài liệu nào, chỉ nạp danh mục phân loại (cấu trúc).

**Không tạo hệ thống tệp thứ hai.** Nội dung tệp dùng lại bucket và bảng `public.documents` sẵn có;
kho tri thức quản lý phần **chỉ mục, phân quyền và dẫn nguồn**.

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

**Tìm kiếm ngữ nghĩa (vector) CHƯA bật** — repository chưa có `pgvector`, chưa có pipeline sinh embedding. Ghi rõ là phần chưa hoàn thành, không giả lập.

## 6. RPC

| RPC | Quyền | Ghi chú |
| --- | --- | --- |
| `ai_kb_search(text, int)` | `ai.kb.read` | Ghi nhật ký `tim_kiem` |
| `ai_kb_document_create(...)` | `ai.kb.edit` | Mã trùng → tự tăng phiên bản |
| `ai_kb_document_update(...)` | `ai.kb.edit` | Không sửa được tài liệu đã lưu trữ |
| `ai_kb_document_publish(uuid)` | `ai.kb.edit` | Đẩy phiên bản cũ cùng mã sang lưu trữ |
| `ai_kb_document_archive(uuid, text)` | `ai.kb.edit` | |
| `ai_kb_chunk_add(uuid, int, text, text)` | `ai.kb.edit` | Người nhập, không phải AI tự sinh |
| `ai_kb_cite(uuid, uuid, text)` | `ai.kb.read` + đọc được tài liệu | Bắt buộc trích đoạn nguyên văn |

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
supabase migration repair --status reverted 20261214200000
```

## 9. Giới hạn đã biết

- Chưa có giao diện quản lý kho tri thức.
- Chưa có tìm kiếm ngữ nghĩa (thiếu `pgvector` + pipeline embedding).
- Chưa tích hợp vào Command Center (cần frontend).

## 10. Trạng thái tích hợp trên main (15/12/2026)

- Nhánh đã được đồng bộ với `main` hiện tại; không còn commit phía sau main.
- Migration dùng phiên bản `20261214210002`, đứng sau migration mới nhất trên main (`20261214210001`), tránh trùng khóa phiên bản với migration VeXeRe `20261214200000`.
- CI trước đó thất bại tại bước khởi động Supabase local do hai migration cùng dùng version `20261214200000`; TypeScript/build của lần chạy đó đã thành công.
- Phase 02.8 (AI Collaboration) chưa tìm thấy PR, issue hoặc migration xác nhận hoàn thành. Theo lộ trình, 02.8 đứng trước 02.9; vì vậy PR này tiếp tục ở Draft, không merge/deploy cho đến khi dependency được giải quyết.
- Migration Phase 03.0/03.1 trong các PR riêng có timestamp cũ hơn 02.9; phải thống nhất thứ tự migration giữa các PR trước khi nghiệm thu merge.
- Không triển khai semantic/vector search, upload tệp hoặc cấu hình phạm vi chi nhánh trong giao diện ở phiên bản này; không giả lập các chức năng chưa có hạ tầng.
