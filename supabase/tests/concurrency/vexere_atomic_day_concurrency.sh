#!/usr/bin/env bash
# Kiểm thử race thực tế của sync_vexere_day bằng ba kết nối PostgreSQL độc lập.
# Chỉ chạy trên Supabase local CI; không kết nối production.
set -euo pipefail

DB="${DB:?Set DB to the local Supabase connection string}"
ADMIN="00000000-0000-0000-0000-0000000000d1"
OWNER="00000000-0000-0000-0000-0000000000d2"
CODE="vx-race-ci"
DATE="$(date -u -d '+30 days' +%F)"
TMP="$(mktemp -d)"
LOCK_PID=""
cleanup() {
  if [ -n "$LOCK_PID" ]; then wait "$LOCK_PID" 2>/dev/null || true; fi
  rm -rf "$TMP"
}
trap cleanup EXIT

# Tạo fixture đã COMMIT để mọi kết nối nhìn thấy cùng tenant và tuyến.
psql "$DB" -v ON_ERROR_STOP=1 -q <<SQL
insert into auth.users (id, email)
values ('$ADMIN', 'vx-race-admin@test.local'), ('$OWNER', 'vx-race-owner@test.local');
set role authenticated;
set request.jwt.claims = '{"sub":"$ADMIN","role":"authenticated"}';
select public.bootstrap_platform_admin();
select public.create_tenant('$CODE', 'Vexere race CI');
reset role;
select public.svc_register_app_user('$OWNER',
  (select id from public.tenants where code = '$CODE'),
  '0911999901', 'Vexere race CI owner', 'owner');
set role authenticated;
set request.jwt.claims = '{"sub":"$OWNER","role":"authenticated"}';
insert into public.stops (code, name, kind)
values ('VXR-A', 'Điểm A race CI', 'ben_xe'), ('VXR-B', 'Điểm B race CI', 'ben_xe');
insert into public.routes (code, name, distance_km)
values ('VXR-RACE', 'Tuyến race CI', 10);
reset role;
SQL

TENANT="$(psql "$DB" -Atq -c "select id from public.tenants where code='$CODE'")"
ROUTE="$(psql "$DB" -Atq -c "select id from public.routes where code='VXR-RACE'")"
test -n "$TENANT" && test -n "$ROUTE"

# Một kết nối giữ đúng advisory key trong chốc lát để hai RPC cùng chờ,
# sau đó hai RPC được thả đồng thời và phải tuần tự hóa qua khóa trong hàm.
psql "$DB" -v ON_ERROR_STOP=1 -q -c \
  "begin; select pg_advisory_xact_lock(hashtextextended('$TENANT' || ':' || '$DATE', 0)); select pg_sleep(3); commit" \
  >"$TMP/lock.log" 2>&1 &
LOCK_PID=$!
sleep 1

CALL="set role authenticated;
set request.jwt.claims = '{\"sub\":\"$OWNER\",\"role\":\"authenticated\"}';
select public.sync_vexere_day(
  '$DATE'::date, '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', '$ROUTE'::uuid, 'direction', 'di', 'depart_time', '10:00',
    'vehicle_id', null, 'driver1', null
  )),
  '[]'::jsonb, '{}'::uuid[]
);"

set +e
psql "$DB" -v ON_ERROR_STOP=1 -q -c "$CALL" >"$TMP/rpc1.log" 2>&1 &
P1=$!
psql "$DB" -v ON_ERROR_STOP=1 -q -c "$CALL" >"$TMP/rpc2.log" 2>&1 &
P2=$!
wait "$P1"; S1=$?
wait "$P2"; S2=$?
set -e
wait "$LOCK_PID"
LOCK_PID=""

SUCCESS=0
[ "$S1" -eq 0 ] && SUCCESS=$((SUCCESS + 1))
[ "$S2" -eq 0 ] && SUCCESS=$((SUCCESS + 1))
COUNT="$(psql "$DB" -Atq -c "select count(*) from public.trips where tenant_id='$TENANT' and route_id='$ROUTE' and service_date='$DATE' and direction='di' and (depart_at at time zone 'Asia/Ho_Chi_Minh')::time='10:00'")"

