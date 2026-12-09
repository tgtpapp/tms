-- =====================================================================
-- Máy văn phòng báo "đang trực" để app biết có máy nào nhận được lệnh đọc tab Vexere hay không.
-- Trước đây lệnh đọc tab nằm im ở trạng thái 'cho' mà app không phân biệt được hai trường hợp:
-- (a) tiện ích chưa bật, Chrome đã đóng, chưa đăng nhập, (b) tiện ích có chạy nhưng gặp lỗi.
-- Nay tiện ích cập nhật last_seen mỗi vòng kiểm tra hàng đợi (30 giây một lần khi Chrome mở),
-- app đọc last_seen để báo đúng "máy văn phòng không trực" thay vì chờ 30 giây rồi báo chung chung.
-- Idempotent: chạy lại an toàn. Không đổi dữ liệu cũ.
-- =====================================================================

create table if not exists public.extension_agents (
  tenant_id  uuid not null default app.current_tenant_id() references public.tenants (id),
  user_id    uuid not null default auth.uid(),
  label      text,
  version    text,
  last_seen  timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

comment on table public.extension_agents is 'Tiện ích trên máy văn phòng: lần cuối còn trực để nhận lệnh đọc tab Vexere';
comment on column public.extension_agents.last_seen is 'Lần cuối máy kiểm tra hàng đợi, tính cả khi không có lệnh';
comment on column public.extension_agents.last_error is 'Lỗi gần nhất khi kiểm tra hàng đợi: mất phiên đăng nhập, mất mạng…';

alter table public.extension_agents enable row level security;

-- Mọi nhân viên trong nhà xe đều xem được máy nào đang trực (để khung Hỏi AI báo trước khi gửi lệnh);
-- chỉ tiện ích của chính tài khoản đó mới ghi/sửa dòng của mình
drop policy if exists extension_agents_select on public.extension_agents;
create policy extension_agents_select on public.extension_agents for select to authenticated
  using (tenant_id = app.current_tenant_id());

drop policy if exists extension_agents_insert on public.extension_agents;
create policy extension_agents_insert on public.extension_agents for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and user_id = auth.uid() and app.has_permission('trip.add'));

drop policy if exists extension_agents_update on public.extension_agents;
create policy extension_agents_update on public.extension_agents for update to authenticated
  using (tenant_id = app.current_tenant_id() and user_id = auth.uid())
  with check (tenant_id = app.current_tenant_id() and user_id = auth.uid());

revoke all on public.extension_agents from public, anon, authenticated;
grant select, insert, update on public.extension_agents to authenticated;
grant all on public.extension_agents to service_role;

-- Dọn lệnh đọc tab đã nằm chờ quá lâu: chúng không còn ý nghĩa (người dùng đã thấy "không phản hồi")
-- và nếu tiện ích bật lại sẽ chạy dồn nhiều ngày một lúc. Đánh dấu lỗi để tiện ích bỏ qua.
update public.extension_commands
   set status = 'loi',
       error = coalesce(nullif(error, ''), 'Hết hạn: không có máy văn phòng nào nhận lệnh trong 30 phút.'),
       updated_at = now()
 where status = 'cho'
   and created_at < now() - interval '30 minutes';
