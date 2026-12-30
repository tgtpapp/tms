// TỆP SINH TỰ ĐỘNG bởi icon-artwork/build.mjs — không sửa tay.
// Nguồn: web/icon-artwork/lib/glyphs.mjs + lib/styles.mjs
export const ICON_ARTWORK_BASE = '/assets/icon-pack-artwork/svg';
export const ICON_ARTWORK_PACK_IDS = ["ai-outline","ai-solid","ai-3d-realistic","ai-glassy-pastel","ai-chrome-3d","ai-holographic","ai-liquid-glass","ai-sculpted-ceramic","ai-iridescent-titanium","ai-soft-clay-3d"] as const;
export const ICON_ARTWORK_PACKS = [
  {
    "id": "ai-outline",
    "name": "01 · AI Outline",
    "vi": "Nét mảnh một màu xanh, không đổ khối, không bóng đổ.",
    "mode": "outline",
    "bg": "#eef4ff",
    "dark": false
  },
  {
    "id": "ai-solid",
    "name": "02 · AI Solid",
    "vi": "Silhouette xanh đặc, phẳng, lỗ khoét trong suốt, không gradient.",
    "mode": "solid",
    "bg": "#e6edff",
    "dark": false
  },
  {
    "id": "ai-3d-realistic",
    "name": "03 · AI 3D Realistic",
    "vi": "Khối đùn sâu, mặt bóng ướt xanh sáng, vát sáng và bóng đổ mềm.",
    "mode": "realistic",
    "bg": "#d9f1ff",
    "dark": false
  },
  {
    "id": "ai-glassy-pastel",
    "name": "04 · AI Glassy Pastel",
    "vi": "Kính pastel trong, viền khúc xạ, ánh sáng tán sắc; alpha thật trong file.",
    "mode": "glass",
    "bg": "#f2ecff",
    "dark": false
  },
  {
    "id": "ai-chrome-3d",
    "name": "05 · AI Chrome 3D",
    "vi": "Kim loại chrome xám bạc, dải phản chiếu gương, cạnh vát sắc.",
    "mode": "chrome",
    "bg": "#e6ecf3",
    "dark": false
  },
  {
    "id": "ai-holographic",
    "name": "06 · AI Holographic",
    "vi": "Quang phổ đổi màu trên nền tối, viền lăng kính, dải sáng nghiêng.",
    "mode": "holo",
    "bg": "#08183c",
    "dark": true
  },
  {
    "id": "ai-liquid-glass",
    "name": "07 · AI Liquid Glass",
    "vi": "Thân kính xanh dày, highlight chất lỏng, viền sáng, bóng loang.",
    "mode": "liquid",
    "bg": "#dff4ff",
    "dark": false
  },
  {
    "id": "ai-sculpted-ceramic",
    "name": "08 · AI Sculpted Ceramic",
    "vi": "Gốm ngà, men bóng, cạnh vát điêu khắc hai tông và chữ khắc chìm.",
    "mode": "ceramic",
    "bg": "#f2e7da",
    "dark": false
  },
  {
    "id": "ai-iridescent-titanium",
    "name": "09 · AI Iridescent Titanium",
    "vi": "Titan xước, ánh cầu vồng đổi góc, cạnh máy CNC sắc lạnh.",
    "mode": "titanium",
    "bg": "#2a3442",
    "dark": true
  },
  {
    "id": "ai-soft-clay-3d",
    "name": "10 · AI Soft Clay 3D",
    "vi": "Đất sét phồng, bo tròn mềm, bóng đổ ấm, chi tiết dập nổi.",
    "mode": "clay",
    "bg": "#e8f1fa",
    "dark": false
  }
] as const;
export type IconArtworkPackMeta = typeof ICON_ARTWORK_PACKS[number];
export const ICON_ARTWORK_GLYPHS = ["home","ticket","bus","chart","settings","calendar","location","route","shield","building","tools","fuel","road","users","document","folder","camera","play","badge","clipboard","network","qr","computer","history","user","timesheet","steering","signature","shieldCheck","warning","grid","video","expand","info","lock","refresh","plus","copy","eye","stop","wifi","volume","mobile","logout","download","search","clock","compress","wifiOff","mute","shieldWarning","bell","printer","pin","unlock","more-vertical","more-horizontal","close","new-chat","thumb-up","thumb-down","mic","arrow-up","headset"] as const;
export const ICON_ARTWORK_LABELS: Record<string, string> = {
  "home": "Trang chủ",
  "ticket": "Vé",
  "bus": "Xe khách",
  "chart": "Báo cáo",
  "settings": "Cài đặt",
  "calendar": "Lịch",
  "location": "Vị trí",
  "route": "Tuyến",
  "shield": "Bảo vệ",
  "building": "Chi nhánh",
  "tools": "Sửa chữa",
  "fuel": "Nhiên liệu",
  "road": "Đường",
  "users": "Lái xe & nhân viên",
  "document": "Văn bản",
  "folder": "Lưu trữ hồ sơ",
  "camera": "Camera",
  "play": "Giải trí",
  "badge": "Thẻ nhân viên",
  "clipboard": "Bảng chấm công",
  "network": "Sitemap",
  "qr": "Mã QR",
  "computer": "Máy tính",
  "history": "Nhật ký",
  "user": "Người dùng",
  "timesheet": "Bảng công",
  "steering": "Vô lăng",
  "signature": "Hợp đồng",
  "shieldCheck": "Đã xác minh",
  "warning": "Cảnh báo",
  "grid": "Lưới",
  "video": "Video",
  "expand": "Mở rộng",
  "info": "Thông tin",
  "lock": "Khóa",
  "refresh": "Làm mới",
  "plus": "Thêm",
  "copy": "Sao chép",
  "eye": "Xem",
  "stop": "Dừng",
  "wifi": "Wifi",
  "volume": "Âm lượng",
  "mobile": "Điện thoại",
  "logout": "Đăng xuất",
  "download": "Tải xuống",
  "search": "Tìm kiếm",
  "clock": "Đồng hồ",
  "compress": "Thu gọn",
  "wifiOff": "Mất wifi",
  "mute": "Tắt tiếng",
  "shieldWarning": "Cảnh báo ATGT",
  "bell": "Thông báo",
  "printer": "Máy in",
  "pin": "Ghim",
  "unlock": "Mở khóa",
  "more-vertical": "Thêm (dọc)",
  "more-horizontal": "Thêm (ngang)",
  "close": "Đóng",
  "new-chat": "Tạo mới",
  "thumb-up": "Hài lòng",
  "thumb-down": "Không hài lòng",
  "mic": "Mic",
  "arrow-up": "Lên",
  "headset": "Hỗ trợ"
};
export type IconArtworkPackId = typeof ICON_ARTWORK_PACK_IDS[number];
export type IconArtworkGlyph = typeof ICON_ARTWORK_GLYPHS[number];
export const ICON_ARTWORK_SET: ReadonlySet<string> = new Set(ICON_ARTWORK_GLYPHS);
export const iconArtworkSrc = (pack: string, glyph: string): string => `${ICON_ARTWORK_BASE}/${pack}/${glyph}.svg`;
