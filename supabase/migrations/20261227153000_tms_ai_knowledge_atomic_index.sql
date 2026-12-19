-- Forward Phase 02.9: atomic document save and search index for content-only publications.
-- Explicit chunks remain authoritative on publish; content edits refresh stale search chunks.
create function app.ai_kb_content_chunks(p_content text)
returns jsonb language plpgsql immutable parallel safe set search_path='' as $$
declare v_rest text:=trim(coalesce(p_content,'')); v_part text; v_split int; v_pos int; v_chunks jsonb:='[]'::jsonb;
begin
  if length(v_rest)>200000 then raise exception 'Nội dung tài liệu tối đa 200.000 ký tự' using errcode='22023'; end if;
  while length(v_rest)>7500 loop
    v_part:=left(v_rest,7500); v_split:=0;
    v_pos:=strpos(reverse(v_part),E'\n\n');
    if v_pos>0 and length(v_part)-v_pos+1>=3750 then v_split:=length(v_part)-v_pos+1; end if;
    if v_split=0 then
      v_pos:=strpos(reverse(v_part),E'\n');
      if v_pos>0 and length(v_part)-v_pos+1>=3750 then v_split:=length(v_part)-v_pos+1; end if;
    end if;
    if v_split=0 then
      v_pos:=strpos(reverse(v_part),' ');
      if v_pos>0 and length(v_part)-v_pos+1>=3750 then v_split:=length(v_part)-v_pos+1; end if;
    end if;
    if v_split=0 then v_split:=7500; end if;
    v_chunks:=v_chunks||jsonb_build_array(jsonb_build_object('body',trim(left(v_rest,v_split))));
    v_rest:=ltrim(substr(v_rest,v_split+1));
  end loop;
  if v_rest<>'' then v_chunks:=v_chunks||jsonb_build_array(jsonb_build_object('body',v_rest)); end if;
  return v_chunks;
end $$;
revoke all on function app.ai_kb_content_chunks(text) from public,anon,authenticated,service_role;

create function app.ai_kb_index_content(p_tenant uuid,p_document uuid,p_force boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare v_doc public.ai_kb_documents; v_chunks jsonb;
begin
  select * into v_doc from public.ai_kb_documents d where d.tenant_id=p_tenant and d.id=p_document for update;
  if not found or v_doc.status='luu_tru' then return; end if;
  if not p_force and exists(select 1 from public.ai_kb_chunks c where c.tenant_id=p_tenant and c.document_id=p_document and c.active) then return; end if;
  v_chunks:=app.ai_kb_content_chunks(v_doc.content);
  if jsonb_array_length(v_chunks)>0 then perform public.ai_kb_document_chunks_replace(p_document,v_chunks); end if;
end $$;
revoke all on function app.ai_kb_index_content(uuid,uuid,boolean) from public,anon,authenticated,service_role;

create or replace function public.ai_kb_document_chunks_replace(p_document uuid,p_chunks jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare v_tenant uuid:=app.ai_kb_require_edit(); v_doc public.ai_kb_documents; v_seq int; v_n int:=0; v_item jsonb; v_body text; v_normalized jsonb:='[]'::jsonb; v_existing jsonb;
begin
  select * into v_doc from public.ai_kb_documents d where d.tenant_id=v_tenant and d.id=p_document for update;
  if not found then raise exception 'Không tìm thấy tài liệu' using errcode='P0002'; end if;
  if v_doc.status='luu_tru' then raise exception 'Tài liệu đã lưu trữ' using errcode='22023'; end if;
  if jsonb_typeof(p_chunks) is distinct from 'array' or jsonb_array_length(p_chunks) not between 1 and 64 then
    raise exception 'Chỉ mục cần 1–64 đoạn' using errcode='22023'; end if;
  for v_item in select value from jsonb_array_elements(p_chunks) loop
    v_body:=trim(coalesce(v_item->>'body',''));
    if jsonb_typeof(v_item) is distinct from 'object' or length(v_body) not between 1 and 8000 then raise exception 'Mỗi đoạn cần 1–8000 ký tự' using errcode='22023'; end if;
    v_normalized:=v_normalized||jsonb_build_array(jsonb_build_object('heading',left(coalesce(nullif(trim(v_item->>'heading'),''),v_doc.title),240),'body',v_body));
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('heading',c.heading,'body',c.body) order by c.seq),'[]'::jsonb) into v_existing
    from public.ai_kb_chunks c where c.tenant_id=v_tenant and c.document_id=p_document and c.active;
  if v_existing=v_normalized then return jsonb_array_length(v_normalized); end if;
  select coalesce(max(seq),-1)+1 into v_seq from public.ai_kb_chunks where tenant_id=v_tenant and document_id=p_document;
  update public.ai_kb_chunks set active=false where tenant_id=v_tenant and document_id=p_document and active;
  for v_item in select value from jsonb_array_elements(v_normalized) loop
    insert into public.ai_kb_chunks(tenant_id,document_id,seq,heading,body)
    values(v_tenant,p_document,v_seq+v_n,left(coalesce(nullif(trim(v_item->>'heading'),''),v_doc.title),240),trim(v_item->>'body'));
    v_n:=v_n+1;
  end loop;
  return v_n;
