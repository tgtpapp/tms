import {
  BarChart3, Building2, Bus, CalendarCheck, CalendarDays, Camera, Car,
  ChevronRight, ClipboardList, FileCheck, FileSignature, Folder, HelpCircle,
  Fuel, Headphones, History, Contact, LayoutGrid, Map, MapPin, Monitor, Network, Play,
  QrCode, Settings, ShieldAlert, ShieldCheck, Ticket, User, Users, Wrench,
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
  road: Map,
  tools: Wrench,
  'chart-histogram': BarChart3,
  bus: Bus,
  route: Map,
  'id-badge': Contact,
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
  user: User,
  headset: Headphones,
  play: Play,
  qrcode: QrCode,
  grid: LayoutGrid,
} as const;

export function MenuIcon({ name }: { name: string }) {
  const Icon = ICONS[name as keyof typeof ICONS] ?? HelpCircle;
  return <Icon className="tms-menu-icon" size={21} strokeWidth={1.8} aria-hidden="true" />;
}

export function Chevron() {
  return <ChevronRight className="adm-chev" size={16} strokeWidth={1.8} aria-hidden="true" />;
}
