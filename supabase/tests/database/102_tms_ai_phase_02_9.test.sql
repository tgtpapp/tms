-- =====================================================================
-- TMS AI – PHASE 02.9 behavior tests (pgTAP)
-- Kho tri thức: phân quyền tài liệu, tìm kiếm có kiểm quyền, dẫn nguồn,
-- cập nhật/lưu trữ, cách ly nhà xe, nhật ký bất biến.
-- Hai nhà xe thật, không mock.
-- =====================================================================
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p29@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'owner-a29@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'seller-a29@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'owner-b29@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo hệ thống');
select lives_ok($$ select public.create_tenant('p29-a', 'Nhà xe A 02.9') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('p29-b', 'Nhà xe B 02.9') $$, 'Tạo nhà xe B');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'p29-a'), '0900002901', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'p29-b'), '0900002902', 'Chủ B', 'owner') $$, 'Chủ B');
-- Người bán vé: có ai.use + ticket.sell, KHÔNG có audit.read / report.view
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select id from public.tenants where code = 'p29-a'), '0900002903', 'Bán vé A', 'seller') $$, 'Bán vé A');

-- ------------------------------------------------------------------ 1. Cấu trúc & mặc định từ chối
select has_table('public', 'ai_kb_documents', 'Bảng tài liệu tri thức tồn tại');
select has_table('public', 'ai_kb_chunks', 'Bảng đoạn văn tồn tại');
select has_table('public', 'ai_kb_citations', 'Bảng dẫn nguồn tồn tại');
select has_table('public', 'ai_kb_access_log', 'Bảng nhật ký truy cập tồn tại');
select is((select relrowsecurity from pg_class where oid = 'public.ai_kb_documents'::regclass), true, 'RLS bật trên tài liệu');
select is((select relrowsecurity from pg_class where oid = 'public.ai_kb_chunks'::regclass), true, 'RLS bật trên đoạn văn');
select ok(not has_table_privilege('authenticated', 'public.ai_kb_documents', 'INSERT')
      and not has_table_privilege('authenticated', 'public.ai_kb_documents', 'UPDATE')
      and not has_table_privilege('authenticated', 'public.ai_kb_chunks', 'INSERT')
      and not has_table_privilege('authenticated', 'public.ai_kb_citations', 'INSERT'),
  'Trình duyệt không ghi trực tiếp được kho tri thức');
select ok(not has_table_privilege('anon', 'public.ai_kb_documents', 'SELECT'),
  'anon không đọc được tài liệu tri thức');
select ok(not has_function_privilege('anon', 'public.ai_kb_search(text,int)', 'EXECUTE'),
  'anon không gọi được tìm kiếm tri thức');
select is(
  (select array(select rp.permission_code from public.role_permissions rp
                 join public.roles r on r.tenant_id = rp.tenant_id and r.id = rp.role_id
                where rp.permission_code = 'ai.kb.edit' and r.code not in ('owner','admin'))),
  '{}'::text[], 'ai.kb.edit chỉ cấp cho owner/admin');
select cmp_ok((select count(*)::int from public.ai_kb_categories), '>=', 8, 'Có danh mục phân loại tài liệu');
select ok((select allowed_mime_types @> array['image/jpeg','image/png','image/webp','application/pdf','text/plain','text/markdown','application/vnd.openxmlformats-officedocument.wordprocessingml.document']::text[] from storage.buckets where id='giay-to'), 'Kho tệp giữ MIME cũ và hỗ trợ TXT/Markdown/DOCX cho tri thức');
select is((select count(*)::int from public.ai_kb_documents), 0::int,
  'Migration KHÔNG tạo tài liệu mẫu (không dữ liệu doanh nghiệp giả)');

-- ------------------------------------------------------------------ 2. Chủ A tạo tài liệu
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select lives_ok(
  $$ select public.ai_kb_document_create('quy-trinh-xep-xe', 'Quy trình xếp xe và phân công lái',
       'quy_trinh_dieu_hanh', 'chinh_thuc', null, null,
       'Xếp xe theo sức chứa và tuyến. Không xếp lái quá 10 giờ trong 24 giờ.') $$,
  'Chủ A tạo được tài liệu chính thức');
select is((select status from public.ai_kb_documents where code = 'quy-trinh-xep-xe'), 'nhap',
  'Tài liệu mới ở trạng thái nháp, chưa hiệu lực');
