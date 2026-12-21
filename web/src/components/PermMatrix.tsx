// Bảng phân quyền như app cũ: mỗi dòng 1 màn hình, cột Xem / Thêm / Sửa / Xóa / Xem tất cả, cột "Tất cả dòng"; ô không có nghĩa để gạch (—).
// Xem = mở mục (dữ liệu theo người: chỉ của chính mình); Xem tất cả = thấy dữ liệu của mọi người.
// inherited: các ô có từ nhóm (đánh dấu; bỏ tích = chặn riêng người đó). allowed: ô người đang thao tác được cấp (không cấp vượt quyền mình; bỏ tích luôn được).
export const SCREENS: [string, string][] = [
  ['sell', 'Bán vé'], ['sell_admin', 'Vé đã hủy (sửa / xóa)'], ['parcel', 'Gửi hàng'], ['charter', 'Hợp đồng vận chuyển'], ['trip', 'Điều hành'], ['order', 'Cấp lệnh vận chuyển'], ['safety', 'Giám sát ATGT'], ['route', 'Tuyến'], ['fare', 'Bảng giá vé'],
  ['repair', 'Sửa chữa'], ['fuel', 'Nhiên liệu'], ['report', 'Báo cáo'], ['km', 'Km xe'], ['vehicle', 'Xe'], ['staff', 'Lái xe & nhân viên'],
  ['labor', 'Hợp đồng lao động'], ['timesheet', 'Bảng chấm công'], ['salary', 'BHXH & lương chuyển khoản'], ['branch', 'Chi nhánh'], ['office', 'Phòng vé'], ['doc', 'Văn bản'],
  ['archive', 'Lưu trữ hồ sơ'], ['user', 'Người dùng'], ['role', 'Vai trò (phân quyền)'], ['settings', 'Cấu hình'], ['audit', 'Nhật ký'],
];
export const ACTS: [string, string][] = [['view', 'Xem'], ['add', 'Thêm'], ['edit', 'Sửa'], ['delete', 'Xóa'], ['view_all', 'Xem tất cả']];
/** Ô có mã quyền riêng (không theo dạng màn hình.thao tác) */
const ALIAS: Record<string, string> = { 'sell_admin.edit': 'sell_admin.cancelled' };
export const permCode = (s: string, a: string) => ALIAS[`${s}.${a}`] ?? `${s}.${a}`;

export function PermMatrix({ catalog, value, onChange, allowed, inherited, readOnly }: {
  catalog: Set<string>; value: Set<string>; onChange: (v: Set<string>) => void; allowed: (code: string) => boolean;
  inherited?: Set<string>; readOnly?: boolean;
}) {
  const on = (c: string) => value.has(c);
  const can = (c: string) => !readOnly && catalog.has(c) && (allowed(c) || value.has(c) || !!inherited?.has(c));
  const set = (codes: string[], v: boolean) => {
    const next = new Set(value);
    for (const c of codes) if (can(c) && (!v || allowed(c) || inherited?.has(c))) { if (v) next.add(c); else next.delete(c); }
    onChange(next);
  };
  const rowCodes = (s: string) => ACTS.map(([a]) => permCode(s, a)).filter((c) => catalog.has(c));
  const colCodes = (a: string) => SCREENS.map(([s]) => permCode(s, a)).filter((c) => catalog.has(c));
  const all = (codes: string[]) => codes.length > 0 && codes.every(on);
  return (
    <div className="table-wrap">
      <table className="plist perm-matrix">
        <thead><tr>
          <th>Màn hình / chức năng</th>
          {ACTS.map(([a, l]) => (
            <th key={a} className="c">{l}<br />
              <input type="checkbox" aria-label={`Tất cả cột ${l}`} disabled={readOnly} checked={all(colCodes(a))} onChange={(e) => set(colCodes(a), e.target.checked)} /></th>
          ))}
          <th className="c">Tất cả dòng</th>
        </tr></thead>
        <tbody>
          {SCREENS.map(([s, label]) => (
            <tr key={s}>
              <td>{label}</td>
              {ACTS.map(([a, l]) => {
                const c = permCode(s, a);
                if (!catalog.has(c)) return <td key={a} className="c muted">—</td>;
                return (
                  <td key={a} className={`c${inherited?.has(c) ? (on(c) ? ' inh' : ' deny') : on(c) && inherited ? ' own' : ''}`}
                      title={inherited?.has(c) ? (on(c) ? 'Có từ nhóm' : 'Có từ nhóm nhưng đã bỏ riêng người này') : inherited && on(c) ? 'Quyền riêng' : !allowed(c) ? 'Bạn không có quyền này nên không cấp được' : ''}>
                    <input type="checkbox" aria-label={`${label}: ${l}`} checked={on(c)} disabled={!can(c)} onChange={(e) => set([c], e.target.checked)} />
                  </td>
                );
              })}
              <td className="c"><input type="checkbox" aria-label={`${label}: tất cả`} disabled={readOnly} checked={all(rowCodes(s))} onChange={(e) => set(rowCodes(s), e.target.checked)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="item-head" style={{ marginTop: 18 }}>
        <h3>Quyền trợ lý AI</h3>
        <span className="small muted">Quyền tra cứu và phân tích dữ liệu chỉ có hiệu lực khi được cấp ở phạm vi toàn nhà xe; quyền module và RLS vẫn áp dụng.</span>
      </div>
      <div className="table-wrap">
        <table className="plist perm-matrix">
          <thead><tr><th>Chức năng AI</th><th className="c">Cấp quyền</th></tr></thead>
          <tbody>
            {([
              ['ai.use', 'Sử dụng Hỏi AI'],
              ['ai.data.view', 'Tra cứu dữ liệu nhà xe'],
              ['ai.analyze', 'Phân tích, so sánh và tổng hợp dữ liệu'],
              ['support.code_request', 'Đề xuất AI sửa mã nguồn (Super Admin duyệt)'],
            ] as [string, string][]).map(([code, label]) => (
              <tr key={code}>
                <td>{label}</td>
                <td className={`c${inherited?.has(code) ? (on(code) ? ' inh' : ' deny') : on(code) && inherited ? ' own' : ''}`}
                    title={inherited?.has(code) ? (on(code) ? 'Có từ nhóm' : 'Có từ nhóm nhưng đã bỏ riêng người này') : inherited && on(code) ? 'Quyền riêng' : !allowed(code) ? 'Bạn không có quyền này nên không cấp được' : ''}>
                  {catalog.has(code)
                    ? <input type="checkbox" aria-label={label} checked={on(code)} disabled={!can(code)} onChange={(e) => set([code], e.target.checked)} />
                    : <span className="muted">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Nút nhanh dưới bảng: Tích tất cả / Chỉ xem / Bỏ hết. */
export function quick(kind: 'all' | 'view' | 'none', catalog: Set<string>, allowed: (c: string) => boolean): Set<string> {
  if (kind === 'none') return new Set();
  return new Set([...catalog].filter((c) => allowed(c) && (kind === 'all' || c.endsWith('.view') || c.endsWith('.view_all'))));
}
