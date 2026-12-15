// Trợ lý AI Đa phương thức (giọng nói + camera + chia sẻ màn hình) — thanh điều khiển nổi cạnh dưới.
// Thu gọn thành bong bóng tròn kéo được;5 trạng thái: Đang kết nối / Đang nghe / Đang quan sát /
// Đang tra cứu dữ liệu / Đang nói. Mọi thao tác ghi dữ liệu hiện thẻ Xác nhận/Hủy trước khi lưu.
// Nạp lazy (không ảnh hưởng tốc độ tải trang); không đổi layout gốc (nổi cố định, không tham gia luồng).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useGeminiLive, type LiveStatus } from '../hooks/useGeminiLive';
import { useMediaVision } from '../hooks/useMediaVision';

type Display = 'off' | LiveStatus;

const STATUS_LABEL: Record<Display, string> = {
  off: 'Sẵn sàng',
  connecting: 'Đang kết nối',
  listening: 'Đang nghe',
  observing: 'Đang quan sát',
  working: 'Đang tra cứu dữ liệu',
  speaking: 'Đang nói',
};

const BUBBLE_KEY = 'tms.gla.bubble';

export function GeminiLiveAssistant({ screenLabel, tenantId }: { screenKey: string; screenLabel: string; tenantName: string; tenantId: string }) {
  // panelOpen = ý người dùng: chỉ đóng khi người bấm "Thu gọn"/"Kết thúc" —
  // phiên lỗi không được tự sập panel, kẻo lỗi hiện chưa kịp đọc đã mất nút bấm.
  const [panelOpen, setPanelOpen] = useState(false);
  const [showTranscript, setShowTranscript] = useState(true);
  const [bubblePos, setBubblePos] = useState<{ x: number; y: number } | null>(null);
  const live = useGeminiLive({ screenLabel, day: new Date().toLocaleDateString('vi-VN'), tenantId });
  const vision = useMediaVision(live.sendVideoFrame);
  const transcriptRef = useRef<HTMLDivElement | null>(null);

  // Báo đổi màn hình để AI cập nhật ngữ cảnh (không sinh lời).
  const firstScreenRef = useRef(screenLabel);
  useEffect(() => {
    if (live.status === 'off' || live.status === 'connecting') return;
    if (firstScreenRef.current !== screenLabel) {
      firstScreenRef.current = screenLabel;
      live.notifyScreen(screenLabel);
    }
  }, [screenLabel, live]);

  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [live.transcript]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(BUBBLE_KEY);
      if (raw) setBubblePos(JSON.parse(raw) as { x: number; y: number });
    } catch { /* bỏ qua */ }
  }, []);

  const display: Display = live.status === 'off' ? 'off'
    : live.status === 'connecting' ? 'connecting'
    : live.status === 'working' ? 'working'
    : live.status === 'speaking' ? 'speaking'
    : vision.mode !== 'off' ? 'observing'
    : 'listening';

  // Kéo bong bóng (pointer events: chuột + cảm ứng).
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  const onBubbleDown = useCallback((e: React.PointerEvent) => {
    const rect = (e.target as HTMLElement).getBoundingClientRect();
    dragRef.current = { x: e.clientX, y: e.clientY, ox: rect.left, oy: rect.top, moved: false };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }, []);
  const onBubbleMove = useCallback((e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
    const x = Math.max(8, Math.min(window.innerWidth - 64, d.ox + dx));
    const y = Math.max(8, Math.min(window.innerHeight - 64, d.oy + dy));
    setBubblePos({ x, y });
  }, []);
  const onBubbleUp = useCallback((e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    try { (e.target as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* bỏ qua */ }
    if (!d?.moved) {
      // Chưa mở phiên: bấm bubble = mở bảng điều khiển + bắt đầu nói chuyện;
      // đang trong phiên (đã thu gọn): bấm để mở lại bảng. KHÔNG tự đóng khi chưa chọn xong.
      setPanelOpen(true);
      if (live.status === 'off') void live.start();
      return;
    }
    try { localStorage.setItem(BUBBLE_KEY, JSON.stringify(bubblePos)); } catch { /* bỏ qua */ }
  }, [bubblePos, live]);

  const visionOn = vision.mode !== 'off';

  // Tự ẩn nút mở trợ lý khi màn hình đang có thanh thao tác dính đáy (.pick-bar, .dt-foot, .lenh-bar):
  // các thanh này có nút ở góc phải-dưới — bubble nổi vào đúng chỗ đó sẽ che bấm (e2e từng dính "Tiếp tục").
  const [barVisible, setBarVisible] = useState(false);
  useEffect(() => {
    const sel = '.pick-bar, .dt-foot, .lenh-bar';
    const check = () => setBarVisible(!!document.querySelector(sel));
    check();
    const id = window.setInterval(check, 1000);
    return () => window.clearInterval(id);
  }, []);

  const btn = (label: string, icon: string, onClick: () => void, on = false, danger = false) => (
    <button
      type="button"
      className={`gla-btn${on ? ' on' : ''}${danger ? ' danger' : ''}`}
      aria-label={label}
      title={label}
      onClick={onClick}
    >{icon}</button>
  );

  // Chưa mở bảng: chỉ hiện bubble nhỏ (không che bảng điều hành / thanh tab dưới đáy);
  // bảng đầy đủ hiện khi người dùng bấm bubble — kể cả khi phiên đang lỗi để họ đọc lỗi và chọn chức năng.
  if (!panelOpen) {
    if (live.status === 'off' && barVisible) return null;   // nhường chỗ cho thanh thao tác dính đáy
    return (
      <button
        type="button"
        className={`gla-bubble gla-${display}`}
        style={bubblePos ? { left: bubblePos.x, top: bubblePos.y } : undefined}
        aria-label="Mở Trợ lý AI"
        title="Trợ lý AI — bấm để bắt đầu, kéo để di chuyển"
        onPointerDown={onBubbleDown}
        onPointerMove={onBubbleMove}
        onPointerUp={onBubbleUp}
      >
        <span className="gla-bubble-dot" aria-hidden="true" />
      </button>
    );
  }

  return (
    <div className="gla-wrap" role="region" aria-label="Trợ lý AI Đa phương thức">
      {visionOn && (
        <div className="gla-preview">
          <video ref={vision.videoRef} className="gla-video" playsInline muted aria-label="Xem trước camera / màn hình chia sẻ" />
          {vision.mode === 'camera' && btn('Đổi camera trước / sau', '⟲', () => void vision.flipCamera())}
        </div>
      )}

      {live.pendingAction && (
        <div className="gla-card" role="alertdialog" aria-label="Xác nhận thao tác">
          <b>{live.pendingAction.summary.title}</b>
          <ul>{live.pendingAction.summary.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          <div className="gla-card-acts">
            <button type="button" className="btn small primary" onClick={() => void live.confirmPending()}>Xác nhận</button>
            <button type="button" className="btn small link" onClick={live.cancelPending}>Hủy</button>
          </div>
        </div>
      )}

      {showTranscript && live.transcript.length > 0 && (
        <div className="gla-transcript" ref={transcriptRef} aria-live="polite" aria-label="Phụ đề trực tiếp">
          {live.transcript.slice(-40).map((t, i) => (
            <p key={i} className={t.role === 'user' ? 'gla-line user' : 'gla-line'}>
              <b>{t.role === 'user' ? 'Bạn' : 'Trợ lý'}:</b> {t.text}
            </p>
          ))}
        </div>
      )}

      {(live.error || vision.error) && (
        <div className="gla-error" role="alert">
          {live.error ?? vision.error}
          <button type="button" className="btn small link" onClick={() => { live.clearError(); vision.stop(); }}>Đóng</button>
        </div>
      )}

      <div className={`gla-pill gla-${display}`}>
        <div className="gla-status">
          <span className="gla-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>
          <span className="gla-status-text">{STATUS_LABEL[display]}</span>
        </div>
        <div className="gla-acts">
          {live.status === 'off'
            ? btn('Bắt đầu nói chuyện', '▶', () => void live.start())
            : btn(live.muted ? 'Bật mic' : 'Tắt mic', live.muted ? '🔇' : '🎤', live.toggleMute, !live.muted)}
          {btn(visionOn && vision.mode === 'camera' ? 'Tắt camera' : 'Bật camera', '📷', () => (visionOn && vision.mode === 'camera' ? vision.stop() : void vision.startCamera()), visionOn && vision.mode === 'camera')}
          {btn(visionOn && vision.mode === 'screen' ? 'Dừng chia sẻ màn hình' : 'Chia sẻ màn hình', '🖥', () => (visionOn && vision.mode === 'screen' ? vision.stop() : void vision.startScreen()), visionOn && vision.mode === 'screen')}
          {btn(showTranscript ? 'Ẩn phụ đề' : 'Bật phụ đề trực tiếp', 'CC', () => setShowTranscript((s) => !s), showTranscript)}
          {btn('Thu gọn thành bong bóng', '—', () => setPanelOpen(false))}
          {btn(live.status === 'off' ? 'Đóng bảng điều khiển' : 'Kết thúc cuộc gọi', '✕', () => {
            void (async () => {
              await live.end();
              vision.stop();
              setPanelOpen(false);
            })();
          }, false, true)}
        </div>
      </div>
    </div>
  );
}
