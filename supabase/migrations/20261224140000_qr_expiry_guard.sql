-- Không cho phép duyệt một yêu cầu đăng nhập QR đã hết hạn.
-- Giữ nguyên xác thực thiết bị và quyền sở hữu tài khoản của luồng QR hiện tại.
create or replace function public.qr_approve(p_id uuid, p_ok boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.session_ok() then
    raise exception 'Thiết bị này chưa được duyệt' using errcode = '42501';
  end if;
  update public.qr_logins
     set user_id = auth.uid(), ok = p_ok, decided_at = now()
   where id = p_id
     and decided_at is null
     and expires_at > now();
  if not found then
    raise exception 'Mã QR đã hết hạn hoặc đã dùng, bấm Làm mới mã trên máy tính' using errcode = 'P0002';
  end if;
end;
$$;
