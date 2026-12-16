-- =====================================================================
-- TMS AI – PHASE 03.0: AUTONOMOUS OPERATIONS
-- =====================================================================
-- Bộ giám sát phát hiện vấn đề vận hành từ DỮ LIỆU THẬT của TMS, đề xuất cách xử lý,
-- và chỉ tự thực hiện những hành động ít rủi ro đã được bật rõ ràng.
--
-- Nguyên tắc cứng (theo chỉ đạo II.7 và 03.0):
--  1. KHÔNG giả lập phát hiện. Mọi cảnh báo sinh ra từ truy vấn trên bảng thật
--     (vehicles, vehicle_km, repair_orders, documents, staff_members, trips...).
--  2. KHÔNG tự động xóa dữ liệu, sửa chứng từ tài chính, thanh toán, thay đổi hợp đồng.
--     Migration này KHÔNG có bất kỳ hành động ghi nào vào bảng nghiệp vụ.
--  3. Hành động nhạy cảm phải qua phê duyệt con người (dùng lại ai_approvals của 02.4).
--  4. Chống thực thi trùng bằng khoá duy nhất (rule, đối tượng, kỳ) + cửa sổ chống lặp.
--  5. Có dừng khẩn cấp ở cấp toàn hệ thống và cấp từng quy tắc.
--  6. Nhật ký trước và sau khi chạy (ai_activity_log append-only).
--
-- Ngoài phạm vi: giao diện, AI provider, tác vụ tự động ghi dữ liệu nghiệp vụ.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Cấu hình giám sát theo từng nhà xe
-- ---------------------------------------------------------------------
create table public.ai_ops_settings (
  tenant_id        uuid primary key default app.current_tenant_id()
                     references public.tenants (id) on delete cascade,
  -- Dừng khẩn cấp: bật = không quy tắc nào chạy được, kể cả quy tắc đã bật
  emergency_stop   boolean not null default false,
  emergency_reason text check (emergency_reason is null or length(trim(emergency_reason)) <= 300),
  stopped_by       uuid,
  stopped_at       timestamptz,
  -- Giới hạn tần suất toàn cục (chống bão cảnh báo)
  max_alerts_per_run int not null default 50 check (max_alerts_per_run between 1 and 500),
  updated_at       timestamptz not null default now()
);
create trigger ai_ops_settings_touch before update on public.ai_ops_settings
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------
-- 2. Quy tắc giám sát (yêu cầu 03.0.2: ngưỡng cấu hình được)
--    `detector` là TÊN ĐỊNH DANH của một truy vấn CÓ THẬT trong app.ai_ops_run().
--    Không phải chuỗi SQL tự do ⇒ không có đường injection, không có SQL do client gửi.
-- ---------------------------------------------------------------------
create table public.ai_ops_rules (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default app.current_tenant_id() references public.tenants (id) on delete cascade,
  code          text not null check (code ~ '^[a-z][a-z0-9_]{2,40}$'),
  name          text not null check (length(trim(name)) between 3 and 160),
  -- Bộ phát hiện: chỉ nhận các giá trị trong danh sách đóng
  detector      text not null check (detector in (
                  'bao_duong_qua_han',     -- xe quá hạn bảo dưỡng theo km/tháng
                  'giay_to_sap_het_han',   -- giấy tờ xe/nhân sự sắp hết hạn
                  'xe_khong_chay',         -- xe không phát sinh km trong N ngày
                  'chuyen_thieu_xe_lai',   -- chuyến đã lên lịch nhưng thiếu xe hoặc lái
                  'cong_viec_qua_han'      -- nhiệm vụ AI quá hạn chót
                )),
  -- Mức nghiêm trọng (yêu cầu 03.0.3)
  severity      text not null default 'canh_bao' check (severity in ('thap', 'canh_bao', 'nghiem_trong')),
  -- Ngưỡng cấu hình được (yêu cầu 03.0.2). Ý nghĩa tuỳ detector, ghi rõ ở docs.
  threshold     int not null default 7 check (threshold between 0 and 1000000),
  -- Quy tắc có được bật không. Mặc định TẮT: phải bật rõ ràng.
  enabled       boolean not null default false,
  -- Cho phép TỰ ĐỘNG thực hiện hành động ít rủi ro? Mặc định KHÔNG.
  -- Hiện tại chỉ có một hành động tự động duy nhất: tạo nhiệm vụ AI để con người xử lý.
  auto_action   boolean not null default false,
  -- Chống lặp: một quy tắc không sinh lại cảnh báo cho cùng đối tượng trong N giờ
  cooldown_hours int not null default 24 check (cooldown_hours between 1 and 720),
  last_run_at   timestamptz,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code)
);
create index ai_ops_rules_tenant_idx on public.ai_ops_rules (tenant_id, enabled);
create trigger ai_ops_rules_touch before update on public.ai_ops_rules
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------
-- 3. Cảnh báo (sự kiện phát hiện được)
-- ---------------------------------------------------------------------
create table public.ai_ops_alerts (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default app.current_tenant_id() references public.tenants (id) on delete cascade,
  rule_id      uuid not null,
  -- Đối tượng bị ảnh hưởng: loại + id (không khoá ngoại vì trỏ nhiều bảng khác nhau)
  subject_kind text not null check (subject_kind in ('vehicle', 'staff', 'trip', 'document', 'ai_task')),
  subject_id   uuid not null,
  severity     text not null check (severity in ('thap', 'canh_bao', 'nghiem_trong')),
  title        text not null check (length(trim(title)) between 1 and 200),
  -- Căn cứ: số liệu thật đã dẫn tới kết luận này (yêu cầu 03.0.4, 03.0.10)
  evidence     jsonb not null default '{}',
  -- Đề xuất xử lý kèm lý do
  suggestion   text check (suggestion is null or length(suggestion) <= 1000),
  status       text not null default 'moi'
               check (status in ('moi', 'dang_xu_ly', 'da_xu_ly', 'bo_qua')),
  -- Khoá chống trùng: rule + đối tượng + kỳ. NULL được phép (không chặn).
  dedup_key    text,
  task_id      uuid,          -- nhiệm vụ AI được tạo nếu bật auto_action
  acknowledged_by uuid,
  acknowledged_at timestamptz,
  created_at   timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, rule_id) references public.ai_ops_rules (tenant_id, id) on delete cascade,
  foreign key (tenant_id, task_id) references public.ai_tasks (tenant_id, id) on delete set null
);
-- Chỉ khóa trùng với cảnh báo còn mở. Cảnh báo đã kết thúc vẫn được giữ để bảo toàn lịch sử.
create unique index ai_ops_alerts_active_dedup_idx
  on public.ai_ops_alerts (tenant_id, dedup_key)
  where dedup_key is not null and status in ('moi', 'dang_xu_ly');
