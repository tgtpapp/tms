import { useEffect, useState } from 'react';
import { getIconPack, ICON_PACK_CHANGED_EVENT, type IconPackChangeDetail } from '../lib/iconPack';
import { PreviewIcon } from './IconPackSettings';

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
const AI_SHAPE: Record<string, string> = {
  'calendar-day': 'calendar', 'location-arrow': 'location', 'steering-wheel': 'bus',
  ticket: 'ticket', 'file-signature': 'document', 'shield-exclamation': 'shield',
  'gas-pump': 'fuel', road: 'road', tools: 'tools', 'chart-histogram': 'chart',
  bus: 'bus', route: 'route', 'id-badge': 'users', 'clipboard-list': 'document',
  'calendar-check': 'calendar', sitemap: 'building', building: 'building',
  'document-signed': 'document', folder: 'folder', camera: 'camera', users: 'users',
  'shield-check': 'shield', settings: 'settings', 'time-past': 'clock',
  user: 'users', headset: 'headset', play: 'play',
};
export function MenuIcon({ name }: { name: string }) {
  const [pack, setPack] = useState(() => getIconPack(null));
  useEffect(() => {
    const sync = (event?: Event) => {
      const change = (event as CustomEvent<IconPackChangeDetail> | undefined)?.detail;
      if (!change || change.pack) setPack(change?.pack ?? getIconPack(null));
    };
    window.addEventListener(ICON_PACK_CHANGED_EVENT, sync);
    const onStorage = () => setPack(getIconPack(null));
    window.addEventListener('storage', onStorage);
    // TenantShell applies the active account's saved pack to the root attribute.
    const readApplied = () => {
      const active = document.documentElement.getAttribute('data-icon-pack');
      if (active) setPack(active as ReturnType<typeof getIconPack>);
    };
    readApplied();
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
  return <span className="material-symbols-rounded adm-chev" aria-hidden="true">chevron_right</span>;
}
