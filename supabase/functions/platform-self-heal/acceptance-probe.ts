// SA05 LIVE ACCEPTANCE PROBE (CLAUDE.md §20.5) — nhánh nghiệm thu có kiểm soát 2026-12-27.
// File tạm thời chứa một lỗi kiểu dữ liệu cố ý để CI thất bại, làm bằng chứng đầu vào
// cho lần chạy self-heal live; worker sẽ tự sửa trong lượt nghiệm thu.
export const ACCEPTANCE_PROBE_VERSION: string = "L3-6-probe";
