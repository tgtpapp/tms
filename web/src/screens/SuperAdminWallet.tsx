import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { vietQrPayload } from '../lib/vietqr';

const SHB_BIN = '970443';
const SHB_ACCOUNT = '0937745245';
const SHB_HOLDER = 'TRUONG VAN HUNG';

type WalletSection = 'overview' | 'deposits' | 'sms' | 'ledger';
type WalletSummary = {
  balance_vnd?: number;
  active_holds_vnd?: number;
  total_credited_vnd?: number;
  total_sms_charged_vnd?: number;
  currency?: string;
};
type LedgerRow = {
  id: string;
  entry_type: string;
  amount_vnd: number;
  reference_id: string;
  created_at: string;
  status?: string;
};
type DepositIntent = { id?: string; reference?: string; amount_vnd?: number; status?: string };

const sections: { key: WalletSection; label: string }[] = [
  { key: 'overview', label: 'Tổng quan ví' },
  { key: 'deposits', label: 'Yêu cầu nạp tiền' },
  { key: 'sms', label: 'Cước SMS' },
  { key: 'ledger', label: 'Sổ cái & lịch sử' },
];

const panelStyle: React.CSSProperties = {
  background: 'var(--sa-surface, var(--surface, #fff))',
  border: '1px solid var(--sa-line, var(--border, #e5e7eb))',
  borderRadius: 16,
  padding: 'clamp(14px, 2.6vw, 20px)',
};

const money = (value?: number) => Number.isSafeInteger(value)
  ? new Intl.NumberFormat('vi-VN').format(Number(value)) + ' ₫'
  : '—';

