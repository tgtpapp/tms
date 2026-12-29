/** Chuẩn hóa nhãn và thông báo lỗi của giao diện Super Admin sang tiếng Việt. */

const STATUS_LABELS: Record<string, string> = {
  ok: 'Bình thường',
  success: 'Thành công',
  active: 'Hoạt động',
  inactive: 'Không hoạt động',
  enabled: 'Đang bật',
  disabled: 'Đã tắt',
  pending: 'Chờ xử lý',
  queued: 'Đang chờ',
  running: 'Đang chạy',
  in_progress: 'Đang thực hiện',
  completed: 'Hoàn tất',
  failed: 'Thất bại',
  cancelled: 'Đã hủy',
  stopped: 'Đã dừng',
  skipped: 'Đã bỏ qua',
  blocked: 'Bị chặn',
  degraded: 'Suy giảm',
  down: 'Ngừng hoạt động',
  unknown: 'Chưa xác định',
  draft: 'Bản nháp',
  verifying: 'Đang xác minh',
  configured: 'Đã cấu hình',
  not_configured: 'Chưa cấu hình',
  expired: 'Hết hạn',
  timeout: 'Quá thời gian chờ',
  waiting: 'Đang chờ',
  archived: 'Đã lưu trữ',
  restored: 'Đã khôi phục',
  approved: 'Đã duyệt',
  rejected: 'Bị từ chối',
  healthy: 'Bình thường',
  unavailable: 'Không khả dụng',
};

const SCOPE_LABELS: Record<string, string> = {
  platform: 'Toàn nền tảng',
  tenant: 'Một nhà xe',
  tenants: 'Nhiều nhà xe',
  frontend: 'Giao diện',
  frontend_backend: 'Giao diện và máy chủ',
  database: 'Cơ sở dữ liệu',
  storage: 'Kho lưu trữ',
  authentication: 'Xác thực',
  backup: 'Sao lưu',
  api: 'API',
};

const TYPE_LABELS: Record<string, string> = {
  database: 'Cơ sở dữ liệu',
  compute: 'Máy chủ xử lý',
  server: 'Máy chủ',
  storage: 'Lưu trữ',
  object_storage: 'Kho lưu trữ đối tượng',
  auth: 'Xác thực',
  authentication: 'Xác thực',
  ai: 'Dịch vụ AI',
  hosting: 'Lưu trữ ứng dụng',
  frontend: 'Giao diện',
  backend: 'Máy chủ',
  monitoring: 'Giám sát',
  network: 'Mạng',
  security: 'Bảo mật',
  backup: 'Sao lưu',
  api: 'Giao diện lập trình (API)',
  edge_function: 'Hàm xử lý phía máy chủ',
  'edge function': 'Hàm xử lý phía máy chủ',
  serverless: 'Dịch vụ không cần quản lý máy chủ',
  cdn: 'Mạng phân phối nội dung (CDN)',
  dns: 'Tên miền (DNS)',
  tls: 'Chứng chỉ bảo mật (TLS)',
  worker: 'Tiến trình xử lý nền',
  tenant_data: 'Dữ liệu nhà xe',
  file_store: 'Kho tệp',
  cloudflare: 'Cloudflare',
  supabase: 'Supabase',
  neon: 'Neon',
  s3: 'Amazon S3',
};

const ACTION_LABELS: Record<string, string> = {
  insert: 'Thêm',
  create: 'Tạo',
  update: 'Cập nhật',
  delete: 'Xóa',
  approve: 'Duyệt',
  reject: 'Từ chối',
  lock_admin: 'Thu hồi quyền Super Admin',
  create_tenant: 'Tạo nhà xe',
  set_tenant_status: 'Thay đổi trạng thái nhà xe',
  set_subscription: 'Thay đổi gói dịch vụ',
  configure_gemini: 'Cấu hình Gemini',
  disconnect_gemini: 'Ngắt kết nối Gemini',
  create_provider: 'Thêm nhà cung cấp hạ tầng',
  create_component: 'Thêm thành phần hạ tầng',
  check_health: 'Kiểm tra tình trạng hạ tầng',
  create_job: 'Tạo tác vụ di dời',
  update_step: 'Cập nhật bước di dời',
  add_tenant: 'Thêm nhà xe vào phạm vi di dời',
  add_asset: 'Thêm tài sản vào phạm vi di dời',
  save_model: 'Lưu cấu hình mô hình AI',
  upsert_model: 'Cập nhật mô hình AI',
};

const PLAN_LABELS: Record<string, string> = {
  trial: 'Dùng thử',
  basic: 'Cơ bản',
  premium: 'Cao cấp',
};

