-- Quyền riêng cho trợ lý AI trung tâm.
-- Quyền tra cứu/phân tích phải đi cùng quyền xem từng module và RLS hiện hữu.
insert into public.permissions (code, module, name) values
  ('ai.use', 'ai', 'Sử dụng Hỏi AI'),
  ('ai.data.view', 'ai', 'Tra cứu dữ liệu nhà xe qua AI'),
  ('ai.analyze', 'ai', 'Phân tích, so sánh và tổng hợp dữ liệu qua AI')
on conflict (code) do update
set module = excluded.module, name = excluded.name;

-- Giữ nguyên nguyên tắc hệ thống: Chủ nhà xe và Quản trị có toàn bộ quyền.
-- Không tự cấp quyền AI cho các nhóm nghiệp vụ khác.
insert into public.role_permissions (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from public.roles r
cross join public.permissions p
where r.code in ('owner', 'admin')
  and p.code in ('ai.use', 'ai.data.view', 'ai.analyze')
on conflict do nothing;
