import { Avatar, useAvatars } from '../components/StaffAvatar';
import { loadBrand, rememberSplash } from '../lib/brand';
import { NotifyBell } from '../components/NotifyBell';
import { AdminMenu } from '../components/AdminMenu';
import { MobileTabBar } from '../components/MobileTabBar';
import { AskAiSheetPreview } from '../components/AskAiSheetPreview';
import { bottomTabs, bumpUsage } from '../lib/adminMenu';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Centered } from '../components/Centered';
import { config } from '../config';
import { companyFileUrl } from '../lib/documents';
import { loadPermissions, type Permissions } from '../lib/permissions';
import { moveOldFiles } from '../lib/fileStore';
import { setBusName } from '../lib/theme';
import { errMsg, supabase, type AccountContext } from '../lib/supabase';
import { autoArchiveProfiles } from '../lib/profileAutoArchive';
const AccountScreen = lazy(() => import('./Account').then((m) => ({ default: m.AccountScreen })));   // màn nạp khi mở, không nạp cùng lúc
const AuditScreen = lazy(() => import('./Audit').then((m) => ({ default: m.AuditScreen })));   // màn nạp khi mở, không nạp cùng lúc
const BranchesScreen = lazy(() => import('./Branches').then((m) => ({ default: m.BranchesScreen })));   // màn nạp khi mở, không nạp cùng lúc
const DriverScreen = lazy(() => import('./Driver').then((m) => ({ default: m.DriverScreen })));   // màn nạp khi mở, không nạp cùng lúc
const ParcelsScreen = lazy(() => import('./Parcels').then((m) => ({ default: m.ParcelsScreen })));   // màn nạp khi mở, không nạp cùng lúc
const ChartersScreen = lazy(() => import('./Charters').then((m) => ({ default: m.ChartersScreen })));   // màn nạp khi mở, không nạp cùng lúc
const ScanScreen = lazy(() => import('./Scan').then((m) => ({ default: m.ScanScreen })));   // màn nạp khi mở, không nạp cùng lúc
const ArchiveScreen = lazy(() => import('./Archive').then((m) => ({ default: m.ArchiveScreen })));   // màn nạp khi mở, không nạp cùng lúc
const DocsScreen = lazy(() => import('./Docs').then((m) => ({ default: m.DocsScreen })));   // màn nạp khi mở, không nạp cùng lúc
const LaborScreen = lazy(() => import('./Labor').then((m) => ({ default: m.LaborScreen })));   // màn nạp khi mở, không nạp cùng lúc
const TimesheetScreen = lazy(() => import('./Timesheet').then((m) => ({ default: m.TimesheetScreen })));   // màn nạp khi mở, không nạp cùng lúc
const SafetyScreen = lazy(() => import('./Safety').then((m) => ({ default: m.SafetyScreen })));   // màn nạp khi mở, không nạp cùng lúc
import { FuelPriceAlert } from '../components/FuelPriceAlert';
import { FuelReportAlert } from '../components/FuelReportAlert';
import { hasShare, takeSharedFiles } from '../lib/shareIn';
import { brandApp, touchIconFromLogo } from '../lib/pwa';
import { applyIconPack, getIconPack, glassyVars, GROUP_COLORS, ICON_PACK_CHANGED_EVENT, NEUTRAL_ICON, type IconPackChangeDetail } from '../lib/iconPack';
const EntertainmentScreen = lazy(() => import('./Entertainment').then((m) => ({ default: m.EntertainmentScreen })));   // màn nạp khi mở, không nạp cùng lúc
import { autoArchiveSafety } from '../lib/safety';
const RepairsScreen = lazy(() => import('./Repairs').then((m) => ({ default: m.RepairsScreen })));   // màn nạp khi mở, không nạp cùng lúc
const FuelScreen = lazy(() => import('./Fuel').then((m) => ({ default: m.FuelScreen })));   // màn nạp khi mở, không nạp cùng lúc
const VehicleKmScreen = lazy(() => import('./VehicleKm').then((m) => ({ default: m.VehicleKmScreen })));   // màn nạp khi mở, không nạp cùng lúc
const ReportsScreen = lazy(() => import('./Reports').then((m) => ({ default: m.ReportsScreen })));   // màn nạp khi mở, không nạp cùng lúc
const RolesScreen = lazy(() => import('./Roles').then((m) => ({ default: m.RolesScreen })));   // màn nạp khi mở, không nạp cùng lúc
const GioiThieuScreen = lazy(() => import('./GioiThieu').then((m) => ({ default: m.GioiThieuScreen })));   // màn nạp khi mở, không nạp cùng lúc
const RoutesScreen = lazy(() => import('./Routes').then((m) => ({ default: m.RoutesScreen })));   // màn nạp khi mở, không nạp cùng lúc
const SettingsScreen = lazy(() => import('./Settings').then((m) => ({ default: m.SettingsScreen })));   // màn nạp khi mở, không nạp cùng lúc
const SellScreen = lazy(() => import('./Sell').then((m) => ({ default: m.SellScreen })));   // màn nạp khi mở, không nạp cùng lúc
const StaffScreen = lazy(() => import('./Staff').then((m) => ({ default: m.StaffScreen })));   // màn nạp khi mở, không nạp cùng lúc
const TripsScreen = lazy(() => import('./Trips').then((m) => ({ default: m.TripsScreen })));   // màn nạp khi mở, không nạp cùng lúc
const UsersScreen = lazy(() => import('./Users').then((m) => ({ default: m.UsersScreen })));   // màn nạp khi mở, không nạp cùng lúc
const VehiclesScreen = lazy(() => import('./Vehicles').then((m) => ({ default: m.VehiclesScreen })));   // màn nạp khi mở, không nạp cùng lúc
const SupportScreen = lazy(() => import('./Support').then((m) => ({ default: m.SupportScreen })));   // màn nạp khi mở, không nạp cùng lúc
const AICommandCenterScreen = lazy(() => import('./AICommandCenter').then((m) => ({ default: m.AICommandCenterScreen })));
import { ScreenGuard } from '../components/ScreenGuard';
import { MusicDock } from '../components/MusicDock';
import { CameraDock } from '../components/CameraDock';
import { AiChatDock } from '../components/AiChatDock';
import { DashboardScreen } from './Dashboard';
const LiveMapScreen = lazy(() => import('./LiveMap').then((m) => ({ default: m.LiveMapScreen })));   // màn nạp khi mở, không nạp cùng lúc

