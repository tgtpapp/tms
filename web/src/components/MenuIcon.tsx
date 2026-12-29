import {
  AlertTriangle, BarChart3, Building2, Bus, CalendarCheck, CalendarDays, Camera, Car,
  ChevronRight, ClipboardList, Clock, Copy, Download, Eye, FileCheck, Info, FileSignature, Folder, HelpCircle,
  Fuel, Headphones, History, Contact, LayoutGrid, Lock, LogOut, Map, MapPin, Maximize, Minimize, Monitor, Network, Play, Plus,
  QrCode, Search, Settings, ShieldAlert, ShieldCheck, Smartphone, StopCircle, Ticket, User, Users, Video, Volume2, VolumeX, WifiOff, Wrench, RefreshCw,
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
  'video-camera': Video,
  compress: Minimize,
  expand: Maximize,
  info: Info,
  lock: Lock,
  refresh: RefreshCw,
  exclamation: AlertTriangle,
  plus: Plus,
  copy: Copy,
  eye: Eye,
  'stop-circle': StopCircle,
  clock: Clock,
  'wifi-slash': WifiOff,
  'volume-mute': VolumeX,
  volume: Volume2,
  mobile: Smartphone,
  'mobile-notch': Smartphone,
  computer: Monitor,
  'sign-out-alt': LogOut,
  download: Download,
  search: Search,
} as const;

export function MenuIcon({ name }: { name: string }) {
  const Icon = ICONS[name as keyof typeof ICONS] ?? HelpCircle;
  return <Icon className="tms-menu-icon" size={21} strokeWidth={1.8} aria-hidden="true" />;
}

export function Chevron() {
  return <ChevronRight className="adm-chev" size={16} strokeWidth={1.8} aria-hidden="true" />;
}
