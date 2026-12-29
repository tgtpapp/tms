#!/usr/bin/env python3
"""Sinh src/iconPacks.css: mỗi icon (fi-rr-<tên>) thành hình SVG vector lấy từ font Uicons của Flaticon.

Vì sao không dùng font trực tiếp: glyph dựa vào font tải về nên dễ hiện ô vuông □ hoặc sai hình khi font
chưa tải/bị chặn. Ở đây mỗi icon là một SVG (mask CSS, tô bằng màu chữ), không phụ thuộc font lúc chạy.

Chạy lại khi thêm icon mới (cần fonttools + brotli để đọc woff2):
  PYTHONPATH=<thư mục chứa fonttools,brotli> python3 scripts/gen-icon-svgs.py
Không sửa tay src/iconPacks.css.
"""
import os
import re
import sys
import urllib.parse
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
UIC = os.path.join(WEB, 'node_modules/@flaticon/flaticon-uicons/css')
SRC = os.path.join(WEB, 'src')
# id bộ, file CSS gốc của Uicons, tiền tố lớp
PACKS = [
    ('outline', 'regular/straight.css', 'rs'),   # Nét mảnh hiện đại (mặc định)
    ('solid', 'solid/rounded.css', 'sr'),        # Đổ đầy rõ nét
    ('ai-neural', 'regular/rounded.css', 'rr'), # AI Neural — lớp hiển thị mạch nơ-ron được áp dụng trong styles.css
    ('colored', 'bold/rounded.css', 'br'),       # Đa sắc phân nhóm
]


def icon_names():
    # Quét toàn bộ src cho cả hai kiểu dùng: class `fi-rr-<tên>` và mảng dữ liệu `icon: '<tên>'`.
    # Trước chỉ quét TenantShell cho `icon: '...'` nên bỏ sót icon mẫu trong IconPackSettings (calendar).
    found = set()
    for root, _, files in os.walk(SRC):
        for f in files:
            if f.endswith(('.ts', '.tsx')):
                text = open(os.path.join(root, f), encoding='utf-8').read()
                found.update(re.findall(r'fi-rr-([a-z0-9-]+)', text))
                found.update(re.findall(r"icon: '([a-z0-9-]+)'", text))
    return sorted(found)


def glyph(font, cp):
    cm = font.getBestCmap()
    if cp not in cm:
        return None
    gs = font.getGlyphSet()
    asc, desc, upm = font['hhea'].ascent, font['hhea'].descent, font['head'].unitsPerEm
    pen = SVGPathPen(gs, ntos=lambda v: ('%.1f' % v).rstrip('0').rstrip('.'))
    gs[cm[cp]].draw(TransformPen(pen, (1, 0, 0, -1, 0, asc)))   # lật trục y cho đúng chiều SVG
    return pen.getCommands(), upm, asc - desc


def main():
    names = icon_names()
    if not names:
        sys.exit('không tìm thấy tên icon nào trong src')
    vars_css, rules = [], []
    for pid, css_file, prefix in PACKS:
        txt = open(os.path.join(UIC, css_file), encoding='utf-8').read()
        woff2 = re.findall(r'url\(\.\./([^)]+\.woff2)\)', txt)[0]
        font = TTFont(os.path.join(UIC, woff2))
        for n in names:
            m = re.search(r'\.fi-%s-%s:before\{content:"\\(f[0-9a-f]{3})"\}' % (prefix, re.escape(n)), txt)
            if not m:
                sys.exit(f'thiếu glyph {pid}/{n} trong {css_file}')
            g = glyph(font, int(m.group(1), 16))
            if g is None:
                sys.exit(f'font {pid} không có glyph cho {n}')
            d, upm, h = g
            svg = f"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 {upm} {h}'><path d='{d}'/></svg>"
            uri = 'url("data:image/svg+xml,' + urllib.parse.quote(svg, safe=" /:=,.-'_()") + '")'
            var = f'--ipm-{pid}-{n}'
            vars_css.append(f'{var}:{uri}')
            sels = [f'html[data-icon-pack="{pid}"] .fi-rr-{n}:before', f'[data-ip-prev="{pid}"] .fi-rr-{n}:before']
            if pid == 'outline':  # mặc định khi chưa chọn bộ nào
                sels.append(f'html .fi-rr-{n}:before')
            rules.append(f'{",".join(sels)}{{-webkit-mask:var({var}) center/contain no-repeat;mask:var({var}) center/contain no-repeat}}')
        print(f'{pid}: {len(names)}/{len(names)} icon là SVG')

    header = (
        '/* Bộ icon theo tài khoản — sinh bởi web/scripts/gen-icon-svgs.py, không sửa tay.\n'
        '   Hình lấy từ font Uicons (Flaticon) rồi chuyển thành SVG vector: không phụ thuộc font, không hiện ô vuông.\n'
        '   Màu icon = màu chữ (currentColor). Thẻ chọn bộ dùng [data-ip-prev]; giao diện dùng html[data-icon-pack]. */\n'
    )
    base = '.fi[class*="fi-rr-"]::before{content:"";display:block;width:1em;height:1em;background:currentColor}\n'
    out = header + ':root{' + ';'.join(vars_css) + '}\n' + base + '\n'.join(rules) + '\n'
    open(os.path.join(SRC, 'iconPacks.css'), 'w', encoding='utf-8').write(out)
    print('ghi src/iconPacks.css', len(out), 'byte')


if __name__ == '__main__':
    main()
