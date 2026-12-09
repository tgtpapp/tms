-- Hai quyền xem lương là hai trường hợp hợp lệ: người có salary.view
-- hoặc chính nhân viên xem hồ sơ lương của mình. Gộp OR để tránh nhiều permissive policies.
drop policy if exists staff_pay_months_select on public.staff_pay_months;
drop policy if exists staff_pay_months_select_mine on public.staff_pay_months;

create policy staff_pay_months_select on public.staff_pay_months
for select to authenticated
using (
  tenant_id = app.current_tenant_id()
  and (
    app.has_permission('salary.view')
    or app.is_my_staff(staff_id::text)
  )
);
