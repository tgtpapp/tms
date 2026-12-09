// Thiết kế banner quảng bá nhà xe (giai đoạn 1): chọn kiểu mẫu, chỉnh nội dung, xem trước và tải PNG.
// Ảnh lấy từ kho banner (14 ảnh gốc + ảnh admin tải lên). Tên, logo, hotline lấy từ thông tin công ty; tuyến lấy từ danh sách tuyến.
// Chế độ tự động: mẫu, màu và ảnh đổi theo ngày (xem bannerDesign.ts). Lưu thiết kế và đặt lịch sẽ làm ở giai đoạn 2.
import { useEffect, useRef, useState } from 'react';
import { useBrand } from '../lib/brand';
import { activeSlots, BUILTIN_SLOTS, bannerSrc, pickDaily, type KhoRow } from '../lib/bannerPick';
import { autoPalette, autoTemplate, DESIGN_H, DESIGN_W, drawDesign, PALETTES, TEMPLATES, type TemplateId } from '../lib/bannerDesign';
import { errMsg, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { KHO_BUCKET, type KhoDb } from './BannerKhoPanel';
import { Infographic3DGenerator } from './Infographic3DGenerator';
import { BannerDesignLibrary } from './BannerDesignLibrary';
import { buildBannerInfoData, type BannerInfoData } from '../lib/bannerInfo';

const todayVN = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

function loadImg(src: string, cors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không tải được ảnh'));
    img.src = src;
  });
}