select isnt((select verified_by from public.ai_kb_documents where code = 'quy-trinh-xep-xe'), null,
  'Tài liệu chính thức ghi lại người xác minh');
select isnt((select verified_at from public.ai_kb_documents where code = 'quy-trinh-xep-xe'), null,
  'Tài liệu chính thức ghi lại thời điểm xác minh');

-- Tài liệu tham khảo, không cần xác minh
select lives_ok(
  $$ select public.ai_kb_document_create('huong-dan-tms-ve', 'Hướng dẫn bán vé trên TMS',
       'huong_dan_tms', 'tham_khao', null, null, 'Bấm Bán vé, chọn chuyến, chọn ghế, thu tiền.') $$,
  'Tạo được tài liệu tham khảo');

-- Tài liệu chỉ người có report.view mới đọc được
select lives_ok(
  $$ select public.ai_kb_document_create('bao-cao-doanh-thu', 'Cách đọc báo cáo doanh thu',
       'tai_lieu_nghiep_vu', 'chinh_thuc', 'report.view', null,
       'Báo cáo doanh thu lấy từ sổ cái, không tính vé giữ chỗ.') $$,
  'Tạo tài liệu giới hạn quyền đọc');

-- Tài liệu rỗng để kiểm tra quy tắc không cho xuất bản khi chưa có nội dung
select lives_ok(
  $q$ select public.ai_kb_document_create('tai-lieu-rong', 'Tài liệu chưa có nội dung',
       'quy_dinh_noi_bo', 'tham_khao', null, null, '') $q$,
  'Tạo được tài liệu nháp rỗng để kiểm tra xuất bản');

-- Mã trùng → phiên bản 2
select is(
  (select version from public.ai_kb_documents where code = 'huong-dan-tms-ve' order by version desc limit 1),
  1::int, 'Phiên bản đầu là 1');

-- Từ chối dữ liệu sai
select throws_ok(
  $$ select public.ai_kb_document_create('Sai Mã', 'Tiêu đề hợp lệ', 'quy_dinh_noi_bo') $$,
  '22023', null, 'Mã tài liệu sai định dạng bị từ chối');
select throws_ok(
  $$ select public.ai_kb_document_create('ok-ma', 'ab', 'quy_dinh_noi_bo') $$,
  '22023', null, 'Tiêu đề quá ngắn bị từ chối');
select throws_ok(
  $$ select public.ai_kb_document_create('ok-ma2', 'Tiêu đề hợp lệ', 'khong_co_phan_loai') $$,
  '22023', null, 'Phân loại không tồn tại bị từ chối');
select throws_ok(
  $$ select public.ai_kb_document_create('ok-ma3', 'Tiêu đề hợp lệ', 'quy_dinh_noi_bo', 'khong_hop_le') $$,
  '22023', null, 'Mức tin cậy không hợp lệ bị từ chối');
select throws_ok(
  $$ select public.ai_kb_document_create('ok-ma4', 'Tiêu đề hợp lệ', 'quy_dinh_noi_bo', 'tham_khao', 'quyen.khong.ton.tai') $$,
  '22023', null, 'Mã quyền đọc không tồn tại bị từ chối');

-- ------------------------------------------------------------------ 3. Bán vé KHÔNG đặt được mức đọc vượt quyền mình
reset role;
set local role authenticated;   -- reset role đưa về superuser ⇒ phải vào lại vai để RLS có hiệu lực
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select throws_ok(
  $$ select public.ai_kb_document_create('tai-lieu-seller', 'Tài liệu của người bán vé',
       'tai_lieu_nghiep_vu', 'tham_khao') $$,
  '42501', null, 'Người không có ai.kb.edit KHÔNG soạn được tài liệu tri thức');

-- ------------------------------------------------------------------ 4. Đoạn văn + xuất bản
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(
  $$ select public.ai_kb_chunk_add((select id from public.ai_kb_documents where code = 'quy-trinh-xep-xe'),
       0, 'Nguyên tắc xếp xe', 'Xếp xe theo sức chứa và tuyến, ưu tiên chuyến sớm.') $$,
  'Thêm được đoạn văn vào tài liệu');
select lives_ok(
  $$ select public.ai_kb_chunk_add((select id from public.ai_kb_documents where code = 'quy-trinh-xep-xe'),
       1, 'Giới hạn giờ lái', 'Không xếp lái quá 10 giờ trong 24 giờ liên tục.') $$,
  'Thêm được đoạn văn thứ hai');

