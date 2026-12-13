-- =====================================================================
-- TMS AI — BACKEND PHASE 02.4: AI WORKFORCE (nhân viên AI & điều hành)
-- =====================================================================
-- Phạm vi: DỮ LIỆU + RPC + RLS. Không giao diện, không AI provider, không Edge Function.
--
-- Nguyên tắc bảo mật (áp dụng cho toàn bộ tệp):
--  1. Mọi bảng có `tenant_id` mặc định `app.current_tenant_id()` và RLS bật.
--  2. Mặc định TỪ CHỐI: `revoke all` rồi mới grant từng quyền (select/insert/…) cho
--     `authenticated`. `anon` không có quyền nào.
--  3. Client KHÔNG được ghi thẳng vào bảng. Mọi thay đổi trạng thái đi qua RPC
--     `security definer` có kiểm tra quyền + tenant ngay trên server.
--  4. Quyền KHÔNG lấy từ dữ liệu client gửi lên; chỉ suy ra từ
--     `auth.uid()` → `public.user_roles` → `public.role_permissions` (hàm `app.has_permission`).
--  5. Nhật ký `ai_activity_log` chỉ thêm, không sửa/xóa; ghi bằng hàm definer.
--
-- Mã quyền dùng ở đây (đã có trong public.permissions từ 20261210230904_phan_quyen_ai.sql):
--   ai.use          — xem nhân viên AI, nhiệm vụ, hàng đợi phê duyệt, nhật ký
--   ai.agent.edit   — tạo, bật/tạm dừng nhân viên AI
--   ai.task.assign  — giao & hủy nhiệm vụ, tạo yêu cầu phê duyệt
--   ai.task.approve — phê duyệt / từ chối yêu cầu
-- Ba mã mới bổ sung ở cuối tệp và KHÔNG tự cấp cho nhóm nào ngoài owner/admin.
-- Lưu ý: quy ước hệ thống CẤM mã quyền kết thúc bằng '.manage' (xem test 30).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Bảng tra cứu loại nhiệm vụ (dùng chung mọi nhà xe — không chứa dữ liệu nhà xe)
-- ---------------------------------------------------------------------
create table public.ai_task_kinds (
  code       text primary key check (code ~ '^[a-z0-9_]{2,40}$'),
  name       text not null check (length(trim(name)) between 1 and 120),
  nhom       text not null check (nhom in ('dieu_hanh', 'ban_ve', 'tai_chinh', 'nhansu', 'khac')),
  can_phe_duyet boolean not null default false,   -- loại việc này có cần người duyệt không
  created_at timestamptz not null default now()
);

insert into public.ai_task_kinds (code, name, nhom, can_phe_duyet) values
  ('dieu_chuyen',   'Điều chuyến / xếp xe',      'dieu_hanh', false),
  ('ban_ve',        'Bán vé & giữ chỗ',           'ban_ve',    false),
  ('gui_hang',      'Hàng hóa & giao nhận',       'dieu_hanh', false),
  ('doi_soat_tien', 'Đối soát doanh thu',         'tai_chinh', true),
  ('nhac_bao_duong','Nhắc bảo dưỡng phương tiện', 'dieu_hanh', false),
  ('bao_cao',       'Tổng hợp báo cáo',           'khac',      false),
  ('hoan_tien',     'Hoàn tiền / hủy vé',         'tai_chinh', true),
  ('khac',          'Việc khác',                  'khac',      false)
on conflict (code) do nothing;

alter table public.ai_task_kinds enable row level security;
revoke all on public.ai_task_kinds from public, anon, authenticated;
grant select on public.ai_task_kinds to authenticated, service_role;
-- Bảng tra cứu: đọc được khi đã đăng nhập, chỉ người có quyền AI mới cần dùng
create policy ai_task_kinds_select on public.ai_task_kinds
  for select to authenticated
  using (app.current_tenant_id() is not null and app.has_permission('ai.use'));

