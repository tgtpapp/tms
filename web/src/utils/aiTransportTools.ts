// Công cụ nghiệp vụ của Trợ lý AI Đa phương thức (Gemini Live): schema + hàm chạy Supabase + cơ chế xác nhận.
// PHẦN KHAI BÁO CÔNG CỤ phải khớp với supabase/functions/_shared/ai_live.ts (máy chủ khóa trong token;
// trình duyệt chỉ thực thi — xem thêm bình luận ở đầu tệp bên đó). Mọi truy vấn dùng JWT người dùng
// hiện tại nên RLS + cách ly nhà xe vẫn có hiệu lực; thao tác ghi dữ liệu chỉ chạy sau khi người dùng bấm Xác nhận.
import { supabase, rpc } from '../lib/supabase.ts';

export const AI_TOOL_NAMES = [
  'search_trips',
  'check_seat_availability',
  'find_ticket_or_parcel',
  'get_driver_vehicle_status',
  'create_booking_draft',
  'assign_driver_or_vehicle',
] as const;
export type AiToolName = (typeof AI_TOOL_NAMES)[number];

export interface AiToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface AiActionSummary {
  title: string;
  lines: string[];
}

export interface AiTranscriptLine {
  role: 'user' | 'model';
  text: string;
  final: boolean;
}

export interface AiActionLogEntry {
  tool: string;
  status: 'confirmed' | 'cancelled' | 'failed';
  detail: string;
  at: string;
}

/** 2 công cụ thay đổi dữ liệu — luôn phải qua thẻ xác nhận trước khi chạy. */
export const AI_CONFIRM_TOOLS: readonly AiToolName[] = ['create_booking_draft', 'assign_driver_or_vehicle'];
export const isConfirmTool = (name: string): name is AiToolName =>
  (AI_CONFIRM_TOOLS as readonly string[]).includes(name);

// ---------- Hàm thuần (có unit test) ----------

