// Khung vẽ chữ ký: vẽ bằng ngón tay (điện thoại, máy tính bảng) hoặc chuột (máy tính). Trả về ảnh PNG.
import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';

export function SignaturePad({ onSave, onClose }: { onSave: (dataUrl: string) => void; onClose: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [dirty, setDirty] = useState(false);

  // Canvas theo độ phân giải màn hình để nét vẽ sắc
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth || 480, h = c.clientHeight || 180;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const g = c.getContext('2d');
    if (g) { g.setTransform(dpr, 0, 0, dpr, 0, 0); g.lineWidth = 2.6; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#000'; }
  }, []);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = pos(e);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const g = e.currentTarget.getContext('2d');
    const p = pos(e);
    if (g) { g.beginPath(); g.moveTo(last.current.x, last.current.y); g.lineTo(p.x, p.y); g.stroke(); }
    last.current = p;
    setDirty(true);
  };
  const up = () => { drawing.current = false; last.current = null; };

  const clear = () => {
    const c = cv.current;
    if (c) c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setDirty(false);
  };

  const save = () => {
    const c = cv.current;
    if (!c || !dirty) return;
    // Ảnh nền trong suốt: ghi đè lên nền trắng để in ra không bị đen
    const out = document.createElement('canvas');
    out.width = c.width; out.height = c.height;
    const g = out.getContext('2d');
    if (!g) return;
    g.fillStyle = '#fff'; g.fillRect(0, 0, out.width, out.height);
    g.drawImage(c, 0, 0);
    onSave(out.toDataURL('image/png'));
  };

  return (
    <Modal title="Chèn chữ ký" onClose={onClose}>
      <p className="small muted">Ký bằng ngón tay (điện thoại, máy tính bảng) hoặc chuột. Ảnh chữ ký sẽ được chèn vào vị trí con trỏ trong văn bản.</p>
      <canvas ref={cv} className="sig-pad" aria-label="Khung ký tên"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} />
      <div className="actions" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
        <button type="button" className="btn small" onClick={clear}>Xóa nét ký</button>
        <button type="button" className="btn small" onClick={onClose}>Hủy</button>
        <button type="button" className="btn small primary" disabled={!dirty} onClick={save}>Chèn chữ ký</button>
      </div>
    </Modal>
  );
}
