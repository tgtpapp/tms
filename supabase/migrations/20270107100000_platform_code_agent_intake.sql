-- AI Code Agent intake: quyền riêng trong TMS + hàng đợi yêu cầu cấp nền tảng.
-- Chỉ sao chép nội dung kỹ thuật do người dùng chủ động gửi; không cấp Super Admin quyền đọc dữ liệu vận hành tenant.

insert into public.permissions (code, module, name)
values ('support.code_request', 'support', 'Đề xuất AI sửa mã nguồn')
on conflict (code) do update set module = excluded.module, name = excluded.name;

-- Chỉ Chủ nhà xe được mặc định đề xuất sửa code ở các tenant hiện có.
insert into public.role_permissions (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'support.code_request'
from public.roles r
where r.code = 'owner'
on conflict do nothing;

-- Không để quyền đề xuất sửa code được kế thừa từ quyền quản trị chung.
delete from public.role_permissions rp
using public.roles r
where rp.tenant_id = r.tenant_id
  and rp.role_id = r.id
  and rp.permission_code = 'support.code_request'
  and r.code <> 'owner';

-- Giữ nguyên mọi thay đổi trước đó của seed_system_roles; chỉ loại quyền đặc biệt này khỏi nhóm admin mặc định.
do $$
declare
  v_definition text;
  v_old text := 'where r.tenant_id = p_tenant_id and r.code in (''owner'', ''admin'');';
  v_new text := 'where r.tenant_id = p_tenant_id and r.code in (''owner'', ''admin'') and (r.code = ''owner'' or p.code <> ''support.code_request'');';
begin
  select pg_get_functiondef('app.seed_system_roles(uuid)'::regprocedure) into v_definition;
  if position(v_old in v_definition) = 0 then
    raise exception 'Không tìm thấy đoạn seed_system_roles cần chỉnh; dừng để tránh thay đổi sai quyền mặc định';
  end if;
  v_definition := replace(v_definition, v_old, v_new);
  execute v_definition;
end;
$$;

create table public.platform_code_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  source_ticket_id uuid not null,
  request_text text not null check (length(trim(request_text)) between 3 and 2000),
  context jsonb not null default '{}'::jsonb check (length(context::text) <= 8000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  review_note text check (review_note is null or length(review_note) <= 500),
  unique (source_ticket_id),
  foreign key (tenant_id, source_ticket_id)
    references public.support_tickets(tenant_id, id) on delete cascade
);

create index platform_code_requests_status_created_idx
  on public.platform_code_requests(status, created_at desc);

alter table public.platform_code_requests enable row level security;
revoke all on public.platform_code_requests from public, anon, authenticated;
grant all on public.platform_code_requests to service_role;

-- Redact credential-like values before copying any user-supplied text into the platform queue.
-- This is defense-in-depth: the original support ticket remains tenant-scoped; the platform queue
-- receives only the sanitized copy.
create or replace function app.support_code_agent_redact(p_text text)
returns text
language sql immutable set search_path = ''
as $$
  select regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(coalesce(p_text, ''),
          '(?i)bearer[[:space:]]+[A-Za-z0-9._~+/-]+=*',
          'Bearer [REDACTED]', 'g'),
        '(?i)(api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|passwd|secret|service[_-]?role|private[_-]?key)[[:space:]]*[:=][[:space:]]*("[^"]*"|''[^'']*''|[^[:space:],;&}]+)',
        '[REDACTED]', 'g'),
      'AIza[0-9A-Za-z_-]{20,}', '[REDACTED_GOOGLE_KEY]', 'g'),
    '(gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16})', '[REDACTED_TOKEN]', 'g')
$$;
revoke execute on function app.support_code_agent_redact(text) from public, anon, authenticated;

create or replace function app.support_code_agent_clean_context(p jsonb)
returns jsonb
language sql immutable set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'screen', app.support_code_agent_redact(left(p ->> 'screen', 80)),
    'path', app.support_code_agent_redact(left(p ->> 'path', 200)),
    'ua', app.support_code_agent_redact(left(p ->> 'ua', 300)),
    'online', case when jsonb_typeof(p -> 'online') = 'boolean' then p -> 'online' end,
    'new_version', case when jsonb_typeof(p -> 'new_version') = 'boolean' then p -> 'new_version' end,
    'session', case when p ->> 'session' in ('ok', 'loi') then p ->> 'session' end,
    'at', left(p ->> 'at', 40),
    'need', (select jsonb_agg(left(n, 40)) from (
      select n from jsonb_array_elements_text(
        case when jsonb_typeof(p -> 'need') = 'array' then p -> 'need' else '[]'::jsonb end
      ) n limit 5
    ) s),
    'errors', (select jsonb_agg(app.support_code_agent_redact(left(e, 500))) from (
      select e from jsonb_array_elements_text(
        case when jsonb_typeof(p -> 'errors') = 'array' then p -> 'errors' else '[]'::jsonb end
      ) with ordinality x(e, i)
      order by i desc limit 10
    ) s)
  ))