DUPLICATE_REJECTIONS=0
grep -q "Chuyến mới trong snapshot đã tồn tại" "$TMP/rpc1.log" && DUPLICATE_REJECTIONS=$((DUPLICATE_REJECTIONS + 1)) || true
grep -q "Chuyến mới trong snapshot đã tồn tại" "$TMP/rpc2.log" && DUPLICATE_REJECTIONS=$((DUPLICATE_REJECTIONS + 1)) || true

if [ "$SUCCESS" -ne 1 ] || [ "$COUNT" -ne 1 ] || [ "$DUPLICATE_REJECTIONS" -ne 1 ]; then
  echo "FAIL: successful_rpc=$SUCCESS, duplicate_rejections=$DUPLICATE_REJECTIONS, matching_trips=$COUNT"
  cat "$TMP/rpc1.log" "$TMP/rpc2.log"
  exit 1
fi

echo "PASS: hai RPC đồng thời trên hai connection; đúng một request tạo chuyến, request còn lại nhận lỗi duplicate sau khi chờ advisory lock; trips=$COUNT"

# Khóa chuyến phải được lấy trước khi kiểm tra ghế, kể cả khi chuyến chưa có vé.
# Kết nối độc lập đổi trạng thái chuyến nhưng chưa commit; RPC phải chờ khóa
# và xác minh lại trạng thái đã commit, không preflight trên ảnh cũ.
TRIP="$(psql "$DB" -Atq -v ON_ERROR_STOP=1 <<SQL
set role authenticated;
set request.jwt.claims = '{"sub":"$OWNER","role":"authenticated"}';
select public.add_extra_trip('$ROUTE'::uuid, 'di', '$DATE'::date, '11:00'::time, null);
SQL
)"
test -n "$TRIP"
PGAPPNAME=vexere_trip_lock_holder psql "$DB" -v ON_ERROR_STOP=1 -q -c \
  "begin; update public.trips set status='huy', cancel_reason='concurrency test' where id='$TRIP'::uuid; select pg_sleep(8); commit" \
  >"$TMP/trip-lock.log" 2>&1 &
LOCK_PID=$!
sleep 1
PGAPPNAME=vexere_trip_lock_rpc psql "$DB" -v ON_ERROR_STOP=1 --set=VERBOSITY=verbose -q -c \
  "set role authenticated; set request.jwt.claims = '{\"sub\":\"$OWNER\",\"role\":\"authenticated\"}'; select public.sync_vexere_day('$DATE'::date, '{}'::uuid[], '[]'::jsonb, '[]'::jsonb, array['$TRIP'::uuid]);" \
  >"$TMP/trip-rpc.log" 2>&1 &
P3=$!
sleep 1
WAITING="$(psql "$DB" -Atq -c "select count(*) from pg_stat_activity where application_name='vexere_trip_lock_rpc' and wait_event_type='Lock'")"
set +e
wait "$P3"; S3=$?
wait "$LOCK_PID"; SLOCK=$?
set -e
LOCK_PID=""
STATUS="$(psql "$DB" -Atq -c "select status from public.trips where tenant_id='$TENANT'::uuid and id='$TRIP'::uuid")"
if [ "$WAITING" -ne 1 ] || [ "$S3" -eq 0 ] || [ "$SLOCK" -ne 0 ] || [ "$STATUS" != 'huy' ] || ! grep -q '22023' "$TMP/trip-rpc.log"; then
  echo "FAIL: trip_lock_waiting=$WAITING rpc_status=$S3 holder_status=$SLOCK trip_status=$STATUS"
  cat "$TMP/trip-lock.log" "$TMP/trip-rpc.log"
  exit 1
fi
echo "PASS: RPC chờ row lock rồi từ chối trạng thái chuyến đã thay đổi với SQLSTATE 22023"
