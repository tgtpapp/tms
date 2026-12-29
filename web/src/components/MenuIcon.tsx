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
export function MenuIcon({ name }: { name: string }) {
  return <span className="material-symbols-rounded tms-menu-icon" aria-hidden="true">{ICONS[name] ?? 'help'}</span>;
}
export function Chevron() {
  return <span className="material-symbols-rounded adm-chev" aria-hidden="true">chevron_right</span>;
}
