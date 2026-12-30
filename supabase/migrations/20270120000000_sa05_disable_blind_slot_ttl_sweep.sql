-- SA05: disable the blind TTL-only slot sweep.
-- GitHub workflow runs can remain queued behind a concurrency group beyond the
-- job timeout. A stale timestamp alone is not evidence that a worker has ended.
drop function if exists public.platform_self_heal_slot_sweep(integer);
