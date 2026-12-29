import {
  Building2, Bus, CalendarCheck, CalendarDays, Camera, CarFront, ChartColumn,
  ChevronRight, CircleHelp, ClipboardList, FileCheck, FileSignature, Folder,
  Fuel, Headset, History, IdCard, LayoutGrid, MapPin, Monitor, Network, Play,
  QrCode, Route, Settings, ShieldAlert, ShieldCheck, Ticket, UserRound, Users, Wrench,
} from 'lucide-react';

// Bộ icon Lucide mới: mỗi chức năng ánh xạ sang hình tượng riêng, nét outline nhất quán.
const ICONS = {
  'calendar-day': CalendarDays,
  'location-arrow': MapPin,
  'steering-wheel': CarFront,
  ticket: Ticket,
  'file-signature': FileSignature,
  'shield-exclamation': ShieldAlert,
  'gas-pump': Fuel,
  road: Route,
  tools: Wrench,
  'chart-histogram': ChartColumn,
  bus: Bus,
  route: Route,
  'id-badge': IdCard,
  'clipboard-list': ClipboardList,
  'calendar-check': CalendarCheck,
  sitemap: Network,
  building: Building2,
  'document-signed': FileCheck,
  folder: Folder,
  camera: Camera,
  users: Users,
  'shield-check': ShieldCheck,
  settings: Settings,
  computer: Monitor,
  'time-past': History,
  user: UserRound,
  headset: Headset,
  play: Play,
  qrcode: QrCode,
  grid: LayoutGrid,
} as const;

export function MenuIcon({ name }: { name: string }) {
  const Icon = ICONS[name as keyof typeof ICONS] ?? CircleHelp;
  return <Icon className="tms-menu-icon" size={21} strokeWidth={1.8} aria-hidden="true" />;
}

export function Chevron() {
  return <ChevronRight className="adm-chev" size={16} strokeWidth={1.8} aria-hidden="true" />;
}
