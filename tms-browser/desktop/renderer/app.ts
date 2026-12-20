// Giao diện TMS Browser. Đây là script thường (không import/export): chỉ gọi API đã được preload phơi ra.
interface TmsApi {
  getState(): Promise<any>;
  saveConfig(input: { tenantId: string; port?: number }): Promise<any>;
  openVexere(): Promise<any>;
  diagnose(): Promise<any>;
  readCalendar(date: string): Promise<any>;
  revokeSessions(): Promise<any>;
  restartAgent(): Promise<any>;
  exportLogs(): Promise<any>;
  openLogFolder(): Promise<any>;
  setAutostart(enabled: boolean): Promise<any>;
  onState(cb: (s: any) => void): () => void;
}
interface Window { tmsBrowser: TmsApi; }

const api = window.tmsBrowser;
let busy = false;
let lastState: any = null;

function $(id: string): HTMLElement { return document.getElementById(id) as HTMLElement; }
function input(id: string): HTMLInputElement { return document.getElementById(id) as HTMLInputElement; }

function setBusy(on: boolean): void {
  busy = on;
  $('busy').hidden = !on;
  document.querySelectorAll('button').forEach((b) => {
    if (b.id === 'btnSync') return;
    (b as HTMLButtonElement).disabled = on;
  });
  renderButtons();
}

function renderButtons(): void {
  const running = lastState?.status === 'running';
  $('btnOpen').toggleAttribute('disabled', busy || !running);
  $('btnDiagnose').toggleAttribute('disabled', busy || !running);
  $('btnRead').toggleAttribute('disabled', busy || !running);
  $('btnRefresh').toggleAttribute('disabled', busy || !running || !lastState?.lastDate);
}

function agentPill(status: string): [string, string] {
  switch (status) {
    case 'running': return ['Đang chạy', 'ok'];
    case 'needs_setup': return ['Chưa cấu hình', 'warn'];
    case 'starting': return ['Đang khởi động', ''];
    default: return ['Có lỗi', 'bad'];
  }
}

function render(s: any): void {
  lastState = s;
  const [label, cls] = agentPill(s.status);
  const pill = $('agentPill');
  pill.textContent = label;
  pill.className = 'pill ' + cls;
  $('stAgent').textContent = s.message || label;
  $('stSession').textContent = s.activeSessions > 0 ? `${s.activeSessions} phiên đang hoạt động` : 'Chưa có phiên';
  $('stDate').textContent = s.lastDate ? s.lastDate.split('-').reverse().join('/') : 'Chưa đọc';
  $('stReadAt').textContent = s.lastReadAt ? new Date(s.lastReadAt).toLocaleString('vi-VN') : '—';
  $('stVersion').textContent = s.version ?? '—';
  $('origin').textContent = s.defaultOrigin ?? '—';
  const err = $('errorBox');
  if (s.status === 'error' || s.status === 'needs_setup') {
    err.hidden = false;
    err.innerHTML = '';
    const strong = document.createElement('strong');
    strong.textContent = s.message;
    const small = document.createElement('small');
    small.textContent = s.action || '';
    err.append(strong, small);
  } else {
    err.hidden = true;
  }
  const configured = Boolean(s.config?.tenantId);
  const agentReady = s.status === 'running';
  const readDone = Boolean(s.lastDate);
  const step = (cardId: string, statusId: string, done: boolean, text: string) => {
    $(cardId).classList.toggle('complete', done);
    $(statusId).textContent = text;
  };
  step('guideStep1', 'step1Status', configured, configured ? 'Đã lưu cấu hình nhà xe' : 'Cần nhập mã nhà xe');
  step('guideStep2', 'step2Status', agentReady, agentReady ? 'Agent sẵn sàng · mở VeXeRe để đăng nhập' : 'Chờ Agent khởi động');
  step('guideStep3', 'step3Status', readDone, readDone ? 'Đã xác minh ngày ' + s.lastDate.split('-').reverse().join('/') : 'Chưa đọc lịch');
  ($('guideOpen') as HTMLButtonElement).disabled = busy || !agentReady;
  ($('guideRead') as HTMLButtonElement).disabled = busy || !agentReady;
  if (s.config) {
    if (document.activeElement !== input('tenantId')) input('tenantId').value = s.config.tenantId;
    input('port').value = String(s.config.port);
  }
  if (!input('date').value) input('date').value = s.todayVn;
  input('autostart').checked = Boolean(s.openAtLogin);
  renderLogs(s.recentLogs ?? []);
  renderButtons();
}

function renderLogs(entries: any[]): void {
  const lines = entries.map((e) => `${new Date(e.t).toLocaleTimeString('vi-VN')}  ${e.event}  ${e.data ? JSON.stringify(e.data) : ''}`);
  $('logs').textContent = lines.join('\n');
}

