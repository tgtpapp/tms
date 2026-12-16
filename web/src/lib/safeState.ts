// Điểm an toàn khi chuyển phiên bản (Silent Update – Zero Interruption).
//
// Quy tắc: CHỈ được kích hoạt phiên bản mới khi mọi điều kiện an toàn đều ĐÃ XÁC MINH là đạt.
// Nếu một điều kiện "không rõ" (undefined/null/không đọc được) thì coi như KHÔNG an toàn và
// giữ nguyên phiên bản đang chạy. Đây là chủ ý: thà chậm cập nhật còn hơn mất dữ liệu người dùng.
//
// Mô-đun thuần (không phụ thuộc DOM) để kiểm thử được bằng node --test.

export interface SafeStateInput {
  /** Có ô nhập/soạn thảo đang có thay đổi chưa lưu. `undefined` = không xác định được. */
  unsavedEdits?: boolean;
  /** Có hộp thoại nghiệp vụ đang mở / đang chờ xác nhận. */
  dialogOpen?: boolean;
  /** Có yêu cầu ghi dữ liệu (INSERT/UPDATE/RPC) đang chờ hoàn tất. */
  writeInFlight?: boolean;
  /** Có tác vụ tải lên/xuống hoặc quy trình nhiều bước đang chạy. */
  transferInFlight?: boolean;
  /** Có phiên bản mới đã tải xong ở nền và đang chờ kích hoạt. */
  updateWaiting?: boolean;
  /** Đang mất mạng (không thể xác minh tương thích). */
  offline?: boolean;
}

export type BlockReason =
  | 'chua-co-ban-moi'
  | 'dang-nhap-do'
  | 'dang-mo-hop-thoai'
  | 'dang-ghi-du-lieu'
  | 'dang-tai-lieu'
  | 'mat-mang'
  | 'khong-xac-dinh-duoc-trang-thai';

export interface SafeStateVerdict {
  safe: boolean;
  reasons: BlockReason[];
}

/**
 * Quyết định có được chuyển sang phiên bản mới hay không.
 *
 * Nguyên tắc "fail closed": mọi trường KHÔNG phải `false` tường minh đều bị coi là rủi ro.
 * Nhờ vậy một lỗi lập trình (quên truyền trạng thái) sẽ KHÔNG bao giờ dẫn tới reload oan.
 */
export function evaluateSafeState(input: SafeStateInput): SafeStateVerdict {
  const reasons: BlockReason[] = [];

  if (input.updateWaiting !== true) reasons.push('chua-co-ban-moi');
  if (input.offline !== false) reasons.push('mat-mang');

  // Ba trạng thái dưới đây phải là `false` tường minh. undefined/null = không xác định được.
  if (input.unsavedEdits !== false) reasons.push('dang-nhap-do');
  if (input.dialogOpen !== false) reasons.push('dang-mo-hop-thoai');
  if (input.writeInFlight !== false) reasons.push('dang-ghi-du-lieu');
  if (input.transferInFlight !== false) reasons.push('dang-tai-lieu');

  // "khong-xac-dinh-duoc-trang-thai": dấu hiệu rõ ràng nhất là có trường bị thiếu.
  const missing = [input.unsavedEdits, input.dialogOpen, input.writeInFlight, input.transferInFlight]
    .some((v) => v === undefined || v === null);
  if (missing) reasons.push('khong-xac-dinh-duoc-trang-thai');

  return { safe: reasons.length === 0, reasons: [...new Set(reasons)] };
}

/** Chỉ kích hoạt worker mới khi đã chắc chắn an toàn. */
export function shouldActivateUpdate(input: SafeStateInput): boolean {
  return evaluateSafeState(input).safe;
}

// ---------------------------------------------------------------------------
// Đếm thao tác ghi dữ liệu đang chờ (dùng cho lớp tích hợp trong app).
// ---------------------------------------------------------------------------
export interface ActivityTracker {
  begin(): void;
  end(): void;
  beginTransfer(): void;
  endTransfer(): void;
  pending(): number;
  transferPending(): number;
  /** Ghi nhận trạng thái "có thay đổi chưa lưu" của các biểu mẫu đang mở. */
  setUnsaved(key: string, dirty: boolean): void;
  setDialog(open: boolean): void;
  unsavedKeys(): string[];
  snapshot(): Required<Pick<SafeStateInput, 'unsavedEdits' | 'writeInFlight' | 'dialogOpen' | 'transferInFlight'>>;
}

export function createActivityTracker(): ActivityTracker {
  let pending = 0;
  let transferPending = 0;
  let dialogOpen = false;
  const dirty = new Set<string>();
  return {
    begin() { pending += 1; },
    // Không để âm: gọi end() thừa (ví dụ lỗi lặp) không được làm sai trạng thái an toàn.
    end() { pending = Math.max(0, pending - 1); },
    beginTransfer() { transferPending += 1; },
    endTransfer() { transferPending = Math.max(0, transferPending - 1); },
    pending() { return pending; },
    transferPending() { return transferPending; },
    setUnsaved(key, isDirty) { if (isDirty) dirty.add(key); else dirty.delete(key); },
    setDialog(open) { dialogOpen = open; },
    unsavedKeys() { return [...dirty]; },
    snapshot() {
      return {
        unsavedEdits: dirty.size > 0,
        writeInFlight: pending > 0,
        dialogOpen,
        transferInFlight: transferPending > 0,
      };
    },
  };
}
