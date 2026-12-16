// Nháp cục bộ cho biểu mẫu dài — dùng khi có bản cập nhật, khi đóng app hoặc khi thiết bị gặp sự cố.
//
// Nguyên tắc (theo docs/SILENT-UPDATE-ZERO-INTERRUPTION.md mục 3):
// - Nháp chỉ bị xóa khi máy chủ xác nhận lưu thành công hoặc người dùng chủ động hủy.
// - Không ghi đè bản nháp MỚI hơn bằng dữ liệu cũ (so theo `savedAt`, không theo thứ tự gọi).
// - Không lưu bí mật/token vào nháp.
//
// Phần lõi (so sánh/xác minh/hợp nhất) là hàm thuần để kiểm thử bằng node --test;
// phần đọc/ghi localStorage được bọc mỏng và có thể thay bằng kho giả khi kiểm thử.

export interface Draft<T> {
  /** Khóa duy nhất theo biểu mẫu + người dùng, ví dụ `ban-ve:user-123` */
  key: string;
  /** Dữ liệu biểu mẫu */
  data: T;
  /** Thời điểm lưu (ms). Dùng để phát hiện bản nháp mới hơn. */
  savedAt: number;
  /** Phiên bản ứng dụng tạo ra nháp — để biết có cần chuyển đổi khi nâng cấp */
  appVersion?: string;
  schemaVersion?: number;
  expiresAt?: number;
  tenantId?: string;
  userId?: string;
}

export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Kho nháp bền vững cho trình duyệt. localStorage giữ dữ liệu qua lần đóng/mở app;
 * trả null nếu môi trường chặn storage hoặc không ghi được (private mode/quota).
 * Không tự fallback sang memoryStore vì fallback đó sẽ mất dữ liệu khi đóng app.
 */
export function browserDraftStore(storage?: DraftStorage): DraftStorage | null {
  try {
    const target = storage ?? globalThis.localStorage;
    if (!target) return null;
    const probe = `${PREFIX}probe`;
    target.setItem(probe, '1');
    target.removeItem(probe);
    return {
      getItem: (key) => target.getItem(key),
      setItem: (key, value) => target.setItem(key, value),
      removeItem: (key) => target.removeItem(key),
    };
  } catch {
    return null;
  }
}

/** Mã hóa an toàn: lỗi localStorage (đầy/quyền riêng tư) không được làm sập ứng dụng. */
function decode<T>(raw: string | null): Draft<T> | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Draft<T>;
    if (!d || typeof d !== 'object') return null;
    if (typeof d.savedAt !== 'number' || !Number.isFinite(d.savedAt) || !('data' in d)) return null;
    if (d.schemaVersion !== undefined && (!Number.isInteger(d.schemaVersion) || d.schemaVersion < 1)) return null;
    if (d.expiresAt !== undefined && (!Number.isFinite(d.expiresAt) || d.expiresAt <= d.savedAt)) return null;
    return d;
  } catch {
    return null;
  }
}

const PREFIX = 'tms.nhap.';

export function draftKey(form: string, owner: string, tenantId?: string | null): string {
  if (!form.trim()) throw new Error('thiếu mã biểu mẫu để tạo khóa nháp');
  if (!owner || !owner.trim()) throw new Error('thiếu định danh người dùng để tạo khóa nháp');
  return tenantId ? `${PREFIX}${tenantId}:${owner}:${form}` : `${PREFIX}${form}:${owner}`;
}

/** Lưu nháp. Trả về bản ghi đã lưu, hoặc null nếu kho không dùng được. */
export interface DraftMetadata { schemaVersion?: number; expiresAt?: number; tenantId?: string; userId?: string; }
export function saveDraft<T>(store: DraftStorage, key: string, data: T, now: number, appVersion?: string, metadata: DraftMetadata = {}): Draft<T> | null {
  // Chặn bí mật ở đúng ranh giới ghi dữ liệu, kể cả khi nằm sâu trong object/array.
  if (containsSecret(data)) return null;
  const draft: Draft<T> = { key, data, savedAt: now, appVersion, ...metadata };
  try {
    store.setItem(key, JSON.stringify(draft));
    return draft;
  } catch {
    return null;   // hết chỗ / chế độ riêng tư: không ném lỗi ra ngoài
  }
}

export function loadDraft<T>(store: DraftStorage, key: string): Draft<T> | null {
  try {
    return decode<T>(store.getItem(key));
  } catch {
    return null;
  }
}

export function clearDraft(store: DraftStorage, key: string): void {
  try {
    store.removeItem(key);
  } catch {
    /* bỏ qua */
  }
}

/**
 * Quyết định có khôi phục nháp hay không khi mở lại biểu mẫu.
 * Không khôi phục nếu nháp đã được xóa, quá cũ, hoặc thuộc phiên bản không tương thích.
 */
export interface RestoreOptions {
  now: number;
  /** Nháp cũ hơn mốc này (ms) coi như hết hạn. Mặc định 7 ngày. */
  maxAgeMs?: number;
  /** Phiên bản ứng dụng hiện tại. Nếu khác `appVersion` của nháp thì vẫn khôi phục nhưng báo `migrated: true`. */
  appVersion?: string;
  schemaVersion?: number;
  tenantId?: string;
  userId?: string;
  validate?: (data: unknown) => boolean;
}

