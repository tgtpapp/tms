// Dữ liệu thật của nhà xe để AI soạn nháp tin Messenger (giá vé, giờ chạy, loại xe, hotline, địa chỉ).
// - Chỉ đọc bằng service_role ở máy chủ (không qua trình duyệt); không ghi biển số / thông tin cá nhân khách.
// - Định dạng văn bản giống bài tuần Fanpage (postFacts) để AI chỉ dùng số liệu thật, không bịa.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import type { RouteFare, RouteTimes } from './fanpage.ts';
import { postFacts } from './fanpage_ai.ts';

const vnYmd = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

async function tenantInfo(db: SupabaseClient, tenant: string) {
  const [t, s] = await Promise.all([
    db.from('tenants').select('name, legal_name, address, phone').eq('id', tenant).maybeSingle(),
    db.from('tenant_settings').select('value').eq('tenant_id', tenant).eq('key', 'cong_ty.hotline').maybeSingle(),
  ]);
  const x = (t.data ?? {}) as { name?: string; legal_name?: string | null; address?: string | null; phone?: string | null };
  const hot = String(s.data?.value ?? '').trim() || String(x.phone ?? '').trim();
  return { name: x.legal_name || x.name || '', address: x.address ? String(x.address) : null, hotline: hot || null };
}

/** Tuyến đang chạy có giá nguyên tuyến áp dụng hôm nay. */
async function loadFares(db: SupabaseClient, tenant: string): Promise<RouteFare[]> {
  const today = vnYmd(new Date());
  const [r, f] = await Promise.all([
    db.from('routes').select('id, name, code').eq('tenant_id', tenant).eq('is_active', true).order('code'),
    db.from('route_fares').select('route_id, price, effective_from').eq('tenant_id', tenant).is('from_stop_id', null)
      .lte('effective_from', today).order('effective_from', { ascending: false }),
  ]);
  const price = new Map<string, number>();
  for (const x of (f.data ?? []) as { route_id: string; price: number | null }[]) {
    if (!price.has(x.route_id) && x.price != null) price.set(x.route_id, Number(x.price));
  }
  return ((r.data ?? []) as { id: string; name: string }[])
    .filter((x) => price.has(x.id))
    .map((x) => ({ name: x.name, price: price.get(x.id)! }));
}

/** Giờ chạy đang hiệu lực hôm nay, nhóm theo tuyến (giờ đi trước). */
async function loadTimes(db: SupabaseClient, tenant: string): Promise<RouteTimes[]> {
  const today = vnYmd(new Date());
  const [r, s] = await Promise.all([
    db.from('routes').select('id, name').eq('tenant_id', tenant).eq('is_active', true),
    db.from('schedules').select('route_id, depart_time, valid_from, valid_to').eq('tenant_id', tenant)
      .eq('is_active', true).lte('valid_from', today).eq('direction', 'di').order('depart_time'),
  ]);
  const names = new Map(((r.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
  const byRoute = new Map<string, string[]>();
  for (const x of (s.data ?? []) as { route_id: string; depart_time: string; valid_to: string | null }[]) {
    if (!names.has(x.route_id) || (x.valid_to && x.valid_to < today)) continue;
    const t = String(x.depart_time).slice(0, 5);
    const list = byRoute.get(x.route_id) ?? [];
    if (!list.includes(t)) list.push(t);
    byRoute.set(x.route_id, list);
  }
  return [...byRoute].map(([id, times]) => ({ name: names.get(id)!, times }));
}

/** Loại xe của các xe đang hoạt động (không ghi biển số). */
async function loadVehicleTypes(db: SupabaseClient, tenant: string): Promise<string[]> {
  const v = await db.from('vehicles').select('vehicle_type_id').eq('tenant_id', tenant).eq('is_active', true);
  const ids = [...new Set(((v.data ?? []) as { vehicle_type_id: string }[]).map((x) => x.vehicle_type_id))];
  if (ids.length === 0) return [];
  const t = await db.from('vehicle_types').select('name').eq('tenant_id', tenant).in('id', ids).order('name');
  return ((t.data ?? []) as { name: string }[]).map((x) => x.name);
}

/** Văn bản dữ liệu thật để đưa cho AI soạn tin Messenger. Lỗi đọc dữ liệu → trả chuỗi rỗng (AI trả lời chung, không bịa số). */
export async function loadMessengerFacts(db: SupabaseClient, tenant: string): Promise<string> {
  try {
    const [info, routes, times, vehicleTypes] = await Promise.all([
      tenantInfo(db, tenant),
      loadFares(db, tenant),
      loadTimes(db, tenant),
      loadVehicleTypes(db, tenant),
    ]);
    const base = postFacts({ company: info.name, routes, times, vehicleTypes, hotline: info.hotline });
    const extra = info.address ? `\nĐịa chỉ: ${info.address}` : '';
    return (base + extra).slice(0, 4000);
  } catch {
    return '';
  }
}
