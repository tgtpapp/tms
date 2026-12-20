// AI Studio — Tạo & chỉnh sửa hình ảnh bằng Gemini (Nano Banana) với khóa riêng từng nhà xe.
// Phần thật của Creative Studio: gọi Edge Function `ai-studio` (khóa chỉ nằm trên máy chủ),
// xem trước nhiều phương án, tải về, lưu vào Thư viện ảnh nhà xe, xem lại lịch sử.
// Không bao giờ dựng ảnh giả khi nhà cung cấp lỗi — mọi lỗi hiện đúng nguyên nhân.
import { useCallback, useEffect, useRef, useState } from 'react';
import { errMsg, supabase } from '../lib/supabase.ts';
import { invokeAiStudio } from '../lib/aiStudio.ts';
import {
  ASPECT_LABEL,
  ensurePngName,
  STUDIO_ASPECT_OPTIONS,
  STUDIO_KIND_LABEL,
  STUDIO_SAVE_CATEGORIES,
  STUDIO_VARIANT_OPTIONS,
  defaultSaveCategory,
  normalizeCreateResponse,
  studioDataUrl,
  studioFileName,
  studioPromptSuggestions,
  studioStatusLabel,
  type StudioAccess,
  type StudioCreation,
  type StudioHistoryRow,
  type StudioKind,
} from '../lib/aiStudioLogic.ts';
import './AiStudioScreen.css';

interface LibraryAssetLite {
  id: string;
  category: string;
  original_name: string;
  original_path: string;
  processed_path: string | null;
}

interface OpenResult {
  id: string;
  kind: StudioKind;
  mime: string;
  image: string;
  name: string;
}

type HistoryEntry = StudioHistoryRow & { previewUrl?: string; loading?: boolean };

const HISTORY_LIMIT = 30;