export function SuperAdminWallet({ canManage = false }: { canManage?: boolean }) {
  const [section, setSection] = useState<WalletSection>('overview');
  const [summary, setSummary] = useState<WalletSummary | null>(null);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [pricing, setPricing] = useState<Record<string, unknown> | null>(null);
  const [smsPrice, setSmsPrice] = useState('');
  const [amount, setAmount] = useState('100000');
  const [deposit, setDeposit] = useState<DepositIntent | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const invoke = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    const { data, error: invokeError } = await supabase.functions.invoke('platform-wallet', {
      body: { action, ...extra },
    });
    if (invokeError) {
      const payload = invokeError instanceof Error ? invokeError.message : 'Lỗi kết nối dịch vụ ví';
      throw new Error(payload);
    }
    if (data && typeof data === 'object' && 'error' in data) {
      throw new Error(String((data as { error: string }).error));
    }
    return data as unknown;
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [summaryData, ledgerData, pricingData] = await Promise.all([
        invoke('summary'),
        invoke('ledger', { limit: 50 }),
        invoke('sms_pricing'),
      ]);
      setSummary((summaryData && typeof summaryData === 'object' ? summaryData : null) as WalletSummary | null);
      setLedger(Array.isArray(ledgerData) ? ledgerData as LedgerRow[] : []);
      const pricingRecord = pricingData && typeof pricingData === 'object' ? pricingData as Record<string, unknown> : null;
      setPricing(pricingRecord);
      if (pricingRecord && Number.isSafeInteger(pricingRecord.price_per_otp_vnd)) setSmsPrice(String(pricingRecord.price_per_otp_vnd));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được dữ liệu ví');
    } finally {
      setLoading(false);
    }
  }, [invoke]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function createDeposit() {
    const amountVnd = Number(amount);
    if (!Number.isSafeInteger(amountVnd) || amountVnd < 10000 || amountVnd > 500000000) {
      setError('Số tiền nạp phải từ 10.000 đến 500.000.000 đồng.');
      return;
    }
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const idempotencyKey = globalThis.crypto?.randomUUID?.();
      if (!idempotencyKey) throw new Error('Thiết bị không hỗ trợ tạo mã yêu cầu an toàn.');
      const { data, error: invokeError } = await supabase.functions.invoke('platform-wallet', {
        body: { action: 'create_deposit_intent', amount_vnd: amountVnd },
        headers: { 'Idempotency-Key': idempotencyKey },
      });
      if (invokeError) throw new Error(invokeError.message);
      if (data && typeof data === 'object' && 'error' in data) throw new Error(String((data as { error: string }).error));
      setDeposit(data as DepositIntent);
      setNotice('Đã tạo yêu cầu nạp chờ xác nhận. Số dư chưa thay đổi.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được yêu cầu nạp');
    } finally {
      setLoading(false);
    }
  }

  async function saveSmsPricing() {
    const price = Number(smsPrice);
    if (!Number.isSafeInteger(price) || price < 1 || price > 100000) {
      setError('Đơn giá OTP phải là số nguyên từ 1 đến 100.000 VND.');
      return;
    }
    setLoading(true);
    setError('');
    setNotice('');
    try {
      await invoke('sms_pricing_update', { price_per_otp_vnd: price, reason: 'Cập nhật đơn giá SMS OTP tại Super Admin' });
      setNotice('Đã gửi yêu cầu cập nhật đơn giá. Backend sẽ ghi audit và áp dụng phiên bản giá mới.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không cập nhật được đơn giá SMS');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-label="TMS Wallet và SMS Billing" style={{ display: 'grid', gap: 18 }}>
      <div style={{ ...panelStyle, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '.08em', opacity: .65 }}>SA11 · PLATFORM FINANCE</div>
          <h2 style={{ margin: '8px 0 6px', fontSize: 22 }}>TMS Wallet & SMS Billing</h2>
          <p style={{ margin: 0, opacity: .72, maxWidth: 720 }}>
            Ví cấp nền tảng do Super Admin quản lý. Ứng dụng TMS nhà xe chỉ gửi yêu cầu OTP xác minh,
            không hiển thị số dư, đơn giá hoặc thông tin nạp tiền.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ borderRadius: 999, padding: '7px 11px', background: summary ? '#e8f6ed' : '#fff4d6', color: summary ? '#17643a' : '#805500', fontSize: 12, fontWeight: 700 }}>
            {summary ? 'BACKEND ĐÃ KẾT NỐI' : error ? 'BACKEND CHƯA SẴN SÀNG' : 'ĐANG KIỂM TRA'}
          </span>
          <button type="button" onClick={() => void refresh()} disabled={loading}
            style={{ border: '1px solid var(--sa-line, #d9dee7)', borderRadius: 10, padding: '9px 14px', cursor: 'pointer', background: 'var(--sa-surface)', color: 'inherit' }}>
            {loading ? 'Đang tải…' : 'Làm mới dữ liệu'}
          </button>
        </div>
      </div>

      {error && <div role="alert" style={{ ...panelStyle, borderColor: '#c66', color: '#a22' }}>{error}</div>}
      {notice && <div role="status" style={panelStyle}>{notice}</div>}

      <nav aria-label="Phân hệ ví nền tảng" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {sections.map((item) => (
          <button key={item.key} type="button" onClick={() => setSection(item.key)}
            aria-pressed={section === item.key}
            style={{ border: '1px solid var(--sa-line, #d9dee7)', borderRadius: 10, padding: '9px 14px', cursor: 'pointer',
              background: section === item.key ? 'var(--sa-accent, #183b67)' : 'transparent',
              color: section === item.key ? '#fff' : 'inherit', fontWeight: 650 }}>
            {item.label}
          </button>
        ))}
      </nav>

      {section === 'overview' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
          {[
            ['Số dư khả dụng', money(summary?.balance_vnd)],
            ['Tiền đang giữ', money(summary?.active_holds_vnd)],
            ['Tổng nạp', money(summary?.total_credited_vnd)],
            ['Tổng đã chi SMS', money(summary?.total_sms_charged_vnd)],
          ].map(([label, value]) => (
            <div key={label} style={panelStyle}>
              <div style={{ fontSize: 13, opacity: .68 }}>{label}</div>
              <div style={{ marginTop: 12, fontSize: 19, fontWeight: 750 }}>{value}</div>
              <div style={{ marginTop: 6, fontSize: 12, opacity: .6 }}>Nguồn: sổ cái nền tảng SA11</div>
            </div>
          ))}
        </div>
      )}

      {section === 'deposits' && (
        <div style={panelStyle}>
          <h3 style={{ marginTop: 0 }}>Tạo yêu cầu nạp tiền</h3>
          <p>Chuyển khoản vào tài khoản SHB bên dưới bằng QR có sẵn số tiền và mã tham chiếu. Tiền chỉ được cộng vào ví sau khi hệ thống nhận được xác nhận giao dịch đáng tin cậy từ ngân hàng/đối tác đối soát.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
            <div style={{ padding: 14, borderRadius: 12, background: 'var(--sa-surface-soft, #f3f5f8)' }}>
              <div style={{ fontSize: 12, opacity: .65 }}>NGÂN HÀNG NHẬN</div><strong>SHB · 970443</strong>
              <div style={{ marginTop: 8, fontSize: 12, opacity: .65 }}>SỐ TÀI KHOẢN</div><strong>0937745245</strong>
              <div style={{ marginTop: 8, fontSize: 12, opacity: .65 }}>CHỦ TÀI KHOẢN</div><strong>TRUONG VAN HUNG</strong>
            </div>
            <div style={{ padding: 14, borderRadius: 12, border: '1px solid var(--sa-line, #d9dee7)' }}>
              <strong>Quy trình nạp tự động</strong>
              <ol style={{ marginBottom: 0, paddingLeft: 20 }}>
                <li>Tạo yêu cầu nạp để cấp mã tham chiếu riêng.</li>
                <li>Quét QR và chuyển đúng số tiền.</li>
                <li>Chờ xác minh giao dịch ngân hàng rồi ví mới được cộng tiền.</li>
              </ol>
            </div>
          </div>
          {canManage ? <>
            <label htmlFor="sa11-deposit-amount" style={{ display: 'block', marginBottom: 6, fontWeight: 650 }}>Số tiền (VND)</label>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <input id="sa11-deposit-amount" inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value)}
                style={{ minWidth: 150, flex: '1 1 180px', maxWidth: '100%', padding: 10, borderRadius: 9, border: '1px solid var(--sa-line, #d9dee7)', background: 'var(--sa-surface)', color: 'inherit' }} />
              <button type="button" onClick={() => void createDeposit()} disabled={loading}
                style={{ border: 0, borderRadius: 9, padding: '10px 16px', background: 'var(--sa-accent, #183b67)', color: '#fff', fontWeight: 700 }}>
                Tạo yêu cầu nạp
              </button>
            </div>
          </> : <p role="note">Tài khoản hiện có quyền xem ví. Cần quyền SA11.manage để tạo yêu cầu nạp tiền.</p>}
          {deposit && <div role="status" style={{ marginTop: 14, padding: 12, borderRadius: 10, background: 'var(--sa-surface-soft, #f3f5f8)' }}>
            <strong>Yêu cầu nạp đang chờ</strong>
            <div>Mã tham chiếu: {deposit.reference ?? deposit.id ?? 'Đã tạo'}</div>
            <div>Số tiền: {money(deposit.amount_vnd ?? Number(amount))}</div>
            <div>Trạng thái: {deposit.status ?? 'pending'} · Chưa ghi có</div>
            {(() => {
              const reference = deposit.reference ?? deposit.id;
              const depositAmount = deposit.amount_vnd ?? Number(amount);
              if (!reference || !Number.isSafeInteger(depositAmount)) return null;
              return <DepositQr amount={depositAmount} reference={String(reference)} />;
            })()}
          </div>}
          <p style={{ marginBottom: 0, marginTop: 14, fontWeight: 650 }}>Không xác nhận nạp tiền bằng ảnh biên lai hoặc thao tác quét QR. Hiện QR đã gắn tài khoản SHB và mã tham chiếu, nhưng chức năng tự động cộng số dư chỉ hoạt động sau khi kết nối webhook/API biến động số dư có xác thực.</p>
        </div>
      )}

      {section === 'sms' && (
        <div style={panelStyle}>
          <h3 style={{ marginTop: 0 }}>Đơn giá và kiểm soát SMS</h3>
          <p>Trạng thái cấu hình: {pricing?.configured === true ? 'Đã cấu hình cước SMS' : 'Chưa có đơn giá OTP được cấu hình'}.
            {pricing && Number.isSafeInteger(pricing.price_per_otp_vnd) ? ` Đơn giá hiện hành: ${money(Number(pricing.price_per_otp_vnd))}.` : ''}</p>
          {canManage ? <>
            <label htmlFor="sa11-sms-price" style={{ display: 'block', marginBottom: 6, fontWeight: 650 }}>Đơn giá nội bộ mỗi OTP (VND)</label>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
              <input id="sa11-sms-price" inputMode="numeric" value={smsPrice} onChange={(event) => setSmsPrice(event.target.value)}
                placeholder="Ví dụ: 1.000" style={{ minWidth: 150, flex: '1 1 180px', maxWidth: '100%', padding: 10, borderRadius: 9, border: '1px solid var(--sa-line, #d9dee7)', background: 'var(--sa-surface)', color: 'inherit' }} />
              <button type="button" onClick={() => void saveSmsPricing()} disabled={loading}
                style={{ border: 0, borderRadius: 9, padding: '10px 16px', background: 'var(--sa-accent, #183b67)', color: '#fff', fontWeight: 700 }}>
                Lưu đơn giá
              </button>
            </div>
          </> : <p role="note">Tài khoản hiện có quyền xem đơn giá. Cần quyền SA11.manage để cập nhật cước SMS.</p>}
          <p style={{ fontSize: 12, opacity: .68 }}>Mỗi lần đổi giá phải được backend ghi phiên bản và nhật ký kiểm toán; giá mới chỉ áp dụng cho yêu cầu OTP phát sinh sau thời điểm hiệu lực.</p>
          <ul>
            <li>Chỉ phục vụ OTP xác minh số điện thoại.</li>
            <li>Kiểm tra số dư và giữ phí nguyên tử trước khi gửi.</li>
            <li>Hết số dư thì dừng gửi; không cho phép số dư âm.</li>
            <li>Không ghi trùng phí khi nhà cung cấp gửi lại callback.</li>
          </ul>
          <p style={{ marginBottom: 0, opacity: .7 }}>Kết nối nhà cung cấp được thiết kế mở; chưa chọn nhà cung cấp và chưa lưu API key.</p>
        </div>
      )}

      {section === 'ledger' && (
        <div style={panelStyle}>
          <h3 style={{ marginTop: 0 }}>Sổ cái và lịch sử giao dịch</h3>
          {ledger.length === 0 ? <p>Chưa có bút toán hoặc backend sổ cái chưa được kích hoạt.</p> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 560 }}>
                <thead><tr><th align="left">Thời gian</th><th align="left">Loại</th><th align="left">Tham chiếu</th><th align="right">Số tiền</th></tr></thead>
                <tbody>{ledger.map((row) => <tr key={row.id} style={{ borderTop: '1px solid var(--sa-line, #e5e7eb)' }}>
                  <td>{new Date(row.created_at).toLocaleString('vi-VN')}</td>
                  <td>{row.entry_type}</td><td>{row.reference_id}</td><td align="right">{money(row.amount_vnd)}</td>
                </tr>)}</tbody>
              </table>
            </div>
          )}
          <p style={{ marginBottom: 0, marginTop: 12 }}>Sổ cái chỉ ghi nối tiếp; không sửa hoặc xóa bút toán cũ. Sai sót được xử lý bằng bút toán đảo.</p>
        </div>
      )}
    </section>
  );
}

