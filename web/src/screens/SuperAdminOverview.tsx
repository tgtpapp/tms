/** Tổng quan nền tảng (Platform Overview).
 *  Dữ liệu lấy từ hệ thống thực tế: RPC platform_tenants() (chỉ Super Admin) +
 *  Edge Function platform-health (service_role đọc app.platform_stats).
 *  Không dùng số liệu giả.
 */
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../lib/toast';
import { listTenants, fetchPlatformHealth, type TenantRow, type PlatformHealth } from '../lib/superAdmin';

function statCard(title: string, value: string, sub: string, ok: boolean) {
  return (
    <div className="card super-stat">
      <div className="super-stat-body">
        <div className="super-stat-value">{value}</div>
        <div className="super-stat-title">{title}</div>
        <div className={`super-stat-sub ${ok ? 'ok' : 'warn'}`}>{sub}</div>
      </div>
    </div>
  );
}

export function SuperAdminOverview() {
  const toast = useToast();
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [health, setHealth] = useState<PlatformHealth | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [t, h] = await Promise.all([listTenants(), fetchPlatformHealth()]);
      setTenants(t);
      setHealth(h);
    } catch (e) {
      toast('error', 'Không tải được tổng quan nền tảng: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const total = tenants.length;
  const active = tenants.filter((t) => t.status === 'active').length;
  const suspended = tenants.filter((t) => t.status === 'suspended').length;
  const pending = tenants.filter((t) => t.status === 'pending').length;
  const withoutOwner = tenants.filter((t) => !t.has_owner).length;

  const statusLabel = (h: PlatformHealth['backend']) =>
    h === 'ok' ? 'Bình thường' : h === 'degraded' ? 'Hoạt động không ổn định' : 'Ngừng hoạt động';

  return (
    <section className="card">
      <div className="item-head">
        <h2>Tổng quan nền tảng</h2>
        <button className="btn small" onClick={() => void load()}>Tải lại</button>
      </div>
      {busy && <p className="muted small">Đang tải…</p>}
      <div className="super-stats">
        {statCard('Tổng số doanh nghiệp', String(total), `${active} hoạt động · ${suspended} tạm ngưng · ${pending} chờ kích hoạt`, true)}
        {statCard('Nhà xe chưa có chủ', String(withoutOwner), withoutOwner === 0 ? 'Tất cả nhà xe đều đã có chủ' : 'Cần tạo tài khoản chủ nhà xe', withoutOwner === 0)}
        {statCard('Máy chủ xử lý', statusLabel(health?.backend ?? 'degraded'), 'Cổng API · Chức năng máy chủ', health?.backend === 'ok')}
        {statCard('Cơ sở dữ liệu', statusLabel(health?.database ?? 'degraded'), 'Supabase · Phân quyền dữ liệu · Phân quyền vai trò', health?.database === 'ok')}
        {statCard('Lưu trữ', statusLabel(health?.storage ?? 'degraded'), 'Kho lưu trữ · Tệp · Bản sao lưu', health?.storage === 'ok')}
        {statCard('Xác thực', statusLabel(health?.auth ?? 'degraded'), 'Xác thực · Phiên đăng nhập · Xác thực nhiều lớp', health?.auth === 'ok')}
        {statCard('Dịch vụ AI', statusLabel(health?.ai ?? 'degraded'), 'Trợ lý đa phương thức · Tạo hình ảnh giới thiệu', health?.ai === 'ok')}
        {statCard('Sao lưu', statusLabel(health?.backup ?? 'degraded'), 'Sao lưu hằng đêm · Neon · Kho lưu trữ', health?.backup === 'ok')}
      </div>
      {health && health.updated_at && (
        <div className="super-updated">
          Thời điểm cập nhật tình trạng hệ thống: {new Date(health.updated_at).toLocaleString('vi-VN')}
          {health.updated_at && new Date().getTime() - new Date(health.updated_at).getTime() > 6 * 60 * 60 * 1000 && (
            <span className="muted small" style={{ marginLeft: 10 }}>⚠ Dữ liệu tình trạng hệ thống có thể đã cũ.</span>
          )}
        </div>
      )}
      {!health && (
        <p className="muted small">Để xem tình trạng hệ thống, cần triển khai chức năng máy chủ `platform-health` lên Supabase. Số liệu doanh nghiệp đã được tải từ cơ sở dữ liệu.</p>
      )}
    </section>
  );
}
