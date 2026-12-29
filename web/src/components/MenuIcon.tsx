import { useEffect, useState } from 'react';
import { ICON_PACK_CHANGED_EVENT, type IconPackId } from '../lib/iconPack';
import { PreviewIcon } from './IconPackArtwork';

const ICONS: Record<string, string> = {
  'calendar-day': 'calendar_month', 'location-arrow': 'location_on', 'steering-wheel': 'directions_car',
  ticket: 'confirmation_number', 'file-signature': 'description', 'shield-exclamation': 'gpp_maybe',
  'gas-pump': 'local_gas_station', road: 'map', tools: 'build', 'chart-histogram': 'bar_chart',
  bus: 'directions_bus', route: 'route', 'id-badge': 'badge', 'clipboard-list': 'assignment',
  'calendar-check': 'event_available', sitemap: 'account_tree', building: 'business',
  'document-signed': 'task', folder: 'folder', camera: 'photo_camera', users: 'groups',
  'shield-check': 'verified_user', settings: 'settings', computer: 'computer', 'time-past': 'history',
  user: 'person', headset: 'support_agent', play: 'play_arrow', qrcode: 'qr_code_2', grid: 'grid_view',
  'video-camera': 'videocam', compress: 'compress', expand: 'open_in_full', info: 'info', lock: 'lock',
  refresh: 'refresh', exclamation: 'error', plus: 'add', copy: 'content_copy', eye: 'visibility',
  'stop-circle': 'stop_circle', clock: 'schedule', 'wifi-slash': 'wifi_off', 'volume-mute': 'volume_off',
  volume: 'volume_up', mobile: 'smartphone', 'mobile-notch': 'smartphone', 'sign-out-alt': 'logout',
  download: 'download', search: 'search',
};
const readAppliedPack = () => (typeof document !== 'undefined' ? (document.documentElement.getAttribute('data-icon-pack') as IconPackId | null) : null) ?? 'material-rounded';
const AI_SHAPE: Record<string, string> = {
  'calendar-day': 'calendar', 'location-arrow': 'location', 'steering-wheel': 'steering',
  ticket: 'ticket', 'file-signature': 'signature', 'shield-exclamation': 'shieldWarning',
  'gas-pump': 'fuel', road: 'road', tools: 'tools', 'chart-histogram': 'chart',
  bus: 'bus', route: 'route', 'id-badge': 'badge', 'clipboard-list': 'clipboard',
  'calendar-check': 'timesheet', sitemap: 'network', building: 'building',
  'document-signed': 'document', folder: 'folder', camera: 'camera', users: 'users',
  'shield-check': 'shieldCheck', settings: 'settings', 'time-past': 'history',
  user: 'user', headset: 'headset', play: 'play', qrcode: 'qr', computer: 'computer',
  'grid': 'grid', 'video-camera': 'video', compress: 'compress', expand: 'expand',
  info: 'info', lock: 'lock', refresh: 'refresh', exclamation: 'warning', plus: 'plus',
  copy: 'copy', eye: 'eye', 'stop-circle': 'stop', 'wifi-slash': 'wifiOff',
  'volume-mute': 'mute', volume: 'volume', mobile: 'mobile', 'mobile-notch': 'mobile',
  'sign-out-alt': 'logout', download: 'download', search: 'search', clock: 'clock',
};

const LEGACY_ICON_NAMES: Record<string, string> = {
  'sign-out-alt': 'sign-out-alt', camera: 'camera', eye: 'eye', download: 'download',
  'mobile-notch': 'mobile-notch', computer: 'computer', 'video-camera': 'video-camera',
  compress: 'compress', expand: 'expand', search: 'search', info: 'info',
  qrcode: 'qrcode', settings: 'settings', plus: 'plus',
};
export function AppIcon({ name, size = 20, className = '' }: { name: string; size?: number; className?: string }) {
  const [pack, setPack] = useState(readAppliedPack);
  useEffect(() => {
    const sync = () => setPack(readAppliedPack());
    window.addEventListener(ICON_PACK_CHANGED_EVENT, sync);
    window.addEventListener('storage', sync);
    sync();
    return () => {
      window.removeEventListener(ICON_PACK_CHANGED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  const raw = name.replace(/^fi(?:-rr)?-/, '').replace(/^fi-rr-/, '');
  const semantic = LEGACY_ICON_NAMES[raw] ?? raw;
  const shape = AI_SHAPE[semantic];
  if (pack !== 'material-rounded' && shape) {
    return <span className={['tms-menu-icon tms-ai-menu-icon', className].filter(Boolean).join(' ')} aria-hidden="true"><PreviewIcon pack={pack} name={shape} size={size} /></span>;
  }
  const symbol = ICONS[semantic] ?? ({
    camera: 'photo_camera', eye: 'visibility', download: 'download', 'mobile-notch': 'smartphone',
    computer: 'computer', 'video-camera': 'videocam', compress: 'compress', expand: 'open_in_full',
    search: 'search', info: 'info', qrcode: 'qr_code_2', 'sign-out-alt': 'logout',
    plus: 'add', settings: 'settings',
  } as Record<string, string>)[semantic] ?? 'help';
  return <span className={['material-symbols-rounded tms-menu-icon', className].filter(Boolean).join(' ')} aria-hidden="true">{symbol}</span>;
}

export function MenuIcon({ name }: { name: string }) {
  const [pack, setPack] = useState(readAppliedPack);
  useEffect(() => {
    const sync = () => setPack(readAppliedPack());
    window.addEventListener(ICON_PACK_CHANGED_EVENT, sync);
    const onStorage = () => setPack(readAppliedPack());
    window.addEventListener('storage', onStorage);
    // TenantShell applies the active account's saved pack to the root attribute.
    sync();
    return () => {
      window.removeEventListener(ICON_PACK_CHANGED_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  const shape = AI_SHAPE[name];
  if (pack !== 'material-rounded' && shape) return <span className="tms-menu-icon tms-ai-menu-icon" aria-hidden="true"><PreviewIcon pack={pack} name={shape} size={24}/></span>;
  return <span className="material-symbols-rounded tms-menu-icon" aria-hidden="true">{ICONS[name] ?? 'help'}</span>;
}
export function Chevron() {
  return <span className="adm-chev" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg></span>;
}