/** Quick Link VietQR chuẩn: BIN-Tài khoản-Template.png?amount=&addInfo=&accountName= */
function vietQrUrl(amount: number, reference: string): string {
  return `https://img.vietqr.io/image/${SHB_BIN}-${SHB_ACCOUNT}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(reference)}&accountName=${encodeURIComponent(SHB_HOLDER)}`;
}

/** Sinh mã QR EMVCo/VietQR ngay trên trình duyệt làm dự phòng khi dịch vụ ảnh ngoài không tải được. */
function localVietQrDataUrl(amount: number, reference: string): Promise<string> {
  return QRCode.toDataURL(vietQrPayload(SHB_BIN, SHB_ACCOUNT, amount, reference), {
    margin: 2, width: 880, errorCorrectionLevel: 'M',
  });
}

function DepositQr({ amount, reference }: { amount: number; reference: string }) {
  const remoteUrl = vietQrUrl(amount, reference);
  // Một nguồn ảnh dùng chung cho thẻ <img>, link "Mở mã QR kích thước lớn" và modal phóng to.
  const [qrSrc, setQrSrc] = useState(remoteUrl);
  const [fallbackSrc, setFallbackSrc] = useState('');
  const [qrError, setQrError] = useState('');
  const [enlarged, setEnlarged] = useState(false);

  // Chuẩn bị sẵn QR cục bộ để onError đổi ảnh ngay lập tức, kể cả khi mất mạng.
  useEffect(() => {
    setQrSrc(remoteUrl);
    setFallbackSrc('');
    setQrError('');
    setEnlarged(false);
    let cancelled = false;
    void localVietQrDataUrl(amount, reference)
      .then((dataUrl) => { if (!cancelled) setFallbackSrc(dataUrl); })
      .catch(() => { /* onError sẽ thử sinh lại khi cần */ });
    return () => { cancelled = true; };
  }, [amount, reference, remoteUrl]);

  const handleQrError = useCallback(() => {
    if (qrSrc.startsWith('data:image/')) {
      setQrError('Không tạo được mã QR. Vui lòng chuyển khoản theo thông tin tài khoản SHB bên trên.');
      return;
    }
    if (fallbackSrc) { setQrSrc(fallbackSrc); return; }
    void localVietQrDataUrl(amount, reference)
      .then((dataUrl) => { setFallbackSrc(dataUrl); setQrSrc(dataUrl); })
      .catch(() => setQrError('Không tạo được mã QR. Vui lòng chuyển khoản theo thông tin tài khoản SHB bên trên.'));
  }, [amount, fallbackSrc, qrSrc, reference]);

  useEffect(() => {
    if (!enlarged) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setEnlarged(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enlarged]);

  const imgProps = {
    alt: 'Mã QR chuyển khoản SHB nạp ví TMS',
    referrerPolicy: 'no-referrer' as const,
    onError: handleQrError,
  };

  return <div style={{ marginTop: 14, display: 'grid', justifyItems: 'start', gap: 8 }}>
    <img src={qrSrc} {...imgProps} width={260} height={260}
      style={{ maxWidth: '100%', height: 'auto', borderRadius: 12, border: '1px solid var(--sa-line, #d9dee7)' }} />
    {qrError && <small role="alert" style={{ color: '#a22' }}>{qrError}</small>}
    <a href={qrSrc} target="_blank" rel="noopener noreferrer"
      onClick={(event) => {
        // Click thường mở modal ngay trong trang (data URL không thể mở bằng điều hướng trực tiếp);
        // giữ href hợp lệ cho trường hợp mở tab mới bằng phím/.menu chuột.
        if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          setEnlarged(true);
        }
      }}>
      Mở mã QR kích thước lớn
    </a>
    <small>Quét bằng ứng dụng ngân hàng. Nội dung chuyển khoản phải giữ nguyên mã tham chiếu.</small>
    {enlarged && (
      <div role="dialog" aria-modal="true" aria-label="Mã QR chuyển khoản SHB kích thước lớn"
        onClick={() => setEnlarged(false)}
        style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(10, 20, 35, .72)', display: 'grid', placeItems: 'center', padding: 16 }}>
        <div onClick={(event) => event.stopPropagation()}
          style={{ ...panelStyle, width: '100%', maxWidth: 560, display: 'grid', justifyItems: 'center', gap: 12 }}>
          <strong style={{ justifySelf: 'stretch' }}>Mã QR nạp ví TMS · SHB</strong>
          <img src={qrSrc} {...imgProps}
            style={{ width: 'min(84vw, 460px)', height: 'auto', borderRadius: 12, border: '1px solid var(--sa-line, #d9dee7)' }} />
          <div style={{ justifySelf: 'stretch', fontSize: 13, display: 'grid', gap: 4 }}>
            <div>Ngân hàng: <strong>SHB ({SHB_BIN})</strong> · Tài khoản: <strong>{SHB_ACCOUNT}</strong></div>
            <div>Chủ tài khoản: <strong>{SHB_HOLDER}</strong></div>
            <div>Số tiền: <strong>{money(amount)}</strong> · Nội dung: <strong>{reference}</strong></div>
          </div>
          <button type="button" onClick={() => setEnlarged(false)}
            style={{ border: '1px solid var(--sa-line, #d9dee7)', borderRadius: 9, padding: '8px 16px', cursor: 'pointer', background: 'var(--sa-surface)', color: 'inherit', fontWeight: 700 }}>
            Đóng
          </button>
        </div>
      </div>
    )}
  </div>;
}
