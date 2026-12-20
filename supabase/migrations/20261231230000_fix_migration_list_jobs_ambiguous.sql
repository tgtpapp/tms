-- Sửa lỗi thật phát hiện khi mở đường PostgREST cho màn "Di chuyển máy chủ":
-- `app.migration_list_jobs()` khai báo OUT `id, scope, source_ref, …` rồi `return query select id, scope, …`
-- → PL/pgSQL không phân biệt được tên cột với biến OUT và ném
--    `column reference "id" is ambiguous`
-- nên hàm này CHƯA BAO GIỜ trả được dữ liệu (trước đây còn bị 404 vì sai schema nên lỗi bị che).
-- Sửa: định danh đầy đủ `m.<cột>`; giữ nguyên kiểm tra Super Admin.
create or replace function app.migration_list_jobs()
returns table (
  id uuid, scope text, source_ref text, dest_ref text, status text,
  error_message text, created_by uuid, created_at timestamptz,
  started_at timestamptz, completed_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select m.id, m.scope, m.source_ref, m.dest_ref, m.status, m.error_message, m.created_by,
         m.created_at, m.started_at, m.completed_at
  from app.migration_jobs m
  order by m.created_at desc;
end;
$$;

revoke execute on function app.migration_list_jobs() from public, anon;
grant execute on function app.migration_list_jobs() to authenticated;
