-- AI Marketing: schema sự kiện theo địa bàn tuyến, nhật ký chống chạy lặp và liên kết bài Fanpage.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select has_table('public', 'marketing_events', 'Có bảng sự kiện marketing');
select has_table('public', 'marketing_event_runs', 'Có bảng nhật ký nghiên cứu sự kiện');
select has_column('public', 'marketing_events', 'source_url', 'Lưu URL nguồn xác minh');
select has_column('public', 'marketing_events', 'route_ids', 'Lưu tuyến liên quan');
select has_column('public', 'marketing_events', 'research_due_on', 'Lưu ngày cần nghiên cứu');
select has_column('public', 'marketing_events', 'demand_analysis', 'Lưu phân tích cơ hội');
select has_column('public', 'marketing_events', 'plan_provider', 'Ghi nhận nhà cung cấp AI đã tạo ý tưởng');
select has_column('public', 'marketing_events', 'post_draft', 'Lưu bài nháp đề xuất');
select has_column('public', 'marketing_events', 'banner_brief', 'Lưu ý tưởng banner dạng văn bản');
select has_column('public', 'fanpage_posts', 'event_id', 'Liên kết bài Fanpage với sự kiện');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.marketing_events'::regclass),
  'Bật RLS cho marketing_events'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.marketing_event_runs'::regclass),
  'Bật RLS cho marketing_event_runs'
);
select ok(
  to_regprocedure('public.review_marketing_event(uuid,text)') is not null,
  'Có RPC duyệt hoặc bỏ qua ý tưởng sự kiện'
);
select ok(
  to_regprocedure('public.create_event_fanpage_draft(uuid,text,timestamp with time zone)') is not null,
  'Có RPC tạo bài nháp Fanpage từ sự kiện đã duyệt'
);

select * from finish();
rollback;
