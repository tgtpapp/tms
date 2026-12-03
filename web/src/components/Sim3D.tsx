// Mô phỏng 3D khoang xe (Bán vé → thẻ "Mô phỏng 3D"). Chỉ để xem, không bán và không đổi vé.
// Dựng bằng CSS 3D (không tải thư viện nặng), vẽ theo sơ đồ ghế của loại xe (deck / row_no / col_no).
// Kéo để xoay; cuộn chuột, chụm hai ngón hoặc bấm + / − để phóng to, thu nhỏ; bấm ghế để xem thông tin nhanh.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from 'react';

export interface Sim3DSeat {
  label: string; name: string; deck: number; row_no: number; col_no: number;
  kind: 'ghe' | 'giuong' | 'tai_xe' | 'cua'; is_sellable: boolean; is_priority: boolean;
}
export interface Sim3DTrip { id: string; time: string; sold: number; total: number; current: boolean }
export interface Sim3DProps {
  title: string; decks: number; rows: number; cols: number; seats: Sim3DSeat[];
  statusOf: (label: string) => string;
  infoOf: (label: string) => { title: string; lines: string[] };
  trips: Sim3DTrip[]; onPickTrip: (id: string) => void; onBack: () => void; backLabel: string;
}

const CW = 58, CL = 70;                 // kích thước một ô ghế trên mặt bằng (px)
const DECK_H = 110, SEAT_H = 30, DRV_H = 40;
const FRONT = 30, BACK = 30;            // lề trước / sau trong thân xe
const RX = -58, RY = 180;          // góc nhìn mặc định: nhìn từ trên, đầu xe hướng về phía người xem
const FIT_PX = 290;                 // chiều cao (px) mà thân xe chiếm ở góc nhìn mặc định
const ZOOM_MIN = 0.3, ZOOM_MAX = 1.3;

