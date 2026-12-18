-- Migration 20261223090000_lenh_lam_moi_tab.sql runs later than the initial AI-read migration
-- and rebuilds this constraint with only the two legacy kinds. Re-apply the complete allowlist
-- after it so the read-only AI command remains accepted without changing legacy behavior.
alter table public.extension_commands drop constraint if exists extension_commands_kind_check;
alter table public.extension_commands
  add constraint extension_commands_kind_check
  check (kind in ('doc_lich_tab', 'lam_moi_tab', 'ai_read_vexere'));