-- Tài liệu 'tai-lieu-rong' đã tạo ở mục 2 (content rỗng, chưa có đoạn văn)
select throws_ok(
  $$ select public.ai_kb_document_publish((select id from public.ai_kb_documents where code = 'tai-lieu-rong')) $$,
  '22023', null, 'Không xuất bản được tài liệu chưa có nội dung');

select lives_ok(
  $$ select public.ai_kb_document_publish((select id from public.ai_kb_documents where code = 'quy-trinh-xep-xe')) $$,
  'Chủ A xuất bản được tài liệu đã có nội dung');
select is((select status from public.ai_kb_documents where code = 'quy-trinh-xep-xe'), 'hieu_luc',
  'Tài liệu chuyển sang hiệu lực');

-- Xuất bản tài liệu có content nhưng không có chunk
select lives_ok(
  $$ select public.ai_kb_document_publish((select id from public.ai_kb_documents where code = 'huong-dan-tms-ve')) $$,
  'Xuất bản được tài liệu có nội dung dạng văn bản; máy chủ tự lập chỉ mục');
select is((select count(*)::int from public.ai_kb_chunks c join public.ai_kb_documents d on d.id=c.document_id where d.code='huong-dan-tms-ve' and c.active),1,'Nội dung không có đoạn được tự lập chỉ mục khi xuất bản');
select is((select count(*)::int from public.ai_kb_chunks c join public.ai_kb_documents d on d.id=c.document_id where d.code='quy-trinh-xep-xe' and c.active),2,'Xuất bản giữ nguyên hai đoạn do người soạn cung cấp');
select ok(exists(select 1 from jsonb_array_elements(public.ai_kb_search('thu tien')) x where x->>'document_code'='huong-dan-tms-ve' and x->>'body' like '%thu tiền%'),'Tài liệu chỉ có content được tìm và trả đúng đoạn nguồn');

-- ------------------------------------------------------------------ 5. Tìm kiếm
select cmp_ok(
  jsonb_array_length(public.ai_kb_search('xếp xe')), '>', 0,
  'Tìm kiếm trả về kết quả với từ khoá có thật');
select is(
  jsonb_array_length(public.ai_kb_search('zzz_khong_ton_tai_zzz')), 0,
  'Từ khoá không khớp trả về rỗng, không bịa kết quả');
-- Người dùng gõ không dấu vẫn phải tìm được tài liệu có dấu
select cmp_ok(
  jsonb_array_length(public.ai_kb_search('xep xe')), '>', 0,
  'Tìm kiếm không dấu vẫn khớp tài liệu có dấu (bỏ dấu hai phía)');
select throws_ok($$ select public.ai_kb_search('   ') $$, '22023', null,
  'Từ khoá rỗng bị từ chối');
select cmp_ok(
  jsonb_array_length(public.ai_kb_search('xếp xe', 1)), '<=', 1,
  'Tham số giới hạn số kết quả có tác dụng');

-- Kết quả phải kèm nguồn + mức tin cậy (yêu cầu 02.9.6 / 02.9.7)
select isnt(
  (select x->>'document_id' from jsonb_array_elements(public.ai_kb_search('xếp xe')) x limit 1), null,
  'Kết quả tìm kiếm có document_id (dẫn nguồn)');
select isnt(
  (select x->>'trust' from jsonb_array_elements(public.ai_kb_search('xếp xe')) x limit 1), null,
  'Kết quả tìm kiếm có mức độ tin cậy');
select isnt(
  (select x->>'title' from jsonb_array_elements(public.ai_kb_search('xếp xe')) x limit 1), null,
  'Kết quả tìm kiếm có tiêu đề tài liệu');

-- ------------------------------------------------------------------ 6. Phân quyền đọc: tài liệu report.view
-- Người bán vé tìm "doanh thu": tài liệu report.view chưa xuất bản nên không lộ;
-- kiểm tra trực tiếp tầng bảng cũng không thấy.
reset role;
set local role authenticated;   -- reset role đưa về superuser ⇒ phải vào lại vai để RLS có hiệu lực
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select is(
  (select count(*)::int from public.ai_kb_documents where code = 'bao-cao-doanh-thu'), 0::int,
  'Người bán vé KHÔNG đọc được tài liệu yêu cầu report.view (RLS)');
select is(
  (select count(*)::int from public.ai_kb_documents where code = 'quy-trinh-xep-xe'), 1::int,
  'Người bán vé đọc được tài liệu không giới hạn quyền');
