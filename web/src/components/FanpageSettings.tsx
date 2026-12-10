// Fanpage Facebook của nhà xe: kết nối Fanpage, duyệt bài đăng, trả lời tin nhắn / bình luận, câu trả lời mẫu.
import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { errMsg, rpc, supabase } from '../lib/supabase';
import { fanpageCall, fanpageConnectUrl, fromVnInput, toVnInput } from '../lib/fanpage';
import { useToast } from '../lib/toast';

interface Status { connected: boolean; page_name: string | null; connected_at: string | null }
interface MarketingEvent {
  id: string; title: string; summary: string; start_date: string; end_date: string | null;
  province: string; venue: string | null; source_name: string; source_url: string;
  route_names: string[]; demand_analysis: string | null; post_idea: string | null;
  post_draft: string | null; banner_brief: string | null; plan_provider: string | null; status: 'cho_duyet' | 'da_duyet';
}
interface Post { id: string; kind: 'tuan' | 'tay'; soan_boi: 'ai' | 'mau'; status: string; content: string; photos: string[]; scheduled_for: string; published_at: string | null; error: string | null }
interface Inbox { id: string; channel: 'tin_nhan' | 'binh_luan'; sender_name: string | null; message: string; state: string; reply: string | null; reply_error: string | null; received_at: string }
interface Qa { id: string; question: string; answer: string; status: string; hits: number }
interface PageOpt { id: string; name: string }
interface AppStatus {
  source: 'rieng' | 'nen_tang' | 'chua_co'; app_id: string | null; has_secret: boolean; verify_token: string | null;
  callback_url: string; connected: boolean; connected_app: string | null;
}

const POST_STATUS: Record<string, string> = { nhap: 'Nháp', da_duyet: 'Đã duyệt, chờ đến giờ', da_dang: 'Đã đăng', bo_qua: 'Bỏ qua', loi: 'Lỗi' };
const INBOX_STATE: Record<string, string> = {
  cho_duyet: 'Chờ trả lời', cho_gui: 'Chờ gửi', tu_dong_tra: 'Tự động trả', da_tra: 'Đã trả', bo_qua: 'Bỏ qua', loi: 'Lỗi',
};
const QA_STATUS: Record<string, string> = { da_duyet: 'Đang dùng', cho_duyet: 'Chờ duyệt', tu_choi: 'Đã tắt' };
const t = (iso: string) => new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hour12: false });

