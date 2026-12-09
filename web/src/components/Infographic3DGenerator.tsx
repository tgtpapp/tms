import React, { useEffect, useRef, useState } from "react";
import html2canvas from "html2canvas";
import type { Brand } from "../lib/brand";
import type { BannerInfoData, BannerRouteSummary } from "../lib/bannerInfo";

interface Props {
  data?: BannerInfoData;
  brand?: Pick<Brand, "name" | "address" | "phone" | "hotline" | "website" | "logo"> | null;
}

const CF_WORKER_URL = "https://ai-banner.tgtp-app.workers.dev";
const RANDOM = "random";

const FIXED_THEMES = [
  { value: "modern passenger bus terminal, elegant architecture, blue hour lighting", label: "Bến xe hiện đại" },
  { value: "premium passenger coach on a scenic mountain highway at sunrise", label: "Cung đường bình minh" },
  { value: "Vietnamese festive season, warm lanterns and subtle spring blossoms, premium travel mood", label: "Mùa lễ hội" },
];

export const RANDOM_SCENES: { label: string; prompt: string }[] = [
  {
    label: "Flycam toàn cảnh bến xe hiện đại",
    prompt: "cinematic aerial drone view of a modern Vietnamese passenger bus terminal, elegant architecture, organized coach bays, warm morning sunlight, photorealistic, no text, no letters, no logos",
  },
  {
    label: "Đoàn xe khách trên cung đường đẹp",
    prompt: "premium passenger coaches traveling on a scenic Vietnamese highway, lush green landscape, golden sunrise, cinematic wide angle, photorealistic, no text, no letters, no logos",
  },
  {
    label: "Xe khách đón khách tại nhà ga",
    prompt: "modern passenger coach arriving at a clean contemporary transport terminal, welcoming atmosphere, soft daylight, premium commercial photography, no text, no letters, no logos",
  },
  {
    label: "Cao tốc lúc hoàng hôn",
    prompt: "beautiful modern expressway at golden hour, sweeping road perspective, distant hills, cinematic premium travel advertising photography, no text, no letters, no logos",
  },
  {
    label: "Không gian du lịch mùa lễ hội",
    prompt: "elegant Vietnamese holiday travel atmosphere, tasteful lanterns and spring flowers near a modern coach terminal, warm festive lighting, photorealistic, no text, no letters, no logos",
  },
];

export function pickRandomSceneIndex(excludeIdx: number = -1): number {
  const choices = RANDOM_SCENES.map((_, index) => index).filter((index) => index !== excludeIdx);
  return choices.length ? choices[Math.floor(Math.random() * choices.length)] : 0;
}

const displayCount = (value: number | undefined) => value === undefined ? "—" : String(value);
const cleanFileName = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9-]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "nha-xe";

