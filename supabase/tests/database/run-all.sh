#!/bin/bash
# Chạy toàn bộ kiểm thử database (pgtap) của kho lưu trữ trên một PostgreSQL đã nạp đủ migration.
#
# Vì sao cần tệp này: bộ kiểm thử pgtap chạy được trên `supabase test db` (có Docker), nhưng khi
# cần đối chiếu nhanh trên một PostgreSQL trần (máy không có Docker) thì phải gọi từng tệp và
# dễ bỏ sót. Tệp này chạy hết, đếm số kiểm tra thật (không đếm tệp rỗng) và trả mã lỗi nếu có tệp hỏng.
#
# Cách dùng:
#   PSQL=/đường/dẫn/psql PGHOST=... PGUSER=... DB=tên_db bash supabase/tests/database/run-all.sh
#   mặc định: psql trong PATH, DB=postgres
#
# Điều kiện môi trường bắt buộc (thiếu một cái là kết quả sai, không phải lỗi sản phẩm):
#   1. Cơ sở dữ liệu tạo bằng UTF8 VÀ lc_ctype='C.utf8'
#        create database ... encoding 'UTF8' lc_collate 'C.utf8' lc_ctype 'C.utf8' template template0
#      Nếu để SQL_ASCII, toàn bộ xử lý tiếng Việt (upper(), regexp theo "số"/"ố") sai âm thầm.
#   2. Có extension: btree_gist, pgcrypto (bản THẬT, không phải hàm thay thế), pgtap
#      đặt trong schema `extensions`.
#   3. search_path của DB có `extensions` (các tệp gọi `plan()`/`ok()`/`lives_ok()` không kèm schema):
#        alter database <db> set search_path = public, extensions;
#   4. Cấp quyền tương đương Supabase thật cho 3 vai trò anon/authenticated/service_role:
#        grant usage on schema extensions to authenticated, anon, service_role;
#        grant execute on all functions in schema extensions to authenticated, anon, service_role;
#        grant usage on schema storage to authenticated, anon, service_role;
#        grant all on all tables in schema storage to authenticated, anon, service_role;
#        grant usage on schema auth to authenticated, anon, service_role;
#        grant all on all tables in schema auth to service_role;
#        grant select on all tables in schema auth to authenticated;
#      Thiếu các quyền này sẽ ra "permission denied for schema storage/auth" — lỗi môi trường.
#   5. Database TRỐNG (chưa tạo nhà xe nào) vì các tệp bắt đầu bằng bootstrap_platform_admin().
set -u

PSQL_BIN=${PSQL:-psql}
DB=${DB:-postgres}
SRC=$(dirname "$0")

tot=0
pass=0
fail=0
declare -a failed

for f in "$SRC"/*.test.sql; do
  out=$("$PSQL_BIN" -d "$DB" -tA -f "$f" 2>&1)
  ok=$(printf '%s' "$out" | grep -cE "^[[:space:]]*ok [0-9]+")
  nok=$(printf '%s' "$out" | grep -cE "^[[:space:]]*not ok")
  tot=$((tot + ok))
  # Tệp chạy ra 0 kiểm tra nghĩa là nó vỡ trước khi tới bài đầu (thiếu quyền, sai search_path) —
  # phải tính là HỎNG, không được coi là "đạt" chỉ vì không có dòng "not ok".
  if [ "$nok" -gt 0 ] || [ "$ok" -eq 0 ]; then
    fail=$((fail + 1))
    failed+=("$(basename "$f")")
    echo "FAIL $(basename "$f") ok=$ok notok=$nok"
  else
    pass=$((pass + 1))
    echo "PASS $(basename "$f") ok=$ok"
  fi
done

echo "TỔNG: tệp đạt=$pass lỗi=$fail | kiểm tra đạt=$tot"
if [ "$fail" -gt 0 ]; then
  echo "Tệp hỏng: ${failed[*]}"
  exit 1
fi