/** Màn hình AI Studio. Giao diện hiển thị đúng trạng thái: đang tạo / thành công / lỗi / hết hạn mức. */
export function AiStudioScreen({ tenantId, access }: { tenantId: string; access: StudioAccess }) {
  const [mode, setMode] = useState<StudioKind>('tao_moi');
  const [prompt, setPrompt] = useState('');
  const [aspect, setAspect] = useState<string>('16:9');
  const [variants, setVariants] = useState<number>(2);
  const [assets, setAssets] = useState<LibraryAssetLite[]>([]);
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
  const [refIds, setRefIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [quotaBlocked, setQuotaBlocked] = useState(false);
  const [fallbackBusy, setFallbackBusy] = useState(false);
  const [results, setResults] = useState<StudioCreation[]>([]);
  const [resultModel, setResultModel] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [preview, setPreview] = useState<{ url: string; name: string; id: string } | null>(null);
  const [saveCategory, setSaveCategory] = useState<string>('nhan_dien');
  const [savingId, setSavingId] = useState<string>('');
  const [notice, setNotice] = useState('');
  const [connected, setConnected] = useState<boolean | null>(null);
  const [baseCreation, setBaseCreation] = useState<{ id: string; label: string } | null>(null);
  const [exportingId, setExportingId] = useState('');
  const resultsRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLDivElement>(null);

  // Trạng thái kết nối Gemini của nhà xe (đọc qua máy chủ, không lộ khóa).
  useEffect(() => {
    let alive = true;
    void (async () => {
      const { data, error: fnError } = await supabase.functions.invoke('ai-chat', { body: { action: 'status' } });
      if (!alive) return;
      const body = (data ?? {}) as { tenantKey?: boolean };
      setConnected(fnError ? null : body.tenantKey === true);
    })();
    return () => { alive = false; };
  }, []);

  /** Nạp lịch sử tạo ảnh của nhà xe (RLS quyết định dòng nào được thấy). */
  const reloadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const { data, error: qErr } = await supabase.from('ai_studio_creations')
        .select('id,kind,aspect,prompt,provider,model,configured_model,fallback_attempts,fallback_reason,status,failure_reason,output_mime,output_bytes,saved_to_library,created_at')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .limit(HISTORY_LIMIT);
      if (qErr) throw qErr;
      setHistory((data ?? []) as StudioHistoryRow[]);
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setHistoryLoading(false);
    }
  }, [tenantId]);

  useEffect(() => { void reloadHistory(); }, [reloadHistory]);

  /** Nạp thư viện ảnh thật của nhà xe để chọn ảnh tham chiếu (RLS: chỉ ảnh nhà xe mình). */
  const reloadAssets = useCallback(async () => {
    try {
      const { data, error: qErr } = await supabase.from('company_photo_assets')
        .select('id,category,original_name,original_path,processed_path')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .limit(60);
      if (qErr) throw qErr;
      const rows = (data ?? []) as LibraryAssetLite[];
      setAssets(rows);
      const paths = rows.map((r) => r.processed_path ?? r.original_path);
      const next: Record<string, string> = {};
      for (let i = 0; i < paths.length; i += 100) {
        const chunk = paths.slice(i, i + 100);
        const signed = await supabase.storage.from('company-photos').createSignedUrls(chunk, 3600);
        if (signed.error || !signed.data) break;
        for (const item of signed.data) {
          if (!item.path || !item.signedUrl) continue;
          const owner = rows.find((r) => (r.processed_path ?? r.original_path) === item.path);
          if (owner) next[owner.id] = item.signedUrl;
        }
      }
      setAssetUrls(next);
    } catch (e) {
      setNotice(`Không đọc được thư viện ảnh để chọn ảnh tham chiếu: ${errMsg(e)}`);
    }
  }, [tenantId]);

  useEffect(() => { void reloadAssets(); }, [reloadAssets]);

  const switchMode = (next: StudioKind) => {
    setMode(next);
    setError('');
    setQuotaBlocked(false);
    setResults([]);
    setWarnings([]);
    setRefIds([]);
    setBaseCreation(null);
    setSaveCategory(defaultSaveCategory(next));
  };

  /** Chỉnh sửa nhiều lượt: dùng ảnh AI đã tạo trước đó làm ảnh cơ sở của lượt chỉnh tiếp theo. */
  const continueFromCreation = (id: string, label: string) => {
    setMode('chinh_sua');
    setError('');
    setQuotaBlocked(false);
    setResults([]);
    setWarnings([]);
    setRefIds([]);
    setBaseCreation({ id, label });
    setSaveCategory('xe');
    requestAnimationFrame(() => promptRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  /** Xuất PNG: chuyển ảnh kết quả (png/jpg/webp) thành PNG qua canvas rồi tải về. */
  const exportPng = async (dataUrl: string, fileName: string, key: string) => {
    if (exportingId) return;
    setExportingId(key);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Không đọc được ảnh để xuất PNG.'));
        el.src = dataUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const g = canvas.getContext('2d');
      if (!g) throw new Error('Trình duyệt không hỗ trợ xuất PNG.');
      g.drawImage(img, 0, 0);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = ensurePngName(fileName);
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      setNotice(errMsg(e));
    } finally {
      setExportingId('');
    }
  };

  const toggleRef = (id: string) => {
    setRefIds((prev) => prev.includes(id)
      ? prev.filter((x) => x !== id)
      : prev.length >= 3 ? prev : [...prev, id]);
  };

  /** Gọi Edge Function tạo/chỉnh sửa ảnh; phản hồi thiếu ảnh → lỗi thật, không dựng giao diện giả. */
  const create = async () => {
    if (creating) return;
    setCreating(true);
    setStatus(mode === 'tao_moi' ? 'Đang tạo ảnh với Nano Banana… (có thể mất 10–60 giây)' : 'Đang chỉnh sửa ảnh với Nano Banana… (có thể mất 10–60 giây)');
    setError('');
    setQuotaBlocked(false);
    setResults([]);
    setWarnings([]);
    setNotice('');
    try {
      const data = await invokeAiStudio<unknown>({
        action: mode,
        prompt,
        aspect,
        variants,
        referenceAssetIds: mode === 'chinh_sua' ? refIds : undefined,
        referenceCreationId: mode === 'chinh_sua' ? baseCreation?.id : undefined,
      });
      const normalized = normalizeCreateResponse(data);
      setResults(normalized.creations);
      setResultModel(normalized.model);
      setWarnings(normalized.warnings);
      setSaveCategory(defaultSaveCategory(mode));
      setStatus(`Đã tạo ${normalized.creations.length} ảnh.`);
      await reloadHistory();
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    } catch (e) {
      const message = errMsg(e);
      setError(message);
      setStatus('');
      // Cloudflare fallback chỉ tạo nền, không thay thế chỉnh sửa ảnh tham chiếu thật.
      setQuotaBlocked(mode === 'tao_moi' && /hết hạn mức|quota|429|rate.?limit/i.test(message));
    } finally {
      setCreating(false);
    }
  };

  /** Phương án dự phòng thật: Cloudflare Workers AI chỉ tạo nền (không đụng ảnh xe), dùng Edge Function hiện có. */
  const createFallbackBackground = async () => {
    if (fallbackBusy) return;
    setFallbackBusy(true);
    setNotice('Đang tạo nền dự phòng bằng Cloudflare Workers AI…');
    try {
      const { data, error: fnError } = await supabase.functions.invoke('creative-image', { body: { prompt, aspect } });
      if (fnError) {
        const context = (fnError as unknown as { context?: Response }).context;
        const payload = context ? await context.json().catch(() => null) as { error?: string } | null : null;
        throw new Error(payload?.error ?? fnError.message);
      }
      const image = (data as { image?: unknown } | null)?.image;
      if (typeof image !== 'string' || !image) throw new Error('Nhà cung cấp dự phòng không trả về ảnh.');
      setPreview({ url: studioDataUrl('image/png', image), name: 'nen-du-phong-cloudflare.png', id: '' });
      setNotice('Đã tạo nền dự phòng bằng Cloudflare (chỉ nền, không phải Nano Banana; không ghi lịch sử AI Studio). Xem ở khung Xem trước.');
    } catch (e) {
      setNotice(`Không tạo được nền dự phòng: ${errMsg(e)}`);
    } finally {
      setFallbackBusy(false);
    }
  };

  /** Mở lại một ảnh đã tạo trong lịch sử qua máy chủ (không phụ thuộc quyền xem kho ảnh). */
  const openCreation = async (row: HistoryEntry) => {
    if (row.status !== 'done') return;
    setHistory((prev) => prev.map((h) => h.id === row.id ? { ...h, loading: true } : h));
    try {
      const result = await invokeAiStudio<OpenResult>({ action: 'open', id: row.id });
      const url = studioDataUrl(result.mime, result.image);
      setPreview({ url, name: result.name || studioFileName(row.kind, row.created_at, result.mime), id: row.id });
      setHistory((prev) => prev.map((h) => h.id === row.id ? { ...h, previewUrl: url, loading: false } : h));
    } catch (e) {
      setNotice(`Không mở được ảnh đã lưu: ${errMsg(e)}`);
      setHistory((prev) => prev.map((h) => h.id === row.id ? { ...h, loading: false } : h));
    }
  };

  /** Lưu ảnh đã chọn vào Thư viện ảnh nhà xe để tái sử dụng trong Canvas / Infographic. */
  const saveToLibrary = async (creationId: string) => {
    if (savingId) return;
    setSavingId(creationId);
    try {
      await invokeAiStudio<unknown>({ action: 'save_library', id: creationId, category: saveCategory });
      setNotice('Đã lưu ảnh vào Thư viện ảnh nhà xe.');
      await reloadHistory();
    } catch (e) {
      setNotice(`Không lưu được vào thư viện: ${errMsg(e)}`);
    } finally {
      setSavingId('');
    }
  };

  const downloadPreview = () => {
    if (!preview) return;
    const a = document.createElement('a');
    a.href = preview.url;
    a.download = preview.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const suggestions = studioPromptSuggestions(mode);

  return (
    <section className="gt-card ai-studio" aria-label="AI Studio">
      <div className="as-head">
        <div>
          <h3>AI Studio · Nano Banana</h3>
          <p className="muted small">Tạo nền quảng cáo và nâng cấp ảnh thật bằng Gemini do nhà xe tự kết nối. Khóa AI nằm riêng trên máy chủ, không lộ ra trình duyệt.</p>
        </div>
        <span className={`as-pill ${connected === true ? 'ok' : connected === false ? 'off' : ''}`}>
          {connected === null ? 'Đang kiểm tra kết nối…' : connected ? 'Đã kết nối Gemini riêng' : 'Chưa kết nối Gemini'}
        </span>
      </div>

      {connected === false ? (
        <p className="as-note warn" role="note">Nhà xe chưa kết nối Gemini API Key riêng. Vào <b>Cấu hình → AI &amp; Sáng tạo</b> để kết nối trước khi tạo ảnh.</p>
      ) : null}

      <div className="as-modes" role="tablist" aria-label="Chế độ AI Studio">
        <button type="button" role="tab" aria-selected={mode === 'tao_moi'} className={mode === 'tao_moi' ? 'on' : ''} onClick={() => switchMode('tao_moi')}>Tạo ảnh mới</button>
        <button type="button" role="tab" aria-selected={mode === 'chinh_sua'} className={mode === 'chinh_sua' ? 'on' : ''} onClick={() => switchMode('chinh_sua')}>Chỉnh sửa ảnh thật</button>
      </div>

      <div ref={promptRef} />

      {baseCreation ? (
        <p className="as-note base" role="note">
          <span>Đang chỉnh tiếp ảnh AI đã tạo: <b>{baseCreation.label}</b>. Ảnh này làm ảnh cơ sở cho lượt chỉnh tiếp theo.</span>
          <button type="button" className="btn small" onClick={() => setBaseCreation(null)}>Bỏ ảnh cơ sở</button>
        </p>
      ) : null}

      <label className="as-field">
        Mô tả bằng tiếng Việt {mode === 'tao_moi' ? '(nền, màu sắc, không khí)' : '(chỉnh gì trên ảnh?)'}
        <textarea
          rows={3}
          maxLength={1200}
          value={prompt}
          disabled={creating}
          placeholder={mode === 'tao_moi'
            ? 'Ví dụ: nền quảng cáo tông xanh dương đẳng cấp, ánh sáng điện ảnh, chừa trống cho tiêu đề'
            : 'Ví dụ: làm sáng ảnh, nền sạch hơn, giữ nguyên màu sơn và logo'}
          onChange={(e) => setPrompt(e.target.value)}
        />
      </label>
      <div className="as-suggest">
        {suggestions.map((s) => (
          <button key={s} type="button" className="as-chip" disabled={creating} onClick={() => setPrompt(s)}>{s}</button>
        ))}
      </div>

      {mode === 'chinh_sua' ? (
        <div className="as-refs">
          <p className="muted small">Chọn tối đa 3 ảnh thật từ Thư viện ảnh nhà xe. AI chỉ chỉnh ánh sáng, phông nền, bố cục, chất lượng — <b>không đổi màu sơn, logo, tem, biển số, nhận diện xe</b>.</p>
          {assets.length === 0
            ? <p className="muted small">Thư viện chưa có ảnh. Hãy tải ảnh thật ở tab “Thư viện ảnh nhà xe”.</p>
            : <div className="as-ref-grid">
              {assets.map((a) => {
                const url = assetUrls[a.id];
                const picked = refIds.includes(a.id);
                return (
                  <button key={a.id} type="button" className={`as-ref ${picked ? 'picked' : ''}`} disabled={creating}
                          onClick={() => toggleRef(a.id)} title={a.original_name}>
                    {url ? <img src={url} alt="" loading="lazy" /> : <span className="as-ref-ph">Ảnh</span>}
                    <span className="as-ref-name">{a.original_name}</span>
                    {picked ? <span className="as-ref-badge">Đã chọn</span> : null}
                  </button>
                );
              })}
            </div>}
          {refIds.length ? <p className="muted small">Đã chọn {refIds.length}/3 ảnh tham chiếu.</p> : null}
        </div>
      ) : null}

      <div className="as-options">
        <label>
          Tỷ lệ khung
          <select value={aspect} disabled={creating} onChange={(e) => setAspect(e.target.value)}>
            {STUDIO_ASPECT_OPTIONS.map((a) => <option key={a} value={a}>{ASPECT_LABEL[a]}</option>)}
          </select>
        </label>
        <label>
          Số phương án
          <select value={variants} disabled={creating} onChange={(e) => setVariants(Number(e.target.value))}>
            {STUDIO_VARIANT_OPTIONS.map((n) => <option key={n} value={n}>{n} phương án</option>)}
          </select>
        </label>
        {mode === 'chinh_sua' ? (
          <label>
            Nhóm khi lưu vào thư viện
            <select value={saveCategory} onChange={(e) => setSaveCategory(e.target.value)}>
              {STUDIO_SAVE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
        ) : null}
        <button type="button" className="btn primary as-run"
                disabled={creating || !access.canGenerate || !prompt.trim() || (mode === 'chinh_sua' && refIds.length === 0)}
                title={access.canGenerate ? undefined : access.blockedReason}
                onClick={() => void create()}>
          {creating ? 'Đang tạo…' : mode === 'tao_moi' ? 'Tạo ảnh với Nano Banana' : 'Chỉnh sửa ảnh với Nano Banana'}
        </button>
        {access.canGenerate ? null : <p className="muted small">{access.blockedReason}</p>}
      </div>

      {creating ? <div className="as-progress" role="status">{status}</div> : null}
      {!creating && status ? <p className="muted small" role="status">{status}</p> : null}
      {error ? (
        <div className="as-note error" role="alert">
          <span>{error}</span>
          {quotaBlocked && access.canGenerate ? (
            <button type="button" className="btn small" disabled={fallbackBusy} onClick={() => void createFallbackBackground()}>
              {fallbackBusy ? 'Đang tạo nền dự phòng…' : 'Tạo nền dự phòng bằng Cloudflare (chỉ nền)'}
            </button>
          ) : null}
        </div>
      ) : null}
      {warnings.map((w) => <p key={w} className="as-note warn" role="note">{w}</p>)}
      {notice ? <p className="muted small" role="status">{notice}</p> : null}

      {results.length ? (
        <div className="as-results" ref={resultsRef}>
          <p className="muted small">Kết quả {resultModel ? `· model ${resultModel}` : ''} · ảnh đã lưu vào lịch sử nhà xe. Chọn phương án ưng ý để tải về hoặc lưu vào thư viện.</p>
          <div className="as-grid">
            {results.map((r) => (
              <article key={r.id} className="as-item">
                <img src={studioDataUrl(r.mime, r.image)} alt={`Kết quả AI ${r.aspect}`} />
                {r.model && <p className="muted small">Model thực tế: {r.model}{r.fallbackAttempts ? ` · fallback ${r.fallbackAttempts} lần (${r.fallbackReason ?? 'lỗi provider'})` : ''}</p>}
                <div className="as-item-act">
                  <a className="btn small" href={studioDataUrl(r.mime, r.image)} download={studioFileName(r.kind, new Date().toISOString(), r.mime)}>Tải về</a>
                  <button type="button" className="btn small" disabled={!!exportingId} onClick={() => void exportPng(studioDataUrl(r.mime, r.image), studioFileName(r.kind, new Date().toISOString(), r.mime), r.id)}>
                    {exportingId === r.id ? 'Đang xuất…' : 'Tải PNG'}
                  </button>
                  {access.canSaveLibrary ? (
                    <button type="button" className="btn small" disabled={!!savingId} onClick={() => void saveToLibrary(r.id)}>
                      {savingId === r.id ? 'Đang lưu…' : 'Lưu vào thư viện'}
                    </button>
                  ) : (
                    <span className="muted small">Cần quyền sửa Cài đặt để lưu vào thư viện ảnh.</span>
                  )}
                  {access.canGenerate ? (
                    <button type="button" className="btn small" onClick={() => continueFromCreation(r.id, `${STUDIO_KIND_LABEL[r.kind]} · ${new Date().toLocaleTimeString('vi-VN')}`)}>
                      Chỉnh tiếp ảnh này
                    </button>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        </div>
      ) : null}

      {preview ? (
        <div className="as-preview">
          <h4>Xem trước</h4>
          <img src={preview.url} alt="Ảnh đang xem" />
          <div className="as-item-act">
            <button type="button" className="btn small" onClick={downloadPreview}>Tải ảnh này về</button>
            <button type="button" className="btn small" disabled={!!exportingId} onClick={() => void exportPng(preview.url, preview.name, 'preview')}>
              {exportingId === 'preview' ? 'Đang xuất…' : 'Tải PNG'}
            </button>
            <button type="button" className="btn small" onClick={() => setPreview(null)}>Đóng xem trước</button>
          </div>
        </div>
      ) : null}

      <div className="as-history">
        <h4>Lịch sử tạo ảnh của nhà xe</h4>
        <p className="muted small">Chỉ nhà xe này thấy được; người cần có quyền Sử dụng AI. Chỉ xem và tải lại ảnh đã tạo.</p>
        {historyLoading ? <p className="muted small">Đang tải lịch sử…</p>
          : history.length === 0 ? <p className="muted small">Chưa có lần tạo nào.</p>
          : (
            <ul className="as-history-list">
              {history.map((h) => (
                <li key={h.id} className={h.status === 'failed' ? 'failed' : ''}>
                  {h.previewUrl ? <img className="as-h-thumb" src={h.previewUrl} alt="" loading="lazy" /> : null}
                  <div className="as-h-body">
                    <b>{STUDIO_KIND_LABEL[h.kind]} · {h.aspect}</b>
                    <span className="muted small">{new Date(h.created_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} · {studioStatusLabel(h)}</span>
                    <span className="muted small">Model thực tế: {h.model}{h.configured_model && h.configured_model !== h.model ? ` · cấu hình: ${h.configured_model}` : ''}</span>
                    {h.fallback_attempts ? <span className="muted small">Fallback {h.fallback_attempts} lần · {h.fallback_reason ?? 'lỗi provider'}</span> : null}
                    <span className="as-h-prompt" title={h.prompt}>{h.prompt}</span>
                    {h.failure_reason ? <span className="as-h-err">{h.failure_reason}</span> : null}
                  </div>
                  <div className="as-h-act">
                    {h.status === 'done' ? (
                      <>
                        <button type="button" className="btn small" disabled={!!h.loading} onClick={() => void openCreation(h)}>
                          {h.loading ? 'Đang mở…' : h.previewUrl ? 'Xem lại' : 'Mở ảnh'}
                        </button>
                        {access.canGenerate ? (
                          <button type="button" className="btn small" title="Dùng ảnh này làm ảnh cơ sở cho lượt chỉnh tiếp"
                                  onClick={() => continueFromCreation(h.id, `${STUDIO_KIND_LABEL[h.kind]} · ${new Date(h.created_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`)}>
                            Chỉnh tiếp
                          </button>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
      </div>
    </section>
  );
}
