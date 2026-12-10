-- Không lưu mã QR bí mật của lệnh vận chuyển trong nhật ký kiểm toán.
-- tenant_private chứa số giấy tờ của người đại diện: dùng nhật ký đã che giá trị.
create or replace function app.write_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - 'scan_token' end;
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - 'scan_token' end;
  v_row jsonb := coalesce(v_new, v_old);
  v_tenant uuid := coalesce(
    (v_row ->> 'tenant_id')::uuid,
    case when tg_table_name = 'tenants' then (v_row ->> 'id')::uuid end
  );
begin
  if current_setting('app.chuyen_du_lieu', true) = 'on' then return null; end if;
  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (
    v_tenant,
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    coalesce(v_row ->> 'id', v_row ->> 'key', v_row ->> 'role_id'),
    case tg_op
      when 'INSERT' then jsonb_build_object('new', v_new)
      when 'UPDATE' then jsonb_build_object('old', v_old, 'new', v_new)
      else jsonb_build_object('old', v_old)
    end
  );
  return coalesce(new, old);
end;
$function$;

-- Bảng này chứa số định danh của người đại diện; không lưu giá trị đó trong audit.
drop trigger if exists tenant_private_audit on public.tenant_private;
create trigger tenant_private_audit
after insert or update or delete on public.tenant_private
for each row execute function app.write_audit_redacted();

-- Dọn các bản sao bí mật đã được ghi vào audit trước đây; giữ nguyên sự kiện và metadata.
update public.audit_logs
set detail = case when detail ? 'old'
                  then jsonb_set(detail, '{old}', (detail -> 'old') - 'scan_token')
                  else detail end
where entity = 'transport_orders'
  and coalesce(detail -> 'old', '{}'::jsonb) ? 'scan_token';

update public.audit_logs
set detail = case when detail ? 'new'
                  then jsonb_set(detail, '{new}', (detail -> 'new') - 'scan_token')
                  else detail end
where entity = 'transport_orders'
  and coalesce(detail -> 'new', '{}'::jsonb) ? 'scan_token';

update public.audit_logs
set detail = case when detail ? 'old'
                  then jsonb_set(detail, '{old}', (detail -> 'old') - array['director_id_no', 'director_id_date', 'director_id_place'])
                  else detail end
where entity = 'tenant_private'
  and coalesce(detail -> 'old', '{}'::jsonb) ?| array['director_id_no', 'director_id_date', 'director_id_place'];

update public.audit_logs
set detail = case when detail ? 'new'
                  then jsonb_set(detail, '{new}', (detail -> 'new') - array['director_id_no', 'director_id_date', 'director_id_place'])
                  else detail end
where entity = 'tenant_private'
  and coalesce(detail -> 'new', '{}'::jsonb) ?| array['director_id_no', 'director_id_date', 'director_id_place'];
