-- Tối ưu initplan cho trusted_devices_own; giữ nguyên phạm vi quyền hiện hành.
alter policy trusted_devices_own on public.trusted_devices using (user_id = (select auth.uid()));
