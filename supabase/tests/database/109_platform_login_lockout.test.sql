-- Regression test: platform_check_login_lockout must return one row
-- and lock after five failures, then reset after a successful login.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into public.platform_login_attempts (email, status, created_at)
select 'lockout-rpc-regression@test.local', 'failure', now() - interval '1 minute'
from generate_series(1, 5);

select is(
  (select failures from public.platform_check_login_lockout(' LOCKOUT-RPC-REGRESSION@test.local ')),
  5,
  'Lockout RPC returns the five recorded failures (case/space normalized)'
);
select ok(
  (select is_locked from public.platform_check_login_lockout('lockout-rpc-regression@test.local')),
  'Lockout RPC returns a row marking the account locked after five failures'
);
select ok(
  (select window_start is not null from public.platform_check_login_lockout('lockout-rpc-regression@test.local')),
  'Lockout RPC returns the beginning of the failure window'
);

insert into public.platform_login_attempts (email, status)
values ('lockout-rpc-regression@test.local', 'success');

select is(
  (select failures from public.platform_check_login_lockout('lockout-rpc-regression@test.local')),
  0,
  'Successful login resets the failure count'
);
select ok(
  not (select is_locked from public.platform_check_login_lockout('lockout-rpc-regression@test.local')),
  'Successful login clears the lockout state'
);

select * from finish();
rollback;