function renderTrips(snapshot: any): void {
  const body = $('tripRows');
  body.innerHTML = '';
  if (!snapshot || snapshot.trips.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'muted';
    td.textContent = snapshot ? 'Không có chuyến trong ngày này.' : 'Chưa có dữ liệu cho ngày được chọn.';
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const t of snapshot.trips) {
    const tr = document.createElement('tr');
    for (const v of [t.tripCode, t.route, t.departure, t.vehicle ?? '—', t.driver ?? '—', t.status ?? '—']) {
      const td = document.createElement('td');
      td.textContent = String(v);
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
}

function showError(e: unknown): void {
  const msg = e instanceof Error ? e.message : String(e);
  $('readResult').textContent = '';
  $('readResult').style.color = '#b91c1c';
  $('readResult').textContent = 'CHƯA HOÀN TẤT: ' + msg;
}

async function run(fn: () => Promise<void>): Promise<void> {
  if (busy) return;
  setBusy(true);
  try {
    await fn();
  } catch (e) {
    showError(e);
  } finally {
    setBusy(false);
    render(await api.getState());
  }
}

async function readDate(date: string): Promise<void> {
  // Xóa kết quả cũ ngay khi bắt đầu lần đọc mới; không để lịch ngày trước bị hiểu nhầm là kết quả ngày đang chọn.
  renderTrips(null);
  $('readResult').style.color = '#b45309';
  $('readResult').textContent = 'Đang đọc và xác minh ngày trên VeXeRe…';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Ngày phải theo định dạng YYYY-MM-DD.');
  }
  const [year, month, day] = date.split('-').map(Number);
  const candidate = new Date(year, month - 1, day);
  if (!year || candidate.getFullYear() !== year || candidate.getMonth() !== month - 1 || candidate.getDate() !== day) {
    throw new Error('Vui lòng chọn ngày hợp lệ trước khi đọc lịch.');
  }
  const res = await api.readCalendar(date);
  if (!res?.snapshot || res.snapshot.date !== date || !Array.isArray(res.snapshot.trips)) {
    throw new Error('Ngày trả về không khớp ngày đã chọn hoặc dữ liệu lịch không hợp lệ. Đã chặn hiển thị dữ liệu này.');
  }
  renderTrips(res.snapshot);
  const color = '#15803d';
  $('readResult').style.color = color;
  $('readResult').textContent = `Đã xác minh ngày ${res.snapshot.date}: ${res.snapshot.trips.length} chuyến.` + (res.skipped ? ` Bỏ qua ${res.skipped} dòng trống/tổng kết.` : '');
}

$('btnSaveConfig').addEventListener('click', () => void run(async () => {
  const tenantId = input('tenantId').value.trim();
  const port = Number(input('port').value);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
    throw new Error('Mã nhà xe phải đúng định dạng UUID lấy từ TMS.');
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Cổng nội bộ phải là số nguyên từ 1024 đến 65535.');
  }
  await api.saveConfig({ tenantId, port });
}));
$('btnOpen').addEventListener('click', () => void run(async () => { await api.openVexere(); $('readResult').textContent = 'Đã mở VeXeRe. Đăng nhập trong cửa sổ Chromium nếu cần.'; $('readResult').style.color = '#15803d'; }));
$('guideOpen').addEventListener('click', () => $('btnOpen').click());
$('guideRead').addEventListener('click', () => $('btnRead').click());
$('btnDiagnose').addEventListener('click', () => void run(async () => {
  const r = await api.diagnose();
  const rep = r.report;
  $('readResult').style.color = rep.tableFound && rep.dateInputs > 0 ? '#15803d' : '#b45309';
  $('readResult').textContent = `Chẩn đoán: trang ${rep.url || 'chưa mở'} · ô ngày ${rep.dateInputs} · bảng ${rep.tableFound ? 'có' : 'không'} · đăng nhập ${rep.looksLoggedOut ? 'CHƯA' : 'ổn'}`;
}));
$('btnRead').addEventListener('click', () => void run(() => readDate(input('date').value)));
$('btnRefresh').addEventListener('click', () => void run(() => readDate(lastState.lastDate ? lastState.lastDate : input('date').value)));
$('btnRestart').addEventListener('click', () => void run(async () => { await api.restartAgent(); }));
$('btnRevoke').addEventListener('click', () => void run(async () => { await api.revokeSessions(); $('readResult').textContent = 'Đã thu hồi mọi phiên TMS.'; $('readResult').style.color = '#15803d'; }));
$('btnExport').addEventListener('click', () => void run(async () => { const r = await api.exportLogs(); if (r.ok) $('readResult').textContent = 'Đã xuất nhật ký: ' + r.path; }));
$('btnLogFolder').addEventListener('click', () => void api.openLogFolder());
input('autostart').addEventListener('change', () => void run(() => api.setAutostart(input('autostart').checked).then(() => undefined)));

api.onState((s) => render(s));
void api.getState().then(render);