-- ---------------------------------------------------------------------
-- 1. ai_agents — nhân viên AI của từng nhà xe
-- ---------------------------------------------------------------------
create table public.ai_agents (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default app.current_tenant_id() references public.tenants (id) on delete cascade,
  code          text not null check (code ~ '^[a-z0-9_]{2,40}$'),
  name          text not null check (length(trim(name)) between 1 and 120),
  mo_ta         text check (mo_ta is null or length(mo_ta) <= 500),
  -- 'nhap' = mới tạo, chưa hoạt động; 'hoat_dong' = đang làm việc; 'tam_dung' = tạm dừng
  status        text not null default 'nhap' check (status in ('nhap', 'hoat_dong', 'tam_dung')),
  -- Loại nhiệm vụ nhân viên này được nhận (rỗng = mọi loại)
  nhiem_vu      text[] not null default '{}',
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code)
);

create index ai_agents_tenant_status_idx on public.ai_agents (tenant_id, status);

-- Kiểm tra mọi phần tử trong `nhiem_vu` phải là loại nhiệm vụ có thật
create function app.ai_agents_check_kinds()
returns trigger
language plpgsql
set search_path = ''
as $$
declare v_la text;
begin
  foreach v_la in array coalesce(new.nhiem_vu, '{}') loop
    if not exists (select 1 from public.ai_task_kinds k where k.code = v_la) then
      raise exception 'Loại nhiệm vụ không hợp lệ: %', v_la using errcode = '22023';
    end if;
  end loop;
  return new;
end;
$$;
revoke execute on function app.ai_agents_check_kinds() from public, anon, authenticated;
create trigger ai_agents_check_kinds before insert or update on public.ai_agents
  for each row execute function app.ai_agents_check_kinds();

create trigger ai_agents_touch before update on public.ai_agents
  for each row execute function app.touch_updated_at();

-- Không cho đổi tenant hoặc người tạo sau khi đã tạo (chống chiếm chéo nhà xe)
create function app.ai_agent_immutable_cols()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.tenant_id is distinct from old.tenant_id or new.created_by is distinct from old.created_by then
    raise exception 'Không được thay đổi nhà xe hoặc người tạo nhân viên AI' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function app.ai_agent_immutable_cols() from public, anon, authenticated;
create trigger ai_agent_immutable_cols before update on public.ai_agents
  for each row execute function app.ai_agent_immutable_cols();

-- ---------------------------------------------------------------------
-- 2. ai_tasks — nhiệm vụ giao cho nhân viên AI
-- ---------------------------------------------------------------------
create table public.ai_tasks (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default app.current_tenant_id() references public.tenants (id) on delete cascade,
  agent_id      uuid not null,
  kind          text not null references public.ai_task_kinds (code),
  title         text not null check (length(trim(title)) between 3 and 200),
  mo_ta         text check (mo_ta is null or length(mo_ta) <= 2000),
  -- 'cho_giao' -> 'dang_chay' -> 'xong' | 'loi' | 'huy'; 'cho_duyet' khi cần người duyệt
  status        text not null default 'cho_giao'
                check (status in ('cho_giao', 'dang_chay', 'cho_duyet', 'xong', 'loi', 'huy')),
  -- Mức ưu tiên: 1 = cao nhất
  uu_tien       smallint not null default 3 check (uu_tien between 1 and 5),
  han_chot      timestamptz,
  ket_qua       text check (ket_qua is null or length(ket_qua) <= 4000),
  loi           text check (loi is null or length(loi) <= 2000),
  ly_do_huy     text check (ly_do_huy is null or length(ly_do_huy) <= 500),
  assigned_by   uuid default auth.uid(),
  assigned_at   timestamptz,
  started_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, id),
  -- Khoá ngoại tổ hợp: nhiệm vụ KHÔNG thể trỏ sang nhân viên AI của nhà xe khác
  foreign key (tenant_id, agent_id) references public.ai_agents (tenant_id, id) on delete cascade,
  -- Nhiệm vụ đã kết thúc phải có thời điểm kết thúc
  check ((status in ('xong', 'loi', 'huy')) = (finished_at is not null)),
  -- Hủy thì phải có lý do
  check (status <> 'huy' or (ly_do_huy is not null and length(trim(ly_do_huy)) > 0))
);

create index ai_tasks_tenant_status_idx on public.ai_tasks (tenant_id, status, created_at desc);
create index ai_tasks_tenant_agent_idx on public.ai_tasks (tenant_id, agent_id, created_at desc);
create index ai_tasks_han_chot_idx on public.ai_tasks (tenant_id, han_chot)
  where status in ('cho_giao', 'dang_chay', 'cho_duyet');

