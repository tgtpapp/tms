-- SA05: terminal run retention — only completed repair outcomes survive.
-- Run with: supabase test db (pgTAP).
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into public.platform_self_heal_settings(id,enabled,stop_requested)
values(true,false,false)
on conflict(id) do update set enabled=false,stop_requested=false;

insert into public.platform_self_heal_runs(id,mode,status,requested_at,details) values
 ('00000000-0000-4000-8000-00000000e001','manual','success',now()-interval '5 minutes',
  jsonb_build_object('worker_runs',jsonb_build_array(
    jsonb_build_object('id',101,'title','Self-heal fix/sa05 · run-e001','branch','fix/sa05','status','completed','conclusion','success','url','https://github.com/tgtpapp/tms/actions/runs/101','head_sha','abc123'),
    jsonb_build_object('id',102,'title','Self-heal failed · run-e001','branch','fix/failed','status','completed','conclusion','failure','url','https://github.com/tgtpapp/tms/actions/runs/102')
  ))),
 ('00000000-0000-4000-8000-00000000e002','manual','success',now()-interval '5 minutes',
  jsonb_build_object('kind','opencode_module_task','module_code','SA05','module_task_status','draft_pr_ready',
    'draft_pr_url','https://github.com/tgtpapp/tms/pull/747','issue_url','https://github.com/tgtpapp/tms/issues/747','task_id','task-747')),
 ('00000000-0000-4000-8000-00000000e003','manual','failure',now()-interval '5 minutes',
  jsonb_build_object('worker_runs',jsonb_build_array(
    jsonb_build_object('id',103,'branch','fix/failed-only','conclusion','failure')
  ))),
 ('00000000-0000-4000-8000-00000000e004','manual','running',now()-interval '5 minutes','{}');

-- Completed checkpoint cascades only with its terminal run; active run remains intact.
insert into public.platform_self_heal_scan_checkpoints(run_id,commit_sha,depth,status,planned_files)
values
 ('00000000-0000-4000-8000-00000000e001','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','deep','complete',10),
 ('00000000-0000-4000-8000-00000000e004','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','deep','partial',20);

update public.platform_self_heal_runs
set completed_at=now()-interval '2 minutes'
where id in (
 '00000000-0000-4000-8000-00000000e001',
 '00000000-0000-4000-8000-00000000e002',
 '00000000-0000-4000-8000-00000000e003'
);

set local role service_role;
select is(public.platform_self_heal_runs_cleanup_terminal(100),3,
 'Cleanup removes all eligible terminal run rows in bounded batch');

select is((select count(*) from public.platform_self_heal_runs
 where id='00000000-0000-4000-8000-00000000e004'),1::bigint,
 'Active run is never deleted');
select is((select count(*) from public.platform_self_heal_scan_checkpoints
 where run_id='00000000-0000-4000-8000-00000000e004'),1::bigint,
 'Active scan checkpoint is preserved for resume');
select is((select count(*) from public.platform_self_heal_scan_checkpoints
 where run_id='00000000-0000-4000-8000-00000000e001'),0::bigint,
 'Completed run checkpoint is cleaned by FK cascade');

select is((select count(*) from public.platform_self_heal_repair_history),2::bigint,
 'Only runs with verified successful repair evidence are retained');
select is((select jsonb_array_length(repair_items) from public.platform_self_heal_repair_history
 where source_run_id='00000000-0000-4000-8000-00000000e001'),1,
 'Failed worker is excluded while successful branch repair is retained');
select is((select repair_items->0->>'branch' from public.platform_self_heal_repair_history
 where source_run_id='00000000-0000-4000-8000-00000000e001'),'fix/sa05',
 'Repair history preserves branch identifier');
select is((select repair_items->0->>'result_type' from public.platform_self_heal_repair_history
 where source_run_id='00000000-0000-4000-8000-00000000e002'),'opencode_draft_pr',
 'Verified OpenCode Draft PR is retained as completed repair history');
select is((select count(*) from public.platform_self_heal_repair_history
 where source_run_id='00000000-0000-4000-8000-00000000e003'),0::bigint,
 'Failed run with no successful repair is not archived');

select is(public.platform_self_heal_runs_cleanup_terminal(100),0,
 'Cleanup is idempotent after terminal rows are removed');

reset role;
select ok(not has_table_privilege('anon','public.platform_self_heal_repair_history','SELECT'),
 'anon cannot read completed repair history');
select ok(not has_table_privilege('authenticated','public.platform_self_heal_repair_history','SELECT'),
 'authenticated cannot read completed repair history directly');
set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok($$select * from public.platform_self_heal_repair_history_list(50,0)$$,
 '42501',null,'Only Super Admin may read repair history');

select * from finish();
rollback;