create index ai_ops_alerts_tenant_status_idx on public.ai_ops_alerts (tenant_id, status, created_at desc);
create index ai_ops_alerts_rule_idx on public.ai_ops_alerts (tenant_id, rule_id, created_at desc);

-- Trạng thái cảnh báo: không cho quay lại 'moi' sau khi đã xử lý (chống làm lại việc)
create function app.ai_ops_alerts_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.tenant_id is distinct from old.tenant_id or new.rule_id is distinct from old.rule_id
       or new.subject_id is distinct from old.subject_id then
      raise exception 'Không được đổi nhà xe, quy tắc hoặc đối tượng của cảnh báo'
        using errcode = '42501';
    end if;
    if old.status in ('da_xu_ly', 'bo_qua') and new.status = 'moi' then
      raise exception 'Cảnh báo đã kết thúc không mở lại được; hãy để quy tắc sinh cảnh báo mới'
        using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
revoke all on function app.ai_ops_alerts_guard() from public, anon, authenticated;
create trigger ai_ops_alerts_guard before update on public.ai_ops_alerts
  for each row execute function app.ai_ops_alerts_guard();

-- ---------------------------------------------------------------------
-- 4. Lần chạy giám sát (nhật ký trước/sau — yêu cầu 03.0.9)
-- ---------------------------------------------------------------------
create table public.ai_ops_runs (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete restrict,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz not null default now(),
  triggered_by uuid,
  -- ai = do tác vụ định kỳ gọi bằng service_role; nguoi = người bấm chạy
  source       text not null default 'nguoi' check (source in ('nguoi', 'ai')),
  rules_checked int not null default 0,
  alerts_created int not null default 0,
  alerts_suppressed int not null default 0,
  status       text not null
               check (status in ('xong', 'loi', 'dung_khan_cap')),
  error        text check (error is null or length(error) <= 1000),
  unique (tenant_id, id)
);
create index ai_ops_runs_tenant_idx on public.ai_ops_runs (tenant_id, started_at desc);