/** Ngày YYYY-MM-DD theo giờ máy (mặc định hôm nay). */
export function localDayIso(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Chuẩn hóa từ khóa tìm: bỏ khoảng trắng thừa, thường hóa. */
export function normalizeQuery(s: unknown): string {
  return String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** SĐT / mã đơn: chỉ giữ chữ số hoặc chữ cái viết liền để so khớp. */
export function normalizePhoneOrCode(s: unknown): string {
  return String(s ?? '').trim();
}

/** Giờ 24h từ ISO (vd "23:55"); không có dữ liệu → '—'. */
export function formatTime24(iso: unknown): string {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '—';
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Tóm tắt việc sẽ lưu cho thẻ xác nhận (thuần, không gọi mạng). */
export function buildActionSummary(name: string, args: Record<string, unknown>, extra: { tripLabel?: string } = {}): AiActionSummary {
  const g = (k: string) => String(args[k] ?? '').trim();
  if (name === 'create_booking_draft') {
    return {
      title: 'Giữ chỗ / tạo đơn nháp',
      lines: [
        `Chuyến: ${extra.tripLabel || g('trip_id')}`,
        `Ghế: ${g('seat') || '—'}`,
        `Điểm đón: ${g('from_stop') || '—'}`,
        `Điểm trả: ${g('to_stop') || '—'}`,
        ...(g('name') || g('phone') ? [`Khách: ${[g('name'), g('phone')].filter(Boolean).join(' — ')}`] : []),
      ],
    };
  }
  if (name === 'assign_driver_or_vehicle') {
    const lines = [`Chuyến: ${extra.tripLabel || g('trip_id')}`];
    if (g('vehicle_plate')) lines.push(`Xe: ${g('vehicle_plate')}`);
    if (g('driver1')) lines.push(`Lái xe 1: ${g('driver1')}`);
    if (g('driver2')) lines.push(`Lái xe 2: ${g('driver2')}`);
    if (g('assistant')) lines.push(`Phụ xe: ${g('assistant')}`);
    return { title: 'Điều phối xe / tài xế', lines };
  }
  return { title: 'Thao tác', lines: JSON.stringify(args).slice(0, 200) ? [JSON.stringify(args).slice(0, 200)] : [] };
}

// ---------- Trợ giúp truy vấn ----------

interface TripRow {
  id: string;
  service_date: string;
  depart_at: string;
  arrive_at: string | null;
  status: string;
  direction: string | null;
  route_id: string;
  vehicle_id: string | null;
  routes: { name: string | null } | null;
  vehicles: { plate: string | null } | null;
}

const TRIP_COLS = 'id, service_date, depart_at, arrive_at, status, direction, route_id, vehicle_id, routes ( name ), vehicles ( plate )';

function tripLabel(t: TripRow): string {
  return `${formatTime24(t.depart_at)} ${t.routes?.name ?? 'tuyến ?'}${t.vehicles?.plate ? ` · ${t.vehicles.plate}` : ''}`;
}

async function findTripsByDate(date: string, routeName: string): Promise<TripRow[]> {
  let qb = supabase.from('trips').select(TRIP_COLS).eq('service_date', date).order('depart_at').limit(30);
  if (routeName) qb = qb.ilike('routes.name', `%${routeName}%`);
  const { data, error } = await qb;
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as TripRow[];
}

async function resolveTrip(args: Record<string, unknown>): Promise<TripRow> {
  const id = String(args.trip_id ?? '').trim();
  if (id) {
    const { data, error } = await supabase.from('trips').select(TRIP_COLS).eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('Không tìm thấy chuyến với mã đã cho');
    return data as unknown as TripRow;
  }
  const date = String(args.date ?? '').trim() || localDayIso();
  const list = await findTripsByDate(date, normalizeQuery(args.route_name));
  if (list.length === 1) return list[0];
  throw new Error(list.length ? `Có ${list.length} chuyến khớp, bạn nói rõ giờ chạy giúp tôi` : 'Không tìm thấy chuyến nào khớp');
}

/** Phân giải tên điểm đón/trả (người dùng nói) → stop id của đúng tuyến; giữ thứ tự theo seq. */
async function resolveStopId(routeId: string, name: string, role: string): Promise<{ id: string; label: string }> {
  const { data, error } = await supabase.from('route_stops')
    .select('seq, stop_id, stops ( name )').eq('route_id', routeId).order('seq');
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as unknown as { seq: number; stop_id: string; stops: { name: string | null } | null }[])
    .map((r) => ({ id: r.stop_id, label: String(r.stops?.name ?? ''), seq: r.seq }));
  const q = normalizeQuery(name);
  const hit = rows.find((r) => normalizeQuery(r.label) === q) ?? rows.find((r) => normalizeQuery(r.label).includes(q));
  if (!hit) throw new Error(`Không tìm thấy ${role} "${name}" trên tuyến này`);
  return { id: hit.id, label: hit.label };
}

// ---------- Chạy công cụ tra cứu (chỉ đọc) ----------

export async function runReadOnlyTool(call: AiToolCall): Promise<Record<string, unknown>> {
  const args = call.args ?? {};
  try {
    if (call.name === 'search_trips') {
      const date = String(args.date ?? '').trim() || localDayIso();
      const routeName = normalizeQuery(args.route_name);
      const keyword = normalizeQuery(args.keyword);
      let list = await findTripsByDate(date, routeName);
      if (keyword) {
        list = list.filter((t) =>
          normalizeQuery(t.vehicles?.plate).includes(keyword) || normalizeQuery(t.routes?.name).includes(keyword));
      }
      return {
        date,
        count: list.length,
        trips: list.map((t) => ({
          trip_id: t.id,
          gio: formatTime24(t.depart_at),
          tuyen: t.routes?.name ?? '',
          bien_so: t.vehicles?.plate ?? '',
          trang_thai: t.status,
        })),
      };
    }

    if (call.name === 'check_seat_availability') {
      const trip = await resolveTrip(args);
      const { data, error } = await supabase.from('seat_inventory')
        .select('seat_label, status').eq('trip_id', trip.id).order('seat_label');
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as { seat_label: string; status: string }[];
      const free = rows.filter((r) => r.status === 'trong').map((r) => r.seat_label);
      const counts: Record<string, number> = {};
      for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
      return {
        trip_id: trip.id,
        chuyen: tripLabel(trip),
        tong_ghe: rows.length,
        con_trong: free.length,
        ghe_trong: free.slice(0, 60),
        theo_trang_thai: counts,
      };
    }

    if (call.name === 'find_ticket_or_parcel') {
      const q = normalizePhoneOrCode(args.code_or_phone);
      if (!q) throw new Error('Cần số điện thoại hoặc mã đơn để tra cứu');
      const isPhone = /\d{6,}/.test(q) && !/[a-zA-Z]/.test(q);
      const digits = q.replace(/\D/g, '');
      // Vé: theo mã đặt chỗ hoặc SĐT khách
      const bQ = supabase.from('bookings').select('id, code, customer_name, customer_phone, note').limit(5);
      const bookings = (isPhone && digits.length >= 9
        ? await bQ.eq('customer_phone', digits)
        : await bQ.eq('code', q.toUpperCase()));
      if (bookings.error) throw new Error(bookings.error.message);
      // Ghế của các đơn vé đó
      const ids = (bookings.data ?? []).map((b) => b.id);
      const tickets = ids.length
        ? await supabase.from('seat_inventory').select('booking_id, seat_label, status, trip_id').in('booking_id', ids).limit(20)
        : { data: [], error: null };
      if (tickets.error) throw new Error(tickets.error.message);
      // Hàng hóa: theo mã đơn hoặc SĐT người gửi / nhận
      const sQ = supabase.from('shipments')
        .select('id, code, service_date, sender_name, sender_phone, receiver_phone, status, description')
        .order('service_date', { ascending: false }).limit(5);
      const shipments = (isPhone && digits.length >= 9
        ? await sQ.or(`sender_phone.eq.${digits},receiver_phone.eq.${digits}`)
        : await sQ.eq('code', q.toUpperCase()));
      if (shipments.error) throw new Error(shipments.error.message);
      return {
        ve: (bookings.data ?? []).map((b) => ({
          code: b.code,
          khach: b.customer_name,
          sdt: b.customer_phone,
          ghe: (tickets.data ?? []).filter((t) => t.booking_id === b.id).map((t) => `${t.seat_label}:${t.status}`),
        })),
        hang_hoa: (shipments.data ?? []).map((s) => ({
          code: s.code,
          ngay: s.service_date,
          gui: s.sender_name,
          trang_thai: s.status,
          mo_ta: s.description,
        })),
      };
    }

    if (call.name === 'get_driver_vehicle_status') {
      const q = normalizeQuery(args.name_or_plate);
      const date = String(args.date ?? '').trim() || localDayIso();
      if (!q) throw new Error('Cần tên tài xế hoặc biển số');
      const [staffRes, vehRes] = await Promise.all([
        supabase.from('staff_members').select('id, full_name').ilike('full_name', `%${q}%`).eq('is_active', true).limit(5),
        supabase.from('vehicles').select('id, plate').ilike('plate', `%${q.toUpperCase()}%`).limit(5),
      ]);
      if (staffRes.error) throw new Error(staffRes.error.message);
      if (vehRes.error) throw new Error(vehRes.error.message);
      const staffIds = (staffRes.data ?? []).map((s) => s.id);
      const vehIds = (vehRes.data ?? []).map((v) => v.id);
      const { data: trips, error } = await supabase.from('trips')
        .select(`${TRIP_COLS}, trip_crew ( role, staff_id )`)
        .eq('service_date', date).order('depart_at').limit(60);
      if (error) throw new Error(error.message);
      const mine = ((trips ?? []) as unknown as (TripRow & { trip_crew: { role: string; staff_id: string }[] })[])
        .filter((t) => vehIds.includes(t.vehicle_id ?? '') || (t.trip_crew ?? []).some((c) => staffIds.includes(c.staff_id)));
      const names = [...(staffRes.data ?? []).map((s) => s.full_name), ...(vehRes.data ?? []).map((v) => v.plate)];
      return {
        khop: names,
        ngay: date,
        lich: mine.map((t) => ({ chuyen: tripLabel(t), gio: formatTime24(t.depart_at), trang_thai: t.status })),
      };
    }

    throw new Error(`Công cụ không hỗ trợ: ${call.name}`);
  } catch (e) {
    return { loi: e instanceof Error ? e.message : String(e) };
  }
}

// ---------- Thao tác có xác nhận ----------

/** Chuẩn bị thao tác: kiểm tra dữ liệu, sinh tóm tắt cho thẻ xác nhận. Không ghi gì cả. */
export async function prepareAction(call: AiToolCall): Promise<{ summary: AiActionSummary; runArgs: Record<string, unknown> } | { error: string }> {
  const args = call.args ?? {};
  try {
    const trip = await resolveTrip(args);
    const label = tripLabel(trip);
    if (call.name === 'create_booking_draft') {
      const seat = String(args.seat ?? '').trim().toUpperCase();
      const from = String(args.from_stop ?? '').trim();
      const to = String(args.to_stop ?? '').trim();
      if (!seat || !from || !to) return { error: 'Thiếu ghế hoặc điểm đón / điểm trả' };
      const [fromStop, toStop] = await Promise.all([
        resolveStopId(trip.route_id, from, 'điểm đón'),
        resolveStopId(trip.route_id, to, 'điểm trả'),
      ]);
      return {
        summary: buildActionSummary(call.name, { ...args, from_stop: fromStop.label, to_stop: toStop.label }, { tripLabel: label }),
        runArgs: { trip, seat, fromId: fromStop.id, toId: toStop.id, fromLabel: fromStop.label, toLabel: toStop.label, phone: String(args.phone ?? '').trim(), name: String(args.name ?? '').trim() },
      };
    }
    if (call.name === 'assign_driver_or_vehicle') {
      return { summary: buildActionSummary(call.name, args, { tripLabel: label }), runArgs: { trip, ...args } };
    }
    return { error: `Không có thao tác xác nhận cho: ${call.name}` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** Chạy thao tác ĐÃ được người dùng bấm Xác nhận (vẫn qua RPC có kiểm tra quyền như màn hình thường). */
export async function runConfirmedAction(call: AiToolCall, runArgs: Record<string, unknown>): Promise<Record<string, unknown>> {
  const trip = runArgs.trip as TripRow;
  try {
    if (call.name === 'create_booking_draft') {
      const r = await rpc<{ booking_id: string }>('hold_seat', {
        p_trip_id: trip.id,
        p_seat: String(runArgs.seat),
        p_from_stop: String(runArgs.fromId),
        p_to_stop: String(runArgs.toId),
        p_booking_id: null,
        p_request_id: crypto.randomUUID(),
      });
      return { trang_thai: 'da_luu', booking_id: r.booking_id, noi_dung: `Đã giữ ghế ${runArgs.seat} (${runArgs.fromLabel} → ${runArgs.toLabel}) trên chuyến ${tripLabel(trip)}` };
    }
    if (call.name === 'assign_driver_or_vehicle') {
      const plate = String(runArgs.vehicle_plate ?? call.args?.vehicle_plate ?? '').trim();
      const pick = async (table: 'vehicles' | 'staff_members', col: 'plate' | 'full_name', val: unknown) => {
        const v = String(val ?? '').trim();
        if (!v) return null;
        const { data, error } = await supabase.from(table).select('id').ilike(col, `%${v}%`).limit(2);
        if (error) throw new Error(error.message);
        if (!data?.length) throw new Error(`Không tìm thấy ${table === 'vehicles' ? 'xe' : 'người'}: ${v}`);
        if (data.length > 1) throw new Error(`Có nhiều ${table === 'vehicles' ? 'xe' : 'người'} khớp "${v}", bạn nói rõ hơn giúp tôi`);
        return data[0].id as string;
      };
      const r = await rpc<{ saved: boolean; warnings: string[] }>('assign_trip', {
        p_trip_id: trip.id,
        p_vehicle_id: await pick('vehicles', 'plate', plate),
        p_driver1: await pick('staff_members', 'full_name', runArgs.driver1 ?? call.args?.driver1),
        p_driver2: await pick('staff_members', 'full_name', runArgs.driver2 ?? call.args?.driver2),
        p_assistant: await pick('staff_members', 'full_name', runArgs.assistant ?? call.args?.assistant),
        p_reason: 'Điều phối qua Trợ lý AI (người dùng đã xác nhận bằng giọng nói)',
      });
      if (!r.saved) return { trang_thai: 'canh_bao', canh_bao: r.warnings, noi_dung: 'Hệ thống cần lưu ý trước khi xếp' };
      return { trang_thai: 'da_luu', noi_dung: `Đã xếp xe cho chuyến ${tripLabel(trip)}` };
    }
    return { trang_thai: 'loi', noi_dung: `Không có thao tác: ${call.name}` };
  } catch (e) {
    return { trang_thai: 'loi', noi_dung: e instanceof Error ? e.message : String(e) };
  }
}

// ---------- Lưu lịch sử phiên ----------

export interface AiLiveSessionLog {
  tenantId: string;
  startedAt: Date;
  screenStart: string;
  summary: string;
  transcript: AiTranscriptLine[];
  actions: AiActionLogEntry[];
}

/** Ghi lịch sử hội thoại + tóm tắt thao tác sau khi kết thúc phiên (RLS: đúng nhà xe, đúng người dùng). */
export async function saveAiLiveSession(log: AiLiveSessionLog): Promise<void> {
  const { error } = await supabase.from('ai_live_sessions').insert({
    tenant_id: log.tenantId,
    user_id: (await supabase.auth.getUser()).data.user?.id,
    started_at: log.startedAt.toISOString(),
    screen_start: log.screenStart.slice(0, 200),
    summary: log.summary.slice(0, 4000),
    transcript: log.transcript.slice(-200).map((t) => ({ role: t.role, text: t.text.slice(0, 2000) })),
    actions: log.actions.slice(-50),
  });
  if (error) throw new Error(error.message);
}
