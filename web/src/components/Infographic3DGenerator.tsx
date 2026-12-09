import React, { useRef, useState } from "react";
import html2canvas from "html2canvas";

export interface InfographicData {
  xe16?: number;
  xe29?: number;
  xeTai?: number;
  bhDi?: number;
  bhVe?: number;
  hnDi?: number;
  hnVe?: number;
  bhKm?: number;
  hnKm?: number;
  bhGio?: string;
  hnGio?: string;
}

interface Props {
  data?: InfographicData;
}

const CF_WORKER_URL = "https://ai-banner.tgtp-app.workers.dev";

export const Infographic3DGenerator: React.FC<Props> = ({ data }) => {
  const boardRef = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState("coastal highway and blue ocean view in far background");
  const [bgUrl, setBgUrl] = useState<string>("");
  const [loading, setLoading] = useState(false);

  // Số liệu lấy từ app (BannerDesigner đọc và truyền vào). Chưa có thì hiện "—", không dùng số cứng.
  const dash = (n: number | undefined) => (n === undefined ? "—" : String(n));
  const tongXe = data ? (data.xe16 ?? 0) + (data.xe29 ?? 0) + (data.xeTai ?? 0) : undefined;
  const bhGio = data?.bhGio ?? "—";
  const hnGio = data?.hnGio ?? "—";

  const handleGenerateBg = async () => {
    setLoading(true);
    try {
      const response = await fetch(CF_WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme }),
      });

      if (!response.ok) {
        throw new Error(`Lỗi Worker AI (${response.status})`);
      }

      const blob = await response.blob();
      const imageUrl = URL.createObjectURL(blob);
      setBgUrl(imageUrl);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Không thể tạo ảnh nền";
      alert("Lỗi tạo nền AI: " + message);
    } finally {
      setLoading(false);
    }
  };

  const handleExportPng = async () => {
    if (!boardRef.current) {
      alert("Chưa dựng xong khung infographic, vui lòng tải lại trang!");
      return;
    }
    const canvas = await html2canvas(boardRef.current, {
      scale: 2,
      useCORS: true,
    });
    const link = document.createElement("a");
    link.download = `Infographic-TuongGiaThinhPhat-${new Date().toISOString().slice(0, 10)}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  return (
    <div style={{ marginTop: 16 }}>
      {/* Thanh công cụ */}
      <div style={{ display: "flex", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
        <select
          value={theme}
          onChange={(e) => setTheme(e.target.value)}
          style={{ padding: "10px 12px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
        >
          <option value="coastal highway and blue ocean view in far background">
            Chủ đề: Biển Vũng Tàu nắng đẹp
          </option>
          <option value="festive Vietnamese Lunar New Year Tet decorations, yellow apricot blossoms, red lanterns">
            Chủ đề: Mùa Tết / Lễ hội
          </option>
          <option value="modern highway sunset golden hour lighting">
            Chủ đề: Cao tốc hoàng hôn hiện đại
          </option>
        </select>

        <button
          type="button"
          onClick={handleGenerateBg}
          disabled={loading}
          style={{
            padding: "10px 16px",
            background: "#0284c7",
            color: "#fff",
            border: "none",
            borderRadius: 6,
            fontWeight: "bold",
            cursor: loading ? "not-allowed" : "pointer",
          }}
        >
          {loading ? "⏳ AI đang vẽ nền 3D (khoảng 5s)..." : "1. Tạo nền 3D bằng AI"}
        </button>

        <button
          type="button"
          onClick={handleExportPng}
          style={{
            padding: "10px 16px",
            background: "#16a34a",
            color: "#fff",
            border: "none",
            borderRadius: 6,
            fontWeight: "bold",
            cursor: "pointer",
          }}
        >
          2. Tải ảnh PNG sắc nét
        </button>
      </div>

      {/* Khung xem trước cuộn ngang trên mobile, giữ nguyên tỷ lệ chuẩn 1280x720 */}
      <div style={{ width: "100%", overflowX: "auto", background: "#0f172a", padding: 16, borderRadius: 10 }}>
        <div
          ref={boardRef}
          style={{
            width: 1280,
            height: 720,
            position: "relative",
            backgroundImage: bgUrl ? `url('${bgUrl}')` : undefined,
            backgroundSize: "cover",
            backgroundPosition: "center",
            backgroundColor: "#dbeafe",
            borderRadius: 12,
            overflow: "hidden",
            fontFamily: "'Segoe UI', Roboto, Arial, sans-serif",
            color: "#0f172a",
            flexShrink: 0,
          }}
        >
          {/* Tiêu đề công ty */}
          <div style={{ position: "absolute", top: 24, left: 30 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: "#0b3b8c", textShadow: "1px 1px 0 #fff" }}>
              CÔNG TY TNHH MTV
            </div>
            <div
              style={{
                fontSize: 32,
                fontWeight: 900,
                color: "#0b3b8c",
                textShadow: "2px 2px 0 #fff, -2px -2px 0 #fff, 2px -2px 0 #fff, -2px 2px 0 #fff",
              }}
            >
              TƯỜNG GIA THỊNH PHÁT
            </div>
            <div
              style={{
                fontSize: 18,
                fontWeight: "bold",
                color: "#dc2626",
                fontStyle: "italic",
                textShadow: "1px 1px 0 #fff, -1px -1px 0 #fff",
              }}
            >
              “Đồng hành cùng bạn trên mọi nẻo đường”
            </div>
          </div>

          {/* Thẻ Đội xe */}
          <Card title={`🚍 Đội xe (${dash(tongXe)} xe)`} style={{ left: 30, top: 130, width: 300 }}>
            • Xe 16 chỗ: <b>{dash(data?.xe16)} xe</b>
            <br />• Xe 29 chỗ: <b>{dash(data?.xe29)} xe</b>
            <br />• Xe tải K200: <b>{dash(data?.xeTai)} xe</b>
          </Card>

          {/* Thẻ Thanh toán */}
          <Card title="💳 Thanh toán linh hoạt" style={{ left: 30, top: 300, width: 300 }}>
            ✅ Tiền mặt tại quầy
            <br />✅ Chuyển khoản (VietQR)
          </Card>

          {/* Thẻ Tuyến 1 */}
          <Card title="📍 Biên Hòa ➔ Vũng Tàu" style={{ right: 30, top: 130, width: 340 }}>
            🛣️ Cự ly: {dash(data?.bhKm)} km
            <br />🚌 {dash(data?.bhDi)} chuyến đi - {dash(data?.bhVe)} chuyến về
            <br />⏰ {bhGio}
          </Card>

          {/* Thẻ Tuyến 2 */}
          <Card title="📍 Hố Nai ➔ Vũng Tàu" style={{ right: 30, top: 300, width: 340 }}>
            🛣️ Cự ly: {dash(data?.hnKm)} km
            <br />🚌 {dash(data?.hnDi)} chuyến đi - {dash(data?.hnVe)} chuyến về
            <br />⏰ {hnGio}
          </Card>

          {/* Thẻ Điểm đón trả */}
          <Card title="6 Điểm đón, trả khách" style={{ left: 30, bottom: 96, width: 300 }}>
            ✅ Biên Hòa
            <br />✅ Hố Nai
            <br />✅ Vũng Tàu & các điểm dọc tuyến
          </Card>

          {/* Thẻ Gửi hàng */}
          <Card title="📦 Dịch vụ gửi hàng" style={{ right: 30, bottom: 96, width: 340 }}>
            ✅ Hỏa tốc trong ngày
            <br />✅ Có biên nhận in nhiệt
          </Card>

          {/* Chân trang 5 cam kết */}
          <div
            style={{
              position: "absolute",
              bottom: 0,
              left: 0,
              right: 0,
              height: 76,
              background: "linear-gradient(90deg, #0b3b8c, #0284c7)",
              display: "grid",
              gridTemplateColumns: "repeat(5, 1fr)",
              color: "#fff",
              padding: "10px 16px",
              alignItems: "center",
            }}
          >
            <FooterItem desc="Xuất bến đúng giờ, không nhồi khách" title="⏰ Cam kết" />
            <FooterItem desc="Có điều hòa, bảo dưỡng định kỳ" title="🛡️ Xe đời mới" />
            <FooterItem desc="Xuất vé & biên nhận nhanh chóng" title="🧾 Vé in nhiệt" />
            <FooterItem desc="Phục vụ tận tâm, an toàn" title="🤝 Chuyên nghiệp" />
            <FooterItem desc="Điều hành & GPS trực tuyến" title="📊 Quản lý thông minh" isLast />
          </div>
        </div>
      </div>
    </div>
  );
};

const Card: React.FC<{ title: string; style: React.CSSProperties; children: React.ReactNode }> = ({
  title,
  style,
  children,
}) => (
  <div
    style={{
      position: "absolute",
      background: "rgba(255, 255, 255, 0.95)",
      border: "2px solid #0284c7",
      borderRadius: 12,
      boxShadow: "0 4px 12px rgba(0,0,0,0.18)",
      overflow: "hidden",
      ...style,
    }}
  >
    <div
      style={{
        background: "linear-gradient(90deg, #0b4da2, #0284c7)",
        color: "#fff",
        padding: "6px 14px",
        fontWeight: "bold",
        fontSize: 15,
      }}
    >
      {title}
    </div>
    <div style={{ padding: "10px 14px", fontSize: 14, lineHeight: 1.55, fontWeight: 600 }}>{children}</div>
  </div>
);

const FooterItem: React.FC<{ title: string; desc: string; isLast?: boolean }> = ({ title, desc, isLast }) => (
  <div
    style={{
      borderRight: isLast ? "none" : "1px solid rgba(255,255,255,0.3)",
      padding: "0 12px",
      fontSize: 13,
    }}
  >
    <b style={{ display: "block", fontSize: 14, color: "#fde047", marginBottom: 2 }}>{title}</b>
    {desc}
  </div>
);