$$;
revoke execute on function app.support_code_agent_clean_context(jsonb) from public, anon, authenticated;

-- Tenant caller: must have the explicit support.code_request permission.
-- The request is copied to a platform-scoped queue; no tenant operational tables are exposed to Super Admin.
create function public.support_code_request_open(p_text text, p_context jsonb default '{}'::jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
  v_user uuid := auth.uid();
  v_ticket uuid;
begin
  if v_tenant is null or v_user is null then
    raise exception 'Chưa đăng nhập nhà xe' using errcode = '42501';
  end if;
  if not app.has_permission_anywhere('support.code_request') then
    raise exception 'Tài khoản chưa được cấp quyền đề xuất AI sửa mã nguồn' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_text, ''))) < 3 or length(p_text) > 2000 then
    raise exception 'Nội dung yêu cầu phải từ 3 đến 2000 ký tự' using errcode = '22023';
  end if;

  v_ticket := public.support_open(p_text, p_context);

  insert into public.platform_code_requests (tenant_id, source_ticket_id, request_text, context)
  values (v_tenant, v_ticket, app.support_code_agent_redact(trim(p_text)), app.support_code_agent_clean_context(coalesce(p_context, '{}'::jsonb)))
  on conflict (source_ticket_id) do nothing;

  if found then
    insert into public.support_messages (tenant_id, ticket_id, sender, body)
    values (v_tenant, v_ticket, 'bot',
      'Yêu cầu sửa mã nguồn đã được chuyển tới hàng đợi Super Admin. Chưa có thay đổi code nào được thực hiện; Super Admin sẽ xem xét trước.');
    update public.support_tickets set updated_at = now()
    where tenant_id = v_tenant and id = v_ticket;
  end if;

  return v_ticket;
end;
$$;
revoke execute on function public.support_code_request_open(text, jsonb) from public, anon, authenticated;
grant execute on function public.support_code_request_open(text, jsonb) to authenticated;

-- Platform-only read API. Deliberately omits tenant_id, user identity and all ticket / operational data.
create function public.platform_code_requests_list()
returns table (
  id uuid,
  source_ticket_id uuid,
  request_text text,
  context jsonb,
  status text,
  created_at timestamptz,
  reviewed_at timestamptz,
  review_note text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được xem hàng đợi AI Code Agent' using errcode = '42501';
  end if;
  return query
    select r.id, r.source_ticket_id, r.request_text, r.context, r.status, r.created_at, r.reviewed_at, r.review_note
    from public.platform_code_requests r
    order by r.created_at desc
    limit 200;
end;
$$;
revoke execute on function public.platform_code_requests_list() from public, anon, authenticated;
grant execute on function public.platform_code_requests_list() to authenticated;

-- Approval is a review state only. It does not execute code until a separately authenticated coding runtime is connected.
create function public.platform_code_request_set_status(
  p_request_id uuid,
  p_status text,
  p_note text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được duyệt yêu cầu AI Code Agent' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('approved', 'rejected') then
    raise exception 'Trạng thái duyệt không hợp lệ' using errcode = '22023';
  end if;
  if p_note is not null and length(p_note) > 500 then
    raise exception 'Ghi chú tối đa 500 ký tự' using errcode = '22023';
  end if;

  update public.platform_code_requests
  set status = p_status,
      reviewed_at = now(),
      reviewed_by = auth.uid(),
      review_note = nullif(trim(p_note), '')
  where id = p_request_id and status = 'pending';

  if not found then
    raise exception 'Không tìm thấy yêu cầu hoặc yêu cầu đã được xử lý' using errcode = 'P0002';
  end if;

  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (
    null,
    auth.uid(),
    case when p_status = 'approved' then 'approve' else 'reject' end,
    'platform_code_request',
    p_request_id::text,
    jsonb_build_object('status', p_status, 'note', nullif(trim(p_note), ''))
  );
end;
$$;
revoke execute on function public.platform_code_request_set_status(uuid, text, text) from public, anon, authenticated;
grant execute on function public.platform_code_request_set_status(uuid, text, text) to authenticated;
