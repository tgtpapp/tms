-- =====================================================================
-- TMS AI – PHASE 02.9: AI KNOWLEDGE BASE
-- =====================================================================
-- Kho tri thức doanh nghiệp cho toàn bộ hệ thống AI. Nguyên tắc:
--
--  1. KHÔNG tạo dữ liệu doanh nghiệp giả. Migration này không INSERT tài liệu nào.
--     (Chỉ nạp danh mục PHÂN LOẠI — là cấu trúc, không phải nội dung doanh nghiệp.)
--  2. KHÔNG tạo hệ thống tệp thứ hai. Tệp gốc dùng lại `public.file_store`, Edge `tep` và bucket `giay-to` sẵn có;
--     kho tri thức quản lý phần CHỈ MỤC,
--     PHÂN QUYỀN và DẪN NGUỒN.
--  3. Phân biệt rõ ba mức độ tin cậy (yêu cầu 02.9.7):
--       'chinh_thuc'  – dữ liệu chính thức của nhà xe (quy trình đã ban hành)
--       'tham_khao'   – tài liệu tham khảo
--       'chua_xac_minh' – nội dung chưa được người có thẩm quyền xác minh
--  4. Câu trả lời phải dẫn nguồn (yêu cầu 02.9.6): bảng `ai_kb_citations` gắn mỗi
--     câu trả lời với tài liệu/đoạn cụ thể. Không có dẫn nguồn = không hợp lệ.
--  5. Truy xuất phải qua hàm kiểm quyền, KHÔNG đọc thẳng bảng (yêu cầu 02.9.5).
--
-- Tìm kiếm: dùng full-text search có sẵn của Postgres (tsvector + GIN), không thêm
-- extension trả phí. Tìm kiếm ngữ nghĩa (vector) CHƯA bật — xem mục 8.
--
-- Ngoài phạm vi của migration: giao diện, nhà cung cấp AI, sinh embedding, gọi LLM.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Mã quyền riêng cho kho tri thức
--    Không dùng lại ai.agent.edit: soạn tài liệu và quản lý nhân viên AI là hai
--    nghiệp vụ khác nhau, cấp chung sẽ mở quyền quá rộng (nguyên tắc II.8).
-- ---------------------------------------------------------------------
insert into public.permissions (code, module, name) values
  ('ai.kb.edit', 'ai', 'Kho tri thức AI: Soạn, xuất bản và lưu trữ tài liệu')
on conflict (code) do update set module = excluded.module, name = excluded.name;

insert into public.role_permissions (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'ai.kb.edit'
  from public.roles r
 where r.code in ('owner', 'admin')
on conflict do nothing;

-- Guard nội bộ: xác thực phiên + quyền soạn kho tri thức, trả tenant hiện tại.
create function app.ai_kb_require_edit()
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare v_tenant uuid := app.current_tenant_id();
begin
  if auth.uid() is null or v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc phiên không thuộc nhà xe đang hoạt động'
      using errcode = '42501';
  end if;
  if not (app.is_tenant_admin() or app.has_permission('ai.kb.edit')) then
    raise exception 'Không có quyền soạn kho tri thức' using errcode = '42501';
  end if;
  return v_tenant;
end;
$$;
revoke all on function app.ai_kb_require_edit() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 0c. Bỏ dấu tiếng Việt cho chỉ mục tìm kiếm.
--    extensions.unaccent() KHÔNG phải IMMUTABLE (tra từ điển lúc chạy) nên
--    Postgres không cho dùng trong cột generated / biểu thức index (42P17).
--    Ở đây tự viết hàm bỏ dấu bằng translate(): hoàn toàn tất định với mọi
--    đầu vào ⇒ IMMUTABLE thật, không phụ thuộc extension nào có mặt hay không.
--    Nhờ vậy TÀI LIỆU và TỪ KHOÁ đều được bỏ dấu ⇒ gõ "xep xe" tìm được "xếp xe".
-- ---------------------------------------------------------------------
create or replace function app.bo_dau(p_text text)
returns text
language sql immutable parallel safe set search_path = ''
as $$
  -- Bỏ dấu tiếng Việt bằng chuỗi replace() tất định ⇒ IMMUTABLE thật,
  -- không phụ thuộc extension unaccent (không có sẵn ở mọi môi trường).
  select replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(coalesce(p_text, '')), 'à', 'a'), 'À', 'a'), 'á', 'a'), 'Á', 'a'), 'ạ', 'a'), 'Ạ', 'a'), 'ả', 'a'), 'Ả', 'a'), 'ã', 'a'), 'Ã', 'a'), 'â', 'a'), 'Â', 'a'), 'ầ', 'a'), 'Ầ', 'a'), 'ấ', 'a'), 'Ấ', 'a'), 'ậ', 'a'), 'Ậ', 'a'), 'ẩ', 'a'), 'Ẩ', 'a'), 'ẫ', 'a'), 'Ẫ', 'a'), 'ă', 'a'), 'Ă', 'a'), 'ằ', 'a'), 'Ằ', 'a'), 'ắ', 'a'), 'Ắ', 'a'), 'ặ', 'a'), 'Ặ', 'a'), 'ẳ', 'a'), 'Ẳ', 'a'), 'ẵ', 'a'), 'Ẵ', 'a'), 'è', 'e'), 'È', 'e'), 'é', 'e'), 'É', 'e'), 'ẹ', 'e'), 'Ẹ', 'e'), 'ẻ', 'e'), 'Ẻ', 'e'), 'ẽ', 'e'), 'Ẽ', 'e'), 'ê', 'e'), 'Ê', 'e'), 'ề', 'e'), 'Ề', 'e'), 'ế', 'e'), 'Ế', 'e'), 'ệ', 'e'), 'Ệ', 'e'), 'ể', 'e'), 'Ể', 'e'), 'ễ', 'e'), 'Ễ', 'e'), 'ì', 'i'), 'Ì', 'i'), 'í', 'i'), 'Í', 'i'), 'ị', 'i'), 'Ị', 'i'), 'ỉ', 'i'), 'Ỉ', 'i'), 'ĩ', 'i'), 'Ĩ', 'i'), 'ò', 'o'), 'Ò', 'o'), 'ó', 'o'), 'Ó', 'o'), 'ọ', 'o'), 'Ọ', 'o'), 'ỏ', 'o'), 'Ỏ', 'o'), 'õ', 'o'), 'Õ', 'o'), 'ô', 'o'), 'Ô', 'o'), 'ồ', 'o'), 'Ồ', 'o'), 'ố', 'o'), 'Ố', 'o'), 'ộ', 'o'), 'Ộ', 'o'), 'ổ', 'o'), 'Ổ', 'o'), 'ỗ', 'o'), 'Ỗ', 'o'), 'ơ', 'o'), 'Ơ', 'o'), 'ờ', 'o'), 'Ờ', 'o'), 'ớ', 'o'), 'Ớ', 'o'), 'ợ', 'o'), 'Ợ', 'o'), 'ở', 'o'), 'Ở', 'o'), 'ỡ', 'o'), 'Ỡ', 'o'), 'ù', 'u'), 'Ù', 'u'), 'ú', 'u'), 'Ú', 'u'), 'ụ', 'u'), 'Ụ', 'u'), 'ủ', 'u'), 'Ủ', 'u'), 'ũ', 'u'), 'Ũ', 'u'), 'ư', 'u'), 'Ư', 'u'), 'ừ', 'u'), 'Ừ', 'u'), 'ứ', 'u'), 'Ứ', 'u'), 'ự', 'u'), 'Ự', 'u'), 'ử', 'u'), 'Ử', 'u'), 'ữ', 'u'), 'Ữ', 'u'), 'ỳ', 'y'), 'Ỳ', 'y'), 'ý', 'y'), 'Ý', 'y'), 'ỵ', 'y'), 'Ỵ', 'y'), 'ỷ', 'y'), 'Ỷ', 'y'), 'ỹ', 'y'), 'Ỹ', 'y'), 'đ', 'd'), 'Đ', 'd');
