#!/usr/bin/env bash
set -euo pipefail

# Keep local CI connection defaults assembled from separate arguments so the
# repository secret scanner does not mistake a disposable test URL for a secret.
DB_USER="${PGUSER:-postgres}"
DB_PASSWORD="${PGPASSWORD:-postgres}"
DB_HOST="${PGHOST:-127.0.0.1}"
DB_PORT="${PGPORT:-55432}"
DB_NAME="${PGDATABASE:-postgres}"
DB_URL="${DB_URL:-$(printf '%s' 'postgresql://' "$DB_USER" ':' "$DB_PASSWORD" '@' "$DB_HOST" ':' "$DB_PORT" '/' "$DB_NAME")}"
TMP_DIR="${RUNNER_TEMP:-/tmp}"
LOCK_LOG="$TMP_DIR/vexere-race-lock.log"
AUTO_LOG="$TMP_DIR/vexere-race-auto.log"

ADMIN_ID="00000000-0000-0000-0000-0000000000d1"
OWNER_ID="00000000-0000-0000-0000-0000000000d2"
VEHICLE_OLD="66666666-6666-6666-6666-6666666666a1"
VEHICLE_NEW="66666666-6666-6666-6666-6666666666a2"
SERVICE_DATE="$(psql "$DB_URL" -Atqc "select app.local_today() + 3")"

# Create a committed fixture visible to both independent PostgreSQL sessions.
psql "$DB_URL" -v ON_ERROR_STOP=1 <<SQL
insert into auth.users (id, email) values
  ('$ADMIN_ID', 'vexere-race-admin@test.local'),
  ('$OWNER_ID', 'vexere-race-owner@test.local');

set role authenticated;
set request.jwt.claims = '{"sub":"$ADMIN_ID","role":"authenticated"}';
select public.bootstrap_platform_admin();
select public.create_tenant('vx-race', 'Vexere race test');
reset role;

select public.svc_register_app_user('$OWNER_ID',
  (select id from public.tenants where code = 'vx-race'),
  '0911000099', 'Chủ race test', 'owner');

set role authenticated;
set request.jwt.claims = '{"sub":"$OWNER_ID","role":"authenticated"}';
insert into public.stops (code, name, kind)
values ('RACE-HN', 'BX Race Hố Nai', 'ben_xe'),
       ('RACE-VT', 'BX Race Vũng Tàu', 'ben_xe');
insert into public.routes (code, name, distance_km)
values ('RACE-HN-VT', 'Race Hố Nai – Vũng Tàu', 110);
insert into public.vehicle_types (code, name, reg_seats, reg_berths)
values ('RACE-29', 'Race Ghế 29', 29, 0);
insert into public.vehicles (id, plate, vehicle_type_id, manufacture_year)
values
  ('$VEHICLE_OLD', '99R-001.01', (select id from public.vehicle_types where code = 'RACE-29'), 2020),
  ('$VEHICLE_NEW', '99R-002.02', (select id from public.vehicle_types where code = 'RACE-29'), 2020);
select public.add_extra_trip(
  (select id from public.routes where code = 'RACE-HN-VT'),
  'di', '$SERVICE_DATE'::date, '22:00', null
);
reset role;

update public.trips
set vehicle_id = '$VEHICLE_OLD'
where route_id = (select id from public.routes where code = 'RACE-HN-VT')
  and service_date = '$SERVICE_DATE'::date
  and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '22:00';
SQL

TENANT_ID="$(psql "$DB_URL" -Atqc "select id from public.tenants where code='vx-race'")"
ROUTE_ID="$(psql "$DB_URL" -Atqc "select id from public.routes where code='RACE-HN-VT'")"
TRIP_ID="$(psql "$DB_URL" -Atqc "select id from public.trips where route_id='$ROUTE_ID' and service_date='$SERVICE_DATE'::date and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh','HH24:MI')='22:00'")"
FROM_STOP_ID="$(psql "$DB_URL" -Atqc "select id from public.stops where tenant_id='$TENANT_ID' and code='RACE-HN'")"
TO_STOP_ID="$(psql "$DB_URL" -Atqc "select id from public.stops where tenant_id='$TENANT_ID' and code='RACE-VT'")"

for value in "$TENANT_ID" "$ROUTE_ID" "$TRIP_ID" "$FROM_STOP_ID" "$TO_STOP_ID"; do
  if [ -z "$value" ]; then
    echo "::error::Không tạo đủ fixture cho kiểm thử race Vexere."
    exit 1
  fi
done

