import { useState } from 'react';

type WalletSection = 'overview' | 'deposits' | 'sms' | 'ledger';

const sections: { key: WalletSection; label: string }[] = [
  { key: 'overview', label: 'Tổng quan ví' },
  { key: 'deposits', label: 'Nạp tiền VietQR' },
  { key: 'sms', label: 'Cước SMS' },
  { key: 'ledger', label: 'Sổ cái & lịch sử' },
];

const panelStyle: React.CSSProperties = {
  background: 'var(--sa-card, var(--surface, #fff))',
  border: '1px solid var(--sa-border, var(--border, #e5e7eb))',
  borderRadius: 16,
  padding: 20,
};

export function SuperAdminWallet() {
  const [section, setSection] = useState<WalletSection>('overview');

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
        <span style={{ borderRadius: 999, padding: '7px 11px', background: '#fff4d6', color: '#805500', fontSize: 12, fontWeight: 700 }}>
          CHƯA KẾT NỐI THANH TOÁN / SMS
        </span>
      </div>

      <nav aria-label="Phân hệ ví nền tảng" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {sections.map((item) => (
          <button key={item.key} type="button" onClick={() => setSection(item.key)}
            aria-pressed={section === item.key}
            style={{ border: '1px solid var(--sa-border, #d9dee7)', borderRadius: 10, padding: '9px 14px', cursor: 'pointer',
              background: section === item.key ? 'var(--sa-accent, #183b67)' : 'transparent',
              color: section === item.key ? '#fff' : 'inherit', fontWeight: 650 }}>
            {item.label}
          </button>
        ))}
      </nav>

      {section === 'overview' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
          {[
            ['Số dư khả dụng', 'Chưa có dữ liệu'],
            ['Tiền đang giữ', 'Chưa có dữ liệu'],
            ['Tổng nạp', 'Chưa có dữ liệu'],
            ['Chi phí SMS', 'Chưa có dữ liệu'],
          ].map(([label, value]) => (
            <div key={label} style={panelStyle}>
              <div style={{ fontSize: 13, opacity: .68 }}>{label}</div>
              <div style={{ marginTop: 12, fontSize: 19, fontWeight: 750 }}>{value}</div>
              <div style={{ marginTop: 6, fontSize: 12, opacity: .6 }}>Chờ kết nối sổ cái SA11</div>
            </div>
          ))}
        </div>
      )}

      {section === 'deposits' && (
        <div style={panelStyle}>
          <h3 style={{ marginTop: 0 }}>Nạp tiền qua VietQR</h3>
          <p>Chức năng tạo mã QR và mã tham chiếu sẽ hoạt động sau khi cấu hình tài khoản nhận tiền và nguồn xác nhận giao dịch ngân hàng.</p>
          <p style={{ marginBottom: 0, fontWeight: 650 }}>Nguyên tắc: quét QR hoặc gửi ảnh chuyển khoản không làm tăng số dư. Chỉ giao dịch ngân hàng đã xác thực mới được ghi có.</p>
        </div>
      )}

      {section === 'sms' && (
        <div style={panelStyle}>
          <h3 style={{ marginTop: 0 }}>Đơn giá và kiểm soát SMS</h3>
          <p>Chưa có đơn giá được cấu hình. Chưa gửi SMS tính phí qua ví TMS.</p>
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
          <p>Chưa có dữ liệu sổ cái. Khi backend được triển khai, lịch sử sẽ chỉ ghi nối tiếp; không sửa hoặc xóa bút toán cũ.</p>
          <p style={{ marginBottom: 0 }}>Các loại bút toán: nạp đã xác thực, giữ phí OTP, quyết toán SMS, hoàn giữ phí và điều chỉnh bằng bút toán đảo.</p>
        </div>
      )}
    </section>
  );
}
