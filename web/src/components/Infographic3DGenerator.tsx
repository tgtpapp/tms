import React, { useEffect, useRef, useState } from "react";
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

const RANDOM = "random";

// Chủ đề cố định (giữ nguyên như trước).
const FIXED_THEMES: { value: string; label: string }[] = [
  {
    value: "coastal highway and blue ocean view in far background",
    label: "Chủ đề: Biển Vũng Tàu nắng đẹp",
  },
  {
    value: "festive Vietnamese Lunar New Year Tet decorations, yellow apricot blossoms, red lanterns",
    label: "Chủ đề: Mùa Tết / Lễ hội",
  },
  {
    value: "modern highway sunset golden hour lighting",
    label: "Chủ đề: Cao tốc hoàng hôn hiện đại",
  },
];

// Kho bối cảnh + góc nhìn cho chế độ ngẫu nhiên. Prompt tiếng Anh, nhãn tiếng Việt.
export const RANDOM_SCENES: { label: string; prompt: string }[] = [
  {
    label: "Flycam từ trên cao, bến xe ven biển Vũng Tàu, nắng vàng",
    prompt:
      "aerial drone view from high above, a bus terminal beside the sea in Vung Tau, bright golden sunshine, blue ocean waves, photorealistic, cinematic, no text, no letters, no logos",
  },
  {
    label: "Góc chụp đoàn xe 16 chỗ và 29 chỗ màu vàng rời bến buổi sáng sớm",
    prompt:
      "low angle shot of a convoy of yellow passenger coaches and minibuses leaving a bus terminal at early morning dawn, soft warm light, photorealistic, cinematic, no text, no letters, no logos",
  },
  {
    label: "Bến xe hiện đại lúc hoàng hôn",
    prompt:
      "modern bus terminal at sunset, golden hour lighting, glass and steel canopy, buses parked in bays, wide angle, photorealistic, no text, no letters, no logos",
  },
  {
    label: "Bến xe rực rỡ mùa lễ hội Tết",
    prompt:
      "bus terminal decorated for Vietnamese Lunar New Year festival, yellow apricot blossoms, red lanterns, festive lights, joyful atmosphere, photorealistic, no text, no letters, no logos",
  },
  {
    label: "Đường cao tốc nối các bến xe",
    prompt:
      "modern expressway connecting cities, light traffic, scenic countryside, sunrise, wide cinematic perspective, photorealistic, no text, no letters, no logos",
  },
];

// Chọn ngẫu nhiên một bối cảnh, tránh trùng với bối cảnh vừa dùng (nếu có thể).
export function pickRandomSceneIndex(excludeIdx: number = -1): number {
  const n = RANDOM_SCENES.length;
  if (n < 2) return 0;
  let idx: number;
  do {
    idx = Math.floor(Math.random() * n);
  } while (idx === excludeIdx);
  return idx;
}

export const Infographic3DGenerator: React.FC<Props> = ({ data }) => {
  const boardRef = useRef<HTMLDivElement>(null);
  // Mặc định là "random": chọn ngẫu nhiên bối cảnh + góc nhìn.
  const [choice, setChoice] = useState<string>(RANDOM);
  const [sceneLabel, setSceneLabel] = useState<string>("");
  const [bgUrl, setBgUrl] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const lastSceneRef = useRef<number>(-1);
  const bgUrlRef = useRef<string>("");

  // Thu hồi URL ảnh nền khi rời màn để tránh rò bộ nhớ.
  useEffect(() => {
    return () => {
      if (bgUrlRef.current) URL.revokeObjectURL(bgUrlRef.current);
    };
  }, []);

  // Số liệu lấy từ app (BannerDesigner đọc và truyền vào). Chưa có thì hiện "—", không dùng số cứng.
  const dash = (n: number | undefined) => (n === undefined ? "—" : String(n));
  const tongXe = data ? (data.xe16 ?? 0) + (data.xe29 ?? 0) + (data.xeTai ?? 0) : undefined;
  const bhGio = data?.bhGio ?? "—";
  const hnGio = data?.hnGio ?? "—";

  // Gọi Worker để vẽ nền với prompt đã chọn.
  const requestBg = async (prompt: string, label: string, sceneIdx: number) => {
    setLoading(true);
    try {
      const response = await fetch(CF_WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: prompt }),
      });

      if (!response.ok) {
        throw new Error(`Lỗi Worker AI (${response.status})`);
      }

      const blob = await response.blob();
      const imageUrl = URL.createObjectURL(blob);
      if (bgUrlRef.current) URL.revokeObjectURL(bgUrlRef.current);
      bgUrlRef.current = imageUrl;
      lastSceneRef.current = sceneIdx;
      setSceneLabel(label);
      setBgUrl(imageUrl);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Không thể tạo ảnh nền";
      alert("Lỗi tạo nền AI: " + message);
    } finally {
      setLoading(false);
    }
  };

  // Chọn ngẫu nhiên bối cảnh + góc nhìn rồi vẽ nền.
  const generateRandomBg = () => {
    const idx = pickRandomSceneIndex(lastSceneRef.current);
    const scene = RANDOM_SCENES[idx];
    return requestBg(scene.prompt, scene.label, idx);
  };

  // Nút "1. Tạo nền 3D bằng AI": theo chủ đề đang chọn.
  const handleGenerateBg = () => {
    if (choice === RANDOM) {
      return generateRandomBg();
    }
    const fixed = FIXED_THEMES.find((t) => t.value === choice);
    return requestBg(choice, fixed?.label ?? "", -1);
  };

  const handleChangeChoice = (value: string) => {
    setChoice(value);
    // Chọn "random" thì tự đổi bối cảnh ngay.
    if (value === RANDOM) {
      generateRandomBg();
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
          value={choice}
          onChange={(e) => handleChangeChoice(e.target.value)}
          disabled={loading}
          style={{ padding: "10px 12px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
        >
          <option value={RANDOM}>🎲 Ngẫu nhiên (Tự đổi bối cảnh &amp; góc nhìn)</option>
          {FIXED_THEMES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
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
          onClick={generateRandomBg}
          disabled={loading}
          style={{
            padding: "10px 16px",
            background: "#7c3aed",
            color: "#fff",
            border: "none",
            borderRadius: 6,
            fontWeight: "bold",
            cursor: loading ? "not-allowed" : "pointer",
          }}
        >
          🎲 Đổi nền ngẫu nhiên khác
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

      {sceneLabel && (
        <div style={{ fontSize: 13, color: "#334155", marginBottom: 10 }}>Bối cảnh đang dùng: {sceneLabel}</div>
      )}

      {/* Khung xem trước cuộn ngang trên mobile, giữ nguyên tỷ lệ chuẩn 1280x720 */}
      <div style={{ width: "100%", overflowX: "auto", background: "#0f172a", padding: 16, borderRadius: 10 }}>
        <div
          ref={boardRef}
          id="infographic-board"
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
