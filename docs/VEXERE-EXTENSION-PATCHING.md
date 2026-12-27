# Quy tắc vá và phát hành tiện ích VeXeRe

Phạm vi: chỉ áp dụng cho Chrome Extension `extension/vexere-tab-reader` và gói phát hành tương ứng. Không tự ý sửa module TMS khác.

## Quy tắc bắt buộc cho MỖI lần vá

1. Đọc phiên bản hiện tại từ `extension/vexere-tab-reader/manifest.json`; không đoán phiên bản từ tên ZIP hoặc tài liệu.
2. Mỗi bản vá phát hành phải tăng **PATCH version đúng +1**. Ví dụ: `1.2.43 -> 1.2.44`; không bỏ số, không giảm số, không tái sử dụng phiên bản. Cập nhật `manifest.json` và mọi nơi khai báo/kiểm tra phiên bản tối thiểu tương ứng.
3. Mỗi lần vá phải tạo một file patch độc lập, đặt tại `docs/patches/vexere/<version>.patch`. Patch phải áp dụng được lên phiên bản ngay trước đó, chỉ chứa thay đổi thuộc extension; không gộp thay đổi web/backend/DB vào patch extension.
4. Không sửa trực tiếp gói ZIP đã phát hành. Sửa source trong `extension/vexere-tab-reader/`, chạy test extension, build lại từ source, sau đó đóng gói ZIP mới.
5. ZIP phát hành phải chứa trực tiếp các file extension (có `manifest.json` ở thư mục gốc sau khi giải nén), không bọc thêm thư mục dự án hoặc artifact CI lồng nhau.
6. Kiểm tra sau build: đọc lại `manifest.json` trong ZIP để xác nhận version, liệt kê nội dung ZIP, chạy regression test liên quan và ghi SHA-256 của gói.
7. Không phát hành nếu test/build thất bại, version không tăng đúng +1, patch không áp dụng được hoặc ZIP thiếu file. Không tuyên bố nghiệm thu thực tế VeXeRe nếu chưa thử trên tab Vexere đã đăng nhập.
8. Mỗi lần phát hành ghi vào changelog/README: version cũ → mới, nguyên nhân vá, file thay đổi, kết quả test, tên ZIP, SHA-256 và liên kết artifact/release.
9. Cập nhật gói tải chính thức sau khi build đã xác minh. Giữ lại patch và artifact của các phiên bản cũ để có thể truy vết/rollback.

## Baseline hiện tại

- Phiên bản phát hành: `1.2.43`.
- PR nguồn: [#589](https://github.com/tgtpapp/tms/pull/589), merge commit `a7d091eeba7cce9a1b77af8538e80af0428a9be4`.
- Patch baseline: `docs/patches/vexere/1.2.43.patch` (thay đổi extension của PR #589 so với 1.2.42).
- Từ lần vá tiếp theo, version bắt buộc là `1.2.44`.

## Lệnh kiểm tra tối thiểu

Chạy trong thư mục extension:

```bash
node --test extension/vexere-tab-reader/test/*.test.mjs
```

Patch phải kiểm tra được trên source phiên bản trước đó:

```bash
git apply --check docs/patches/vexere/<version>.patch
```

