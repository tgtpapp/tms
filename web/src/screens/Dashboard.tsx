// Dashboard Premium Enterprise — trung tâm điều hành tổng quan của nhà xe.
//
// Nguyên tắc:
//  - Mọi con số đến từ database qua lớp `dashboardData` (không có số liệu mẫu, không hardcode).
//  - Không có dữ liệu ⇒ hiện "—" kèm lý do; KHÔNG hiện 0 giả.
//  - Thiếu quyền nhóm nào thì không tải và không hiện nhóm đó (quyền chỉ để ẩn/hiện;
//    server + RLS vẫn quyết định phạm vi dữ liệu thật).
//  - Khu AI dùng lại khung "Hỏi AI" sẵn có (phát sự kiện), không dựng lại chat.
//  - Nâng cấp giao diện 2.5D/3D chỉ cô lập trong Dashboard.tsx + Dashboard.css.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Permissions } from '../lib/permissions';
import { config } from '../config';
import { loadDashboard, type DashData } from '../lib/dashboardData';
import {
  PERIODS, alertTotal, buildAlerts, chartPoints, clock, dashCapabilities, dataOf, firstName,
  fmtMoney, fmtNum, greeting, hasAnyDashboardData, longDate, pct, periodRange, shortDay,
  sourceNote, sparkGeometry,
  type Alert, type Period, type SalesReport, type Source,
} from '../lib/dashboardLogic';
import './Dashboard.css';

/** Vòng quét lại số liệu khi màn hình đang mở (5 phút) — đủ tươi, không tốn truy vấn liên tục. */
const REFRESH_MS = 5 * 60_000;

type KpiTone = 'blue' | 'sky' | 'amber' | 'teal' | 'indigo' | 'emerald' | 'orange' | 'violet';
type ArtKind =
  | 'ticket-blue' | 'ticket-sky' | 'alert-amber' | 'bus-teal' | 'parcel-indigo'
  | 'truck-emerald' | 'fuel-orange' | 'team-violet' | 'bus-mini' | 'siren' | 'ai-chat';

const CHANNEL_COLORS = ['#2563eb', '#14b8a6', '#f59e0b', '#6366f1', '#ec4899', '#64748b'];

function channelLabel(name: string): string {
  if (name === 'quay') return 'Quầy';
  if (name === 'online') return 'Online';
  if (name === 'vexere') return 'Vexere';
  if (name === 'giay') return 'Vé giấy';
  return name;
}