-- Quyền đọc tri thức phải là mã RIÊNG, không dùng chung ai.use (quyền đó gắn với
-- cấu hình trợ lý AI; dùng chung sẽ mở nhầm bảng khác cho lái xe/bán vé)
select ok(
  exists (select 1 from public.role_permissions rp join public.roles r
            on r.id = rp.role_id and r.tenant_id = rp.tenant_id
           where r.code = 'seller' and rp.permission_code = 'ai.kb.read'),
  'Người bán vé có ai.kb.read (đọc tri thức)');
select ok(
  not exists (select 1 from public.role_permissions rp join public.roles r
                on r.id = rp.role_id and r.tenant_id = rp.tenant_id
               where r.code = 'seller' and rp.permission_code in ('ai.kb.edit','ai.use')),
  'Người bán vé KHÔNG có ai.kb.edit, và KHÔNG được cấp ai.use qua đường tri thức');

-- Chủ A thấy tài liệu report.view
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(
  (select count(*)::int from public.ai_kb_documents where code = 'bao-cao-doanh-thu'), 1::int,
  'Chủ A (có report.view) đọc được tài liệu giới hạn quyền');

-- ------------------------------------------------------------------ 7. Dẫn nguồn
select lives_ok(
  $$ select public.ai_kb_cite(null,
       (select c.id from public.ai_kb_chunks c
          join public.ai_kb_documents d on d.tenant_id = c.tenant_id and d.id = c.document_id
         where d.code = 'quy-trinh-xep-xe' and c.seq = 1),
       'Không xếp lái quá 10 giờ trong 24 giờ liên tục.') $$,
  'Chủ A ghi được trích dẫn nguồn');
select is(
  (select trust from public.ai_kb_citations limit 1), 'chinh_thuc',
  'Trích dẫn ghi lại đúng mức tin cậy của tài liệu nguồn');
select is(
  (select quote from public.ai_kb_citations limit 1),
  'Không xếp lái quá 10 giờ trong 24 giờ liên tục.',
  'Trích dẫn lưu NGUYÊN VĂN đoạn được dẫn (không cắt, không viết lại)');

select throws_ok(
  format('select public.ai_kb_cite(null, %L::uuid, %L)',
         (select c.id from public.ai_kb_chunks c limit 1), '   '),
  '22023', null, 'Trích dẫn rỗng bị từ chối');
select throws_ok(
  format('select public.ai_kb_cite(null, %L::uuid, %L)',
         (select c.id from public.ai_kb_chunks c
           join public.ai_kb_documents d on d.tenant_id = c.tenant_id and d.id = c.document_id
          where d.code = 'quy-trinh-xep-xe' and c.seq = 1),
         'Câu này không hề có trong tài liệu nguồn.'),
  '22023', null, 'Không chấp nhận trích dẫn bịa không có trong chunk nguồn');

-- Người bán vé không trích dẫn được tài liệu giới hạn quyền
reset role;
set local role authenticated;   -- reset role đưa về superuser ⇒ phải vào lại vai để RLS có hiệu lực
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select ok(
  app.ai_kb_can_read((select tenant_id from public.ai_kb_documents where code = 'bao-cao-doanh-thu'),
                     'report.view', null) = false,
  'Người bán vé KHÔNG đọc được tài liệu yêu cầu report.view (kiểm ở tầng hàm quyền)');
select throws_ok(
  $$ select public.ai_kb_cite('00000000-0000-0000-0000-000000000099',
       (select c.id from public.ai_kb_chunks c join public.ai_kb_documents d on d.id=c.document_id
        where d.code='quy-trinh-xep-xe' and c.seq=1), 'Không xếp lái quá 10 giờ trong 24 giờ liên tục.') $$,
  '42501', null, 'Người chỉ đọc không gắn nguồn vào nhiệm vụ AI của người khác');

-- ------------------------------------------------------------------ 8. Cập nhật, phiên bản, lưu trữ
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(
  $$ select public.ai_kb_document_update((select id from public.ai_kb_documents where code = 'quy-trinh-xep-xe'),
       'Quy trình xếp xe và phân công lái (sửa)', null, null) $$,
  'Chủ A sửa được tiêu đề tài liệu đang hiệu lực');
select is(
  (select title from public.ai_kb_documents where code = 'quy-trinh-xep-xe'),
  'Quy trình xếp xe và phân công lái (sửa)', 'Tiêu đề đã cập nhật');

