#!/usr/bin/env python3
"""Tóm tắt lỗi Playwright từ báo cáo JSON thành annotation ngắn, đọc được qua API.

Mục đích: annotation của reporter 'github' bị GitHub cắt ở ~4KB (mất call-site khi
browser logs dài). Script này đọc test-results/ket-qua.json (reporter 'json') và in:
  - vị trí test (file:line) + project
  - chuỗi bước cuối cùng (API step) kèm vị trí source và thời lượng — chính là call-site bị treo
  - 3 attachment cuối (ảnh chụp milestone) để biết test đã đi tới đoạn nào
  - đoạn đầu thông báo lỗi (trước phần "Browser logs" dài)
Mỗi phần là một dòng ::error:: ngắn (dưới 4000 ký tự) nên không bị cắt.
"""
import json
import os
import sys
from urllib.parse import quote


def ten_file_duong_dan(loc):
    if not loc:
        return "?"
    path = loc.get("file") or "?"
    return f"{path}:{loc.get('line', '?')}"


def thu_thap_buoc(steps, duong_dan):
    """Trả về danh sách bước phẳng (đệ quy) theo thứ tự chạy."""
    ket_qua = []
    for s in steps or []:
        duong_dan_con = duong_dan + [s.get("title") or "?"]
        ket_qua.append({
            "title": " > ".join(duong_dan_con),
            "loc": ten_file_duong_dan(s.get("location")),
            "duration": s.get("duration", 0),
            "error": (s.get("error") or {}).get("message"),
            "steps": s.get("steps") or [],
        })
        ket_qua.extend(thu_thap_buoc(s.get("steps"), duong_dan_con))
    return ket_qua


def dong_error(noi_dung):
    """In dòng ::error:: an toàn (mã hóa % để giữ newline, không vượt 4000 ký tự)."""
    noi_dung = (noi_dung or "").strip()
    if not noi_dung:
        return
    if len(noi_dung) > 3800:
        noi_dung = noi_dung[:3800] + "…"
    print(f"::error::{quote(noi_dung, safe='')}")


def main():
    if len(sys.argv) < 2:
        print("Cần đường dẫn tới ket-qua.json", file=sys.stderr)
        return 0
    try:
        with open(sys.argv[1], encoding="utf-8") as f:
            bao_cao = json.load(f)
    except Exception as loi:
        dong_error(f"Không đọc được báo cáo JSON: {loi}")
        return 0

    cac_loi = []

    def duyet(suite):
        for spec in suite.get("specs") or []:
            for t in spec.get("tests") or []:
                for r in t.get("results") or []:
                    if r.get("status") not in ("failed", "timedOut"):
                        continue
                    buoc = thu_thap_buoc(r.get("steps"), [])
                    buoc_chay = [b for b in buoc if b["duration"] is not None]
                    anh_cuoi = [
                        a.get("path") or a.get("name") or "?"
                        for a in (r.get("attachments") or [])
                        if (a.get("contentType") or "").startswith("image/")
                    ]
                    cac_loi.append({
                        "file": ten_file_duong_dan(spec.get("location")),
                        "title": spec.get("title") or "?",
                        "project": t.get("projectId") or "?",
                        "timeout": t.get("timeout"),
                        "status": r.get("status"),
                        "error": (r.get("error") or {}).get("message")
                            or "; ".join((e.get("message") or "") for e in (r.get("errors") or [])),
                        "buoc_cuoi": buoc_chay[-8:],
                        "anh_cuoi": anh_cuoi[-3:],
                    })
        for con in suite.get("suites") or []:
            duyet(con)

    for s in bao_cao.get("suites") or []:
        duyet(s)

    if not cac_loi:
        print("Không có lỗi nào trong báo cáo JSON (test có thể bị chặn trước khi ghi báo cáo).")
        return 0

    tong_tat = []
    for loi in cac_loi:
        # GitHub giới hạn ~10 annotation lỗi mỗi job → gộp mỗi test thành tối đa 4 dòng ::error::.
        cuoi = loi["buoc_cuoi"][-1] if loi["buoc_cuoi"] else None
        dau = (
            f"E2E thất bại [{loi['project']}] {loi['file']} « {loi['title']} »"
            f" (status={loi['status']}, timeout={loi['timeout']}ms)"
        )
        if cuoi:
            dau += f" — BƯỚC CUỐI: {cuoi['title']} tại {cuoi['loc']}"
        dong_error(dau)

        if loi["buoc_cuoi"]:
            cac_dong = []
            for b in loi["buoc_cuoi"]:
                tieu_de = b["title"]
                if len(tieu_de) > 220:
                    tieu_de = tieu_de[:220] + "…"
                cac_dong.append(f"- {tieu_de} — {b['loc']} ({b['duration']}ms)")
            dong_error("Chuỗi bước cuối (càng xuống càng gần vị trí treo):\n" + "\n".join(cac_dong))
        if loi["anh_cuoi"]:
            dong_error("Ảnh milestone cuối (thứ tự trong test): " + ", ".join(loi["anh_cuoi"]))
        if loi["error"]:
            # Bỏ phần "Browser logs" (chiếm trọn 4KB annotation của reporter github).
            phan_chinh = loi["error"].split("Browser logs:")[0]
            dong_error(f"Thông báo lỗi: {phan_chinh}")
        tong_tat.append(f"- [{loi['project']}] `{loi['file']}` — {loi['title']} ({loi['status']})")

    duong_dan_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if duong_dan_summary:
        with open(duong_dan_summary, "a", encoding="utf-8") as f:
            f.write("## Tóm tắt lỗi kiểm thử giao diện (đọc từ báo cáo JSON)\n")
            f.write("\n".join(tong_tat) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
