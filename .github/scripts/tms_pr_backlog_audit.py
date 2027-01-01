#!/usr/bin/env python3
"""Build a bounded, read-only inventory of open TMS PRs and CI revalidation targets."""
from __future__ import annotations
import argparse, json
from pathlib import Path
from typing import Any

CI_PATH = ".github/workflows/ci.yml"
AUTO_REPAIR_WORKFLOW_PATH = ".github/workflows/tms-ai-auto-repair.yml"

def parse_time(value: str | None) -> str:
    return value or ""

def audit(prs: list[dict[str, Any]], runs: list[dict[str, Any]], repository: str, merge_evidence: dict[str, Any] | None = None) -> dict[str, Any]:
    rows, dispatch = [], []
    for pr in sorted(prs, key=lambda x: int(x.get("number", 0))):
        head, base = pr.get("head") or {}, pr.get("base") or {}
        branch, sha = head.get("ref") or "", head.get("sha") or ""
        if pr.get("state") != "open":
            continue
        if not branch or branch == "main" or len(sha) != 40:
            rows.append({"number": pr.get("number"), "title": pr.get("title"), "base_ref": base.get("ref"), "status": "BLOCKED_INVALID_HEAD", "detail": "Thiếu branch/SHA hợp lệ."})
            continue
        ci_runs = [
            r for r in runs
            if r.get("path") == CI_PATH and r.get("head_branch") == branch
            and r.get("head_sha") == sha and r.get("event") in {"pull_request", "workflow_dispatch"}
        ]
        ci_runs.sort(key=lambda r: (parse_time(r.get("created_at")), int(r.get("run_number") or 0)), reverse=True)
        ci = ci_runs[0] if ci_runs else None
        ci_label = (
            "chưa có CI" if ci is None else
            "CI đang chạy" if ci.get("status") in {"queued", "in_progress", "waiting", "pending"} else
            "CI PASS" if ci.get("conclusion") == "success" else
            "CI chờ phê duyệt" if ci.get("conclusion") == "action_required" else
            "CI FAIL" if ci.get("conclusion") in {"failure", "timed_out", "startup_failure"} else
            "CI đã hủy" if ci.get("conclusion") == "cancelled" else
            f"CI {ci.get('conclusion') or ci.get('status')}"
        )
        ci_fields = {"ci_run": ci.get("html_url") if ci else None, "ci_conclusion": ci.get("conclusion") if ci else None, "ci_status": ci.get("status") if ci else None}
        if (head.get("repo") or {}).get("full_name") != repository or (base.get("repo") or {}).get("full_name") != repository:
            rows.append({"number": pr.get("number"), "title": pr.get("title"), "url": pr.get("html_url"), "base_ref": base.get("ref"), "branch": branch, "sha": sha, **ci_fields, "status": "BLOCKED_FORK_OR_EXTERNAL", "detail": f"Không tự sửa PR từ repository khác; {ci_label} trên đúng SHA."})
            continue
        if base.get("ref") != "main":
            rows.append({"number": pr.get("number"), "title": pr.get("title"), "url": pr.get("html_url"), "branch": branch, "sha": sha, "base_ref": base.get("ref"), "draft": bool(pr.get("draft")), **ci_fields, "status": "STACKED_BASE", "detail": f"PR đang target nhánh {base.get('ref')}; phải xử lý PR cha trước; {ci_label} trên đúng SHA."})
            continue
        repair_runs = [
            r for r in runs
            if r.get("path") == AUTO_REPAIR_WORKFLOW_PATH
            and (
                str(r.get("display_title") or r.get("name") or "").endswith(f"{branch} · {sha}")
                or (
                    str(r.get("display_title") or r.get("name") or "").endswith(branch)
                    and (
                        r.get("status") in {"queued", "in_progress", "waiting", "pending"}
                        or (ci is not None and parse_time(r.get("created_at")) >= parse_time(ci.get("created_at")))
                    )
                )
            )
        ]
        repair_runs.sort(key=lambda r: parse_time(r.get("created_at")), reverse=True)
        repair = repair_runs[0] if repair_runs else None
        is_draft = bool(pr.get("draft"))
        mergeable = pr.get("mergeable")
        merge_state = pr.get("mergeable_state") or "unknown"
        target = False
        detail = ""
        if repair and repair.get("status") in {"queued", "in_progress", "waiting", "pending"}:
            status, detail = "REPAIR_IN_PROGRESS", "Đang có worker tự sửa PR; không tạo lượt trùng."
        elif ci is None:
            status, detail, target = "CI_MISSING", "Chưa có CI cho đúng SHA hiện tại; yêu cầu chạy xác thực.", True
        elif ci.get("status") in {"queued", "in_progress", "waiting", "pending"}:
            status, detail = "CI_IN_PROGRESS", "CI của đúng SHA đang chạy."
        elif ci.get("conclusion") == "success":
            evidence = (merge_evidence or {}).get(str(pr.get("number")), {})
            review_decision = evidence.get("reviewDecision")
            checks_state = (evidence.get("statusCheckRollup") or {}).get("state")
            graphql_merge_state = evidence.get("mergeStateStatus")
            if is_draft:
                status, detail = "DRAFT_CI_PASS", "CI PASS đúng SHA; PR còn Draft."
            elif merge_state == "blocked":
                status, detail = "BLOCKED_REQUIRED_CHECKS_OR_REVIEW", "CI PASS nhưng GitHub báo còn required check/review hoặc branch protection chưa đạt."
            elif mergeable is False or merge_state == "dirty":
                status, detail = "BLOCKED_CONFLICT", "CI PASS nhưng GitHub báo có conflict; cần rebase/giải quyết trước khi merge."
            elif mergeable is True and merge_state == "clean":
                if graphql_merge_state != "CLEAN":
                    status, detail = "BLOCKED_MERGE_STATE_UNVERIFIED", f"CI PASS nhưng mergeStateStatus={graphql_merge_state or 'UNKNOWN'}; GitHub chưa xác nhận trạng thái merge sạch."
                elif review_decision == "CHANGES_REQUESTED":
                    status, detail = "BLOCKED_REVIEW_CHANGES_REQUESTED", "CI PASS nhưng reviewDecision=CHANGES_REQUESTED; phải xử lý review trước khi merge."
                elif review_decision != "APPROVED":
                    status, detail = "BLOCKED_REVIEW_REQUIRED", "CI PASS nhưng chưa có bằng chứng GraphQL reviewDecision=APPROVED."
                elif checks_state != "SUCCESS":
                    status, detail = "BLOCKED_REQUIRED_CHECKS_UNVERIFIED", f"CI PASS nhưng statusCheckRollup={checks_state or 'UNKNOWN'}; chưa đủ bằng chứng required checks."
                else:
                    status, detail = "READY_TO_MERGE", "CI PASS đúng SHA; reviewDecision=APPROVED; statusCheckRollup=SUCCESS; GitHub mergeable_state=clean."
            else:
                status, detail = "CI_PASS_MERGEABILITY_PENDING", "CI PASS đúng SHA; GitHub chưa xác nhận đầy đủ mergeability/review/required checks."
        elif ci.get("conclusion") == "action_required":
            status, detail = "CI_AWAITING_APPROVAL", "GitHub Actions chặn run để chờ phê duyệt thủ công; không tự vượt qua approval gate."
        elif ci.get("conclusion") == "cancelled":
            status, detail, target = "CI_CANCELLED_RETRY", "CI đúng SHA bị hủy; yêu cầu chạy lại để có kết quả xác thực hoàn chỉnh.", True
        elif ci.get("conclusion") in {"failure", "timed_out", "startup_failure"}:
            if repair and parse_time(repair.get("created_at")) >= parse_time(ci.get("created_at")):
                if repair.get("conclusion") == "failure":
                    status, detail = "REPAIR_BLOCKED", "Worker tự sửa gần nhất thất bại; cần xử lý blocker từ log, không lặp vô hạn."
                else:
                    status, detail, target = "REPAIR_NEEDS_REVALIDATION", "Đã có worker xử lý sau CI lỗi; chạy CI lại trên head hiện tại để xác nhận.", True
            else:
                status, detail, target = "CI_FAILED_RETRY", "CI đúng SHA thất bại nhưng chưa có worker xử lý tương ứng; kích hoạt lại CI để luồng PR Self-Healing hiện có tiếp nhận.", True
        else:
            status, detail = "CI_UNCLEAR", "CI có trạng thái chưa đủ bằng chứng; không tự kích hoạt sửa."
        if mergeable is False or merge_state == "dirty":
            if status not in {"BLOCKED_CONFLICT"}:
                detail += " Có dấu hiệu conflict; cần rebase/giải quyết conflict trước khi merge."
        rows.append({
            "number": pr.get("number"), "title": pr.get("title"), "url": pr.get("html_url"),
            "branch": branch, "sha": sha, "base_ref": base.get("ref"), "draft": is_draft, "mergeable": mergeable,
            "mergeable_state": merge_state, "ci_run": ci.get("html_url") if ci else None,
            "ci_status": ci.get("status") if ci else None, "ci_conclusion": ci.get("conclusion") if ci else None,
            "status": status, "detail": detail,
        })
        if target:
            dispatch.append({"number": pr.get("number"), "branch": branch, "sha": sha, "title": pr.get("title")})
    counts: dict[str, int] = {}
    for row in rows:
        counts[row["status"]] = counts.get(row["status"], 0) + 1
    return {"repository": repository, "open_pr_count": len(rows), "open_main_pr_count": sum(1 for row in rows if row.get("base_ref") == "main"), "counts": counts, "prs": rows, "dispatch": dispatch}

