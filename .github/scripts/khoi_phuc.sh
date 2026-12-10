#!/usr/bin/env bash
# Dựng lại hệ thống từ bản dự phòng Neon vào một Supabase (project mới khi có sự cố, hoặc Supabase tạm để diễn tập).
# Cần biến: NEON_DATABASE_URL, TARGET_DB_URL (database đích, đã chạy đủ migration), TARGET_API_URL, TARGET_SERVICE_KEY.
# Tùy chọn: OWNER_PHONE + OWNER_PASSWORD (đặt mật khẩu tạm cho Chủ nhà xe để đăng nhập, rồi đặt lại mật khẩu cho người khác trong app).
# Kho mã công khai: chỉ in số đếm, không in dữ liệu / khóa.
set -euo pipefail
{ command -v curl && command -v openssl; } >/dev/null || { apt-get update -qq >/dev/null && apt-get install -y -qq curl openssl >/dev/null; }
W=$(mktemp -d)
echo "1. Lấy dữ liệu từ bản dự phòng Neon"
psql "$NEON_DATABASE_URL" -tAc "select count(*) from public.tenants" | sed 's/^/   Số nhà xe trên Neon: /'
pg_dump "$NEON_DATABASE_URL" --data-only --no-owner --no-privileges -n public -n app -f "$W/data.sql"
psql "$NEON_DATABASE_URL" -v ON_ERROR_STOP=1 -qc "\copy (select u.id, u.email, coalesce(a.phone, '-') from auth.users u left join public.app_users a on a.id = u.id) to '$W/users.tsv' with (format text, delimiter E'\\t')"
echo "   Tài khoản: $(wc -l < "$W/users.tsv")"

echo "2. Tạo lại tài khoản đăng nhập (giữ nguyên mã tài khoản; mật khẩu ngẫu nhiên, không in ra)"
made=0; owner=0
while IFS=$'\t' read -r id email phone; do
  [ "$phone" = "-" ] && phone=''
  [ -n "$email" ] || continue
  pw=$(openssl rand -base64 24)
  if [ -n "${OWNER_PHONE:-}" ] && [ "$phone" = "$OWNER_PHONE" ] && [ -n "${OWNER_PASSWORD:-}" ]; then pw="$OWNER_PASSWORD"; owner=1; fi
  # mã, email, SĐT chỉ có chữ số / chữ / @ . - ; mật khẩu tạm của Chủ nhà xe: thoát dấu " và \
  pj=$(printf '%s' "$pw" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')
  body=$(printf '{"id":"%s","email":"%s","password":"%s","email_confirm":true,"user_metadata":{"phone":"%s"}}' "$id" "$email" "$pj" "$phone")
  code=$(curl -s -o "$W/r.json" -w '%{http_code}' -X POST "$TARGET_API_URL/auth/v1/admin/users" \
    -H "apikey: $TARGET_SERVICE_KEY" -H "Authorization: Bearer $TARGET_SERVICE_KEY" -H 'Content-Type: application/json' -d "$body")
  if [ "$code" = "200" ] || [ "$code" = "201" ]; then made=$((made+1));
  elif grep -qiE 'already|exists|registered' "$W/r.json"; then made=$((made+1));
  else echo "   ::warning::Không tạo được 1 tài khoản (mã $code, $(grep -oE '"(msg|message|error_description)":"[^"]{0,120}' "$W/r.json" | head -1 | sed -E 's/[^ ]+@[^ ]+/<email>/g'))"; fi
done < "$W/users.tsv"
echo "   Đã tạo $made tài khoản; mật khẩu tạm cho Chủ nhà xe: $([ $owner = 1 ] && echo đã đặt || echo chưa đặt)"

echo "3. Đổ dữ liệu vào database đích (thay toàn bộ dữ liệu nghiệp vụ)"
tables=$(psql "$TARGET_DB_URL" -tAc "select string_agg(format('%I.%I', schemaname, tablename), ', ') from pg_tables where schemaname in ('public', 'app')")
{
  echo "begin;"
  echo "set session_replication_role = replica;"
  echo "truncate table $tables restart identity cascade;"
  grep -vE '^SET transaction_timeout' "$W/data.sql"
  echo "commit;"
} > "$W/load.sql"
psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -q -f "$W/load.sql" > "$W/load.log" 2>&1 || { echo "::error::Đổ dữ liệu lỗi"; grep -m5 ERROR "$W/load.log" | sed -E 's/(DETAIL|LINE).*//'; exit 1; }

echo "4. Đối chiếu số dòng TẤT CẢ bảng public/app (Neon · đích)"
bad=0
count_sql=$(psql "$NEON_DATABASE_URL" -At -v ON_ERROR_STOP=1 -c "
  select string_agg(
    format('select %L as table_name, count(*)::bigint as row_count from %I.%I',
           n.nspname || '.' || c.relname, n.nspname, c.relname),
    ' union all ' order by n.nspname, c.relname
  )
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'app')
    and c.relkind in ('r', 'p')
    and not c.relispartition
")
[ -n "$count_sql" ] || { echo "::error::Không lấy được danh sách bảng trên Neon"; exit 1; }
psql "$NEON_DATABASE_URL" -At -F $'\t' -v ON_ERROR_STOP=1 -c "$count_sql" | sort > "$W/neon-counts.tsv"
psql "$TARGET_DB_URL" -At -F $'\t' -v ON_ERROR_STOP=1 -c "$count_sql" | sort > "$W/target-counts.tsv"
if diff -u "$W/neon-counts.tsv" "$W/target-counts.tsv"; then
  echo "   Tất cả bảng trong public/app khớp số dòng."
else
  echo "::error::Có bảng thiếu hoặc lệch số dòng sau khôi phục."
  bad=1
fi

a=$(psql "$NEON_DATABASE_URL" -At -v ON_ERROR_STOP=1 -c "select count(*) from auth.users")
b=$(psql "$TARGET_DB_URL" -At -v ON_ERROR_STOP=1 -c "select count(*) from auth.users")
echo "   auth.users: Neon $a · đích $b"
[ "$a" = "$b" ] || bad=1

miss=$(psql "$TARGET_DB_URL" -tAc "select count(*) from public.app_users a where not exists (select 1 from auth.users u where u.id = a.id)")
echo "   Người dùng nghiệp vụ chưa có tài khoản đăng nhập: $miss"
[ "$miss" = "0" ] || bad=1
rm -rf "$W"
[ $bad = 0 ] || { echo "::error::Dữ liệu khôi phục lệch"; exit 1; }
echo "Khôi phục xong, dữ liệu khớp."