create function app.ai_ops_runs_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Lịch sử chạy giám sát là bất biến' using errcode = '42501';
end $$;
revoke all on function app.ai_ops_runs_immutable() from public, anon, authenticated;
create trigger ai_ops_runs_immutable before update or delete on public.ai_ops_runs
  for each row execute function app.ai_ops_runs_immutable();

-- ---------------------------------------------------------------------
-- 5. RLS + quyền
-- ---------------------------------------------------------------------
alter table public.ai_ops_settings enable row level security;
alter table public.ai_ops_rules    enable row level security;
alter table public.ai_ops_alerts   enable row level security;
alter table public.ai_ops_runs     enable row level security;

revoke all on public.ai_ops_settings, public.ai_ops_rules, public.ai_ops_alerts, public.ai_ops_runs
  from public, anon, authenticated;
grant select on public.ai_ops_settings, public.ai_ops_rules, public.ai_ops_alerts, public.ai_ops_runs
  to authenticated;
grant all on public.ai_ops_settings, public.ai_ops_rules, public.ai_ops_alerts, public.ai_ops_runs
  to service_role;

create policy ai_ops_settings_select on public.ai_ops_settings for select to authenticated
  using (tenant_id = app.current_tenant_id()
         and coalesce(app.is_tenant_admin() or app.has_permission('ai.use') or app.has_permission('ai.ops.edit') or app.has_permission('ai.ops.run') or app.has_permission('ai.ops.approve'), false));
create policy ai_ops_rules_select on public.ai_ops_rules for select to authenticated
  using (tenant_id = app.current_tenant_id()
         and coalesce(app.is_tenant_admin() or app.has_permission('ai.use') or app.has_permission('ai.ops.edit') or app.has_permission('ai.ops.run') or app.has_permission('ai.ops.approve'), false));
create policy ai_ops_alerts_select on public.ai_ops_alerts for select to authenticated
  using (tenant_id = app.current_tenant_id()
         and coalesce(app.is_tenant_admin() or app.has_permission('ai.use') or app.has_permission('ai.ops.edit') or app.has_permission('ai.ops.run') or app.has_permission('ai.ops.approve'), false));
create policy ai_ops_runs_select on public.ai_ops_runs for select to authenticated
  using (tenant_id = app.current_tenant_id()
         and coalesce(app.is_tenant_admin() or app.has_permission('ai.use') or app.has_permission('ai.ops.edit') or app.has_permission('ai.ops.run') or app.has_permission('ai.ops.approve'), false));

-- Mã quyền: cấu hình quy tắc và bật tự động là quyền riêng, không dùng lại ai.use
insert into public.permissions (code, module, name) values
  ('ai.ops.edit',    'ai', 'Giám sát tự động: cấu hình quy tắc và ngưỡng'),
  ('ai.ops.run',     'ai', 'Giám sát tự động: chạy kiểm tra và xử lý cảnh báo'),
  ('ai.ops.approve', 'ai', 'Giám sát tự động: bật/tắt tự động thực hiện và dừng khẩn cấp')
on conflict (code) do update set module = excluded.module, name = excluded.name;