end; $$;
create or replace function public.ai_kb_document_publish(p_document uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_kb_require_edit();
  v_doc    public.ai_kb_documents;
begin
  select * into v_doc from public.ai_kb_documents d
   where d.tenant_id = v_tenant and d.id = p_document;
  if not found then
    raise exception 'Không tìm thấy tài liệu trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_tenant::text || ':' || v_doc.code,0));
  select * into v_doc from public.ai_kb_documents d where d.tenant_id=v_tenant and d.id=p_document for update;
  if v_doc.status <> 'nhap' then
    raise exception 'Chỉ xuất bản được tài liệu đang ở trạng thái nháp' using errcode = '22023';
  end if;
  if length(trim(v_doc.content)) = 0
     and not exists (select 1 from public.ai_kb_chunks c
                      where c.tenant_id = v_tenant and c.document_id = p_document and c.active) then
    raise exception 'Tài liệu chưa có nội dung để xuất bản' using errcode = '22023';
  end if;

  perform app.ai_kb_index_content(v_tenant,p_document,false);
  update public.ai_kb_documents set status = 'hieu_luc'
   where tenant_id = v_tenant and id = p_document;

  -- Khi một phiên bản mới có hiệu lực, phiên bản cũ cùng mã chuyển sang lưu trữ
  update public.ai_kb_documents
     set status = 'luu_tru'
   where tenant_id = v_tenant and code = v_doc.code and id <> p_document
     and status = 'hieu_luc';

  insert into public.ai_kb_access_log (tenant_id, document_id, action, user_id)
  values (v_tenant, p_document, 'sua', auth.uid());
end;
$$;
create or replace function public.ai_kb_document_update(
  p_document uuid,
  p_title text default null,
  p_content text default null,
  p_files text[] default null,
  p_permission text default null,
  p_trust text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_kb_require_edit();
  v_doc    public.ai_kb_documents;
  v_active jsonb; v_expected jsonb; v_auto boolean; v_active_text text; v_default boolean;
begin
  select * into v_doc from public.ai_kb_documents d
   where d.tenant_id = v_tenant and d.id = p_document for update;
  if not found then
    raise exception 'Không tìm thấy tài liệu trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  if v_doc.status = 'luu_tru' then
    raise exception 'Tài liệu đã lưu trữ: phải tạo phiên bản mới' using errcode = '22023';
  end if;
  if p_permission is not null
     and (not exists(select 1 from public.permissions where code=p_permission) or not (app.is_tenant_admin() or app.has_permission(p_permission))) then
    raise exception 'Bạn không có quyền % nên không thể đặt làm mức đọc tài liệu', p_permission
      using errcode = '42501';
  end if;
  if p_files is not null and not app.ai_kb_files_valid(v_tenant,p_files,p_document) then
    raise exception 'Tệp không thuộc tài khoản tải lên hoặc không trong kho tri thức' using errcode='42501';
  end if;
  if p_trust is not null and p_trust not in ('chinh_thuc', 'tham_khao', 'chua_xac_minh') then
    raise exception 'Mức độ tin cậy không hợp lệ' using errcode = '22023';
  end if;

  if p_content is not null and p_content is distinct from v_doc.content then
    select coalesce(jsonb_agg(jsonb_build_object('heading',c.heading,'body',c.body) order by c.seq),'[]'::jsonb),
           string_agg(c.body,'' order by c.seq),bool_and(c.heading=left(v_doc.title,240)) into v_active,v_active_text,v_default
      from public.ai_kb_chunks c where c.tenant_id=v_tenant and c.document_id=p_document and c.active;
    select coalesce(jsonb_agg(jsonb_build_object('heading',left(v_doc.title,240),'body',x->>'body') order by ord),'[]'::jsonb) into v_expected
      from jsonb_array_elements(app.ai_kb_content_chunks(v_doc.content)) with ordinality as chunks(x,ord);
    v_auto:=jsonb_array_length(v_active)>0 and (v_active=v_expected or (coalesce(v_default,false) and length(trim(v_doc.content))>0 and regexp_replace(v_active_text,'[[:space:]]+','','g')=regexp_replace(v_doc.content,'[[:space:]]+','','g')));
    if nullif(trim(p_content),'') is null and v_doc.status='hieu_luc' and (v_auto or jsonb_array_length(v_active)=0) then
      raise exception 'Tài liệu hiệu lực cần nội dung hoặc đoạn do người soạn' using errcode='22023';
    end if;
  end if;

  update public.ai_kb_documents
     set title = coalesce(nullif(trim(coalesce(p_title, '')), ''), title),
         content = coalesce(p_content, content),
         files = coalesce(p_files, files),
         permission_code = coalesce(p_permission, permission_code),
         trust = coalesce(p_trust, trust),
         -- Đánh dấu chính thức thì phải ghi người xác minh
         verified_by = case when coalesce(p_trust, trust) = 'chinh_thuc' then coalesce(verified_by, auth.uid()) end,
         verified_at = case when coalesce(p_trust, trust) = 'chinh_thuc' then coalesce(verified_at, now()) end
   where tenant_id = v_tenant and id = p_document;

  if p_content is not null and p_content is distinct from v_doc.content then
    if nullif(trim(p_content),'') is null then
      if v_auto then update public.ai_kb_chunks set active=false where tenant_id=v_tenant and document_id=p_document and active; end if;
    elsif v_auto or jsonb_array_length(v_active)=0 then
      perform app.ai_kb_index_content(v_tenant,p_document,true);
    end if;
  end if;
  if p_title is not null and nullif(trim(p_title),'') is not null and trim(p_title) is distinct from v_doc.title then
    update public.ai_kb_chunks set heading=left(trim(p_title),240)
     where tenant_id=v_tenant and document_id=p_document and active and heading=v_doc.title;
  end if;
  insert into public.ai_kb_access_log (tenant_id, document_id, action, user_id)
  values (v_tenant, p_document, 'sua', auth.uid());
end;
$$;
create function public.ai_kb_document_save(
  p_document uuid default null, p_code text default null, p_title text default null,
  p_category text default null, p_trust text default null, p_permission text default null,
  p_branch uuid default null, p_content text default null, p_files text[] default null,
  p_chunks jsonb default null, p_scope_set boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_tenant uuid:=app.ai_kb_require_edit(); v_id uuid; v_result jsonb; v_doc public.ai_kb_documents;
begin
  if p_document is null then
    v_result:=public.ai_kb_document_create(p_code,p_title,p_category,coalesce(p_trust,'chua_xac_minh'),p_permission,p_branch,coalesce(p_content,''),coalesce(p_files,'{}'::text[]));
    v_id:=(v_result->>'id')::uuid;
  else
    v_id:=p_document;
    perform public.ai_kb_document_update(v_id,p_title,p_content,p_files,p_permission,p_trust);
  end if;
  select * into v_doc from public.ai_kb_documents d where d.tenant_id=v_tenant and d.id=v_id;
  if coalesce(p_scope_set,false) then
    perform public.ai_kb_document_scope(v_id,p_permission,p_branch);
  elsif p_document is not null and (p_permission is not null or p_branch is not null) then
    perform public.ai_kb_document_scope(v_id,coalesce(p_permission,v_doc.permission_code),coalesce(p_branch,v_doc.branch_id));
  end if;
  if p_chunks is not null then
    perform public.ai_kb_document_chunks_replace(v_id,p_chunks);
  else
    perform app.ai_kb_index_content(v_tenant,v_id,false);
  end if;
  return jsonb_build_object('id',v_id,'version',v_doc.version,'status',v_doc.status);
end $$;
revoke all on function public.ai_kb_document_save(uuid,text,text,text,text,text,uuid,text,text[],jsonb,boolean) from public,anon,service_role;
grant execute on function public.ai_kb_document_save(uuid,text,text,text,text,text,uuid,text,text[],jsonb,boolean) to authenticated;
