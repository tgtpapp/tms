-- The multi-driver assignment RPC must use the granular permission introduced in
-- 20261120110000_phan_quyen_xem_them_sua_xoa.sql, not the removed trip.manage code.
-- Update the existing definition without replacing its other validation logic.
do $$
declare
  v_definition text;
  v_legacy text := $old$app.has_permission('trip.manage')$old$;
  v_current text := $new$app.has_permission('trip.edit')$new$;
begin
  v_definition := pg_get_functiondef(
    'public.assign_trip_multi(uuid, uuid, uuid[], uuid, text)'::regprocedure
  );

  if position(v_legacy in v_definition) > 0 then
    execute replace(v_definition, v_legacy, v_current);
  elsif position('app.can_issue_order()' in v_definition) = 0
        and position(v_current in v_definition) = 0 then
    raise exception 'Không tìm thấy kiểm tra quyền hợp lệ của public.assign_trip_multi';
  end if;
end;
$$;

revoke execute on function public.assign_trip_multi(uuid, uuid, uuid[], uuid, text)
  from public, anon, authenticated;
grant execute on function public.assign_trip_multi(uuid, uuid, uuid[], uuid, text)
  to authenticated, service_role;