create trigger ai_tasks_touch before update on public.ai_tasks
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------
-- 3. ai_approvals — hàng đợi phê duyệt của con người
-- ---------------------------------------------------------------------
create table public.ai_approvals (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default app.current_tenant_id() references public.tenants (id) on delete cascade,
  task_id       uuid,
  tieu_de       text not null check (length(trim(tieu_de)) between 3 and 200),
  noi_dung      text check (noi_dung is null or length(noi_dung) <= 4000),
  -- 'cho_duyet' -> 'da_duyet' | 'tu_choi' | 'het_han'
  status        text not null default 'cho_duyet'
                check (status in ('cho_duyet', 'da_duyet', 'tu_choi', 'het_han')),
  -- 1 = gấp
  uu_tien       smallint not null default 3 check (uu_tien between 1 and 5),
  han_xu_ly     timestamptz,
  y_kien        text check (y_kien is null or length(y_kien) <= 2000),
  requested_by  uuid default auth.uid(),
  decided_by    uuid,
  decided_at    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, task_id) references public.ai_tasks (tenant_id, id) on delete cascade,
  -- Quyết định xong phải ghi ai quyết và lúc nào
  check ((status in ('da_duyet', 'tu_choi')) = (decided_by is not null and decided_at is not null)),
  -- 'het_han' chỉ do hệ thống đặt khi nhiệm vụ bị hủy: không có người quyết định
  check (status <> 'het_han' or (decided_by is null and decided_at is null))
);

create index ai_approvals_tenant_status_idx on public.ai_approvals (tenant_id, status, created_at desc);
create index ai_approvals_task_idx on public.ai_approvals (tenant_id, task_id);

create trigger ai_approvals_touch before update on public.ai_approvals
  for each row execute function app.touch_updated_at();

-- 'het_han' là trạng thái do hệ thống đặt (khi nhiệm vụ bị hủy), không phải lựa chọn của
-- người dùng. Chặn việc đặt thẳng để client không tự "làm hết hạn" yêu cầu đang chờ.
create function app.ai_approvals_guard_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'het_han' and old.status is distinct from 'het_han'
     and coalesce(current_setting('app.ai_system', true), '') <> 'on' then
    raise exception 'Trạng thái hết hạn chỉ do hệ thống đặt' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function app.ai_approvals_guard_status() from public, anon, authenticated;
create trigger ai_approvals_guard_status before update on public.ai_approvals
  for each row execute function app.ai_approvals_guard_status();

-- ---------------------------------------------------------------------
-- 4. ai_activity_log — nhật ký hoạt động (chỉ thêm)
-- ---------------------------------------------------------------------
create table public.ai_activity_log (
  id            bigint generated always as identity primary key,
  tenant_id     uuid not null default app.current_tenant_id() references public.tenants (id) on delete cascade,
  agent_id      uuid,
  task_id       uuid,
  approval_id   uuid,
  -- 'info' | 'canh_bao' | 'loi'
  muc_do        text not null default 'info' check (muc_do in ('info', 'canh_bao', 'loi')),
  hanh_dong     text not null check (hanh_dong ~ '^[a-z_]{2,40}$'),
  noi_dung      text not null check (length(trim(noi_dung)) between 1 and 1000),
  actor_id      uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, agent_id) references public.ai_agents (tenant_id, id) on delete set null,
  foreign key (tenant_id, task_id) references public.ai_tasks (tenant_id, id) on delete set null,
  foreign key (tenant_id, approval_id) references public.ai_approvals (tenant_id, id) on delete set null
);

create index ai_activity_log_tenant_created_idx on public.ai_activity_log (tenant_id, created_at desc);
create index ai_activity_log_task_idx on public.ai_activity_log (tenant_id, task_id, created_at desc);

-- Nhật ký là bất biến: chặn sửa và xóa ở tầng trigger (RLS cũng chỉ grant select/insert)
create function app.ai_activity_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Nhật ký hoạt động AI là bất biến: không được sửa hoặc xóa' using errcode = '42501';
end;
$$;
revoke execute on function app.ai_activity_log_immutable() from public, anon, authenticated;
create trigger ai_activity_log_no_update before update or delete on public.ai_activity_log
  for each row execute function app.ai_activity_log_immutable();

