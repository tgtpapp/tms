// Tiến trình chính Electron: cửa sổ điều khiển, khay hệ thống, hộp thoại chấp thuận, giám sát agent.
// Agent (Playwright + API localhost) chạy trong cùng tiến trình Node của Electron.
import { app, BrowserWindow, Tray, Menu, dialog, ipcMain, nativeImage, shell, type MessageBoxOptions, type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import { startRuntime, type RuntimeHandle } from '../src/runtime';
import { loadMachineConfig, saveMachineConfig, DEFAULT_TMS_ORIGIN, DEFAULT_PORT, type MachineConfig } from '../src/config';
import { toPublicError } from '../src/errors';
import { findBundledChromium } from './chromium';
import { todayInVietnam, formatIsoDate } from '../src/dates';

type AgentStatus = 'needs_setup' | 'starting' | 'running' | 'error';

interface UiState {
  status: AgentStatus;
  message: string;
  action: string;
  restarts: number;
  lastDate: string | null;
  lastReadAt: string | null;
  lastSnapshotCount: number | null;
  lastResult: string | null;
}

const RESTART_DELAYS_MS = [2_000, 5_000, 15_000, 30_000];
const APP_TITLE = 'TMS Browser';

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let runtime: RuntimeHandle | null = null;
let restartTimer: NodeJS.Timeout | null = null;
let restartAttempt = 0;
let quitting = false;
let shutdownComplete = false;
const dataDir = path.join(app.getPath('userData'), 'data');
const state: UiState = {
  status: 'starting',
  message: 'Đang khởi động TMS Browser…',
  action: '',
  restarts: 0,
  lastDate: null,
  lastReadAt: null,
  lastSnapshotCount: null,
  lastResult: null,
};

function setState(patch: Partial<UiState>): void {
  Object.assign(state, patch);
  win?.webContents.send('state:changed', snapshotState());
}

function safeLoadMachineConfig(): { config: MachineConfig | null; invalid: boolean } {
  try {
    return { config: loadMachineConfig(dataDir), invalid: false };
  } catch {
    return { config: null, invalid: true };
  }
}

function snapshotState(): Record<string, unknown> {
  const loaded = safeLoadMachineConfig();
  const cfg = loaded.config;
  return {
    ...state,
    config: cfg ? { tenantId: cfg.tenantId, allowedOrigins: cfg.allowedOrigins, port: cfg.port } : null,
    configInvalid: loaded.invalid,
    defaultOrigin: DEFAULT_TMS_ORIGIN,
    defaultPort: DEFAULT_PORT,
    activeSessions: runtime?.agent.sessions.activeCount() ?? 0,
    todayVn: formatIsoDate(todayInVietnam()),
    version: app.getVersion(),
    logFile: path.join(dataDir, 'logs', 'tms-browser.log'),
    recentLogs: runtime?.logger.recent(120) ?? [],
    openAtLogin: app.getLoginItemSettings().openAtLogin,
  };
}

// Hộp thoại chấp thuận do Electron hiển thị (không do trang web điều khiển được). Mặc định: Từ chối.
async function askConsent(req: { origin: string }): Promise<boolean> {
  const parent = win && !win.isDestroyed() ? win : undefined;
  if (parent) {
    parent.show();
    parent.focus();
  }
  const options: MessageBoxOptions = {
    type: 'question',
    title: 'TMS Browser – yêu cầu kết nối',
    message: `Trang TMS ${req.origin} muốn điều khiển TMS Browser trên máy này.`,
    detail:
      'Chỉ chọn Cho phép nếu bạn đang thao tác trên TMS trong trình duyệt này.\n' +
      'Phiên kết nối kéo dài 15 phút và có thể thu hồi bất cứ lúc nào trong TMS Browser.\n' +
      'TMS Browser chỉ đọc lịch VeXeRe; không tự ghi dữ liệu vào TMS.',
    buttons: ['Từ chối', 'Cho phép'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const res = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  return res.response === 1;
}

// Chặn hai lần khởi động Local Agent chồng nhau (ví dụ bấm restart từ khay
// đúng lúc app đang khởi động). Một lần start duy nhất được phép bind cổng localhost.
let startInFlight: Promise<void> | null = null;

async function startAgent(): Promise<void> {
  if (startInFlight) return startInFlight;
  const pending = startAgentInternal();
  startInFlight = pending;
  try {
    await pending;
  } finally {
    if (startInFlight === pending) startInFlight = null;
  }
}

async function startAgentInternal(): Promise<void> {
  if (quitting) return;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  const loaded = safeLoadMachineConfig();
  const cfg = loaded.config;
  if (loaded.invalid) {
    setState({ status: 'error', message: 'Không đọc được tệp cấu hình TMS Browser.', action: 'Kiểm tra quyền truy cập hoặc nhập lại mã nhà xe và lưu cấu hình để tạo cấu hình hợp lệ.' });
    return;
  }
  if (!cfg) {
    setState({ status: 'needs_setup', message: 'Chưa cấu hình nhà xe.', action: 'Nhập mã nhà xe và lưu cấu hình.' });
    return;
  }
  setState({ status: 'starting', message: 'Đang khởi động Local Agent…', action: '' });
  try {
    runtime = await startRuntime({
      dataDir,
      consent: askConsent,
      chromiumPath: findBundledChromium(process.resourcesPath),
      headless: false, // người dùng cần thấy cửa sổ VeXeRe để đăng nhập
      config: cfg,
    });
    restartAttempt = 0;
    setState({ status: 'running', message: `Local Agent đang chạy tại 127.0.0.1:${cfg.port}.`, action: '' });
  } catch (err) {
    const pub = toPublicError(err);
    runtime = null;
    setState({ status: 'error', message: pub.message, action: pub.action });
    scheduleRestart(pub.code);
  }
}

// Tự khởi động lại có giới hạn số lần và thời gian chờ tăng dần. Hết lượt thì dừng và chờ người dùng bấm.
function scheduleRestart(reason: string): void {
  if (quitting || restartTimer) return;
  if (restartAttempt >= RESTART_DELAYS_MS.length) {
    setState({ status: 'error', message: `Không tự khởi động lại được (${reason}).`, action: 'Bấm "Khởi động lại Local Agent" hoặc khởi động lại máy.' });
    return;
  }
  const delay = RESTART_DELAYS_MS[restartAttempt]!;
  restartAttempt += 1;
  setState({ restarts: state.restarts + 1, message: `Sẽ thử khởi động lại sau ${delay / 1000} giây.`, action: '' });
  restartTimer = setTimeout(() => void startAgent(), delay);
}

async function stopAgent(): Promise<void> {
  const r = runtime;
  runtime = null;
  if (r) await r.stop().catch(() => undefined);
}

let restartInFlight: Promise<void> | null = null;
let restartRequestedAgain = false;

async function restartAgent(): Promise<void> {
  if (restartInFlight) {
    // Nếu cấu hình vừa được lưu trong lúc một restart cũ đang chạy, yêu cầu restart
    // thêm một vòng để nạp cấu hình mới thay vì trả về sớm với cấu hình cũ.
    restartRequestedAgain = true;
    return restartInFlight;
  }
  const pending = (async () => {
    do {
      restartRequestedAgain = false;
      await restartAgentInternal();
    } while (restartRequestedAgain && !quitting);
  })();
  restartInFlight = pending;
  try {
    await pending;
  } finally {
    if (restartInFlight === pending) restartInFlight = null;
  }
}

async function restartAgentInternal(): Promise<void> {
  restartAttempt = 0;
  // Nếu lần khởi động đầu tiên chưa xong, đợi nó kết thúc rồi mới dừng và khởi động lại.
  // Khóa toàn bộ chu trình restart để thao tác từ khay và giao diện không dừng nhầm
  // runtime vừa được một yêu cầu restart khác khởi động thành công.
  if (startInFlight) await startInFlight.catch(() => undefined);
  await stopAgent();
  await startAgent();
}

function isTrustedRendererUrl(url: string): boolean {
  try {
    const target = new URL(url);
    const expected = new URL(pathToFileURL(path.join(__dirname, 'renderer', 'index.html')).href);
    return target.protocol === 'file:' && target.host === expected.host &&
      target.pathname === expected.pathname && target.search === expected.search;
  } catch {
    return false;
  }
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 760,
    minHeight: 560,
    show: !process.argv.includes('--hidden'),
    title: APP_TITLE,
    icon: iconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedRendererUrl(url)) event.preventDefault();
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!isTrustedRendererUrl(url)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  void win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Đóng cửa sổ = ẩn xuống khay, agent vẫn chạy nền.
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on('closed', () => {
    win = null;
  });
}

// dist/desktop/main.js → thư mục gốc gói → build/icon.png
function iconPath(): string {
  return path.join(__dirname, '..', '..', 'build', 'icon.png');
}

function createTray(): void {
  const img = fs.existsSync(iconPath()) ? nativeImage.createFromPath(iconPath()) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip(APP_TITLE);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Mở TMS Browser', click: () => showWindow() },
      { label: 'Khởi động lại Local Agent', click: () => void restartAgent() },
      { type: 'separator' },
      {
        label: 'Thoát',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on('click', () => showWindow());
}

function showWindow(): void {
  if (!win) createWindow();
  win?.show();
  win?.focus();
}

function registerIpc(): void {
  const assertTrustedSender = (event: IpcMainInvokeEvent): void => {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame || !isTrustedRendererUrl(frame.url)) {
      throw new Error('Đã chặn lệnh IPC từ renderer không đáng tin cậy.');
    }
  };
  const requireRuntime = () => {
    if (!runtime) throw new Error('Local Agent chưa chạy. Kiểm tra cấu hình hoặc khởi động lại.');
    return runtime;
  };
  ipcMain.handle('state:get', (event) => { assertTrustedSender(event); return snapshotState(); });

  ipcMain.handle('config:save', async (event, input: { tenantId: string; port?: number }) => {
    assertTrustedSender(event);
    // Cho phép ghi đè cấu hình hỏng bằng cấu hình mới đã được validate.
    const current = safeLoadMachineConfig().config;
    const next: MachineConfig = {
      tenantId: String(input.tenantId ?? '').trim(),
      allowedOrigins: current?.allowedOrigins ?? [DEFAULT_TMS_ORIGIN],
      port: Number(input.port ?? current?.port ?? DEFAULT_PORT),
    };
    saveMachineConfig(dataDir, next);
    // Không tự thêm ứng dụng vào Startup khi lưu cấu hình; người dùng tự bật/tắt trong mục Cài đặt.
    runtime?.logger.log('config.saved', { tenantId: next.tenantId, port: next.port });
    await restartAgent();
    return snapshotState();
  });

  ipcMain.handle('vexere:open', async (event) => { assertTrustedSender(event); return requireRuntime().agent.invokeLocal('open_vexere'); });
  ipcMain.handle('vexere:diagnose', async (event) => { assertTrustedSender(event); return requireRuntime().agent.invokeLocal('diagnose'); });
  ipcMain.handle('vexere:read', async (event, date: string) => {
    assertTrustedSender(event);
    // Bắt đầu lần đọc mới phải xóa trạng thái thành công cũ ngay lập tức.
    // Nếu lần đọc mới lỗi, giao diện không được tiếp tục hiển thị ngày trước như kết quả hiện tại.
    setState({ lastDate: null, lastReadAt: null, lastSnapshotCount: null, lastResult: null });
    const r = await requireRuntime().agent.invokeLocal('read_calendar', { date });
    const snap = r.snapshot as { date: string; readAt: string; trips: unknown[] };
    setState({
      lastDate: snap.date,
      lastReadAt: snap.readAt,
      lastSnapshotCount: snap.trips.length,
      lastResult: `Đã đọc ${snap.trips.length} chuyến, xác minh đúng ngày ${snap.date}.`,
    });
    return { snapshot: snap, skipped: r.skipped };
  });
  ipcMain.handle('sessions:revoke', (event) => {
    assertTrustedSender(event);
    requireRuntime().agent.sessions.revokeAll();
    requireRuntime().logger.log('sessions.revoked_by_user', {});
    return snapshotState();
  });
  ipcMain.handle('agent:restart', async (event) => {
    assertTrustedSender(event);
    await restartAgent();
    return snapshotState();
  });
  ipcMain.handle('logs:export', async (event) => {
    assertTrustedSender(event);
    const src = path.join(dataDir, 'logs', 'tms-browser.log');
    const save = await dialog.showSaveDialog(win ?? ({} as BrowserWindow), {
      title: 'Xuất nhật ký chẩn đoán',
      defaultPath: `tms-browser-log-${formatIsoDate(todayInVietnam())}.log`,
      filters: [{ name: 'Nhật ký', extensions: ['log', 'txt'] }],
    });
    if (save.canceled || !save.filePath) return { ok: false };
    if (fs.existsSync(src)) fs.copyFileSync(src, save.filePath);
    else fs.writeFileSync(save.filePath, '');
    return { ok: true, path: save.filePath };
  });
  ipcMain.handle('logs:open-folder', (event) => { assertTrustedSender(event); return shell.openPath(path.join(dataDir, 'logs')); });
  ipcMain.handle('autostart:set', (event, enabled: boolean) => {
    assertTrustedSender(event);
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled), args: ['--hidden'] });
    return snapshotState();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.whenReady().then(() => {
    registerIpc();
    createTray();
    createWindow();
    if (!process.argv.includes('--hidden')) win?.show();
    void startAgent();
  });
  app.on('window-all-closed', () => {
    // Không thoát: agent vẫn chạy nền trong khay hệ thống.
  });
  app.on('before-quit', (event) => {
    quitting = true;
    if (shutdownComplete) return;
    event.preventDefault();
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    void (async () => {
      // Đợi lần start đang chạy kết thúc trước khi đóng runtime; nếu không,
      // Chromium có thể được tạo xong sau khi app đã thoát.
      if (startInFlight) await startInFlight.catch(() => undefined);
      await stopAgent();
      shutdownComplete = true;
      app.quit();
    })();
  });
  // Lỗi không lường trước: ghi nhật ký rồi tự khởi động lại agent (có giới hạn).
  process.on('uncaughtException', (err) => {
    runtime?.logger.log('process.uncaught', { message: String(err.message).slice(0, 200) });
    void stopAgent().then(() => scheduleRestart('lỗi không mong đợi'));
  });
}