const CAPABILITY_LABELS: Record<string, string> = {
  text: 'Văn bản',
  image: 'Hình ảnh',
  audio: 'Âm thanh',
  embedding: 'Mô hình vector nhúng',
};

export function platformStatusLabel(value: unknown, fallback = 'Chưa xác định'): string {
  const key = String(value ?? '').toLowerCase().replace(/[ -]+/g, '_');
  return STATUS_LABELS[key] ?? fallback;
}

export function platformScopeLabel(value: unknown): string {
  const key = String(value ?? '').toLowerCase();
  return SCOPE_LABELS[key] ?? 'Phạm vi khác';
}

export function platformTypeLabel(value: unknown, fallback = 'Chưa phân loại'): string {
  const key = String(value ?? '').toLowerCase().replace(/[ -]+/g, '_');
  return TYPE_LABELS[key] ?? fallback;
}

export function platformActionLabel(value: unknown): string {
  const key = String(value ?? '').toLowerCase();
  return ACTION_LABELS[key] ?? 'Thao tác khác';
}

export function platformPlanLabel(value: unknown): string {
  const key = String(value ?? '').toLowerCase();
  return PLAN_LABELS[key] ?? 'Chưa xác định gói';
}

export function platformCapabilityLabel(value: unknown): string {
  const key = String(value ?? '').toLowerCase();
  return CAPABILITY_LABELS[key] ?? 'Năng lực khác';
}

/** Giờ Việt Nam (UTC+7) cho ô nhập datetime-local của Super Admin. */
export function platformDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '';
  return new Date(time + 7 * 3600_000).toISOString().slice(0, 16);
}

/** Đổi giá trị ô datetime-local (giờ Việt Nam) thành ISO UTC để lưu database. */
export function platformDateTimeToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(`${value}:00+07:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

type PlatformErrorLike = {
  message?: unknown;
  code?: unknown;
};

export function formatPlatformError(error: unknown): string {
  const value = error && typeof error === 'object' ? error as PlatformErrorLike : null;
  const raw = typeof error === 'string'
    ? error
    : typeof value?.message === 'string'
      ? value.message
      : '';
  const message = raw.toLowerCase();
  const code = typeof value?.code === 'string' ? value.code.toUpperCase() : '';

  if (message.includes('platform_self_heal_settings_get') && message.includes('schema cache')) {
    return 'Chưa tìm thấy hàm đọc cấu hình tự bảo trì. Cần cập nhật migration và đồng bộ danh mục hàm của Supabase.';
  }
  if (code === 'PGRST202' || message.includes('schema cache') || message.includes('could not find the function')) {
    return 'Supabase chưa đồng bộ danh mục hàm. Vui lòng cập nhật migration và làm mới danh mục API.';
  }
  if (code === '42501' || message.includes('permission denied') || message.includes('row-level security')) {
    return 'Thao tác bị từ chối do tài khoản hiện tại không đủ quyền hoặc không phù hợp phạm vi dữ liệu.';
  }
  if (code === '23505' || message.includes('duplicate key') || message.includes('unique constraint')) {
    return 'Dữ liệu đã tồn tại, không thể tạo bản ghi trùng.';
  }
  if (code === '23503' || message.includes('foreign key constraint')) {
    return 'Dữ liệu liên quan không tồn tại hoặc đang được sử dụng.';
  }
  if (code === '23502' || message.includes('not-null constraint')) {
    return 'Thiếu thông tin bắt buộc.';
  }
  if (code === '22P02' || message.includes('invalid input syntax for type uuid')) {
    return 'Mã định danh không đúng định dạng.';
  }
  if (code === '57014' || message.includes('timed out') || message.includes('timeout')) {
    return 'Thao tác quá thời gian chờ. Vui lòng thử lại.';
  }
  if (code === '28P01' || message.includes('invalid login credentials') || message.includes('jwt expired')) {
    return 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.';
  }
  if (message.includes('failed to fetch') || message.includes('networkerror') || message.includes('fetch failed')) {
    return 'Không thể kết nối máy chủ. Vui lòng kiểm tra mạng và trạng thái dịch vụ.';
  }

  // Giữ nguyên thông báo do ứng dụng đã viết bằng tiếng Việt.
  if (/[À-ỹĐđ]/.test(raw)) return raw;
  if (code) return `Lỗi kỹ thuật (${code}). Vui lòng kiểm tra nhật ký kỹ thuật.`;
  return 'Đã xảy ra lỗi kỹ thuật. Vui lòng thử lại hoặc kiểm tra nhật ký kỹ thuật.';
}
