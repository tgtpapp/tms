// Ô "Chèn logo chìm vào văn bản" (dùng chung, mặc định bật). Công ty chưa có logo thì ghi chú cách cài.
import { useBrand } from '../lib/brand';
import { setLogoPref, useLogoPref } from '../lib/logoPref';

export function LogoPrefCheck() {
  const on = useLogoPref();
  const b = useBrand();
  return (
    <label className="check"><input type="checkbox" checked={on} onChange={(e) => setLogoPref(e.target.checked)} /> Chèn logo chìm vào văn bản
      {b && !b.logo && <small className="muted"> (công ty chưa có logo: Cấu hình › Thông tin công ty)</small>}</label>
  );
}