-- ---------------------------------------------------------------------
-- 5. Ghi nhật ký (hàm nội bộ, definer) — dùng chung cho mọi RPC bên dưới
-- ---------------------------------------------------------------------
create function app.ai_log(
  p_tenant uuid, p_hanh_dong text, p_noi_dung text,
  p_muc_do text default 'info',
  p_agent uuid default null, p_task uuid default null, p_approval uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.ai_activity_log (tenant_id, agent_id, task_id, approval_id, muc_do, hanh_dong, noi_dung, actor_id)
  values (p_tenant, p_agent, p_task, p_approval, coalesce(p_muc_do, 'info'), p_hanh_dong, left(p_noi_dung, 1000), auth.uid());
end;
$$;
revoke execute on function app.ai_log(uuid, text, text, text, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function app.ai_log(uuid, text, text, text, uuid, uuid, uuid) to service_role;

-- ---------------------------------------------------------------------
-- 6. RLS — bảng AI
--    ENABLE (không FORCE) như quy ước toàn hệ thống: hàm definer cần đọc/ghi.
--    Client `authenticated` chỉ được SELECT; ghi qua RPC.
-- ---------------------------------------------------------------------
alter table public.ai_agents       enable row level security;
alter table public.ai_tasks        enable row level security;
alter table public.ai_approvals    enable row level security;
alter table public.ai_activity_log enable row level security;

revoke all on public.ai_agents       from public, anon, authenticated;
revoke all on public.ai_tasks        from public, anon, authenticated;
revoke all on public.ai_approvals    from public, anon, authenticated;
revoke all on public.ai_activity_log from public, anon, authenticated;

-- Đọc: chỉ người có ai.use VÀ cùng nhà xe. Không cấp insert/update/delete cho client.
grant select on public.ai_agents    to authenticated;
grant select on public.ai_tasks     to authenticated;
grant select on public.ai_approvals to authenticated;
grant select on public.ai_activity_log to authenticated;

grant select, insert, update, delete on public.ai_agents    to service_role;
grant select, insert, update, delete on public.ai_tasks     to service_role;
grant select, insert, update, delete on public.ai_approvals to service_role;
grant select, insert on public.ai_activity_log to service_role;

create policy ai_agents_select on public.ai_agents
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));

create policy ai_tasks_select on public.ai_tasks
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));

create policy ai_approvals_select on public.ai_approvals
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));

create policy ai_activity_log_select on public.ai_activity_log
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));

-- ---------------------------------------------------------------------
-- 7. RPC ĐỌC
--    Trả jsonb gọn cho giao diện. Mọi hàm kiểm tra tenant + quyền ở server.
-- ---------------------------------------------------------------------

-- 7.1 Danh sách nhân viên AI
create function public.ai_workforce_list_agents()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null then
    raise exception 'Chưa đăng nhập hoặc nhà xe không hoạt động' using errcode = '42501';
  end if;
  if not app.has_permission('ai.use') then
    raise exception 'Không có quyền xem nhân viên AI' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'code', a.code, 'name', a.name, 'mo_ta', a.mo_ta,
             'status', a.status, 'nhiem_vu', to_jsonb(a.nhiem_vu),
             'created_at', a.created_at, 'updated_at', a.updated_at) order by a.created_at)
    from public.ai_agents a
    where a.tenant_id = v_tid), '[]'::jsonb);
end;
$$;

-- 7.2 Danh sách nhiệm vụ (lọc theo trạng thái tuỳ chọn)
create function public.ai_workforce_list_tasks(p_status text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null or not app.has_permission('ai.use') then
    raise exception 'Không có quyền xem nhiệm vụ AI' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('cho_giao', 'dang_chay', 'cho_duyet', 'xong', 'loi', 'huy') then
    raise exception 'Trạng thái nhiệm vụ không hợp lệ' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', t.id, 'agent_id', t.agent_id, 'kind', t.kind, 'title', t.title, 'mo_ta', t.mo_ta,
             'status', t.status, 'uu_tien', t.uu_tien, 'han_chot', t.han_chot,
             'ket_qua', t.ket_qua, 'loi', t.loi, 'ly_do_huy', t.ly_do_huy,
             'assigned_at', t.assigned_at, 'finished_at', t.finished_at, 'created_at', t.created_at)
           order by t.uu_tien, t.created_at desc)
    from public.ai_tasks t
    where t.tenant_id = v_tid and (p_status is null or t.status = p_status)), '[]'::jsonb);
