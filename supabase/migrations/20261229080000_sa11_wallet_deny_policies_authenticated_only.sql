-- Vì sao có migration này: 20261229074826 tạo 3 policy deny cho `anon, authenticated`,
-- nhưng quy tắc bảo mật của repo (supabase/tests/database/99_bao_mat.test.sql, test
-- "Không có chính sách RLS mở cho anon / public") cấm mọi policy cấp cho anon/public.
-- Policy `using (false)` không cấp quyền gì, nhưng để nguyên thì bộ test bảo mật đỏ ở
-- mọi database mới ⇒ không phân biệt được lỗi thật với tiếng ồn.
--
-- Cách sửa: giữ nguyên tên policy và giữ nguyên tác dụng deny cho `authenticated`
-- (Super Admin vẫn chỉ đi qua RPC SECURITY DEFINER), bỏ `anon` khỏi policy. Với anon,
-- quyền trên bảng đã bị thu hồi và không còn policy nào ⇒ mặc định từ chối.
-- Không sửa migration cũ vì nó đã có thể đã chạy ở môi trường khác; chỉ bổ sung.
drop policy if exists platform_wallet_ledger_deny_direct_access on public.platform_wallet_ledger;
create policy platform_wallet_ledger_deny_direct_access on public.platform_wallet_ledger
for all to authenticated using (false) with check (false);

drop policy if exists platform_wallet_deposit_intents_deny_direct_access on public.platform_wallet_deposit_intents;
create policy platform_wallet_deposit_intents_deny_direct_access on public.platform_wallet_deposit_intents
for all to authenticated using (false) with check (false);

drop policy if exists platform_wallet_sms_pricing_deny_direct_access on public.platform_wallet_sms_pricing;
create policy platform_wallet_sms_pricing_deny_direct_access on public.platform_wallet_sms_pricing
for all to authenticated using (false) with check (false);