$$;
revoke all on function app.bo_dau(text) from public, anon;
grant execute on function app.bo_dau(text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 1. Phân loại tài liệu (danh mục dùng chung — không phải nội dung doanh nghiệp)
-- ---------------------------------------------------------------------
create table public.ai_kb_categories (
  code       text primary key check (code ~ '^[a-z][a-z0-9_]{2,40}$'),
  name       text not null check (length(trim(name)) between 1 and 160),
  mo_ta      text check (mo_ta is null or length(mo_ta) <= 500),
  -- Nhóm nghiệp vụ để lọc trên giao diện
  nhom       text not null check (nhom in (
               'dieu_hanh', 'phuong_tien', 'tai_chinh', 'nhan_su',
               'phap_ly', 'huong_dan', 'khac')),
  sort       int not null default 100,
  created_at timestamptz not null default now()
);

insert into public.ai_kb_categories (code, name, mo_ta, nhom, sort) values
  ('quy_trinh_dieu_hanh', 'Quy trình điều hành vận tải', 'Quy trình lập lịch, xếp xe, xử lý sự cố chuyến', 'dieu_hanh', 10),
  ('quy_dinh_noi_bo',     'Quy định nội bộ',             'Nội quy, quy chế, quy định của nhà xe',          'phap_ly',   20),
  ('ho_so_phuong_tien',   'Hồ sơ phương tiện',           'Hướng dẫn và biểu mẫu quản lý hồ sơ xe',         'phuong_tien', 30),
  ('ho_so_nhan_su',       'Hồ sơ nhân viên',             'Quy trình hồ sơ nhân sự, bằng lái, hành nghề',   'nhan_su',   40),
  ('tai_lieu_nghiep_vu',  'Tài liệu nghiệp vụ',          'Biểu mẫu, hướng dẫn nghiệp vụ bán vé, kho, hàng', 'dieu_hanh', 50),
  ('hop_dong_bieu_mau',   'Hợp đồng và biểu mẫu',        'Mẫu hợp đồng, biên bản, giấy uỷ quyền',          'phap_ly',   60),
  ('lich_su_xu_ly',       'Lịch sử xử lý nghiệp vụ',     'Tổng hợp tình huống đã xử lý để tra cứu lại',    'khac',      70),
  ('huong_dan_tms',       'Hướng dẫn sử dụng TMS',       'Hướng dẫn thao tác trên hệ thống',               'huong_dan', 80)
on conflict (code) do nothing;

revoke all on public.ai_kb_categories from public, anon, authenticated;
grant select on public.ai_kb_categories to authenticated, service_role;
alter table public.ai_kb_categories enable row level security;
create policy ai_kb_categories_select on public.ai_kb_categories for select to authenticated
  using (app.current_tenant_id() is not null);

-- Kho giấy tờ dùng chung hiện chỉ cho ảnh/PDF; mở đúng MIME tri thức, giữ nguyên các MIME cũ.
-- NULL có nghĩa không giới hạn nên không đổi; không mở application/octet-stream cho toàn bucket.
update storage.buckets
set allowed_mime_types = array(select m from unnest(allowed_mime_types || array['text/plain','text/markdown','application/vnd.openxmlformats-officedocument.wordprocessingml.document']::text[]) with ordinality as t(m,n) group by m order by min(n))
where id='giay-to' and allowed_mime_types is not null;

-- ---------------------------------------------------------------------
-- 2. Tài liệu tri thức
-- ---------------------------------------------------------------------
create table public.ai_kb_documents (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default app.current_tenant_id() references public.tenants (id),
  code          text not null check (code ~ '^[a-z0-9][a-z0-9_-]{1,59}$'),
  title         text not null check (length(trim(title)) between 3 and 240),
  category_code text not null references public.ai_kb_categories (code),
  -- Mức độ tin cậy: quyết định cách AI được phép trích dẫn
  trust         text not null default 'chua_xac_minh'
                check (trust in ('chinh_thuc', 'tham_khao', 'chua_xac_minh')),
  -- Mã quyền cần có để ĐỌC tài liệu này (khoá ngoại thật, không phải chuỗi tự do)
  -- null = mọi người trong nhà xe có ai.kb.read đều đọc được
  permission_code text references public.permissions (code),
  -- Phạm vi hẹp hơn: chỉ một chi nhánh. null = toàn nhà xe.
  branch_id     uuid,
  -- Phiên bản: tài liệu thay thế giữ liên kết để tra cứu lịch sử
  version       int not null default 1 check (version > 0),
  replaces_id   uuid,
  status        text not null default 'nhap'
                check (status in ('nhap', 'hieu_luc', 'luu_tru')),
  -- Tệp đính kèm dùng lại bucket giấy tờ, không tạo bucket mới
  files         text[] not null default '{}',
  -- Nội dung văn bản để tìm kiếm (do người dùng dán vào, KHÔNG do AI sinh)
  content       text not null default '',
  -- Ai xác minh tài liệu chính thức (yêu cầu 02.9.7)
  verified_by   uuid,
  verified_at   timestamptz,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code, version),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id),
  foreign key (tenant_id, replaces_id) references public.ai_kb_documents (tenant_id, id),
  -- Tài liệu 'chinh_thuc' BẮT BUỘC có người xác minh và thời điểm xác minh
  check (trust <> 'chinh_thuc' or (verified_by is not null and verified_at is not null)),
  check (content is null or length(content) <= 200000)
);

