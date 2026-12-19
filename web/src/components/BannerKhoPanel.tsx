// Quản lý kho ảnh banner (chỉ người có settings.edit). Ảnh gốc 1–14: bật/tắt, không xóa, không ghi đè.
// Ảnh tải lên: thêm, thay (tải ảnh mới và tắt ảnh cũ), tắt/bật, xóa mềm (file giữ lại để đối chiếu lịch sử).
import { useEffect, useMemo, useState } from 'react';
import { confirmInApp } from '../lib/confirm';
import { Modal } from './Modal';
import { activeSlots, bannerSrc, BUILTIN_SLOTS } from '../lib/bannerPick';
import { BANNER_MAX_UPLOAD_MB, toBannerWebp } from '../lib/bannerImage';
import { errMsg, supabase } from '../lib/supabase';

export const KHO_BUCKET = 'banner-kho';
const MIN_ACTIVE = 3;

export interface KhoDb { slot: number; storage_path: string | null; is_active: boolean; removed: boolean }

export function BannerKhoPanel({ tenantId, rows, onChanged, onClose }: {
  tenantId: string; rows: KhoDb[]; onChanged: () => Promise<void>; onClose: () => void;
}) {
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  const uploads = useMemo(() => rows.filter((r) => r.storage_path && !r.removed).sort((a, b) => a.slot - b.slot), [rows]);
  const builtinState = (s: number) => rows.find((r) => r.slot === s);
  const activeCount = useMemo(
    () => activeSlots(rows, uploads.filter((r) => r.is_active).map((r) => r.slot)).length, [rows, uploads]);

  useEffect(() => {
    let alive = true;
    const paths = uploads.map((r) => r.storage_path!);
    if (!paths.length) { setUrls({}); return; }
    void supabase.storage.from(KHO_BUCKET).createSignedUrls(paths, 3600).then((r) => {
      if (!alive || r.error || !r.data) return;
      const m: Record<number, string> = {};
      for (const x of r.data) {
        const row = uploads.find((u) => u.storage_path === x.path);
        if (row && x.signedUrl) m[row.slot] = x.signedUrl;
      }
      setUrls(m);
    });
    return () => { alive = false; };
  }, [uploads]);

  const nextSlot = Math.max(BUILTIN_SLOTS.length, ...rows.map((r) => r.slot)) + 1;

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setMsg('');
    try { await fn(); await onChanged(); setMsg('Đã lưu.'); }
    catch (e) { setMsg(errMsg(e)); }
    finally { setBusy(''); }
  }

  // Thêm ảnh mới (replaceSlot: tắt ảnh cũ sau khi ảnh mới đã lưu)
  function addFile(f: File | undefined, replaceSlot?: number) {
    if (!f) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) { setMsg('Chỉ nhận JPG, PNG hoặc WebP.'); return; }
    if (f.size > BANNER_MAX_UPLOAD_MB * 1024 * 1024) { setMsg(`Tệp quá ${BANNER_MAX_UPLOAD_MB} MB.`); return; }
    void run('Đang xử lý ảnh…', async () => {
      const blob = await toBannerWebp(f);
      const path = `${tenantId}/${nextSlot}.webp`;
      setBusy('Đang tải lên…');
      const up = await supabase.storage.from(KHO_BUCKET).upload(path, blob, { contentType: 'image/webp', upsert: false });
      if (up.error) throw up.error;
      let inserted = false;
      try {
        const ins = await supabase.from('banner_kho').insert({
          tenant_id: tenantId, slot: nextSlot, storage_path: path, is_active: true, removed: false });
        if (ins.error) throw ins.error;
        inserted = true;
        if (replaceSlot) {
          // Ảnh gốc có thể chưa có dòng trong kho: upsert để tắt; ảnh tải lên thì cập nhật dòng sẵn có
          const off = replaceSlot <= BUILTIN_SLOTS.length
            ? await supabase.from('banner_kho').upsert(
                { tenant_id: tenantId, slot: replaceSlot, storage_path: null, is_active: false, removed: false },
                { onConflict: 'tenant_id,slot' })
            : await supabase.from('banner_kho').update({ is_active: false }).eq('tenant_id', tenantId).eq('slot', replaceSlot);
          if (off.error) throw off.error;
        }
      } catch (e) {
        const cleanupErrors: string[] = [];
        let removeUploadedFile = !inserted;
        if (inserted) {
          const row = await supabase.from('banner_kho').delete().eq('tenant_id', tenantId).eq('slot', nextSlot);
          if (row.error) {
            // Giữ tệp nếu bản ghi vẫn còn, tránh để ảnh đang bật trỏ tới một tệp đã bị xóa.
            cleanupErrors.push(`không xóa được bản ghi ảnh mới (đã giữ tệp để tránh liên kết bị hỏng): ${errMsg(row.error)}`);
          } else {
            removeUploadedFile = true;
          }
        }
        if (removeUploadedFile) {
          const file = await supabase.storage.from(KHO_BUCKET).remove([path]);
          if (file.error) cleanupErrors.push(`không dọn được tệp ảnh mới: ${errMsg(file.error)}`);
        }
        if (cleanupErrors.length) throw new Error(`${errMsg(e)}. Cần kiểm tra dọn dẹp: ${cleanupErrors.join('; ')}`);
        throw e;
      }
    });
  }

  function toggle(slot: number) {
    const cur = builtinState(slot) ?? uploads.find((u) => u.slot === slot);
    const on = cur ? cur.is_active : true;
    if (on && activeCount <= MIN_ACTIVE) { setMsg(`Cần ít nhất ${MIN_ACTIVE} ảnh đang bật.`); return; }
    void run('Đang lưu…', async () => {
      if (slot <= BUILTIN_SLOTS.length) {
        const r = await supabase.from('banner_kho').upsert(
          { tenant_id: tenantId, slot, storage_path: null, is_active: !on, removed: false }, { onConflict: 'tenant_id,slot' });
        if (r.error) throw r.error;
      } else {
        const r = await supabase.from('banner_kho').update({ is_active: !on }).eq('tenant_id', tenantId).eq('slot', slot);
        if (r.error) throw r.error;
      }
    });
  }

  async function removeUpload(slot: number) {
    const cur = uploads.find((u) => u.slot === slot);
    if (cur?.is_active && activeCount <= MIN_ACTIVE) { setMsg(`Cần ít nhất ${MIN_ACTIVE} ảnh đang bật.`); return; }
    if (!await confirmInApp('Gỡ ảnh này khỏi kho? Tệp vẫn được giữ lại để đối chiếu lịch sử.')) return;
    void run('Đang gỡ…', async () => {
      const r = await supabase.from('banner_kho').update({ removed: true, is_active: false })
        .eq('tenant_id', tenantId).eq('slot', slot);
      if (r.error) throw r.error;
    });
  }

  const cards: { slot: number; builtin: boolean; on: boolean; src?: string }[] = [
    ...BUILTIN_SLOTS.map((s) => ({ slot: s, builtin: true, on: builtinState(s)?.is_active ?? true, src: bannerSrc(s) })),
    ...uploads.map((u) => ({ slot: u.slot, builtin: false, on: u.is_active, src: urls[u.slot] })),
  ];

  return (
    <Modal title="Quản lý kho ảnh banner" onClose={onClose} wide>
      <p className="muted small">Đang bật: <b>{activeCount}</b> ảnh. Ảnh gốc không bị xóa hay ghi đè. Thay đổi áp dụng ngay cho ngày hôm nay.</p>
      <label className="btn small bn-kho-add">
        Thêm ảnh (JPG, PNG, WebP, tối đa {BANNER_MAX_UPLOAD_MB} MB)
        <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={!!busy}
               onChange={(e) => { addFile(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      <div className="bn-kho-grid">
        {cards.map((c) => (
          <div key={c.slot} className={`bn-kho-card${c.on ? '' : ' off'}`}>
            <div className="bn-kho-thumb">{c.src ? <img src={c.src} alt={`Ảnh ${c.slot}`} loading="lazy" /> : <span className="muted small">Đang tải…</span>}</div>
            <div className="bn-kho-meta">
              <b>{c.builtin ? `Ảnh gốc ${c.slot}` : `Ảnh tải lên ${c.slot}`}</b>
              <span className="small">{c.on ? 'Đang bật' : 'Đang tắt'}</span>
            </div>
            <div className="bn-kho-act">
              <button type="button" className="btn small" disabled={!!busy} onClick={() => toggle(c.slot)}>{c.on ? 'Tắt' : 'Bật'}</button>
              <label className="btn small">Thay<input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={!!busy}
                onChange={(e) => { addFile(e.target.files?.[0], c.slot); e.target.value = ''; }} /></label>
              {!c.builtin ? <button type="button" className="btn small danger" disabled={!!busy} onClick={() => removeUpload(c.slot)}>Gỡ</button> : null}
            </div>
          </div>
        ))}
      </div>
      {busy ? <p className="muted small">{busy}</p> : null}
      {msg ? <p className="muted small" role="status">{msg}</p> : null}
    </Modal>
  );
}
