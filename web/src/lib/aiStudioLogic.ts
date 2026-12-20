// AI Studio (Nano Banana): các hàm thuần cho giao diện — KHÔNG import supabase, không gọi mạng.
// Tách riêng để kiểm thử bằng Node (`tests/unit/aiStudio.test.ts`) đúng pattern của repo.
// Lớp gọi Edge Function nằm ở aiStudio.ts; khóa AI luôn nằm trên máy chủ.

export type StudioKind = 'tao_moi' | 'chinh_sua';

export interface StudioCreation {
  id: string;
  kind: StudioKind;
  aspect: string;
  prompt: string;
  mime: string;
  image: string; // base64 thuần (không kèm tiền tố data:)
  bytes: number;
  model?: string;
  fallbackAttempts?: number;
  fallbackReason?: string | null;
  savedToLibrary: boolean;
}

export interface StudioHistoryRow {
  id: string;
  kind: StudioKind;
  aspect: string;
  prompt: string;
  provider: string;
  model: string;
  configured_model?: string | null;
  fallback_attempts?: number;
  fallback_reason?: string | null;
  status: 'done' | 'failed';
  failure_reason: string | null;
  output_mime: string | null;
  output_bytes: number | null;
  saved_to_library: boolean;
  created_at: string;
}

export const STUDIO_ASPECT_OPTIONS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const;
export type StudioAspectOption = typeof STUDIO_ASPECT_OPTIONS[number];

export const ASPECT_LABEL: Record<StudioAspectOption, string> = {
  '16:9': 'Ngang 16:9 (banner)',
  '9:16': 'Dọc 9:16 (story)',
  '1:1': 'Vuông 1:1',
  '4:3': 'Ngang 4:3 (infographic)',
  '3:4': 'Dọc 3:4 (poster)',
};

export const STUDIO_VARIANT_OPTIONS = [1, 2, 3, 4] as const;

export const STUDIO_KIND_LABEL: Record<StudioKind, string> = {
  tao_moi: 'Tạo ảnh mới',
  chinh_sua: 'Chỉnh sửa ảnh',
};

/** Nhóm ảnh hợp lệ khi lưu kết quả AI vào Thư viện ảnh nhà xe (khớp ràng buộc DB). */
export const STUDIO_SAVE_CATEGORIES = [
  { value: 'nhan_dien', label: 'Logo / nhận diện (ảnh nền AI)' },
  { value: 'xe', label: 'Xe và ngoại thất (ảnh đã nâng cấp)' },
  { value: 'ben_bai', label: 'Bến xe / bãi xe' },
  { value: 'noi_that', label: 'Nội thất / ghế' },
  { value: 'van_phong', label: 'Văn phòng' },
  { value: 'tien_ich', label: 'Tiện ích' },
] as const;

/** Nhóm mặc định theo chế độ: tạo mới → nhận diện; chỉnh sửa ảnh xe → xe. */
export function defaultSaveCategory(kind: StudioKind): string {
  return kind === 'chinh_sua' ? 'xe' : 'nhan_dien';
}

/**
 * AI Studio cần ba quyền khác nhau và cả ba đều được kiểm ở máy chủ:
 *  - `ai.use`        : Edge Function `ai-studio` từ chối tạo ảnh nếu thiếu (phần sinh ảnh là AI).
 *  - `settings.view` : ảnh nằm trong bucket `company-photos`, policy đọc đòi quyền xem Cài đặt.
 *  - `settings.edit` : "Lưu vào thư viện ảnh" ghi vào `company_photo_assets` nên cần quyền sửa.
 * Gộp lại một chỗ để giao diện không mở ra một màn hình mà bấm gì cũng lỗi 403.
 */
export interface StudioAccess {
  /** Mở được AI Studio và tạo được ảnh (đủ quyền dùng AI + xem được ảnh kết quả). */
  canOpen: boolean;
  /** Bấm tạo ảnh được (Edge Function đòi `ai.use`). */
  canGenerate: boolean;
  /** Bấm "Lưu vào thư viện ảnh" được (đòi `settings.edit`). */
  canSaveLibrary: boolean;
  /** Lý do bằng tiếng Việt khi chưa mở được; rỗng khi đã đủ quyền. */
  blockedReason: string;
}

export function studioAccess(input: { hasAiUse: boolean; hasSettingsView: boolean; hasSettingsEdit: boolean }): StudioAccess {
  const canGenerate = input.hasAiUse;
  const canOpen = input.hasAiUse && input.hasSettingsView;
  const blockedReason = canOpen
    ? ''
    : !input.hasAiUse
      ? 'Tài khoản chưa được cấp quyền “AI Workforce: Xem và sử dụng” nên không tạo được ảnh AI. Nhờ chủ nhà xe cấp quyền trong mục Phân quyền.'
      : 'Tài khoản chưa được cấp quyền xem Cài đặt nên không mở được ảnh AI đã tạo (ảnh lưu trong thư viện ảnh nhà xe).';
  return { canOpen, canGenerate, canSaveLibrary: input.hasSettingsEdit, blockedReason };
}

