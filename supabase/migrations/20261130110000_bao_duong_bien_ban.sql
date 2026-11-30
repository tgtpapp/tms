-- =====================================================================
-- Bộ hồ sơ bảo dưỡng – sửa chữa 2026 (theo mẫu BM-01 … BM-06, PL-02):
-- - Phiếu sửa chữa: BM-02 (kiểm tra trước bảo dưỡng), BM-03 (đề nghị sửa chữa), BM-05 (nghiệm thu),
--   BM-06 (bàn giao + bảo hành). Nội dung biên bản lưu dạng JSON theo đúng cấu trúc từng biểu mẫu.
-- - Hạng mục phiếu sửa chữa (BM-04): người thực hiện, ngày hoàn thành, tình trạng phụ tùng cũ, kết quả.
-- - Kiểm tra kỹ thuật xe trước chuyến / đầu ngày (BM-01): 12 hạng mục, mỗi lần kiểm tra một dòng.
-- - Giấy tờ xe mới cho PL-02: bình chữa cháy (có hạn) và búa phá kính thoát hiểm (không hạn).
-- Quyền: phiếu sửa chữa dùng quyền repair.* sẵn có; BM-01 dùng trip.* / vehicle.* (mã nguyên tử). Không tạo quyền mới.
-- =====================================================================

alter table public.repair_orders
  add column handover_on     date,                                   -- BM-06: ngày bàn giao xe
  add column warranty_months int check (warranty_months is null or warranty_months between 0 and 120),   -- BM-06: bảo hành (tháng)
  add column warranty_km     int check (warranty_km is null or warranty_km between 0 and 1000000),       -- BM-06: bảo hành (km)
  add column pre_check       jsonb check (pre_check is null or jsonb_typeof(pre_check) = 'object'),     -- BM-02
  add column request         jsonb check (request is null or jsonb_typeof(request) = 'object'),         -- BM-03
  add column acceptance      jsonb check (acceptance is null or jsonb_typeof(acceptance) = 'object');   -- BM-05 + nội dung bàn giao

alter table public.repair_items
  add column assignee text check (assignee is null or length(assignee) <= 100),    -- BM-04: người thực hiện
  add column done_on  date,                                                        -- BM-04: thời gian hoàn thành
  add column old_part text check (old_part is null or length(old_part) <= 200),    -- BM-04: tình trạng phụ tùng cũ
  add column result   text check (result is null or length(result) <= 300);        -- BM-04: kết quả / ghi chú

-- save_repair lưu thêm 4 trường của hạng mục (vẫn một lần gọi, một giao dịch)
do $$
declare v text;
begin
  v := pg_get_functiondef('public.save_repair(uuid, jsonb, jsonb)'::regprocedure);
  v := replace(v,
    'insert into public.repair_items (tenant_id, order_id, seq, content, unit, qty, unit_price)',
    'insert into public.repair_items (tenant_id, order_id, seq, content, unit, qty, unit_price, assignee, done_on, old_part, result)');
  v := replace(v,
    'coalesce(nullif(e ->> ''unit_price'', '''')::bigint, 0)',
    'coalesce(nullif(e ->> ''unit_price'', '''')::bigint, 0), nullif(left(trim(coalesce(e ->> ''assignee'', '''')), 100), ''''), nullif(e ->> ''done_on'', '''')::date, nullif(left(trim(coalesce(e ->> ''old_part'', '''')), 200), ''''), nullif(left(trim(coalesce(e ->> ''result'', '''')), 300), '''')');
  if v not like '%unit, qty, unit_price, assignee, done_on, old_part, result%' or v not like '%e ->> ''result''%' then
    raise exception 'Không sửa được public.save_repair';
  end if;
  execute v;
end;
$$;

-- Giấy tờ xe mới cho PL-02 (đã có sẵn cơ chế giấy tờ, cảnh báo hết hạn, ảnh / PDF)
insert into public.document_types (code, owner_kind, name, has_expiry, required, sort) values
  ('binh_chua_chay', 'xe', 'Bình chữa cháy (hạn nạp / kiểm định)', true,  false, 90),
  ('bua_thoat_hiem', 'xe', 'Búa phá kính thoát hiểm',              false, false, 100)
on conflict (code) do nothing;

-- ---------------------------------------------------------------- Kiểm tra kỹ thuật trước chuyến (BM-01)
create table public.vehicle_daily_checks (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null default app.current_tenant_id() references public.tenants (id),
  vehicle_id  uuid not null,
  check_on    date not null,
  driver_id   uuid,
  route       text check (route is null or length(route) <= 200),
  odo_km      int check (odo_km is null or odo_km >= 0),
  items       jsonb not null default '[]' check (jsonb_typeof(items) = 'array'),   -- [{no, ok: true|false|null, note}]
  conclusion  text not null default 'chua_ket_luan'
              check (conclusion in ('du_dieu_kien', 'khong_du_dieu_kien', 'chua_ket_luan')),
  note        text check (note is null or length(note) <= 1000),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, vehicle_id) references public.vehicles (tenant_id, id) on delete cascade,
  foreign key (tenant_id, driver_id) references public.staff_members (tenant_id, id) on delete set null (driver_id)
);
create index vehicle_daily_checks_vehicle_idx on public.vehicle_daily_checks (tenant_id, vehicle_id, check_on);
create index vehicle_daily_checks_day_idx on public.vehicle_daily_checks (tenant_id, check_on);

create trigger vehicle_daily_checks_touch before update on public.vehicle_daily_checks
  for each row execute function app.touch_updated_at();
create trigger vehicle_daily_checks_audit after insert or update or delete on public.vehicle_daily_checks
  for each row execute function app.write_audit();

alter table public.vehicle_daily_checks enable row level security;
revoke all on public.vehicle_daily_checks from public, anon, authenticated;
grant select, insert, update, delete on public.vehicle_daily_checks to authenticated, service_role;

-- Quyền theo mã nguyên tử (mã vehicle.manage / trip.manage đã tách từ migration 20261120110000, không còn trong catalog).
-- Ai được sửa điều hành / xe thì xem và ghi BM-01; lái xe không có quyền nào trong số này nên không xem, không ghi.
create policy vehicle_daily_checks_select on public.vehicle_daily_checks for select to authenticated
  using (tenant_id = app.current_tenant_id()
         and (app.has_permission('trip.edit') or app.has_permission('vehicle.edit')));
create policy vehicle_daily_checks_ins on public.vehicle_daily_checks for insert to authenticated
  with check (tenant_id = app.current_tenant_id()
              and (app.has_permission('trip.add') or app.has_permission('vehicle.add')));
create policy vehicle_daily_checks_upd on public.vehicle_daily_checks for update to authenticated
  using (tenant_id = app.current_tenant_id()
         and (app.has_permission('trip.edit') or app.has_permission('vehicle.edit')))
  with check (tenant_id = app.current_tenant_id()
              and (app.has_permission('trip.edit') or app.has_permission('vehicle.edit')));
create policy vehicle_daily_checks_del on public.vehicle_daily_checks for delete to authenticated
  using (tenant_id = app.current_tenant_id()
         and (app.has_permission('trip.delete') or app.has_permission('vehicle.delete')));
