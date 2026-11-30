-- Loại biển số của từng xe: 'vang' (nền vàng chữ đen, xe kinh doanh vận tải) hoặc 'trang' (nền trắng chữ đen, xe không kinh doanh).
-- Xe cũ được gán mặc định 'vang'; nhà xe rà lại và đổi sang 'trang' cho các xe biển trắng. Ảnh quảng bá đọc cột này để vẽ đúng màu biển.
-- Không đổi quyền: bảng vehicles đã có quyền select / insert / update cho authenticated và policy theo nhà xe.

alter table public.vehicles
  add column plate_color text not null default 'vang' check (plate_color in ('vang', 'trang'));

comment on column public.vehicles.plate_color is 'Loại biển số: vang = nền vàng (kinh doanh vận tải), trang = nền trắng';
