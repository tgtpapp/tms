import { useCallback, useEffect, useRef, useState } from 'react';
import { errMsg, supabase } from '../lib/supabase';

const BUCKET = 'company-photos';
const MAX_FILES = 10;
const MAX_FILE_BYTES = 12 * 1024 * 1024;
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'] as const;

const CATEGORIES = [
  { value: 'xe', label: 'Xe và ngoại thất' },
  { value: 'van_phong', label: 'Văn phòng' },
  { value: 'ben_bai', label: 'Bến xe / bãi xe' },
  { value: 'noi_that', label: 'Nội thất / ghế' },
  { value: 'tien_ich', label: 'Tiện ích' },
  { value: 'nhan_dien', label: 'Logo / nhận diện' },
] as const;

type Category = typeof CATEGORIES[number]['value'];
type PhotoAsset = {
  id: string;
  category: Category;
  original_path: string;
  original_mime: string;
  original_size: number;
  original_name: string;
  processed_path: string | null;
  processing_status: 'original' | 'queued' | 'ready' | 'failed';
  processing_note: string | null;
  created_at: string;
};

function extensionFor(mime: string) {
  return mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
}

function categoryLabel(value: Category) {
  return CATEGORIES.find((x) => x.value === value)?.label ?? value;
}

/** Kho ảnh riêng của nhà xe. Ảnh gốc chỉ tải lên một lần; mọi bản xử lý là tệp riêng. */
export function CompanyPhotoLibrary({ tenantId, canManage }: {
  tenantId: string;
  canManage: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState<Category>('xe');
  const [items, setItems] = useState<PhotoAsset[]>([]);
  const [urls, setUrls] = useState<Record<string, { original: string; processed: string }>>({});
  const [busy, setBusy] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from('company_photo_assets')
      .select('id,category,original_path,original_mime,original_size,original_name,processed_path,processing_status,processing_note,created_at')
      .eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    const rows = (data ?? []) as PhotoAsset[];
    setItems(rows);
    const paths = rows.flatMap((x) => [x.original_path, x.processed_path].filter((p): p is string => !!p));
    if (!paths.length) { setUrls({}); return; }
    const signedRows: { path: string | null; signedUrl: string | null }[] = [];
    for (let i = 0; i < paths.length; i += 100) {
      const signed = await supabase.storage.from(BUCKET).createSignedUrls(paths.slice(i, i + 100), 3600);
      if (signed.error || !signed.data) throw signed.error ?? new Error('Không tạo được liên kết xem ảnh.');
      signedRows.push(...signed.data);
    }
    const byPath = new Map(signedRows.map((x) => [x.path, x.signedUrl ?? '']));
    const next: Record<string, { original: string; processed: string }> = {};
    for (const row of rows) {
      next[row.id] = {
        original: byPath.get(row.original_path) ?? '',
        processed: row.processed_path ? byPath.get(row.processed_path) ?? '' : '',
      };
    }
    setUrls(next);
  }, [tenantId]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void refresh().catch((e) => { if (alive) setMessage(errMsg(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [refresh]);

  async function uploadBatch(files: FileList | null) {
    if (!files?.length || busy) return;
    const selected = Array.from(files);
    if (selected.length > MAX_FILES) {
      setMessage(`Mỗi lượt chỉ được chọn tối đa ${MAX_FILES} ảnh.`);
      return;
    }
    const invalid = selected.find((f) => !ACCEPTED.includes(f.type as typeof ACCEPTED[number]) || f.size > MAX_FILE_BYTES || f.size === 0);
    if (invalid) {
      setMessage(`Tệp “${invalid.name}” không hợp lệ. Chỉ nhận JPG, PNG, WebP; mỗi ảnh tối đa 12 MiB.`);
      return;
    }

    setBusy(true);
    setMessage(`Đang tải ${selected.length} ảnh lên…`);
    const failures: string[] = [];
    let success = 0;
    for (const file of selected) {
      const id = crypto.randomUUID();
      const path = `${tenantId}/${id}/original.${extensionFor(file.type)}`;
      try {
        const uploaded = await supabase.storage.from(BUCKET).upload(path, file, {
          contentType: file.type, upsert: false, cacheControl: '3600',
        });
        if (uploaded.error) throw uploaded.error;
        const inserted = await supabase.from('company_photo_assets').insert({
          id, tenant_id: tenantId, category, original_path: path,
          original_mime: file.type, original_size: file.size,
          original_name: file.name.replace(/[\\u0000-\\u001f\\u007f]/g, '').slice(0, 180) || 'Ảnh tải lên',
          processing_status: 'original',
        });
        if (inserted.error) throw inserted.error;
        success += 1;
      } catch (e) {
        failures.push(`${file.name}: ${errMsg(e)}`);
      }
    }

    try { await refresh(); } catch (e) { failures.push(`Không tải lại được thư viện: ${errMsg(e)}`); }
    setBusy(false);
    if (failures.length) {
      setMessage(`Đã lưu ${success}/${selected.length} ảnh. ${failures.join(' · ')}`);
    } else {
      setMessage(`Đã lưu ${success} ảnh gốc. Ảnh gốc được giữ nguyên.`);
    }
  }

  async function processWithAI(item: PhotoAsset) {
    if (processingId || busy) return;
    setProcessingId(item.id);
    setMessage(`AI đang tách nền ảnh “${item.original_name}”…`);
    try {
      const { data, error } = await supabase.functions.invoke('company-photo-ai', { body: { asset_id: item.id } });
      if (error) {
        const context = (error as unknown as { context?: Response }).context;
        const payload = context ? await context.json().catch(() => null) as { error?: string } | null : null;
        throw new Error(payload?.error ?? error.message);
      }
      await refresh();
      setMessage('Đã tạo ảnh AI. Ảnh gốc vẫn được giữ nguyên.');
    } catch (e) {
      setMessage(errMsg(e));
    } finally {
      setProcessingId(null);
    }
  }

  return (
    <section className="gt-card cp-library">
      <div className="cp-head">
        <div>
          <h3>Thư viện ảnh nhà xe</h3>
          <p className="muted small">Lưu ảnh xe nhiều góc, văn phòng, bến bãi, nội thất, tiện ích và logo. Ảnh gốc không bị ghi đè.</p>
        </div>
        <span className="cp-count">{items.length} ảnh</span>
      </div>

      {canManage ? (
        <div className="cp-upload">
          <label>
            Nhóm ảnh
            <select value={category} disabled={busy} onChange={(e) => setCategory(e.target.value as Category)}>
              {CATEGORIES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
            </select>
          </label>
          <button type="button" className="btn primary" disabled={busy}
            onClick={() => picker.current?.click()}>
            {busy ? 'Đang tải ảnh…' : 'Chọn tối đa 10 ảnh'}
          </button>
          <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden
            disabled={busy}
            onChange={(e) => { void uploadBatch(e.target.files); e.currentTarget.value = ''; }} />
          <p className="muted small cp-hint">JPG / PNG / WebP · tối đa 12 MiB mỗi ảnh · lưu riêng trong tài khoản nhà xe.</p>
        </div>
      ) : null}

      <div className="cp-ai-note" role="note">
        <b>Nâng cấp ảnh bằng AI</b>
        <span>AI tách nền, tạo PNG trong suốt để ghép vào banner. Không vẽ lại xe, logo, tem hoặc màu sơn. Mỗi lần xử lý dùng hạn mức Cloudflare Workers AI miễn phí; khi hết hạn mức, hệ thống báo lỗi và không tự chuyển sang dịch vụ trả phí.</span>
      </div>

      {loading ? <p className="muted small">Đang tải thư viện…</p>
        : !items.length ? <p className="muted small">Chưa có ảnh nào. Tải ảnh thật của nhà xe lên để dùng trong banner và infographic.</p>
        : <div className="cp-grid">
          {items.map((item) => (
            <article className="cp-item" key={item.id}>
              <div className="cp-images">
                <div className="cp-image">
                  {urls[item.id]?.original ? <img src={urls[item.id].original} alt={item.original_name} loading="lazy" /> : <span>Ảnh gốc</span>}
                  <small>Ảnh gốc</small>
                </div>
                {item.processed_path ? (
                  <div className="cp-image">
                    {urls[item.id]?.processed ? <img src={urls[item.id].processed} alt={`Đã xử lý: ${item.original_name}`} loading="lazy" /> : <span>Đang tải…</span>}
                    <small>Ảnh đã xử lý</small>
                  </div>
                ) : null}
              </div>
              <div className="cp-meta">
                <b title={item.original_name}>{item.original_name}</b>
                <span className="muted small">{categoryLabel(item.category)} · {(item.original_size / 1024 / 1024).toFixed(1)} MB</span>
                <span className="muted small">{item.processing_status === 'ready' ? 'Đã có bản xử lý' : item.processing_status === 'failed' ? 'Xử lý chưa thành công' : 'Đang dùng ảnh gốc'}</span>
                {item.processing_note ? <span className="muted small">{item.processing_note}</span> : null}
                {canManage ? <button type="button" className="btn small" disabled={!!processingId || busy} onClick={() => void processWithAI(item)}>{processingId === item.id ? 'AI đang xử lý…' : item.processed_path ? 'Tạo lại ảnh AI' : 'Nâng cấp ảnh bằng AI'}</button> : null}
              </div>
            </article>
          ))}
        </div>}

      {busy ? <p className="muted small" role="status">Đang tải lên từng ảnh; ảnh lỗi sẽ không chặn các ảnh còn lại.</p> : null}
      {message ? <p className="muted small cp-message" role="status">{message}</p> : null}
    </section>
  );
}
