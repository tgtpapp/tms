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
      const [tenantResult, healthResult] = await Promise.allSettled([listTenants(), fetchPlatformHealth()]);
      if (tenantResult.status === 'fulfilled') setTenants(tenantResult.value);
      else toast('error', 'Không tải được danh sách nhà xe: ' + (tenantResult.reason instanceof Error ? tenantResult.reason.message : String(tenantResult.reason)));
      if (healthResult.status === 'fulfilled') setHealth(healthResult.value);
      else {
        setHealth(null);
        toast('error', 'Không lấy được sức khỏe hệ thống: ' + (healthResult.reason instanceof Error ? healthResult.reason.message : String(healthResult.reason)));
      }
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
    h === 'ok' ? 'Bình thường' : h === 'degraded' ? 'Suy giảm' : h === 'down' ? 'Ngừng hoạt động' : 'Chưa có dữ liệu';

  return (
    <section className="card">
      <div className="item-head">
        <h2>Tổng quan nền tảng</h2>
        <button className="btn small" onClick={() => void load()}>Tải lại</button>
      </div>
      {busy && <p className="muted small">Đang tải…</p>}
      <div className="super-stats">
        {statCard('Tổng số doanh nghiệp', String(total), `${active} hoạt động · ${suspended} tạm ngưng · ${pending} chờ kích hoạt`, true)}
        {statCard('Doanh nghiệp chưa có Chủ', String(withoutOwner), withoutOwner === 0 ? 'Mọi nhà xe đều có Chủ' : 'Cần tạo Chủ nhà xe', withoutOwner === 0)}
        {statCard('Dịch vụ máy chủ', statusLabel(health?.backend ?? 'unknown'), 'Cổng API · Hàm xử lý phía máy chủ', health?.backend === 'ok')}
        {statCard('Cơ sở dữ liệu', statusLabel(health?.database ?? 'unknown'), 'Supabase · Phân quyền theo hàng dữ liệu · Phân quyền theo vai trò', health?.database === 'ok')}
        {statCard('Lưu trữ', statusLabel(health?.storage ?? 'unknown'), 'Kho lưu trữ · tệp · bản sao lưu', health?.storage === 'ok')}
        {statCard('Xác thực', statusLabel(health?.auth ?? 'unknown'), 'Supabase Auth · phiên đăng nhập · xác thực nhiều lớp', health?.auth === 'ok')}
        {statCard('Dịch vụ AI', statusLabel(health?.ai ?? 'unknown'), 'Trợ lý đa phương thức · tạo biểu ngữ', health?.ai === 'ok')}
        {statCard('Sao lưu', statusLabel(health?.backup ?? 'unknown'), 'Sao lưu ban đêm · Neon · kho lưu trữ', health?.backup === 'ok')}
      </div>
      {health && health.updated_at && (
        <div className="super-updated">
          Cập nhật sức khỏe hệ thống: {new Date(health.updated_at).toLocaleString('vi-VN')}
          {health.updated_at && new Date().getTime() - new Date(health.updated_at).getTime() > 6 * 60 * 60 * 1000 && (
            <span className="muted small" style={{ marginLeft: 10 }}>⚠ Dữ liệu sức khỏe có thể chưa mới.</span>
          )}
        </div>
      )}
      {health && !health.updated_at && <p className="muted small">Chưa có telemetry được ghi nhận cho các dịch vụ phụ trợ; hệ thống không tự đánh dấu các dịch vụ này là bình thường.</p>}
      {!health && (
        <p className="muted small">Chức năng sức khỏe hệ thống cần Edge Function `platform-health` được triển khai lên Supabase. Số liệu doanh nghiệp đã tải từ database.</p>
      )}
    </section>
  );
}
