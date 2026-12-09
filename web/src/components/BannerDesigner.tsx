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
import { Infographic3DGenerator, type InfographicData } from './Infographic3DGenerator';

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
  const [upUrls, setUpUrls] = useState<Record<number, string>>({});
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [note, setNote] = useState('');
  const [infoData, setInfoData] = useState<InfographicData | undefined>(undefined);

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
        if (alive) setNote(errMsg(e));
      }
    })();
    return () => { alive = false; };
  }, [tenantId]);

  // Số liệu infographic: số xe theo loại, cự ly, số chuyến và giờ chạy hôm nay (giờ VN) từ app
  useEffect(() => {
    if (!tenantId) return;
    let alive = true;
    (async () => {
      try {
        const today = todayVN();
        // getUTCDay của 12:00 giờ VN cho đúng ngày VN; đổi sang ISO: T2=1 … CN=7
        const dow = new Date(`${today}T12:00:00+07:00`).getUTCDay();
        const isoDow = dow === 0 ? 7 : dow;
        const [v, r, sc] = await Promise.all([
          supabase.from('vehicles').select('vehicle_types(name, reg_seats)').eq('is_active', true).is('retired_on', null),
          supabase.from('routes').select('code, distance_km').in('code', ['BHVT', 'HNVT']).eq('is_active', true),
          supabase.from('schedules').select('direction, depart_time, days_of_week, valid_from, valid_to, routes(code)').eq('is_active', true),
        ]);
        if (!alive) return;
        const next: InfographicData = {};
        for (const row of (v.data ?? []) as { vehicle_types: { name: string; reg_seats: number } | { name: string; reg_seats: number }[] | null }[]) {
          const vt = Array.isArray(row.vehicle_types) ? row.vehicle_types[0] : row.vehicle_types;
          if (!vt) continue;
          if (vt.name.toLowerCase().includes('tải')) next.xeTai = (next.xeTai ?? 0) + 1;
          else if (vt.reg_seats === 16) next.xe16 = (next.xe16 ?? 0) + 1;
          else if (vt.reg_seats === 29) next.xe29 = (next.xe29 ?? 0) + 1;
        }
        const km: Record<string, number> = {};
        for (const x of (r.data ?? []) as { code: string; distance_km: number | null }[]) {
          if (x.distance_km != null) km[x.code] = Number(x.distance_km);
        }
        next.bhKm = km.BHVT;
        next.hnKm = km.HNVT;
        type Sch = { direction: 'di' | 've'; depart_time: string; days_of_week: number[]; valid_from: string; valid_to: string | null; routes: { code: string } | { code: string }[] | null };
        const byRoute: Record<string, { di: string[]; ve: string[] }> = { BHVT: { di: [], ve: [] }, HNVT: { di: [], ve: [] } };
        for (const s of (sc.data ?? []) as Sch[]) {
          const rt = Array.isArray(s.routes) ? s.routes[0] : s.routes;
          if (!rt || !byRoute[rt.code]) continue;
          if (s.valid_from > today || (s.valid_to && s.valid_to < today) || !s.days_of_week.includes(isoDow)) continue;
          byRoute[rt.code][s.direction].push(s.depart_time.slice(0, 5));
        }
        const span = (xs: string[]) => (xs.length ? `${[...xs].sort()[0]} – ${[...xs].sort().at(-1)}` : undefined);
        next.bhDi = byRoute.BHVT.di.length;
        next.bhVe = byRoute.BHVT.ve.length;
        next.hnDi = byRoute.HNVT.di.length;
        next.hnVe = byRoute.HNVT.ve.length;
        next.bhGio = span([...byRoute.BHVT.di, ...byRoute.BHVT.ve]);
        next.hnGio = span([...byRoute.HNVT.di, ...byRoute.HNVT.ve]);
        setInfoData(next);
      } catch {
        if (alive) setInfoData(undefined);
      }
    })();
    return () => { alive = false; };
  }, [tenantId]);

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

  // Ảnh nền của kiểu đang dùng
  useEffect(() => {
    if (eff.slot == null) { setPhoto(null); return; }
    const src = eff.slot <= BUILTIN_SLOTS.length ? bannerSrc(eff.slot) : upUrls[eff.slot];
    if (!src) { setPhoto(null); return; }
    let alive = true;
    loadImg(src, eff.slot > BUILTIN_SLOTS.length)
      .then((i) => { if (alive) { setPhoto(i); setNote(''); } })
      .catch(() => { if (alive) { setPhoto(null); setNote('Không tải được ảnh nền, banner đang vẽ không có ảnh.'); } });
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
          {TEMPLATES.map((t) => (
            <button key={t.id} type="button" disabled={auto}
              className={`bd-tpl${eff.tpl === t.id ? ' on' : ''}`} onClick={() => setTpl(t.id)}>{t.name}</button>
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
        <p className="muted small">Kích thước {DESIGN_W}×{DESIGN_H}. Xem trước cập nhật ngay khi sửa.</p>
      </div>
      <h3 className="bd-sub">Infographic nhà xe (3D)</h3>
      <Infographic3DGenerator data={infoData} />
    </section>
  );
}
