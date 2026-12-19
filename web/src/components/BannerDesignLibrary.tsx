import { useEffect, useState } from 'react';
import { confirmInApp } from '../lib/confirm';
import { errMsg, supabase } from '../lib/supabase';

const BUCKET = 'banner-designs';
type SavedDesign = {
  id: string; title: string; template: string; palette: number;
  design: Record<string, unknown>; image_path: string; created_at: string;
};
type Snapshot = { title: string; template: string; palette: number; design: Record<string, unknown>; png: Blob; assets?: Record<string, Blob> };

export function BannerDesignLibrary({ tenantId, getSnapshot, onLoad }: {
  tenantId: string;
  getSnapshot: () => Promise<Snapshot | null>;
  onLoad: (design: Record<string, unknown>) => void;
}) {
  const [items, setItems] = useState<SavedDesign[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(false);

  async function refresh() {
    const { data, error } = await supabase.from('banner_designs')
      .select('id,title,template,palette,design,image_path,created_at')
      .eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    setItems((data ?? []) as SavedDesign[]);
  }

  useEffect(() => { void refresh().catch((e) => setMessage(errMsg(e))); }, [tenantId]);

  async function save() {
    if (busy) return;
    setBusy(true); setMessage('');
    try {
      const snap = await getSnapshot();
      if (!snap) { setMessage('Chưa có ảnh xem trước để lưu.'); return; }
      const id = crypto.randomUUID();
      const path = tenantId + '/' + id + '.png';
      const uploadedPaths = [path];
      const creativeAssets: Record<string, string> = {};

      const upload = await supabase.storage.from(BUCKET).upload(path, snap.png, { contentType: 'image/png', upsert: false });
      if (upload.error) throw upload.error;
      for (const [name, blob] of Object.entries(snap.assets ?? {})) {
        const assetPath = tenantId + '/' + id + '-' + name + (blob.type === 'image/jpeg' ? '.jpg' : '.png');
        const assetUpload = await supabase.storage.from(BUCKET).upload(assetPath, blob, {
          contentType: blob.type || 'application/octet-stream', upsert: false,
        });
        if (assetUpload.error) {
          await supabase.storage.from(BUCKET).remove(uploadedPaths);
          throw assetUpload.error;
        }
        uploadedPaths.push(assetPath);
        creativeAssets[name] = assetPath;
      }
      const insert = await supabase.from('banner_designs').insert({
        id, tenant_id: tenantId, title: snap.title.trim().slice(0, 160) || 'Banner chưa đặt tên',
        template: snap.template, palette: snap.palette, design: { ...snap.design, creativeAssets }, image_path: path,
      });
      if (insert.error) {
        const cleanup = await supabase.storage.from(BUCKET).remove(uploadedPaths);
        if (cleanup.error) {
          throw new Error(`${errMsg(insert.error)}. Đồng thời chưa dọn được ảnh tạm: ${errMsg(cleanup.error)}`);
        }
        throw insert.error;
      }
      await refresh();
      setOpen(true);
      setMessage('Đã lưu thiết kế vào thư viện.');
    } catch (e) { setMessage(errMsg(e)); }
    finally { setBusy(false); }
  }

  async function remove(item: SavedDesign) {
    if (!await confirmInApp('Xóa thiết kế này khỏi thư viện?')) return;
    setBusy(true); setMessage('');
    try {
      const del = await supabase.from('banner_designs').delete().eq('tenant_id', tenantId).eq('id', item.id);
      if (del.error) throw del.error;
      const assets = (item.design.creativeAssets && typeof item.design.creativeAssets === 'object'
        ? Object.values(item.design.creativeAssets as Record<string, unknown>).filter((x): x is string => typeof x === 'string')
        : []);
      const file = await supabase.storage.from(BUCKET).remove([item.image_path, ...assets]);
      await refresh();
      if (file.error) {
        setMessage(`Đã xóa thiết kế khỏi thư viện, nhưng chưa xóa được tệp ảnh lưu trữ: ${errMsg(file.error)}`);
        return;
      }
      setMessage('Đã xóa thiết kế.');
    } catch (e) { setMessage(errMsg(e)); }
    finally { setBusy(false); }
  }

  return <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? 'Đang xử lý…' : 'Lưu thiết kế'}</button>
      <button type="button" className="btn" disabled={busy} onClick={() => { setOpen((v) => !v); if (!open) void refresh().catch((e) => setMessage(errMsg(e))); }}>Thư viện đã lưu ({items.length})</button>
    </div>
    {open ? <div style={{ border: '1px solid var(--line, #dbe3ec)', borderRadius: 12, padding: 12, display: 'grid', gap: 10 }}>
      <b>Thiết kế đã lưu</b>
      {!items.length ? <span className="muted small">Chưa có thiết kế nào được lưu.</span> : items.map((item) => <SavedRow key={item.id} item={item} busy={busy} onLoad={() => onLoad(item.design)} onDelete={() => void remove(item)} />)}
    </div> : null}
    {message ? <p className="muted small" role="status">{message}</p> : null}
  </div>;
}

function SavedRow({ item, busy, onLoad, onDelete }: {
  item: SavedDesign; busy: boolean; onLoad: () => void; onDelete: () => void;
}) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let alive = true;
    const refreshUrl = () => {
      void supabase.storage.from(BUCKET).createSignedUrl(item.image_path, 1800).then(({ data, error }) => {
        if (!alive) return;
        setUrl(error || !data?.signedUrl ? '' : data.signedUrl);
      });
    };
    refreshUrl();
    const timer = window.setInterval(refreshUrl, 25 * 60 * 1000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [item.image_path]);
  return <div style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, 160px) 1fr', gap: 12, alignItems: 'center', borderTop: '1px solid var(--line, #e2e8f0)', paddingTop: 10 }}>
    <div style={{ aspectRatio: '16 / 10', background: 'var(--surface-2, #eef2f7)', borderRadius: 8, overflow: 'hidden' }}>
      {url ? <img src={url} alt={item.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : null}
    </div>
    <div style={{ minWidth: 0, display: 'grid', gap: 6 }}>
      <b>{item.title}</b>
      <span className="muted small">{new Date(item.created_at).toLocaleString('vi-VN')}</span>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="btn small" disabled={busy} onClick={onLoad}>Mở để chỉnh sửa</button>
        <button type="button" className="btn small danger" disabled={busy} onClick={onDelete}>Xóa</button>
      </div>
    </div>
  </div>;
}