-- Phiên bản mới cùng mã: xuất bản sẽ đẩy bản cũ sang lưu trữ
reset role;
select lives_ok(
  $$ select public.ai_kb_document_create('quy-trinh-xep-xe', 'Quy trình xếp xe (ban 2)',
       'quy_trinh_dieu_hanh', 'chinh_thuc', null, null, 'Nội dung ban 2.') $$,
  'Tạo được phiên bản 2 của cùng mã tài liệu');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(
  (select version from public.ai_kb_documents where code = 'quy-trinh-xep-xe' order by version desc limit 1),
  2::int, 'Phiên bản tự tăng lên 2');
select lives_ok(
  $$ select public.ai_kb_document_publish((select id from public.ai_kb_documents
       where code = 'quy-trinh-xep-xe' order by version desc limit 1)) $$,
  'Xuất bản được phiên bản 2');
select is(
  (select count(*)::int from public.ai_kb_documents
    where code = 'quy-trinh-xep-xe' and status = 'luu_tru'), 1::int,
  'Phiên bản cũ tự chuyển sang lưu trữ');
select is(
  (select count(*)::int from public.ai_kb_documents
    where code = 'quy-trinh-xep-xe' and status = 'hieu_luc'), 1::int,
  'Chỉ còn đúng một phiên bản hiệu lực');

-- Lưu trữ thủ công
select lives_ok(
  $$ select public.ai_kb_document_archive((select id from public.ai_kb_documents where code = 'huong-dan-tms-ve'), 'Đã có bản mới') $$,
  'Chủ A lưu trữ được tài liệu');
select is(
  (select status from public.ai_kb_documents where code = 'huong-dan-tms-ve'), 'luu_tru',
  'Tài liệu đã chuyển sang lưu trữ');
select throws_ok(
  $$ select public.ai_kb_document_update((select id from public.ai_kb_documents where code = 'huong-dan-tms-ve'), 'Sửa sau lưu trữ') $$,
  '22023', null, 'Không sửa được tài liệu đã lưu trữ (phải tạo phiên bản mới)');
select throws_ok(
  $$ select public.ai_kb_document_archive((select id from public.ai_kb_documents where code = 'huong-dan-tms-ve'), 'Lưu trữ lại') $$,
  'P0002', null, 'Lưu trữ hai lần bị từ chối');

-- ------------------------------------------------------------------ 9. Cách ly chéo nhà xe
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.ai_kb_documents), 0::int,
  'Chủ B KHÔNG thấy tài liệu của nhà xe A');
select is((select count(*)::int from public.ai_kb_chunks), 0::int,
  'Chủ B KHÔNG thấy đoạn văn của nhà xe A');
select is((select count(*)::int from public.ai_kb_citations), 0::int,
  'Chủ B KHÔNG thấy trích dẫn của nhà xe A');
select is(jsonb_array_length(public.ai_kb_search('xếp xe')), 0,
  'Tìm kiếm của Chủ B KHÔNG trả kết quả của nhà xe A');

