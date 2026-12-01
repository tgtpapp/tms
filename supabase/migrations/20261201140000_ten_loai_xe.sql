-- Đổi tên 3 loại xe của nhà xe về đúng danh mục: "Xe 16 chỗ", "Xe tải K200", "Xe 29 chỗ".
-- Chỉ đổi cột name. Mã (code), số chỗ đăng kiểm, sơ đồ ghế và liên kết xe giữ nguyên.
-- Khớp theo code (không theo id) nên chạy được trên mọi môi trường; môi trường chưa có mã thì không đổi gì.
update public.vehicle_types set name = 'Xe 16 chỗ'
 where code = '60B-056.83' and name <> 'Xe 16 chỗ';
update public.vehicle_types set name = 'Xe tải K200'
 where code = 'CU-KIAK2003' and name <> 'Xe tải K200';
update public.vehicle_types set name = 'Xe 29 chỗ'
 where code = 'CU-SAMCO29' and name <> 'Xe 29 chỗ';