end;
$$;

-- 7.3 Hàng đợi phê duyệt
create function public.ai_workforce_list_approvals(p_status text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
begin
  if v_tid is null or not app.has_permission('ai.use') then
    raise exception 'Không có quyền xem hàng đợi phê duyệt' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('cho_duyet', 'da_duyet', 'tu_choi', 'het_han') then
    raise exception 'Trạng thái phê duyệt không hợp lệ' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', ap.id, 'task_id', ap.task_id, 'tieu_de', ap.tieu_de, 'noi_dung', ap.noi_dung,
             'status', ap.status, 'uu_tien', ap.uu_tien, 'han_xu_ly', ap.han_xu_ly,
             'y_kien', ap.y_kien, 'decided_at', ap.decided_at, 'created_at', ap.created_at)
           order by ap.uu_tien, ap.created_at desc)
    from public.ai_approvals ap
    where ap.tenant_id = v_tid and (p_status is null or ap.status = p_status)), '[]'::jsonb);
end;
$$;

-- 7.4 Nhật ký hoạt động (mới nhất trước, tối đa 200 dòng)
create function public.ai_workforce_list_activity(p_limit int default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if v_tid is null or not app.has_permission('ai.use') then
    raise exception 'Không có quyền xem nhật ký AI' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', l.id, 'agent_id', l.agent_id, 'task_id', l.task_id, 'approval_id', l.approval_id,
             'muc_do', l.muc_do, 'hanh_dong', l.hanh_dong, 'noi_dung', l.noi_dung, 'created_at', l.created_at)
           order by l.created_at desc, l.id desc)
    from (select * from public.ai_activity_log where tenant_id = v_tid
          order by created_at desc, id desc limit v_limit) l), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- 8. RPC GHI — mọi kiểm tra quyền nằm ở SERVER
-- ---------------------------------------------------------------------

-- 8.1 Tạo nhân viên AI (cần ai.agent.edit)
create function public.ai_agent_create(p_code text, p_name text, p_mo_ta text default null, p_nhiem_vu text[] default '{}')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_id uuid;
begin
  if v_tid is null then
    raise exception 'Chưa đăng nhập hoặc nhà xe không hoạt động' using errcode = '42501';
  end if;
  if not app.has_permission('ai.agent.edit') then
    raise exception 'Cần quyền tạo hoặc đổi trạng thái nhân viên AI' using errcode = '42501';
  end if;
  if p_code is null or p_code !~ '^[a-z0-9_]{2,40}$' then
    raise exception 'Mã nhân viên AI không hợp lệ (a-z, 0-9, _ ; 2–40 ký tự)' using errcode = '22023';
  end if;
  if p_name is null or length(trim(p_name)) < 1 then
    raise exception 'Thiếu tên nhân viên AI' using errcode = '22023';
  end if;
  insert into public.ai_agents (tenant_id, code, name, mo_ta, nhiem_vu, created_by)
  values (v_tid, p_code, trim(p_name), nullif(trim(coalesce(p_mo_ta, '')), ''), coalesce(p_nhiem_vu, '{}'), auth.uid())
  returning id into v_id;
  perform app.ai_log(v_tid, 'tao_nhan_vien', format('Tạo nhân viên AI %s (%s)', trim(p_name), p_code), 'info', v_id);
  return v_id;
end;
$$;

