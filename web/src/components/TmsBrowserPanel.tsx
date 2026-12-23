// Màn TMS Browser: ghép nối với ứng dụng Windows trên máy văn phòng, mở VeXeRe, chọn ngày và đọc lịch.
// Giai đoạn 1 CHỈ ĐỌC: không ghi đè lịch TMS. Chỉ báo "thành công" khi agent đã xác nhận và ngày đã được kiểm tra.
import { useEffect, useMemo, useRef, useState } from 'react';
import { config } from '../config';
import { Modal } from './Modal';
import {
  TmsBrowserAgent, localIsoDate, isValidIsoDate, verifyCalendarDate, explainFailure,
  type AgentFailure, type AgentLinkState, type CalendarResult,
} from '../lib/tmsBrowserAgent';
import './TmsBrowserPanel.css';

const STATE_LABEL: Record<AgentLinkState, string> = {
  not_connected: 'Chưa kết nối',
  connecting: 'Đang kết nối…',
  ready: 'Sẵn sàng',
  error: 'Lỗi',
};

const VEXERE_URL = 'https://nhaxe.vexere.com/bus-management-ver2';

export function TmsBrowserPanel({ tenantId, onClose }: { tenantId: string; onClose: () => void }) {
  const agent = useMemo(() => new TmsBrowserAgent({ baseUrl: config.tmsBrowserAgentUrl, tenantId }), [tenantId]);
  const agentRef = useRef(agent);
  agentRef.current = agent;
  const mountedRef = useRef(true);

  // Đóng popup / đổi tenant phải thu hồi token ngay, không để phiên treo tới hết 15 phút.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void agent.disconnect();
    };
  }, [agent]);

  const [link, setLink] = useState<AgentLinkState>('not_connected');
  const [version, setVersion] = useState('');
  const [failure, setFailure] = useState<AgentFailure | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(localIsoDate());
  const [result, setResult] = useState<CalendarResult | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setFailure(null);
    try {
      await fn();
    } catch (e) {
      // Giữ nguyên nội dung lỗi của Error thường (ví dụ guard cách ly tenant khi snapshot
      // không thuộc nhà xe đang đăng nhập) thay vì thay bằng thông điệp "nội bộ" chung chung.
      const f = (e as AgentFailure).code
        ? (e as AgentFailure)
        : (e instanceof Error && e.message)
          ? { code: 'INTERNAL', message: e.message, action: explainFailure('INTERNAL').action }
          : explainFailure('INTERNAL');
      setFailure(f);
      if (f.code === 'AGENT_UNREACHABLE') setLink('error');
      else if (f.code === 'AUTH_INVALID' || f.code === 'SESSION_EXPIRED') setLink('not_connected');
    } finally {
      setBusy(false);
    }
  };

  const checkConnection = () => run(async () => {
    const client = agentRef.current;
    const h = await client.health();
    setVersion(h.version);
    if (!client.isPaired) {
      setLink('not_connected');
      setNotice('Đã thấy TMS Browser trên máy này. Bấm "Kết nối" để ghép nối.');
      return;
    }
    // Health chỉ chứng minh Agent còn chạy; status có xác thực mới chứng minh token vẫn còn hiệu lực
    // sau khi ứng dụng Desktop khởi động lại hoặc thu hồi toàn bộ phiên.
    try {
      await client.command('status');
      setLink('ready');
      setNotice('TMS Browser đang chạy và phiên ghép nối vẫn còn hiệu lực.');
    } catch (error) {
      setLink('not_connected');
      throw error;
    }
  });

  const connect = () => run(async () => {
    const pairingAgent = agentRef.current;
    setLink('connecting');
    setNotice('Hãy bấm "Chấp thuận" trên hộp thoại của TMS Browser (trên máy văn phòng) trong 60 giây.');
    try {
      await pairingAgent.pair();
      // Người dùng có thể đóng popup hoặc đổi tenant khi hộp thoại chấp thuận còn đang chờ.
      // Nếu token được cấp sau đó, thu hồi trên đúng agent cũ để không tạo phiên mồ côi.
      if (!mountedRef.current || agentRef.current !== pairingAgent) {
        await pairingAgent.disconnect();
        return;
      }
    } catch (e) {
      if (mountedRef.current && agentRef.current === pairingAgent) setLink('not_connected');
      throw e;
    }
    if (!mountedRef.current || agentRef.current !== pairingAgent) return;
    setLink('ready');
    setNotice('Đã kết nối. Phiên có hiệu lực 15 phút; khi hết hạn, TMS sẽ yêu cầu kết nối lại.');
  });

  const disconnect = () => run(async () => {
    await agentRef.current.disconnect();
    setLink('not_connected');
    setResult(null);
    setNotice('Đã ngắt kết nối.');
  });

  const openVexere = () => run(async () => {
    await agentRef.current.command('open_vexere', {});
    setNotice(`TMS Browser đã nhận lệnh mở VeXeRe (${VEXERE_URL}). Nếu chưa thấy trang, đăng nhập VeXeRe trên cửa sổ TMS Browser.`);
  });

  const readDay = () => run(async () => {
    if (!isValidIsoDate(date)) throw explainFailure('BAD_DATE');
    setResult(null);
    setNotice(`Đang chọn ngày ${date} trên VeXeRe và chờ dữ liệu tải xong…`);
    const res = await agentRef.current.command<{ date: string; skipped: number; snapshot: CalendarResult['snapshot'] }>('read_calendar', { date });
    const data: CalendarResult = { date: res.date, skipped: res.skipped, snapshot: res.snapshot };
    if (!data.snapshot || data.snapshot.tenantId !== tenantId || data.snapshot.allRoutes !== true || data.snapshot.pagesRead !== 1 || !Array.isArray(data.snapshot.trips)) {
      throw new Error('Dữ liệu VeXeRe trả về không thuộc nhà xe đang đăng nhập hoặc không đúng cấu trúc. TMS đã chặn hiển thị.');
    }
    const mismatch = verifyCalendarDate(data, date);
    if (mismatch) throw mismatch;
    setResult(data);
    setNotice(`Đã đọc ${data.snapshot.trips.length} chuyến ngày ${date}, bỏ qua ${data.skipped} dòng. Chưa ghi vào TMS.`);
  });

  const busyDisabled = busy || link === 'connecting';
  const isReady = link === 'ready';

  return (
    <Modal title="TMS Browser (VeXeRe)" onClose={onClose} wide>
      <div className="tb-panel">
        <div className="tb-status" data-state={link} role="status" aria-live="polite">
          <span className="tb-dot" aria-hidden="true" />
          <strong>{STATE_LABEL[link]}</strong>
          {version && <span className="tb-muted"> · phiên bản agent {version}</span>}
        </div>

        {failure && (
          <div className="tb-alert" role="alert">
            <div><strong>{failure.message}</strong></div>
            {failure.action && <div className="tb-muted">Cách xử lý: {failure.action}</div>}
            <div className="tb-muted">Mã lỗi: {failure.code}</div>
          </div>
        )}
        {notice && !failure && <div className="tb-notice">{notice}</div>}

        <section className="tb-section">
          <h4>1. Kết nối</h4>
          <div className="tb-row">
            <button type="button" className="btn small" onClick={checkConnection} disabled={busyDisabled}>Kiểm tra kết nối</button>
            <button type="button" className="btn small primary" onClick={connect} disabled={busyDisabled || isReady}>Kết nối</button>
            <button type="button" className="btn small" onClick={disconnect} disabled={busyDisabled || !isReady}>Ngắt kết nối</button>
          </div>
        </section>

        <section className="tb-section">
          <h4>2. Mở VeXeRe</h4>
          <div className="tb-row">
            <button type="button" className="btn small" onClick={openVexere} disabled={busyDisabled || !isReady}>Mở VeXeRe (Điều hành xe)</button>
          </div>
          <p className="tb-muted">Đăng nhập VeXeRe trực tiếp trên cửa sổ TMS Browser. Không nhập mật khẩu VeXeRe vào TMS.</p>
        </section>

        <section className="tb-section">
          <h4>3. Đọc lịch theo ngày</h4>
          <div className="tb-row">
            <label className="tb-label">Ngày
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={busyDisabled} />
            </label>
            <button type="button" className="btn small primary" onClick={readDay} disabled={busyDisabled || !isReady || !date}>Đọc lịch ngày này</button>
          </div>
          <p className="tb-muted">Có thể chọn ngày cũ. Dữ liệu chỉ được hiển thị khi VeXeRe đã chọn đúng ngày và tải xong.</p>
        </section>

        {result && (
          <section className="tb-section">
            <h4>Kết quả ngày {result.snapshot.date}</h4>
            <p className="tb-muted">Đọc lúc {new Date(result.snapshot.readAt).toLocaleString('vi-VN')} · {result.snapshot.pagesRead} trang · {result.snapshot.allRoutes ? 'Tất cả tuyến' : 'Chưa xác minh "Tất cả tuyến"'}</p>
            <div className="tb-table-wrap">
              <table className="tb-table">
                <thead>
                  <tr><th>Mã chuyến</th><th>Tuyến</th><th>Giờ</th><th>Xe</th><th>Lái xe</th><th>Trạng thái</th></tr>
                </thead>
                <tbody>
                  {result.snapshot.trips.map((t) => (
                    <tr key={t.tripCode}>
                      <td>{t.tripCode}</td><td>{t.route}</td><td>{t.departure}</td>
                      <td>{t.vehicle ?? '—'}</td><td>{t.driver ?? '—'}</td><td>{t.status ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
}
