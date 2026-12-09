-- Tối ưu initplan cho platform_admins_select; giữ nguyên phạm vi quyền hiện hành.
alter policy platform_admins_select on public.platform_admins using (user_id = (select auth.uid()));