export const Infographic3DGenerator: React.FC<Props> = ({ data, brand }) => {
  const boardRef = useRef<HTMLDivElement>(null);
  const lastSceneRef = useRef<number>(-1);
  const bgUrlRef = useRef<string>("");
  const [choice, setChoice] = useState<string>(RANDOM);
  const [sceneLabel, setSceneLabel] = useState<string>("");
  const [bgUrl, setBgUrl] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [slogan, setSlogan] = useState("Đồng hành trên mọi hành trình");
  const [customPrompt, setCustomPrompt] = useState("");

  useEffect(() => () => {
    if (bgUrlRef.current) URL.revokeObjectURL(bgUrlRef.current);
  }, []);

  const requestBg = async (prompt: string, label: string, sceneIdx: number) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(CF_WORKER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: prompt }),
      });
      if (!response.ok) throw new Error("Dịch vụ tạo ảnh phản hồi mã " + response.status);
      const blob = await response.blob();
      if (!blob.size || !blob.type.startsWith("image/")) {
        throw new Error("Dịch vụ AI không trả về tệp ảnh hợp lệ");
      }
      const imageUrl = URL.createObjectURL(blob);
      if (bgUrlRef.current) URL.revokeObjectURL(bgUrlRef.current);
      bgUrlRef.current = imageUrl;
      lastSceneRef.current = sceneIdx;
      setSceneLabel(label);
      setBgUrl(imageUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể tạo ảnh nền. Vui lòng thử lại.");
    } finally {
      setLoading(false);
    }
  };

  const generateRandomBg = () => {
    const idx = pickRandomSceneIndex(lastSceneRef.current);
    const scene = RANDOM_SCENES[idx];
    return requestBg(scene.prompt, scene.label, idx);
  };

  const handleGenerateBg = () => {
    if (choice === RANDOM) return generateRandomBg();
    const fixed = FIXED_THEMES.find((theme) => theme.value === choice);
    return requestBg(choice, fixed?.label ?? "Bối cảnh tùy chọn", -1);
  };

  const handleGenerateCustomBg = () => {
    const prompt = customPrompt.trim();
    if (!prompt) { setError("Hãy nhập mô tả bối cảnh muốn AI tạo."); return; }
    return requestBg(
      prompt + ", premium commercial travel advertising photography, photorealistic, no text, no letters, no logos, no watermark",
      "Theo mô tả riêng",
      -1,
    );
  };

  const handleChangeChoice = (value: string) => {
    setChoice(value);
    if (value === RANDOM) void generateRandomBg();
  };

  const handleExportPng = async () => {
    if (!boardRef.current) {
      setError("Chưa dựng xong khung infographic.");
      return;
    }
    try {
      const canvas = await html2canvas(boardRef.current, { scale: 2, useCORS: true, backgroundColor: "#0b1d35" });
      const link = document.createElement("a");
      const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
      link.download = "Infographic-" + cleanFileName(brand?.name ?? "") + "-" + day + ".png";
      link.href = canvas.toDataURL("image/png");
      link.click();
      setError("");
    } catch {
      setError("Không xuất được ảnh PNG. Hãy thử lại sau.");
    }
  };

  const companyName = brand?.name?.trim() || "THÔNG TIN NHÀ XE";
  const contact = [brand?.phone && "Điện thoại: " + brand.phone, brand?.hotline && "Hotline: " + brand.hotline, brand?.website && brand.website]
    .filter(Boolean) as string[];
  const vehicles = data?.vehicles ?? [];
  const routes = data?.routes ?? [];
  const shownRoutes = routes.slice(0, 4);
  const totalVehicles = data?.totalVehicles;

  return (
    <div style={{ marginTop: 16, display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 10, marginBottom: 2, flexWrap: "wrap", alignItems: "center" }}>
        <select value={choice} onChange={(e) => handleChangeChoice(e.target.value)} disabled={loading}
          style={{ minWidth: 210, flex: "1 1 220px", padding: "10px 12px", borderRadius: 9, border: "1px solid #cbd5e1", background: "#fff" }}>
          <option value={RANDOM}>🎲 Bối cảnh ngẫu nhiên</option>
          {FIXED_THEMES.map((theme) => <option key={theme.value} value={theme.value}>{theme.label}</option>)}
        </select>
        <button type="button" onClick={handleGenerateBg} disabled={loading}
          style={{ padding: "10px 15px", background: "#0369a1", color: "#fff", border: 0, borderRadius: 9, fontWeight: 700, cursor: loading ? "wait" : "pointer" }}>
          {loading ? "AI đang tạo nền…" : "✦ Tạo nền 3D"}
        </button>
        <button type="button" onClick={() => void generateRandomBg()} disabled={loading}
          style={{ padding: "10px 15px", background: "#6d28d9", color: "#fff", border: 0, borderRadius: 9, fontWeight: 700, cursor: loading ? "wait" : "pointer" }}>
          Đổi bối cảnh
        </button>
        <button type="button" onClick={() => void handleExportPng()}
          style={{ padding: "10px 15px", background: "#15803d", color: "#fff", border: 0, borderRadius: 9, fontWeight: 700, cursor: "pointer" }}>
          Tải infographic PNG
        </button>
      </div>

      <div style={{ display: "grid", gap: 7, maxWidth: 720, fontSize: 13, color: "#475569" }}>
        <label htmlFor="infographic-custom-prompt">Mô tả bối cảnh riêng cho AI (không bắt buộc)</label>
        <textarea id="infographic-custom-prompt" value={customPrompt} onChange={(e) => setCustomPrompt(e.target.value)} maxLength={500} rows={2}
          placeholder="Ví dụ: xe khách màu xanh chạy trên cao tốc ven biển lúc bình minh, phong cách quảng cáo cao cấp…"
          style={{ width: "100%", padding: "9px 11px", border: "1px solid #cbd5e1", borderRadius: 9, background: "#fff", resize: "vertical" }} />
        <button type="button" onClick={handleGenerateCustomBg} disabled={loading || !customPrompt.trim()}
          style={{ justifySelf: "start", padding: "9px 14px", background: "#4338ca", color: "#fff", border: 0, borderRadius: 9, fontWeight: 700, cursor: loading ? "wait" : "pointer" }}>
          ✦ Tạo nền theo mô tả
        </button>
      </div>
      <label style={{ display: "grid", gap: 5, maxWidth: 520, fontSize: 13, color: "#475569" }}>
        Khẩu hiệu hiển thị trên infographic
        <input value={slogan} onChange={(e) => setSlogan(e.target.value)} maxLength={100}
          style={{ width: "100%", padding: "9px 11px", border: "1px solid #cbd5e1", borderRadius: 9, background: "#fff" }} />
      </label>
      {sceneLabel ? <div style={{ fontSize: 13, color: "var(--muted, #64748b)" }}>Bối cảnh: {sceneLabel}</div> : null}
      {error ? <div role="status" style={{ fontSize: 13, color: "#b91c1c" }}>{error}</div> : null}

      <div style={{ width: "100%", overflowX: "auto", background: "#0b1d35", padding: 10, borderRadius: 14 }}>
        <div ref={boardRef} id="infographic-board"
          style={{
            width: 1280, height: 720, position: "relative", overflow: "hidden", flexShrink: 0,
            boxSizing: "border-box", padding: 28, borderRadius: 12, color: "#fff",
            backgroundImage: bgUrl ? "linear-gradient(115deg, rgba(5,18,38,.82), rgba(5,18,38,.48)), url('" + bgUrl + "')" : "radial-gradient(circle at 80% 10%, #2563a6, #102b4d 48%, #071629)",
            backgroundSize: "cover", backgroundPosition: "center",
            fontFamily: "'Be Vietnam Pro', 'Segoe UI', Arial, sans-serif",
          }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18, height: 104, borderBottom: "1px solid rgba(255,255,255,.35)", paddingBottom: 14 }}>
            {brand?.logo ? <img src={brand.logo} alt="" style={{ width: 78, height: 78, objectFit: "contain", background: "#fff", borderRadius: 14, padding: 6 }} /> : null}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ color: "#fbbf24", fontSize: 15, fontWeight: 800, letterSpacing: 2 }}>GIỚI THIỆU NHÀ XE</div>
              <div style={{ fontSize: 34, fontWeight: 900, lineHeight: 1.18, textShadow: "0 2px 12px rgba(0,0,0,.4)" }}>{companyName}</div>
              <div style={{ marginTop: 5, fontSize: 17, color: "#e2e8f0" }}>{slogan || "Thông tin nhà xe"}</div>
            </div>
            <div style={{ textAlign: "right", fontSize: 14, color: "#e2e8f0", maxWidth: 300 }}>
              {brand?.address ? <div>{brand.address}</div> : null}
              {contact.map((item) => <div key={item}>{item}</div>)}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 16, height: 492, paddingTop: 16, boxSizing: "border-box" }}>
            <div style={{ display: "grid", gridTemplateRows: "1fr 1fr", gap: 14, minHeight: 0 }}>
              <InfoCard title="ĐỘI XE ĐANG HOẠT ĐỘNG">
                <div style={{ fontSize: 44, fontWeight: 900, color: "#0b4a78", lineHeight: 1.1 }}>{displayCount(totalVehicles)} <span style={{ fontSize: 18 }}>xe</span></div>
                <div style={{ display: "grid", gap: 7, marginTop: 12 }}>
                  {vehicles.length ? vehicles.slice(0, 5).map((item) => <div key={item.name} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 15 }}><span>{item.name}</span><b>{item.count} xe</b></div>) : <div style={{ color: "#64748b" }}>Chưa có dữ liệu đội xe.</div>}
                  {vehicles.length > 5 ? <div style={{ fontSize: 12, color: "#64748b" }}>Còn {vehicles.length - 5} nhóm xe khác</div> : null}
                </div>
              </InfoCard>
              <InfoCard title="THÔNG TIN LIÊN HỆ">
                <div style={{ display: "grid", gap: 9, fontSize: 15, color: "#1e293b" }}>
                  {brand?.phone ? <div>☎ Điện thoại: <b>{brand.phone}</b></div> : null}
                  {brand?.hotline ? <div>◉ Hotline: <b>{brand.hotline}</b></div> : null}
                  {brand?.website ? <div>⌁ Website: <b>{brand.website}</b></div> : null}
                  {brand?.address ? <div>⌖ {brand.address}</div> : null}
                  {!contact.length && !brand?.address ? <div>Nhà xe chưa cập nhật thông tin liên hệ.</div> : null}
                </div>
              </InfoCard>
            </div>

            <div style={{ minWidth: 0, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gridTemplateRows: "repeat(2, minmax(0, 1fr))", gap: 14 }}>
              {shownRoutes.length ? shownRoutes.map((route) => <RouteCard key={route.code} route={route} />) : (
                <div style={{ gridColumn: "1 / -1", display: "grid", placeItems: "center", background: "rgba(255,255,255,.94)", borderRadius: 16, color: "#475569", fontSize: 18 }}>
                  Chưa có tuyến đang hoạt động để hiển thị.
                </div>
              )}
              {routes.length > 4 ? <div style={{ gridColumn: "1 / -1", color: "#fff", fontSize: 13, textAlign: "right" }}>Và {routes.length - 4} tuyến khác trong hệ thống</div> : null}
            </div>
          </div>
          <div style={{ position: "absolute", left: 28, right: 28, bottom: 16, display: "flex", justifyContent: "space-between", gap: 16, color: "#dbeafe", fontSize: 13, borderTop: "1px solid rgba(255,255,255,.3)", paddingTop: 10 }}>
            <span>Dữ liệu đội xe và lịch chạy lấy từ hệ thống TMS</span>
            <span>{new Date().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

const InfoCard: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div style={{ minHeight: 0, overflow: "hidden", borderRadius: 16, background: "rgba(255,255,255,.96)", boxShadow: "0 12px 28px rgba(0,0,0,.18)" }}>
    <div style={{ padding: "10px 14px", color: "#fff", background: "linear-gradient(90deg,#0b4a78,#087eaa)", fontSize: 14, fontWeight: 900, letterSpacing: .5 }}>{title}</div>
    <div style={{ padding: 14, color: "#1e293b", fontSize: 14 }}>{children}</div>
  </div>
);

const RouteCard: React.FC<{ route: BannerRouteSummary }> = ({ route }) => (
  <div style={{ minWidth: 0, overflow: "hidden", borderRadius: 16, background: "rgba(255,255,255,.96)", boxShadow: "0 12px 28px rgba(0,0,0,.18)" }}>
    <div style={{ padding: "12px 14px", minHeight: 48, color: "#fff", background: "linear-gradient(90deg,#0b4a78,#087eaa)", fontSize: 17, fontWeight: 900 }}>{route.name}</div>
    <div style={{ display: "grid", gap: 12, padding: 16, color: "#1e293b", fontSize: 16 }}>
      {route.distanceKm !== undefined ? <div>↔ Cự ly: <b>{route.distanceKm.toLocaleString("vi-VN")} km</b></div> : null}
      <div>⇢ Chiều đi: <b>{route.tripsGo} chuyến</b></div>
      <div>⇠ Chiều về: <b>{route.tripsReturn} chuyến</b></div>
      <div>◷ Giờ chạy: <b>{route.timeRange ?? "Chưa có lịch hôm nay"}</b></div>
    </div>
  </div>
);
