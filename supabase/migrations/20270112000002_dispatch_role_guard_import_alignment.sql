-- Keep database role validation aligned with the trip-assignment picker.
-- VeXeRe import may bypass trip locks, but must never bypass employee-role validation.
create or replace function app.trip_crew_role_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_position text;
  v_job_title text;
  v_normalized_job_title text;
begin
  if tg_op = 'DELETE' then
    return old;
  end if;

  select s.position, s.job_title
    into v_position, v_job_title
  from public.staff_members s
  where s.tenant_id = new.tenant_id
    and s.id = new.staff_id;

  if not found then
    raise exception 'Nhân viên không thuộc nhà xe của chuyến' using errcode = '23503';
  end if;

  if new.role in ('lai_xe_1', 'lai_xe_2')
     or new.role ~ '^lai_xe_([3-9]|[1-9][0-9]+)$' then
    if v_position <> 'lai_xe' then
      raise exception 'Chỉ nhân viên có chức vụ Lái xe mới được phân công lái xe' using errcode = '22023';
    end if;
  elsif new.role = 'phu_xe' then
    -- Match the UI helper: normalize Vietnamese accents and whitespace;
    -- an explicit job title takes precedence over the staff category.
    v_normalized_job_title := regexp_replace(
      translate(lower(normalize(trim(coalesce(v_job_title, '')), NFC)),
        'áàảãạăắằẳẵặâấầẩẫậđéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵ', 'aaaaaaaaaaaaaaaaadeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyy'),
      '\s+', ' ', 'g'
    );

    if v_normalized_job_title <> '' then
      if v_normalized_job_title <> 'phu xe' then
        raise exception 'Chỉ nhân viên có chức danh Phụ xe mới được phân công phụ xe' using errcode = '22023';
      end if;
    elsif v_position <> 'phu_xe' then
      raise exception 'Chỉ nhân viên có chức vụ Phụ xe mới được phân công phụ xe' using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function app.trip_crew_role_guard() from public, anon, authenticated;
