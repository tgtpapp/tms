#!/usr/bin/env bash
# Xác nhận bản Preview trên Cloudflare Pages THẬT SỰ mở được — trước khi xét Production.
#
# Một logic duy nhất cho cả hai cổng (TMS nhà xe + Super Admin): trước đây chỉ
# preview Super Admin kiểm tra, còn preview nhà xe triển khai xong là hết, nên một
# bản dựng hỏng vẫn "xanh" và có thể được xét lên Production.
#
# Dùng: verify-pages-preview.sh <url> <dấu-nhận-dạng-trong-HTML> [nhãn]
#   PREVIEW_ATTEMPTS (mặc định 12), PREVIEW_DELAY (mặc định 5 giây)
# Mã thoát: 0 = mở được đúng trang; 1 = không đạt; 2 = thiếu tham số.
set -u

url="${1:-}"
marker="${2:-}"
label="${3:-Preview}"
attempts="${PREVIEW_ATTEMPTS:-12}"
delay="${PREVIEW_DELAY:-5}"

if [ -z "$url" ] || [ -z "$marker" ]; then
  echo "::error::verify-pages-preview: cần URL và dấu nhận dạng HTML"
  exit 2
fi

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT

for attempt in $(seq 1 "$attempts"); do
  status="$(curl -sS -L -m 60 -o "$tmp" -w '%{http_code}' "$url" 2>/dev/null || true)"
  if [ "$status" = "200" ] && grep -qF -- "$marker" "$tmp"; then
    echo "$label OK (lần $attempt): $url"
    exit 0
  fi
  # Cloudflare Access/Zero Trust: giữ nguyên bảo vệ, không đòi HTML công khai.
  if grep -Eqi 'cloudflareaccess\.com|Cloudflare Access|Zero Trust' "$tmp" 2>/dev/null; then
    echo "::notice::$label được Cloudflare Access bảo vệ; giữ nguyên bảo vệ, bỏ qua kiểm tra HTML công khai."
    exit 0
  fi
  if [ "$status" = "200" ] && [ "$attempt" = "$attempts" ]; then
    echo "::error::$label trả HTTP 200 nhưng HTML không chứa dấu nhận dạng: $url"
    exit 1
  fi
  sleep "$delay"
done

echo "::error::Không truy cập được $label sau $((attempts * delay)) giây: $url"
exit 1
