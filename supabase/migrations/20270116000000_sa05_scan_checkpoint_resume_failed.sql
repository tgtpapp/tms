-- SA05 Deep Scan tự tiếp tục: checkpoint ở trạng thái "failed" (lỗi cứng giữa chừng)
-- vẫn giữ tiến độ đã quét/phát hiện, nên lượt quét khác cùng commit + depth được nhận
-- (adopt) để tiếp tục thay vì quét lại từ đầu. Logic TS (canAdoptCheckpoint) đã cho phép
-- từ trước; migration này đồng bộ phía SQL. An toàn khi chưa áp dụng: bản cũ vẫn adopt
-- được "running"/"partial"; resume trên CÙNG run đi qua đường đọc trực tiếp ở TS nên
-- không phụ thuộc migration này.

create or replace function public.platform_self_heal_scan_checkpoint_adopt(
  p_run_id uuid,
  p_commit_sha text,
  p_depth text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_source record;
begin
  select * into v_source
    from public.platform_self_heal_scan_checkpoints
    where commit_sha = p_commit_sha and depth = p_depth
      and status in ('running', 'partial', 'failed')
      and run_id <> p_run_id
      and updated_at > now() - interval '24 hours'
    order by updated_at desc
    limit 1;
  if not found then return null; end if;
  insert into public.platform_self_heal_scan_checkpoints
    (run_id, commit_sha, depth, status, planned_files, processed_paths, failed_paths, findings, error, updated_at)
  values (p_run_id, p_commit_sha, p_depth, 'running', v_source.planned_files,
          v_source.processed_paths, v_source.failed_paths, v_source.findings,
          format('adopted_from:%s', v_source.run_id), now())
  on conflict (run_id) do nothing;
  return jsonb_build_object(
    'adopted_from', v_source.run_id,
    'processed_paths', v_source.processed_paths,
    'failed_paths', v_source.failed_paths,
    'findings', v_source.findings,
    'planned_files', v_source.planned_files
  );
end; $$;
revoke all on function public.platform_self_heal_scan_checkpoint_adopt(uuid, text, text) from public, anon, authenticated;
grant execute on function public.platform_self_heal_scan_checkpoint_adopt(uuid, text, text) to service_role;
