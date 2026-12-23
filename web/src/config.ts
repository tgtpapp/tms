// Nơi DUY NHẤT đọc cấu hình môi trường của giao diện.
// Mọi phần khác của app lấy cấu hình qua `config`, không đọc import.meta.env trực tiếp.

import { normalizeAgentUrl } from './lib/tmsBrowserAgent.ts';

export type AppEnv = 'production' | 'staging' | 'local';

export interface AppConfig {
  appName: string;
  /** Dòng ghi công cuối thanh menu (để trống = không hiện) */
  credit: string;
  appEnv: AppEnv;
  supabaseUrl: string;
  supabasePublishableKey: string;
  /** Mã nhà xe mặc định của trang (vd: thinh-phat). Trống = người dùng tự nhập mã nhà xe khi đăng nhập */
  tenantCode: string;
  /** Tên miền email nội bộ để đăng nhập bằng số điện thoại (không gửi thư) */
  loginEmailDomain: string;
  /** Giới hạn dung lượng của gói Supabase đang dùng (MB), để cảnh báo khi gần đầy */
  dbLimitMb: number;
  fileLimitMb: number;
  neonLimitMb: number;
  geocodeUrl: string;
  /** Ảnh nền bản đồ (dạng https://…/{z}/{x}/{y}.png) cho màn Vị trí xe; để trống = chỉ hiện danh sách */
  mapTiles: string;
  /** Bật nút nổi "Hỏi AI" (mặc định bật; đặt VITE_AI_CHAT=0 để tắt nhanh khi cần rollback) */
  aiChat: boolean;
  /** Bật Trợ lý AI Đa phương thức (giọng nói + camera + chia sẻ màn hình; đặt VITE_AI_LIVE=0 để tắt nhanh) */
  aiLive: boolean;
  /** Lớp hoàn thiện giao diện Premium Enterprise (chỉ CSS, bật mặc định; đặt VITE_UI_PREMIUM=0 để tắt ngay nếu cần) */
  uiPremium: boolean;
  /** Bật màn TMS Browser (ứng dụng Windows đọc lịch VeXeRe). Đặt VITE_TMS_BROWSER=0 để tắt. */
  tmsBrowserEnabled: boolean;
  /** Địa chỉ TMS Browser Local Agent. Luôn là http://127.0.0.1:<cổng>; giá trị khác bị thay bằng mặc định. */
  tmsBrowserAgentUrl: string;
  /** URL máy chủ STUN cho WebRTC khi xem ngoài LAN (không bắt buộc; ví dụ stun:stun.example.com:3478) */
  cameraStunUrl: string;
}

export interface ConfigResult {
  config: AppConfig;
  missing: string[];
}

const ENVS: readonly AppEnv[] = ['production', 'staging', 'local'];

// Đọc tĩnh từng biến để Vite thay giá trị chắc chắn lúc build.
// Khi chạy unit test bằng node thì `import.meta.env` không tồn tại — coi như rỗng để module nạp được.
const ENV: Record<string, string | undefined> = (import.meta.env as Record<string, string | undefined> | undefined) ?? {};
const RAW = {
  VITE_APP_NAME: ENV.VITE_APP_NAME,
  VITE_APP_ENV: ENV.VITE_APP_ENV,
  VITE_SUPABASE_URL: ENV.VITE_SUPABASE_URL,
  VITE_SUPABASE_PUBLISHABLE_KEY: ENV.VITE_SUPABASE_PUBLISHABLE_KEY,
  VITE_TENANT_CODE: ENV.VITE_TENANT_CODE,
  VITE_LOGIN_EMAIL_DOMAIN: ENV.VITE_LOGIN_EMAIL_DOMAIN,
  VITE_DB_LIMIT_MB: ENV.VITE_DB_LIMIT_MB,
  VITE_FILE_LIMIT_MB: ENV.VITE_FILE_LIMIT_MB,
  VITE_NEON_LIMIT_MB: ENV.VITE_NEON_LIMIT_MB,
  VITE_CREDIT: ENV.VITE_CREDIT,
  VITE_GEOCODE_URL: ENV.VITE_GEOCODE_URL,
  VITE_MAP_TILES: ENV.VITE_MAP_TILES,
  VITE_AI_CHAT: ENV.VITE_AI_CHAT,
  VITE_AI_LIVE: ENV.VITE_AI_LIVE,
  VITE_UI_PREMIUM: ENV.VITE_UI_PREMIUM,
  VITE_TMS_BROWSER: ENV.VITE_TMS_BROWSER,
  VITE_TMS_BROWSER_AGENT_URL: ENV.VITE_TMS_BROWSER_AGENT_URL,
  VITE_CAMERA_STUN_URL: ENV.VITE_CAMERA_STUN_URL,
};

type RawKey = keyof typeof RAW;

function read(key: RawKey, missing: string[] | null): string {
  const value = RAW[key]?.trim() ?? '';
  if (!value && missing) missing.push(key);
  return value;
}

export function loadConfig(): ConfigResult {
  const missing: string[] = [];
  const rawEnv = read('VITE_APP_ENV', missing);
  const appEnv: AppEnv = ENVS.includes(rawEnv as AppEnv) ? (rawEnv as AppEnv) : 'local';

  const config: AppConfig = {
    appName: read('VITE_APP_NAME', missing) || 'TMS',
    credit: read('VITE_CREDIT', null),
    // tra tọa độ tạm theo tên / địa chỉ điểm dừng (dịch vụ kiểu Nominatim); để trống = không tra, chỉ học từ GPS lái xe
    geocodeUrl: read('VITE_GEOCODE_URL', null).replace(/\/+$/, ''),
    mapTiles: read('VITE_MAP_TILES', null),
    aiChat: read('VITE_AI_CHAT', null) !== '0',
    aiLive: read('VITE_AI_LIVE', null) !== '0',
    uiPremium: read('VITE_UI_PREMIUM', null) !== '0',
    tmsBrowserEnabled: read('VITE_TMS_BROWSER', null) !== '0',
    tmsBrowserAgentUrl: normalizeAgentUrl(read('VITE_TMS_BROWSER_AGENT_URL', null)),
    cameraStunUrl: read('VITE_CAMERA_STUN_URL', null),
    appEnv,
    // 'same-origin': máy chủ dự phòng trên máy tính (giao diện + hệ thống cùng 1 địa chỉ, địa chỉ đổi theo tên miền / đường hầm)
    supabaseUrl: read('VITE_SUPABASE_URL', missing) === 'same-origin' ? window.location.origin : read('VITE_SUPABASE_URL', missing),
    supabasePublishableKey: read('VITE_SUPABASE_PUBLISHABLE_KEY', missing),
    tenantCode: read('VITE_TENANT_CODE', null).toLowerCase(),
    loginEmailDomain: read('VITE_LOGIN_EMAIL_DOMAIN', null) || 'login.tms.invalid',
    dbLimitMb: Number(read('VITE_DB_LIMIT_MB', null)) || 500,      // Supabase Free: 500 MB database
    fileLimitMb: Number(read('VITE_FILE_LIMIT_MB', null)) || 1024,  // Supabase Free: 1 GB file
    neonLimitMb: Number(read('VITE_NEON_LIMIT_MB', null)) || 1024,  // Neon Free: 1 GB / project (bản dự phòng)
  };

  return { config, missing };
}

export const { config, missing: missingConfig } = loadConfig();
