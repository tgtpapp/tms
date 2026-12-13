-- =====================================================================
-- TMS AI – PHASE 02.7: AI AGENT WORKFORCE (mở rộng hợp đồng Phase 02.4)
-- =====================================================================
-- Bối cảnh: Phase 02.4 (migration 20261213120000 + 20261213160000) đã merge và
-- đang phục vụ AI Command Center. Migration này KHÔNG tạo bảng trùng lặp:
--   * ai_agents / ai_tasks / ai_approvals / ai_activity_log  → giữ nguyên, chỉ THÊM cột.
--   * 4 RPC cũ                                             → giữ nguyên chữ ký, chỉ thay thân hàm.
--
-- Vấn đề thực tế được giải quyết ở Phase 02.7:
--   1. Không có đường nào TẠO nhân viên AI. Bảng ai_agents chỉ được ghi bởi service_role
--      (tức là phải viết SQL tay). Command Center chỉ bật/tạm dừng agent đã tồn tại.
--   2. `scope text[]` là mảng chuỗi tự do — không neo vào bảng quyền thật của TMS, nên
--      "phạm vi dữ liệu và quyền thao tác riêng" (yêu cầu 02.7.2) không kiểm chứng được.
--   3. "Danh sách nghiệp vụ được phép thực hiện" (02.7.3) chưa tồn tại dưới dạng dữ liệu.
--   4. "Thu hồi quyền" (02.7.7) chưa có: chỉ có bật / tạm dừng.
--
-- Nguyên tắc: agent KHÔNG BAO GIỜ có quyền vượt quá người tạo ra nó (02.7.8 / II.8).
-- Điều này được ép ở HAI tầng: khi tạo (RPC kiểm) và khi dùng (trigger + hàm kiểm).
--
-- Ngoài phạm vi Phase 02.7: giao diện, AI provider, thực thi nhiệm vụ (Worker 02.6),
-- phối hợp đa agent (02.8), kho tri thức (02.9), tự động hoá (03.0), phân tích (03.1).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Bảng tra cứu: DANH MỤC NGHIỆP VỤ AI ĐƯỢC PHÉP THỰC HIỆN
--    Dùng chung toàn hệ thống (không chứa dữ liệu nhà xe) nên không có tenant_id.
--    Mỗi nghiệp vụ neo vào ĐÚNG mã quyền đang tồn tại trong public.permissions —
--    không phát minh quyền mới, không nới rộng quyền nào.
-- ---------------------------------------------------------------------
create table public.ai_capabilities (
  -- Quy ước hệ thống: 'module.action' (một dấu chấm), không kết thúc bằng '.manage'
  code        text primary key
    check (code ~ '^[a-z][a-z0-9_]{2,40}\.[a-z][a-z0-9_]{1,20}$'),
  nhom        text not null check (nhom in (
                'dieu_hanh', 'phuong_tien', 'tai_chinh', 'nhan_su',
                'khach_hang', 'phan_tich', 'khac')),
  name        text not null check (length(trim(name)) between 1 and 160),
  mo_ta       text check (mo_ta is null or length(mo_ta) <= 500),
  -- Mã quyền TMS mà agent PHẢI có thì mới được dùng nghiệp vụ này (khoá ngoại thật)
  permission_code text not null references public.permissions (code),
  -- Nghiệp vụ chỉ ĐỌC dữ liệu? false = có ghi dữ liệu nghiệp vụ ⇒ cần phê duyệt khi dùng
  chi_doc     boolean not null default true,
  created_at  timestamptz not null default now()
);

