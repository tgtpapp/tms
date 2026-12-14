#!/usr/bin/env python3
"""
Kiểm kê nút thao tác trong giao diện TMS — Issue #311.

SỬA LỖI PHƯƠNG PHÁP (bản trước):
  Bản cũ dùng `sorted(set(labels))` ⇒ GỘP các nút trùng nhãn và chỉ báo cáo
  "số nhãn duy nhất", rồi ghi nhầm đó là "tổng số nút". Ví dụ Sell.tsx có 66 lần
  xuất hiện nhãn nhưng set() chỉ còn 65.

Bản này:
  - Đếm TỪNG LẦN XUẤT HIỆN (mỗi thẻ <button> và mỗi control tương đương là 1 dòng).
  - Quét ĐỆ QUY toàn bộ web/src (screens, components, và mọi thư mục con).
  - Nhận diện cả nút có NHÃN ĐỘNG ({...} nội suy), ICON BUTTON (aria-label/title),
    và control tương đương về hành vi: <a class=btn>, <label> bọc input file,
    <input type=submit>.
  - Xuất danh sách chi tiết: file, dòng, nhãn, loại, loại thao tác.
  - Báo cáo RIÊNG: tổng số nút thực tế  |  số nhãn duy nhất.

Chạy:  python3 docs/kiem-toan-311-inventory.py [--csv out.csv] [--md out.md]
Cần chạy từ thư mục web/ (nơi có src/).
"""
import argparse
import csv
import os
import re
import sys
from collections import Counter, defaultdict

ROOT = 'src'

# Động từ nghiệp vụ ⇒ loại thao tác. Thứ tự quan trọng: khớp cụ thể trước.
ACTION_RULES = [
    (r'\bXó?a\b|Xoá', 'XOA'),
    (r'\bSửa\b|Chỉnh', 'SUA'),
    (r'\bThêm\b|Tạo mới|\+ Thêm', 'THEM'),
    (r'\bLưu\b|Cập nhật|Ghi lại', 'LUU'),
    (r'\bHủy\b|Huỷ|Bỏ qua|Đóng', 'HUY'),
    (r'Duyệt|Từ chối|Phê duyệt', 'DUYET'),
    (r'\bIn\b|In vé|In lệnh|In lại|In phơi|In K80|In / lưu PDF', 'IN'),
    (r'Nhập|Import|⬆|Tải lên', 'NHAP'),
    (r'Xuất|Export|⬇', 'XUAT'),
    (r'Phân công|Xếp xe|Gán|Chuyển ghế|Dời|Đổi ghế', 'DIEU_PHOI'),
    (r'Khôi phục|Restore|Mở khóa|Kích hoạt', 'KHOI_PHUC'),
    (r'Khóa|Tạm dừng|Thu hồi', 'KHOA'),
    (r'Đồng bộ|Sync', 'DONG_BO'),
    (r'Sao lưu|Backup', 'SAO_LUU'),
    (r'Gửi|Giao', 'GUI'),
    (r'Xác nhận|Đồng ý|OK', 'XAC_NHAN'),
]

# QUAN TRỌNG: <button> lồng nhau có thật trong mã này (menu có nút con, tab có nút con).
# Regex non-greedy `(.*?)</button>` sẽ dừng ở thẻ ĐÓNG ĐẦU TIÊN ⇒ nuốt mất nút con và
# báo thiếu. Bản này quét thẻ mở rồi tự cân ngoặc để lấy đúng phần thân.
# KHÔNG dùng regex `[^>]*>` để tìm thẻ mở: thuộc tính React hay chứa `=>`
# (onClick={() => ...}) nên `[^>]*` dừng sớm giữa thẻ và bị bỏ sót nút.
# Hàm dưới theo dõi độ sâu ngoặc nhọn và trạng thái chuỗi, chỉ nhận '>' ở mức ngoài.
def iter_open_buttons(src: str):
    for m in re.finditer(r'<button\b', src):
        i, depth, quote, prev = m.end(), 0, None, ''
        while i < len(src):
            c = src[i]
            if quote:
                if c == quote and prev != '\\':
                    quote = None
            elif c in '\'"`':
                quote = c
            elif c == '{':
                depth += 1
            elif c == '}':
                depth -= 1
            elif c == '>' and depth == 0:
                yield m.start(), src[m.start():i + 1]
                break
            prev = c
            i += 1