export function BannerDesigner({ tenantId }: { tenantId: string }) {
  const brand = useBrand();
  const toast = useToast();
  const [day, setDay] = useState(todayVN);
  useEffect(() => {
    const timer = window.setInterval(() => setDay(todayVN()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const canvas = useRef<HTMLCanvasElement>(null);

  const [auto, setAuto] = useState(true);
  const [tpl, setTpl] = useState<TemplateId>('gioi_thieu');
  const [palette, setPalette] = useState(0);
  const [slot, setSlot] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [slogan, setSlogan] = useState('');
  const [route, setRoute] = useState('');
  const [hotline, setHotline] = useState('');
  const [plate, setPlate] = useState('');
  const [routes, setRoutes] = useState<string[]>([]);
  const [pool, setPool] = useState<number[]>([...BUILTIN_SLOTS]);
  const [poolReady, setPoolReady] = useState(false);
  const [upUrls, setUpUrls] = useState<Record<number, string>>({});
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [photoSlot, setPhotoSlot] = useState<number | null>(null);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [note, setNote] = useState('');
  const [infoData, setInfoData] = useState<BannerInfoData | undefined>(undefined);

  // Dữ liệu từ app: danh sách tuyến đang chạy và kho ảnh (ảnh tải lên có URL ký)
  useEffect(() => {
    if (!tenantId) return;
    let alive = true;
    (async () => {
      try {
        const [r, k] = await Promise.all([
          supabase.from('routes').select('name').eq('is_active', true).order('name'),
          supabase.from('banner_kho').select('slot, storage_path, is_active, removed').eq('tenant_id', tenantId),
        ]);
        if (!alive) return;
        setRoutes(((r.data ?? []) as { name: string }[]).map((x) => x.name));
        const rows = (k.data ?? []) as KhoDb[];
        const upActive = rows.filter((x) => x.storage_path && !x.removed && x.is_active).map((x) => x.slot);
        setPool(activeSlots(rows as KhoRow[], upActive));
        setPoolReady(true);
        const up = rows.filter((x) => x.storage_path && !x.removed && x.is_active);
        if (up.length) {
          const sg = await supabase.storage.from(KHO_BUCKET).createSignedUrls(up.map((x) => x.storage_path!), 3600);
          const m: Record<number, string> = {};
          for (const x of sg.data ?? []) {
            const row = up.find((y) => y.storage_path === x.path);
            if (row && x.signedUrl) m[row.slot] = x.signedUrl;
          }
          if (alive) setUpUrls(m);
        }
      } catch (e) {
        if (alive) { setNote(errMsg(e)); setPoolReady(true); }
      }
    })();
    return () => { alive = false; };
  }, [tenantId]);

  // Tổng hợp dữ liệu infographic từ đội xe, tuyến và lịch chạy đang có hiệu lực.
  useEffect(() => {
    if (!tenantId) return;
    let alive = true;
    (async () => {
      try {
        const today = day;
        const [v, r, sc] = await Promise.all([
          supabase.from('vehicles').select('vehicle_types(name, reg_seats)').eq('is_active', true).is('retired_on', null),
          supabase.from('routes').select('code, name, distance_km').eq('is_active', true).order('name'),
          supabase.from('schedules').select('direction, depart_time, days_of_week, valid_from, valid_to, routes(code)').eq('is_active', true),
        ]);
        if (!alive) return;
        if (v.error || r.error || sc.error) throw v.error ?? r.error ?? sc.error;
        const next = buildBannerInfoData(
          (v.data ?? []) as Parameters<typeof buildBannerInfoData>[0],
          (r.data ?? []) as Parameters<typeof buildBannerInfoData>[1],
          (sc.data ?? []) as Parameters<typeof buildBannerInfoData>[2],
          today,
        );
        setInfoData(next);
      } catch {
        if (alive) setInfoData(undefined);
      }
    })();
    return () => { alive = false; };
  }, [tenantId, day]);

  // Tên, hotline của công ty: điền sẵn khi chưa nhập (không tự ghi đè nội dung đã sửa)
  useEffect(() => {
    if (!brand) return;
    setTitle((t) => t || brand.name);
    setHotline((h) => h || brand.hotline || brand.phone);
  }, [brand]);
  useEffect(() => {
    setRoute((r) => r || routes[0] || '');
  }, [routes]);

  // Logo công ty
  useEffect(() => {
    if (!brand?.logo) { setLogo(null); return; }
    let alive = true;
    loadImg(brand.logo, false).then((i) => { if (alive) setLogo(i); }).catch(() => { if (alive) setLogo(null); });
    return () => { alive = false; };
  }, [brand?.logo]);

  // Giá trị đang dùng (tự động hoặc chọn tay)
  const eff = {
    tpl: auto ? autoTemplate(day) : tpl,
    palette: auto ? autoPalette(day) : palette,
    slot: auto ? (pool.length ? pickDaily(day, 1, pool)[0] : null) : slot,
  };

  // Thiết kế đã lưu có thể trỏ tới ảnh tải lên đã bị gỡ hoặc tắt. Chỉ kiểm tra sau khi kho tải xong.
  useEffect(() => {
    if (!poolReady || auto || slot == null || pool.includes(slot)) return;
    setSlot(null);
    setNote('Ảnh nền của thiết kế đã lưu không còn trong kho hoặc đã bị tắt. Đã chuyển sang nền mặc định; hãy chọn ảnh khác nếu cần.');
  }, [poolReady, auto, slot, pool]);

  // Ảnh nền của kiểu đang dùng
  useEffect(() => {
    if (eff.slot == null) { setPhoto(null); setPhotoSlot(null); return; }
    const src = eff.slot <= BUILTIN_SLOTS.length ? bannerSrc(eff.slot) : upUrls[eff.slot];
    if (!src) { setPhoto(null); setPhotoSlot(null); return; }
    let alive = true;
    setPhoto(null);
    setPhotoSlot(null);
    loadImg(src, eff.slot > BUILTIN_SLOTS.length)
      .then((i) => { if (alive) { setPhoto(i); setPhotoSlot(eff.slot); setNote(''); } })
      .catch(() => { if (alive) { setPhoto(null); setPhotoSlot(null); setNote('Không tải được ảnh nền, banner đang vẽ không có ảnh.'); } });
    return () => { alive = false; };
  }, [eff.slot, upUrls]);

  // Vẽ lại khi nội dung đổi
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = DESIGN_W;
    c.height = DESIGN_H;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    let alive = true;
    (async () => {
      try { await document.fonts?.load('800 40px "Be Vietnam Pro"'); } catch { /* dùng phông dự phòng */ }
      if (!alive) return;
      drawDesign(ctx, {
        template: eff.tpl, palette: eff.palette, day, brand: brand?.name ?? '', title, slogan, route, hotline, plate,
        photo, logo,
      });
    })();
    return () => { alive = false; };
  }, [eff.tpl, eff.palette, day, brand?.name, title, slogan, route, hotline, plate, photo, logo]);

  function tryAnotherDesign() {
    const choices = TEMPLATES.filter((t) => t.id !== eff.tpl);
    const next = choices[Math.floor(Math.random() * choices.length)];
    setAuto(false);
    setTpl(next.id);
    setPalette((eff.palette + 1 + Math.floor(Math.random() * (PALETTES.length - 1))) % PALETTES.length);
    if (pool.length) {
      const candidates = pool.filter((x) => x !== eff.slot);
      setSlot(candidates[Math.floor(Math.random() * candidates.length)] ?? pool[0] ?? null);
    }
  }

  function download() {
    const c = canvas.current;
    if (!c) return;
    c.toBlob((b) => {
      if (!b) { toast('error', 'Không xuất được ảnh'); return; }
      const url = URL.createObjectURL(b);
      const a = document.createElement('a');
      a.href = url;
      a.download = `banner-${eff.tpl}-${day}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  }

  async function getDesignSnapshot() {
    if (eff.slot != null && (!photo || photoSlot !== eff.slot)) return null;
    // Vẽ lại trên canvas riêng để không chụp nhầm khung preview cũ khi người dùng vừa sửa nội dung.
    try { await document.fonts?.load('800 40px "Be Vietnam Pro"'); } catch { /* dùng phông dự phòng */ }
    const snapshot = document.createElement('canvas');
    snapshot.width = DESIGN_W;
    snapshot.height = DESIGN_H;
    const ctx = snapshot.getContext('2d');
    if (!ctx) return null;
    drawDesign(ctx, {
      template: eff.tpl, palette: eff.palette, day, brand: brand?.name ?? '', title, slogan, route, hotline, plate,
      photo, logo,
    });
    const png = await new Promise<Blob | null>((resolve) => snapshot.toBlob(resolve, 'image/png'));
    if (!png) return null;
    return {
      title: title || brand?.name || 'Banner nhà xe',
      template: eff.tpl,
      palette: eff.palette,
      png,
      design: { auto, tpl: eff.tpl, palette: eff.palette, slot: eff.slot, title, slogan, route, hotline, plate },
    };
  }

  function loadSavedDesign(value: Record<string, unknown>) {
    const saved = value as { tpl?: TemplateId; palette?: number; slot?: number | null; title?: string; slogan?: string; route?: string; hotline?: string; plate?: string };
    setAuto(false);
    if (saved.tpl && TEMPLATES.some((t) => t.id === saved.tpl)) setTpl(saved.tpl);
    if (typeof saved.palette === 'number' && saved.palette >= 0 && saved.palette < PALETTES.length) setPalette(saved.palette);
    setSlot(typeof saved.slot === 'number' ? saved.slot : null);
    if (typeof saved.title === 'string') setTitle(saved.title);
    if (typeof saved.slogan === 'string') setSlogan(saved.slogan);
    if (typeof saved.route === 'string') setRoute(saved.route);
    if (typeof saved.hotline === 'string') setHotline(saved.hotline);
    if (typeof saved.plate === 'string') setPlate(saved.plate);
    toast('ok', 'Đã mở thiết kế. Bạn có thể chỉnh sửa tiếp.');
  }

  const tplName = TEMPLATES.find((t) => t.id === eff.tpl)?.name ?? '';

  return (
    <section className="gt-card bd">
      <div className="bd-form">
        <h3>Thiết kế banner</h3>
        <label className="bd-check">
          <input type="checkbox" checked={auto} onChange={(e) => {
              const v = e.target.checked;
              if (!v) { setTpl(eff.tpl); setPalette(eff.palette); setSlot(eff.slot); }
              setAuto(v);
            }} />
          Tự động theo ngày (mẫu, màu và ảnh thay đổi theo ngày)
        </label>
        <div className="bd-quick-actions">
          <button type="button" className="btn small" onClick={tryAnotherDesign}>✦ Thử một thiết kế khác</button>
          <span className="muted small">Mẫu đang chọn: {tplName}</span>
        </div>

        <div className="bd-label">Kiểu mẫu{auto ? ` (hôm nay: ${tplName})` : ''}</div>
        <div className="bd-tpls">
          {TEMPLATES.map((t, index) => (
            <button key={t.id} type="button" disabled={auto} title={t.description}
              className={`bd-tpl${eff.tpl === t.id ? ' on' : ''}`} onClick={() => setTpl(t.id)}
              aria-pressed={eff.tpl === t.id}>
              <span className="bd-tpl-top"><span className="bd-tpl-index">{String(index + 1).padStart(2, '0')}</span><span className="bd-tpl-name">{t.name}</span>{eff.tpl === t.id ? <span className="bd-tpl-selected">Đang chọn</span> : null}</span>
              <span className="bd-tpl-desc">{t.description}</span>
            </button>
          ))}
        </div>

        <div className="bd-label">Bảng màu</div>
        <div className="bd-pal">
          {PALETTES.map((p, i) => (
            <button key={p.name} type="button" disabled={auto} title={p.name}
              className={`bd-sw${eff.palette === i ? ' on' : ''}`} style={{ background: p.bg }}
              onClick={() => setPalette(i)} aria-label={p.name} />
          ))}
        </div>

        <div className="bd-label">Ảnh xe</div>
        <select value={eff.slot ?? ''} disabled={auto} onChange={(e) => setSlot(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Tự chọn theo kho</option>
          {pool.map((s) => <option key={s} value={s}>Ảnh {s}{s > BUILTIN_SLOTS.length ? ' (tải lên)' : ''}</option>)}
        </select>

        <label className="bd-field">Tiêu đề
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="bd-field">Khẩu hiệu / nội dung (mỗi dòng một ý ở kiểu Dịch vụ)
          <textarea rows={3} value={slogan} onChange={(e) => setSlogan(e.target.value)} />
        </label>
        <label className="bd-field">Tuyến
          <input list="bd-routes" value={route} onChange={(e) => setRoute(e.target.value)} />
          <datalist id="bd-routes">{routes.map((r) => <option key={r} value={r} />)}</datalist>
        </label>
        <label className="bd-field">Hotline
          <input value={hotline} onChange={(e) => setHotline(e.target.value)} />
        </label>
        <label className="bd-field">Biển số (tùy chọn)
          <input value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="vd: 60H-126.63" />
        </label>

        {note ? <p className="muted small">{note}</p> : null}
        <div className="actions">
          <button type="button" className="btn primary" onClick={download}>Tải banner PNG</button>
        </div>
      </div>
      <div className="bd-preview">
        <canvas ref={canvas} className="bd-canvas" aria-label="Xem trước banner" />
        <BannerDesignLibrary tenantId={tenantId} getSnapshot={getDesignSnapshot} onLoad={loadSavedDesign} />
        <p className="muted small">Kích thước {DESIGN_W}×{DESIGN_H}. Xem trước cập nhật ngay khi sửa.</p>
      </div>
      <h3 className="bd-sub">Infographic nhà xe (3D)</h3>
      <Infographic3DGenerator data={infoData} brand={brand} />
    </section>
  );
}