insert into public.ai_capabilities (code, nhom, name, mo_ta, permission_code, chi_doc) values
  ('trip.read',        'dieu_hanh',  'Xem lịch chạy và chuyến',        'Đọc lịch chạy, chuyến, sơ đồ ghế để trả lời và đề xuất', 'trip.view',    true),
  ('trip.plan',        'dieu_hanh',  'Lập / sửa lịch chạy',             'Sửa lịch chạy và điều chuyển chuyến',                    'trip.edit',    false),
  ('dispatch.read',    'dieu_hanh',  'Xem điều phối xe và lái xe',      'Đọc phân công xe / lái xe của chuyến',                   'trip.view',    true),
  ('dispatch.assign',  'dieu_hanh',  'Điều phối xe và lái xe',          'Xếp xe, xếp lái cho chuyến',                             'trip.edit',    false),
  ('vehicle.read',     'phuong_tien','Xem hồ sơ phương tiện',           'Đọc hồ sơ xe, giấy tờ, số km',                           'vehicle.view',    true),
  ('vehicle.maintain', 'phuong_tien','Kế hoạch bảo dưỡng phương tiện',  'Đề xuất / ghi kế hoạch và phiếu bảo dưỡng',              'vehicle.edit',    false),
  ('cash.read',        'tai_chinh',  'Xem sổ quỹ và doanh thu',         'Đọc sổ quỹ, doanh thu, công nợ',                         'report.view',     true),
  ('cash.reconcile',   'tai_chinh',  'Đối soát tiền',                   'Đối soát doanh thu, đối chiếu sổ quỹ',                   'report.view',     true),
  ('staff.read',       'nhan_su',    'Xem hồ sơ nhân sự',               'Đọc hồ sơ nhân sự, bằng lái, giấy tờ',                   'staff.view',      true),
  ('staff.update',     'nhan_su',    'Cập nhật hồ sơ nhân sự',          'Sửa thông tin nhân sự, giấy tờ',                         'staff.edit',      false),
  ('customer.reply',   'khach_hang', 'Trả lời khách hàng',              'Soạn và gửi trả lời khách qua kênh được cấp',            'ticket.sell',     false),
  ('report.build',     'phan_tich',  'Tổng hợp báo cáo quản trị',       'Tổng hợp số liệu thành báo cáo',                         'report.view',     true),
  ('audit.read',       'phan_tich',  'Đọc nhật ký thao tác',            'Tra cứu nhật ký của nhà xe',                             'audit.read',      true)
on conflict (code) do nothing;

-- Nghiệp vụ khai báo mã quyền không tồn tại ⇒ migration phải đỏ, không được đoán.
do $$
declare v_bad text;
begin
  select string_agg(c.code, ', ') into v_bad
    from public.ai_capabilities c
   where not exists (select 1 from public.permissions p where p.code = c.permission_code);
  if v_bad is not null then
    raise exception 'Nghiệp vụ AI trỏ tới mã quyền không tồn tại: %', v_bad;
  end if;
end;
$$;

revoke all on public.ai_capabilities from public, anon, authenticated;
grant select on public.ai_capabilities to authenticated, service_role;
alter table public.ai_capabilities enable row level security;
-- Danh mục dùng chung, không có dữ liệu nhà xe: đọc được khi đã đăng nhập vào một nhà xe
-- đang hoạt động. Không cấp ghi cho bất kỳ ai ngoài migration.
create policy ai_capabilities_select on public.ai_capabilities for select to authenticated
  using (app.current_tenant_id() is not null);

-- ---------------------------------------------------------------------
-- 2. VỊ TRÍ NGHIỆP VỤ (yêu cầu 02.7: 7 nhóm AI theo vị trí doanh nghiệp vận tải)
--    Chỉ là danh mục mô tả vị trí + nghiệp vụ mặc định. KHÔNG phải dữ liệu nhà xe.
-- ---------------------------------------------------------------------
create table public.ai_role_templates (
  code            text primary key check (code ~ '^[a-z][a-z0-9_]{2,59}$'),
  name            text not null check (length(trim(name)) between 1 and 120),
  mo_ta           text check (mo_ta is null or length(mo_ta) <= 500),
  -- Nghiệp vụ mặc định khi tạo agent theo vị trí này (người tạo vẫn phải có các quyền đó)
  capabilities    text[] not null default '{}',
  sort            int not null default 100,
  created_at      timestamptz not null default now()
);