insert into public.role_permissions (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
  from public.roles r cross join public.permissions p
 where r.code in ('owner', 'admin')
   and p.code in ('ai.ops.edit', 'ai.ops.run', 'ai.ops.approve')
on conflict do nothing;

create function app.ai_ops_require(p_permission text)
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare v_tenant uuid := app.current_tenant_id();
begin
  if auth.uid() is null or v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc phiên không thuộc nhà xe đang hoạt động'
      using errcode = '42501';
  end if;
  if p_permission not in ('ai.ops.edit', 'ai.ops.run', 'ai.ops.approve')
     or not (app.is_tenant_admin() or app.has_permission(p_permission)) then
    raise exception 'Không có quyền thực hiện thao tác giám sát' using errcode = '42501';
  end if;
  return v_tenant;
end;
$$;
revoke all on function app.ai_ops_require(text) from public, anon, authenticated;
grant execute on function app.ai_ops_require(text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. Cấu hình + dừng khẩn cấp (yêu cầu 03.0.8)
-- ---------------------------------------------------------------------
create function public.ai_ops_settings_get()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_tenant uuid := app.current_tenant_id();
begin
  if auth.uid() is null or v_tenant is null
     or not (app.is_tenant_admin() or app.has_permission('ai.use') or app.has_permission('ai.ops.edit') or app.has_permission('ai.ops.run') or app.has_permission('ai.ops.approve')) then
    raise exception 'Không có quyền xem cấu hình giám sát' using errcode = '42501';
  end if;
  return coalesce(
    (select to_jsonb(s) - 'tenant_id' from public.ai_ops_settings s where s.tenant_id = v_tenant),
    jsonb_build_object('emergency_stop', false, 'max_alerts_per_run', 50));
end;
$$;

create function public.ai_ops_emergency_stop(p_enabled boolean, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_ops_require('ai.ops.approve');
begin
  if p_enabled is null then
    raise exception 'Thiếu trạng thái dừng khẩn cấp' using errcode = '22023';
  end if;
  if p_enabled and (p_reason is null or length(trim(p_reason)) < 3) then
    raise exception 'Bật dừng khẩn cấp phải ghi lý do (ít nhất 3 ký tự)' using errcode = '22023';
  end if;

  insert into public.ai_ops_settings (tenant_id, emergency_stop, emergency_reason, stopped_by, stopped_at)
  values (v_tenant, p_enabled,
          case when p_enabled then trim(p_reason) end,
          case when p_enabled then auth.uid() end,
          case when p_enabled then now() end)
  on conflict (tenant_id) do update
    set emergency_stop = excluded.emergency_stop,
        emergency_reason = case when excluded.emergency_stop then excluded.emergency_reason
                                else null end,
        stopped_by = case when excluded.emergency_stop then excluded.stopped_by else null end,
        stopped_at = case when excluded.emergency_stop then excluded.stopped_at else null end;

  insert into public.ai_activity_log (tenant_id, level, message, actor_id)
  values (v_tenant, case when p_enabled then 'canh_bao' else 'info' end,
          case when p_enabled
               then format('BẬT dừng khẩn cấp giám sát tự động. Lý do: %s', trim(p_reason))
               else 'Đã TẮT dừng khẩn cấp, giám sát tự động được phép chạy lại' end,
          auth.uid());
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Quản lý quy tắc
-- ---------------------------------------------------------------------
create function public.ai_ops_rule_upsert(
  p_code text,
  p_name text,
  p_detector text,
  p_severity text default 'canh_bao',
  p_threshold int default 7,
  p_cooldown_hours int default 24,
  p_enabled boolean default false
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_ops_require('ai.ops.edit');
  v_id uuid;
begin
  if p_code is null or p_code !~ '^[a-z][a-z0-9_]{2,40}$' then
    raise exception 'Mã quy tắc không hợp lệ' using errcode = '22023';
  end if;
  if p_name is null or length(trim(p_name)) not between 3 and 160 then
    raise exception 'Tên quy tắc phải từ 3 đến 160 ký tự' using errcode = '22023';
  end if;
  if p_detector not in ('bao_duong_qua_han', 'giay_to_sap_het_han', 'xe_khong_chay',
                        'chuyen_thieu_xe_lai', 'cong_viec_qua_han') then
    raise exception 'Bộ phát hiện không hợp lệ' using errcode = '22023';
  end if;
  if p_severity not in ('thap', 'canh_bao', 'nghiem_trong') then
    raise exception 'Mức nghiêm trọng không hợp lệ' using errcode = '22023';
  end if;
  if p_threshold is null or p_threshold < 0
     or (p_detector = 'bao_duong_qua_han' and p_threshold > 1000000)
     or (p_detector <> 'bao_duong_qua_han' and p_threshold > 3650) then
    raise exception 'Ngưỡng không hợp lệ với bộ phát hiện (bảo dưỡng: 0–1.000.000 km; bộ khác: 0–3.650 ngày/giờ)'
      using errcode = '22023';
  end if;
  if p_cooldown_hours is null or p_cooldown_hours not between 1 and 720 then
    raise exception 'Thời gian chống lặp phải từ 1 đến 720 giờ' using errcode = '22023';
  end if;

  insert into public.ai_ops_rules (tenant_id, code, name, detector, severity, threshold,
                                   cooldown_hours, enabled, created_by)
  values (v_tenant, p_code, trim(p_name), p_detector, p_severity, p_threshold,
          p_cooldown_hours, coalesce(p_enabled, false), auth.uid())
  on conflict (tenant_id, code) do update
    set name = excluded.name,
        detector = excluded.detector,
        severity = excluded.severity,
        threshold = excluded.threshold,
        cooldown_hours = excluded.cooldown_hours,
        enabled = excluded.enabled
  returning id into v_id;

  insert into public.ai_activity_log (tenant_id, level, message, actor_id)
  values (v_tenant, 'info',
          format('Đã cấu hình quy tắc giám sát %s (%s, ngưỡng %s, %s)',
                 trim(p_name), p_detector, p_threshold,
                 case when coalesce(p_enabled, false) then 'bật' else 'tắt' end),
          auth.uid());
  return v_id;
end;
$$;

-- Bật tự động thực hiện là hành động NGUY HIỂM: cần quyền riêng ai.ops.approve
create function public.ai_ops_rule_set_auto(p_rule uuid, p_auto boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_ops_require('ai.ops.approve');
  v_name text;
begin
  update public.ai_ops_rules
     set auto_action = coalesce(p_auto, false)
   where tenant_id = v_tenant and id = p_rule
  returning name into v_name;
  if not found then
    raise exception 'Không tìm thấy quy tắc trong nhà xe hiện tại' using errcode = 'P0002';
  end if;

  insert into public.ai_activity_log (tenant_id, level, message, actor_id)
  values (v_tenant, case when coalesce(p_auto, false) then 'canh_bao' else 'info' end,
          format('%s tự động thực hiện cho quy tắc %s',
                 case when coalesce(p_auto, false) then 'BẬT' else 'TẮT' end, v_name),
          auth.uid());
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Xử lý cảnh báo
-- ---------------------------------------------------------------------
create function public.ai_ops_alert_update(p_alert uuid, p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_ops_require('ai.ops.run');
begin
  if p_status not in ('dang_xu_ly', 'da_xu_ly', 'bo_qua') then
    raise exception 'Trạng thái cảnh báo không hợp lệ' using errcode = '22023';
  end if;
  update public.ai_ops_alerts
     set status = p_status,
         acknowledged_by = auth.uid(),
         acknowledged_at = now()
   where tenant_id = v_tenant and id = p_alert and status <> 'da_xu_ly';
  if not found then
    raise exception 'Không tìm thấy cảnh báo hoặc cảnh báo đã xử lý xong' using errcode = 'P0002';
  end if;

  insert into public.ai_activity_log (tenant_id, level, message, actor_id)
  values (v_tenant, 'info', format('Cập nhật cảnh báo %s sang %s', p_alert, p_status), auth.uid());
end;
$$;

-- ---------------------------------------------------------------------
-- 9. CHẠY GIÁM SÁT — mỗi detector là một truy vấn CỐ ĐỊNH trên dữ liệu thật
--    Không nhận SQL từ client. Chỉ đọc bảng nghiệp vụ, không ghi.
-- ---------------------------------------------------------------------
create function app.ai_ops_detect(p_tenant uuid, p_detector text, p_threshold int)
returns table (subject_kind text, subject_id uuid, title text, evidence jsonb, suggestion text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_detector = 'bao_duong_qua_han' then
    -- Xe đã chạy quá ngưỡng km kể từ lần bảo dưỡng GẦN NHẤT (dữ liệu thật).
    -- KHÔNG dùng public.vehicle_maintenance() vì hàm đó lọc theo app.current_tenant_id()
    -- của PHIÊN, sai khi giám sát chạy cho nhà xe khác hoặc chạy nền.
    return query
      with lan_cuoi as (
        -- Bắt đầu từ toàn bộ xe đang hoạt động, LEFT JOIN để không bỏ sót xe
        -- chưa từng có phiếu bảo dưỡng; với xe đó, tính km từ đầu dữ liệu.
        select v.tenant_id, v.id as vehicle_id, r.repaired_on, r.odo_km, r.code,
               row_number() over (partition by v.tenant_id, v.id
                                  order by r.repaired_on desc nulls last,
                                           r.created_at desc nulls last) as rn
          from public.vehicles v
          left join public.repair_orders r
                 on r.tenant_id = v.tenant_id and r.vehicle_id = v.id
                and r.kind = 'bao_duong'
         where v.tenant_id = p_tenant and v.is_active and v.retired_on is null
      ),
      km_da_chay as (
        select k.vehicle_id, sum(k.km) as km
          from public.vehicle_km k
          join lan_cuoi l on l.tenant_id = k.tenant_id and l.vehicle_id = k.vehicle_id
                         and l.rn = 1
         where k.tenant_id = p_tenant
           and (l.repaired_on is null or k.run_date > l.repaired_on)
         group by k.vehicle_id
      )
      select 'vehicle'::text, v.id,
             format('Xe %s đã chạy %s km kể từ lần bảo dưỡng cuối (%s)',
                    v.plate, round(coalesce(km.km, 0))::text, coalesce(l.repaired_on::text, 'chưa có')),
             jsonb_build_object('km_since', coalesce(km.km, 0), 'last_on', l.repaired_on,
                                'last_odo', l.odo_km, 'nguong_km', p_threshold),
             'Lên kế hoạch bảo dưỡng cho xe này'::text
        from lan_cuoi l
        join public.vehicles v on v.tenant_id = l.tenant_id and v.id = l.vehicle_id
        left join km_da_chay km on km.vehicle_id = l.vehicle_id
       where l.rn = 1
         and v.is_active and v.retired_on is null
         and coalesce(km.km, 0) >= p_threshold;
  elsif p_detector = 'giay_to_sap_het_han' then
    -- Giấy tờ của xe còn hiệu lực và sắp hết hạn trong ngưỡng ngày
    return query
      select 'document'::text, d.id,
             format('Giấy tờ %s của xe %s hết hạn ngày %s', dt.name, v.plate, d.expires_on),
             jsonb_build_object('expires_on', d.expires_on, 'doc_no', d.doc_no,
                                'con_lai_ngay', (d.expires_on - current_date),
                                'nguong_ngay', p_threshold),
             'Gia hạn giấy tờ trước khi hết hạn'::text
        from public.documents d
        join public.document_types dt on dt.code = d.doc_type
        join public.vehicles v on v.tenant_id = d.tenant_id and v.id = d.vehicle_id
       where d.tenant_id = p_tenant and d.is_current and d.expires_on is not null
         and d.expires_on >= current_date
         and d.expires_on <= current_date + p_threshold;
  elsif p_detector = 'xe_khong_chay' then
    -- Xe đang hoạt động nhưng không ghi nhận km trong ngưỡng ngày
    return query
      select 'vehicle'::text, v.id,
             format('Xe %s không phát sinh km trong %s ngày', v.plate, p_threshold::text),
             jsonb_build_object('km_gan_nhat', last_km.ngay, 'nguong_ngay', p_threshold),
             'Kiểm tra xe có đang nằm xưởng hoặc ngừng khai thác'::text
        from public.vehicles v
        left join lateral (
          select max(k.run_date) as ngay from public.vehicle_km k
           where k.tenant_id = v.tenant_id and k.vehicle_id = v.id) last_km on true
       where v.tenant_id = p_tenant and v.is_active and v.retired_on is null
         and (last_km.ngay is null or last_km.ngay < current_date - p_threshold);
  elsif p_detector = 'chuyen_thieu_xe_lai' then
    -- Chuyến đã lên lịch trong ngưỡng ngày nhưng thiếu xe hoặc thiếu lái.
    -- LƯU Ý lược đồ thật: giờ chạy nằm ở trips.depart_at (không phải start_at),
    -- và phân công lái nằm ở public.trip_crew (không phải cột driver1_id trên trips).
    return query
      select 'trip'::text, t.id,
             format('Chuyến %s lúc %s thiếu %s',
                    r.code, to_char(t.depart_at at time zone 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI'),
                    trim(both ' ' from
                      case when t.vehicle_id is null then ' xe' else '' end ||
                      case when not exists (
                             select 1 from public.trip_crew c
                              where c.tenant_id = t.tenant_id and c.trip_id = t.id
                                and c.role = 'lai_xe_1' and c.active)
                           then ' lái xe' else '' end)),
             jsonb_build_object('depart_at', t.depart_at, 'vehicle_id', t.vehicle_id,
                                'co_lai_xe_1', exists (
                                  select 1 from public.trip_crew c
                                   where c.tenant_id = t.tenant_id and c.trip_id = t.id
                                     and c.role = 'lai_xe_1' and c.active),
                                'nguong_ngay', p_threshold),
             'Phân công xe và lái xe trước giờ chạy'::text
        from public.trips t
        join public.routes r on r.tenant_id = t.tenant_id and r.id = t.route_id
       where t.tenant_id = p_tenant
         and t.status = 'mo'
         and t.depart_at >= now()
         and t.depart_at <= now() + make_interval(days => p_threshold)
         and (t.vehicle_id is null
              or not exists (select 1 from public.trip_crew c
                              where c.tenant_id = t.tenant_id and c.trip_id = t.id
                                and c.role = 'lai_xe_1' and c.active));
  elsif p_detector = 'cong_viec_qua_han' then
    -- Nhiệm vụ AI quá hạn chót mà chưa kết thúc
    return query
      select 'ai_task'::text, t.id,
             format('Nhiệm vụ "%s" quá hạn từ %s', t.title,
                    to_char(t.created_at at time zone 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI')),
             jsonb_build_object('status', t.status, 'created_at', t.created_at,
                                'nguong_gio', p_threshold),
             'Kiểm tra nhiệm vụ có bị kẹt không'::text
        from public.ai_tasks t
       where t.tenant_id = p_tenant
         and t.status in ('cho_giao', 'dang_chay', 'cho_duyet')
         and t.created_at < now() - make_interval(hours => p_threshold);
  end if;
end;
$$;
revoke all on function app.ai_ops_detect(uuid, text, int) from public, anon, authenticated;
grant execute on function app.ai_ops_detect(uuid, text, int) to service_role;

-- Chạy giám sát cho một nhà xe. `authenticated` gọi được (có ai.ops.run);
-- service_role gọi được với p_tenant chỉ định cho tác vụ định kỳ.
create function public.ai_ops_run(p_tenant uuid default null, p_dry_run boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant   uuid;
  v_source   text;
  v_stop     boolean;
  v_max      int;
  v_rule     record;
  v_row      record;
  v_created  int := 0;
  v_skipped  int := 0;
  v_checked  int := 0;
  v_dedup      text;
  v_task       uuid;
  v_alert      uuid;
  v_capability text;
begin
  -- SECURITY DEFINER đổi current_user sang chủ sở hữu hàm; phải kiểm role từ JWT.
  if auth.role() = 'service_role' then
    v_tenant := p_tenant;
    v_source := 'ai';
  else
    v_tenant := app.ai_ops_require('ai.ops.run');
    v_source := 'nguoi';
  end if;
  if v_tenant is null then
    raise exception 'Thiếu nhà xe để chạy giám sát' using errcode = '22023';
  end if;

  select emergency_stop, max_alerts_per_run into v_stop, v_max
    from public.ai_ops_settings where tenant_id = v_tenant;
  v_max := coalesce(v_max, 50);

  -- Không ghi nhật ký khi chỉ chạy thử. Mỗi lượt thật chỉ INSERT một bản ghi
  -- kết quả cuối cùng để giữ ai_ops_runs append-only (không UPDATE/DELETE).
  if not coalesce(p_dry_run, false) then
    perform app.ai_log_direct(v_tenant, 'bat_dau_giam_sat',
      format('Bắt đầu chạy giám sát (%s)', v_source));
  end if;

  if coalesce(v_stop, false) then
    if not coalesce(p_dry_run, false) then
      insert into public.ai_ops_runs
        (tenant_id, source, triggered_by, status, finished_at)
      values (v_tenant, v_source, auth.uid(), 'dung_khan_cap', clock_timestamp());
    end if;
    return jsonb_build_object('status', 'dung_khan_cap', 'created', 0, 'suppressed', 0,
                              'message', 'Đang dừng khẩn cấp, không quy tắc nào được chạy');
  end if;

  for v_rule in
    select * from public.ai_ops_rules r
     where r.tenant_id = v_tenant and r.enabled
     order by r.severity desc, r.code
  loop
    v_checked := v_checked + 1;

    for v_row in
      select * from app.ai_ops_detect(v_tenant, v_rule.detector, v_rule.threshold)
    loop
      exit when v_created >= v_max;

      -- Khoá chống trùng: quy tắc + đối tượng + kỳ (theo cooldown)
      v_dedup := format('%s:%s:%s', v_rule.code, v_row.subject_kind, v_row.subject_id);

      -- Nếu còn cảnh báo cũ chưa xử lý trong thời gian chống lặp ⇒ bỏ qua
      if exists (
        select 1 from public.ai_ops_alerts a
         where a.tenant_id = v_tenant and a.dedup_key = v_dedup
           and a.created_at > now() - make_interval(hours => v_rule.cooldown_hours)
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      if coalesce(p_dry_run, false) then
        v_created := v_created + 1;
        continue;
      end if;

      -- Không xóa cảnh báo cũ: partial unique index chỉ khóa cảnh báo đang mở,
      -- còn cooldown phía trên vẫn chống lặp cả với cảnh báo đã kết thúc.

      begin
        insert into public.ai_ops_alerts
          (tenant_id, rule_id, subject_kind, subject_id, severity, title, evidence,
           suggestion, dedup_key)
        values
          (v_tenant, v_rule.id, v_row.subject_kind, v_row.subject_id, v_rule.severity,
           v_row.title, v_row.evidence, v_row.suggestion, v_dedup)
        returning id into v_alert;
        v_created := v_created + 1;
      exception when unique_violation then
        -- Đã có cảnh báo cùng khoá (chạy song song) ⇒ bỏ qua, không tạo trùng
        v_skipped := v_skipped + 1;
        continue;
      end;

      -- Hành động tự động DUY NHẤT được phép: tạo nhiệm vụ AI cho con người xử lý.
      -- Không sửa/xoá dữ liệu nghiệp vụ. Chỉ khi quy tắc đã bật auto_action.
      if v_rule.auto_action then
        declare
          v_agent uuid;
        begin
          -- Chọn đúng nghiệp vụ đọc theo loại đối tượng; không giao nhầm mọi việc
          -- cho agent chỉ có trip.read.
          v_capability := case v_row.subject_kind
            when 'vehicle' then 'vehicle.read'
            when 'document' then 'vehicle.read'
            when 'trip' then 'dispatch.read'
            else null
          end;

          if v_capability is not null then
            select a.id into v_agent from public.ai_agents a
             where a.tenant_id = v_tenant and a.status = 'hoat_dong' and a.revoked_at is null
               and v_capability = any(coalesce(a.capabilities, '{}'))
               and exists (select 1 from public.ai_capabilities c
                            where c.code = v_capability and c.chi_doc)
             order by a.created_at limit 1;
          end if;

          if v_agent is not null then
            insert into public.ai_tasks (tenant_id, agent_id, title, scope, status, created_by)
            values (v_tenant, v_agent,
                    left(format('[Giám sát] %s', v_row.title), 2000),
                    array[v_capability], 'cho_giao', auth.uid())
            returning id into v_task;

            update public.ai_ops_alerts set task_id = v_task
             where tenant_id = v_tenant and id = v_alert;
          end if;
        end;
      end if;
    end loop;
  end loop;

  if not coalesce(p_dry_run, false) then
    insert into public.ai_ops_runs
      (tenant_id, source, triggered_by, status, finished_at,
       rules_checked, alerts_created, alerts_suppressed)
    values
      (v_tenant, v_source, auth.uid(), 'xong', clock_timestamp(),
       v_checked, v_created, v_skipped);

    perform app.ai_log_direct(v_tenant, 'ket_thuc_giam_sat',
      format('Kết thúc giám sát: %s quy tắc, %s cảnh báo mới, %s bỏ qua',
             v_checked, v_created, v_skipped));
  end if;

  return jsonb_build_object('status', 'xong', 'rules_checked', v_checked,
                            'created', v_created, 'suppressed', v_skipped,
                            'dry_run', coalesce(p_dry_run, false));
end;
$$;

-- Ghi nhật ký hoạt động từ thân hàm definer (không mở cho client)
create function app.ai_log_direct(p_tenant uuid, p_hanh_dong text, p_noi_dung text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.ai_activity_log (tenant_id, level, message, actor_id)
  values (p_tenant, 'info', left(p_hanh_dong || ': ' || coalesce(p_noi_dung, ''), 4000), auth.uid());
end;
$$;
revoke all on function app.ai_log_direct(uuid, text, text) from public, anon, authenticated;
grant execute on function app.ai_log_direct(uuid, text, text) to service_role;

revoke execute on function
  public.ai_ops_settings_get(),
  public.ai_ops_emergency_stop(boolean, text),
  public.ai_ops_rule_upsert(text, text, text, text, int, int, boolean),
  public.ai_ops_rule_set_auto(uuid, boolean),
  public.ai_ops_alert_update(uuid, text),
  public.ai_ops_run(uuid, boolean)
from public, anon;

grant execute on function
  public.ai_ops_settings_get(),
  public.ai_ops_emergency_stop(boolean, text),
  public.ai_ops_rule_upsert(text, text, text, text, int, int, boolean),
  public.ai_ops_rule_set_auto(uuid, boolean),
  public.ai_ops_alert_update(uuid, text),
  public.ai_ops_run(uuid, boolean)
to authenticated, service_role;

-- =====================================================================
-- HẾT PHASE 03.0 (giám sát + quy tắc + cảnh báo + dừng khẩn cấp)
-- Không có hành động nào ghi/xoá dữ liệu nghiệp vụ.
-- =====================================================================
