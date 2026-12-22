#!/usr/bin/env python3
"""Tóm tắt lỗi Playwright từ báo cáo JSON thành annotation ngắn, đọc được qua API.

Mục đích: annotation của reporter 'github' bị GitHub cắt ở ~4KB (mất call-site khi
browser logs dài). Script đọc test-results/ket-qua.json (reporter 'json') và in:
  - vị trí test + vị trí lỗi (error.location = dòng spec của lệnh đang chờ khi timeout)
  - chuỗi bước (API step) kèm thời lượng; bước cuối là call-site nghi treo
  - 3 attachment cuối (ảnh chụp) để biết test đã đi tới đoạn nào
  - thông báo lỗi (đã bỏ ANSI và phần "Browser logs" dài)
Mỗi phần là một dòng ::error:: ngắn (dưới 4000 ký tự) nên không bị cắt.
Cấu trúc xác minh trên @playwright/test 1.65.1: specs[].tests[].results[] có
error{message, stack, location, snippet} + steps[{title, duration, steps, error}].
"""
import json
import os
import re
import sys
from urllib.parse import quote

ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def vi_tri(loc, fallback=""):
    if loc and (loc.get("file") or loc.get("line")):
        duong = (loc.get("file") or fallback or "?").replace("/home/runner/work/tms/tms/", "")
        return f"{duong}:{loc.get('line', '?')}:{loc.get('column', '?')}"
    return fallback or "?"


def lam_gon(text):
    return ANSI.sub("", (text or "").strip())


def thu_thap_buoc(steps, duong_dan):
    """Trả về danh sách bước phẳng (đệ quy) theo thứ tự chạy."""
    ket_qua = []
    for s in steps or []:
        duong_dan_con = duong_dan + [s.get("title") or "?"]
        loi = s.get("error") or {}
        ket_qua.append({
            "title": " > ".join(duong_dan_con),
            "loc": vi_tri(s.get("location"), "(không ghi nguồn)"),
            "duration": s.get("duration"),
            "loi_loc": vi_tri(loi.get("location")),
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

    def duyet(suite, tep_suite=""):
        tep_hien_tai = suite.get("file") or suite.get("title") or tep_suite
        for spec in suite.get("specs") or []:
            for t in spec.get("tests") or []:
                for r in t.get("results") or []:
                    if r.get("status") not in ("failed", "timedOut"):
                        continue
                    buoc = thu_thap_buoc(r.get("steps"), [])
                    anh_cuoi = [
                        (a.get("path") or a.get("name") or "?").replace(
                            "/home/runner/work/tms/tms/", "")
                        for a in (r.get("attachments") or [])
                        if (a.get("contentType") or "").startswith("image/")
                    ]
                    # Console của trang đi vào attachments tên 'stdout'/'stderr' (body base64).
                    import base64
                    log_trang = []
                    for a in (r.get("attachments") or []):
                        if a.get("name") in ("stdout", "stderr") and a.get("body"):
                            try:
                                log_trang.extend(lam_gon(base64.b64decode(a["body"]).decode("utf-8", "replace")).split("\n"))
                            except Exception:
                                pass
                    log_trang = [d for d in log_trang if d.strip()]
                    cac_loi.append({
                        "file": vi_tri(spec.get("location"), tep_hien_tai),
                        "title": spec.get("title") or "?",
                        "project": t.get("projectId") or "?",
                        "timeout": t.get("timeout"),
                        "status": r.get("status"),
                        "vi_tri_loi": vi_tri((r.get("error") or {}).get("location"), ""),
                        "tuyentinh": (r.get("error") or {}).get("stack") or "",
                        "thong_bao": "; ".join(
                            m for m in [lam_gon((r.get("error") or {}).get("message"))]
                            + [lam_gon(e.get("message")) for e in (r.get("errors") or []) if lam_gon(e.get("message"))]
                            if m
                        ),
                        "buoc_cuoi": buoc[-8:],
                        "anh_cuoi": anh_cuoi[-3:],
                        "log_trang": [d for d in log_trang if "e2e-geo" in d or "Error" in d or "error" in d][-4:],
                    })
        for con in suite.get("suites") or []:
            duyet(con, tep_hien_tai)

    for s in bao_cao.get("suites") or []:
        duyet(s)

    if not cac_loi:
        print("Không có lỗi nào trong báo cáo JSON (test có thể bị chặn trước khi ghi báo cáo).")
        return 0

    tong_tat = []
    for loi in cac_loi:
        # GitHub giữ tối đa ~10 annotation lỗi mỗi job → in NGUYÊN 4 dòng sau, theo thứ tự
        # ưu tiên: chuỗi bước (định vị lệnh đang treo) → header → thông báo lỗi → ảnh.
        buoc_cuoi_cung = loi["buoc_cuoi"][-1] if loi["buoc_cuoi"] else None
        if loi["buoc_cuoi"]:
            cac_dong = []
            for b in loi["buoc_cuoi"][-6:]:
                tieu_de = b["title"]
                if len(tieu_de) > 200:
                    tieu_de = tieu_de[:200] + "…"
                if b["duration"] is not None and b["duration"] < 0:
                    thoi_gian = "đang chạy — BỊ TREO"
                elif b["duration"] is None:
                    thoi_gian = "không ghi"
                else:
                    thoi_gian = f"{b['duration']}ms"
                dong = f"- {tieu_de} — {b['loc']} ({thoi_gian})"
                if b["loi_loc"] not in ("(không ghi nguồn)", "?", ""):
                    dong += f" lỗi tại {b['loi_loc']}"
                cac_dong.append(dong)
            dong_error("Chuỗi bước cuối (BƯỚC ĐANG CHẠY = vị trí treo):\n" + "\n".join(cac_dong))

        dau = (
            f"E2E thất bại [{loi['project']}] {loi['file']} « {loi['title']} »"
            f" (status={loi['status']}, timeout={loi['timeout']}ms)"
        )
        if loi["vi_tri_loi"] and loi["vi_tri_loi"] != "?":
            dau += f" — LỆNH ĐANG CHỜ khi hết giờ: {loi['vi_tri_loi']}"
        dong_error(dau)

        if loi["thong_bao"]:
            # Bỏ phần "Browser logs" (chiếm trọn 4KB annotation của reporter github).
            phan_chinh = loi["thong_bao"].split("Browser logs:")[0].strip()
            dong_error(f"Thông báo lỗi: {phan_chinh}")
        if loi["anh_cuoi"]:
            dong_error("Ảnh milestone cuối (thứ tự trong test): " + ", ".join(loi["anh_cuoi"]))
        for dong in loi.get("log_trang") or []:
            if len(dong) > 900:
                dong = dong[:900] + "…"
            dong_error("Log trang: " + dong)
        if buoc_cuoi_cung is not None:
            tong_tat.append(
                f"- [{loi['project']}] `{loi['file']}` — {loi['title']} ({loi['status']})"
                f" — bước đang chạy: {buoc_cuoi_cung['title']}"
            )
        else:
            tong_tat.append(f"- [{loi['project']}] `{loi['file']}` — {loi['title']} ({loi['status']})")

    duong_dan_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if duong_dan_summary:
        with open(duong_dan_summary, "a", encoding="utf-8") as f:
            f.write("## Tóm tắt lỗi kiểm thử giao diện (đọc từ báo cáo JSON)\n")
            f.write("\n".join(tong_tat) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