insert into public.ai_role_templates (code, name, mo_ta, capabilities, sort) values
  ('dieu_hanh_van_tai', 'AI điều hành vận tải',
   'Theo dõi lịch chạy, phát hiện chuyến thiếu xe hoặc thiếu lái, tổng hợp tình hình ngày.',
   array['trip.read', 'dispatch.read', 'staff.read', 'report.build'], 10),
  ('dieu_phoi_xe_lai', 'AI điều phối xe và lái xe',
   'Đề xuất xếp xe và xếp lái cho chuyến, kiểm tra trùng giờ xe / lái trước khi đề xuất.',
   array['dispatch.read', 'dispatch.assign', 'trip.read', 'staff.read'], 20),
  ('quan_ly_phuong_tien', 'AI quản lý phương tiện',
   'Theo dõi hồ sơ xe, hạn giấy tờ, kế hoạch bảo dưỡng theo km và theo tháng.',
   array['vehicle.read', 'vehicle.maintain'], 30),
  ('ke_toan', 'AI kế toán',
   'Đối soát doanh thu và sổ quỹ, phát hiện chênh lệch; mọi bút toán cần người duyệt.',
   array['cash.read', 'cash.reconcile', 'report.build'], 40),
  ('nhan_su', 'AI nhân sự',
   'Theo dõi hồ sơ nhân sự, hạn bằng lái và giấy tờ hành nghề.',
   array['staff.read', 'staff.update'], 50),
  ('cham_soc_khach_hang', 'AI chăm sóc khách hàng',
   'Soạn trả lời khách hàng dựa trên dữ liệu chuyến và vé thật của nhà xe.',
   array['trip.read', 'customer.reply'], 60),
  ('phan_tich_bao_cao', 'AI phân tích và báo cáo quản trị',
   'Tổng hợp số liệu quản trị từ dữ liệu thật; không kết luận khi thiếu dữ liệu.',
   array['report.build', 'trip.read', 'cash.read', 'vehicle.read', 'audit.read'], 70)
on conflict (code) do nothing;

-- Mọi nghiệp vụ mặc định của vị trí phải có thật trong danh mục
do $$
declare v_bad text;
begin
  select string_agg(t.code || '→' || c, ', ') into v_bad
    from public.ai_role_templates t, unnest(t.capabilities) c
   where not exists (select 1 from public.ai_capabilities x where x.code = c);
  if v_bad is not null then
    raise exception 'Vị trí AI khai báo nghiệp vụ không tồn tại: %', v_bad;
  end if;
end;
$$;

revoke all on public.ai_role_templates from public, anon, authenticated;
grant select on public.ai_role_templates to authenticated, service_role;
alter table public.ai_role_templates enable row level security;
create policy ai_role_templates_select on public.ai_role_templates for select to authenticated
  using (app.current_tenant_id() is not null);

-- ---------------------------------------------------------------------
-- 3. MỞ RỘNG ai_agents cho yêu cầu 02.7.1–02.7.7
--    `scope text[]` cũ giữ nguyên để không phá Command Center đang đọc nó;
--    `capabilities` là danh sách nghiệp vụ CÓ KIỂM CHỨNG (khoá ngoại từng phần tử).
-- ---------------------------------------------------------------------
alter table public.ai_agents
  add column if not exists capabilities    text[] not null default '{}',
  add column if not exists template_code   text references public.ai_role_templates (code),
  -- 'thu_hoi' = bị quản lý thu hồi quyền, khác 'tam_dung' (tạm nghỉ có thể bật lại)
  add column if not exists revoked_at      timestamptz,
  add column if not exists revoked_by      uuid,
  add column if not exists revoked_reason  text
    check (revoked_reason is null or length(trim(revoked_reason)) between 3 and 500),
  -- Người tạo agent: dùng để chặn agent có quyền vượt người tạo
  add column if not exists created_by      uuid;

-- Trạng thái 'thu_hoi' bổ sung vào ràng buộc cũ (giữ nguyên 3 giá trị đang dùng)
alter table public.ai_agents drop constraint if exists ai_agents_status_check;
alter table public.ai_agents
  add constraint ai_agents_status_check
  check (status in ('hoat_dong', 'tam_dung', 'nhap', 'thu_hoi'));

