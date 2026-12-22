import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { confirmInApp } from '../lib/confirm';
import { supabase } from '../lib/supabase';
import type { Permissions } from '../lib/permissions';
import { fileUrl, putFile } from '../lib/fileStore';
import { knowledgeDraftScope, knowledgeMimeType, knowledgePath, MAX_KB_FILE, readKnowledgeFile, splitKnowledgeContent, validKnowledgeDraft, type KnowledgeDraft } from '../lib/aiKnowledge';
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
type Draft = KnowledgeDraft;

const TRUST: Record<Document['trust'], string> = {
  chinh_thuc: 'Chính thức', tham_khao: 'Tham khảo', chua_xac_minh: 'Chưa xác minh',
};
const STATUS: Record<Document['status'], string> = { nhap: 'Bản nháp', hieu_luc: 'Đang hiệu lực', luu_tru: 'Đã lưu trữ' };

export function AIKnowledgeBase({ perms, tenantId }: { perms?: Permissions | null; tenantId?: string | null }) {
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
  const [editorDirty, setEditorDirty] = useState(false);
  const draft = useAiDraft<Draft>('knowledge', knowledgeDraftScope(editor?.id), tenantId, validKnowledgeDraft);
  const account = useRef('');
  const initializedAccount = useRef('');
  const appliedScope = useRef('');
  const editorGeneration = useRef(0);
  const editorLatest = useRef<Draft | null>(null);
  editorLatest.current = editor;
  const editorEditable = canEdit && editor?.status !== 'luu_tru';
  const editorOpen = !!editor;
  useEffect(() => { if (editorOpen) return openDialog(); }, [editorOpen]);
  useEffect(() => { markUnsaved('ai-knowledge-editor', editorOpen && editorEditable && editorDirty); return () => { markUnsaved('ai-knowledge-editor', false); }; }, [editorOpen, editorEditable, editorDirty]);
  useEffect(() => {
    const identity = tenantId && draft.owner ? `${tenantId}:${draft.owner}` : '';
    if (account.current && account.current !== identity) { editorGeneration.current++; setEditor(null); setEditorDirty(false); setNotice(''); setUploading(false); appliedScope.current = ''; }
    account.current = identity;
  }, [tenantId, draft.owner]);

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
  useLayoutEffect(() => {
    if (!draft.ready) return;
    const identity = `${tenantId}:${draft.owner}`;
    const firstAccount = initializedAccount.current !== identity;
    if (firstAccount) initializedAccount.current = identity;
    if (appliedScope.current !== draft.key) {
      appliedScope.current = draft.key;
      if (canEdit && draft.restored && ((firstAccount && !editor && !draft.restored.id) || (editor?.id && editor.id === draft.restored.id && !editorDirty))) {
        editorGeneration.current++;
        setEditor(editor?.id ? { ...draft.restored, status: editor.status } : draft.restored); setEditorDirty(true); return;
      }
    }
    if (editorEditable && editor && editorDirty && (editor.title || editor.content || editor.files.length || editor.code)) draft.save(editor);
  }, [canEdit, draft.ready, draft.key, draft.owner, draft.restored, draft.save, editor, editorEditable, editorDirty, tenantId]);

  const visible = useMemo(() => documents.filter((d) => filter === 'all' || d.status === filter), [documents, filter]);
  const categoryName = useCallback((code: string) => categories.find((c) => c.code === code)?.name ?? code, [categories]);

  function changeEditor(patch: Partial<Draft>) {
    if (!draft.ready) return;
    setEditor((old) => old ? { ...old, ...patch } : old);
    setEditorDirty(true);
  }
  function openNew() {
    editorGeneration.current++;
    const saved = draft.read();
    if (saved && !saved.id) { setEditor(saved); setEditorDirty(true); return; }
    setEditor({ code: '', title: '', category: categories[0]?.code ?? '', trust: 'chua_xac_minh', content: '', permission: '', branch: '', files: [] });
    setEditorDirty(false);
  }
  function closeEditor() {
    if (busy || uploading || !draft.ready) return;
    editorGeneration.current++;
    if (editor && !editorDirty && !draft.restored) draft.clear();
    setEditor(null); setEditorDirty(false); setNotice('');
  }
  async function discardEditor() {
    if (busy || uploading || !draft.ready || (editorDirty && !await confirmInApp('Bỏ nháp này? Nội dung chưa lưu trên máy chủ sẽ bị xóa.'))) return;
    editorGeneration.current++;
    draft.clear(); setEditor(null); setEditorDirty(false); setNotice('');
  }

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
    editorGeneration.current++;
    setEditor({ id: d.id, status: d.status, code: d.code, title: d.title, category: d.category_code, trust: d.trust, content: data.content ?? '', permission: data.permission_code ?? '', branch: data.branch_id ?? '', files: Array.isArray(data.files) ? data.files : [] });
    setEditorDirty(false);
  }

  async function saveDocument(e: React.FormEvent) {
    e.preventDefault();
    if (!editor || !editorEditable) return;
    const d = editor;
    if (!d.content.trim()) { setError('Nhập nội dung tài liệu trước khi lưu.'); return; }
    if (d.content.length > 200000) { setError('Nội dung tài liệu tối đa 200.000 ký tự.'); return; }
    setBusy(true); setError('');
    const { data, error: err } = await supabase.rpc('ai_kb_document_save', {
      p_document: d.id ?? null, p_code: d.code.trim().toLowerCase(), p_title: d.title.trim(), p_category: d.category,
      p_trust: d.trust, p_permission: d.permission || null, p_branch: d.branch || null, p_content: d.content, p_files: d.files,
      p_chunks: splitKnowledgeContent(d.content).map((body) => ({ heading: d.title.trim(), body })),
      p_scope_set: true,
    });
    setBusy(false);
    if (err) { setError(err.message); return; }
    if (!data || typeof data.id !== 'string') { setError('Máy chủ chưa xác nhận lưu tài liệu.'); return; }
    editorGeneration.current++;
    draft.clear(); setEditor(null); setEditorDirty(false); await load();
  }

  async function addFiles(files: File[]) {
    if (!files.length || !editor || !editorEditable || !draft.ready) return;
    const generation = editorGeneration.current;
    const current = () => editorGeneration.current === generation;
    setUploading(true); setNotice(''); setError('');
    const session = await supabase.auth.getSession();
    const userId = session.data.session?.user.id;
    const { data: tenant } = await supabase.rpc('my_tenant_id');
    if (!current()) return;
    if (!userId || userId !== draft.owner || typeof tenant !== 'string' || tenant !== tenantId) { setError('Không xác định được nhà xe hoặc tài khoản để tải tệp.'); setUploading(false); return; }
    if (editor.files.length + files.length > 20) { setError('Mỗi tài liệu tối đa 20 tệp.'); setUploading(false); return; }
    for (const file of files) {
      try {
        if (file.size > MAX_KB_FILE) throw new Error('Tệp tối đa 8 MB.');
        const path = knowledgePath(tenant, userId, file.name);
        let uploaded = false;
        const upload = putFile(path, file, knowledgeMimeType(file.name)).then(() => {
          if (!current()) return;
          uploaded = true; setEditorDirty(true); setEditor((old) => old ? { ...old, files: [...new Set([...old.files, path])] } : old);
        }).catch((err) => { if (current()) setError(err instanceof Error ? err.message : 'Không lưu được tệp gốc.'); });
        const read = readKnowledgeFile(file).then((text) => {
          if (!current()) return;
          if (text) {
            if ((editorLatest.current?.content.trim().length ?? 0) + text.length + 2 > 200000) { setError('Tổng nội dung vượt 200.000 ký tự; cần chia nhỏ nội dung.'); return; }
            setEditorDirty(true); setEditor((old) => { if (!old) return old; const content = [old.content.trim(), text].filter(Boolean).join('\n\n'); return content.length > 200000 ? old : { ...old, content }; });
          }
          else setNotice('Không đọc được lớp chữ (có thể là bản scan); nhập nội dung bằng tay để lập chỉ mục.');
        }).catch((err) => { if (current()) setError(err instanceof Error ? err.message : 'Không đọc được nội dung tệp.'); });
        await Promise.all([upload, read]);
        if (current() && uploaded) setNotice((old) => old === 'Không đọc được lớp chữ (có thể là bản scan); nhập nội dung bằng tay để lập chỉ mục.' ? 'Tệp đã lưu nhưng không có lớp chữ (có thể là bản scan); nhập nội dung bằng tay để lập chỉ mục.' : old);
      } catch (err) { if (current()) setError(err instanceof Error ? err.message : 'Không xử lý được tệp.'); }
    }
    if (current()) setUploading(false);
  }

  async function openFile(path: string) {
    const url = await fileUrl(path); if (url) window.open(url, '_blank', 'noopener,noreferrer'); else setError('Không mở được tệp; kiểm tra quyền đọc tài liệu.');
  }

  async function newVersion(d: Document) {
    const saved = draft.read();
    if (saved && !await confirmInApp('Đang có nháp tài liệu mới. Bỏ nháp đó để tạo phiên bản mới?')) return;
    if (saved) draft.clear();
    setBusy(true); setError('');
    const { data, error: err } = await supabase.rpc('ai_kb_document_get', { p_document: d.id });
    setBusy(false);
    if (err || !data) { setError(err?.message ?? 'Không mở được phiên bản gốc.'); return; }
    editorGeneration.current++;
    setEditor({ code: d.code, title: d.title, category: d.category_code, trust: d.trust, content: data.content ?? '', permission: data.permission_code ?? '', branch: data.branch_id ?? '', files: [] });
    setEditorDirty(true);
    setNotice('Phiên bản mới bắt đầu ở trạng thái nháp. Tải lại tệp gốc nếu cần; phiên bản cũ chỉ lưu trữ khi bản mới được xuất bản.');
  }

  async function documentAction(id: string, action: 'publish' | 'archive') {
    if (!canEdit) return;
    const confirmText = action === 'publish'
      ? 'Xuất bản tài liệu này? Phiên bản hiệu lực cũ cùng mã sẽ được lưu trữ.'
      : 'Lưu trữ tài liệu này? Thao tác này không xóa nội dung.';
    if (!await confirmInApp(confirmText)) return;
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
        {canEdit && <button className="btn primary" type="button" disabled={!draft.ready || loading} onClick={openNew}>＋ Thêm tài liệu</button>}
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

      {editor && <div className="tms-ai-modal-backdrop" role="presentation" onClick={closeEditor}>
        <form className="tms-ai-modal tms-kb-editor" role="dialog" aria-modal="true" aria-label={editor.id ? 'Sửa tài liệu tri thức' : 'Thêm tài liệu tri thức'}
          onClick={(e) => e.stopPropagation()} onSubmit={(e) => void saveDocument(e)}>
          <header className="tms-ai-modal-head"><h2>{editor.id ? (editorEditable ? 'Cập nhật tài liệu' : 'Xem tài liệu') : 'Thêm tài liệu tri thức'}</h2>
            <button className="tms-ai-modal-x" type="button" aria-label="Đóng" disabled={busy || uploading || !draft.ready} onClick={closeEditor}>×</button></header>
          {!editor.id && <label className="tms-ai-field"><span>Mã tài liệu (không dấu, duy nhất theo phiên bản)</span>
            <input required minLength={2} maxLength={60} pattern="[a-z0-9][a-z0-9_\-]{1,59}" disabled={!draft.ready} value={editor.code} onChange={(e) => changeEditor({ code: e.target.value })} placeholder="quy-trinh-xep-xe" /></label>}
          <label className="tms-ai-field"><span>Tiêu đề</span><input required minLength={3} maxLength={240} readOnly={!editorEditable} disabled={!draft.ready} value={editor.title} onChange={(e) => changeEditor({ title: e.target.value })} /></label>
          {!editor.id && <label className="tms-ai-field"><span>Phân loại</span><select aria-label="Phân loại" required disabled={!draft.ready} value={editor.category} onChange={(e) => changeEditor({ category: e.target.value })}>
            {categories.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>}
          <label className="tms-ai-field"><span>Mức độ tin cậy</span><select aria-label="Mức độ tin cậy" disabled={!editorEditable || !draft.ready} value={editor.trust} onChange={(e) => changeEditor({ trust: e.target.value as Draft['trust'] })}>
            <option value="chua_xac_minh">Chưa xác minh</option><option value="tham_khao">Tham khảo</option><option value="chinh_thuc">Chính thức</option></select></label>
          {editorEditable && <><label className="tms-ai-field"><span>Quyền đọc bổ sung (không bắt buộc)</span><select aria-label="Quyền đọc bổ sung (không bắt buộc)" disabled={!draft.ready} value={editor.permission} onChange={(e) => changeEditor({ permission: e.target.value })}><option value="">Mọi người có ai.kb.read</option>{permissionCodes.map((code) => <option key={code} value={code}>{code}</option>)}</select></label><label className="tms-ai-field"><span>Giới hạn chi nhánh</span><select aria-label="Giới hạn chi nhánh" disabled={!draft.ready} value={editor.branch} onChange={(e) => changeEditor({ branch: e.target.value })}><option value="">Toàn nhà xe</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label></>}
          {editorEditable && <label className="tms-ai-field"><span>Tải tài liệu (TXT, Markdown, DOCX, PDF có lớp chữ; tối đa 8 MB)</span><input type="file" accept=".txt,.md,.docx,.pdf" multiple disabled={uploading || busy || !draft.ready} onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void addFiles(files); }} /></label>}
          {uploading && <p>Đang tải và xử lý tài liệu…</p>}{notice && <p role="status">{notice}</p>}
          {editor.files.length > 0 && <div><strong>Tệp gốc</strong>{editor.files.map((path) => <div key={path}><button type="button" className="btn small" onClick={() => void openFile(path)}>{path.split('/').pop()}</button></div>)}</div>}
          <label className="tms-ai-field"><span>Nội dung tài liệu</span><textarea required rows={9} maxLength={200000} readOnly={!editorEditable} disabled={!draft.ready} value={editor.content} onChange={(e) => changeEditor({ content: e.target.value })} placeholder="Nhập nội dung gốc để lưu và lập chỉ mục tra cứu…" /></label>
          <p className="tms-ai-hint">Tài liệu chính thức sẽ ghi nhận người tạo là người xác minh. Nội dung do người dùng cung cấp; AI không tự tạo hoặc tự xác minh tài liệu.</p>
          {error && <p className="tms-kb-error" role="alert">{error}</p>}
          <div className="tms-ai-modal-actions"><button className="btn" type="button" disabled={busy || uploading || !draft.ready} onClick={closeEditor}>Đóng</button>
            {editorDirty && <button className="btn" type="button" disabled={busy || uploading || !draft.ready} onClick={discardEditor}>Bỏ nháp</button>}
            {editorEditable && <button className="btn primary" type="submit" disabled={busy || uploading || !draft.ready || !editor.content.trim()}>{busy ? 'Đang lưu…' : 'Lưu tài liệu'}</button>}</div>
        </form>
      </div>}
    </section>
  );
}