def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--prs", required=True); p.add_argument("--runs", required=True)
    p.add_argument("--repository", required=True); p.add_argument("--output", required=True)
    p.add_argument("--dispatch-output", required=True); p.add_argument("--summary", required=True)
    p.add_argument("--merge-evidence", default=None)
    a = p.parse_args()
    evidence = json.loads(Path(a.merge_evidence).read_text()) if a.merge_evidence else {}
    result = audit(json.loads(Path(a.prs).read_text()), json.loads(Path(a.runs).read_text()), a.repository, evidence)
    Path(a.output).write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    Path(a.dispatch_output).write_text(json.dumps(result["dispatch"], ensure_ascii=False, indent=2) + "\n")
    lines = ["## TMS — PR backlog audit", "", f"- Tổng PR đang mở được quét: **{result['open_pr_count']}**",
             f"- PR target trực tiếp `main`: **{result['open_main_pr_count']}**",
             f"- PR cần chạy/kiểm tra lại CI: **{len(result['dispatch'])}**", "", "| PR | Trạng thái | Draft | CI | Ghi chú |", "|---:|---|:---:|---|---|"]
    for row in result["prs"]:
        ci = row.get("ci_conclusion") or row.get("ci_status") or "chưa có"
        lines.append(f"| [#{row['number']}]({row.get('url') or ''}) | {row['status']} | {'Có' if row.get('draft') else 'Không'} | {ci} | {row['detail'].replace('|', '/')} |")
    lines += ["", "### Quy tắc", "- Quét mọi PR đang mở cùng repository; chỉ tự xác thực PR target `main`, PR stacked được báo riêng và PR từ fork không bị sửa.", "- CI lỗi được chuyển cho luồng `TMS AI Auto Repair CI` hiện có; audit không tạo agent sửa lỗi thứ hai.", "- Không tự merge, không deploy Production; CI PASS không tự động đồng nghĩa đủ mọi điều kiện merge."]
    Path(a.summary).write_text("\n".join(lines) + "\n")
    print(json.dumps({"open_pr_count": result["open_pr_count"], "open_main_pr_count": result["open_main_pr_count"], "dispatch_count": len(result["dispatch"]), "counts": result["counts"]}, ensure_ascii=False))

if __name__ == "__main__":
    main()