// Màu mặt trên theo trạng thái (trùng với chấm chú thích .seat-dot trong Sell)
const TOP: Record<string, string> = {
  free: '#ffffff', mine: '#fde68a', held: '#e2e8f0', dat: '#fecaca', coc: '#ddd6fe',
  da_tt: '#bbf7d0', boarded: '#16a34a', cho_gui: '#fef3c7', off: '#d1d5db',
};
const LEGEND: [string, string][] = [
  ['free', 'trống'], ['mine', 'đang chọn'], ['held', 'quầy khác giữ'], ['dat', 'đặt chưa trả'],
  ['coc', 'đã cọc'], ['da_tt', 'đã thanh toán'], ['boarded', 'đã lên xe'], ['cho_gui', 'chờ gửi'],
];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
function shade(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${[16, 8, 0].map((sh) => Math.round(((n >> sh) & 255) * k)).join(',')})`;
}

interface View { rx: number; ry: number; s: number }

/** Tỉ lệ phóng mặc định để thân xe vừa khung hình, theo số hàng ghế và số tầng */
function fitScale(rows: number, decks: number) {
  const busL = rows * CL + FRONT + BACK, wallH = decks * DECK_H + 24;
  const rad = (Math.abs(RX) * Math.PI) / 180;
  const h = busL * Math.sin(rad) + wallH * Math.cos(rad);
  return clamp(FIT_PX / Math.max(h, 1), ZOOM_MIN, 0.9);
}
const defaultView = (p: Pick<Sim3DProps, 'rows' | 'decks'>): View => ({ rx: RX, ry: RY, s: fitScale(p.rows, p.decks) });
function applyView(el: HTMLDivElement | null, v: View) {
  if (el) el.style.transform = `rotateX(${v.rx}deg) rotateY(${v.ry}deg) scale(${v.s})`;
}

/** Một mặt phẳng: tâm đặt tại (x, y, z) rồi xoay quanh tâm */
interface PanelProps {
  w: number; h: number; x?: number; y?: number; z?: number; rx?: number; ry?: number;
  cls?: string; bg?: string; ink?: string; op?: number; sel?: boolean; onPick?: () => void; children?: ReactNode;
}
function Panel({ w, h, x = 0, y = 0, z = 0, rx = 0, ry = 0, cls = '', bg, ink, op, sel, onPick, children }: PanelProps) {
  const style: CSSProperties = {
    width: w, height: h, marginLeft: -w / 2, marginTop: -h / 2,
    transform: `translate3d(${x}px, ${y}px, ${z}px) rotateX(${rx}deg) rotateY(${ry}deg)`,
    background: bg, color: ink, opacity: op,
  };
  return (
    <div className={`s3-p ${cls}${onPick ? ' hit' : ''}${sel ? ' sel' : ''}`} style={style}
         role={onPick ? 'button' : undefined} tabIndex={onPick ? 0 : undefined}
         onClick={onPick} onKeyDown={onPick ? (e) => { if (e.key === 'Enter' || e.key === ' ') onPick(); } : undefined}>
      {children}
    </div>
  );
}

/** Hộp khối: mặt trên có chữ, ba mặt bên tối hơn để nhìn ra chiều sâu */
interface BoxProps {
  x: number; z: number; base: number; w: number; d: number; h: number; c: string;
  ink?: string; text?: string; cls?: string; op?: number; sel?: boolean; onPick?: () => void;
}
function Box(b: BoxProps) {
  const cy = b.base + b.h / 2;
  const side = shade(b.c, 0.8);
  return (
    <div className="s3-grp" style={{ transform: `translate3d(${b.x}px, ${-cy}px, ${b.z}px)` }}>
      <Panel w={b.w} h={b.d} y={-b.h / 2} rx={90} bg={b.c} ink={b.ink} cls={b.cls} op={b.op} sel={b.sel} onPick={b.onPick}>{b.text}</Panel>
      <Panel w={b.w} h={b.h} z={b.d / 2} bg={side} cls={b.cls} op={b.op} onPick={b.onPick} />
      <Panel w={b.d} h={b.h} x={b.w / 2} ry={90} bg={side} cls={b.cls} op={b.op} onPick={b.onPick} />
      <Panel w={b.d} h={b.h} x={-b.w / 2} ry={-90} bg={side} cls={b.cls} op={b.op} onPick={b.onPick} />
    </div>
  );
}

export function Sim3D(p: Sim3DProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<HTMLDivElement | null>(null);
  const view = useRef<View>(defaultView(p));
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const moved = useRef(false);
  const [sel, setSel] = useState<string | null>(null);

  // Cuộn chuột để phóng to / thu nhỏ (cần passive: false để chặn cuộn trang)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      view.current.s = clamp(view.current.s * (e.deltaY < 0 ? 1.08 : 1 / 1.08), ZOOM_MIN, ZOOM_MAX);
      applyView(sceneRef.current, view.current);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const dist = () => { const [a, b] = [...pts.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const down = (e: RPointerEvent) => {
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
    if (pts.current.size === 2) pinch.current = dist();
  };
  const move = (e: RPointerEvent) => {
    const prev = pts.current.get(e.pointerId);
    if (!prev) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = view.current;
    if (pts.current.size >= 2) {                       // chụm hai ngón: phóng to / thu nhỏ
      const d = dist();
      if (pinch.current > 0) v.s = clamp(v.s * (d / pinch.current), ZOOM_MIN, ZOOM_MAX);
      pinch.current = d;
      moved.current = true;
    } else {                                           // kéo một ngón: xoay
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved.current = true;
      v.ry += dx * 0.45;
      v.rx = clamp(v.rx + dy * 0.3, -85, -15);
    }
    applyView(sceneRef.current, v);
  };
  const up = (e: RPointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size < 2) pinch.current = 0;
  };
  const zoom = (f: number) => {
    view.current.s = clamp(view.current.s * f, ZOOM_MIN, ZOOM_MAX);
    applyView(sceneRef.current, view.current);
  };
  const reset = () => {
    view.current = defaultView(p);
    applyView(sceneRef.current, view.current);
  };

  const busW = p.cols * CW + 40;
  const busL = p.rows * CL + FRONT + BACK;
  const wallH = p.decks * DECK_H + 24;
  const xOf = (c: number) => (c - (p.cols + 1) / 2) * CW;
  const zOf = (r: number) => -busL / 2 + FRONT + (r - 0.5) * CL;

  const seatBoxes = p.seats.filter((s) => s.deck >= 1 && s.deck <= p.decks && s.row_no >= 1 && s.row_no <= p.rows && s.col_no >= 1 && s.col_no <= p.cols);

  return (
    <div className="s3">
      <div className="s3-top">
        <h3>{p.title}</h3>
        <button type="button" className="btn small" onClick={p.onBack}>← {p.backLabel}</button>
      </div>

      <div className="s3-stage" ref={stageRef} role="img" aria-label="Mô phỏng khoang xe 3D"
           onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}>
        <div className="s3-scene" ref={sceneRef} style={{ transform: `rotateX(${view.current.rx}deg) rotateY(${view.current.ry}deg) scale(${view.current.s})` }}>
          {Array.from({ length: p.decks }, (_, i) => i + 1).map((d) => (
            <Box key={`f${d}`} x={0} z={0} base={(d - 1) * DECK_H - 3} w={busW} d={busL} h={3}
                 c={d === 1 ? '#e2e8f0' : '#cbd5e1'} op={d === 1 ? 1 : 0.5} />
          ))}
          <Panel w={busL} h={wallH} x={busW / 2} y={-wallH / 2} ry={90} cls="wall" />
          <Panel w={busL} h={wallH} x={-busW / 2} y={-wallH / 2} ry={-90} cls="wall" />
          <Panel w={busW} h={wallH} z={busL / 2} y={-wallH / 2} cls="wall" />
          <Panel w={busW} h={wallH} z={-busL / 2} y={-wallH / 2} cls="glass" />
          <Box x={0} z={-busL / 2 - 22} base={0} w={busW * 0.7} d={44} h={34} c="#94a3b8" ink="#0f172a" text="ĐẦU XE" />

          {seatBoxes.map((s) => {
            const base = (s.deck - 1) * DECK_H;
            const x = xOf(s.col_no), z = zOf(s.row_no);
            if (s.kind === 'tai_xe') {
              return <Box key={`${s.deck}-${s.label}`} x={x} z={z} base={base} w={CW * 0.8} d={CL * 0.8} h={DRV_H} c="#1f2937" ink="#ffffff" text="TÀI XẾ" />;
            }
            if (s.kind === 'cua') {
              return <Box key={`${s.deck}-${s.label}`} x={x} z={z} base={base} w={CW * 0.8} d={CL * 0.6} h={10} c="#f59e0b" ink="#0f172a" text="CỬA" />;
            }
            const text = `${s.is_priority ? '★ ' : ''}${s.name}`;
            if (!s.is_sellable) {
              return <Box key={`${s.deck}-${s.label}`} x={x} z={z} base={base} w={CW * 0.8} d={CL * 0.72} h={SEAT_H} c={TOP.off} ink="#6b7280" text={text} />;
            }
            const cls = p.statusOf(s.label);
            return (
              <Box key={`${s.deck}-${s.label}`} x={x} z={z} base={base} w={CW * 0.8} d={CL * 0.72} h={SEAT_H}
                   c={TOP[cls] ?? TOP.free} ink={cls === 'boarded' ? '#ffffff' : '#0f172a'} text={text}
                   cls={`seat ${cls}`} sel={sel === s.label} onPick={() => { if (!moved.current) setSel(s.label); }} />
            );
          })}
        </div>
      </div>

      <div className="s3-ctl">
        <button type="button" className="btn small" aria-label="Thu nhỏ" onClick={() => zoom(1 / 1.2)}>−</button>
        <button type="button" className="btn small" aria-label="Phóng to" onClick={() => zoom(1.2)}>+</button>
        <button type="button" className="btn small" onClick={reset}>Đặt lại góc nhìn</button>
        <span className="s3-hint muted small">Kéo để xoay · cuộn hoặc chụm để phóng to · bấm ghế để xem thông tin</span>
      </div>

      {sel && (() => {
        const info = p.infoOf(sel);
        return (
          <div className="s3-info" role="status">
            <div className="s3-info-h"><b>{info.title}</b><button type="button" className="btn small link" onClick={() => setSel(null)}>Đóng</button></div>
            {info.lines.map((l) => <span key={l}>{l}</span>)}
          </div>
        );
      })()}

      <p className="muted small s3-legend">
        {LEGEND.map(([k, t]) => <span key={k}><span className={`seat-dot ${k}`} /> {t} </span>)}
        {p.decks > 1 && <span> · Tầng dưới / Tầng trên</span>}
      </p>

      {p.trips.length > 0 && (
        <div className="s3-trips" aria-label="Chuyến cùng tuyến trong ngày">
          {p.trips.map((t) => (
            <button key={t.id} type="button" className={`s3-trip${t.current ? ' on' : ''}`} aria-pressed={t.current}
                    onClick={() => p.onPickTrip(t.id)}>
              {t.time} <span className="muted small">{t.sold}/{t.total}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