create index if not exists ai_agents_tenant_caps_idx on public.ai_agents using gin (capabilities);

-- ---------------------------------------------------------------------
-- 4. Hàm kiểm: agent có được dùng nghiệp vụ này không?
--    Điều kiện: agent đang hoạt động + có nghiệp vụ + NGƯỜI ĐANG GỌI có mã quyền
--    tương ứng + cùng nhà xe. Không bao giờ trả true chỉ vì agent khai báo.
-- ---------------------------------------------------------------------
create function app.ai_agent_can(p_agent uuid, p_capability text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
      from public.ai_agents a
      join public.ai_capabilities c on c.code = any (a.capabilities)
     where a.id = p_agent
       and a.tenant_id = app.current_tenant_id()
       and a.status = 'hoat_dong'
       and a.revoked_at is null
       and c.code = p_capability
       -- Người gọi phải có quyền nghiệp vụ tương ứng trong chính nhà xe này
       and (app.is_tenant_admin() or app.has_permission(c.permission_code))
  )
$$;
revoke all on function app.ai_agent_can(uuid, text) from public, anon;
grant execute on function app.ai_agent_can(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. Trigger: mọi phần tử `capabilities` phải có thật, và agent bị thu hồi
--    thì không được bật lại nếu chưa xoá dấu thu hồi.
-- ---------------------------------------------------------------------
create function app.ai_agents_check_capabilities()
returns trigger
language plpgsql set search_path = ''
as $$
declare v_bad text;
begin
  select string_agg(x, ', ') into v_bad
    from unnest(coalesce(new.capabilities, '{}')) x
   where not exists (select 1 from public.ai_capabilities c where c.code = x);
  if v_bad is not null then
    raise exception 'Nghiệp vụ AI không tồn tại: %', v_bad using errcode = '22023';
  end if;

  -- Đã thu hồi thì không thể quay lại hoạt động mà không xoá dấu thu hồi (ghi nhật ký)
  if new.revoked_at is not null and new.status = 'hoat_dong' then
    raise exception 'Nhân viên AI đang bị thu hồi quyền, phải gỡ thu hồi trước khi kích hoạt lại'
      using errcode = '22023';
  end if;

  -- Không đổi nhà xe hoặc người tạo sau khi tạo (chống chiếm chéo nhà xe)
  if tg_op = 'UPDATE' then
    if new.tenant_id is distinct from old.tenant_id then
      raise exception 'Không được đổi nhà xe của nhân viên AI' using errcode = '42501';
    end if;
    if old.created_by is not null and new.created_by is distinct from old.created_by then
      raise exception 'Không được đổi người tạo nhân viên AI' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function app.ai_agents_check_capabilities() from public, anon, authenticated;
create trigger ai_agents_check_capabilities
  before insert or update on public.ai_agents
  for each row execute function app.ai_agents_check_capabilities();

-- ---------------------------------------------------------------------
-- 6. RPC MỚI: tạo nhân viên AI theo vị trí (yêu cầu 02.7.1, 02.7.2, 02.7.3)
--    Đây là đường DUY NHẤT để tạo agent từ trình duyệt. Quyền kiểm ở server:
--      * cần ai.agent.edit
--      * người tạo PHẢI có đủ mọi mã quyền mà các nghiệp vụ yêu cầu
--      * không được cấp nghiệp vụ nằm ngoài danh mục của vị trí đã chọn
-- ---------------------------------------------------------------------
create function public.ai_agent_create(
  p_code text,
  p_name text,
  p_template text,
  p_capabilities text[] default null,
  p_description text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant    uuid := app.ai_require_permission('ai.agent.edit');
  v_caps      text[];
  v_template  public.ai_role_templates;
  v_missing   text;
  v_bad       text;
  v_id        uuid;
begin
  if p_code is null or p_code !~ '^[a-z0-9][a-z0-9_-]{1,59}$' then
    raise exception 'Mã nhân viên AI không hợp lệ (a-z, 0-9, gạch dưới/gạch ngang; 2–60 ký tự)'
      using errcode = '22023';
  end if;
  if p_name is null or length(trim(p_name)) not between 1 and 120 then
    raise exception 'Tên nhân viên AI phải từ 1 đến 120 ký tự' using errcode = '22023';
  end if;
  if p_template is null then
    raise exception 'Phải chọn vị trí nghiệp vụ cho nhân viên AI' using errcode = '22023';
  end if;

  select * into v_template from public.ai_role_templates t where t.code = p_template;
  if not found then
    raise exception 'Vị trí nghiệp vụ AI không tồn tại: %', p_template using errcode = '22023';
  end if;

  -- Nghiệp vụ: lấy mặc định của vị trí nếu không chỉ định
  v_caps := coalesce(nullif(p_capabilities, '{}'::text[]), v_template.capabilities);

  -- Không được cấp nghiệp vụ ngoài danh mục của vị trí
  select string_agg(x, ', ') into v_bad
    from unnest(v_caps) x
   where x <> all (v_template.capabilities);
  if v_bad is not null then
    raise exception 'Nghiệp vụ không thuộc vị trí %: %', v_template.name, v_bad
      using errcode = '22023';
  end if;

  -- Người tạo phải có ĐỦ mọi quyền mà các nghiệp vụ yêu cầu (không cấp quyền vượt cấp)
  select string_agg(distinct c.code, ', ') into v_missing
    from public.ai_capabilities c
   where c.code = any (v_caps)
     and not (app.is_tenant_admin() or app.has_permission(c.permission_code));
  if v_missing is not null then
    raise exception 'Bạn không có quyền nghiệp vụ tương ứng nên không thể cấp: %', v_missing
      using errcode = '42501';
  end if;

  insert into public.ai_agents
    (tenant_id, code, name, role, expertise, description, status, scope, capabilities,
     template_code, created_by)
  values
    (v_tenant, p_code, trim(p_name), v_template.name, v_caps,
     nullif(trim(coalesce(p_description, '')), ''), 'nhap', v_caps, v_caps,
     v_template.code, auth.uid())
  returning id into v_id;

  insert into public.ai_activity_log (tenant_id, agent_id, level, message, actor_id)
  values (v_tenant, v_id, 'info',
          format('Đã tạo nhân viên AI %s (%s) theo vị trí %s với %s nghiệp vụ',
                 trim(p_name), p_code, v_template.name, coalesce(array_length(v_caps, 1), 0)),
          auth.uid());

  return jsonb_build_object('id', v_id, 'capabilities', to_jsonb(v_caps));
end;
$$;

-- ---------------------------------------------------------------------
-- 7. RPC: cập nhật nghiệp vụ của agent (vẫn trong danh mục vị trí, vẫn ≤ quyền người sửa)
-- ---------------------------------------------------------------------
create function public.ai_agent_set_capabilities(p_agent uuid, p_capabilities text[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant   uuid := app.ai_require_permission('ai.agent.edit');
  v_agent    public.ai_agents;
  v_allowed  text[];
  v_bad      text;
  v_missing  text;
  v_caps     text[] := coalesce(p_capabilities, '{}');
begin
  select * into v_agent from public.ai_agents a
   where a.tenant_id = v_tenant and a.id = p_agent for update;
  if not found then
    raise exception 'Không tìm thấy nhân viên AI trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  if v_agent.revoked_at is not null then
    raise exception 'Nhân viên AI đã bị thu hồi quyền' using errcode = '22023';
  end if;

  select t.capabilities into v_allowed
    from public.ai_role_templates t where t.code = v_agent.template_code;
  if v_allowed is null then
    raise exception 'Nhân viên AI chưa gắn vị trí nghiệp vụ, không cấu hình được nghiệp vụ'
      using errcode = '22023';
  end if;

  select string_agg(x, ', ') into v_bad from unnest(v_caps) x where x <> all (v_allowed);
  if v_bad is not null then
    raise exception 'Nghiệp vụ không thuộc vị trí của nhân viên AI: %', v_bad using errcode = '22023';
  end if;

  select string_agg(distinct c.code, ', ') into v_missing
    from public.ai_capabilities c
   where c.code = any (v_caps)
     and not (app.is_tenant_admin() or app.has_permission(c.permission_code));
  if v_missing is not null then
    raise exception 'Bạn không có quyền nghiệp vụ tương ứng nên không thể cấp: %', v_missing
      using errcode = '42501';
  end if;

  update public.ai_agents
     set capabilities = v_caps, scope = v_caps
   where tenant_id = v_tenant and id = p_agent;

  insert into public.ai_activity_log (tenant_id, agent_id, level, message, actor_id)
  values (v_tenant, p_agent, 'info',
          format('Đã cập nhật nghiệp vụ nhân viên AI %s: %s nghiệp vụ',
                 v_agent.name, coalesce(array_length(v_caps, 1), 0)),
          auth.uid());
end;
$$;

-- ---------------------------------------------------------------------
-- 8. RPC: thu hồi quyền (yêu cầu 02.7.7) và gỡ thu hồi
--    Thu hồi = dừng ngay + xoá sạch nghiệp vụ + ghi dấu. Không xoá agent để giữ
--    nhật ký và lịch sử nhiệm vụ (yêu cầu 02.7.8).
-- ---------------------------------------------------------------------
create function public.ai_agent_revoke(p_agent uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.agent.edit');
  v_name   text;
begin
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'Phải ghi lý do thu hồi (ít nhất 3 ký tự)' using errcode = '22023';
  end if;

  update public.ai_agents
     set status = 'thu_hoi',
         revoked_at = now(),
         revoked_by = auth.uid(),
         revoked_reason = trim(p_reason),
         capabilities = '{}',
         scope = '{}'
   where tenant_id = v_tenant and id = p_agent and revoked_at is null
  returning name into v_name;
  if not found then
    raise exception 'Không tìm thấy nhân viên AI, hoặc đã bị thu hồi trước đó' using errcode = 'P0002';
  end if;

  -- Nhiệm vụ chưa kết thúc của agent này không thể tiếp tục
  update public.ai_tasks
     set status = 'huy',
         error = left('Thu hồi quyền nhân viên AI: ' || trim(p_reason), 1000),
         finished_at = now()
   where tenant_id = v_tenant and agent_id = p_agent
     and status in ('cho_giao', 'dang_chay', 'cho_duyet');

  insert into public.ai_activity_log (tenant_id, agent_id, level, message, actor_id)
  values (v_tenant, p_agent, 'canh_bao',
          format('Đã thu hồi quyền nhân viên AI %s. Lý do: %s', v_name, trim(p_reason)),
          auth.uid());
end;
$$;

create function public.ai_agent_restore(p_agent uuid, p_capabilities text[] default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant  uuid := app.ai_require_permission('ai.agent.edit');
  v_agent   public.ai_agents;
  v_caps    text[];
  v_allowed text[];
  v_bad     text;
  v_missing text;
begin
  select * into v_agent from public.ai_agents a
   where a.tenant_id = v_tenant and a.id = p_agent for update;
  if not found then
    raise exception 'Không tìm thấy nhân viên AI trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  if v_agent.revoked_at is null then
    raise exception 'Nhân viên AI chưa bị thu hồi quyền' using errcode = '22023';
  end if;

  select t.capabilities into v_allowed
    from public.ai_role_templates t where t.code = v_agent.template_code;
  v_caps := coalesce(nullif(p_capabilities, '{}'::text[]), v_allowed, '{}');

  select string_agg(x, ', ') into v_bad from unnest(v_caps) x where x <> all (coalesce(v_allowed, '{}'));
  if v_bad is not null then
    raise exception 'Nghiệp vụ không thuộc vị trí của nhân viên AI: %', v_bad using errcode = '22023';
  end if;

  select string_agg(distinct c.code, ', ') into v_missing
    from public.ai_capabilities c
   where c.code = any (v_caps)
     and not (app.is_tenant_admin() or app.has_permission(c.permission_code));
  if v_missing is not null then
    raise exception 'Bạn không có quyền nghiệp vụ tương ứng nên không thể cấp: %', v_missing
      using errcode = '42501';
  end if;

  update public.ai_agents
     set status = 'tam_dung',
         revoked_at = null,
         revoked_by = null,
         revoked_reason = null,
         capabilities = v_caps,
         scope = v_caps
   where tenant_id = v_tenant and id = p_agent;

  insert into public.ai_activity_log (tenant_id, agent_id, level, message, actor_id)
  values (v_tenant, p_agent, 'info',
          format('Đã gỡ thu hồi quyền nhân viên AI %s, tạm dừng chờ kích hoạt lại', v_agent.name),
          auth.uid());
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Đọc hợp đồng agent cho giao diện (kèm nghiệp vụ + người gọi có được dùng không)
-- ---------------------------------------------------------------------
create function public.ai_workforce_agent_contracts()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_tenant uuid := app.current_tenant_id();
begin
  if auth.uid() is null or v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc phiên không thuộc nhà xe đang hoạt động'
      using errcode = '42501';
  end if;
  if not (app.is_tenant_admin() or app.has_permission('ai.use')) then
    raise exception 'Không có quyền xem nhân viên AI' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'code', a.code, 'name', a.name, 'role', a.role,
             'status', a.status, 'template_code', a.template_code,
             'description', a.description,
             'capabilities', to_jsonb(a.capabilities),
             'revoked_at', a.revoked_at, 'revoked_reason', a.revoked_reason,
             'created_at', a.created_at)
           order by a.name)
      from public.ai_agents a
     where a.tenant_id = v_tenant), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Quyền gọi RPC: chỉ authenticated, không anon, không public
-- ---------------------------------------------------------------------
revoke execute on function
  public.ai_agent_create(text, text, text, text[], text),
  public.ai_agent_set_capabilities(uuid, text[]),
  public.ai_agent_revoke(uuid, text),
  public.ai_agent_restore(uuid, text[]),
  public.ai_workforce_agent_contracts()
from public, anon;

grant execute on function
  public.ai_agent_create(text, text, text, text[], text),
  public.ai_agent_set_capabilities(uuid, text[]),
  public.ai_agent_revoke(uuid, text),
  public.ai_agent_restore(uuid, text[]),
  public.ai_workforce_agent_contracts()
to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 11. Chặn nâng quyền: agent bị thu hồi thì RPC cũ không bật lại được
--     (ai_agent_set_status của Phase 02.4 chỉ cho hoat_dong / tam_dung)
-- ---------------------------------------------------------------------
create or replace function public.ai_agent_set_status(p_agent uuid, p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.agent.edit');
  v_name text;
  v_revoked timestamptz;
begin
  if p_agent is null or p_status is null or p_status not in ('hoat_dong', 'tam_dung') then
    raise exception 'Dữ liệu trạng thái nhân viên AI không hợp lệ' using errcode = '22023';
  end if;

  -- Kiểm TRƯỚC khi ghi: agent đã bị thu hồi thì không được đổi trạng thái.
  select name, revoked_at into v_name, v_revoked from public.ai_agents
   where tenant_id = v_tenant and id = p_agent
   for update;
  if not found then
    raise exception 'Không tìm thấy nhân viên AI trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  if v_revoked is not null then
    raise exception 'Nhân viên AI đã bị thu hồi quyền; phải gỡ thu hồi trước khi kích hoạt'
      using errcode = '22023';
  end if;

  update public.ai_agents
     set status = p_status
   where tenant_id = v_tenant and id = p_agent;

  insert into public.ai_activity_log (tenant_id, agent_id, level, message, actor_id)
  values (v_tenant, p_agent, 'info',
          case when p_status = 'hoat_dong' then 'Đã kích hoạt nhân viên AI: ' else 'Đã tạm dừng nhân viên AI: ' end || v_name,
          auth.uid());
end;
$$;
revoke execute on function public.ai_agent_set_status(uuid, text) from public, anon;
grant execute on function public.ai_agent_set_status(uuid, text) to authenticated, service_role;

-- =====================================================================
-- HẾT PHASE 02.7 (lược đồ + hợp đồng nghiệp vụ + RPC quản lý nhân viên AI)
-- =====================================================================
