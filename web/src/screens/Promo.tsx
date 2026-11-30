// Ảnh quảng bá: thư viện ảnh của nhà xe + tạo ảnh ghép từ 2–3 ảnh (mỗi lần khác nhau), chữ lấy từ dữ liệu thật (tuyến, giá vé, hotline).
import { useEffect, useState } from 'react';
import type { Permissions } from '../lib/permissions';
import { errMsg } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { getBlobs } from '../lib/fileStore';
import { pickLayout, pickPhotos, type PromoLayout } from '../lib/promoPick';
import { canvasJpeg, renderPromo } from '../lib/promoRender';
import {
  deletePromoPhoto, lastUsed, loadPlates, loadPromoCompany, loadPromoNames, loadRouteOptions, promoThumbs, rememberUsed, uploadPromoPhoto,
  type PlateOption, type PromoCompany, type RouteOption,
} from '../lib/promoData';

interface Made { url: string; blob: Blob; file: File; photos: string[]; layout: PromoLayout }

export function PromoScreen({ tenantId, perms }: { tenantId: string | null; perms: Permissions }) {
  const toast = useToast();
  const canEdit = perms.has('settings.edit');
  const [names, setNames] = useState<string[] | null>(null);
  const [thumbs, setThumbs] = useState<Map<string, string>>(new Map());
  const [routes, setRoutes] = useState<RouteOption[]>([]);
  const [company, setCompany] = useState<PromoCompany | null>(null);
  const [routeId, setRouteId] = useState('');
  const [plates, setPlates] = useState<PlateOption[]>([]);
  const [plateId, setPlateId] = useState('');
  const [count, setCount] = useState<2 | 3>(3);
  const [busy, setBusy] = useState<'' | 'make' | 'upload'>('');
  const [made, setMade] = useState<Made | null>(null);

  async function reloadLibrary(tid: string) {
    setNames(await loadPromoNames(tid));
  }

  useEffect(() => {
    if (!tenantId) return;
    let alive = true;
    (async () => {
      try {
        const [list, rs, co, pl] = await Promise.all([loadPromoNames(tenantId), loadRouteOptions(), loadPromoCompany(), loadPlates()]);
        if (!alive) return;
        setNames(list); setRoutes(rs); setCompany(co); setPlates(pl);
      } catch (e) { if (alive) toast('error', errMsg(e)); }
    })();
    return () => { alive = false; };
  }, [tenantId, toast]);

  useEffect(() => {
    if (!names?.length) { setThumbs(new Map()); return; }
    let alive = true;
    void promoThumbs(names).then((m) => { if (alive) setThumbs(m); }).catch(() => undefined);
    return () => { alive = false; };
  }, [names]);

  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url); }, [made]);

  if (!tenantId) return <p className="card muted">Chưa có nhà xe.</p>;
  const total = names?.length ?? 0;
  const route = routes.find((r) => r.id === routeId) ?? null;
  const plateRow = plates.find((x) => x.id === plateId) ?? null;

  async function make() {
    if (!tenantId || !names || !company) return;
    if (total < 2) return toast('error', 'Cần ít nhất 2 ảnh trong thư viện');
    setBusy('make');
    try {
      const want = Math.min(count, total);
      const picked = pickPhotos(names, want, lastUsed(tenantId));
      const layout = pickLayout(picked.length);
      const blobs = await getBlobs(picked);
      const photos: ImageBitmap[] = [];
      for (const n of picked) {
        const b = blobs.get(n);
        if (!b) throw new Error('Không tải được một ảnh trong thư viện, thử lại sau');
        photos.push(await createImageBitmap(b));
      }
      let logo: ImageBitmap | null = null;
      if (company.logoUrl) {
        try { logo = await createImageBitmap(await (await fetch(company.logoUrl)).blob()); } catch { logo = null; }
      }
      const canvas = renderPromo(photos, layout, {
        company: company.company,
        route: route?.name,
        price: route?.price ?? undefined,
        hotline: company.hotline,
        logo,
        plate: plateRow?.plate,
        plateColor: plateRow?.plate_color,
      });
      const blob = await canvasJpeg(canvas);
      photos.forEach((p) => p.close());
      logo?.close();
      const file = new File([blob], `anh-quang-ba-${Date.now()}.jpg`, { type: 'image/jpeg' });
      const url = URL.createObjectURL(blob);
      setMade({ url, blob, file, photos: picked, layout });   // URL cũ được thu hồi ở effect dọn dẹp
      rememberUsed(tenantId, picked);
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy('');
    }
  }

  async function upload(files: FileList | null) {
    if (!files?.length || !tenantId) return;
    setBusy('upload');
    let ok = 0;
    try {
      for (const f of Array.from(files)) {
        if (!f.type.startsWith('image/')) { toast('error', `${f.name}: chỉ nhận ảnh`); continue; }
        try { await uploadPromoPhoto(tenantId, f); ok++; } catch (e) { toast('error', `${f.name}: ${errMsg(e)}`); }
      }
      if (ok) { await reloadLibrary(tenantId); toast('ok', `Đã thêm ${ok} ảnh`); }
    } finally {
      setBusy('');
    }
  }

  async function remove(name: string) {
    if (!tenantId || !window.confirm('Xóa ảnh này khỏi thư viện quảng bá?')) return;
    try {
      await deletePromoPhoto(name);
      await reloadLibrary(tenantId);
      toast('ok', 'Đã xóa ảnh');
    } catch (e) { toast('error', errMsg(e)); }
  }

  const canShare = !!made && typeof navigator !== 'undefined' && !!navigator.canShare && navigator.canShare({ files: [made.file] });

  return (
    <div className="promo">
      <header className="promo-head">
        <h2>Ảnh quảng bá</h2>
        <p className="muted">Mỗi lần tạo, hệ thống chọn 2–3 ảnh khác nhau trong thư viện và ghép theo bố cục ngẫu nhiên. Giá vé và giờ lấy từ dữ liệu của nhà xe.</p>
      </header>

      <section className="card promo-make">
        <h3>Tạo ảnh</h3>
        <label className="field">
          <span>Tuyến đưa lên ảnh (không bắt buộc)</span>
          <select value={routeId} onChange={(e) => setRouteId(e.target.value)}>
            <option value="">Không ghi tuyến (chỉ tên nhà xe)</option>
            {routes.map((r) => <option key={r.id} value={r.id}>{r.label}{r.price == null ? ' (chưa có giá)' : ''}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Biển số xe ghi lên ảnh (không bắt buộc)</span>
          <select value={plateId} onChange={(e) => setPlateId(e.target.value)}>
            <option value="">Không ghi biển số</option>
            {plates.map((x) => <option key={x.id} value={x.id}>{x.plate}</option>)}
          </select>
        </label>
        {route && route.price == null && <p className="muted small">Tuyến này chưa có giá vé áp dụng hôm nay nên ảnh không ghi giá.</p>}

        <div className="field">
          <span>Số ảnh ghép</span>
          <div className="seg" role="group" aria-label="Số ảnh ghép">
            {([2, 3] as const).map((n) => (
              <button key={n} type="button" className={count === n ? 'on' : ''} aria-pressed={count === n} onClick={() => setCount(n)}>{n} ảnh</button>
            ))}
          </div>
        </div>

        {names !== null && total < 2 && (
          <p className="error-text">Cần ít nhất 2 ảnh trong thư viện bên dưới để tạo ảnh quảng bá.</p>
        )}
        <button type="button" className="btn primary" disabled={busy !== '' || total < 2 || !company} onClick={() => void make()}>
          {busy === 'make' ? 'Đang tạo…' : made ? 'Tạo lại (ảnh khác)' : 'Tạo ảnh'}
        </button>

        {made && (
          <div className="promo-result">
            <img src={made.url} alt="Ảnh quảng bá vừa tạo" className="promo-preview" />
            <p className="muted small">Bố cục: {made.layout === 'hero' ? '1 ảnh lớn + 2 ảnh nhỏ' : made.layout === 'strips' ? '3 dải dọc' : made.layout === 'split' ? '2 ảnh cạnh nhau' : '2 ảnh xếp trên dưới'} · 1080 × 1350</p>
            <div className="promo-actions">
              <a className="btn" href={made.url} download={made.file.name}>Tải ảnh</a>
              {canShare && <button type="button" className="btn" onClick={() => void navigator.share({ files: [made.file], title: 'Ảnh quảng bá' }).catch(() => undefined)}>Chia sẻ</button>}
            </div>
          </div>
        )}
      </section>

      <section className="card promo-lib">
        <div className="promo-lib-head">
          <h3>Thư viện ảnh{names ? ` (${total})` : ''}</h3>
          {canEdit && (
            <label className={busy === 'upload' ? 'btn small disabled' : 'btn small'}>
              {busy === 'upload' ? 'Đang tải lên…' : 'Thêm ảnh'}
              <input type="file" accept="image/*" multiple hidden disabled={busy !== ''} onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
            </label>
          )}
        </div>
        {names === null && <p className="muted">Đang tải…</p>}
        {names !== null && total === 0 && (
          <p className="muted">Chưa có ảnh. {canEdit ? 'Bấm “Thêm ảnh” để tải ảnh xe, bến hoặc đội ngũ của nhà xe.' : 'Nhờ quản lý thêm ảnh vào thư viện.'}</p>
        )}
        <div className="promo-grid">
          {(names ?? []).map((n) => (
            <figure key={n} className="promo-tile">
              {thumbs.get(n) ? <img src={thumbs.get(n)} alt="" /> : <div className="promo-tile-ph" aria-hidden="true" />}
              {canEdit && <button type="button" className="btn small link" onClick={() => void remove(n)}>Xóa</button>}
            </figure>
          ))}
        </div>
      </section>
    </div>
  );
}