/** Rút gọn số tiền trên trục biểu đồ / nhãn cột cho dễ đọc. */
function fmtCompactMoney(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}tỷ`;
  if (a >= 1e6) return `${(v / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}tr`;
  if (a >= 1e3) return `${(v / 1e3).toLocaleString('vi-VN', { maximumFractionDigits: 0 })}k`;
  return v.toLocaleString('vi-VN');
}

/** Bảng màu phối sáng 2.5D cho từng biến thể xe khách trên màn Tổng quan. */
type BusVariant = 'teal-card' | 'emerald-fleet' | 'blue-chart';

const BUS_PALETTES: Record<BusVariant, {
  roofA: string; roofB: string;
  sideA: string; sideB: string;
  frontA: string; frontB: string;
  stripe: string; stripeHi: string;
  acTop: string; acSide: string;
  led: string; outline: string; shadow: string;
  rimHighlight: string; wheelOuter: string;
}> = {
  'teal-card': {
    roofA: '#ffffff', roofB: '#e6fffa',
    sideA: '#ffffff', sideB: '#d8e8f8',
    frontA: '#eef4fa', frontB: '#b9cce0',
    stripe: '#0f766e', stripeHi: '#fbbf24',
    acTop: '#f8fafc', acSide: '#cbd5e1',
    led: '#fde047', outline: 'rgba(15, 23, 42, .20)', shadow: '#042f2e',
    rimHighlight: '#ffffff', wheelOuter: '#0f172a',
  },
  'emerald-fleet': {
    roofA: '#34d399', roofB: '#059669',
    sideA: '#f8fafc', sideB: '#d6e3ee',
    frontA: '#e2ecf4', frontB: '#9fb4c8',
    stripe: '#059669', stripeHi: '#34d399',
    acTop: '#ecfdf5', acSide: '#6ee7b7',
    led: '#fde047', outline: 'rgba(6, 78, 59, .30)', shadow: '#064e3b',
    rimHighlight: '#ffffff', wheelOuter: '#1e293b',
  },
  'blue-chart': {
    roofA: '#60a5fa', roofB: '#2563eb',
    sideA: '#f8fafc', sideB: '#dbeafe',
    frontA: '#e0ecff', frontB: '#a5bfe4',
    stripe: '#1d4ed8', stripeHi: '#38bdf8',
    acTop: '#eff6ff', acSide: '#93c5fd',
    led: '#fde68a', outline: 'rgba(30, 58, 138, .28)', shadow: '#0f172a',
    rimHighlight: '#ffffff', wheelOuter: '#1e293b',
  },
};

/**
 * Minh họa xe khách 2.5D/3D góc 3/4 sắc nét bằng SVG nội tuyến:
 * phân mảng nóc/hông/mũi, điều hòa nóc, cửa sổ + kính lái phản quang,
 * dải sọc thân xe, gương chiếu hậu, đèn pha LED, lốp/mâm 3D và bóng đổ mềm.
 */
function BusArt25D({ variant }: { variant: BusVariant }) {
  const uid = useId().replace(/:/g, '');
  const p = BUS_PALETTES[variant];
  return (
    <svg
      className={`tms-db-art tms-db-art-bus tms-db-bus-${variant}`}
      viewBox="0 0 80 58"
      shapeRendering="geometricPrecision"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`${uid}sh`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={p.shadow} stopOpacity=".38" />
          <stop offset="65%" stopColor={p.shadow} stopOpacity=".16" />
          <stop offset="100%" stopColor={p.shadow} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}roof`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={p.roofA} />
          <stop offset="100%" stopColor={p.roofB} />
        </linearGradient>
        <linearGradient id={`${uid}side`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={p.sideA} />
          <stop offset="100%" stopColor={p.sideB} />
        </linearGradient>
        <linearGradient id={`${uid}front`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={p.frontA} />
          <stop offset="100%" stopColor={p.frontB} />
        </linearGradient>
        <linearGradient id={`${uid}glass`} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0%" stopColor="#0f2942" />
          <stop offset="48%" stopColor="#1d4ed8" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
        <linearGradient id={`${uid}glassFront`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0f172a" />
          <stop offset="52%" stopColor="#1e40af" />
          <stop offset="100%" stopColor="#60a5fa" />
        </linearGradient>
        <linearGradient id={`${uid}tire`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#475569" />
          <stop offset="45%" stopColor="#1e293b" />
          <stop offset="100%" stopColor={p.wheelOuter} />
        </linearGradient>
        <linearGradient id={`${uid}rim`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f8fafc" />
          <stop offset="100%" stopColor="#94a3b8" />
        </linearGradient>
        <linearGradient id={`${uid}lamp`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#fef9c3" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>
        <clipPath id={`${uid}clipSide`}>
          <path d="M12.2 18.2Q12.2 17.3 13.1 17.6L38.6 27Q39.4 27.3 39.4 28.2V35.5Q39.4 36.3 38.6 36L13.1 26.6Q12.2 26.3 12.2 25.4Z" />
        </clipPath>
        <clipPath id={`${uid}clipDoor`}>
          <path d="M40.7 27.8L45.4 29.5V44.2L40.7 42.5Z" />
        </clipPath>
        <clipPath id={`${uid}clipFront`}>
          <path d="M49.7 30.2L65.7 22.6Q66.7 22.1 66.7 23.2V30.1Q66.7 31.2 65.7 31.7L49.7 39.3Q48.7 39.8 48.7 38.7V31.8Q48.7 30.7 49.7 30.2Z" />
        </clipPath>
      </defs>

      {/* Bóng đổ mềm tiếp đất */}
      <g transform="rotate(19 40 46)">
        <ellipse cx="40" cy="46.5" rx="33" ry="7.8" fill={`url(#${uid}sh)`} />
      </g>

      {/* Bánh trước bên phải lấp ló dưới gầm mũi */}
      <ellipse cx="62.2" cy="42.1" rx="3.4" ry="4.1" fill={`url(#${uid}tire)`} stroke="#64748b" strokeWidth=".45" />

      {/* Gương chiếu hậu bên phải (xa, gọn sát trụ kính) */}
      <path d="M67.8 24.4l2.7-1.1c.6-.2 1.2.2 1.2.8v2.5c0 .5-.3.9-.8 1.1l-1.9.7-.4-.9 1.2-.5v-1.7l-1.6.6z" fill="#1e293b" stroke="#64748b" strokeWidth=".3" />

      {/* Thân xe mặt hông (sáng) */}
      <path
        d="M10 18.2Q10 15.1 13 13.7L30.2 5.6L67.6 19.3Q68.4 19.6 68.4 20.5V37.6Q68.4 39.2 66.9 39.9L49.4 48.2Q47.9 48.9 46.2 48.3L11.8 35.6Q10 34.9 10 33Z"
        fill={`url(#${uid}side)`}
        stroke={p.outline}
        strokeWidth=".95"
        strokeLinejoin="round"
      />

      {/* Mặt trước mũi xe (tối hơn 1 nấc tạo chiều sâu 3D) */}
      <path
        d="M47.6 29.2L66.8 20.1Q68.4 19.4 68.4 21.1V37.4Q68.4 39.1 66.8 39.8L49.5 48.1Q47.6 49 47.6 47Z"
        fill={`url(#${uid}front)`}
        stroke={p.outline}
        strokeWidth=".85"
        strokeLinejoin="round"
      />

      {/* Nóc xe sáng nhất */}
      <path
        d="M10.8 15.4Q11.5 14 13.4 13.1L29.6 5.5Q31.4 4.7 33.4 5.4L66.7 17.7Q68.6 18.4 67.4 19.8L49.2 28.6Q47.5 29.4 45.6 28.7L11.8 16.3Q10.6 15.9 10.8 15.4Z"
        fill={`url(#${uid}roof)`}
        stroke={p.outline}
        strokeWidth=".75"
        strokeLinejoin="round"
      />

      {/* Cục điều hòa trên nóc xe (isometric) */}
      <path d="M27.6 11.4l7.4-3.4c.7-.3 1.5-.3 2.2 0l10.6 3.9c.7.2.7.9 0 1.2l-7.2 3.3c-.7.3-1.5.3-2.2 0l-10.8-4c-.7-.2-.7-.8 0-1Z" fill={p.acSide} opacity=".92" />
      <path d="M28.2 9.9l7.1-3.3c.7-.3 1.5-.3 2.2 0l10.1 3.7c.7.3.7 1 0 1.3l-7.1 3.2c-.7.3-1.5.3-2.2 0l-10.1-3.7c-.6-.2-.6-.9 0-1.2Z" fill={p.acTop} stroke={p.outline} strokeWidth=".55" />
      <path d="M35.5 9.8l4.8 1.8M33.2 10.9l4.8 1.8" stroke="#64748b" strokeWidth=".8" strokeLinecap="round" opacity=".6" />

      {/* Dải sọc thương hiệu bên hông + vạch nhấn */}
      <path d="M10.2 29.2L47.5 42.9V45.4L10.2 31.7Z" fill={p.stripe} />
      <path d="M10.2 27.6L47.5 41.3V42.4L10.2 28.7Z" fill={p.stripeHi} opacity=".95" />

      {/* Nẹp tối gầm xe hông */}
      <path d="M10 33.4L47.5 47.1V48.5Q46.8 48.6 46 48.3L11.5 35.5Q10.1 35 10 33.4Z" fill="#334155" opacity=".75" />

      {/* Dải cửa sổ kính hông sáng bóng (3 ô hành khách gọn gàng + phản quang cắt gọn) */}
      <g clipPath={`url(#${uid}clipSide)`}>
        <path
          d="M12.2 18.2Q12.2 17.3 13.1 17.6L38.6 27Q39.4 27.3 39.4 28.2V35.5Q39.4 36.3 38.6 36L13.1 26.6Q12.2 26.3 12.2 25.4Z"
          fill={`url(#${uid}glass)`}
        />
        <path d="M14.6 16.5l3.5 1.3-3.1 10.5-3.4-1.3z" fill="#e0f2fe" opacity=".48" />
        <path d="M23.2 19.6l3.6 1.3-3.1 10.8-3.4-1.2z" fill="#bae6fd" opacity=".44" />
        <path d="M32.1 22.9l3.3 1.2-2.9 10.6-3.1-1.1z" fill="#e0f2fe" opacity=".42" />
        <path d="M21 20v10M30.1 23.4v10" stroke="#0f172a" strokeWidth="1.35" opacity=".84" />
      </g>
      <path
        d="M12.2 18.2Q12.2 17.3 13.1 17.6L38.6 27Q39.4 27.3 39.4 28.2V35.5Q39.4 36.3 38.6 36L13.1 26.6Q12.2 26.3 12.2 25.4Z"
        fill="none"
        stroke="#0f172a"
        strokeWidth=".65"
      />

      {/* Cửa lên xuống hành khách phía trước kéo dài xuống thấp */}
      <g clipPath={`url(#${uid}clipDoor)`}>
        <path d="M40.7 27.8L45.4 29.5V44.2L40.7 42.5Z" fill={`url(#${uid}glass)`} />
        <path d="M41.3 27.4l2.3.8-1.9 9.5-1.9-.7z" fill="#e0f2fe" opacity=".44" />
        <path d="M40.9 36.2l4.2 1.5" stroke={p.sideA} strokeWidth=".95" opacity=".9" />
        <path d="M44.3 38.6v2.1" stroke="#e2e8f0" strokeWidth=".65" strokeLinecap="round" opacity=".85" />
      </g>
      <path d="M40.7 27.8L45.4 29.5V44.2L40.7 42.5Z" fill="none" stroke="#0f172a" strokeWidth=".65" strokeLinejoin="round" />

      {/* Kính lái trước rộng & cong + bảng LED tuyến */}
      <g clipPath={`url(#${uid}clipFront)`}>
        <path
          d="M49.7 30.2L65.7 22.6Q66.7 22.1 66.7 23.2V30.1Q66.7 31.2 65.7 31.7L49.7 39.3Q48.7 39.8 48.7 38.7V31.8Q48.7 30.7 49.7 30.2Z"
          fill={`url(#${uid}glassFront)`}
        />
        <path d="M51.1 28.4l6.2-3-4.1 13.5-3.8 1.8z" fill="#e0f2fe" opacity=".50" />
        <path d="M59.4 24.4l2.8-1.3-3.5 12.8-2.4 1.1z" fill="#bae6fd" opacity=".35" />
        <path d="M53.4 28.5l8.4-4v1.7l-8.4 4z" fill={p.led} opacity=".95" />
        <path d="M51.4 37.8l4.5-3.5M58.6 34.4l4.5-3.5" stroke="#0f172a" strokeWidth=".85" strokeLinecap="round" opacity=".82" />
      </g>
      <path
        d="M49.7 30.2L65.7 22.6Q66.7 22.1 66.7 23.2V30.1Q66.7 31.2 65.7 31.7L49.7 39.3Q48.7 39.8 48.7 38.7V31.8Q48.7 30.7 49.7 30.2Z"
        fill="none"
        stroke="#0f172a"
        strokeWidth=".7"
      />

      {/* Dải nhấn ngang mặt trước + lưới tản nhiệt + đèn pha LED */}
      <path d="M48.4 40.9L67.6 31.7V33.4L48.4 42.6Z" fill={p.stripe} opacity=".92" />
      <path d="M54.1 39.9L62.2 36V38.3L54.1 42.2Z" fill="#1e293b" opacity=".84" />
      <path d="M55.2 40.6l5.8-2.8M55.2 41.5l5.8-2.8" stroke="#94a3b8" strokeWidth=".55" strokeLinecap="round" />
      {/* Cản trước đậm + biển số nhỏ */}
      <path d="M47.8 45.2L68.2 35.4V37.6Q68.2 39.1 66.8 39.8L49.5 48.1Q47.8 48.9 47.8 47.2Z" fill="#334155" opacity=".86" />
      <path d="M56.2 43.1l4.2-2v1.6l-4.2 2z" fill="#f8fafc" opacity=".95" />
      {/* Đèn pha trước trái/phải */}
      <path d="M49.1 41.9l3.9-1.9v2.1l-3.9 1.9z" fill={`url(#${uid}lamp)`} stroke="#92400e" strokeWidth=".45" />
      <path d="M63.1 35.2l3.9-1.9v2.1l-3.9 1.9z" fill={`url(#${uid}lamp)`} stroke="#92400e" strokeWidth=".45" />
      {/* Đèn hậu đỏ nhỏ ở đuôi xe */}
      <path d="M10.4 30.2l2.1.8v1.6l-2.1-.8z" fill="#ef4444" stroke="#7f1d1d" strokeWidth=".35" />

      {/* Gương chiếu hậu bên trái (gần, gọn sát góc trụ kính) */}
      <path d="M47.8 31.1l-2.6-.9c-.5-.2-.9.1-.9.6v2.8c0 .4.2.8.6 1l1.2.5.4-.9-.9-.4v-1.9l1.9.7z" fill="#0f172a" stroke="#cbd5e1" strokeWidth=".25" opacity=".94" />

      {/* Đường bắt sáng cạnh khối 3D (specular bevel) */}
      <path d="M11.6 15.8L46.4 28.6Q47.6 29 48.8 28.5L67 19.7" fill="none" stroke={p.rimHighlight} strokeWidth="1" strokeLinecap="round" opacity=".82" />
      <path d="M47.6 29.5V46.6" fill="none" stroke={p.rimHighlight} strokeWidth=".8" opacity=".48" />

      {/* Hốc bánh & 2 bánh xe 3D rõ nét bên hông (mặt mâm ngoài hướng trái-dưới, bề dày lốp ở phía trên-phải) */}
      {/* Bánh sau */}
      <ellipse cx="20.6" cy="39.0" rx="5.0" ry="5.6" fill="#0f172a" />
      <ellipse cx="19.6" cy="39.5" rx="4.4" ry="5.1" fill={`url(#${uid}tire)`} stroke="#64748b" strokeWidth=".5" />
      <ellipse cx="19.3" cy="39.7" rx="2.4" ry="2.9" fill={`url(#${uid}rim)`} stroke="#334155" strokeWidth=".45" />
      <ellipse cx="19.2" cy="39.8" rx=".95" ry="1.15" fill="#334155" />
      {/* Bánh trước */}
      <ellipse cx="37.0" cy="45.0" rx="5.2" ry="5.8" fill="#0f172a" />
      <ellipse cx="36.0" cy="45.5" rx="4.6" ry="5.3" fill={`url(#${uid}tire)`} stroke="#64748b" strokeWidth=".5" />
      <ellipse cx="35.7" cy="45.7" rx="2.5" ry="3.0" fill={`url(#${uid}rim)`} stroke="#334155" strokeWidth=".45" />
      <ellipse cx="35.6" cy="45.8" rx="1.0" ry="1.2" fill="#334155" />
    </svg>
  );
}

/** Hình minh họa 2.5D/3D nhẹ bằng SVG nội tuyến (sắc nét mọi DPI, không phụ thuộc mạng hay ảnh ngoài). */
function KpiArt({ kind }: { kind: ArtKind }) {
  const uid = useId().replace(/:/g, '');
  switch (kind) {
    case 'ticket-blue':
      return (
        <svg className="tms-db-art" viewBox="0 0 64 56" aria-hidden="true">
          <defs>
            <linearGradient id={`${uid}a`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#dbeafe" />
              <stop offset="100%" stopColor="#60a5fa" />
            </linearGradient>
            <linearGradient id={`${uid}b`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#3b82f6" />
              <stop offset="100%" stopColor="#1d4ed8" />
            </linearGradient>
          </defs>
          <g transform="rotate(-22 32 28)">
            <rect x="8" y="16" width="46" height="24" rx="5" fill={`url(#${uid}b)`} opacity=".6" transform="translate(3 4)" />
            <path d="M10 15h44a3 3 0 0 1 3 3v6a4 4 0 0 0 0 8v6a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3v-6a4 4 0 0 0 0-8v-6a3 3 0 0 1 3-3Z" fill={`url(#${uid}a)`} stroke="#eff6ff" strokeWidth="1.2" />
            <path d="M23 18v20" stroke="#1d4ed8" strokeWidth="1.6" strokeDasharray="3 3" opacity=".55" />
            <rect x="29" y="22" width="18" height="3.2" rx="1.6" fill="#eff6ff" />
            <rect x="29" y="29" width="12" height="3.2" rx="1.6" fill="#bfdbfe" />
          </g>
        </svg>
      );
    case 'ticket-sky':
      return (
        <svg className="tms-db-art" viewBox="0 0 64 56" aria-hidden="true">
          <defs>
            <linearGradient id={`${uid}a`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#93c5fd" />
            </linearGradient>
            <linearGradient id={`${uid}b`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#60a5fa" />
              <stop offset="100%" stopColor="#2563eb" />
            </linearGradient>
          </defs>
          <g transform="rotate(-18 32 28)">
            <rect x="10" y="16" width="44" height="24" rx="5" fill={`url(#${uid}b)`} opacity=".28" transform="translate(2 4)" />
            <path d="M11 14h42a3 3 0 0 1 3 3v6a4 4 0 0 0 0 8v6a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3v-6a4 4 0 0 0 0-8v-6a3 3 0 0 1 3-3Z" fill={`url(#${uid}a)`} stroke="#bfdbfe" strokeWidth="1.2" />
            <path d="M24 18v18" stroke="#3b82f6" strokeWidth="1.6" strokeDasharray="3 3" opacity=".6" />
            <rect x="30" y="22" width="16" height="3" rx="1.5" fill="#2563eb" opacity=".55" />
            <rect x="30" y="28" width="11" height="3" rx="1.5" fill="#60a5fa" opacity=".65" />
          </g>
        </svg>
      );
    case 'alert-amber':
      return (
        <svg className="tms-db-art" viewBox="0 0 64 56" aria-hidden="true">
          <defs>
            <linearGradient id={`${uid}a`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#fbbf24" />
              <stop offset="100%" stopColor="#d97706" />
            </linearGradient>
          </defs>
          <ellipse cx="32" cy="48" rx="20" ry="4" fill="#92400e" opacity=".28" />
          <path d="M32 7c2.4 0 4.6 1.3 5.7 3.4l16 30.2c2.2 4.2-.8 9.4-5.7 9.4H16c-4.9 0-7.9-5.2-5.7-9.4l16-30.2C27.4 8.3 29.6 7 32 7Z" fill="#b45309" transform="translate(2 2)" opacity=".45" />
          <path d="M32 6c2.4 0 4.6 1.3 5.7 3.4l16 30.2c2.2 4.2-.8 9.4-5.7 9.4H16c-4.9 0-7.9-5.2-5.7-9.4l16-30.2C27.4 7.3 29.6 6 32 6Z" fill={`url(#${uid}a)`} stroke="#fef9c3" strokeWidth="1.5" />
          <rect x="29.4" y="19" width="5.2" height="14" rx="2.6" fill="#fffbeb" />
          <circle cx="32" cy="39.5" r="2.9" fill="#fffbeb" />
        </svg>
      );
    case 'bus-teal':
      return <BusArt25D variant="teal-card" />;
    case 'bus-mini':
      return <BusArt25D variant="blue-chart" />;
    case 'parcel-indigo':
      return (
        <svg className="tms-db-art" viewBox="0 0 64 56" aria-hidden="true">
          <defs>
            <linearGradient id={`${uid}top`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fde68a" />
              <stop offset="100%" stopColor="#f59e0b" />
            </linearGradient>
            <linearGradient id={`${uid}left`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#d97706" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
            <linearGradient id={`${uid}right`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fbbf24" />
              <stop offset="100%" stopColor="#d97706" />
            </linearGradient>
          </defs>
          <ellipse cx="32" cy="48" rx="22" ry="4.5" fill="#312e81" opacity=".28" />
          <g transform="translate(0 2)">
            <path d="M12 24l18-8 16 7-18 8z" fill={`url(#${uid}top)`} />
            <path d="M12 24l16 7v15l-16-8z" fill={`url(#${uid}left)`} />
            <path d="M46 23l-18 8v15l18-8z" fill={`url(#${uid}right)`} />
            <path d="M22 19.5l16 7.4" stroke="#fef3c7" strokeWidth="3" strokeLinecap="round" opacity=".8" />
          </g>
          <g transform="translate(18 -10) scale(.62)">
            <path d="M12 24l18-8 16 7-18 8z" fill={`url(#${uid}top)`} stroke="#fef3c7" strokeWidth="1" />
            <path d="M12 24l16 7v15l-16-8z" fill={`url(#${uid}left)`} />
            <path d="M46 23l-18 8v15l18-8z" fill={`url(#${uid}right)`} />
          </g>
        </svg>
      );
    case 'truck-emerald':
      return <BusArt25D variant="emerald-fleet" />;
    case 'fuel-orange':
      return (
        <svg className="tms-db-art" viewBox="0 0 60 56" aria-hidden="true">
          <defs>
            <linearGradient id={`${uid}body`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fdba74" />
              <stop offset="100%" stopColor="#ea580c" />
            </linearGradient>
          </defs>
          <ellipse cx="28" cy="48" rx="18" ry="4" fill="#9a3412" opacity=".22" />
          <path d="M40 18h4a4 4 0 0 1 4 4v14a3 3 0 0 1-6 0V26" fill="none" stroke="#c2410c" strokeWidth="3.5" strokeLinecap="round" />
          <rect x="14" y="10" width="26" height="36" rx="5" fill="#c2410c" transform="translate(2 2)" opacity=".45" />
          <rect x="13" y="9" width="26" height="36" rx="5" fill={`url(#${uid}body)`} stroke="#ffedd5" strokeWidth="1.2" />
          <rect x="18" y="14" width="16" height="10" rx="2.5" fill="#1e293b" />
          <rect x="20" y="16" width="8" height="3" rx="1" fill="#fde047" />
          <rect x="12" y="42" width="28" height="5" rx="2" fill="#9a3412" />
        </svg>
      );
    case 'team-violet':
      return (
        <svg className="tms-db-art" viewBox="0 0 68 52" aria-hidden="true">
          <defs>
            <linearGradient id={`${uid}a`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#93c5fd" />
              <stop offset="100%" stopColor="#2563eb" />
            </linearGradient>
            <linearGradient id={`${uid}b`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6ee7b7" />
              <stop offset="100%" stopColor="#059669" />
            </linearGradient>
            <linearGradient id={`${uid}c`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#c4b5fd" />
              <stop offset="100%" stopColor="#6d28d9" />
            </linearGradient>
          </defs>
          <ellipse cx="34" cy="45" rx="24" ry="4" fill="#312e81" opacity=".18" />
          <circle cx="19" cy="19" r="6" fill="#fed7aa" />
          <path d="M9 40c0-6.5 4.5-11 10-11s10 4.5 10 11z" fill={`url(#${uid}b)`} />
          <circle cx="49" cy="19" r="6" fill="#fed7aa" />
          <path d="M39 40c0-6.5 4.5-11 10-11s10 4.5 10 11z" fill={`url(#${uid}c)`} />
          <circle cx="34" cy="16" r="7.5" fill="#ffedd5" stroke="#fff" strokeWidth="1" />
          <path d="M21 43c0-8 5.8-13.5 13-13.5S47 35 47 43z" fill={`url(#${uid}a)`} stroke="#eff6ff" strokeWidth="1" />
        </svg>
      );
    case 'siren':
      return (
        <svg className="tms-db-art tms-db-art-sm" viewBox="0 0 48 48" aria-hidden="true">
          <defs>
            <linearGradient id={`${uid}r`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fda4af" />
              <stop offset="55%" stopColor="#ef4444" />
              <stop offset="100%" stopColor="#b91c1c" />
            </linearGradient>
          </defs>
          <path d="M24 5v5M9 12l4 3M39 12l-4 3" stroke="#f87171" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M13 33V24a11 11 0 0 1 22 0v9z" fill={`url(#${uid}r)`} stroke="#fee2e2" strokeWidth="1.2" />
          <path d="M18 23a6 6 0 0 1 6-6" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" opacity=".75" />
          <rect x="9" y="32" width="30" height="8" rx="3.5" fill="#64748b" />
          <rect x="11" y="33" width="26" height="2.4" rx="1.2" fill="#cbd5e1" opacity=".65" />
        </svg>
      );
    case 'ai-chat':
      return (
        <svg className="tms-db-art tms-db-art-lg" viewBox="0 0 84 64" aria-hidden="true">
          <defs>
            <linearGradient id={`${uid}b1`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#93c5fd" />
              <stop offset="100%" stopColor="#3b82f6" />
            </linearGradient>
            <linearGradient id={`${uid}b2`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#c4b5fd" />
              <stop offset="100%" stopColor="#6366f1" />
            </linearGradient>
          </defs>
          <path d="M24 10l2.2 6.2L32 18.4l-5.8 2.2L24 26.8l-2.2-6.2-5.8-2.2 5.8-2.2z" fill="#60a5fa" opacity=".8" />
          <path d="M62 6l1.6 4.4 4.4 1.6-4.4 1.6-1.6 4.4-1.6-4.4L56 12l4.4-1.6z" fill="#818cf8" opacity=".8" />
          <rect x="18" y="18" width="42" height="24" rx="9" fill={`url(#${uid}b1)`} />
          <path d="M28 40l-4 9 11-9z" fill="#3b82f6" />
          <rect x="26" y="26" width="24" height="3.2" rx="1.6" fill="#eff6ff" opacity=".92" />
          <rect x="26" y="32.5" width="16" height="3.2" rx="1.6" fill="#dbeafe" opacity=".8" />
          <rect x="38" y="34" width="38" height="21" rx="8" fill={`url(#${uid}b2)`} />
          <path d="M66 53l3 8-10-8z" fill="#6366f1" />
          <rect x="46" y="42" width="22" height="3" rx="1.5" fill="#eef2ff" opacity=".9" />
        </svg>
      );
  }
}

/** Khối biểu tượng nhỏ 2.5D cho từng thẻ phụ (nguồn lực / mini tile). */
function BadgeGlyph({ kind }: { kind: 'truck' | 'fuel' | 'team' | 'money' | 'wrench' | 'clock' | 'user' | 'route' | 'doc' }) {
  const uid = useId().replace(/:/g, '');
  if (kind === 'truck') {
    return (
      <svg className="tms-db-badge-bus" viewBox="0 0 28 28" shapeRendering="geometricPrecision" aria-hidden="true">
        <defs>
          <linearGradient id={`${uid}b`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#34d399" />
            <stop offset="52%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#047857" />
          </linearGradient>
          <linearGradient id={`${uid}g`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="55%" stopColor="#1e40af" />
            <stop offset="100%" stopColor="#38bdf8" />
          </linearGradient>
        </defs>
        {/* Bóng đổ tiếp đất */}
        <ellipse cx="14" cy="24.6" rx="9.6" ry="1.8" fill="#064e3b" opacity=".26" />
        {/* Bánh xe */}
        <rect x="6.4" y="20.4" width="3.5" height="3.8" rx="1.2" fill="#1e293b" />
        <rect x="18.1" y="20.4" width="3.5" height="3.8" rx="1.2" fill="#1e293b" />
        {/* Gương chiếu hậu hai bên */}
        <rect x="2.5" y="10.1" width="2.5" height="4.1" rx=".9" fill="#0f172a" opacity=".9" />
        <rect x="23" y="10.1" width="2.5" height="4.1" rx=".9" fill="#0f172a" opacity=".9" />
        {/* Điều hòa nóc */}
        <rect x="9.4" y="2.8" width="9.2" height="2.8" rx="1.2" fill="#f8fafc" stroke="#047857" strokeWidth=".55" />
        {/* Thân xe khách 2.5D */}
        <rect x="4.6" y="4.8" width="18.8" height="16.8" rx="4.2" fill={`url(#${uid}b)`} stroke="#065f46" strokeWidth=".6" />
        {/* Vệt sáng đỉnh nóc */}
        <rect x="7" y="5.7" width="14" height="1.5" rx=".75" fill="#d1fae5" opacity=".78" />
        {/* Kính lái trước sáng bóng */}
        <rect x="6.2" y="7.8" width="15.6" height="7.3" rx="1.9" fill={`url(#${uid}g)`} stroke="#0f172a" strokeWidth=".55" />
        <path d="M8.1 8.2h3.6l-2.1 6.5H6.8z" fill="#e0f2fe" opacity=".46" />
        <rect x="10.6" y="8.4" width="6.8" height="1.35" rx=".65" fill="#fde047" opacity=".95" />
        {/* Cần gạt nước */}
        <path d="M8.6 14.3l3.1-1.9M14.4 14.3l3.1-1.9" stroke="#0f172a" strokeWidth=".6" strokeLinecap="round" opacity=".75" />
        {/* Dải nhấn trắng, đèn pha LED, lưới tản nhiệt và cản trước */}
        <rect x="6.4" y="16.1" width="15.2" height="1.15" rx=".55" fill="#ecfdf5" opacity=".85" />
        <rect x="6.5" y="17.7" width="3.5" height="1.9" rx=".8" fill="#fef08a" stroke="#92400e" strokeWidth=".35" />
        <rect x="18" y="17.7" width="3.5" height="1.9" rx=".8" fill="#fef08a" stroke="#92400e" strokeWidth=".35" />
        <rect x="11.3" y="17.8" width="5.4" height="1.8" rx=".6" fill="#0f172a" opacity=".78" />
        <rect x="5.4" y="20.1" width="17.2" height="1.8" rx=".9" fill="#334155" opacity=".88" />
        <rect x="12" y="20.5" width="4" height="1" rx=".35" fill="#f8fafc" />
      </svg>
    );
  }
  const paths: Record<Exclude<typeof kind, 'truck'>, ReactNode> = {
    fuel: <><rect x="4" y="4" width="10" height="16" rx="2" /><path d="M14 8h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0v-4l-2-2" /><line x1="7" y1="9" x2="11" y2="9" /></>,
    team: <><circle cx="9" cy="8" r="3" /><path d="M3 19a6 6 0 0 1 12 0" /><circle cx="17" cy="9" r="2.2" /><path d="M16 14a5 5 0 0 1 5 5" /></>,
    money: <><rect x="3" y="6" width="18" height="12" rx="2.5" /><circle cx="12" cy="12" r="2.6" /></>,
    wrench: <path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L4 16.8 7.2 20l5.3-5.3a4 4 0 0 0 5.2-5.4l-2.4 2.4-2-2z" />,
    clock: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>,
    user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 19a7 7 0 0 1 14 0" /></>,
    route: <><circle cx="6" cy="17" r="2.5" /><circle cx="18" cy="7" r="2.5" /><path d="M8.5 17H13a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h4.5" /></>,
    doc: <><path d="M7 4h7l4 4v12H7z" /><path d="M14 4v4h4M10 13h5M10 17h4" /></>,
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[kind]}
    </svg>
  );
}

/** Khối KPI nổi 2.5D: hỗ trợ mức chính (hero/featured) và mức nguồn lực (compact). */
function Kpi({
  label, value, note, level = 'n', tone = 'sky', art, badge, progress,
}: {
  label: string;
  value: string;
  note?: string | null;
  level?: 'n' | 'hero' | 'compact';
  tone?: KpiTone;
  art?: ArtKind;
  badge?: 'truck' | 'fuel' | 'team';
  progress?: number | null;
}) {
  const showBar = typeof progress === 'number' && Number.isFinite(progress);
  const pctWidth = showBar ? Math.max(4, Math.min(100, progress)) : 0;
  if (level === 'compact') {
    return (
      <div className={`tms-db-kpi compact tms-db-tone-${tone}`}>
        <div className="tms-db-kpi-row">
          {badge ? (
            <span className={`tms-db-kpi-badge tms-db-badge-${tone}`} aria-hidden="true">
              <BadgeGlyph kind={badge} />
            </span>
          ) : null}
          <div className="tms-db-kpi-text">
            <span className="tms-db-kpi-l">{label}</span>
            <b className="tms-db-kpi-v">{value}</b>
            {note ? <small className="tms-db-kpi-n">{note}</small> : null}
          </div>
          {art ? <span className="tms-db-art-slot"><KpiArt kind={art} /></span> : null}
        </div>
      </div>
    );
  }
  return (
    <div className={`tms-db-kpi tms-db-tone-${tone}${level === 'hero' ? ' hero' : ''}`}>
      <div className="tms-db-kpi-top">
        <span className="tms-db-kpi-l">{label}</span>
        {art ? <span className="tms-db-art-slot"><KpiArt kind={art} /></span> : null}
      </div>
      <b className="tms-db-kpi-v">{value}</b>
      {note || showBar ? (
        <div className="tms-db-kpi-foot">
          {note ? <small className="tms-db-kpi-n">{note}</small> : null}
          {showBar ? (
            <div className="tms-db-kpi-meter" aria-hidden="true">
              <i style={{ width: `${pctWidth}%` }} />
            </div>
          ) : null}
        </div>
      ) : null}
      {level === 'hero' ? (
        <svg className="tms-db-hero-wave" viewBox="0 0 120 44" aria-hidden="true">
          <path d="M4 36L28 24L52 29L82 14L114 8" fill="none" stroke="rgba(191,219,254,.9)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="82" cy="14" r="4" fill="#fff" />
        </svg>
      ) : null}
    </div>
  );
}

/** Biểu đồ doanh thu theo ngày — cột 2.5D nổi khối + đường xu hướng mượt bằng SVG thuần. */
function RevenueChart({ days, label }: { days: SalesReport['days']; label: string }) {
  const uid = useId().replace(/:/g, '');
  const pts = chartPoints((days ?? []).map((d) => ({ label: shortDay(d.day), value: d.revenue ?? 0 })), 14);
  const W = 680, H = 220;
  const padL = 52, padR = 16, padT = 26, padB = 34;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const maxV = pts.length ? Math.max(...pts.map((p) => p.value), 0) : 0;
  const hasBars = pts.length > 0 && maxV > 0;
  const geo = sparkGeometry(pts, W, H);
  const last = pts.length ? pts[pts.length - 1] : null;
  const slot = pts.length ? chartW / pts.length : 0;
  const barW = Math.min(34, Math.max(12, slot * 0.56));
  const depth = Math.min(7, barW * 0.24);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const lineD = hasBars
    ? pts.map((p, i) => {
      const cx = padL + i * slot + slot / 2;
      const cy = padT + chartH - (Math.max(0, p.value) / maxV) * chartH;
      return `${i === 0 ? 'M' : 'L'}${cx.toFixed(1)},${cy.toFixed(1)}`;
    }).join(' ')
    : '';

  return (
    <section className="tms-db-panel tms-db-chart" aria-label={`Biểu đồ doanh thu ${label}`}>
      <header className="tms-db-phead">
        <div>
          <h3>Doanh thu theo ngày</h3>
          <span className="tms-db-legend">Đơn vị: đồng · {label.toLowerCase()}</span>
        </div>
        <div className="tms-db-chart-side">
          {last && maxV > 0 ? <span className="tms-db-peak-chip">Đỉnh {fmtMoney(maxV)}</span> : null}
          <KpiArt kind="bus-mini" />
        </div>
      </header>
      {!geo || !hasBars ? (
        <p className="tms-db-empty">Chưa có doanh thu ghi nhận trong kỳ này.</p>
      ) : (
        <div className="tms-db-chart-wrap">
          <svg className="tms-db-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Doanh thu từng ngày">
            <defs>
              <linearGradient id={`${uid}bar`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#60a5fa" />
                <stop offset="100%" stopColor="#2563eb" />
              </linearGradient>
              <linearGradient id={`${uid}barAlt`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2dd4bf" />
                <stop offset="100%" stopColor="#0d9488" />
              </linearGradient>
              <linearGradient id={`${uid}side`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2563eb" />
                <stop offset="100%" stopColor="#1e40af" />
              </linearGradient>
              <linearGradient id={`${uid}sideAlt`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0d9488" />
                <stop offset="100%" stopColor="#115e59" />
              </linearGradient>
            </defs>
            {ticks.map((t) => {
              const y = padT + chartH - t * chartH;
              return (
                <g key={t}>
                  <line className="tms-db-gridline" x1={padL} y1={y} x2={W - padR} y2={y} strokeDasharray={t === 0 ? undefined : '4 4'} />
                  <text className="tms-db-ytick" x={padL - 8} y={y + 4} textAnchor="end">
                    {t === 0 ? '0' : fmtCompactMoney(maxV * t)}
                  </text>
                </g>
              );
            })}
            {pts.map((p, i) => {
              const bh = (Math.max(0, p.value) / maxV) * chartH;
              const cx = padL + i * slot + slot / 2;
              const x = cx - barW / 2;
              const y = padT + chartH - bh;
              const isPeak = p.value === maxV;
              const isAlt = i % 2 === 1;
              const frontFill = `url(#${uid}${isAlt ? 'barAlt' : 'bar'})`;
              const sideFill = `url(#${uid}${isAlt ? 'sideAlt' : 'side'})`;
              const topFill = isAlt ? '#99f6e4' : '#bfdbfe';
              return (
                <g key={`${p.label}-${i}`} className="tms-db-bar3d">
                  <title>{`${p.label}: ${fmtMoney(p.value)}`}</title>
                  <ellipse cx={cx + depth * 0.4} cy={padT + chartH + 2} rx={barW * 0.62} ry="3" fill="#0f172a" opacity=".09" />
                  {bh > 1 ? (
                    <>
                      <polygon points={`${x + barW},${y} ${x + barW + depth},${y - depth * 0.6} ${x + barW + depth},${padT + chartH - depth * 0.6} ${x + barW},${padT + chartH}`} fill={sideFill} opacity=".82" />
                      <polygon points={`${x},${y} ${x + depth},${y - depth * 0.6} ${x + barW + depth},${y - depth * 0.6} ${x + barW},${y}`} fill={topFill} opacity=".92" />
                      <rect x={x} y={y} width={barW} height={bh} rx="4" fill={frontFill} />
                      <rect x={x + 2} y={y + 2} width={Math.max(2, barW * 0.24)} height={Math.max(0, bh - 4)} rx="2" fill="#fff" opacity=".24" />
                    </>
                  ) : null}
                  {pts.length <= 10 || isPeak || i === 0 || i === pts.length - 1 ? (
                    <text className={`tms-db-valtick${isPeak ? ' peak' : ''}`} x={cx} y={Math.max(12, y - depth - 4)} textAnchor="middle">
                      {fmtCompactMoney(p.value)}
                    </text>
                  ) : null}
                  {pts.length <= 10 || i % 2 === 0 || i === pts.length - 1 ? (
                    <text className="tms-db-xtick" x={cx} y={H - 12} textAnchor="middle">{p.label}</text>
                  ) : null}
                </g>
              );
            })}
            <path className="tms-db-trend" d={lineD} />
          </svg>
        </div>
      )}
    </section>
  );
}

/** Biểu đồ vòng Donut 2.5D cho kênh bán vé — dùng 100% dữ liệu thật `ticketChannel`. */
function ChannelDonut({ channels, total }: { channels: NonNullable<SalesReport['channels']>; total: number }) {
  const show = channels.slice(0, 6);
  const R = 42, C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <section className="tms-db-panel" aria-label="Kênh bán vé">
      <header className="tms-db-phead"><h3>Kênh bán vé</h3></header>
      {!show.length ? <p className="tms-db-empty">Chưa có vé bán trong kỳ.</p> : (
        <div className="tms-db-donut-wrap">
          <div className="tms-db-donut-box">
            <svg className="tms-db-donut" viewBox="0 0 112 112" role="img" aria-label="Tỷ trọng kênh bán vé">
              <circle className="tms-db-donut-track" cx="56" cy="56" r={R} fill="none" strokeWidth="14" />
              {show.map((c, i) => {
                const count = Number(c.tickets ?? 0);
                const frac = total > 0 ? Math.max(0, count / total) : 0;
                const len = Math.max(0, frac * C);
                const cur = offset;
                offset += len;
                if (len <= 0) return null;
                return (
                  <circle
                    key={c.name}
                    cx="56" cy="56" r={R}
                    fill="none"
                    stroke={CHANNEL_COLORS[i % CHANNEL_COLORS.length]}
                    strokeWidth="14"
                    strokeDasharray={`${len.toFixed(2)} ${C.toFixed(2)}`}
                    strokeDashoffset={(-cur).toFixed(2)}
                    transform="rotate(-90 56 56)"
                  >
                    <title>{`${channelLabel(c.name)}: ${fmtNum(count)} vé (${pct(count, total)})`}</title>
                  </circle>
                );
              })}
            </svg>
            <div className="tms-db-donut-mid">
              <b>{fmtNum(total)}</b>
              <small>vé</small>
            </div>
          </div>
          <ul className="tms-db-donut-legend">
            {show.map((c, i) => (
              <li key={c.name}>
                <span className="tms-db-swatch" style={{ background: CHANNEL_COLORS[i % CHANNEL_COLORS.length] }} aria-hidden="true" />
                <div className="tms-db-dl-text">
                  <span className="tms-db-dl-name">{channelLabel(c.name)}</span>
                  <small>{fmtNum(c.tickets)} vé · {fmtMoney(c.revenue)}</small>
                </div>
                <b className="tms-db-dl-pct">{pct(c.tickets, total)}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Danh sách xếp hạng có thanh tỷ lệ 2.5D — dùng cho tuyến / xe / người bán. */
function RankList({ title, unit, rows, empty }: { title: string; unit: 'money' | 'num' | 'pct'; rows: { name: string; value: number; sub?: string }[]; empty: string }) {
  const max = rows.length ? Math.max(...rows.map((r) => r.value), 1) : 1;
  const show = rows.filter((r) => r.value > 0).slice(0, 6);
  const fmt = (v: number) => (unit === 'money' ? fmtMoney(v) : fmtNum(v));
  return (
    <section className="tms-db-panel" aria-label={title}>
      <header className="tms-db-phead"><h3>{title}</h3></header>
      {!show.length ? <p className="tms-db-empty">{empty}</p> : (
        <ul className="tms-db-rank">
          {show.map((r, i) => (
            <li key={r.name} className={`tms-db-rank-c${i % 3}`}>
              <div className="tms-db-rank-top">
                <span className="tms-db-rank-n">{r.name}</span>
                <b>{fmt(r.value)}</b>
              </div>
              <div className="tms-db-bar"><i style={{ width: `${Math.max(4, (r.value / max) * 100)}%` }} /></div>
              {r.sub ? <small className="tms-db-rank-s">{r.sub}</small> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Một nhóm chức năng: chỉ render khi có ít nhất một nguồn đã tải được; nếu toàn lỗi thì nói lý do. */
function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="tms-db-sec" aria-label={title}>
      <header className="tms-db-sechead">
        <h2>{title}</h2>
        <span>{hint}</span>
      </header>
      {children}
    </section>
  );
}

/** Ghi chú lỗi/thiếu quyền cho một nguồn, hiển thị ngay dưới nhóm liên quan. */
function Note({ s, what }: { s: Source<unknown>; what: string }) {
  const n = sourceNote(s, what);
  if (!n) return null;
  return <p className={`tms-db-note ${s.state}`} role={s.state === 'denied' || s.state === 'error' ? 'status' : undefined}>{n}</p>;
}

export function DashboardScreen({ perms, fullName, tenantName }: { perms: Permissions; fullName?: string | null; tenantName?: string | null }) {
  const caps = useMemo(() => dashCapabilities(perms), [perms]);
  const [period, setPeriod] = useState<Period>('7_ngay');
  const [data, setData] = useState<DashData | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => new Date());
  const [lastLoad, setLastLoad] = useState<Date | null>(null);
  const abort = useRef(false);

  const run = useCallback(async () => {
    setLoading(true);
    const { from, to } = periodRange(period);
    try {
      const d = await loadDashboard({
        from, to,
        can: { revenue: caps.revenue, trips: caps.trips, fuel: caps.fuel, docs: caps.docs, parcels: caps.parcels },
      });
      if (abort.current) return;
      setData(d);
      setLastLoad(new Date());
    } catch {
      // loadDashboard đã bọc từng nguồn; đây chỉ là lưới an toàn (không để promise treo).
      if (!abort.current) setData(null);
    } finally {
      if (!abort.current) setLoading(false);
    }
  }, [period, caps.revenue, caps.trips, caps.fuel, caps.docs, caps.parcels]);

  useEffect(() => {
    abort.current = false;
    void run();
    return () => { abort.current = true; };
  }, [run]);

  // Đồng hồ trên Header + tự làm mới số liệu khi màn hình mở lâu.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    const r = setInterval(() => void run(), REFRESH_MS);
    return () => { clearInterval(t); clearInterval(r); };
  }, [run]);

  const sales = dataOf(data?.sales ?? { state: 'skipped' }) ?? null;
  const transport = dataOf(data?.transport ?? { state: 'skipped' }) ?? null;
  const overview = dataOf(data?.overview ?? { state: 'skipped' }) ?? null;
  const fuelPending = data ? dataOf(data.fuelPending) : null;
  const docsExpiring = data ? dataOf(data.docsExpiring) : null;
  const parcelsTransit = data ? dataOf(data.parcelsTransit) : null;

  const alerts = buildAlerts({ sales, transport, overview, fuelPending, docsExpiring });
  const total = alertTotal(alerts);
  const canSeeAnything = hasAnyDashboardData(caps);
  const periodLabel = PERIODS.find((p) => p.id === period)?.label ?? '';

  // Tuyến hiệu quả: doanh thu trên mỗi chuyến — chỉ tính tuyến có chuyến.
  const routeRows = (transport?.routes ?? [])
    .filter((r) => Number(r.trips ?? 0) > 0)
    .map((r) => {
      const rev = (sales?.routes ?? []).find((x) => x.name === r.name)?.revenue ?? 0;
      return { name: r.name, value: Number(rev), sub: `${fmtNum(r.trips)} chuyến · ${fmtNum(r.km)} km` };
    })
    .sort((a, b) => b.value - a.value);

  const vehicleRows = (transport?.vehicles ?? [])
    .map((v) => ({ name: v.plate, value: Number(v.km_gps ?? 0), sub: `${fmtNum(v.trips)} chuyến · ${fmtNum(v.fuel_l, 1)} L` }))
    .sort((a, b) => b.value - a.value);

  const sellerRows = (sales?.sellers ?? []).map((s) => ({ name: s.name, value: Number(s.revenue ?? 0), sub: `${fmtNum(s.tickets)} vé` }));

  const ticketChannel = sales?.channels ?? [];
  const channelTotal = ticketChannel.reduce((s, c) => s + Number(c.tickets ?? 0), 0);

  const seatFillRatio = sales && Number(sales.total?.seats ?? 0) > 0
    ? (Number(sales.total?.tickets ?? 0) / Number(sales.total?.seats ?? 1)) * 100
    : null;
  const hasMainKpis = caps.revenue || caps.trips || caps.parcels;
  const mainKpiCount = (caps.revenue ? 3 : 0) + (caps.trips ? 1 : 0) + (caps.parcels ? 1 : 0);
  const hasSubKpis = caps.vehicles || caps.fuel || caps.staff;

  const toneGlyph: Record<Alert['tone'], string> = { bad: '!', warn: '▲', info: 'i' };

  return (
    <div className="tms-db">
      {/* ── A. Header tổng quan ───────────────────────────────────────────── */}
      <header className="tms-db-head">
        <div className="tms-db-head-main">
          <p className="tms-db-hello">
            {greeting(now)}, <b>{firstName(fullName) || 'bạn'}</b>
          </p>
          <h1>{tenantName || config.appName}</h1>
          <p className="tms-db-date">
            {longDate(now)} · <span className="tms-db-clock">{clock(now)}</span>
            {lastLoad ? <span className="tms-db-synced"> · Cập nhật {clock(lastLoad)}</span> : null}
          </p>
        </div>
        <div className="tms-db-head-side">
          <div className="tms-db-period" role="group" aria-label="Khoảng thời gian">
            {PERIODS.map((p) => (
              <button key={p.id} type="button" aria-pressed={period === p.id}
                className={period === p.id ? 'on' : ''} onClick={() => setPeriod(p.id)}>{p.label}</button>
            ))}
          </div>
          <div className={`tms-db-status ${total > 0 ? 'has' : 'clear'}`} role="status">
            <span className="tms-db-status-dot" aria-hidden="true" />
            {total > 0 ? `${fmtNum(total)} việc cần chú ý` : 'Vận hành bình thường'}
          </div>
        </div>
      </header>

      {!canSeeAnything ? (
        <section className="tms-db-panel tms-db-denied" role="status">
          <h2>Chưa được cấp quyền xem số liệu</h2>
          <p>Tài khoản của bạn chưa có quyền xem báo cáo, chuyến, xe hay nhiên liệu. Liên hệ quản trị nhà xe nếu cần.</p>
        </section>
      ) : null}

      {/* ── B. Hai tầng thẻ KPI nổi khối 2.5D/3D ───────────────────────────── */}
      {canSeeAnything ? (
        <div className="tms-db-kpi-stack">
          {hasMainKpis ? (
            <div className={`tms-db-kpis tms-db-kpis-main count-${mainKpiCount}`}>
              {caps.revenue ? (
                <>
                  <Kpi level="hero" tone="blue" art="ticket-blue" label="Doanh thu"
                    value={loading && !data ? '…' : fmtMoney(sales?.total?.revenue)}
                    note={sales ? `${fmtNum(sales.total?.paid)} vé đã thu` : null} />
                  <Kpi tone="sky" art="ticket-sky" label="Vé bán"
                    value={fmtNum(sales?.total?.tickets)}
                    note={sales ? `Lấp đầy ${pct(sales.total?.tickets, sales.total?.seats)}` : null}
                    progress={seatFillRatio} />
                  <Kpi tone="amber" art="alert-amber" label="Chưa thu"
                    value={fmtMoney(sales?.total?.unpaid)}
                    note={Number(sales?.total?.unpaid ?? 0) > 0 ? 'Cần thu trước giờ chạy' : 'Đã thu đủ'} />
                </>
              ) : null}
              {caps.trips ? (
                <Kpi tone="teal" art="bus-teal" label="Chuyến chạy"
                  value={fmtNum((transport?.routes ?? []).reduce((s, r) => s + Number(r.trips ?? 0), 0))}
                  note={transport ? `${(transport.routes ?? []).filter((r) => Number(r.trips) > 0).length} tuyến có chuyến` : null} />
              ) : null}
              {caps.parcels ? (
                <Kpi tone="indigo" art="parcel-indigo" label="Hàng đang chuyển"
                  value={fmtNum(parcelsTransit)}
                  note={parcelsTransit === null ? null : 'Đã nhận, chưa giao'} />
              ) : null}
            </div>
          ) : null}

          {hasSubKpis ? (
            <div className="tms-db-kpis tms-db-kpis-sub">
              {caps.vehicles ? (
                <Kpi level="compact" tone="emerald" badge="truck" art="truck-emerald" label="Xe hoạt động"
                  value={fmtNum(overview?.vehicles?.total)}
                  note={overview?.vehicles?.types?.length ? `${overview.vehicles.types.length} loại xe` : null} />
              ) : null}
              {caps.fuel ? (
                <Kpi level="compact" tone="orange" badge="fuel" art="fuel-orange" label="Phiếu dầu chờ"
                  value={fmtNum(fuelPending)}
                  note={fuelPending === null ? null : 'Chờ duyệt'} />
              ) : null}
              {caps.staff ? (
                <Kpi level="compact" tone="violet" badge="team" art="team-violet" label="Nhân sự"
                  value={fmtNum((overview?.staff?.lanes ?? 0) + (overview?.staff?.crew ?? 0) + (overview?.staff?.office ?? 0))}
                  note={overview?.staff ? `${fmtNum(overview.staff.lanes)} lái · ${fmtNum(overview.staff.crew)} phụ · ${fmtNum(overview.staff.office)} văn phòng` : null} />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ── C + D. Phân tích hoạt động & Trung tâm cảnh báo ────────────────── */}
      {canSeeAnything ? (
        <div className="tms-db-grid">
          <div className="tms-db-col">
            {caps.revenue ? (
              <Section title="Tài chính" hint={`Doanh thu & vé bán · ${periodLabel}`}>
                <RevenueChart days={sales?.days} label={periodLabel} />
                <div className="tms-db-pair">
                  <RankList title="Doanh thu theo tuyến" unit="money" rows={routeRows} empty="Chưa có doanh thu theo tuyến trong kỳ." />
                  <RankList title="Người bán nổi bật" unit="money" rows={sellerRows} empty="Chưa có dữ liệu người bán." />
                </div>
                <Note s={data?.sales ?? { state: 'skipped' }} what="báo cáo bán vé" />
              </Section>
            ) : null}

            {caps.trips || caps.parcels ? (
              <Section title="Khách hàng" hint={`Chuyến & hàng hóa · ${periodLabel}`}>
                <div className="tms-db-pair">
                  {caps.trips ? (
                    <RankList title="Hiệu suất tuyến (doanh thu)" unit="money" rows={routeRows} empty="Chưa có chuyến trong kỳ." />
                  ) : null}
                  <ChannelDonut channels={ticketChannel} total={channelTotal} />
                </div>
                <Note s={data?.transport ?? { state: 'skipped' }} what="báo cáo vận tải" />
                <Note s={data?.parcelsTransit ?? { state: 'skipped' }} what="hàng hóa" />
              </Section>
            ) : null}

            {caps.vehicles || caps.fuel ? (
              <Section title="Hoạt động" hint={`Phương tiện & nhiên liệu · ${periodLabel}`}>
                <div className="tms-db-pair">
                  {caps.vehicles ? (
                    <RankList title="Xe chạy nhiều (km GPS)" unit="num" rows={vehicleRows} empty="Chưa có km xe trong kỳ." />
                  ) : null}
                  <section className="tms-db-panel" aria-label="Nhiên liệu và chi phí">
                    <header className="tms-db-phead"><h3>Nhiên liệu & chi phí</h3></header>
                    {!caps.fuel && !caps.repairs ? <p className="tms-db-empty">Bạn không có quyền xem nhiên liệu / chi phí sửa chữa.</p> : (
                      <ul className="tms-db-tiles">
                        {caps.fuel ? (
                          <li>
                            <span className="tms-db-tile-ic" aria-hidden="true"><BadgeGlyph kind="fuel" /></span>
                            <span className="tms-db-tile-l">Tổng dầu đã đổ</span>
                            <b>{fmtNum((transport?.vehicles ?? []).reduce((s, v) => s + Number(v.fuel_l ?? 0), 0), 1)} L</b>
                          </li>
                        ) : null}
                        {caps.repairs ? (
                          <li>
                            <span className="tms-db-tile-ic" aria-hidden="true"><BadgeGlyph kind="wrench" /></span>
                            <span className="tms-db-tile-l">Chi phí sửa chữa</span>
                            <b>{fmtMoney((transport?.vehicles ?? []).reduce((s, v) => s + Number(v.repair_cost ?? 0), 0))}</b>
                          </li>
                        ) : null}
                        {caps.fuel ? (
                          <li>
                            <span className="tms-db-tile-ic" aria-hidden="true"><BadgeGlyph kind="clock" /></span>
                            <span className="tms-db-tile-l">Phiếu dầu chờ duyệt</span>
                            <b>{fmtNum(fuelPending)}</b>
                          </li>
                        ) : null}
                      </ul>
                    )}
                    <Note s={data?.fuelPending ?? { state: 'skipped' }} what="phiếu đổ dầu" />
                  </section>
                </div>
              </Section>
            ) : null}

            {caps.staff || caps.docs ? (
              <Section title="Nguồn lực" hint="Nhân sự & hồ sơ">
                <div className="tms-db-pair">
                  <section className="tms-db-panel" aria-label="Nhân sự">
                    <header className="tms-db-phead"><h3>Cơ cấu nhân sự</h3></header>
                    {!caps.staff ? <p className="tms-db-empty">Bạn không có quyền xem nhân sự.</p> : (
                      <ul className="tms-db-tiles">
                        <li><span className="tms-db-tile-ic" aria-hidden="true"><BadgeGlyph kind="user" /></span><span className="tms-db-tile-l">Lái xe</span><b>{fmtNum(overview?.staff?.lanes)}</b></li>
                        <li><span className="tms-db-tile-ic" aria-hidden="true"><BadgeGlyph kind="team" /></span><span className="tms-db-tile-l">Phụ xe</span><b>{fmtNum(overview?.staff?.crew)}</b></li>
                        <li><span className="tms-db-tile-ic" aria-hidden="true"><BadgeGlyph kind="money" /></span><span className="tms-db-tile-l">Văn phòng</span><b>{fmtNum(overview?.staff?.office)}</b></li>
                        <li><span className="tms-db-tile-ic" aria-hidden="true"><BadgeGlyph kind="route" /></span><span className="tms-db-tile-l">Tuyến đang chạy</span><b>{fmtNum(overview?.routes?.length)}</b></li>
                      </ul>
                    )}
                  </section>
                  <section className="tms-db-panel" aria-label="Hồ sơ">
                    <header className="tms-db-phead"><h3>Hồ sơ cần bổ sung</h3></header>
                    {!caps.docs ? <p className="tms-db-empty">Bạn không có quyền xem hồ sơ.</p> : (
                      <ul className="tms-db-tiles">
                        <li><span className="tms-db-tile-ic" aria-hidden="true"><BadgeGlyph kind="doc" /></span><span className="tms-db-tile-l">Sắp hết hạn (30 ngày)</span><b>{fmtNum(docsExpiring)}</b></li>
                      </ul>
                    )}
                    <Note s={data?.docsExpiring ?? { state: 'skipped' }} what="hồ sơ" />
                  </section>
                </div>
              </Section>
            ) : null}
          </div>

          {/* D. Trung tâm cảnh báo — cột phải, dính khi cuộn trên desktop rộng */}
          <aside className="tms-db-col tms-db-aside">
            <section className="tms-db-panel tms-db-alerts" aria-label="Trung tâm cảnh báo">
              <header className="tms-db-phead">
                <div className="tms-db-alerts-head">
                  <h3>Trung tâm cảnh báo</h3>
                  {total > 0 ? <span className="tms-db-pill">{fmtNum(total)}</span> : null}
                </div>
                <KpiArt kind="siren" />
              </header>
              {loading && !data ? <p className="tms-db-empty">Đang tải…</p>
                : !alerts.length ? <p className="tms-db-ok">Không có việc nào cần xử lý.</p>
                : (
                  <ul className="tms-db-alist">
                    {alerts.map((a) => (
                      <li key={a.title} className={`tone-${a.tone}`}>
                        <span className="tms-db-adot" aria-hidden="true">{toneGlyph[a.tone]}</span>
                        <div className="tms-db-abody">
                          <b>{a.title}</b>
                          <small>{a.detail}</small>
                        </div>
                        <span className="tms-db-acount">{a.tone === 'warn' && a.title.includes('chưa thu') ? fmtMoney(a.count) : fmtNum(a.count)}</span>
                      </li>
                    ))}
                  </ul>
                )}
            </section>

            {/* E. AI điều hành — dùng lại khung Hỏi AI sẵn có */}
            {caps.ai ? (
              <section className="tms-db-panel tms-db-ai" aria-label="AI điều hành">
                <div className="tms-db-ai-top">
                  <div>
                    <span className="tms-db-ai-kicker">AI điều hành</span>
                    <h3>Trợ lý AI Gemini</h3>
                    <p className="tms-db-ai-lead">Hỏi thẳng về số liệu đang xem, hoặc nhờ AI soạn việc điều hành. AI đọc dữ liệu thật của nhà xe, không tự sửa dữ liệu.</p>
                  </div>
                  <KpiArt kind="ai-chat" />
                </div>
                <div className="tms-db-ai-acts">
                  <button type="button" className="btn primary tms-db-ai-btn" onClick={() => window.dispatchEvent(new Event('tms:mo-hoi-ai'))}>
                    <span aria-hidden="true">✦</span>
                    <span>Hỏi AI</span>
                  </button>
                </div>
                <p className="tms-db-ai-hint">Khung chat có sẵn ở góc phải màn hình — dùng chung với mọi màn khác, không phải bản sao.</p>
              </section>
            ) : null}
          </aside>
        </div>
      ) : null}
    </div>
  );
}
