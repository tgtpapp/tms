-- Tối ưu initplan cho session_devices_own; giữ nguyên phạm vi quyền hiện hành.
alter policy session_devices_own on public.session_devices using (user_id = (select auth.uid()));
