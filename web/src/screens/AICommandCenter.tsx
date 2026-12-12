import './AICommandCenter.css';

const capabilities = [
  { icon: 'fi-rr-users', title: 'Đội ngũ AI', description: 'Quản lý hồ sơ, vai trò, chuyên môn và phạm vi công việc của từng nhân viên AI.' },
  { icon: 'fi-rr-list-check', title: 'Điều phối nhiệm vụ', description: 'Tiếp nhận, phân công, theo dõi tiến độ và lưu lại kết quả của từng nhiệm vụ.' },
  { icon: 'fi-rr-comments', title: 'Phòng thảo luận', description: 'Nền tảng để các nhân viên AI trao đổi, phản biện và phối hợp theo nhiệm vụ.' },
  { icon: 'fi-rr-shield-check', title: 'Giám sát & phê duyệt', description: 'Mọi hành động quan trọng đều có nhật ký và chờ người có thẩm quyền phê duyệt.' },
];

export function AICommandCenterScreen() {
  return (
    <section className="tms-ai-center" aria-labelledby="tms-ai-center-title">
      <header className="tms-ai-hero">
        <div className="tms-ai-hero-copy">
          <span className="tms-ai-eyebrow"><i className="fi fi-rr-command" aria-hidden="true" /> TMS INTELLIGENCE</span>
          <h1 id="tms-ai-center-title">AI Command Center</h1>
          <p>Trung tâm chỉ huy và giám sát lực lượng AI trong hệ thống TMS.</p>
          <div className="tms-ai-state"><span className="tms-ai-state-dot" /> Đang ở giai đoạn khởi tạo nền tảng</div>
        </div>
        <div className="tms-ai-orbit" aria-hidden="true">
          <div className="tms-ai-orbit-ring tms-ai-orbit-ring-a" />
          <div className="tms-ai-orbit-ring tms-ai-orbit-ring-b" />
          <div className="tms-ai-orbit-core"><i className="fi fi-rr-brain-circuit" /></div>
          <span className="tms-ai-orbit-node tms-ai-orbit-node-a" />
          <span className="tms-ai-orbit-node tms-ai-orbit-node-b" />
          <span className="tms-ai-orbit-node tms-ai-orbit-node-c" />
        </div>
      </header>

      <section className="tms-ai-overview" aria-label="Trạng thái trung tâm AI">
        <article className="tms-ai-overview-card">
          <span className="tms-ai-overview-label">Nhân viên AI</span>
          <strong>Chưa khởi tạo</strong>
          <small>Danh mục lực lượng AI sẽ được thiết lập ở giai đoạn tiếp theo.</small>
        </article>
        <article className="tms-ai-overview-card">
          <span className="tms-ai-overview-label">Nhiệm vụ</span>
          <strong>Chưa có dữ liệu</strong>
          <small>Chưa có bộ điều phối nhiệm vụ được kết nối.</small>
        </article>
        <article className="tms-ai-overview-card">
          <span className="tms-ai-overview-label">Giám sát</span>
          <strong>Con người nắm quyền</strong>
          <small>AI chưa được cấp quyền tự thực thi hành động nghiệp vụ.</small>
        </article>
      </section>

      <section className="tms-ai-section">
        <div className="tms-ai-section-heading">
          <div><span className="tms-ai-kicker">KIẾN TRÚC NỀN TẢNG</span><h2>Các phân hệ điều hành</h2></div>
          <span className="tms-ai-tag">PHASE 01 · FOUNDATION</span>
        </div>
        <div className="tms-ai-capabilities">
          {capabilities.map((item, index) => (
            <article className="tms-ai-capability" key={item.title}>
              <span className="tms-ai-capability-icon"><i className={`fi ${item.icon}`} aria-hidden="true" /></span>
              <span className="tms-ai-capability-index">0{index + 1}</span>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
              <span className="tms-ai-coming">Đang trong lộ trình</span>
            </article>
          ))}
        </div>
      </section>

      <aside className="tms-ai-governance">
        <span className="tms-ai-governance-icon"><i className="fi fi-rr-user-shield" aria-hidden="true" /></span>
        <div>
          <h2>Nguyên tắc vận hành cốt lõi</h2>
          <p>AI đề xuất và thực hiện trong phạm vi được cấp. Người quản trị TMS giữ quyền giám sát, dừng nhiệm vụ và phê duyệt cuối cùng. Không tự ý ghi dữ liệu nghiệp vụ, thay đổi quyền hoặc triển khai hệ thống.</p>
        </div>
      </aside>
      <p className="tms-ai-footnote">Đây là khung giao diện nền tảng. Chưa có nhân viên AI, tác vụ tự động hoặc kết nối điều phối nào được kích hoạt ở phiên bản này.</p>
    </section>
  );
}