/** Ghép data URL để xem trước / tải ảnh; chỉ nhận mime ảnh thật. */
export function studioDataUrl(mime: string, base64: string): string {
  const safe = mime.startsWith('image/') ? mime : 'image/png';
  return `data:${safe};base64,${base64}`;
}

/** Tên tệp khi tải về: gọn, có dấu thời gian, đuôi khớp mime. */
export function studioFileName(kind: StudioKind, createdAt: string, mime: string): string {
  const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
  const stamp = createdAt.slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  return `ai-studio-${kind}-${stamp}.${ext}`;
}

/** Tên tệp khi xuất PNG: giữ phần tên, thay đuôi bằng .png (dù nguồn là jpg/webp/png). */
export function ensurePngName(name: string): string {
  const base = (name || 'ai-studio').trim().replace(/\.[a-z0-9]+$/i, '') || 'ai-studio';
  return `${base}.png`;
}

/** Kích thước ảnh dạng người đọc (KB/MB). */
export function studioBytesLabel(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '';
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

/** Trạng thái một dòng lịch sử hiển thị ra giao diện. */
export function studioStatusLabel(row: Pick<StudioHistoryRow, 'status' | 'saved_to_library'>): string {
  if (row.status === 'failed') return 'Thất bại';
  return row.saved_to_library ? 'Đã lưu vào thư viện' : 'Thành công';
}

/** Gợi ý mô tả mẫu theo chế độ — chỉ gợi ý, không tự gửi. */
export function studioPromptSuggestions(kind: StudioKind): string[] {
  if (kind === 'tao_moi') {
    return [
      'Nền quảng cáo tông xanh dương đẳng cấp, ánh sáng điện ảnh, chừa trống bên trái cho tiêu đề',
      'Phông trắng sáng tối giản với vệt sáng mềm phía bên phải cho khung ảnh xe',
      'Nền gradient nâu vàng sang trọng gợi cảm giác ghế da cao cấp',
    ];
  }
  return [
    'Làm sáng ảnh, nền sạch hơn, giữ nguyên màu sơn và logo',
    'Đổi phông nền thành bến xe hiện đại vào buổi sớm, xe giữ nguyên mọi chi tiết',
    'Tăng độ nét và cân lại bố cục, không thay đổi biển số và tem xe',
  ];
}

/** Chuẩn hóa phản hồi tạo ảnh của Edge Function; thiếu ảnh thật → lỗi, không dựng giao diện giả. */
export function normalizeCreateResponse(data: unknown): { creations: StudioCreation[]; model: string; warnings: string[] } {
  const body = (data ?? {}) as {
    model?: unknown;
    warnings?: unknown;
    creations?: { id?: unknown; kind?: unknown; aspect?: unknown; prompt?: unknown; mime?: unknown; image?: unknown; bytes?: unknown; model?: unknown; fallbackAttempts?: unknown; fallbackReason?: unknown; savedToLibrary?: unknown }[];
  };
  if (!Array.isArray(body.creations) || body.creations.length === 0) {
    throw new Error('Máy chủ không trả về ảnh nào. Vui lòng thử lại.');
  }
  const creations: StudioCreation[] = [];
  for (const raw of body.creations) {
    if (typeof raw?.id !== 'string' || typeof raw?.image !== 'string' || !raw.image) {
      throw new Error('Kết quả AI không hợp lệ. Vui lòng thử lại.');
    }
    creations.push({
      id: raw.id,
      kind: raw.kind === 'chinh_sua' ? 'chinh_sua' : 'tao_moi',
      aspect: typeof raw.aspect === 'string' ? raw.aspect : '16:9',
      prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
      mime: typeof raw.mime === 'string' ? raw.mime : 'image/png',
      image: raw.image,
      bytes: typeof raw.bytes === 'number' ? raw.bytes : 0,
      model: typeof raw.model === 'string' ? raw.model : undefined,
      fallbackAttempts: Number.isInteger(raw.fallbackAttempts) && Number(raw.fallbackAttempts) >= 0 ? Number(raw.fallbackAttempts) : undefined,
      fallbackReason: typeof raw.fallbackReason === 'string' ? raw.fallbackReason : null,
      savedToLibrary: raw.savedToLibrary === true,
    });
  }
  return {
    creations,
    model: typeof body.model === 'string' ? body.model : '',
    warnings: Array.isArray(body.warnings) ? body.warnings.filter((x): x is string => typeof x === 'string') : [],
  };
}
