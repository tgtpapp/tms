-- Platform-wide database/storage usage must never be readable by tenant users.
-- The old tenant Settings tab exposed global database and Storage totals through this RPC.
-- Tenant backup/archive remain available through their own tenant-scoped workflows.
revoke all on function public.storage_usage() from public, anon, authenticated;
