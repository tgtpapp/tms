import { config } from '../config';
import { splashBrand } from './brand';
// Cài app vào máy (như app cũ): nhớ lời mời cài của trình duyệt, đổi tên / biểu tượng app theo nhà xe.
// Biểu tượng cài app trên desktop, điện thoại, máy tính bảng = LOGO công ty; thiếu logo mới lấy ảnh đại diện người cài.
interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let ev: InstallEvent | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** Gọi 1 lần khi mở app */
export function initPwa() {
  // iPhone / iPad lấy biểu tượng đúng lúc bấm "Thêm vào MH chính" và không đổi được sau khi cài. Người dùng hay cài ngay ở
  // màn đăng nhập (chưa biết nhà xe nào) → dùng sẵn logo công ty đã nhớ trên máy này (lần đăng nhập trước).
  try {
    const m = JSON.parse(localStorage.getItem(ICON_KEY) ?? 'null') as { n: string; t: string; s: string | null; v: string } | null;
    if (m?.t) brandApp(m.n, m.t, m.s, m.v);
    // Logo công ty đã nhớ trên máy (màn chờ) → đặt biểu tượng iOS ngay từ màn đăng nhập, không cần tải (Safari lấy đúng lúc bấm "Thêm vào MH chính").
    const logo = splashBrand()?.logo;
    if (logo && isIOS()) setTouchIcon(logo);
  } catch { /* bỏ qua */ }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ev = e as InstallEvent; emit(); });
  window.addEventListener('appinstalled', () => { ev = null; emit(); });
}
export const onPwa = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const canPrompt = () => !!ev;
export const standalone = () => window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: window-controls-overlay)').matches
  || (navigator as unknown as { standalone?: boolean }).standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = () => /android/i.test(navigator.userAgent);

/** Hiện hộp cài của trình duyệt; trả true nếu người dùng đồng ý */
export async function promptInstall(): Promise<boolean> {
  if (!ev) return false;
  const e = ev; ev = null; emit();
  await e.prompt();
  const r = await e.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
  return r.outcome === 'accepted';
}

/** Tên ngắn dưới biểu tượng: bỏ chữ "Nhà xe" đầu tên */
export const shortName = (name: string) => name.replace(/^\s*nhà\s*xe\s+/i, '').trim().slice(0, 24) || name;

let lastKey = '';
const ICON_KEY = 'tms.app_icon';
function setTouchIcon(href: string) {
  let l = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (!l) { l = document.createElement('link'); l.rel = 'apple-touch-icon'; document.head.appendChild(l); }
  l.setAttribute('sizes', '180x180');
  l.href = href;
}

/** Đặt biểu tượng iOS (apple-touch-icon) = logo công ty. Ảnh data URL đã nằm trên máy (nhớ từ màn chờ) nên Safari lấy được
 *  ngay lúc bấm "Thêm vào MH chính" mà không phải chờ máy chủ — ảnh lấy từ máy chủ lần đầu chậm nên Safari bỏ qua, không ra ảnh. */
export function touchIconFromLogo(logo: string | null | undefined) {
  if (!logo) return;
  setTouchIcon(logo);
}
/** Máy này đã đăng nhập ít nhất 1 lần → đặt được tên + logo công ty cho app ngay từ màn đăng nhập */
export const knowsUser = () => { try { return !!localStorage.getItem(ICON_KEY); } catch { return false; } };
/** Đổi tên + biểu tượng app trên máy này theo nhà xe: biểu tượng = logo công ty (thiếu logo: ảnh đại diện người đăng nhập,
    không có nữa: biểu tượng chung). Tệp cài app và biểu tượng lấy từ hàm app-install (địa chỉ mở công khai): Chrome trên Android
    dựng app trên máy chủ Google nên không dùng được tệp tạo tạm trên máy. Biểu tượng được lấy lúc cài app; đổi ảnh sau khi cài
    thì máy có thể vài ngày sau mới đổi (cần xác minh). */
export function brandApp(name: string, tenantId: string, staffId: string | null, version: string) {
  const key = `${name}|${tenantId}|${staffId ?? ''}|${version}`;
  if (key === lastKey) return;
  lastKey = key;
  try { localStorage.setItem(ICON_KEY, JSON.stringify({ n: name, t: tenantId, s: staffId, v: version })); } catch { /* bỏ qua */ }
  const fn = `${config.supabaseUrl}/functions/v1/app-install`;
  const qs = new URLSearchParams({ t: tenantId, ...(staffId ? { s: staffId } : {}), ...(version ? { v: version } : {}) });
  const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (link) link.href = `${fn}?${new URLSearchParams({ m: '1', o: location.origin, n: name, ...Object.fromEntries(qs) })}`;
  const t = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
  if (t) t.content = shortName(name);
  // Biểu tượng cài app (desktop, Android, iOS) = logo nhà xe; thiếu logo thì app-install tự lấy ảnh đại diện / biểu tượng chung.
  setTouchIcon(`${fn}?${qs}&z=192&k=5`);
  // gọi trước để máy chủ "thức" sẵn và trình duyệt giữ ảnh trong bộ nhớ đệm, lúc cài lấy được ngay
  try { void fetch(`${fn}?${qs}&z=192&k=5`, { mode: 'no-cors' }).catch(() => undefined); } catch { /* bỏ qua */ }
}
