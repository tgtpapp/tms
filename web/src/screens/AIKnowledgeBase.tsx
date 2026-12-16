import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { Permissions } from '../lib/permissions';
import { fileUrl, putFile } from '../lib/fileStore';
import { knowledgeMimeType, knowledgePath, MAX_KB_FILE, readKnowledgeFile, splitKnowledgeContent } from '../lib/aiKnowledge';
import { useAiDraft } from '../lib/aiDraft';
import { markUnsaved, openDialog } from '../lib/safeActivity';

type Category = { code: string; name: string; mo_ta: string | null; nhom: string; sort: number };
type Document = {
  id: string; code: string; title: string; category_code: string; trust: 'chinh_thuc' | 'tham_khao' | 'chua_xac_minh';
  version: number; status: 'nhap' | 'hieu_luc' | 'luu_tru'; updated_at: string; permission_code?: string | null; branch_id?: string | null; files?: string[];
};
type SearchHit = {
  document_id: string; chunk_id: string; title: string; heading: string | null; body: string;
  trust: Document['trust']; category: string; document_code: string; version: number; hang: number;
};
type Draft = { id?: string; status?: Document['status']; code: string; title: string; category: string; trust: Document['trust']; content: string; permission: string; branch: string; files: string[] };

const TRUST: Record<Document['trust'], string> = {
  chinh_thuc: 'Chính thức', tham_khao: 'Tham khảo', chua_xac_minh: 'Chưa xác minh',
};
const STATUS: Record<Document['status'], string> = { nhap: 'Bản nháp', hieu_luc: 'Đang hiệu lực', luu_tru: 'Đã lưu trữ' };