type Tab = 'dash' | 'ai-center' | 'menu' | 'gioithieu' | 'scan' | 'driver' | 'vitri' | 'parcels' | 'charters' | 'archive' | 'docs' | 'labor' | 'timesheet' | 'safety' | 'repairs' | 'fuel' | 'km' | 'reports' | 'users' | 'sell' | 'trips' | 'routes' | 'vehicles' | 'staff' | 'branches' | 'roles' | 'settings' | 'audit' | 'account' | 'support' | 'giaitri';

type TabItem = { key: Tab; label: string; icon: string; group: string; show: boolean };
type ActiveTabSnapshot = { key: Tab; uid: string; tid: string };
type ActiveTabWindow = Window & { __tmsActiveTab?: ActiveTabSnapshot | null };
const RELOAD_TAB_KEY = 'tms.tai_lai_tab';

function takeReloadTab(): ActiveTabSnapshot | null {
  try {
    const raw = sessionStorage.getItem(RELOAD_TAB_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(RELOAD_TAB_KEY);
    const parsed = JSON.parse(raw) as Partial<ActiveTabSnapshot> | null;
    if (parsed && typeof parsed.key === 'string' && typeof parsed.uid === 'string' && typeof parsed.tid === 'string') {
      return { key: parsed.key as Tab, uid: parsed.uid, tid: parsed.tid };
    }
  } catch { /* bỏ qua */ }
  return null;
}

function buildTabs(input: {
  perms: Permissions;
  isDriver: boolean;
  isAdmin: boolean;
  isCrew: boolean;
}): TabItem[] {
  const { perms, isDriver, isAdmin, isCrew } = input;
  const mySelf = !perms.has('staff.view_all') && (perms.has('staff.view') || isCrew);   // có mục Thông tin của tôi
  return [
    // Dashboard: trung tâm điều hành tổng quan. Ai đăng nhập cũng mở được; bên trong chỉ hiện
    // nhóm số liệu mà tài khoản có quyền (server + RLS vẫn quyết định phạm vi dữ liệu thật).
    { key: 'dash', label: 'Tổng quan', icon: 'chart-histogram', group: 'Bán vé & điều hành', show: true },
    { key: 'driver', label: 'Việc của tôi', icon: 'steering-wheel', group: 'Bán vé & điều hành', show: isDriver || isAdmin },
    { key: 'sell', label: 'Bán vé', icon: 'ticket', group: 'Bán vé & điều hành', show: perms.has('sell.view') || perms.has('parcel.view') },
    { key: 'charters', label: 'Hợp đồng', icon: 'file-signature', group: 'Bán vé & điều hành', show: perms.has('charter.view') },
    { key: 'vitri', label: 'Vị trí xe', icon: 'location-arrow', group: 'Bán vé & điều hành', show: perms.has('trip.view') || isAdmin },
    { key: 'trips', label: 'Điều hành', icon: 'calendar-day', group: 'Bán vé & điều hành', show: perms.has('trip.view') || perms.has('order.add') },
    { key: 'safety', label: 'Giám sát ATGT', icon: 'shield-exclamation', group: 'Bán vé & điều hành', show: perms.has('safety.view') },
    { key: 'routes', label: 'Tuyến', icon: 'route', group: 'Danh mục', show: perms.has('route.view') },
    // Trang giới thiệu chung của nhà xe: ai đăng nhập cũng xem được (số liệu đọc qua hàm company_overview)
    { key: 'gioithieu', label: 'Giới thiệu nhà xe', icon: 'building', group: 'Danh mục', show: true },
    { key: 'repairs', label: 'Sửa chữa', icon: 'tools', group: 'Danh mục', show: perms.has('repair.view') },
    { key: 'fuel', label: 'Nhiên liệu', icon: 'gas-pump', group: 'Danh mục', show: perms.has('fuel.view') },
    { key: 'reports', label: 'Báo cáo', icon: 'chart-histogram', group: 'Danh mục', show: perms.has('report.view') },
    { key: 'km', label: 'Km xe', icon: 'road', group: 'Danh mục', show: perms.has('km.view') },
    { key: 'vehicles', label: 'Xe', icon: 'bus', group: 'Danh mục', show: perms.has('vehicle.view') },
    { key: 'staff', label: perms.has('staff.view_all') ? 'Lái xe & nhân viên' : 'Thông tin của tôi', icon: 'id-badge', group: 'Danh mục', show: perms.has('staff.view') || isCrew },
    // Hợp đồng lao động + bảng chấm công: người quản lý nhân sự xem trong Lái xe & nhân viên (thẻ riêng); người chỉ xem của mình xem trong
    // Thông tin của tôi. Chỉ còn ở thanh bên cho người có quyền HĐLĐ / chấm công nhưng không vào được Lái xe & nhân viên.
    { key: 'labor', label: 'Hợp đồng lao động', icon: 'clipboard-list', group: 'Danh mục', show: !perms.has('staff.view_all') && perms.has('labor.view') && (perms.has('labor.view_all') || !mySelf) },
    { key: 'timesheet', label: 'Bảng chấm công', icon: 'calendar-check', group: 'Danh mục', show: !perms.has('staff.view_all') && perms.has('timesheet.view') && (perms.has('timesheet.view_all') || !mySelf) },
    { key: 'branches', label: 'Chi nhánh & phòng vé', icon: 'sitemap', group: 'Danh mục', show: perms.hasAnywhere('branch.view') || perms.hasAnywhere('office.view') || perms.hasAnywhere('office.edit') },
    { key: 'docs', label: 'Văn bản', icon: 'document-signed', group: 'Quản trị', show: perms.has('doc.view') },
    { key: 'archive', label: 'Lưu trữ hồ sơ', icon: 'folder', group: 'Quản trị', show: perms.has('archive.view') },
    { key: 'scan', label: 'Scan tài liệu', icon: 'camera', group: 'Quản trị', show: perms.has('archive.view') || perms.has('archive.add') || isCrew },
    { key: 'users', label: 'Người dùng', icon: 'users', group: 'Quản trị', show: perms.hasAnywhere('user.view') },
    { key: 'roles', label: 'Vai trò', icon: 'shield-check', group: 'Quản trị', show: perms.has('role.view') },
    { key: 'settings', label: 'Cấu hình', icon: 'settings', group: 'Quản trị', show: perms.has('settings.view') || perms.hasAnywhere('ai.use') },
    { key: 'audit', label: 'Nhật ký', icon: 'time-past', group: 'Quản trị', show: perms.has('audit.view') },
    { key: 'ai-center', label: 'AI Command Center', icon: 'settings', group: 'Quản trị', show: isAdmin || perms.hasAnywhere('ai.use') || perms.hasAnywhere('ai.kb.read') || perms.hasAnywhere('ai.kb.edit') || perms.hasAnywhere('ai.ops.run') || perms.hasAnywhere('ai.ops.edit') || perms.hasAnywhere('ai.ops.approve') || perms.hasAnywhere('ai.intel.view') },
    { key: 'giaitri', label: 'Giải trí', icon: 'play', group: 'Cá nhân', show: true },
    { key: 'account', label: 'Tài khoản của tôi', icon: 'user', group: 'Cá nhân', show: true },
    { key: 'support', label: 'Báo sự cố', icon: 'headset', group: 'Cá nhân', show: true },
  ];
}

/** Khung trang của nhân viên nhà xe: thanh trên + các mục theo quyền. */
/** Màu ô biểu tượng menu (như app cũ): mỗi mục 1 màu cố định theo mã mục */
/** Gợn sóng màu khi bấm mục menu */
function ripple(e: { clientX: number; clientY: number; currentTarget: HTMLElement }) {
  const a = e.currentTarget, b = a.getBoundingClientRect(), r = document.createElement('span');
  r.className = 'nav-rip';
  r.style.left = `${e.clientX - b.left}px`;
  r.style.top = `${e.clientY - b.top}px`;
  a.appendChild(r);
  setTimeout(() => r.remove(), 650);
}

export function TenantShell({ ctx }: { ctx: AccountContext }) {
  const [perms, setPerms] = useState<Permissions | null>(null);
  const [error, setError] = useState('');
  // Menu trái máy tính: ghim (luôn mở) hoặc tự thu gọn thành cột biểu tượng, rê chuột vào thì mở
  const [pinned, setPinnedState] = useState(() => { try { return localStorage.getItem('menu.ghim') !== '0'; } catch { return true; } });
  const setPinned = (v: boolean) => { setPinnedState(v); try { localStorage.setItem('menu.ghim', v ? '1' : '0'); } catch { /* bỏ qua */ } };
  // Giao diện của tôi đổi kiểu menu trái → cập nhật ngay.
  // Menu/điều hướng DÙNG CHUNG cho cả Classic lẫn Premium (cùng tính năng, chỉ khác phong cách hiển thị).
  useEffect(() => {
    const onUi = () => { try { setPinnedState(localStorage.getItem('menu.ghim') !== '0'); } catch { /* bỏ qua */ } };
    window.addEventListener('tms-ui', onUi);
    return () => { window.removeEventListener('tms-ui', onUi); };
  }, []);
  const [tab, setTab] = useState<Tab | null>(null);
  const restoreTabRef = useRef<ActiveTabSnapshot | null | undefined>(undefined);
  useLayoutEffect(() => {
    const win = window as ActiveTabWindow;
    win.__tmsActiveTab = tab && ctx.user_id && ctx.tenant_id ? { key: tab, uid: ctx.user_id, tid: ctx.tenant_id } : null;
  }, [tab, ctx.user_id, ctx.tenant_id]);
  useEffect(() => () => { (window as ActiveTabWindow).__tmsActiveTab = null; }, []);
  const [isCrew, setIsCrew] = useState(false);   // tài khoản gắn với hồ sơ lái xe / phụ xe / nhân viên
  const [isDriver, setIsDriver] = useState(false);   // hồ sơ là lái xe: có mục Việc của tôi
  const [isAdmin, setIsAdmin] = useState(false);   // Admin của nhà xe (Chủ nhà xe / Quản trị): xem được mọi thứ, kể cả Việc của tôi
  const [myStaff, setMyStaff] = useState<string | null>(null);
  // Phiếu đổ dầu lái xe gửi đang chờ duyệt: biểu tượng Nhiên liệu nhấp nháy đỏ đến khi duyệt / bỏ hết
  const [fuelWait, setFuelWait] = useState(0);
  const avas = useAvatars(ctx.tenant_id);
  // Bộ icon theo tài khoản: áp dụng trước lần vẽ đầu để không lóe về bộ mặc định khi tải lại.
  // Đồng bộ cả khi đổi tài khoản, chọn trong tab Tài khoản, hoặc đổi localStorage từ tab trình duyệt khác.
  useLayoutEffect(() => {
    const applyCurrent = () => applyIconPack(getIconPack(ctx.user_id));
    const onPackChange = (event: Event) => {
      const change = (event as CustomEvent<IconPackChangeDetail>).detail;
      if (change?.userId === ctx.user_id) applyIconPack(change.pack);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || (ctx.user_id && event.key === `tms_icon_pack_${ctx.user_id}`)) applyCurrent();
    };
    applyCurrent();
    window.addEventListener(ICON_PACK_CHANGED_EVENT, onPackChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ICON_PACK_CHANGED_EVENT, onPackChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [ctx.user_id]);
  // Ảnh chia sẻ từ Zalo vào app: văn phòng (quyền thêm phiếu nhiên liệu) → tạo phiếu từ ảnh; lái xe → báo đổ dầu
  const [share, setShare] = useState<{ to: 'fuel' | 'driver'; files: File[] } | null>(null);
  const [shareMsg, setShareMsg] = useState('');
  // Báo sự cố: màn hình đang mở trước khi vào Báo sự cố + nội dung soạn sẵn khi một màn hình bị lỗi
  const [lastScreen, setLastScreen] = useState('');
  const [report, setReport] = useState('');
  const clearReport = useCallback(() => setReport(''), []);
  // App cài vào máy (desktop, điện thoại, máy tính bảng): tên nhà xe dưới biểu tượng, biểu tượng = logo nhà xe (thiếu logo mới lấy ảnh đại diện)
  setBusName(ctx.tenant_name ?? '');
  const myAva = myStaff ? avas[myStaff] : undefined;
  useEffect(() => {
    if (!ctx.tenant_id) return;
    brandApp(ctx.tenant_name ?? config.appName, ctx.tenant_id, myStaff, myAva ? decodeURIComponent(/#v=([^#]*)$/.exec(myAva)?.[1] ?? '') : '');
  }, [ctx.tenant_id, ctx.tenant_name, myStaff, myAva]);
  // tải sẵn đầu trang in (logo, tên, địa chỉ, liên hệ) để bản in đầu tiên đã đủ thông tin
  useEffect(() => {
    if (!ctx.tenant_id) return;
    // nhớ tên nhà xe + logo cho màn chờ lúc tải lại trang
    void loadBrand().then((b) => { rememberSplash(ctx.tenant_name ?? b.name, b.logo); touchIconFromLogo(b.logo); }).catch(() => undefined);
  }, [ctx.tenant_id, ctx.tenant_name]);
  useEffect(() => { if (!shareMsg) return; const t = window.setTimeout(() => setShareMsg(''), 12_000); return () => window.clearTimeout(t); }, [shareMsg]);

  const load = useCallback(async () => {
    try {
      const [p, me, adm] = await Promise.all([
        loadPermissions(),
        ctx.user_id ? supabase.from('staff_members').select('id, position').eq('user_id', ctx.user_id).maybeSingle() : Promise.resolve({ data: null }),
        supabase.rpc('my_is_admin').then((r) => r.data === true, () => false),
      ]);
      setIsAdmin(adm);
      const crew = !!me.data;   // lái xe, phụ xe, người chạy trung chuyển (có hồ sơ nhân viên)
      setIsCrew(crew);
      const drv = (me.data as { position?: string } | null)?.position === 'lai_xe';
      setIsDriver(drv);
      setMyStaff((me.data as { id: string } | null)?.id ?? null);
      setPerms(p);
      // Chủ nhà xe: tệp còn ở kho cũ tự chuyển dần lên Google Drive (chạy nền)
      if (p.has('settings.edit')) void moveOldFiles();
      if (restoreTabRef.current === undefined) restoreTabRef.current = takeReloadTab();
      const pending = restoreTabRef.current;
      const restored = pending && pending.uid === ctx.user_id && pending.tid === ctx.tenant_id
        && (pending.key === 'menu' || buildTabs({ perms: p, isDriver: drv, isAdmin: adm, isCrew: crew }).some((t) => t.show && t.key === pending.key))
        ? pending.key
        : null;
      // Mở app vào thẳng Bán vé (ai có quyền bán vé); nếu vừa tự tải lại để khôi phục tệp /assets/ cũ thì giữ đúng màn đã mở
      setTab((cur) => cur ?? restored ?? ((p.has('sell.view') || p.has('parcel.view')) ? 'sell' : p.hasAnywhere('user.view') ? 'users' : drv ? 'driver' : crew ? 'staff' : 'account'));
      if (hasShare()) {
        const files = (await takeSharedFiles()).filter((f) => f.type.startsWith('image/'));
        if (!files.length) setShareMsg('Không nhận được ảnh chia sẻ, thử chia sẻ lại.');
        else if (p.has('fuel.add')) { setShare({ to: 'fuel', files }); setTab('fuel'); }
        else if (drv) { setShare({ to: 'driver', files }); setTab('driver'); }
        else setShareMsg('Tài khoản này chưa được tạo phiếu nhiên liệu hay báo đổ dầu.');
      }
    } catch (e) {
      setError(errMsg(e));
    }
  }, [ctx.user_id]);

  useEffect(() => {
    void load();
  }, [load]);
  // Quyền theo nhóm áp dụng ngay khi chủ / quản lý sửa nhóm hoặc gán nhóm khác (không phải đăng xuất, tải lại trang):
  // quay lại app và cứ 5 phút hỏi lại danh sách quyền (nhỏ), có đổi mới cập nhật giao diện
  useEffect(() => {
    if (!perms) return;
    const cur = perms.key();
    const check = () => {
      if (document.hidden || !navigator.onLine) return;
      void loadPermissions().then((p) => { if (p.key() !== cur) setPerms(p); }).catch(() => undefined);
    };
    const t = window.setInterval(check, 5 * 60_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('tms-quyen', check);   // vừa lưu nhóm / gán nhóm trên máy này: áp dụng ngay
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', check); window.removeEventListener('tms-quyen', check); };
  }, [perms]);
  // Giám sát ATGT: tự lập checklist trước chuyến, sổ ngày, biên bản, báo cáo tuần / tháng / năm vào Lưu trữ hồ sơ (sau khi mở app, rồi mỗi giờ)
  const autoAtgt = !!perms && perms.has('safety.view') && perms.has('archive.view') && perms.has('archive.add');
  useEffect(() => {
    if (!autoAtgt) return;
    const run = () => { void autoArchiveSafety().catch((e) => console.warn('Tự lưu hồ sơ ATGT', e)); };
    const t = window.setTimeout(run, 120_000), iv = window.setInterval(run, 3600_000);
    return () => { window.clearTimeout(t); window.clearInterval(iv); };
  }, [autoAtgt]);
  // Lưu trữ hồ sơ tự cập nhật: giấy phép lái xe, khám sức khỏe lái xe, giấy phép vận tải và con dấu, lý lịch hành nghề, lý lịch phương tiện, hợp đồng lao động năm nay (kể cả hợp đồng năm mới máy chủ tự lập)
  // – dựng lại khi dữ liệu đổi và lưu đè đúng chỗ cũ: sau khi mở app, ngay sau khi sửa hồ sơ / giấy tờ / xe (chờ 20 giây gom nhiều lần sửa), và mỗi 3 giờ
  const arch = !!perms && perms.has('archive.view') && perms.has('archive.add');
  const canDrv = arch && perms.has('staff.view_all'), canVeh = arch && perms.has('vehicle.view'), canCt = arch && perms.has('labor.view_all');
  const canGt = arch, canDoc = arch && perms.has('doc.view'), canPay = arch && perms.has('salary.view'), canRep = arch && perms.has('repair.view'), canLv = arch && perms.has('leave.view_all');
  useEffect(() => {
    const tid = ctx.tenant_id;
    if (!tid || !(canDrv || canVeh || canGt || canCt || canDoc || canPay || canRep || canLv)) return;
    const me = { id: ctx.user_id, name: ctx.full_name ?? '' };
    const run = () => { if (!document.hidden && navigator.onLine) void autoArchiveProfiles(tid, me, { drivers: canDrv, vehicles: canVeh, contracts: canCt, cv: canDrv, docs: canDoc, leases: canVeh, pay: canPay, repairs: canRep, leaves: canLv, vehDocs: canGt, staffDocs: canDrv, companyDocs: canGt }).catch((e) => console.warn('Tự cập nhật hồ sơ', e)); };
    let deb: number | undefined;
    const changed = () => { window.clearTimeout(deb); deb = window.setTimeout(run, 20_000); };
    const t = window.setTimeout(run, 90_000), iv = window.setInterval(run, 3 * 3600_000);
    window.addEventListener('tms-hs-doi', changed);
    return () => { window.clearTimeout(t); window.clearTimeout(deb); window.clearInterval(iv); window.removeEventListener('tms-hs-doi', changed); };
  }, [canDrv, canVeh, canGt, canCt, canDoc, canPay, canRep, canLv, ctx.tenant_id, ctx.user_id, ctx.full_name]);

  const canFuel = !!perms?.has('fuel.add');
  useEffect(() => {
    if (!canFuel) { setFuelWait(0); return; }
    let stop = false;
    const check = async () => {
      const q = await supabase.from('fuel_reports').select('id', { count: 'exact', head: true }).eq('status', 'cho');
      if (!stop && !q.error) setFuelWait(q.count ?? 0);
    };
    void check();
    const iv = window.setInterval(() => { if (!document.hidden) void check(); }, 30_000);
    const vis = () => { if (!document.hidden) void check(); };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('tms-fuel-changed', vis);
    return () => { stop = true; window.clearInterval(iv); document.removeEventListener('visibilitychange', vis); window.removeEventListener('tms-fuel-changed', vis); };
  }, [canFuel, tab]);
  if (error) return <Centered><p className="error-text">{error}</p></Centered>;
  if (!perms || !tab) return <Centered><p className="muted">Đang tải…</p></Centered>;

  const tabs = buildTabs({ perms, isDriver, isAdmin, isCrew });
  const shown = tabs.filter((t) => t.show);
  const groups = [...new Set(shown.map((t) => t.group))];
  const shownKeys = new Set(shown.map((t) => t.key));

  return (
    <div className={pinned ? 'shell' : 'shell unpinned'}>
      {/* Máy tính: menu dọc bên trái. Điện thoại: thanh mục cuộn ngang dưới thanh trên. */}
      <aside className="sidebar">
        <div className="side-brand">
          <Logo tenantId={ctx.tenant_id} />
          <div className="side-brand-info">
            <b title={ctx.tenant_name ?? config.appName}>{ctx.tenant_name ?? config.appName}</b>
            <span className="me-line"><Avatar name={ctx.full_name ?? '?'} url={myStaff ? avas[myStaff] : undefined} size={26} /><small title={ctx.full_name ?? undefined}>{ctx.full_name}</small></span>
          </div>
          <div className="side-brand-actions">
            <ScreenGuard name="Chuông thông báo" onReport={(text) => { setLastScreen(tab ?? ''); setReport(text); setTab('support'); }}><NotifyBell /></ScreenGuard>
            <button type="button" className={pinned ? 'side-pin on' : 'side-pin'} aria-pressed={pinned}
                    aria-label={pinned ? 'Bỏ ghim menu (tự ẩn)' : 'Ghim menu'} title={pinned ? 'Bỏ ghim: menu tự thu gọn' : 'Ghim menu luôn mở'}
                    onClick={() => setPinned(!pinned)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 4h6l-1 6 4 4H6l4-4z" /><path d="M12 14v7" />
              </svg>
            </button>
          </div>
        </div>
        <nav className="side-nav" aria-label="Mục chính">
          {/* Điện thoại: quét mã QR trên máy tính để máy tính đăng nhập (như Zalo) */}
          <button type="button" className="side-link side-qr-m" data-ten="Quét QR" style={{ ['--ic' as string]: '#0f766e' }}
                  onClick={() => window.dispatchEvent(new Event('tms-qr-scan'))}>
            <i className="fi fi-rr-qrcode" aria-hidden="true" /><span>Quét QR</span>
          </button>
          {groups.map((g) => (
            <div key={g} className="side-group">
              <div className="side-group-title">{g}</div>
              {shown.filter((t) => t.group === g).map((t) => (
                <button key={t.key} className={[tab === t.key ? 'side-link on' : 'side-link', t.key === 'fuel' && fuelWait > 0 && 'nav-alert'].filter(Boolean).join(' ')}
                        aria-current={tab === t.key ? 'page' : undefined} data-ten={t.label}
                        title={t.key === 'fuel' && fuelWait > 0 ? `${fuelWait} phiếu đổ dầu chờ duyệt` : undefined}
                        style={{ ['--ic' as string]: GROUP_COLORS[t.group] ?? NEUTRAL_ICON, ...glassyVars(t.group) }}
                        onClick={(e) => { ripple(e); if (t.key === 'support' && tab !== 'support') setLastScreen(tab ?? ''); bumpUsage(ctx.user_id ?? '', t.key); setTab(t.key); window.scrollTo({ top: 0 }); }}>
                  <i className={`fi fi-rr-${t.icon}`} aria-hidden="true" />
                  <span>{t.label}</span>
                  {t.key === 'fuel' && fuelWait > 0 && <b className="nav-badge" aria-label={`${fuelWait} phiếu đổ dầu chờ duyệt`}>{fuelWait}</b>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        {config.credit && <div className="side-foot">{config.credit}</div>}
      </aside>
      <div className="main">
        <main className="content">
          <ScreenGuard key={tab} name={tabs.find((x) => x.key === tab)?.label ?? ''}
                       onReport={(text) => { setLastScreen(tab ?? ''); setReport(text); setTab('support'); }}>
          <Suspense fallback={<p className="muted">Đang mở màn hình…</p>}>
          {shareMsg && <p className="card error-text" role="alert">{shareMsg} <button type="button" className="btn small link" onClick={() => setShareMsg('')}>Đóng</button></p>}
          {tab === 'menu' && <AdminMenu shown={shown} current={tab} userId={ctx.user_id ?? ''} tenantName={ctx.tenant_name ?? config.appName} fullName={ctx.full_name ?? ''} avatarUrl={myStaff ? avas[myStaff] : undefined}
                                        isAdmin={isAdmin} isDriver={isDriver} canViewAll={perms.has('staff.view_all')} fuelWait={fuelWait}
                                        onOpen={(k) => { bumpUsage(ctx.user_id ?? '', k); setTab(k as Tab); window.scrollTo({ top: 0 }); }}
                                        onScan={() => window.dispatchEvent(new Event('tms-qr-scan'))} />}
          {tab === 'dash' && <DashboardScreen perms={perms} fullName={ctx.full_name} tenantName={ctx.tenant_name} />}
          {tab === 'driver' && <DriverScreen admin={isAdmin} tenantId={ctx.tenant_id} staffId={myStaff} shareFiles={share?.to === 'driver' ? share.files : null} onShareDone={() => setShare(null)} />}
          {tab === 'vitri' && <LiveMapScreen />}
          {tab === 'parcels' && <ParcelsScreen ctx={ctx} />}
          {tab === 'charters' && <ChartersScreen tenantId={ctx.tenant_id ?? ''} />}
          {tab === 'archive' && <ArchiveScreen perms={perms} tenantId={ctx.tenant_id ?? ''} me={{ id: ctx.user_id, name: ctx.full_name ?? '' }} />}
          {tab === 'scan' && <ScanScreen canSave={perms.has('archive.add')} canAI={perms.has('archive.view') || perms.has('archive.add') || isCrew} canLenh={isCrew} />}
          {tab === 'docs' && <DocsScreen ctx={ctx} perms={perms} />}
          {tab === 'labor' && <LaborScreen ctx={ctx} perms={perms} />}
          {tab === 'timesheet' && <TimesheetScreen ctx={ctx} perms={perms} />}
          {tab === 'safety' && <SafetyScreen ctx={ctx} perms={perms} />}
          {tab === 'repairs' && <RepairsScreen ctx={ctx} perms={perms} />}
          {tab === 'fuel' && <FuelScreen ctx={ctx} perms={perms} shareFiles={share?.to === 'fuel' ? share.files : null} onShareDone={() => setShare(null)} />}
          {tab === 'km' && <VehicleKmScreen ctx={ctx} perms={perms} />}
          {tab === 'reports' && <ReportsScreen />}
          {tab === 'users' && <UsersScreen ctx={ctx} perms={perms} />}
          {tab === 'routes' && <RoutesScreen perms={perms} />}
          {tab === 'gioithieu' && <GioiThieuScreen tenantId={ctx.tenant_id ?? ''} canManage={perms.has('settings.edit')} />}
          {tab === 'sell' && <SellScreen ctx={ctx} perms={perms} />}
          {tab === 'trips' && <TripsScreen ctx={ctx} perms={perms} />}
          {tab === 'staff' && <StaffScreen ctx={ctx} perms={perms} />}
          {tab === 'giaitri' && <EntertainmentScreen canEdit={perms.has('settings.edit')} />}
          {tab === 'vehicles' && <VehiclesScreen ctx={ctx} perms={perms} />}
          {tab === 'branches' && <BranchesScreen perms={perms} />}
          {tab === 'roles' && <RolesScreen perms={perms} />}
          {tab === 'settings' && <SettingsScreen tenantId={ctx.tenant_id ?? ''} canEditFanpage={perms.has('settings.edit')} canEditAi={perms.has('settings.edit', null, null)} canUseAi={perms.hasAnywhere('ai.use')} canViewSettings={perms.has('settings.view')} />}
          {tab === 'audit' && <AuditScreen />}
          {tab === 'ai-center' && <AICommandCenterScreen perms={perms} tenantId={ctx.tenant_id} />}
          {tab === 'account' && <AccountScreen ctx={ctx} canManage={perms.has('staff.edit')} />}
          {tab === 'support' && <SupportScreen me={ctx.user_id} canHandle={perms.has('user.edit')} lastKey={lastScreen || undefined}
                                               prefill={report || undefined} onPrefillUsed={clearReport} />}
          </Suspense>
          </ScreenGuard>
          <ScreenGuard key="fuel-alerts" name="Cảnh báo nhiên liệu"
                       onReport={(text) => { setLastScreen(tab ?? ''); setReport(text); setTab('support'); }}>
            {perms.has('fuel.view') && ctx.tenant_id && <FuelPriceAlert tenantId={ctx.tenant_id} onOpen={() => setTab('fuel')} />}
            {perms.has('fuel.add') && ctx.tenant_id && <FuelReportAlert tenantId={ctx.tenant_id} onOpen={() => setTab('fuel')} />}
          </ScreenGuard>
        </main>
      </div>
      <ScreenGuard name="Thanh điều hướng di động" onReport={(text) => { setLastScreen(tab ?? ''); setReport(text); setTab('support'); }}><MobileTabBar items={bottomTabs(shownKeys)} active={tab} onPick={(k) => { bumpUsage(ctx.user_id ?? '', k); setTab(k as Tab); window.scrollTo({ top: 0 }); }} /></ScreenGuard>
      <ScreenGuard name="Music Dock" onReport={(text) => { setLastScreen(tab ?? ''); setReport(text); setTab('support'); }}><MusicDock /></ScreenGuard>
      <ScreenGuard name="Camera Dock" onReport={(text) => { setLastScreen(tab ?? ''); setReport(text); setTab('support'); }}><CameraDock perms={perms} sessionKey={`${ctx.tenant_id ?? ''}:${ctx.user_id ?? ''}`} /></ScreenGuard>
      {/* Bản xem trước AskAiSheet (kiểu Gemini Overlay Sheet): chỉ mở khi URL có ?askai-preview=1, mọi trang khác trả về null */}
      <ScreenGuard name="Ask AI Preview" onReport={(text) => { setLastScreen(tab ?? ''); setReport(text); setTab('support'); }}><AskAiSheetPreview /></ScreenGuard>
      {/* Khung Hỏi AI = MỘT trải nghiệm duy nhất: chat chữ + nút 🎙 mở Trợ lý Đa phương thức (nhúng trong cùng khung) */}
      {config.aiChat && perms.hasAnywhere('ai.use') && (
        <ScreenGuard name="AI Chat Dock" onReport={(text) => { setLastScreen(tab ?? ''); setReport(text); setTab('support'); }}>
          <AiChatDock screenKey={tab} screenLabel={tabs.find((x) => x.key === tab)?.label ?? 'TMS'} tenantName={ctx.tenant_name ?? ''}
            tenantId={ctx.tenant_id} liveEnabled={config.aiLive} hideFab={tab === 'dash'} />
        </ScreenGuard>
      )}
    </div>
  );
}

/** Logo công ty trên thanh trên cùng + biểu tượng tab trình duyệt (đổi logo: tải lại trang để cập nhật) */
function Logo({ tenantId }: { tenantId: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!tenantId) return;
    void companyFileUrl(tenantId, 'logo.png').then((u) => {
      setUrl(u);
      if (!u) return;
      let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.appendChild(link);
      }
      link.href = u;
    });
  }, [tenantId]);
  return url ? <img src={url} alt="" className="topbar-logo" /> : null;
}