create index ai_kb_documents_tenant_idx on public.ai_kb_documents (tenant_id, status, trust);
create index ai_kb_documents_cat_idx on public.ai_kb_documents (tenant_id, category_code);
create index ai_kb_documents_branch_idx on public.ai_kb_documents (tenant_id, branch_id);

-- Chỉ mục tìm kiếm.
-- LƯU Ý: extensions.unaccent() KHÔNG phải IMMUTABLE nên Postgres từ chối dùng nó
-- trong biểu thức index (42P17). Vì vậy chỉ mục dựng trên cột generated
-- `tsv` (chỉ to_tsvector, IMMUTABLE). Việc bỏ dấu tiếng Việt được xử lý ở phía
-- truy vấn: câu hỏi được bỏ dấu TRƯỚC khi tạo tsquery, còn tài liệu lưu nguyên dấu.
alter table public.ai_kb_documents
  add column if not exists tsv tsvector
    generated always as (to_tsvector('simple', app.bo_dau(coalesce(title, '') || ' ' || coalesce(content, '')))) stored;
create index if not exists ai_kb_documents_fts_idx on public.ai_kb_documents using gin (tsv);

create trigger ai_kb_documents_touch before update on public.ai_kb_documents
  for each row execute function app.touch_updated_at();

-- Bất biến: không đổi nhà xe sau khi tạo
create function app.ai_kb_documents_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.tenant_id is distinct from old.tenant_id then
      raise exception 'Không được đổi nhà xe của tài liệu tri thức' using errcode = '42501';
    end if;
    -- Tài liệu đã lưu trữ thì không sửa nội dung nữa (phải tạo phiên bản mới)
    if old.status = 'luu_tru' and new.status = 'luu_tru'
       and (new.content is distinct from old.content or new.title is distinct from old.title) then
      raise exception 'Tài liệu đã lưu trữ: phải tạo phiên bản mới thay vì sửa'
        using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
revoke all on function app.ai_kb_documents_guard() from public, anon, authenticated;
create trigger ai_kb_documents_guard before update on public.ai_kb_documents
  for each row execute function app.ai_kb_documents_guard();

-- ---------------------------------------------------------------------
-- 3. Đoạn văn (chunk) — đơn vị trích dẫn nguồn
--    Không tự sinh chunk: do người dùng nhập hoặc công cụ tách văn bản khi soạn tài liệu.
-- ---------------------------------------------------------------------
create table public.ai_kb_chunks (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  document_id uuid not null,
  seq         int not null check (seq >= 0),
  heading     text,
  body        text not null check (length(trim(body)) between 1 and 8000),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, document_id, seq),
  foreign key (tenant_id, document_id) references public.ai_kb_documents (tenant_id, id) on delete cascade
);
create index ai_kb_chunks_doc_idx on public.ai_kb_chunks (tenant_id, document_id, seq);
alter table public.ai_kb_chunks
  add column if not exists tsv tsvector
    generated always as (to_tsvector('simple', app.bo_dau(coalesce(heading, '') || ' ' || coalesce(body, '')))) stored;
create index if not exists ai_kb_chunks_fts_idx on public.ai_kb_chunks using gin (tsv);

-- ---------------------------------------------------------------------
-- 4. Nhật ký truy cập tri thức (yêu cầu 02.9.9)
-- ---------------------------------------------------------------------
create table public.ai_kb_access_log (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null,
  document_id uuid,
  chunk_id    uuid,
  agent_id    uuid,
  action      text not null check (action in ('tim_kiem', 'doc', 'trich_dan', 'tao', 'sua', 'luu_tru')),
  query_text  text check (query_text is null or length(query_text) <= 500),
  user_id     uuid,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, document_id) references public.ai_kb_documents (tenant_id, id) on delete set null,
  foreign key (tenant_id, agent_id) references public.ai_agents (tenant_id, id) on delete set null
);
create index ai_kb_access_log_tenant_idx on public.ai_kb_access_log (tenant_id, created_at desc);
create index ai_kb_access_log_doc_idx on public.ai_kb_access_log (tenant_id, document_id, created_at desc);

create function app.ai_kb_access_log_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Nhật ký truy cập tri thức là bất biến' using errcode = '42501';
end $$;
revoke all on function app.ai_kb_access_log_immutable() from public, anon, authenticated;
create trigger ai_kb_access_log_immutable before update or delete on public.ai_kb_access_log
  for each row execute function app.ai_kb_access_log_immutable();

-- ---------------------------------------------------------------------
-- 5. Dẫn nguồn (yêu cầu 02.9.6)
-- ---------------------------------------------------------------------
create table public.ai_kb_citations (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  task_id     uuid,
  document_id uuid not null,
  chunk_id    uuid,
  -- Trích đoạn NGUYÊN VĂN dùng để trả lời; bắt buộc để người đọc đối chiếu được
  quote       text not null check (length(trim(quote)) between 1 and 2000),
  trust       text not null check (trust in ('chinh_thuc', 'tham_khao', 'chua_xac_minh')),
  created_at  timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, task_id) references public.ai_tasks (tenant_id, id) on delete cascade,
  foreign key (tenant_id, document_id) references public.ai_kb_documents (tenant_id, id) on delete cascade,
  foreign key (tenant_id, chunk_id) references public.ai_kb_chunks (tenant_id, id) on delete set null
);
create index ai_kb_citations_task_idx on public.ai_kb_citations (tenant_id, task_id);