export function AIKnowledgeBase({ perms }: { perms?: Permissions | null }) {
  const canRead = !!perms?.hasAnywhere('ai.kb.read');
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
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [permissionCodes, setPermissionCodes] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState('');
  const draft = useAiDraft<Draft>('knowledge');
  const restoredOnce = useRef(false);
  const editorEditable = canEdit && editor?.status !== 'luu_tru';
  const editorOpen = !!editor;
  useEffect(() => { if (editorOpen) return openDialog(); }, [editorOpen]);
  useEffect(() => { markUnsaved('ai-knowledge-editor', editorOpen && editorEditable && !!(editor?.title || editor?.content || editor?.files.length)); return () => { markUnsaved('ai-knowledge-editor', false); }; }, [editorOpen, editorEditable, editor?.title, editor?.content, editor?.files.length]);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [cats, docs] = await Promise.all([
      supabase.from('ai_kb_categories').select('code,name,mo_ta,nhom,sort').order('sort'),
      supabase.from('ai_kb_documents').select('id,code,title,category_code,trust,version,status,updated_at,permission_code,branch_id,files').order('updated_at', { ascending: false }).limit(200),
    ]);
    if (cats.error || docs.error) setError(cats.error?.message ?? docs.error?.message ?? 'Không tải được kho tri thức.');
    else { setCategories((cats.data ?? []) as Category[]); setDocuments((docs.data ?? []) as Document[]); }
    setLoading(false);
  }, []);

  useEffect(() => { if (canRead) void load(); else setLoading(false); }, [canRead, load]);
  useEffect(() => { if (canEdit) { void supabase.from('branches').select('id,name').order('name').then(({data}) => setBranches((data ?? []) as typeof branches)); void supabase.rpc('my_permissions').then(({data}) => setPermissionCodes([...new Set((Array.isArray(data) ? data : []).map((r: {permission_code?: string}) => r.permission_code).filter(Boolean) as string[])])); } }, [canEdit]);
  useEffect(() => {
    if (!draft.ready) { if (restoredOnce.current) { setEditor(null); setNotice(''); } restoredOnce.current = false; return; }
    if (!canEdit || restoredOnce.current) return;
    restoredOnce.current = true;
    if (draft.restored && !editor) setEditor(draft.restored);
  }, [canEdit, draft.ready, draft.restored, editor]);
  useEffect(() => { if (editorEditable && editor && (editor.title || editor.content || editor.files.length)) draft.save(editor); }, [editorEditable, editor, draft.save]);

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

  async function openDocument(d: Document) {
    setBusy(true); setError('');
    const { data, error: err } = await supabase.rpc('ai_kb_document_get', { p_document: d.id });
    setBusy(false);
    if (err || !data) { setError(err?.message ?? 'Không đọc được nội dung tài liệu.'); return; }
    setEditor({ id: d.id, status: d.status, code: d.code, title: d.title, category: d.category_code, trust: d.trust, content: data.content ?? '', permission: data.permission_code ?? '', branch: data.branch_id ?? '', files: Array.isArray(data.files) ? data.files : [] });
  }

  async function saveDocument(e: React.FormEvent) {
    e.preventDefault();
    if (!editor || !editorEditable) return;
    const d = editor;
    if (!d.content.trim()) { setError('Nhập nội dung tài liệu trước khi lưu.'); return; }
    setBusy(true); setError('');
    let docId = d.id;
    let err: { message: string } | null = null;
    if (docId) {
      const r = await supabase.rpc('ai_kb_document_update', {
        p_document: docId, p_title: d.title.trim(), p_content: d.content,
        p_files: d.files, p_permission: d.permission || null, p_trust: d.trust,
      });
      err = r.error;
    } else {
      const r = await supabase.rpc('ai_kb_document_create', {
        p_code: d.code.trim().toLowerCase(), p_title: d.title.trim(), p_category: d.category,
        p_trust: d.trust, p_permission: d.permission || null, p_branch: d.branch || null, p_content: d.content, p_files: d.files,
      });
      err = r.error;
      if (!err && r.data && typeof r.data.id === 'string') { docId = r.data.id; setEditor((old) => old ? { ...old, id: docId } : old); }
    }
    if (!err && docId) {
      const scope = await supabase.rpc('ai_kb_document_scope', { p_document: docId, p_permission: d.permission || null, p_branch: d.branch || null });
      err = scope.error;
      if (!err) { const chunk = await supabase.rpc('ai_kb_document_chunks_replace', { p_document: docId, p_chunks: splitKnowledgeContent(d.content).map((body) => ({ heading: d.title.trim(), body })) }); err = chunk.error; }
    }
    setBusy(false);
    if (err) { setError(err.message); return; }
    draft.clear(); setEditor(null); await load();
  }

  async function addFiles(files: File[]) {
    if (!files.length || !editor || !editorEditable) return;
    setUploading(true); setNotice(''); setError('');
    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    const { data: tenant } = await supabase.rpc('my_tenant_id');
    if (!userId || typeof tenant !== 'string') { setError('Không xác định được nhà xe hoặc tài khoản để tải tệp.'); setUploading(false); return; }
    if (editor.files.length + files.length > 20) { setError('Mỗi tài liệu tối đa 20 tệp.'); setUploading(false); return; }
    for (const file of files) {
      try {
        if (file.size > MAX_KB_FILE) throw new Error('Tệp tối đa 8 MB.');
        const path = knowledgePath(tenant, userId, file.name);
        let uploaded = false;
        const upload = putFile(path, file, knowledgeMimeType(file.name)).then(() => {
          uploaded = true; setEditor((old) => old ? { ...old, files: [...new Set([...old.files, path])] } : old);
        }).catch((err) => { setError(err instanceof Error ? err.message : 'Không lưu được tệp gốc.'); });
        const read = readKnowledgeFile(file).then((text) => {
          if (text) setEditor((old) => { if (!old) return old; const content = [old.content.trim(), text].filter(Boolean).join('\n\n'); if (content.length > 200000) { setError('Tổng nội dung vượt 200.000 ký tự; cần chia nhỏ nội dung.'); return old; } return { ...old, content }; });
          else setNotice('Không đọc được lớp chữ (có thể là bản scan); nhập nội dung bằng tay để lập chỉ mục.');
        }).catch((err) => { setError(err instanceof Error ? err.message : 'Không đọc được nội dung tệp.'); });
        await Promise.all([upload, read]);
        if (uploaded) setNotice((old) => old === 'Không đọc được lớp chữ (có thể là bản scan); nhập nội dung bằng tay để lập chỉ mục.' ? 'Tệp đã lưu nhưng không có lớp chữ (có thể là bản scan); nhập nội dung bằng tay để lập chỉ mục.' : old);
      } catch (err) { setError(err instanceof Error ? err.message : 'Không xử lý được tệp.'); }
    }
    setUploading(false);
  }

  async function openFile(path: string) {
    const url = await fileUrl(path); if (url) window.open(url, '_blank', 'noopener,noreferrer'); else setError('Không mở được tệp; kiểm tra quyền đọc tài liệu.');
  }

  async function newVersion(d: Document) {
    setBusy(true); setError('');
    const { data, error: err } = await supabase.rpc('ai_kb_document_get', { p_document: d.id });
    setBusy(false);
    if (err || !data) { setError(err?.message ?? 'Không mở được phiên bản gốc.'); return; }
    setEditor({ code: d.code, title: d.title, category: d.category_code, trust: d.trust, content: data.content ?? '', permission: data.permission_code ?? '', branch: data.branch_id ?? '', files: [] });
    setNotice('Phiên bản mới bắt đầu ở trạng thái nháp. Tải lại tệp gốc nếu cần; phiên bản cũ chỉ lưu trữ khi bản mới được xuất bản.');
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
        {canEdit && <button className="btn primary" type="button" onClick={() => setEditor({ code: '', title: '', category: categories[0]?.code ?? '', trust: 'chua_xac_minh', content: '', permission: '', branch: '', files: [] })}>＋ Thêm tài liệu</button>}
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
                <div className="tms-kb-actions">
                  <button className="btn small" type="button" onClick={() => void openDocument(d)} disabled={busy}>{canEdit && d.status !== 'luu_tru' ? 'Sửa nội dung' : 'Xem nội dung'}</button>
                  {canEdit && <>
                  {d.status === 'nhap' && <button className="btn small primary" type="button" disabled={busy} onClick={() => void documentAction(d.id, 'publish')}>Xuất bản</button>}
                  {d.status !== 'luu_tru' && <button className="btn small" type="button" disabled={busy} onClick={() => void documentAction(d.id, 'archive')}>Lưu trữ</button>}
                  <button className="btn small" type="button" disabled={busy} onClick={() => void newVersion(d)}>Tạo phiên bản mới</button>
                  </>}</div>
              </article>)}</div>}
      </section>
      {error && documents.length > 0 && <div className="tms-kb-state tms-kb-error" role="alert">{error}</div>}

      {editor && <div className="tms-ai-modal-backdrop" role="presentation" onClick={() => !busy && setEditor(null)}>
        <form className="tms-ai-modal tms-kb-editor" role="dialog" aria-modal="true" aria-label={editor.id ? 'Sửa tài liệu tri thức' : 'Thêm tài liệu tri thức'}
          onClick={(e) => e.stopPropagation()} onSubmit={(e) => void saveDocument(e)}>
          <header className="tms-ai-modal-head"><h2>{editor.id ? (editorEditable ? 'Cập nhật tài liệu' : 'Xem tài liệu') : 'Thêm tài liệu tri thức'}</h2>
            <button className="tms-ai-modal-x" type="button" aria-label="Đóng" onClick={() => setEditor(null)}>×</button></header>
          {!editor.id && <label className="tms-ai-field"><span>Mã tài liệu (không dấu, duy nhất theo phiên bản)</span>
            <input required minLength={2} maxLength={60} pattern="[a-z0-9][a-z0-9_-]{1,59}" value={editor.code} onChange={(e) => setEditor({ ...editor, code: e.target.value })} placeholder="quy-trinh-xep-xe" /></label>}
          <label className="tms-ai-field"><span>Tiêu đề</span><input required minLength={3} maxLength={240} readOnly={!editorEditable} value={editor.title} onChange={(e) => setEditor({ ...editor, title: e.target.value })} /></label>
          {!editor.id && <label className="tms-ai-field"><span>Phân loại</span><select aria-label="Phân loại" required value={editor.category} onChange={(e) => setEditor({ ...editor, category: e.target.value })}>
            {categories.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>}
          <label className="tms-ai-field"><span>Mức độ tin cậy</span><select aria-label="Mức độ tin cậy" disabled={!editorEditable} value={editor.trust} onChange={(e) => setEditor({ ...editor, trust: e.target.value as Draft['trust'] })}>
            <option value="chua_xac_minh">Chưa xác minh</option><option value="tham_khao">Tham khảo</option><option value="chinh_thuc">Chính thức</option></select></label>
          {editorEditable && <><label className="tms-ai-field"><span>Quyền đọc bổ sung (không bắt buộc)</span><select aria-label="Quyền đọc bổ sung (không bắt buộc)" value={editor.permission} onChange={(e) => setEditor({ ...editor, permission: e.target.value })}><option value="">Mọi người có ai.kb.read</option>{permissionCodes.map((code) => <option key={code} value={code}>{code}</option>)}</select></label><label className="tms-ai-field"><span>Giới hạn chi nhánh</span><select aria-label="Giới hạn chi nhánh" value={editor.branch} onChange={(e) => setEditor({ ...editor, branch: e.target.value })}><option value="">Toàn nhà xe</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label></>}
          {editorEditable && <label className="tms-ai-field"><span>Tải tài liệu (TXT, Markdown, DOCX, PDF có lớp chữ; tối đa 8 MB)</span><input type="file" accept=".txt,.md,.docx,.pdf" multiple disabled={uploading || busy} onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void addFiles(files); }} /></label>}
          {uploading && <p>Đang tải và xử lý tài liệu…</p>}{notice && <p role="status">{notice}</p>}
          {editor.files.length > 0 && <div><strong>Tệp gốc</strong>{editor.files.map((path) => <div key={path}><button type="button" className="btn small" onClick={() => void openFile(path)}>{path.split('/').pop()}</button></div>)}</div>}
          <label className="tms-ai-field"><span>Nội dung tài liệu</span><textarea required rows={9} maxLength={200000} readOnly={!editorEditable} value={editor.content} onChange={(e) => setEditor({ ...editor, content: e.target.value })} placeholder="Nhập nội dung gốc để lưu và lập chỉ mục tra cứu…" /></label>
          <p className="tms-ai-hint">Tài liệu chính thức sẽ ghi nhận người tạo là người xác minh. Nội dung do người dùng cung cấp; AI không tự tạo hoặc tự xác minh tài liệu.</p>
          {error && <p className="tms-kb-error" role="alert">{error}</p>}
          <div className="tms-ai-modal-actions"><button className="btn" type="button" disabled={busy} onClick={() => { if (!editor.content.trim() && !editor.title.trim() && !editor.files.length) draft.clear(); setEditor(null); }}>Đóng</button>
            {editorEditable && <button className="btn primary" type="submit" disabled={busy || uploading || !editor.content.trim()}>{busy ? 'Đang lưu…' : 'Lưu tài liệu'}</button>}</div>
        </form>
      </div>}
    </section>
  );
}
