-- Giới hạn dữ liệu cấu hình AI banner: người dùng thường chỉ đọc số ảnh/ngày.
-- Cấu hình AI chỉ được đọc/ghi qua RPC có kiểm tra quyền settings.view/settings.edit.
revoke select on public.banner_settings from authenticated;
grant select (tenant_id, per_day, updated_at) on public.banner_settings to authenticated;

create or replace function public.banner_ai_settings_get(p_tenant_id uuid)
returns table (ai_enabled boolean, ai_monthly_cap integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or p_tenant_id is distinct from app.current_tenant_id()
     or not (app.has_permission('settings.view') or app.has_permission('settings.edit')) then
    raise exception 'Không có quyền xem cấu hình AI banner' using errcode = '42501';
  end if;

  return query
    select s.ai_enabled, s.ai_monthly_cap
    from public.banner_settings s
    where s.tenant_id = p_tenant_id;
end;
$$;

create or replace function public.banner_ai_settings_set(
  p_tenant_id uuid,
  p_ai_enabled boolean default null,
  p_ai_monthly_cap integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or p_tenant_id is distinct from app.current_tenant_id()
     or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền sửa cấu hình AI banner' using errcode = '42501';
  end if;

  if p_ai_monthly_cap is not null and p_ai_monthly_cap not between 0 and 31 then
    raise exception 'Hạn mức AI phải từ 0 đến 31' using errcode = '22023';
  end if;

  update public.banner_settings
     set ai_enabled = coalesce(p_ai_enabled, ai_enabled),
         ai_monthly_cap = coalesce(p_ai_monthly_cap, ai_monthly_cap)
   where tenant_id = p_tenant_id;

  if not found then
    insert into public.banner_settings (tenant_id, ai_enabled, ai_monthly_cap)
    values (p_tenant_id, coalesce(p_ai_enabled, false), coalesce(p_ai_monthly_cap, 30));
  end if;
end;
$$;

revoke all on function public.banner_ai_settings_get(uuid) from public, anon;
revoke all on function public.banner_ai_settings_set(uuid, boolean, integer) from public, anon;
grant execute on function public.banner_ai_settings_get(uuid) to authenticated;
grant execute on function public.banner_ai_settings_set(uuid, boolean, integer) to authenticated;
