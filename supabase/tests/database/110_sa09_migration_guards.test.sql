-- SA09: server-side gates prevent skipped steps, unapproved cutover and unverified rollback.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000d1','platform-migration-guards@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$,'Bootstrap Super Admin for migration guards');

create temporary table sa09_jobs(name text primary key, id uuid not null);
insert into sa09_jobs(name,id)
select 'platform', public.platform_migration_create_job('platform','SV1','SV2');
insert into sa09_jobs(name,id)
select 'tenants', public.platform_migration_create_job('tenants','SV1','SV2');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),8,'ok','{"rollback_reference":"rollback-early"}'::jsonb,null) $$,
  '55000',null,'Không cho rollback trước khi cutover được bắt đầu');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),4,'ok','{}'::jsonb,null) $$,
  '55000',null,'Không thể đánh dấu backup hoàn tất khi chưa qua các bước trước');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='tenants'),1,'ok','{}'::jsonb,null) $$,
  '55000',null,'Job phạm vi tenant phải có ít nhất một nhà xe trước khi xác nhận bước 1');

select throws_ok($$ select public.platform_migration_add_tenant(
  (select id from sa09_jobs where name='platform'),'tenant-any') $$,
  '55000',null,'Không thể thêm tenant vào job không thuộc phạm vi tenant');

select lives_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),1,'ok','{"source_ref":"SV1","dest_ref":"SV2"}'::jsonb,null) $$,
  'Xác nhận nguồn và đích');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),2,'ok',
  jsonb_build_object('checks',jsonb_build_array('1','2','3','4','5','6','7','8','9','10','11','12','13','14')),null) $$,
  'Bước 2 chỉ đạt khi đủ 14 hạng mục kiểm tra');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),3,'ok','{"notes":"Kế hoạch đã được rà soát"}'::jsonb,null) $$,
  'Lưu kế hoạch trước khi backup');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),4,'ok','{}'::jsonb,null) $$,
  '55000',null,'Không chấp nhận backup/dry-run thiếu bằng chứng');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),4,'ok',
  '{"backup_reference":"backup-123","restore_verification_reference":"restore-test-123","dry_run_reference":"dry-run-123"}'::jsonb,null) $$,
  'Bước 4 đạt khi có backup, restore verification và dry-run reference');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),5,'ok','{}'::jsonb,null) $$,
  '55000',null,'Không chấp nhận di dời thiếu biên bản');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),5,'ok','{"migration_reference":"migration-123"}'::jsonb,null) $$,
  'Bước 5 cần biên bản di dời thực tế');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),6,'ok','{}'::jsonb,null) $$,
  '55000',null,'Không chấp nhận kiểm thử mới thiếu báo cáo');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),6,'ok','{"test_report_reference":"test-report-123"}'::jsonb,null) $$,
  'Bước 6 cần báo cáo kiểm thử máy chủ mới');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),7,'running','{}'::jsonb,null) $$,
  '55000',null,'Không cho bắt đầu cutover khi thiếu phê duyệt');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),7,'running',
  '{"owner_approval_reference":"owner-approval-123"}'::jsonb,null) $$,
  'Chỉ bắt đầu cutover khi có mã phê duyệt chủ sở hữu');
select throws_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),7,'ok',
  '{"owner_approval_reference":"owner-approval-123"}'::jsonb,null) $$,
  '55000',null,'Cutover hoàn tất cần biên bản chuyển đổi');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),7,'ok',
  '{"owner_approval_reference":"owner-approval-123","cutover_reference":"cutover-123"}'::jsonb,null) $$,
  'Cutover hoàn tất chỉ khi có phê duyệt và biên bản');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),8,'ok','{}'::jsonb,null) $$,
  '55000',null,'Rollback hoàn tất cần bằng chứng khôi phục');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),8,'ok','{"rollback_reference":"rollback-123"}'::jsonb,null) $$,
  'Rollback chỉ được ghi nhận sau cutover và có biên bản');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from sa09_jobs where name='platform'),7,'pending','{}'::jsonb,null) $$,
  'Mở lại bước cutover');
select is((select status from public.platform_migration_get_steps(
  (select id from sa09_jobs where name='platform')) where step_number=8),'pending',
  'Mở lại bước trước phải xóa trạng thái rollback cũ');

reset role;
select * from finish();
rollback;
