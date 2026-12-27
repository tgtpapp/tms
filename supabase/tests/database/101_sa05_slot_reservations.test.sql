-- SA05: kiểm thử tính nguyên tử của slot reservation (migration 20270115000000).
-- Chạy: supabase test db — xác minh claim/release/sweep/stop ở tầng SQL thật.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into public.platform_self_heal_settings (id, enabled, stop_requested)
values (true, true, false)
on conflict (id) do update set enabled = true, stop_requested = false;

-- ---------------------------------------------------------------- Claim cơ bản
set local role service_role;
select is(
  public.platform_self_heal_slot_claim('opencode', 'task-scope-a', 1::smallint),
  'claimed', 'Claim đầu tiên nhận slot opencode');
select is(
  public.platform_self_heal_slot_claim('opencode', 'task-scope-a', 1::smallint),
  'duplicate', 'Cùng scope còn hoạt động → từ chối là nhiệm vụ trùng');
select is(
  public.platform_self_heal_slot_claim('opencode', 'task-scope-b', 1::smallint),
  'at_capacity', 'Hai scope khác nhau khi max=1 → từ chối là hết hạn mức');

select lives_ok(
  $$ select public.platform_self_heal_slot_release('opencode', 'task-scope-a', 'test_done') $$,
  'Release slot hợp lệ');
select is(
  public.platform_self_heal_slot_claim('opencode', 'task-scope-b', 1::smallint),
  'claimed', 'Sau khi release, slot trống cho scope khác');

-- -------------------------------------------- Stop khẩn cấp chặn claim (atomic)
reset role;
update public.platform_self_heal_settings set stop_requested = true where id = true;
set local role service_role;
select is(
  public.platform_self_heal_slot_claim('opencode', 'task-scope-c', 1::smallint),
  'stopped', 'Emergency Stop bật → claim bị từ chối ngay ở tầng SQL');
select is(
  public.platform_self_heal_slot_claim('branch', 'ai/some-branch', 3::smallint),
  'stopped', 'Emergency Stop bật → cả kind branch bị chặn');
select is(
  public.platform_self_heal_slot_release_all('emergency_stop_after_claims') > 0,
  true, 'Release-all thu hồi slot khi Stop');

-- ---------------------------------------------------- Sweep TTL + nhả slot chết
reset role;
update public.platform_self_heal_settings set stop_requested = false where id = true;
set local role service_role;
select is(
  public.platform_self_heal_slot_claim('opencode', 'task-scope-backdated', 1::smallint),
  'claimed', 'Claim lại sau khi tắt stop');
reset role;
update public.platform_self_heal_slots
  set claimed_at = now() - interval '2 hours'
  where released_at is null;
set local role service_role;
select is(
  public.platform_self_heal_slot_sweep(75) >= 1,
  true, 'Sweep TTL nhả slot đã chết (quá 75 phút)');
select is(
  public.platform_self_heal_slot_claim('opencode', 'task-scope-after-sweep', 1::smallint),
  'claimed', 'Sau sweep, scope có thể claim lại (crash không chặn vĩnh viễn)');

-- --------------------------------------------- Kind branch độc lập hạn mức riêng
select is(public.platform_self_heal_slot_claim('branch', 'ai/branch-1', 2::smallint), 'claimed', 'Branch claim 1/2');
select is(public.platform_self_heal_slot_claim('branch', 'ai/branch-2', 2::smallint), 'claimed', 'Branch claim 2/2');
select is(public.platform_self_heal_slot_claim('branch', 'ai/branch-3', 2::smallint), 'at_capacity', 'Branch vượt max_concurrent_branches');
select is(public.platform_self_heal_slot_claim('branch', 'ai/branch-1', 2::smallint), 'duplicate', 'Hai agent không sửa cùng một nhánh');
select is(public.platform_self_heal_slot_active_count('branch'), 2, 'Đếm slot branch hoạt động');
select lives_ok(
  $$ select public.platform_self_heal_slot_release('branch', 'ai/branch-1', 'worker_terminal') $$,
  'Nhả slot branch khi worker kết thúc');

-- ------------------------------------------------------- Checkpoint quét sâu
reset role;
insert into public.platform_self_heal_runs (id, mode, status) values
  ('00000000-0000-4000-8000-00000000c001', 'manual', 'running'),
  ('00000000-0000-4000-8000-00000000c002', 'manual', 'running'),
  ('00000000-0000-4000-8000-00000000c003', 'manual', 'queued');
set local role service_role;
select lives_ok(
  $$ select public.platform_self_heal_scan_checkpoint_upsert(
       '00000000-0000-4000-8000-00000000c001', 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0', 'deep',
       'partial', 850, '["a.ts","b.ts"]'::jsonb, '["c.ts"]'::jsonb, '[]'::jsonb, 'deadline') $$,
  'Ghi checkpoint partial cho lượt quét dở');
select is(
  (public.platform_self_heal_scan_checkpoint_adopt(
     '00000000-0000-4000-8000-00000000c002', 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0', 'deep')
   ->> 'adopted_from') is not null,
  true, 'Lượt quét mới nhận checkpoint dở cùng commit+depth để resume');
select is(
  (select jsonb_array_length(processed_paths) from public.platform_self_heal_scan_checkpoints
    where run_id = '00000000-0000-4000-8000-00000000c002'),
  2, 'Checkpoint đã adopt mang theo tiến độ 2 tệp đã quét');
select is(
  public.platform_self_heal_scan_checkpoint_adopt(
    '00000000-0000-4000-8000-00000000c003', 'ffff', 'deep') is null,
  true, 'Không có checkpoint khớp → không adopt');

-- --------------------------------------------- Cô lập: anon/authenticated không chạm
reset role;
select ok(not has_table_privilege('anon', 'public.platform_self_heal_slots', 'INSERT'),
  'anon không được INSERT slot');
select ok(not has_table_privilege('anon', 'public.platform_self_heal_slots', 'SELECT'),
  'anon không được SELECT slot');
select ok(not has_table_privilege('authenticated', 'public.platform_self_heal_slots', 'UPDATE'),
  'authenticated không được UPDATE slot');
select ok(not has_table_privilege('authenticated', 'public.platform_self_heal_scan_checkpoints', 'SELECT'),
  'authenticated không được SELECT checkpoint');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok(
  $$ select public.platform_self_heal_slot_claim('opencode', 'bypass', 1::smallint) $$,
  '42501', null, 'authenticated không được gọi slot_claim (chỉ service_role)');
select throws_ok(
  $$ select public.platform_self_heal_slot_release_all('bypass') $$,
  '42501', null, 'authenticated không được gọi release_all');

select * from finish();
rollback;