export function FanpageSettings({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const [st, setSt] = useState<Status | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [inbox, setInbox] = useState<Inbox[]>([]);
  const [qa, setQa] = useState<Qa[]>([]);
  const [events, setEvents] = useState<MarketingEvent[]>([]);
  const [eventDrafts, setEventDrafts] = useState<Record<string, { content: string; when: string }>>({});
  const [busy, setBusy] = useState(false);
  const [pages, setPages] = useState<{ state: string; list: PageOpt[] } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { content: string; when: string }>>({});
  const [replies, setReplies] = useState<Record<string, { text: string; keep: boolean }>>({});
  const [newPost, setNewPost] = useState({ content: '', when: '' });
  const [app, setApp] = useState<AppStatus | null>(null);
  const [appForm, setAppForm] = useState({ app_id: '', app_secret: '' });

  const load = useCallback(async () => {
    try {
      const [s, p, i, q, ev] = await Promise.all([
        rpc<Status | null>('fanpage_status'),
        supabase.from('fanpage_posts').select('id, kind, soan_boi, status, content, photos, scheduled_for, published_at, error')
          .in('status', ['nhap', 'da_duyet', 'loi', 'da_dang']).order('scheduled_for', { ascending: false }).limit(20),
        supabase.from('fanpage_inbox').select('id, channel, sender_name, message, state, reply, reply_error, received_at')
          .in('state', ['cho_duyet', 'cho_gui', 'tu_dong_tra', 'da_tra', 'loi']).order('received_at', { ascending: false }).limit(30),
        supabase.from('fanpage_qa').select('id, question, answer, status, hits').order('updated_at', { ascending: false }).limit(50),
        supabase.from('marketing_events').select('id,title,summary,start_date,end_date,province,venue,source_name,source_url,route_names,demand_analysis,post_idea,post_draft,banner_brief,plan_provider,status')
          .in('status', ['cho_duyet', 'da_duyet']).order('start_date').limit(20),
      ]);
      if (!s) return;   // không có quyền xem
      setSt(s);
      setPosts((p.data ?? []) as Post[]);
      setInbox((i.data ?? []) as Inbox[]);
      setQa((q.data ?? []) as Qa[]);
      if (ev.error) throw ev.error;
      setEvents((ev.data ?? []) as MarketingEvent[]);
      if (canEdit) {
        const a = await fanpageCall<AppStatus>({ action: 'app_status' });
        setApp(a);
        setAppForm((f) => (f.app_id ? f : { app_id: a.source === 'rieng' ? a.app_id ?? '' : '', app_secret: '' }));
      }
    } catch (e) {
      toast('error', errMsg(e));
    }
  }, [toast, canEdit]);

  useEffect(() => {
    // Meta chuyển về app sau khi nhà xe cấp quyền: chọn Fanpage cần kết nối
    const u = new URL(window.location.href);
    const r = u.searchParams.get('fanpage');
    const state = u.searchParams.get('fanpage_state');
    if (r) {
      const msg: Record<string, [('ok' | 'error'), string]> = {
        chon: ['ok', 'Chọn Fanpage để kết nối'],
        huy: ['error', 'Chưa cấp quyền cho Fanpage'],
        het_han: ['error', 'Phiên kết nối đã hết hạn, bấm Kết nối lại'],
        khong_co_trang: ['error', 'Tài khoản này chưa quản trị Fanpage nào'],
      };
      const [k, text] = msg[r] ?? ['error', 'Kết nối Fanpage không thành công, hãy thử lại'];
      toast(k, text);
      u.searchParams.delete('fanpage');
      u.searchParams.delete('fanpage_state');
      window.history.replaceState(null, '', u.toString());
      if (r === 'chon' && state) {
        void fanpageCall<PageOpt[]>({ action: 'pages', state })
          .then((list) => setPages({ state, list }))
          .catch((e) => toast('error', errMsg(e)));
      }
    }
    void load();
  }, [load, toast]);

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    try {
      await fn();
      if (ok) toast('ok', ok);
      await load();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    setBusy(true);
    try {
      window.location.href = await fanpageConnectUrl();
    } catch (e) {
      toast('error', errMsg(e));
      setBusy(false);
    }
  }

  const draftOf = (p: Post) => drafts[p.id] ?? { content: p.content, when: toVnInput(p.scheduled_for) };
  const setDraft = (p: Post, patch: Partial<{ content: string; when: string }>) =>
    setDrafts({ ...drafts, [p.id]: { ...draftOf(p), ...patch } });

  async function savePost(p: Post | null, content: string, when: string, approve: boolean) {
    const at = fromVnInput(when);
    if (!at) throw new Error('Chọn giờ đăng');
    await rpc('set_fanpage_post', { p_id: p?.id ?? null, p_content: content, p_photos: p?.photos ?? [], p_scheduled_for: at, p_approve: approve });
  }

  /** Bỏ nháp đã lưu của một dòng (sau khi lưu xong) */
function clearDraft<V>(set: Dispatch<SetStateAction<Record<string, V>>>, id: string) {
  set((prev) => {
    const next = { ...prev };
    delete next[id];
    return next;
  });
}

const pending = inbox.filter((m) => m.state === 'cho_duyet' || m.state === 'loi');

  const [postView, setPostView] = useState<'calendar' | 'list'>('calendar');
  const groupedPosts = posts.reduce<Record<string, Post[]>>((groups, post) => {
    const day = toVnInput(post.scheduled_for).slice(0, 10);
    (groups[day] ??= []).push(post);
    return groups;
  }, {});
  const postDays = Object.keys(groupedPosts).sort();
  const renderPost = (p: Post) => {
    const d = draftOf(p);
    const editable = canEdit && (p.status === 'nhap' || p.status === 'da_duyet' || p.status === 'loi');
    return (
      <li key={p.id} className="item small">
        <div className="item-head">
          <span>{p.kind === 'tuan' ? 'Bài tuần' : 'Bài soạn tay'}{p.kind === 'tuan' ? (p.soan_boi === 'ai' ? ' (AI soạn, cần duyệt)' : ' (bài mẫu)') : ''} · {toVnInput(p.scheduled_for).replace('T', ' ')} · {p.photos.length} ảnh</span>
          <span className={`badge ${p.status === 'loi' ? 'locked' : p.status === 'da_dang' ? '' : 'warn-badge'}`}>{POST_STATUS[p.status] ?? p.status}</span>
        </div>
        {editable ? (
          <>
            <textarea rows={6} maxLength={2000} value={d.content} onChange={(e) => setDraft(p, { content: e.target.value })} />
            <input type="datetime-local" value={d.when} onChange={(e) => setDraft(p, { when: e.target.value })} />
            {p.error && <p className="small muted">Lỗi: {p.error}</p>}
            <div className="actions">
              <button className="btn small primary" disabled={busy} onClick={() => void run(async () => {
                await savePost(p, d.content, d.when, true);
                clearDraft(setDrafts, p.id);
              }, 'Đã duyệt bài')}>Duyệt</button>
              <button className="btn small" disabled={busy} onClick={() => void run(async () => {
                await savePost(p, d.content, d.when, false);
                clearDraft(setDrafts, p.id);
              }, 'Đã lưu nháp')}>Lưu nháp</button>
              <button className="btn small link" disabled={busy} onClick={() => void run(() => rpc('skip_fanpage_post', { p_id: p.id }), 'Đã bỏ bài')}>Bỏ qua</button>
            </div>
          </>
        ) : (
          <p style={{ whiteSpace: 'pre-wrap' }}>{p.content}</p>
        )}
      </li>
    );
  };


  return (
    <section className="card form">
      <h2>Fanpage Facebook</h2>
      {!st && <p className="muted">Đang tải…</p>}

      {canEdit && app && (
        <>
          <h3>Ứng dụng Meta</h3>
          {app.source === 'rieng' && <p className="small">Đang dùng ứng dụng riêng của nhà xe, App ID <b>{app.app_id}</b>.</p>}
          {app.source === 'nen_tang' && <p className="small">Đang dùng ứng dụng của nền tảng. Nếu nhà xe muốn dùng ứng dụng Meta riêng của mình, nhập bên dưới.</p>}
          {app.source === 'chua_co' && <p className="small">Chưa có ứng dụng Meta. Nhập App ID và App Secret của ứng dụng bên dưới.</p>}
          {app.source === 'rieng' && (
            <div className="small">
              <p>Dán vào Meta: <b>Callback URL</b> và <b>Valid OAuth Redirect URI</b></p>
              <p><code>{app.callback_url}</code></p>
              <p><b>Verify token</b> (ô Verify token của Webhooks): <code>{app.verify_token}</code></p>
            </div>
          )}
          <ol className="small muted">
            <li>Trên developers.facebook.com, tạo ứng dụng loại Business, thêm Facebook Login và Webhooks.</li>
            <li>Facebook Login › Cài đặt: dán Callback URL vào Valid OAuth Redirect URI.</li>
            <li>Webhooks › đối tượng Page: dán Callback URL và Verify token; bật trường messages và feed.</li>
            <li>Cài đặt › Cơ bản: lấy App ID và App Secret rồi nhập bên dưới.</li>
            <li>Thêm quản trị viên Fanpage làm vai trò trên ứng dụng (khi ứng dụng còn ở chế độ phát triển).</li>
          </ol>
          <label>App ID
            <input inputMode="numeric" value={appForm.app_id} onChange={(e) => setAppForm({ ...appForm, app_id: e.target.value.trim() })} />
          </label>
          <label>App Secret
            <input type="password" autoComplete="off" value={appForm.app_secret}
              placeholder={app.has_secret ? 'Đã lưu. Để trống nếu không đổi' : 'Dán App Secret'}
              onChange={(e) => setAppForm({ ...appForm, app_secret: e.target.value.trim() })} />
          </label>
          <div className="actions">
            <button className="btn primary" disabled={busy || !appForm.app_id || (!appForm.app_secret && !app.has_secret)} onClick={() => {
              const f = appForm;
              void run(async () => {
                await fanpageCall({ action: 'app_save', app_id: f.app_id, app_secret: f.app_secret });
                setAppForm({ app_id: f.app_id, app_secret: '' });
              }, 'Đã lưu ứng dụng Meta');
            }}>Lưu ứng dụng Meta</button>
            {app.source === 'rieng' && (
              <button className="btn small link" disabled={busy} onClick={() => void run(async () => {
                await fanpageCall({ action: 'app_clear' });
                setAppForm({ app_id: '', app_secret: '' });
              }, 'Đã bỏ ứng dụng riêng, dùng ứng dụng của nền tảng')}>Bỏ ứng dụng riêng</button>
            )}
          </div>
          {app.connected && <p className="small muted">Đang kết nối Fanpage. Ngắt kết nối trước khi đổi hoặc bỏ ứng dụng Meta.</p>}
        </>
      )}

      {st && (st.connected ? (
        <div className="item-head">
          <p>Đã kết nối <b>{st.page_name || 'Fanpage'}</b>{st.connected_at ? ` từ ${t(st.connected_at)}` : ''}</p>
          {canEdit && <button className="btn small link" disabled={busy} onClick={() => void run(() => fanpageCall({ action: 'disconnect' }), 'Đã ngắt kết nối Fanpage')}>Ngắt kết nối</button>}
        </div>
      ) : (
        <>
          <p className="small muted">Chưa kết nối Fanpage. Nhà xe cần quyền quản trị Fanpage trên Facebook.</p>
          {canEdit && <div className="actions"><button className="btn primary" disabled={busy} onClick={() => void connect()}>Kết nối Fanpage</button></div>}
        </>
      ))}

      {pages && (
        <div>
          <h3>Chọn Fanpage</h3>
          <ul className="list">
            {pages.list.map((p) => (
              <li key={p.id} className="item">
                <div className="item-head">
                  <span>{p.name}</span>
                  <button className="btn small primary" disabled={busy} onClick={() => void run(async () => {
                    await fanpageCall({ action: 'pick', state: pages.state, page_id: p.id });
                    setPages(null);
                  }, 'Đã kết nối Fanpage')}>Chọn</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {st?.connected && (
        <>
          <h3>Bài đăng</h3>
          <p className="small muted">Mỗi tuần soạn 2 bài từ giá vé, giờ chạy và loại xe của nhà xe. Bài chỉ đăng khi đã duyệt.</p>
          {canEdit && (
            <div className="actions">
              <button className="btn small" disabled={busy} onClick={() => void run(async () => {
                const r = await fanpageCall<{ found: number; saved: number; reason?: string }>({ action: 'research_events' });
                toast(r.saved ? 'ok' : 'error', r.saved ? 'Đã tìm thấy ' + r.found + ' sự kiện, thêm ' + r.saved + ' ý tưởng chờ duyệt' : (r.reason ?? 'Chưa có sự kiện phù hợp'));
              })}>Tìm sự kiện trước 7 ngày</button>
              <button className="btn small" disabled={busy} onClick={() => void run(async () => {
                const r = await fanpageCall<{ made: number; reason?: string }>({ action: 'draft_week' });
                toast(r.made ? 'ok' : 'error', r.made ? `Đã soạn ${r.made} bài, chờ duyệt` : (r.reason ?? 'Không soạn được bài'));
              })}>Soạn bài tuần này</button>
              <button className="btn small" disabled={busy} onClick={() => void run(async () => {
                const r = await fanpageCall<{ sent: number; failed: number; published: number }>({ action: 'send_now' });
                toast(r.failed ? 'error' : 'ok', `Đã gửi ${r.sent} trả lời, đăng ${r.published} bài${r.failed ? `, ${r.failed} lỗi` : ''}`);
              })}>Gửi ngay</button>
            </div>
          )}
          <h3>AI Marketing · Sự kiện theo tuyến xe</h3>
          <p className="small muted">Tìm sự kiện trong khoảng 7–14 ngày tới trên tỉnh/thành thuộc điểm dừng tuyến đang hoạt động. Cần có Gemini Search được đánh dấu free:true trong cấu hình AI; hệ thống không tự gọi API có thể tính phí. Mỗi ý tưởng kèm nguồn; quản lý duyệt trước khi tạo bài nháp. Không tự đăng và không tự tạo ảnh banner.</p>
          {events.length === 0 ? <p className="small muted">Chưa có sự kiện chờ duyệt. Bấm “Tìm sự kiện trước 7 ngày” để kiểm tra ngay.</p> : (
            <ul className="list">
              {events.map((ev) => {
                const draft = eventDrafts[ev.id] ?? {
                  content: ev.post_draft ?? '',
                  when: (() => { const d = new Date(); d.setDate(d.getDate() + 1); return toVnInput(d.toISOString()); })(),
                };
                return <li key={ev.id} className="item">
                  <div className="item-head">
                    <b>{ev.title}</b>
                    <span className={ev.status === 'da_duyet' ? 'badge' : 'badge warn-badge'}>{ev.status === 'da_duyet' ? 'Đã duyệt ý tưởng' : 'Chờ duyệt'}</span>
                  </div>
                  <p className="small">{ev.province}{ev.venue ? ' · ' + ev.venue : ''} · {ev.start_date}{ev.end_date && ev.end_date !== ev.start_date ? ' – ' + ev.end_date : ''}</p>
                  <p className="small">{ev.summary}</p>
                  <p className="small"><b>Tuyến liên quan:</b> {ev.route_names.join(', ')}</p>
                  {ev.demand_analysis && <p className="small"><b>Phân tích cơ hội:</b> {ev.demand_analysis}</p>}
                  {ev.post_idea && <p className="small"><b>Góc nội dung:</b> {ev.post_idea}</p>}
                  <p className="small"><b>Nguồn:</b> {ev.source_name} · <a href={ev.source_url} target="_blank" rel="noopener noreferrer">Xem thông tin gốc</a></p>
                  {ev.banner_brief && <p className="small muted"><b>Gợi ý banner (chưa tạo ảnh):</b> {ev.banner_brief}</p>}
                  {ev.plan_provider && <p className="small muted">Phân tích bởi: {ev.plan_provider}</p>}
                  {ev.status === 'cho_duyet' && canEdit && <div className="actions">
                    <button className="btn small primary" disabled={busy} onClick={() => void run(() => rpc('review_marketing_event', { p_event_id: ev.id, p_status: 'da_duyet' }), 'Đã duyệt ý tưởng sự kiện')}>Duyệt ý tưởng</button>
                    <button className="btn small link" disabled={busy} onClick={() => void run(() => rpc('review_marketing_event', { p_event_id: ev.id, p_status: 'bo_qua' }), 'Đã bỏ qua sự kiện')}>Bỏ qua</button>
                  </div>}
                  {ev.status === 'da_duyet' && canEdit && <>
                    <label className="small">Bài đăng nháp (có thể chỉnh sửa)
                      <textarea rows={5} maxLength={2000} value={draft.content} onChange={(e) => setEventDrafts((v) => ({ ...v, [ev.id]: { ...draft, content: e.target.value } }))} />
                    </label>
                    <label className="small">Thời gian dự kiến đăng
                      <input type="datetime-local" value={draft.when} onChange={(e) => setEventDrafts((v) => ({ ...v, [ev.id]: { ...draft, when: e.target.value } }))} />
                    </label>
                    <button className="btn small primary" disabled={busy || !draft.content.trim() || !fromVnInput(draft.when)} onClick={() => void run(async () => {
                      const at = fromVnInput(draft.when);
                      if (!at) throw new Error('Chọn thời gian đăng hợp lệ');
                      await rpc('create_event_fanpage_draft', { p_event_id: ev.id, p_content: draft.content, p_scheduled_for: at });
                      setEventDrafts((v) => { const n = { ...v }; delete n[ev.id]; return n; });
                    }, 'Đã tạo bài nháp Fanpage, cần duyệt lịch đăng')}>Tạo bài nháp Fanpage</button>
                  </>}
                </li>;
              })}
            </ul>
          )}

          {posts.length === 0 ? <p className="muted">Chưa có bài.</p> : (
            <>
              <div className="actions" role="group" aria-label="Cách xem lịch bài đăng">
                <button type="button" className={postView === 'calendar' ? 'btn small primary' : 'btn small'} aria-pressed={postView === 'calendar'} onClick={() => setPostView('calendar')}>Lịch đăng</button>
                <button type="button" className={postView === 'list' ? 'btn small primary' : 'btn small'} aria-pressed={postView === 'list'} onClick={() => setPostView('list')}>Danh sách</button>
              </div>
              {postView === 'calendar' ? (
                <div className="list">
                  {postDays.map((day) => (
                    <section key={day} className="item">
                      <h4>{new Date(`${day}T00:00:00+07:00`).toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' })}</h4>
                      <ul className="list">{groupedPosts[day]!.sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for)).map(renderPost)}</ul>
                    </section>
                  ))}
                </div>
              ) : (
                <ul className="list">{[...posts].sort((a, b) => b.scheduled_for.localeCompare(a.scheduled_for)).map(renderPost)}</ul>
              )}
            </>
          )}

          {canEdit && (
            <>
              <h3>Soạn bài mới</h3>
              <textarea rows={4} maxLength={2000} placeholder="Nội dung bài" value={newPost.content} onChange={(e) => setNewPost({ ...newPost, content: e.target.value })} />
              <input type="datetime-local" value={newPost.when} onChange={(e) => setNewPost({ ...newPost, when: e.target.value })} />
              <div className="actions">
                <button className="btn primary" disabled={busy || !newPost.content.trim()} onClick={() => void run(async () => {
                  await savePost(null, newPost.content, newPost.when, true);
                  setNewPost({ content: '', when: '' });
                }, 'Đã đặt lịch bài')}>Duyệt và đặt lịch</button>
                <button className="btn" disabled={busy || !newPost.content.trim()} onClick={() => void run(async () => {
                  await savePost(null, newPost.content, newPost.when, false);
                  setNewPost({ content: '', when: '' });
                }, 'Đã lưu nháp')}>Lưu nháp</button>
              </div>
            </>
          )}

          <h3>Tin nhắn và bình luận ({pending.length} chờ trả lời)</h3>
          <p className="small muted">Bot tự trả lời giá vé, hotline, địa chỉ và các câu mẫu đã duyệt. Câu khác hiện ở đây để nhân viên trả lời.</p>
          {inbox.length === 0 && <p className="muted">Chưa có tin.</p>}
          <ul className="list">
            {inbox.map((m) => {
              const r = replies[m.id] ?? { text: '', keep: false };
              const open = canEdit && (m.state === 'cho_duyet' || m.state === 'loi');
              return (
                <li key={m.id} className="item small">
                  <div className="item-head">
                    <span>{m.channel === 'tin_nhan' ? 'Tin nhắn' : 'Bình luận'} · {m.sender_name || 'Khách'} · {t(m.received_at)}</span>
                    <span className={`badge ${m.state === 'loi' ? 'locked' : m.state === 'cho_duyet' ? 'warn-badge' : ''}`}>{INBOX_STATE[m.state] ?? m.state}</span>
                  </div>
                  <p>{m.message}</p>
                  {m.reply && <p className="muted">Đã trả: {m.reply}</p>}
                  {m.reply_error && <p className="muted">Lỗi gửi: {m.reply_error}</p>}
                  {open && (
                    <>
                      <textarea rows={3} maxLength={2000} placeholder="Nội dung trả lời" value={r.text}
                        onChange={(e) => setReplies({ ...replies, [m.id]: { ...r, text: e.target.value } })} />
                      <label className="check"><input type="checkbox" checked={r.keep} disabled={m.message.length > 300}
                        onChange={(e) => setReplies({ ...replies, [m.id]: { ...r, keep: e.target.checked } })} />
                        Lưu thành câu mẫu, tự trả lần sau{m.message.length > 300 ? ' (câu quá dài)' : ''}</label>
                      <div className="actions">
                        <button className="btn small primary" disabled={busy || !r.text.trim()} onClick={() => void run(async () => {
                          if (r.keep) await rpc('set_fanpage_qa', { p_id: null, p_question: m.message, p_answer: r.text, p_status: 'da_duyet' });
                          await rpc('queue_fanpage_reply', { p_id: m.id, p_text: r.text });
                          await fanpageCall({ action: 'send_now' });
                          clearDraft(setReplies, m.id);
                        }, 'Đã gửi trả lời')}>Gửi trả lời</button>
                        <button className="btn small link" disabled={busy} onClick={() => void run(() => rpc('skip_fanpage_inbox', { p_id: m.id }), 'Đã bỏ qua tin')}>Bỏ qua</button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>

          <h3>Câu trả lời mẫu</h3>
          {qa.length === 0 && <p className="muted">Chưa có câu mẫu.</p>}
          <ul className="list">
            {qa.map((q) => (
              <li key={q.id} className="item small">
                <div className="item-head">
                  <span><b>{q.question}</b> · đã dùng {q.hits} lần</span>
                  <span className={`badge ${q.status === 'da_duyet' ? '' : 'warn-badge'}`}>{QA_STATUS[q.status] ?? q.status}</span>
                </div>
                <p>{q.answer}</p>
                {canEdit && (
                  <div className="actions">
                    <button className="btn small" disabled={busy} onClick={() => void run(() => rpc('set_fanpage_qa', {
                      p_id: q.id, p_question: q.question, p_answer: q.answer, p_status: q.status === 'da_duyet' ? 'tu_choi' : 'da_duyet',
                    }), q.status === 'da_duyet' ? 'Đã tắt câu mẫu' : 'Đã bật câu mẫu')}>{q.status === 'da_duyet' ? 'Tắt' : 'Bật lại'}</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
