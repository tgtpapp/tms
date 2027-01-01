#!/usr/bin/env bash
set -euo pipefail

DB_USER="${PGUSER:-postgres}"
DB_PASSWORD="${PGPASSWORD:-postgres}"
DB_HOST="${PGHOST:-127.0.0.1}"
DB_PORT="${PGPORT:-55432}"
DB_NAME="${PGDATABASE:-postgres}"
DB_URL="${DB_URL:-$(printf '%s' 'postgresql://' "$DB_USER" ':' "$DB_PASSWORD" '@' "$DB_HOST" ':' "$DB_PORT" '/' "$DB_NAME")}"
TMP_DIR="${RUNNER_TEMP:-/tmp}"
A_LOG="$TMP_DIR/tenant-ai-quota-a.log"
B_LOG="$TMP_DIR/tenant-ai-quota-b.log"

ADMIN_ID="00000000-0000-0000-0000-0000000000d1"
OWNER_ID="00000000-0000-0000-0000-0000000000d3"
TENANT_CODE="ai-quota-race"

# Reuse the platform admin bootstrapped by the preceding Vexere two-session test.
# Create a fresh tenant and policy with quota=1; no external Gemini key is needed.
psql "$DB_URL" -v ON_ERROR_STOP=1 <<SQL
delete from public.app_users
 where tenant_id in (select id from public.tenants where code = '$TENANT_CODE');
delete from public.tenants where code = '$TENANT_CODE';
delete from auth.users where id = '$OWNER_ID';
insert into auth.users (id, email) values ('$OWNER_ID', 'ai-quota-race-owner@test.local');

set role authenticated;
set request.jwt.claims = '{"sub":"$ADMIN_ID","role":"authenticated"}';
select public.create_tenant('$TENANT_CODE', 'AI quota race test');
reset role;

select public.svc_register_app_user(
  '$OWNER_ID',
  (select id from public.tenants where code = '$TENANT_CODE'),
  '0911000098',
  'Chủ AI quota race',
  'owner'
);

set role authenticated;
set request.jwt.claims = '{"sub":"$ADMIN_ID","role":"authenticated"}';
select public.platform_tenant_ai_policy_set(
  (select id from public.tenants where code = '$TENANT_CODE'),
  array['gemini-3.5-flash-lite'], false, 1, true, false, 'Two-session quota race test'
);
reset role;
SQL

TENANT_ID="$(psql "$DB_URL" -Atqc "select id from public.tenants where code='$TENANT_CODE'")"
if [ -z "$TENANT_ID" ]; then
  echo "::error::Không tạo được tenant cho kiểm thử AI quota concurrency."
  exit 1
fi

# Session A reserves the only unit and keeps the tenant row lock until commit.
PGAPPNAME=ai-quota-reserve-a psql "$DB_URL" -v ON_ERROR_STOP=1 -Atq >"$A_LOG" 2>&1 <<SQL &
begin;
set role service_role;
select reservation_id
  from public.svc_tenant_ai_quota_reserve(
    '$TENANT_ID', 'text', 'gemini', 'gemini-3.5-flash-lite', 1, 1800
  );
select pg_sleep(5);
commit;
SQL
A_PID=$!

A_READY=false
for _ in $(seq 1 100); do
  if grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' "$A_LOG" 2>/dev/null; then
    if [ "$(psql "$DB_URL" -Atqc "select count(*) from pg_stat_activity where application_name='ai-quota-reserve-a' and state='active' and position('pg_sleep(5)' in query)>0")" = "1" ]; then
      A_READY=true
      break
    fi
  fi
  sleep 0.1
done
if [ "$A_READY" != "true" ]; then
  cat "$A_LOG"
  kill "$A_PID" 2>/dev/null || true
  echo "::error::Không xác nhận được session A đang giữ reservation lock."
  exit 1
fi

# Session B must wait for A, then see A's committed reservation and fail closed.
set +e
PGAPPNAME=ai-quota-reserve-b psql "$DB_URL" -v ON_ERROR_STOP=1 -Atq >"$B_LOG" 2>&1 <<SQL &
set role service_role;
select reservation_id
  from public.svc_tenant_ai_quota_reserve(
    '$TENANT_ID', 'text', 'gemini', 'gemini-3.5-flash-lite', 1, 1800
  );
SQL
B_PID=$!

B_WAITING=false
for _ in $(seq 1 100); do
  if [ "$(psql "$DB_URL" -Atqc "select count(*) from pg_stat_activity where application_name='ai-quota-reserve-b' and wait_event_type='Lock'")" = "1" ]; then
    B_WAITING=true
    break
  fi
  sleep 0.1
done
wait "$B_PID"
B_EXIT=$?
set -e
wait "$A_PID"

if [ "$B_WAITING" != "true" ]; then
  cat "$A_LOG" "$B_LOG"
  echo "::error::Session B không chờ khóa tenant; không chứng minh được tuần tự hóa đồng thời."
  exit 1
fi
if [ "$B_EXIT" -eq 0 ] || ! grep -qi 'quota_exceeded' "$B_LOG"; then
  cat "$A_LOG" "$B_LOG"
  echo "::error::Hai request đồng thời đã vượt hạn mức hoặc lỗi không phải quota_exceeded."
  exit 1
fi

RESERVATION_ID="$(grep -Eo '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' "$A_LOG" | head -n 1)"
ACTIVE="$(psql "$DB_URL" -Atqc "select coalesce(sum(reserved_units),0) from public.tenant_ai_usage_reservations where tenant_id='$TENANT_ID' and status='reserved' and expires_at>now()")"
if [ -z "$RESERVATION_ID" ] || [ "$ACTIVE" != "1" ]; then
  cat "$A_LOG" "$B_LOG"
  echo "::error::Reservation tồn tại không đúng sau race test."
  exit 1
fi

psql "$DB_URL" -v ON_ERROR_STOP=1 <<SQL
set role service_role;
select public.svc_tenant_ai_quota_finalize(
  '$RESERVATION_ID', true, 'gemini', 'gemini-3.5-flash-lite', 1
);
reset role;
SQL

USAGE="$(psql "$DB_URL" -Atqc "select coalesce(sum(success_count + failure_count),0) from public.tenant_ai_usage_daily where tenant_id='$TENANT_ID'")"
if [ "$USAGE" != "1" ]; then
  echo "::error::Finalize race test ghi nhận usage không đúng: $USAGE"
  exit 1
fi

# Remove only this disposable tenant fixture.
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "delete from public.app_users where tenant_id='$TENANT_ID'; delete from public.tenants where id='$TENANT_ID'; delete from auth.users where id='$OWNER_ID';"
echo "PASS: two concurrent requests with quota=1 serialize on tenant lock; exactly one reservation succeeds."