reset role;
select set_config('t29.doc_a', (select id::text from public.ai_kb_documents
  where tenant_id = (select id from public.tenants where code = 'p29-a') order by created_at limit 1), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select throws_ok(
  format($$ select public.ai_kb_document_archive(%L::uuid, 'Lưu trữ chéo nhà xe') $$, current_setting('t29.doc_a')),
  'P0002', null, 'Chủ B KHÔNG lưu trữ được tài liệu của nhà xe A');
select throws_ok(
  format($$ select public.ai_kb_document_update(%L::uuid, 'Sửa chéo nhà xe') $$, current_setting('t29.doc_a')),
  'P0002', null, 'Chủ B KHÔNG sửa được tài liệu của nhà xe A');
select throws_ok(
  format($$ select public.ai_kb_document_publish(%L::uuid) $$, current_setting('t29.doc_a')),
  'P0002', null, 'Chủ B KHÔNG xuất bản được tài liệu của nhà xe A');

-- ------------------------------------------------------------------ 10. Nhật ký truy cập
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select cmp_ok((select count(*)::int from public.ai_kb_access_log where action = 'tim_kiem'), '>', 0,
  'Nhật ký ghi lại lần tìm kiếm');
select cmp_ok((select count(*)::int from public.ai_kb_access_log where action = 'trich_dan'), '>', 0,
  'Nhật ký ghi lại lần trích dẫn');
select cmp_ok((select count(*)::int from public.ai_kb_access_log where action = 'tao'), '>', 0,
  'Nhật ký ghi lại lần tạo tài liệu');

select throws_ok($$ update public.ai_kb_access_log set action = 'sua' $$, '42501', null,
  'Trình duyệt không sửa được nhật ký');
select throws_ok($$ delete from public.ai_kb_access_log $$, '42501', null,
  'Trình duyệt không xoá được nhật ký');

set local role service_role;
select throws_ok($$ update public.ai_kb_access_log set action = 'sua' $$, '42501', null,
  'Trigger chặn sửa nhật ký kể cả với service_role');

-- ------------------------------------------------------------------ 11. Ghi trực tiếp
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok(
  $$ insert into public.ai_kb_documents (code, title, category_code) values ('lac', 'Lạc', 'quy_dinh_noi_bo') $$,
  '42501', null, 'Trình duyệt không chèn trực tiếp được tài liệu');
select throws_ok(
  $$ insert into public.ai_kb_chunks (tenant_id, document_id, seq, body)
     values (app.current_tenant_id(), gen_random_uuid(), 0, 'x') $$,
  '42501', null, 'Trình duyệt không chèn trực tiếp được đoạn văn');

-- ------------------------------------------------------------------ 12. Phiên bản, tệp gốc, scope và lịch sử đoạn có trích dẫn
select is((select replaces_id from public.ai_kb_documents where code='quy-trinh-xep-xe' and version=2),
  (select id from public.ai_kb_documents where code='quy-trinh-xep-xe' and version=1),
  'Phiên bản mới giữ liên kết tới phiên bản trước');
select lives_ok($$ select public.ai_kb_document_chunks_replace((select id from public.ai_kb_documents where code='quy-trinh-xep-xe' and version=2), '[{"heading":"Mới","body":"Nội dung mới cho chỉ mục"}]') $$,
  'Thay toàn bộ chỉ mục bằng RPC');
select lives_ok($$ select public.ai_kb_document_chunks_replace((select id from public.ai_kb_documents where code='quy-trinh-xep-xe' and version=2), '[{"heading":"Mới","body":"Nội dung mới lần hai"}]') $$,
  'Có thể thay chỉ mục nhiều lần, giữ lịch sử');
select is((select count(*)::int from public.ai_kb_chunks c join public.ai_kb_documents d on d.id=c.document_id where d.code='quy-trinh-xep-xe' and d.version=2 and c.active), 1,
  'Chỉ một đoạn mới đang hoạt động sau thay toàn bộ');
select is((select count(*)::int from public.ai_kb_chunks c join public.ai_kb_documents d on d.id=c.document_id where d.code='quy-trinh-xep-xe' and d.version=2 and not c.active), 2,
  'Đoạn tự lập và đoạn cũ do người soạn được giữ để kiểm toán');
select lives_ok($$ select public.ai_kb_document_chunks_replace((select id from public.ai_kb_documents where code='quy-trinh-xep-xe' and version=2), '[{"heading":"Mới","body":"Nội dung mới lần hai"}]') $$,'Lặp chỉ mục giống hệt không lỗi');
select is((select count(*)::int from public.ai_kb_chunks c join public.ai_kb_documents d on d.id=c.document_id where d.code='quy-trinh-xep-xe' and d.version=2 and not c.active),2,'Lặp chỉ mục giống hệt không tạo lịch sử rỗng');
select lives_ok($$ select public.ai_kb_document_get((select id from public.ai_kb_documents where code='quy-trinh-xep-xe' and version=2)) $$,
  'Đọc tài liệu qua RPC có kiểm quyền');
select cmp_ok((select count(*)::int from public.ai_kb_access_log where action='doc'), '>', 0,
  'Nhật ký ghi lại lần đọc tài liệu');
select lives_ok($$ select public.ai_kb_document_scope((select id from public.ai_kb_documents where code='quy-trinh-xep-xe' and version=2), 'report.view', null) $$,
  'Đặt quyền đọc bổ sung cho tài liệu');
select lives_ok($$ select public.ai_kb_document_scope((select id from public.ai_kb_documents where code='quy-trinh-xep-xe' and version=2), null, null) $$,
  'Có thể bỏ quyền đọc bổ sung');
select throws_ok($$ select public.ai_kb_document_create('tep-sai', 'Tệp sai nhà xe', 'quy_dinh_noi_bo', 'tham_khao', null, null, 'Nội dung', ARRAY['00000000-0000-0000-0000-000000000099/ai_kb/x/file.txt']) $$,
  '42501', null, 'Không gắn tệp ngoài nhà xe hiện tại');
select throws_ok($$ select public.ai_kb_document_create('tep-dung', 'Tệp đúng nhà xe', 'quy_dinh_noi_bo', 'tham_khao', null, null, 'Nội dung', ARRAY[app.current_tenant_id()::text || '/ai_kb/' || auth.uid()::text || '/valid.txt']) $$,
  '42501', null, 'Không tự tạo tệp giả nếu chưa có file_store');
select lives_ok($$ insert into public.file_store (name, mime) values (app.current_tenant_id()::text || '/ai_kb/' || auth.uid()::text || '/valid.txt', 'text/plain') $$,
  'Chủ tải được tệp vào thư mục tri thức của chính mình');
select lives_ok($$ select public.ai_kb_document_create('tep-dung', 'Tệp đúng nhà xe', 'quy_dinh_noi_bo', 'tham_khao', null, null, 'Nội dung', ARRAY[app.current_tenant_id()::text || '/ai_kb/' || auth.uid()::text || '/valid.txt']) $$,
  'Gắn được tệp thật do chính tài khoản tải lên');

-- Atomic save, rollback and content refresh.
select throws_ok($$ select public.ai_kb_document_save(p_code=>'atomic-fail',p_title=>'Atomic rollback',p_category=>'quy_dinh_noi_bo',p_content=>'original',p_chunks=>'[]') $$,'22023',null,'Invalid chunks roll back document creation');
select is((select count(*)::int from public.ai_kb_documents where code='atomic-fail'),0,'No half-created document remains after failed atomic save');
select set_config('t29.atomic',(public.ai_kb_document_save(p_code=>'atomic-index',p_title=>'Atomic index',p_category=>'quy_dinh_noi_bo',p_content=>'alphaold')->>'id'),true);
select is((select count(*)::int from public.ai_kb_chunks where document_id=current_setting('t29.atomic')::uuid and active),1,'Atomic save creates the default index');
select lives_ok(format($$ select public.ai_kb_document_publish(%L::uuid) $$,current_setting('t29.atomic')),'Atomic document can be published');
select throws_ok(format($$ select public.ai_kb_document_save(p_document=>%L::uuid,p_title=>'Must rollback',p_content=>'changed',p_chunks=>'[{"body":""}]') $$,current_setting('t29.atomic')),'22023',null,'Invalid update chunks roll back title and content');
select is((select content from public.ai_kb_documents where id=current_setting('t29.atomic')::uuid),'alphaold','Failed atomic update preserves old content');
select is((select title from public.ai_kb_documents where id=current_setting('t29.atomic')::uuid),'Atomic index','Failed atomic update preserves old title');
select lives_ok(format($$ select public.ai_kb_document_update(%L::uuid,p_content=>'betanew') $$,current_setting('t29.atomic')),'Direct content update refreshes published search index');
select is(jsonb_array_length(public.ai_kb_search('alphaold')),0,'Old content disappears from published search');
select ok(exists(select 1 from jsonb_array_elements(public.ai_kb_search('betanew')) x where x->>'document_id'=current_setting('t29.atomic')),'New content is searchable after direct update');
select throws_ok(format($$ select public.ai_kb_document_update(%L::uuid,p_content=>'') $$,current_setting('t29.atomic')),'22023',null,'Published content-only document cannot be cleared without an explicit index');
select is((select content from public.ai_kb_documents where id=current_setting('t29.atomic')::uuid),'betanew','Rejected clear preserves published content');
select set_config('t29.curated',(public.ai_kb_document_create('curated-index','Curated index','quy_dinh_noi_bo','tham_khao',null,null,'originalsource')->>'id'),true);
select lives_ok(format($$ select public.ai_kb_document_chunks_replace(%L::uuid,'[{"heading":"Manual","body":"curatedexcerpt"}]') $$,current_setting('t29.curated')),'Explicit index can be authored independently of content');
select lives_ok(format($$ select public.ai_kb_document_update(%L::uuid,p_content=>'changedsource') $$,current_setting('t29.curated')),'Content edit keeps explicit index authoritative');
select is((select body from public.ai_kb_chunks where document_id=current_setting('t29.curated')::uuid and active),'curatedexcerpt','Explicit index is not overwritten by content edit');
select lives_ok(format($$ select public.ai_kb_document_publish(%L::uuid) $$,current_setting('t29.curated')),'Explicit index can publish without matching content');
select lives_ok(format($$ select public.ai_kb_document_update(%L::uuid,p_content=>'') $$,current_setting('t29.curated')),'Published explicit index survives clearing content');
select ok(exists(select 1 from jsonb_array_elements(public.ai_kb_search('curatedexcerpt')) x where x->>'document_id'=current_setting('t29.curated')),'Explicit index remains searchable after clearing content');
select set_config('t29.clear_draft',(public.ai_kb_document_save(p_code=>'clear-draft',p_title=>'Clear draft',p_category=>'quy_dinh_noi_bo',p_content=>'staledraft')->>'id'),true);
select lives_ok(format($$ select public.ai_kb_document_update(%L::uuid,p_content=>'') $$,current_setting('t29.clear_draft')),'Draft content can be cleared');
select is((select count(*)::int from public.ai_kb_chunks where document_id=current_setting('t29.clear_draft')::uuid and active),0,'Clearing draft content deactivates stale auto index');
select throws_ok(format($$ select public.ai_kb_document_publish(%L::uuid) $$,current_setting('t29.clear_draft')),'22023',null,'Cleared draft cannot publish stale auto index');
select set_config('t29.split',(public.ai_kb_document_create('split-equivalent','Split equivalent','quy_dinh_noi_bo','tham_khao',null,null,'alpha beta gamma')->>'id'),true);
select lives_ok(format($$ select public.ai_kb_document_chunks_replace(%L::uuid,'[{"heading":"Split equivalent","body":"alpha beta"},{"heading":"Split equivalent","body":"gamma"}]') $$,current_setting('t29.split')),'Equivalent index can use different chunk boundaries');
select lives_ok(format($$ select public.ai_kb_document_update(%L::uuid,p_content=>'deltanew') $$,current_setting('t29.split')),'Content refresh recognizes equivalent chunks with different boundaries');
select is((select count(*)::int from public.ai_kb_chunks where document_id=current_setting('t29.split')::uuid and active and body='deltanew'),1,'Equivalent index refreshes instead of retaining stale content');
select set_config('t29.long',(public.ai_kb_document_save(p_code=>'atomic-long',p_title=>'Atomic long',p_category=>'quy_dinh_noi_bo',p_content=>repeat('a',7600)||E'\n\n'||repeat('b',7600))->>'id'),true);
select is((select count(*)::int from public.ai_kb_chunks where document_id=current_setting('t29.long')::uuid and active),3,'Server splits long content without losing the tail');
select ok(not exists(select 1 from public.ai_kb_chunks where document_id=current_setting('t29.long')::uuid and length(body)>7500),'Server chunks respect the 7500-character target');
select ok(not has_function_privilege('anon','public.ai_kb_document_save(uuid,text,text,text,text,text,uuid,text,text[],jsonb,boolean)','EXECUTE') and not has_function_privilege('service_role','public.ai_kb_document_save(uuid,text,text,text,text,text,uuid,text,text[],jsonb,boolean)','EXECUTE'),'Atomic save is restricted to authenticated editors');
select lives_ok(format($$ select public.ai_kb_document_save(p_document=>%L::uuid,p_permission=>'report.view') $$,current_setting('t29.atomic')),'Atomic save can set a permission without clearing an omitted branch');
select lives_ok(format($$ select public.ai_kb_document_save(p_document=>%L::uuid,p_title=>'Scoped title') $$,current_setting('t29.atomic')),'Omitted scope is preserved on subsequent atomic save');
select is((select permission_code from public.ai_kb_documents where id=current_setting('t29.atomic')::uuid),'report.view','Partial atomic save preserves existing permission');
select is((select heading from public.ai_kb_chunks where document_id=current_setting('t29.atomic')::uuid and active limit 1),'Scoped title','Title-only update refreshes default chunk heading');
select lives_ok(format($$ select public.ai_kb_document_save(p_document=>%L::uuid,p_scope_set=>true) $$,current_setting('t29.atomic')),'Explicit scope update can clear an existing permission');
select is((select permission_code from public.ai_kb_documents where id=current_setting('t29.atomic')::uuid),null::text,'Explicit scope clear does not leave old permission');
select * from finish();
rollback;
