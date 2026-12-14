import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { Permissions } from '../lib/permissions';

type Category = { code: string; name: string; mo_ta: string | null; nhom: string; sort: number };
type Document = {
  id: string; code: string; title: string; category_code: string; trust: 'chinh_thuc' | 'tham_khao' | 'chua_xac_minh';
  version: number; status: 'nhap' | 'hieu_luc' | 'luu_tru'; updated_at: string;
};
type SearchHit = {
  document_id: string; chunk_id: string; title: string; heading: string | null; body: string;
  trust: Document['trust']; category: string; document_code: string; version: number; hang: number;
};
type Draft = { id?: string; code: string; title: string; category: string; trust: Document['trust']; content: string };

const TRUST: Record<Document['trust'], string> = {
  chinh_thuc: 'Chính thức', tham_khao: 'Tham khảo', chua_xac_minh: 'Chưa xác minh',
};
const STATUS: Record<Document['status'], string> = { nhap: 'Bản nháp', hieu_luc: 'Đang hiệu lực', luu_tru: 'Đã lưu trữ' };

export function AIKnowledgeBase({ perms }: { perms?: Permissions | null }) {
  const canRead = !!perms?.hasAnywhere('ai.kb.read') || !!perms?.hasAnywhere('ai.kb.edit');
  const canEdit = !!perms?.hasAnywhere('ai.kb.edit');
  const [categories, setCategories] = useState<Category[]>([]);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<Draft | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [cats, docs] = await Promise.all([
      supabase.from('ai_kb_categories').select('code,name,mo_ta,nhom,sort').order('sort'),
      supabase.from('ai_kb_documents').select('id,code,title,category_code,trust,version,status,updated_at').order('updated_at', { ascending: false }).limit(200),
    ]);
    if (cats.error || docs.error) setError(cats.error?.message ?? docs.error?.message ?? 'Không tải được kho tri thức.');
    else { setCategories((cats.data ?? []) as Category[]); setDocuments((docs.data ?? []) as Document[]); }
    setLoading(false);
  }, []);

  useEffect(() => { if (canRead) void load(); else setLoading(false); }, [canRead, load]);

  const visible = useMemo(() => documents.filter((d) => filter === 'all' || d.status === filter), [documents, filter]);
  const categoryName = useCallback((code: string) => categories.find((c) => c.code === code)?.name ?? code, [categories]);

  async function searchKnowledge(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setBusy(true); setError('');
    const { data, error: err } = await supabase.rpc('ai_kb_search', { p_query: query.trim(), p_limit: 30 });
    if (err) { setError(err.message); setHits([]); }
    else setHits((Array.isArray(data) ? data : []) as SearchHit[]);
    setBusy(false);
  }

  async function openDocument(d: Document) {\n    setBusy(true); setError('');\n    const { data, error: err } = await supabase.from('ai_kb_documents').select('content').eq('id', d.id).maybeSingle();\n    setBusy(false);\n    if (err || !data) { setError(err?.message ?? 'Không đọc được nội dung tài liệu.'); return; }\n    setEditor({ id: d.id, code: d.code, title: d.title, category: d.category_code, trust: d.trust, content: data.content ?? '' });\n  }\n\n  async function saveDocument(e: React.FormEvent) {
    e.preventDefault();
    if (!editor || !canEdit) return;
    const d = editor;
    if (!d.content.trim()) { setError('Nhập nội dung tài liệu trước khi lưu.'); return; }
    setBusy(true); setError('');
    let docId = d.id;
    let err: { message: string } | null = null;
    if (docId) {
      const r = await supabase.rpc('ai_kb_document_update', {
        p_document: docId, p_title: d.title.trim(), p_content: d.content,
        p_files: null, p_permission: null, p_trust: d.trust,
      });
      err = r.error;
    } else {
      const r = await supabase.rpc('ai_kb_document_create', {
        p_code: d.code.trim().toLowerCase(), p_title: d.title.trim(), p_category: d.category,
        p_trust: d.trust, p_permission: null, p_branch: null, p_content: d.content, p_files: [],
      });
      err = r.error;
      if (!err && r.data && typeof r.data.id === 'string') docId = r.data.id;
    }
    if (!err && docId) {
      const chunk = await supabase.rpc('ai_kb_chunk_add', {
        p_document: docId, p_seq: 0, p_heading: d.title.trim(), p_body: d.content.trim(),
      });
      err = chunk.error;
    }
    setBusy(false);
    if (err) { setError(err.message); return; }
    setEditor(null); await load();
  }

  async function documentAction(id: string, action: 'publish' | 'archive') {
    if (!canEdit) return;
    const confirmText = action === 'publish'
      ? 'Xuất bản tài liệu này? Phiên bản hiệu lực cũ cùng mã sẽ được lưu trữ.'
      : 'Lưu trữ tài liệu này? Thao tác này không xóa nội dung.';
    if (!window.confirm(confirmText)) return;
    setBusy(true); setError('');
    const { error: err } = action === 'publish'
      ? await supabase.rpc('ai_kb_document_publish', { p_document: id })
      : await supabase.rpc('ai_kb_document_archive', { p_document: id, p_reason: 'Lưu trữ từ Kho tri thức' });
    setBusy(false);
    if (err) setError(err.message); else await load();
  }

  if (!canRead) return <div className="tms-kb-state" role="status">Tài khoản chưa được cấp quyền đọc kho tri thức (ai.kb.read).</div>;

  return (
    <section className="tms-kb">
      <header className="tms-kb-head">
        <div><span className="tms-ai-kicker">TMS INTELLIGENCE · PHASE 02.9</span><h2>Kho tri thức</h2>
          <p>Tài liệu nghiệp vụ có phân quyền, phiên bản và nguồn trích dẫn rõ ràng.</p></div>
        {canEdit && <button className="btn primary" type="button" onClick={() => setEditor({ code: '', title: '', category: categories[0]?.code ?? '', trust: 'chua_xac_minh', content: '' })}>＋ Thêm tài liệu</button>}
      </header>

      <form className="tms-kb-search" onSubmit={(e) => void searchKnowledge(e)}>
        <label className="tms-kb-search-label" htmlFor="tms-kb-query">Tra cứu tri thức</label>
        <div className="tms-kb-search-row"><input id="tms-kb-query" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nhập từ khóa, ví dụ: quy trình xếp xe…" />
          <button className="btn primary" disabled={busy || !query.trim()}>{busy ? 'Đang tìm…' : 'Tìm kiếm'}</button></div>
        <small>Tìm kiếm toàn văn có hỗ trợ bỏ dấu tiếng Việt. Kết quả chỉ gồm tài liệu tài khoản được phép đọc.</small>
      </form>

      {hits.length > 0 && <section className="tms-kb-results" aria-label="Kết quả tra cứu">
        <div className="tms-kb-subhead"><h3>Kết quả tra cứu</h3><span>{hits.length} đoạn phù hợp</span></div>
        {hits.map((h) => <article className="tms-kb-hit" key={h.chunk_id}>
          <div className="tms-kb-hit-meta"><strong>{h.title}</strong><span>{TRUST[h.trust]} · v{h.version}</span></div>
          {h.heading && <b>{h.heading}</b>}<p>{h.body}</p>
          <small>{h.document_code} · {categoryName(h.category)}</small>
        </article>)}
      </section>}
      {query.trim() && !busy && hits.length === 0 && <p className="tms-kb-muted">Chưa có kết quả phù hợp hoặc tài liệu chưa được xuất bản.</p>}

      <section className="tms-kb-library">
        <div className="tms-kb-subhead"><div><h3>Danh mục tài liệu</h3><p>Quản lý tài liệu, trạng thái và phiên bản trong phạm vi nhà xe.</p></div>
          <div className="tms-kb-list-tools"><select aria-label="Lọc trạng thái tài liệu" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">Tất cả trạng thái</option><option value="nhap">Bản nháp</option><option value="hieu_luc">Đang hiệu lực</option><option value="luu_tru">Đã lưu trữ</option>
          </select><button className="btn small" type="button" onClick={() => void load()} disabled={loading}>↻ Làm mới</button></div>
        </div>
        {loading ? <div className="tms-kb-state">Đang tải danh mục…</div>
          : error && documents.length === 0 ? <div className="tms-kb-state tms-kb-error">{error}</div>
            : visible.length === 0 ? <div className="tms-kb-state">Chưa có tài liệu trong danh mục này.</div>
              : <div className="tms-kb-docs">{visible.map((d) => <article className="tms-kb-doc" key={d.id}>
                <div className="tms-kb-doc-main"><div className="tms-kb-doc-title"><strong>{d.title}</strong><span className={`tms-kb-status is-${d.status}`}>{STATUS[d.status]}</span></div>
                  <p>{categoryName(d.category_code)} · {d.code} · Phiên bản {d.version}</p><small>{TRUST[d.trust]} · Cập nhật {new Date(d.updated_at).toLocaleString('vi-VN')}</small></div>
                {canEdit && <div className="tms-kb-actions">
                  {d.status !== 'luu_tru' && <button className="btn small" type="button" onClick={() => void openDocument(d)} disabled={busy}>Sửa nội dung</button>}
                  {d.status === 'nhap' && <button className="btn small primary" type="button" disabled={busy} onClick={() => void documentAction(d.id, 'publish')}>Xuất bản</button>}
                  {d.status !== 'luu_tru' && <button className="btn small" type="button" disabled={busy} onClick={() => void documentAction(d.id, 'archive')}>Lưu trữ</button>}
                </div>}
              </article>)}</div>}
      </section>
      {error && documents.length > 0 && <div className="tms-kb-state tms-kb-error" role="alert">{error}</div>}

      {editor && <div className="tms-ai-modal-backdrop" role="presentation" onClick={() => !busy && setEditor(null)}>
        <form className="tms-ai-modal tms-kb-editor" role="dialog" aria-modal="true" aria-label={editor.id ? 'Sửa tài liệu tri thức' : 'Thêm tài liệu tri thức'}
          onClick={(e) => e.stopPropagation()} onSubmit={(e) => void saveDocument(e)}>
          <header className="tms-ai-modal-head"><h2>{editor.id ? 'Cập nhật tài liệu' : 'Thêm tài liệu tri thức'}</h2>
            <button className="tms-ai-modal-x" type="button" aria-label="Đóng" onClick={() => setEditor(null)}>×</button></header>
          {!editor.id && <label className="tms-ai-field"><span>Mã tài liệu (không dấu, duy nhất theo phiên bản)</span>
            <input required minLength={2} maxLength={60} pattern="[a-z0-9][a-z0-9_-]{1,59}" value={editor.code} onChange={(e) => setEditor({ ...editor, code: e.target.value })} placeholder="quy-trinh-xep-xe" /></label>}
          <label className="tms-ai-field"><span>Tiêu đề</span><input required minLength={3} maxLength={240} value={editor.title} onChange={(e) => setEditor({ ...editor, title: e.target.value })} /></label>
          {!editor.id && <label className="tms-ai-field"><span>Phân loại</span><select required value={editor.category} onChange={(e) => setEditor({ ...editor, category: e.target.value })}>
            {categories.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>}
          <label className="tms-ai-field"><span>Mức độ tin cậy</span><select value={editor.trust} onChange={(e) => setEditor({ ...editor, trust: e.target.value as Draft['trust'] })}>
            <option value="chua_xac_minh">Chưa xác minh</option><option value="tham_khao">Tham khảo</option><option value="chinh_thuc">Chính thức</option></select></label>
          <label className="tms-ai-field"><span>Nội dung tài liệu</span><textarea required rows={9} maxLength={200000} value={editor.content} onChange={(e) => setEditor({ ...editor, content: e.target.value })} placeholder="Nhập nội dung gốc để lưu và lập chỉ mục tra cứu…" /></label>
          <p className="tms-ai-hint">Tài liệu chính thức sẽ ghi nhận người tạo là người xác minh. Nội dung do người dùng cung cấp; AI không tự tạo hoặc tự xác minh tài liệu.</p>
          {error && <p className="tms-kb-error" role="alert">{error}</p>}
          <div className="tms-ai-modal-actions"><button className="btn" type="button" disabled={busy} onClick={() => setEditor(null)}>Hủy</button>
            <button className="btn primary" type="submit" disabled={busy || !editor.content.trim()}>{busy ? 'Đang lưu…' : 'Lưu tài liệu'}</button></div>
        </form>
      </div>}
    </section>
  );
}
