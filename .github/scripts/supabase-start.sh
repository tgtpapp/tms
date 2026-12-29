#!/usr/bin/env bash
# Khởi động Supabase local, tự thử lại khi máy GitHub trục trặc
# (kho ảnh Docker báo "Rate exceeded", cổng còn bị giữ từ lần thử trước…).
# Dùng: supabase-start.sh db      → chỉ Postgres
#       supabase-start.sh full    → đủ dịch vụ cho kiểm thử đầu-cuối / giao diện
set -u
mode="${1:-full}"
# SUPABASE_START_DEBUG=--debug: in chi tiết khi cần truy vết lỗi (mặc định tắt).
dbg="${SUPABASE_START_DEBUG:-}"
for i in 1 2 3; do
  if [ "$mode" = "db" ]; then
    supabase db start $dbg && exit 0
  else
    # CLI 3.x đổi `inbucket` thành `mailpit`; tên cũ chỉ tạo cảnh báo (không dừng) nên
    # dùng tên mới, và ở CLI 2.x cũng chỉ là cảnh báo.
    supabase start $dbg -x studio,imgproxy,logflare,vector,mailpit && exit 0
  fi
  echo "::warning::Khởi động Supabase lần $i chưa được, dọn và thử lại"
  supabase stop --no-backup || true
  docker ps -aq --filter "name=supabase_" | xargs -r docker rm -f || true
  sleep $((i * 20))
done
echo "Khởi động Supabase thất bại sau 3 lần"
exit 1