export interface RestoreResult<T> {
  draft: Draft<T> | null;
  expired: boolean;
  migrated: boolean;
  reason?: 'khong-co-nhap' | 'het-han' | 'hong-du-lieu';
}

export function restoreDraft<T>(store: DraftStorage, key: string, opts: RestoreOptions): RestoreResult<T> {
  const d = loadDraft<T>(store, key);
  if (!d) return { draft: null, expired: false, migrated: false, reason: 'khong-co-nhap' };
  if (d.key !== key) return { draft: null, expired: false, migrated: false, reason: 'hong-du-lieu' };

  if (opts.schemaVersion !== undefined && d.schemaVersion !== opts.schemaVersion) return { draft: null, expired: false, migrated: true, reason: 'hong-du-lieu' };
  if (opts.tenantId !== undefined && d.tenantId !== opts.tenantId) return { draft: null, expired: false, migrated: false, reason: 'hong-du-lieu' };
  if (opts.userId !== undefined && d.userId !== opts.userId) return { draft: null, expired: false, migrated: false, reason: 'hong-du-lieu' };
  if (opts.validate && !opts.validate(d.data)) return { draft: null, expired: false, migrated: false, reason: 'hong-du-lieu' };
  const maxAge = opts.maxAgeMs ?? 7 * 24 * 60 * 60 * 1000;
  if (opts.now - d.savedAt > maxAge || (d.expiresAt !== undefined && opts.now >= d.expiresAt)) {
    return { draft: null, expired: true, migrated: false, reason: 'het-han' };
  }
  const migrated = !!opts.appVersion && !!d.appVersion && opts.appVersion !== d.appVersion;
  return { draft: d, expired: false, migrated };
}

/**
 * Hợp nhất nháp đang có với dữ liệu mới tải từ máy chủ.
 * Bản nháp MỚI HƠN thắng. Nếu cùng thời điểm thì ưu tiên máy chủ (an toàn hơn: không đè dữ liệu đã lưu thật).
 */
export interface MergeResult<T> {
  value: { data: T; savedAt: number };
  winner: 'nhap' | 'may-chu';
}

export function mergeDraftWithServer<T>(
  draft: Draft<T> | null,
  server: { data: T; savedAt: number } | null,
): MergeResult<T> {
  if (!draft && !server) throw new Error('không có dữ liệu để hợp nhất');
  if (!draft) return { value: server!, winner: 'may-chu' };
  if (!server) return { value: { data: draft.data, savedAt: draft.savedAt }, winner: 'nhap' };
  return draft.savedAt > server.savedAt
    ? { value: { data: draft.data, savedAt: draft.savedAt }, winner: 'nhap' }
    : { value: server, winner: 'may-chu' };
}

/** Kho giả trong bộ nhớ — dùng cho kiểm thử và cho môi trường không có localStorage. */
export function memoryStore(initial: Record<string, string> = {}): DraftStorage & { dump(): Record<string, string> } {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    setItem: (k, v) => { m.set(k, v); },
    removeItem: (k) => { m.delete(k); },
    dump: () => Object.fromEntries(m),
  };
}

/** Duyệt sâu dữ liệu biểu mẫu trước khi ghi; chống vòng lặp và không làm sập vì object lạ. */
/** Nhận diện tên trường bí mật theo ranh giới từ, tránh chặn nhầm secretariat_note. */
function isSensitiveFieldKey(key: string): boolean {
  const normalized = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
  // Mã số vé dạng token_number không phải access token/bí mật.
  if (normalized === 'token_number') return false;
  return /(^|_)(password|passwd|mat_khau|token|api_key|api_token|access_token|refresh_token|auth_token|secret|client_secret|secret_key|private_key|authorization|cookie|service_role_key|supabase_service_role_key)(_|$)/.test(normalized);
}

/** Duyệt sâu dữ liệu biểu mẫu trước khi ghi; chống vòng lặp và không làm sập vì object lạ. */
function containsSecret(value: unknown, seen = new WeakSet<object>()): boolean {
  if (typeof value === 'string') return looksSecret(value);
  if (value === null || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) if (containsSecret(item, seen)) return true;
    return false;
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveFieldKey(key) || containsSecret(item, seen)) return true;
  }
  return false;
}

/** Kiểm tra nhanh: chuỗi có chứa mẫu giống token/bí mật không (để chặn lưu nháp bẩn). */
export function looksSecret(value: string): boolean {
  const v = value.trim();
  // JWT (3 phần base64url), khóa Supabase, khóa API dài, mật khẩu dạng "password=..."
  // JWT có thể nằm trong nội dung ghi chú (ví dụ "Bearer <token>"). Giới hạn từng
  // đoạn ở 4096 ký tự để tránh regex không giới hạn/backtracking trên văn bản dài.
  const jwtPattern = /(?:^|[^A-Za-z0-9_-])[A-Za-z0-9_-]{10,4096}\.[A-Za-z0-9_-]{10,4096}\.[A-Za-z0-9_-]{10,4096}(?:$|[^A-Za-z0-9_-])/;
  if (jwtPattern.test(v)) return true;
  if (/\bsb_(secret|publishable)_[A-Za-z0-9_-]{10,}/.test(v)) return true;
  if (/\b(password|mat_khau|mật khẩu|api[_-]?key|secret)\s*[:=]\s*\S+/i.test(v)) return true;
  return false;
}