-- 8.2 Đổi trạng thái nhân viên AI (cần ai.agent.edit)
create function public.ai_agent_set_status(p_agent uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_name text;
begin
  if v_tid is null or not app.has_permission('ai.agent.edit') then
    raise exception 'Cần quyền tạo hoặc đổi trạng thái nhân viên AI' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('nhap', 'hoat_dong', 'tam_dung') then
    raise exception 'Trạng thái nhân viên AI không hợp lệ' using errcode = '22023';
  end if;
  -- Cập nhật có điều kiện tenant: nhân viên AI của nhà xe khác sẽ không khớp dòng nào
  update public.ai_agents a set status = p_status
   where a.id = p_agent and a.tenant_id = v_tid
  returning a.name into v_name;
  if v_name is null then
    raise exception 'Không tìm thấy nhân viên AI trong nhà xe của bạn' using errcode = 'P0002';
  end if;
  perform app.ai_log(v_tid, 'doi_trang_thai_nhan_vien',
    format('Nhân viên AI %s → %s', v_name, p_status), 'info', p_agent);
end;
$$;

-- 8.3 Giao nhiệm vụ (cần ai.task.assign)
create function public.ai_task_assign(
  p_agent uuid, p_title text, p_kind text default 'khac',
  p_mo_ta text default null, p_uu_tien smallint default 3, p_han_chot timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_agent public.ai_agents;
  v_id uuid;
begin
  if v_tid is null or not app.has_permission('ai.task.assign') then
    raise exception 'Cần quyền giao nhiệm vụ AI' using errcode = '42501';
  end if;
  if p_title is null or length(trim(p_title)) < 3 then
    raise exception 'Tiêu đề nhiệm vụ phải có ít nhất 3 ký tự' using errcode = '22023';
  end if;
  if p_kind is null or not exists (select 1 from public.ai_task_kinds k where k.code = p_kind) then
    raise exception 'Loại nhiệm vụ không hợp lệ' using errcode = '22023';
  end if;
  if p_uu_tien is null or p_uu_tien not between 1 and 5 then
    raise exception 'Mức ưu tiên phải từ 1 đến 5' using errcode = '22023';
  end if;
  -- Nhân viên AI phải thuộc CHÍNH nhà xe này
  select * into v_agent from public.ai_agents a where a.id = p_agent and a.tenant_id = v_tid;
  if not found then
    raise exception 'Không tìm thấy nhân viên AI trong nhà xe của bạn' using errcode = 'P0002';
  end if;
  if v_agent.status = 'tam_dung' then
    raise exception 'Nhân viên AI đang tạm dừng, không giao được nhiệm vụ' using errcode = '22023';
  end if;
  -- Nhiệm vụ phải nằm trong danh sách loại việc nhân viên này được nhận (rỗng = mọi loại)
  if array_length(v_agent.nhiem_vu, 1) is not null and not (p_kind = any (v_agent.nhiem_vu)) then
    raise exception 'Nhân viên AI này không nhận loại nhiệm vụ %', p_kind using errcode = '22023';
  end if;

  insert into public.ai_tasks (tenant_id, agent_id, kind, title, mo_ta, uu_tien, han_chot, assigned_by, assigned_at)
  values (v_tid, p_agent, p_kind, trim(p_title), nullif(trim(coalesce(p_mo_ta, '')), ''), p_uu_tien, p_han_chot, auth.uid(), now())
  returning id into v_id;

  perform app.ai_log(v_tid, 'giao_nhiem_vu', format('Giao nhiệm vụ: %s', trim(p_title)), 'info', p_agent, v_id);
  return v_id;
end;
$$;

-- 8.4 Hủy nhiệm vụ (cần ai.task.assign) — bắt buộc lý do
create function public.ai_task_cancel(p_task uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_task public.ai_tasks;
begin
  if v_tid is null or not app.has_permission('ai.task.assign') then
    raise exception 'Cần quyền hủy nhiệm vụ AI' using errcode = '42501';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'Phải ghi lý do hủy (ít nhất 3 ký tự)' using errcode = '22023';
  end if;
  select * into v_task from public.ai_tasks t where t.id = p_task and t.tenant_id = v_tid for update;
  if not found then
    raise exception 'Không tìm thấy nhiệm vụ trong nhà xe của bạn' using errcode = 'P0002';
  end if;
  if v_task.status in ('xong', 'huy') then
    raise exception 'Nhiệm vụ đã kết thúc, không hủy được' using errcode = '22023';
  end if;

  update public.ai_tasks t
     set status = 'huy', ly_do_huy = trim(p_reason), finished_at = now()
   where t.id = p_task and t.tenant_id = v_tid;

  -- Yêu cầu phê duyệt còn treo của nhiệm vụ này cũng hết hiệu lực.
  -- Cờ `app.ai_system` chỉ tồn tại trong phạm vi giao dịch này và chỉ hàm definer đặt được,
  -- để trigger chặn client tự đặt 'het_han'.
  perform set_config('app.ai_system', 'on', true);
  update public.ai_approvals ap
     set status = 'het_han'
   where ap.tenant_id = v_tid and ap.task_id = p_task and ap.status = 'cho_duyet';
  perform set_config('app.ai_system', '', true);

  perform app.ai_log(v_tid, 'huy_nhiem_vu',
    format('Hủy nhiệm vụ "%s": %s', v_task.title, trim(p_reason)), 'canh_bao', v_task.agent_id, p_task);
end;
$$;

-- 8.5 Phê duyệt / từ chối (cần ai.task.approve)
create function public.ai_approval_decide(p_approval uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_ap public.ai_approvals;
begin
  if v_tid is null or not app.has_permission('ai.task.approve') then
    raise exception 'Cần quyền phê duyệt nhiệm vụ AI' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'Thiếu quyết định phê duyệt' using errcode = '22023';
  end if;
  if not p_approve and (p_note is null or length(trim(p_note)) < 3) then
    raise exception 'Từ chối phải ghi lý do (ít nhất 3 ký tự)' using errcode = '22023';
  end if;
  select * into v_ap from public.ai_approvals ap
   where ap.id = p_approval and ap.tenant_id = v_tid for update;
  if not found then
    raise exception 'Không tìm thấy yêu cầu phê duyệt trong nhà xe của bạn' using errcode = 'P0002';
  end if;
  if v_ap.status <> 'cho_duyet' then
    raise exception 'Yêu cầu này đã được xử lý (% )', v_ap.status using errcode = '22023';
  end if;

  update public.ai_approvals ap
     set status = case when p_approve then 'da_duyet' else 'tu_choi' end,
         y_kien = nullif(trim(coalesce(p_note, '')), ''),
         decided_by = auth.uid(),
         decided_at = now()
   where ap.id = p_approval and ap.tenant_id = v_tid;

  -- Duyệt xong: nhiệm vụ liên quan chuyển sang đang chạy. Từ chối: nhiệm vụ dừng ở trạng thái lỗi.
  if v_ap.task_id is not null then
    update public.ai_tasks t
       set status = case when p_approve then 'dang_chay' else 'loi' end,
           started_at = case when p_approve then now() else t.started_at end,
           loi = case when p_approve then null else format('Người duyệt từ chối: %s', trim(coalesce(p_note, ''))) end,
           finished_at = case when p_approve then null else now() end
     where t.id = v_ap.task_id and t.tenant_id = v_tid and t.status = 'cho_duyet';
  end if;

  perform app.ai_log(v_tid, case when p_approve then 'phe_duyet' else 'tu_choi' end,
    format('%s yêu cầu "%s"%s',
           case when p_approve then 'Duyệt' else 'Từ chối' end, v_ap.tieu_de,
           case when nullif(trim(coalesce(p_note, '')), '') is null then '' else ': ' || trim(p_note) end),
    case when p_approve then 'info' else 'canh_bao' end, null, v_ap.task_id, p_approval);
end;
$$;

-- 8.6 Tạo yêu cầu phê duyệt (cần ai.task.assign)
create function public.ai_approval_request(
  p_tieu_de text, p_noi_dung text default null,
  p_task uuid default null, p_uu_tien smallint default 3, p_han_xu_ly timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_task public.ai_tasks;
  v_id uuid;
begin
  if v_tid is null or not app.has_permission('ai.task.assign') then
    raise exception 'Cần quyền tạo yêu cầu phê duyệt AI' using errcode = '42501';
  end if;
  if p_tieu_de is null or length(trim(p_tieu_de)) < 3 then
    raise exception 'Tiêu đề yêu cầu phải có ít nhất 3 ký tự' using errcode = '22023';
  end if;
  if p_uu_tien is null or p_uu_tien not between 1 and 5 then
    raise exception 'Mức ưu tiên phải từ 1 đến 5' using errcode = '22023';
  end if;
  if p_task is not null then
    select * into v_task from public.ai_tasks t where t.id = p_task and t.tenant_id = v_tid;
    if not found then
      raise exception 'Không tìm thấy nhiệm vụ trong nhà xe của bạn' using errcode = 'P0002';
    end if;
  end if;

  insert into public.ai_approvals (tenant_id, task_id, tieu_de, noi_dung, uu_tien, han_xu_ly, requested_by)
  values (v_tid, p_task, trim(p_tieu_de), nullif(trim(coalesce(p_noi_dung, '')), ''), p_uu_tien, p_han_xu_ly, auth.uid())
  returning id into v_id;

  -- Nhiệm vụ liên quan chuyển sang chờ duyệt để không ai coi là đang chạy
  if p_task is not null then
    update public.ai_tasks t set status = 'cho_duyet'
     where t.id = p_task and t.tenant_id = v_tid and t.status in ('cho_giao', 'dang_chay');
  end if;

  perform app.ai_log(v_tid, 'yeu_cau_phe_duyet', format('Yêu cầu phê duyệt: %s', trim(p_tieu_de)),
    'canh_bao', v_task.agent_id, p_task, v_id);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Quyền gọi RPC: chỉ `authenticated`; không anon
-- ---------------------------------------------------------------------
revoke execute on function
  public.ai_workforce_list_agents(),
  public.ai_workforce_list_tasks(text),
  public.ai_workforce_list_approvals(text),
  public.ai_workforce_list_activity(int),
  public.ai_agent_create(text, text, text, text[]),
  public.ai_agent_set_status(uuid, text),
  public.ai_task_assign(uuid, text, text, text, smallint, timestamptz),
  public.ai_task_cancel(uuid, text),
  public.ai_approval_decide(uuid, boolean, text),
  public.ai_approval_request(text, text, uuid, smallint, timestamptz)
from public, anon;

grant execute on function
  public.ai_workforce_list_agents(),
  public.ai_workforce_list_tasks(text),
  public.ai_workforce_list_approvals(text),
  public.ai_workforce_list_activity(int),
  public.ai_agent_create(text, text, text, text[]),
  public.ai_agent_set_status(uuid, text),
  public.ai_task_assign(uuid, text, text, text, smallint, timestamptz),
  public.ai_task_cancel(uuid, text),
  public.ai_approval_decide(uuid, boolean, text),
  public.ai_approval_request(text, text, uuid, smallint, timestamptz)
to authenticated;

grant execute on function
  public.ai_workforce_list_agents(),
  public.ai_workforce_list_tasks(text),
  public.ai_workforce_list_approvals(text),
  public.ai_workforce_list_activity(int)
to service_role;

-- ---------------------------------------------------------------------
-- 10. Bổ sung mã quyền mới (KHÔNG tự cấp cho nhóm nào ngoài owner/admin)
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, name) values
  ('ai.agent.edit',   'ai', 'Tạo và bật/tạm dừng nhân viên AI'),
  ('ai.task.assign',  'ai', 'Giao và hủy nhiệm vụ cho nhân viên AI'),
  ('ai.task.approve', 'ai', 'Phê duyệt / từ chối yêu cầu của nhân viên AI')
on conflict (code) do update set module = excluded.module, name = excluded.name;

-- Giữ nguyên nguyên tắc hiện hữu: chỉ Chủ nhà xe và Quản trị có toàn bộ quyền.
-- Nhóm nghiệp vụ khác KHÔNG được tự cấp; quản trị nhà xe cấp qua màn Vai trò nếu cần.
insert into public.role_permissions (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from public.roles r
cross join public.permissions p
where r.code in ('owner', 'admin')
  and p.code in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 11. Nhật ký hệ thống: ghi mọi thay đổi bảng AI vào public.audit_logs
--     Dùng app.write_audit() (ghi đầy đủ) vì bảng AI chỉ chứa dữ liệu điều hành,
--     KHÔNG chứa mật khẩu/khoá/token. app.write_audit_redacted() sẽ che mất chính
--     cột trạng thái cần truy vết nên không phù hợp ở đây.
-- ---------------------------------------------------------------------
create trigger ai_agents_audit after insert or update or delete on public.ai_agents
  for each row execute function app.write_audit();
create trigger ai_tasks_audit after insert or update or delete on public.ai_tasks
  for each row execute function app.write_audit();
create trigger ai_approvals_audit after insert or update or delete on public.ai_approvals
  for each row execute function app.write_audit();

-- =====================================================================
-- HẾT PHASE 02.4 (phần lược đồ + RPC + RLS)
-- =====================================================================