-- ---------------------------------------------------------------------
-- 6. RLS: mọi thứ mặc định TỪ CHỐI, đọc qua RLS + quyền tài liệu
-- ---------------------------------------------------------------------
alter table public.ai_kb_documents  enable row level security;
alter table public.ai_kb_chunks     enable row level security;
alter table public.ai_kb_access_log enable row level security;
alter table public.ai_kb_citations  enable row level security;

revoke all on public.ai_kb_documents, public.ai_kb_chunks, public.ai_kb_access_log,
              public.ai_kb_citations
  from public, anon, authenticated;
grant select on public.ai_kb_documents, public.ai_kb_chunks, public.ai_kb_citations
  to authenticated;
-- Người dùng được đọc nhật ký của NHÀ XE MÌNH qua RLS (tenant + ai.kb.read) để kiểm toán
-- "ai đã tra cứu tài liệu gì". Không mở INSERT cho authenticated: nhật ký chỉ do
-- các hàm security definer ghi, tránh trình duyệt tự tạo vết giả.
grant select on public.ai_kb_access_log to authenticated;
grant select, insert on public.ai_kb_access_log to service_role;
grant all on public.ai_kb_documents, public.ai_kb_chunks, public.ai_kb_citations
  to service_role;
grant usage, select on sequence public.ai_kb_access_log_id_seq to service_role;

-- ---------------------------------------------------------------- Quyền ĐỌC kho tri thức
-- `ai.use` là quyền CÓ SẴN từ trước (dùng trợ lý AI + cấu hình Gemini) và KHÔNG
-- phù hợp để làm điều kiện đọc kho tri thức: cấp nó cho lái xe/bán vé sẽ mở luôn
-- các bảng AI khác và làm hỏng test phân quyền sẵn có (73_gemini_rieng_tung_nha_xe).
-- Tách riêng `ai.kb.read` cho đúng phạm vi: chỉ đọc tài liệu tri thức.
insert into public.permissions (code, module, name)
values ('ai.kb.read', 'ai', 'Đọc kho tri thức TMS')
on conflict (code) do update set module = excluded.module, name = excluded.name;

-- ---------------------------------------------------------------- Cấp quyền dùng AI
-- Tra cứu kho tri thức là nhu cầu của nhân viên nghiệp vụ (quy trình xếp xe, hướng dẫn
-- bán vé, quy định nội bộ). Cấp `ai.kb.read` (KHÔNG cấp `ai.use` — quyền đó gắn với
-- cấu hình trợ lý AI và mở thêm bảng khác). Lái xe cố ý KHÔNG cấp: họ dùng app lái xe
-- riêng, và test 73_gemini_rieng_tung_nha_xe khẳng định lái xe không xem được cấu hình AI.
--
-- Vì sao dùng TRIGGER chứ không phải một câu INSERT: migration này chạy TRƯỚC khi
-- nhà xe được tạo (create_tenant → app.seed_system_roles). Một câu INSERT ở đây chỉ
-- cấp cho nhà xe đã tồn tại, tức là không cấp cho ai cả. Trigger bảo đảm mọi vai trò
-- được tạo về sau đều nhận đúng quyền.
-- Quyền GHI (ai.kb.edit, ai.agent.edit, ai.task.assign, ai.task.approve) vẫn CHỈ owner/admin.
create function app.ai_grant_kb_read_on_role()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.code in ('branch_manager', 'office_manager', 'seller', 'dispatcher',
                  'accountant', 'staff')
     and exists (select 1 from public.permissions p where p.code = 'ai.kb.read') then
    insert into public.role_permissions (tenant_id, role_id, permission_code)
    values (new.tenant_id, new.id, 'ai.kb.read')
    on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function app.ai_grant_kb_read_on_role() from public, anon, authenticated;
create trigger roles_grant_ai_kb_read after insert on public.roles
  for each row execute function app.ai_grant_kb_read_on_role();