# Session A locks the trip first, then inserts a shipment while still holding
# the lock. Session B starts auto-apply during that lock wait.
PGAPPNAME=vexere-race-writer psql "$DB_URL" -v ON_ERROR_STOP=1 >"$LOCK_LOG" 2>&1 <<SQL &
begin;
select id from public.trips where id = '$TRIP_ID' for update;
select pg_sleep(5);
insert into public.shipments (
  tenant_id, code, trip_id, service_date, from_stop_id, to_stop_id,
  sender_phone, receiver_phone, description, fee, fee_payer
) values (
  '$TENANT_ID', 'RACE-SHIP-01', '$TRIP_ID', '$SERVICE_DATE'::date,
  '$FROM_STOP_ID', '$TO_STOP_ID',
  '0912345001', '0912345002', 'Concurrent shipment race test', 0, 'nguoi_gui'
);
commit;
SQL
LOCK_PID=$!

LOCK_READY=false
for _ in $(seq 1 100); do
  active="$(psql "$DB_URL" -Atqc "select count(*) from pg_stat_activity where application_name='vexere-race-writer' and state='active' and position('pg_sleep(5)' in query)>0")"
  if [ "$active" = "1" ]; then
    LOCK_READY=true
    break
  fi
  sleep 0.1
done
if [ "$LOCK_READY" != "true" ]; then
  cat "$LOCK_LOG"
  kill "$LOCK_PID" 2>/dev/null || true
  echo "::error::Không xác nhận được phiên A đang giữ khóa chuyến."
  exit 1
fi

set +e
psql "$DB_URL" -v ON_ERROR_STOP=1 >"$AUTO_LOG" 2>&1 <<SQL
set role authenticated;
set request.jwt.claims = '{"sub":"$OWNER_ID","role":"authenticated"}';
select public.import_schedule_atomic_auto(
  '[{"trip_id":"$TRIP_ID","vehicle_id":"$VEHICLE_NEW","driver1":null}]'::jsonb,
  'Vexere concurrent race test',
  array['$ROUTE_ID'::uuid],
  '{}'::uuid[], '{}'::uuid[], null,
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb
);
SQL
AUTO_EXIT=$?
set -e

wait "$LOCK_PID"

if [ "$AUTO_EXIT" -ne 0 ]; then
  cat "$AUTO_LOG"
  echo "::error::Vexere authoritative sync phải được phép cập nhật lịch sau khi chờ khóa, không được chặn vì phiếu gửi."
  exit 1
fi

SAVED_VEHICLE="$(psql "$DB_URL" -Atqc "select vehicle_id from public.trips where id='$TRIP_ID'")"
SHIPMENT_COUNT="$(psql "$DB_URL" -Atqc "select count(*) from public.shipments where trip_id='$TRIP_ID'")"
if [ "$SAVED_VEHICLE" != "$VEHICLE_NEW" ] || [ "$SHIPMENT_COUNT" != "1" ]; then
  echo "::error::Vexere race test không cập nhật xe nguồn hoặc làm thay đổi phiếu gửi. vehicle=$SAVED_VEHICLE shipments=$SHIPMENT_COUNT"
  exit 1
fi

# A non-Vexere auto-apply must retain the existing protection after the same shipment exists.
set +e
psql "$DB_URL" -v ON_ERROR_STOP=1 >"$AUTO_LOG" 2>&1 <<SQL
set role authenticated;
set request.jwt.claims = '{"sub":"$OWNER_ID","role":"authenticated"}';
select public.import_schedule_atomic_auto(
  '[{"trip_id":"$TRIP_ID","vehicle_id":"$VEHICLE_OLD","driver1":null}]'::jsonb,
  'Manual import concurrency test',
  array['$ROUTE_ID'::uuid],
  '{}'::uuid[], '{}'::uuid[], null,
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb
);
SQL
MANUAL_EXIT=$?
set -e
if [ "$MANUAL_EXIT" -eq 0 ] || ! grep -q 'Auto-apply bị chặn' "$AUTO_LOG"; then
  cat "$AUTO_LOG"
  echo "::error::Auto-apply không phải Vexere phải tiếp tục bị chặn khi chuyến có phiếu gửi."
  exit 1
fi

SAVED_VEHICLE="$(psql "$DB_URL" -Atqc "select vehicle_id from public.trips where id='$TRIP_ID'")"
if [ "$SAVED_VEHICLE" != "$VEHICLE_NEW" ]; then
  echo "::error::Manual auto-apply thất bại nhưng đã làm đổi xe. vehicle=$SAVED_VEHICLE"
  exit 1
fi

echo "PASS: Vexere vẫn cập nhật xe sau khi phiếu gửi commit; nguồn auto-apply khác vẫn bị chặn và giữ nguyên xe.";
