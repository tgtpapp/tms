export type WalletEntryType = 'deposit' | 'hold' | 'sms_charge' | 'hold_release' | 'adjustment_credit' | 'adjustment_debit';

export interface WalletLedgerEntry {
  id: string;
  entry_type: WalletEntryType;
  amount_vnd: number;
  reference: string;
  created_at: string;
}

export interface WalletBalance {
  availableVnd: number;
  heldVnd: number;
  totalCreditedVnd: number;
  totalDebitedVnd: number;
}

function assertVnd(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('Số tiền VND phải là số nguyên không âm và nằm trong giới hạn an toàn');
  }
}

/** Tính số dư từ ledger; không lấy số dư do trình duyệt tự nhập làm nguồn sự thật. */
export function summarizeWalletLedger(entries: WalletLedgerEntry[]): WalletBalance {
  let availableVnd = 0;
  let heldVnd = 0;
  let totalCreditedVnd = 0;
  let totalDebitedVnd = 0;

  for (const entry of entries) {
    assertVnd(entry.amount_vnd);
    switch (entry.entry_type) {
      case 'deposit':
      case 'adjustment_credit':
        availableVnd += entry.amount_vnd;
        totalCreditedVnd += entry.amount_vnd;
        break;
      case 'hold':
        if (availableVnd < entry.amount_vnd) throw new Error('Ledger không hợp lệ: giữ tiền vượt số dư');
        availableVnd -= entry.amount_vnd;
        heldVnd += entry.amount_vnd;
        break;
      case 'sms_charge':
        if (heldVnd < entry.amount_vnd) throw new Error('Ledger không hợp lệ: quyết toán vượt khoản đang giữ');
        heldVnd -= entry.amount_vnd;
        totalDebitedVnd += entry.amount_vnd;
        break;
      case 'hold_release':
        if (heldVnd < entry.amount_vnd) throw new Error('Ledger không hợp lệ: hoàn giữ vượt khoản đang giữ');
        heldVnd -= entry.amount_vnd;
        availableVnd += entry.amount_vnd;
        break;
      case 'adjustment_debit':
        if (availableVnd < entry.amount_vnd) throw new Error('Ledger không hợp lệ: điều chỉnh làm âm số dư');
        availableVnd -= entry.amount_vnd;
        totalDebitedVnd += entry.amount_vnd;
        break;
      default:
        throw new Error('Ledger không hợp lệ: loại bút toán không được hỗ trợ');
    }
    if (![availableVnd, heldVnd, totalCreditedVnd, totalDebitedVnd].every(Number.isSafeInteger)) {
      throw new Error('Tổng tiền ví vượt giới hạn số nguyên an toàn');
    }
  }

  return { availableVnd, heldVnd, totalCreditedVnd, totalDebitedVnd };
}

/** Tạo khóa idempotency ổn định cho một lần xác minh OTP; không chứa OTP hoặc secret. */
export function makeOtpIdempotencyKey(input: { tenantId: string; userId: string; requestId: string }): string {
  const tenantId = input.tenantId.trim();
  const userId = input.userId.trim();
  const requestId = input.requestId.trim();
  if (!tenantId || !userId || !requestId || tenantId.length > 64 || userId.length > 64 || requestId.length > 64) {
    throw new Error('Định danh yêu cầu OTP không hợp lệ');
  }
  return `otp:${tenantId}:${userId}:${requestId}`;
}