RE_BUTTON = re.compile(r'<button\b([^>]*)>(.*?)</button>', re.S)
RE_A_BTN = re.compile(r'<(a)\b([^>]*className="[^"]*\bbtn\b[^"]*"[^>]*)>(.*?)</\1>', re.S)
RE_INPUT_SUBMIT = re.compile(r'<input\b([^>]*type="submit"[^>]*)/?>', re.S)
RE_LABEL_FILE = re.compile(r'<label\b([^>]*)>(.*?)</label>', re.S)
RE_ARIA = re.compile(r'aria-label="([^"]*)"')
RE_TITLE = re.compile(r'title="([^"]*)"')


def line_of(src: str, pos: int) -> int:
    return src.count('\n', 0, pos) + 1


def clean_label(raw: str) -> tuple[str, bool]:
    """Trả (nhãn đã làm sạch, có_nội_suy). Giữ dấu hiệu nhãn động."""
    has_expr = bool(re.search(r'\{', raw))
    txt = re.sub(r'<[^>]+>', ' ', raw)          # bỏ thẻ con
    # thay biểu thức {...} bằng ⟨động⟩ để KHÔNG mất nút, nhưng đánh dấu là động
    txt = re.sub(r'\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}', ' ⟨động⟩ ', txt)
    txt = re.sub(r'&amp;', '&', txt)
    txt = re.sub(r'\s+', ' ', txt).strip()
    return txt, has_expr


def action_of(label: str) -> str:
    for pat, kind in ACTION_RULES:
        if re.search(pat, label, re.I):
            return kind
    return ''


