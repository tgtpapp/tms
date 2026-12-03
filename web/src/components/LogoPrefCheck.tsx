// Ô "Chèn logo chìm vào văn bản" (mặc định bật). LogoDocCheck: theo từng văn bản (lưu cùng văn bản).
// LogoPrefCheck: tùy chọn chung trên máy, dùng cho các bản in không có bản ghi (chấm công, bảng lương, lý lịch…).
import { useBrand } from '../lib/brand';
import { setLogoPref, useLogoPref } from '../lib/logoPref';

export function LogoDocCheck({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const b = useBrand();
  return (
    <label className="check"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /> Chèn logo chìm vào văn bản
      {b && !b.logo && <small className="muted"> (công ty chưa có logo: Cấu hình › Thông tin công ty)</small>}</label>
  );
}

export function LogoPrefCheck() {
  const on = useLogoPref();
  return <LogoDocCheck on={on} onChange={setLogoPref} />;
}
