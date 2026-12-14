import re, glob, os, json

ACTION = re.compile(r'Thêm|Sửa|Xóa|Xoá|Lưu|Cập nhật|Hủy|Huỷ|Duyệt|Từ chối|Phân công|In |In$|Nhập|Xuất|Khôi phục|Sao lưu|Gán|Chuyển|Đổi|Khóa|Mở khóa|Kích hoạt|Tạm dừng|Gửi|Tạo|Đồng bộ|Cập nhât|Xác nhận')
rows = {}
for path in sorted(glob.glob('src/screens/*.tsx')) + sorted(glob.glob('src/components/*.tsx')):
    src = open(path, encoding='utf-8').read()
    name = os.path.basename(path)
    labels = []
    # <button ...>NHÃN</button>  (1 dòng hoặc nhiều dòng, nội dung chữ thuần)
    for m in re.finditer(r'<button\b[^>]*>(.*?)</button>', src, re.S):
        txt = re.sub(r'<[^>]+>', ' ', m.group(1))
        txt = re.sub(r'\{[^{}]*\}', ' ', txt)
        txt = re.sub(r'\s+', ' ', txt).strip()
        if txt and ACTION.search(txt):
            labels.append(txt[:60])
    if labels:
        rows[name] = sorted(set(labels))
print(f"{'MÀN HÌNH':42} SỐ NÚT THAO TÁC")
print("-"*90)
total = 0
for k, v in sorted(rows.items(), key=lambda x: -len(x[1])):
    print(f"{k:42} {len(v)}")
    for l in v: print(f"      · {l}")
    total += len(v)
print("-"*90)
print(f"TỔNG: {total} nút thao tác trên {len(rows)} file")