def scan_file(path: str):
    src = open(path, encoding='utf-8').read()
    rows = []

    def add(pos, label, kind, has_expr, via):
        label = label or ''
        if not label:
            label = '(không nhãn)'
        rows.append({
            'file': path.replace('\\', '/'),
            'line': line_of(src, pos),
            'label': label,
            'kind': kind,
            'dynamic': 'yes' if has_expr else 'no',
            'via': via,
            'action': action_of(label),
        })

    for start, opentag in iter_open_buttons(src):
        # Lấy thân nút bằng cách đếm độ sâu <button>/</button> để xử lý nút lồng nhau.
        i = start + len(opentag)
        depth, end = 1, None
        # Thẻ TỰ ĐÓNG `<button ... />` có thật trong mã (nút icon). Đếm là 1 nút, thân rỗng.
        if opentag.rstrip().endswith('/>'):
            depth, end = 0, i
        tag = re.compile(r'</?button\b[^>]*>', re.S)
        if depth > 0:
            for t in tag.finditer(src, i):
                depth += -1 if t.group(0).startswith('</') else 1
                if depth == 0:
                    end = t.start()
                    break
        if end is None:
            continue
        attrs = opentag[len('<button'):-1]
        inner = src[i:end]
        label, dyn = clean_label(inner)
        via = 'button'
        if not label.strip() or label.strip() == '⟨động⟩':
            aria = RE_ARIA.search(attrs) or RE_TITLE.search(attrs)
            if aria:
                label = f'[aria] {aria.group(1)}'
                dyn = False
                via = 'button+aria'
        add(start, label, 'button', dyn, via)

    for m in RE_A_BTN.finditer(src):
        label, dyn = clean_label(m.group(3))
        add(m.start(), label, 'a.btn', dyn, 'a.btn')

    for m in RE_INPUT_SUBMIT.finditer(src):
        val = re.search(r'value="([^"]*)"', m.group(1))
        add(m.start(), val.group(1) if val else 'submit', 'input[type=submit]', False, 'input')

    # <label> bọc input file = nút "Tải lên" trên thực tế
    for m in RE_LABEL_FILE.finditer(src):
        if 'type="file"' in m.group(2):
            label, dyn = clean_label(m.group(2))
            add(m.start(), label or '(tải tệp)', 'label+file', dyn, 'label')

    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--csv', default='')
    ap.add_argument('--md', default='')
    args = ap.parse_args()

    if not os.path.isdir(ROOT):
        sys.exit(f'Không thấy {ROOT}/ — chạy script từ thư mục web/')

    all_rows = []
    for dirpath, _dirs, files in os.walk(ROOT):      # ĐỆ QUY
        for f in sorted(files):
            if f.endswith(('.tsx', '.ts')):
                all_rows.extend(scan_file(os.path.join(dirpath, f)))

    # ---- Tổng hợp
    total = len(all_rows)
    action_rows = [r for r in all_rows if r['action']]
    uniq_labels = len({r['label'] for r in all_rows})
    uniq_action_labels = len({r['label'] for r in action_rows})
    dyn = sum(1 for r in all_rows if r['dynamic'] == 'yes')

    print('=' * 78)
    print('KIỂM KÊ NÚT THAO TÁC — TMS (Issue #311)')
    print('=' * 78)
    print(f'Tổng số control phát hiện (mỗi lần xuất hiện) : {total}')
    print(f'  trong đó có hành vi nghiệp vụ               : {len(action_rows)}')
    print(f'  nhãn ĐỘNG (nội suy bằng biểu thức)          : {dyn}')
    print(f'Số NHÃN DUY NHẤT (không phải số nút)         : {uniq_labels}')
    print(f'  nhãn duy nhất của nút nghiệp vụ            : {uniq_action_labels}')
    print(f'Chênh lệch nút thực tế − nhãn duy nhất       : {total - uniq_labels}')
    by_kind = Counter(r['kind'] for r in all_rows)
    print('Theo loại control:', dict(sorted(by_kind.items())))
    print()

    by_file = defaultdict(list)
    for r in all_rows:
        by_file[r['file']].append(r)
    print(f'{"FILE":52} {"TỔNG":>5} {"NGHIỆP VỤ":>9}')
    print('-' * 78)
    for f, rs in sorted(by_file.items(), key=lambda x: -len(x[1])):
        print(f'{f:52} {len(rs):5d} {sum(1 for r in rs if r["action"]):9d}')

    print()
    print('THEO LOẠI THAO TÁC:')
    for k, v in sorted(Counter(r['action'] for r in action_rows).items(),
                       key=lambda x: -x[1]):
        if k:
            print(f'  {k:14} {v:4d}')

    if args.csv:
        with open(args.csv, 'w', newline='', encoding='utf-8-sig') as fh:
            w = csv.DictWriter(fh, fieldnames=['file', 'line', 'label', 'kind',
                                               'dynamic', 'via', 'action'])
            w.writeheader()
            w.writerows(all_rows)
        print(f'\nĐã ghi chi tiết {total} dòng: {args.csv}')

    if args.md:
        with open(args.md, 'w', encoding='utf-8') as fh:
            fh.write('# Kiểm kê nút thao tác (Issue #311)\n\n')
            fh.write(f'- Tổng control: **{total}**\n')
            fh.write(f'- Có hành vi nghiệp vụ: **{len(action_rows)}**\n')
            fh.write(f'- Nhãn động: **{dyn}**\n')
            fh.write(f'- Nhãn duy nhất: **{uniq_labels}** '
                     f'(không phải số nút)\n\n')
            fh.write('| File | Tổng | Nghiệp vụ |\n| --- | ---: | ---: |\n')
            for f, rs in sorted(by_file.items(), key=lambda x: -len(x[1])):
                fh.write(f'| `{f}` | {len(rs)} | '
                         f'{sum(1 for r in rs if r["action"])} |\n')
        print(f'Đã ghi bảng tổng hợp: {args.md}')


if __name__ == '__main__':
    main()