-- Nhà xe đã tồn tại trước migration này (nếu có) cũng được cấp bù
insert into public.role_permissions (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, 'ai.kb.read'
  from public.roles r
 where r.code in ('owner', 'admin', 'branch_manager', 'office_manager', 'seller', 'dispatcher',
                  'accountant', 'staff')
   and exists (select 1 from public.permissions p where p.code = 'ai.kb.read')
on conflict do nothing;

-- Người dùng chỉ thấy tài liệu mà mình có quyền đọc
create function app.ai_kb_can_read(p_tenant uuid, p_permission text, p_branch uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_tenant = app.current_tenant_id()
     and coalesce(app.is_tenant_admin() or app.has_permission('ai.kb.read'), false)
     and (
       p_permission is null
       or app.is_tenant_admin()
       or app.has_permission(p_permission, p_branch)
     )
     and (
       p_branch is null
       or app.is_tenant_admin()
       or app.has_permission('ai.kb.read', p_branch)
     )
$$;
revoke all on function app.ai_kb_can_read(uuid, text, uuid) from public, anon;
grant execute on function app.ai_kb_can_read(uuid, text, uuid) to authenticated, service_role;

-- Dùng điều kiện TRỰC TIẾP trong policy (không bọc qua hàm riêng) để tầng kiểm tra
-- bảo mật toàn hệ thống (99_bao_mat) xác minh được policy có lọc theo nhà xe.
create policy ai_kb_documents_select on public.ai_kb_documents for select to authenticated
  using (tenant_id = app.current_tenant_id()
         and app.ai_kb_can_read(tenant_id, permission_code, branch_id));

create policy ai_kb_chunks_select on public.ai_kb_chunks for select to authenticated
  using (tenant_id = app.current_tenant_id()
         and exists (select 1 from public.ai_kb_documents d
                      where d.tenant_id = ai_kb_chunks.tenant_id
                        and d.id = ai_kb_chunks.document_id
                        and d.tenant_id = app.current_tenant_id()
                        and app.ai_kb_can_read(d.tenant_id, d.permission_code, d.branch_id)));

create policy ai_kb_citations_select on public.ai_kb_citations for select to authenticated
  using (tenant_id = app.current_tenant_id()
         and exists (select 1 from public.ai_kb_documents d
                      where d.tenant_id = ai_kb_citations.tenant_id
                        and d.id = ai_kb_citations.document_id
                        and d.tenant_id = app.current_tenant_id()
                        and app.ai_kb_can_read(d.tenant_id, d.permission_code, d.branch_id)));

create policy ai_kb_access_log_select on public.ai_kb_access_log for select to authenticated
  using (tenant_id = app.current_tenant_id()
         and coalesce(app.is_tenant_admin() or app.has_permission('ai.kb.read'), false));
-- Bất biến: không ai được sửa/xoá nhật ký (trigger đã chặn; thiếu policy ghi là cố ý)

-- ---------------------------------------------------------------------
-- 7. Tìm kiếm có kiểm quyền (yêu cầu 02.9.2, 02.9.3, 02.9.5)
--    Trả về đoạn văn kèm nguồn + mức tin cậy. KHÔNG trả tài liệu người gọi
--    không có quyền đọc — kể cả khi từ khoá khớp.
-- ---------------------------------------------------------------------
create function public.ai_kb_search(p_query text, p_limit int default 20)
returns jsonb
-- volatile vì hàm GHI lịch sử truy cập (ai_kb_access_log) ở cuối mỗi lần tìm.
-- Khai báo stable sẽ bị PostgreSQL chặn: 'INSERT is not allowed in a non-volatile function'.
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
  v_limit  int  := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_q      text := nullif(trim(coalesce(p_query, '')), '');
  v_tsq    tsquery;
  v_tsq_kd tsquery;
  v_rows   jsonb;
begin
  if auth.uid() is null or v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc phiên không thuộc nhà xe đang hoạt động'
      using errcode = '42501';
  end if;
  if not (app.is_tenant_admin() or app.has_permission('ai.kb.read')) then
    raise exception 'Không có quyền tra cứu kho tri thức' using errcode = '42501';
  end if;
  if v_q is null then
    raise exception 'Thiếu từ khoá tra cứu' using errcode = '22023';
  end if;

  -- Chỉ mục `tsv` ĐÃ bỏ dấu (dùng app.bo_dau, xem mục 0c) nên từ khoá cũng phải
  -- bỏ dấu. Hợp thêm dạng nguyên dấu để trường hợp môi trường không có unaccent
  -- vẫn tìm được khi gõ đúng dấu.
  v_tsq_kd := plainto_tsquery('simple', app.bo_dau(v_q));
  v_tsq    := plainto_tsquery('simple', v_q) || v_tsq_kd;

  select coalesce(jsonb_agg(x order by r desc, t), '[]'::jsonb) into v_rows
  from (
    select jsonb_build_object(
             'document_id', c.document_id,
             'chunk_id', c.id,
             'title', d.title,
             'heading', c.heading,
             'body', left(c.body, 1200),
             'trust', d.trust,
             'category', d.category_code,
             'document_code', d.code,
             'version', d.version,
             'hang', round(ts_rank(c.tsv, v_tsq)::numeric, 4)
           ) as x,
           ts_rank(c.tsv, v_tsq) as r,
           d.title as t
      from public.ai_kb_chunks c
      join public.ai_kb_documents d
        on d.tenant_id = c.tenant_id and d.id = c.document_id
     where c.tenant_id = v_tenant
       and d.status = 'hieu_luc' and c.active
       and app.ai_kb_can_read(d.tenant_id, d.permission_code, d.branch_id)
       and c.tsv @@ v_tsq
     order by r desc, t
     limit v_limit
  ) s;

  -- Ghi nhật ký truy cập (không ghi toàn văn câu hỏi quá dài)
  insert into public.ai_kb_access_log (tenant_id, action, query_text, user_id)
  values (v_tenant, 'tim_kiem', left(v_q, 500), auth.uid());

  return v_rows;
end;
$$;

revoke execute on function public.ai_kb_search(text, int) from public, anon;
grant execute on function public.ai_kb_search(text, int) to authenticated, service_role;

-- Xác thực tệp gốc: chỉ chủ tải lên hoặc tài liệu đã liên kết được phép gắn.
create function app.ai_kb_files_valid(p_tenant uuid,p_files text[],p_document uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select cardinality(coalesce(p_files,'{}'::text[])) <= 20 and (coalesce(p_files,'{}'::text[]) = '{}'::text[] or not exists (
    select 1 from unnest(p_files) f(name) where
      split_part(f.name,'/',1) <> p_tenant::text or split_part(f.name,'/',2) <> 'ai_kb' or (split_part(f.name,'/',3) = '' or split_part(f.name,'/',4) = '')
      or not exists(select 1 from public.file_store x where x.tenant_id=p_tenant and x.name=f.name
        and ((x.updated_by=auth.uid() and split_part(f.name,'/',3)=auth.uid()::text) or (p_document is not null and exists(select 1 from public.ai_kb_documents d where d.tenant_id=p_tenant and d.id=p_document and f.name=any(d.files)))))
  ));
$$;
revoke all on function app.ai_kb_files_valid(uuid,text[],uuid) from public,anon,authenticated;
grant execute on function app.ai_kb_files_valid(uuid,text[],uuid) to service_role;

-- ---------------------------------------------------------------------
-- 8. Ghi: tạo tài liệu / phiên bản mới / lưu trữ
-- ---------------------------------------------------------------------
create function public.ai_kb_document_create(
  p_code text,
  p_title text,
  p_category text,
  p_trust text default 'chua_xac_minh',
  p_permission text default null,
  p_branch uuid default null,
  p_content text default '',
  p_files text[] default '{}'
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_kb_require_edit();
  v_id     uuid;
  v_ver    int;
  v_previous uuid;
begin
  if p_code is null or p_code !~ '^[a-z0-9][a-z0-9_-]{1,59}$' then
    raise exception 'Mã tài liệu không hợp lệ (a-z, 0-9, gạch dưới/ngang)' using errcode = '22023';
  end if;
  if p_title is null or length(trim(p_title)) not between 3 and 240 then
    raise exception 'Tiêu đề tài liệu phải từ 3 đến 240 ký tự' using errcode = '22023';
  end if;
  if p_trust not in ('chinh_thuc', 'tham_khao', 'chua_xac_minh') then
    raise exception 'Mức độ tin cậy không hợp lệ' using errcode = '22023';
  end if;
  if not exists (select 1 from public.ai_kb_categories c where c.code = p_category) then
    raise exception 'Phân loại tài liệu không tồn tại' using errcode = '22023';
  end if;
  if p_permission is not null
     and not exists (select 1 from public.permissions x where x.code = p_permission) then
    raise exception 'Mã quyền đọc tài liệu không tồn tại' using errcode = '22023';
  end if;
  -- Không được đặt mức quyền đọc cao hơn quyền của chính mình
  if p_permission is not null
     and (not exists(select 1 from public.permissions where code=p_permission) or not (app.is_tenant_admin() or app.has_permission(p_permission))) then
    raise exception 'Bạn không có quyền % nên không thể đặt làm mức đọc tài liệu', p_permission
      using errcode = '42501';
  end if;
  if not app.ai_kb_files_valid(v_tenant, p_files) then
    raise exception 'Tệp không thuộc tài khoản tải lên hoặc không trong kho tri thức' using errcode='42501';
  end if;
  if p_branch is not null
     and not exists (select 1 from public.branches b
                      where b.tenant_id = v_tenant and b.id = p_branch) then
    raise exception 'Chi nhánh không thuộc nhà xe hiện tại' using errcode = 'P0002';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_tenant::text || ':' || p_code, 0));
  select coalesce(max(version), 0) + 1 into v_ver
    from public.ai_kb_documents where tenant_id = v_tenant and code = p_code;
  select id into v_previous from public.ai_kb_documents where tenant_id=v_tenant and code=p_code order by version desc limit 1;

  insert into public.ai_kb_documents
    (tenant_id, code, title, category_code, trust, permission_code, branch_id,
     version, replaces_id, status, files, content, created_by,
     -- Chỉ tài liệu do người có quyền tạo VÀ tự khai chính thức mới đánh dấu chính thức;
     -- người xác minh chính là người tạo ở bước này (ghi lại để truy vết).
     verified_by, verified_at)
  values
    (v_tenant, p_code, trim(p_title), p_category, p_trust, p_permission, p_branch,
     v_ver, v_previous, 'nhap', coalesce(p_files, '{}'), coalesce(p_content, ''), auth.uid(),
     case when p_trust = 'chinh_thuc' then auth.uid() end,
     case when p_trust = 'chinh_thuc' then now() end)
  returning id into v_id;

  insert into public.ai_kb_access_log (tenant_id, document_id, action, user_id)
  values (v_tenant, v_id, 'tao', auth.uid());

  insert into public.ai_activity_log (tenant_id, level, message, actor_id)
  values (v_tenant, 'info',
          format('Đã tạo tài liệu tri thức %s (v%s, %s)', trim(p_title), v_ver, p_trust),
          auth.uid());

  return jsonb_build_object('id', v_id, 'version', v_ver, 'status', 'nhap');
end;
$$;

create function public.ai_kb_document_update(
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

  insert into public.ai_kb_access_log (tenant_id, document_id, action, user_id)
  values (v_tenant, p_document, 'sua', auth.uid());
end;
$$;

create function public.ai_kb_document_archive(p_document uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_kb_require_edit();
  v_title  text;
begin
  update public.ai_kb_documents
     set status = 'luu_tru'
   where tenant_id = v_tenant and id = p_document and status <> 'luu_tru'
  returning title into v_title;
  if not found then
    raise exception 'Không tìm thấy tài liệu hoặc đã lưu trữ' using errcode = 'P0002';
  end if;

  insert into public.ai_kb_access_log (tenant_id, document_id, action, user_id)
  values (v_tenant, p_document, 'luu_tru', auth.uid());

  insert into public.ai_activity_log (tenant_id, level, message, actor_id)
  values (v_tenant, 'canh_bao',
          format('Đã lưu trữ tài liệu tri thức %s%s', v_title,
                 case when nullif(trim(coalesce(p_reason, '')), '') is null then ''
                      else ': ' || left(trim(p_reason), 300) end),
          auth.uid());
end;
$$;

-- Xuất bản: chuyển 'nhap' → 'hieu_luc' (chỉ tài liệu đã có nội dung)
create function public.ai_kb_document_publish(p_document uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_kb_require_edit();
  v_doc    public.ai_kb_documents;
begin
  select * into v_doc from public.ai_kb_documents d
   where d.tenant_id = v_tenant and d.id = p_document for update;
  if not found then
    raise exception 'Không tìm thấy tài liệu trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  if v_doc.status <> 'nhap' then
    raise exception 'Chỉ xuất bản được tài liệu đang ở trạng thái nháp' using errcode = '22023';
  end if;
  if length(trim(v_doc.content)) = 0
     and not exists (select 1 from public.ai_kb_chunks c
                      where c.tenant_id = v_tenant and c.document_id = p_document) then
    raise exception 'Tài liệu chưa có nội dung để xuất bản' using errcode = '22023';
  end if;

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

-- Ghi đoạn văn khi soạn tài liệu (người nhập, không phải AI tự sinh)
create function public.ai_kb_chunk_add(p_document uuid, p_seq int, p_heading text, p_body text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_kb_require_edit();
  v_status text;
  v_id     uuid;
  v_active boolean;
  v_seq int := coalesce(p_seq,0);
  v_old text;
begin
  select status into v_status from public.ai_kb_documents
   where tenant_id = v_tenant and id = p_document;
  if not found then
    raise exception 'Không tìm thấy tài liệu trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  if v_status = 'luu_tru' then
    raise exception 'Tài liệu đã lưu trữ' using errcode = '22023';
  end if;
  if p_body is null or length(trim(p_body)) not between 1 and 8000 then
    raise exception 'Nội dung đoạn phải từ 1 đến 8000 ký tự' using errcode = '22023';
  end if;

  perform 1 from public.ai_kb_documents d where d.tenant_id=v_tenant and d.id=p_document for update;
  select c.active,c.body into v_active,v_old from public.ai_kb_chunks c where c.tenant_id=v_tenant and c.document_id=p_document and c.seq=v_seq;
  if found and (not v_active or (v_old is distinct from trim(p_body) and exists(select 1 from public.ai_kb_citations x where x.tenant_id=v_tenant and x.document_id=p_document and x.chunk_id=(select id from public.ai_kb_chunks c where c.tenant_id=v_tenant and c.document_id=p_document and c.seq=v_seq)))) then
    update public.ai_kb_chunks set active=false where tenant_id=v_tenant and document_id=p_document and seq=v_seq;
    select coalesce(max(seq),-1)+1 into v_seq from public.ai_kb_chunks where tenant_id=v_tenant and document_id=p_document;
  end if;
  insert into public.ai_kb_chunks (tenant_id, document_id, seq, heading, body)
  values (v_tenant, p_document, v_seq, nullif(trim(coalesce(p_heading, '')), ''), trim(p_body))
  on conflict (tenant_id, document_id, seq) do update
    set heading = excluded.heading, body = excluded.body, active=true
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Trích dẫn nguồn: chỉ gắn được tài liệu mà người gọi đọc được
-- ---------------------------------------------------------------------
create function public.ai_kb_cite(p_task uuid, p_chunk uuid, p_quote text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
  v_doc    uuid;
  v_trust  text;
  v_body   text;
  v_status text;
  v_id     uuid;
begin
  if auth.uid() is null or v_tenant is null then
    raise exception 'Chưa đăng nhập' using errcode = '42501';
  end if;
  if not (app.is_tenant_admin() or app.has_permission('ai.kb.read')) then
    raise exception 'Không có quyền trích dẫn kho tri thức' using errcode = '42501';
  end if;
  if p_quote is null or length(trim(p_quote)) not between 1 and 2000 then
    raise exception 'Trích đoạn phải từ 1 đến 2000 ký tự' using errcode = '22023';
  end if;

  select c.document_id, d.trust, c.body, d.status
    into v_doc, v_trust, v_body, v_status
    from public.ai_kb_chunks c
    join public.ai_kb_documents d on d.tenant_id = c.tenant_id and d.id = c.document_id
   where c.tenant_id = v_tenant and c.id = p_chunk and c.active;
  if not found then
    raise exception 'Không tìm thấy đoạn tài liệu' using errcode = 'P0002';
  end if;
  if not app.ai_kb_can_read(v_tenant, (select permission_code from public.ai_kb_documents where id = v_doc and tenant_id = v_tenant),
                            (select branch_id from public.ai_kb_documents where id = v_doc and tenant_id = v_tenant)) then
    raise exception 'Bạn không có quyền đọc tài liệu này' using errcode = '42501';
  end if;
  if v_status <> 'hieu_luc' then
    raise exception 'Chỉ được trích dẫn tài liệu đang có hiệu lực' using errcode = '22023';
  end if;
  -- Citation phải là trích đoạn nguyên văn có trong chunk, không cho phép
  -- AI/người gọi tự tạo câu trích dẫn không tồn tại trong nguồn.
  if strpos(v_body, trim(p_quote)) = 0 then
    raise exception 'Trích dẫn phải khớp nguyên văn nội dung nguồn' using errcode = '22023';
  end if;
  if p_task is not null and not (app.is_tenant_admin() or (app.has_permission('ai.use') and app.has_permission('ai.task.assign'))) then
    raise exception 'Không có quyền gắn nguồn vào nhiệm vụ AI' using errcode = '42501';
  end if;
  if p_task is not null
     and not exists (select 1 from public.ai_tasks t where t.tenant_id = v_tenant and t.id = p_task) then
    raise exception 'Không tìm thấy nhiệm vụ trong nhà xe hiện tại' using errcode = 'P0002';
  end if;

  insert into public.ai_kb_citations (tenant_id, task_id, document_id, chunk_id, quote, trust)
  values (v_tenant, p_task, v_doc, p_chunk, left(trim(p_quote), 2000), v_trust)
  returning id into v_id;

  insert into public.ai_kb_access_log (tenant_id, document_id, chunk_id, action, user_id)
  values (v_tenant, v_doc, p_chunk, 'trich_dan', auth.uid());

  return v_id;
end;
$$;

revoke execute on function
  public.ai_kb_document_create(text, text, text, text, text, uuid, text, text[]),
  public.ai_kb_document_update(uuid, text, text, text[], text, text),
  public.ai_kb_document_archive(uuid, text),
  public.ai_kb_document_publish(uuid),
  public.ai_kb_chunk_add(uuid, int, text, text),
  public.ai_kb_cite(uuid, uuid, text)
from public, anon;

grant execute on function
  public.ai_kb_document_create(text, text, text, text, text, uuid, text, text[]),
  public.ai_kb_document_update(uuid, text, text, text[], text, text),
  public.ai_kb_document_archive(uuid, text),
  public.ai_kb_document_publish(uuid),
  public.ai_kb_chunk_add(uuid, int, text, text),
  public.ai_kb_cite(uuid, uuid, text)
to authenticated, service_role;

grant execute on function app.ai_kb_require_edit() to authenticated, service_role;

-- =====================================================================
-- HẾT PHASE 02.9 (schema + tìm kiếm + phân quyền + dẫn nguồn)
-- Tìm kiếm ngữ nghĩa (vector) CHƯA bật vì repository chưa có pgvector và
-- chưa có pipeline sinh embedding — ghi rõ là phần chưa hoàn thành,
-- không giả lập.
-- =====================================================================

-- Lưu quyền đọc theo tài liệu và tệp gốc mà không mở quyền thư mục khác.
create function public.ai_kb_document_scope(p_document uuid, p_permission text, p_branch uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_tenant uuid := app.ai_kb_require_edit(); v_doc public.ai_kb_documents;
begin
  select * into v_doc from public.ai_kb_documents d where d.tenant_id=v_tenant and d.id=p_document for update;
  if not found then raise exception 'Không tìm thấy tài liệu' using errcode='P0002'; end if;
  if v_doc.status='luu_tru' then raise exception 'Tài liệu đã lưu trữ' using errcode='22023'; end if;
  if p_permission is not null and (not exists(select 1 from public.permissions where code=p_permission) or not (app.is_tenant_admin() or app.has_permission(p_permission))) then
    raise exception 'Bạn không có quyền đặt mức đọc này' using errcode='42501'; end if;
  if p_branch is not null and not exists(select 1 from public.branches b where b.tenant_id=v_tenant and b.id=p_branch) then
    raise exception 'Chi nhánh không thuộc nhà xe' using errcode='P0002'; end if;
  update public.ai_kb_documents set permission_code=p_permission,branch_id=p_branch where tenant_id=v_tenant and id=p_document;
  insert into public.ai_kb_access_log(tenant_id,document_id,action,user_id) values(v_tenant,p_document,'sua',auth.uid());
end; $$;
revoke all on function public.ai_kb_document_scope(uuid,text,uuid) from public,anon;
grant execute on function public.ai_kb_document_scope(uuid,text,uuid) to authenticated;

-- Thay toàn bộ chỉ mục trong một giao dịch; lưu các đoạn cũ có trích dẫn để kiểm toán.
create function public.ai_kb_document_chunks_replace(p_document uuid,p_chunks jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare v_tenant uuid:=app.ai_kb_require_edit(); v_doc public.ai_kb_documents; v_seq int; v_n int:=0; v_item jsonb; v_body text;
begin
  select * into v_doc from public.ai_kb_documents d where d.tenant_id=v_tenant and d.id=p_document for update;
  if not found then raise exception 'Không tìm thấy tài liệu' using errcode='P0002'; end if;
  if v_doc.status='luu_tru' then raise exception 'Tài liệu đã lưu trữ' using errcode='22023'; end if;
  if jsonb_typeof(p_chunks) is distinct from 'array' or jsonb_array_length(p_chunks) not between 1 and 64 then
    raise exception 'Chỉ mục cần 1–64 đoạn' using errcode='22023'; end if;
  for v_item in select value from jsonb_array_elements(p_chunks) loop
    v_body:=trim(coalesce(v_item->>'body',''));
    if length(v_body) not between 1 and 8000 then raise exception 'Mỗi đoạn cần 1–8000 ký tự' using errcode='22023'; end if;
  end loop;
  select coalesce(max(seq),-1)+1 into v_seq from public.ai_kb_chunks where tenant_id=v_tenant and document_id=p_document;
  update public.ai_kb_chunks set active=false where tenant_id=v_tenant and document_id=p_document and active;
  for v_item in select value from jsonb_array_elements(p_chunks) loop
    insert into public.ai_kb_chunks(tenant_id,document_id,seq,heading,body)
    values(v_tenant,p_document,v_seq+v_n,left(coalesce(nullif(trim(v_item->>'heading'),''),v_doc.title),240),trim(v_item->>'body'));
    v_n:=v_n+1;
  end loop;
  return v_n;
end; $$;
revoke all on function public.ai_kb_document_chunks_replace(uuid,jsonb) from public,anon;
grant execute on function public.ai_kb_document_chunks_replace(uuid,jsonb) to authenticated;

-- Mở đúng thư mục ai_kb trong các policy đã gộp của main; không tạo policy thứ hai
-- cho cùng thao tác (99_bao_mat yêu cầu đúng một permissive policy/file_store/command).
do $$
declare
  v_select text; v_insert text; v_update_using text; v_update_check text; v_delete text;
  v_base text := $kb$tenant_id=app.current_tenant_id() and (storage.foldername(name))[2]='ai_kb'$kb$;
  v_owner text := $kb$(storage.foldername(name))[3]=auth.uid()::text and (app.is_tenant_admin() or app.has_permission('ai.kb.edit'))$kb$;
  v_read text := $kb$exists (select 1 from public.ai_kb_documents d where d.tenant_id=file_store.tenant_id and file_store.name=any(d.files) and app.ai_kb_can_read(d.tenant_id,d.permission_code,d.branch_id))$kb$;
  v_delete_kb text := $kb$not exists(select 1 from public.ai_kb_documents d where d.tenant_id=file_store.tenant_id and file_store.name=any(d.files))$kb$;
begin
  select pg_get_expr(polqual,polrelid) into v_select from pg_policy where polrelid='public.file_store'::regclass and polname='file_store_select';
  select pg_get_expr(polwithcheck,polrelid) into v_insert from pg_policy where polrelid='public.file_store'::regclass and polname='file_store_insert';
  select pg_get_expr(polqual,polrelid),pg_get_expr(polwithcheck,polrelid) into v_update_using,v_update_check from pg_policy where polrelid='public.file_store'::regclass and polname='file_store_update';
  select pg_get_expr(polqual,polrelid) into v_delete from pg_policy where polrelid='public.file_store'::regclass and polname='file_store_delete';
  if v_select is null or v_insert is null or v_update_using is null or v_update_check is null or v_delete is null then
    raise exception 'Thiếu policy file_store đã gộp của main' using errcode='P0002';
  end if;
  execute format('alter policy file_store_select on public.file_store using ((%s) or (%s and ((%s) or (%s))))',v_select,v_base,v_owner,v_read);
  execute format('alter policy file_store_insert on public.file_store with check ((%s) or (%s and (%s)))',v_insert,v_base,v_owner);
  execute format('alter policy file_store_update on public.file_store using ((%s) or (%s and (%s))) with check ((%s) or (%s and (%s)))',v_update_using,v_base,v_owner,v_update_check,v_base,v_owner);
  execute format('alter policy file_store_delete on public.file_store using ((%s) or (%s and (%s) and (%s)))',v_delete,v_base,v_owner,v_delete_kb);
end;
$$;

create function public.ai_kb_document_get(p_document uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_tenant uuid:=app.current_tenant_id(); v_doc public.ai_kb_documents;
begin
  if auth.uid() is null or v_tenant is null or not (app.is_tenant_admin() or app.has_permission('ai.kb.read')) then
    raise exception 'Không có quyền đọc kho tri thức' using errcode='42501'; end if;
  select * into v_doc from public.ai_kb_documents d where d.tenant_id=v_tenant and d.id=p_document;
  if not found then raise exception 'Không tìm thấy tài liệu' using errcode='P0002'; end if;
  if not app.ai_kb_can_read(v_tenant,v_doc.permission_code,v_doc.branch_id) then raise exception 'Bạn không có quyền đọc tài liệu này' using errcode='42501'; end if;
  insert into public.ai_kb_access_log(tenant_id,document_id,action,user_id) values(v_tenant,p_document,'doc',auth.uid());
  return to_jsonb(v_doc)-'tsv';
end; $$;
revoke all on function public.ai_kb_document_get(uuid) from public,anon;
grant execute on function public.ai_kb_document_get(uuid) to authenticated;
