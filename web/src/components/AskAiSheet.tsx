import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import './AskAiSheet.css';
import { AppIcon } from './MenuIcon';

/* ============================================================================
   AskAiSheet — khung "Hỏi AI" kiểu Gemini Overlay Sheet (bottom sheet mobile,
   thẻ nổi ở tablet/desktop). Tách riêng hoàn toàn: mọi class đều tiền tố .askai-,
   không sửa CSS toàn cục, không đụng layout/sidebar/logic của trang cha.
   Nguồn AI gắn qua prop onSendMessage; đóng qua onClose (X / Esc / chạm nền mờ).
   ========================================================================== */

export interface AskAiContextData {
  /** Màn hình đang xem */
  screenKey?: string;
  screenLabel?: string;
  /** Bối cảnh nghiệp vụ tuỳ ý (chuyến, vé, vấn đề…) */
  [key: string]: unknown;
}

export interface AskAiSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Ngữ cảnh hiện tại: gửi kèm cho onSendMessage và hiển thị ở màn chào */
  contextData?: AskAiContextData;
  /** Nguồn trả lời: nhận câu hỏi + ngữ cảnh, trả về câu trả lời (đồng bộ hoặc Promise) */
  onSendMessage?: (text: string, contextData?: AskAiContextData) => string | Promise<string>;
  /** Bấm micro; không truyền thì nút mic hiển thị trạng thái chưa kết nối */
  onVoiceClick?: () => void;
  /** Chữ trên ô nhập (mặc định "Hỏi AI") */
  placeholder?: string;
  /** Tiêu đề khung (mặc định "Hỏi AI") */
  title?: string;
}

interface AskAiMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** Đang hiển thị chữ từng phần (streaming) */
  streaming?: boolean;
  /** Câu trả lời lỗi / chưa gắn nguồn AI */
  failed?: boolean;
  /** Câu hỏi gốc — dùng cho nút Tạo lại */
  prompt?: string;
  /** Phản hồi chấm điểm: 1 thích, -1 không hữu ích, 0 bỏ đánh dấu */
  feedback?: 0 | 1 | -1;
}

interface AskAiHistoryEntry {
  id: string;
  title: string;
  at: number;
  msgs: AskAiMsg[];
}

/* ---------------- Icon (SVG nội tuyến, không thêm phụ thuộc) ---------------- */

function SparkIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="askai-spark-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4285F4" />
          <stop offset=".55" stopColor="#9B72CB" />
          <stop offset="1" stopColor="#D96570" />
        </linearGradient>
      </defs>
      <path fill="url(#askai-spark-grad)" d="M12 2c.9 5.1 3.9 8.1 9 9-5.1.9-8.1 3.9-9 9-.9-5.1-3.9-8.1-9-9 5.1-.9 8.1-3.9 9-9Z" />
    </svg>
  );
}

function IconDotsV() { return <AppIcon name="more-vertical" size={18} />; }
function IconX({ size = 18 }: { size?: number }) { return <AppIcon name="close" size={size} />; }
function IconNewChat() { return <AppIcon name="new-chat" size={18} />; }
function IconThumbUp() { return <AppIcon name="thumb-up" size={16} />; }
function IconThumbDown() { return <AppIcon name="thumb-down" size={16} />; }
function IconRefresh() { return <AppIcon name="refresh" size={16} />; }
function IconCopy() { return <AppIcon name="copy" size={16} />; }
function IconDotsH() { return <AppIcon name="more-horizontal" size={16} />; }
function IconMic() { return <AppIcon name="mic" size={19} />; }
function IconArrowUp() { return <AppIcon name="arrow-up" size={18} />; }

/* ---------------- Markdown sạch: render ra ReactNode (không dùng HTML injection) ---------------- */

function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)/g;
  let last = 0;
  let k = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const i = m.index;
    if (i > last) out.push(text.slice(last, i));
    const tok = m[0];
    if (tok.charCodeAt(0) === 96) out.push(<code key={k++} className="askai-code">{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('**')) out.push(<strong key={k++}>{tok.slice(2, -2)}</strong>);
    else out.push(<em key={k++}>{tok.slice(1, -1)}</em>);
    last = i + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const isStructural = (t: string): boolean =>
  !t || t.startsWith('|') || t.startsWith('>') || /^[-*]\s+/.test(t) || /^\d+[.)]\s+/.test(t) || /^#{1,3}\s/.test(t) || /^(-{3,}|\*{3,})$/.test(t);

function renderBlocks(text: string): ReactNode[] {
  const lines = text.split('\n');
  const out: ReactNode[] = [];
  let k = 0;
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t) { i++; continue; }

    // Bảng: hàng vạch | + hàng phân cách |---|
    const sep = i + 1 < lines.length ? lines[i + 1].trim() : '';
    if (t.startsWith('|') && sep.includes('|') && sep.includes('-') && /^[\s|:-]+$/.test(sep)) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = lines[i].trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      if (rows.length > 0) {
        const [head, ...body] = rows;
        out.push(
          <div key={k++} className="askai-table-wrap">
            <table className="askai-table">
              <thead><tr>{head.map((c, ci) => <th key={ci}>{renderInline(c)}</th>)}</tr></thead>
              <tbody>{body.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci}>{renderInline(c)}</td>)}</tr>)}</tbody>
            </table>
          </div>,
        );
      }
      continue;
    }

    // Trích dẫn
    if (t.startsWith('>')) {
      const q: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        q.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      out.push(<blockquote key={k++} className="askai-quote">{renderInline(q.join(' '))}</blockquote>);
      continue;
    }

    // Danh sách gạch đầu dòng
    if (/^[-*]\s+/.test(t)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i++;
      }
      out.push(<ul key={k++} className="askai-list">{items.map((it, ii) => <li key={ii}>{renderInline(it)}</li>)}</ul>);
      continue;
    }

    // Danh sách đánh số
    if (/^\d+[.)]\s+/.test(t)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i++;
      }
      out.push(<ol key={k++} className="askai-list">{items.map((it, ii) => <li key={ii}>{renderInline(it)}</li>)}</ol>);
      continue;
    }

    // Tiêu đề nhỏ (#, ##, ###)
    const hm = /^#{1,3}\s+(.*)$/.exec(t);
    if (hm) {
      out.push(<p key={k++} className="askai-h">{renderInline(hm[1])}</p>);
      i++;
      continue;
    }

    // Đường kẻ ngang
    if (/^(-{3,}|\*{3,})$/.test(t)) {
      out.push(<hr key={k++} className="askai-hr" />);
      i++;
      continue;
    }

    // Đoạn văn: gom tới khi gặp dòng trống hoặc cấu trúc mới
    const para: string[] = [t];
    i++;
    while (i < lines.length && !isStructural(lines[i].trim())) {
      para.push(lines[i].trim());
      i++;
    }
    out.push(<p key={k++} className="askai-p">{renderInline(para.join(' '))}</p>);
  }
  return out;
}

/* ---------------- Tiện ích ---------------- */

async function copyText(t: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(t);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = t;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

const fmtTime = (ts: number): string =>
  new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }).format(new Date(ts));

/* ---------------- Component chính ---------------- */

export function AskAiSheet({ isOpen, onClose, contextData, onSendMessage, onVoiceClick, placeholder, title }: AskAiSheetProps) {
  const [msgs, setMsgs] = useState<AskAiMsg[]>([]);
  const [history, setHistory] = useState<AskAiHistoryEntry[]>([]);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);           // đang chờ nguồn AI trả lời → skeleton
  const [menuOpen, setMenuOpen] = useState(false);          // menu 3 chấm
  const [moreId, setMoreId] = useState<string | null>(null); // menu "…" của từng câu trả lời
  const [toast, setToast] = useState<string | null>(null);

  const idSeq = useRef(0);
  const uid = () => `m${++idSeq.current}`;
  const streamTimer = useRef<number | null>(null);
  const toastTimer = useRef<number | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const nearBottom = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const heading = title ?? 'Hỏi AI';
  const ctxLabel = contextData?.screenLabel;

  /* Đóng khung: dừng stream đang chạy, đóng các menu con */
  useEffect(() => {
    if (isOpen) {
      setView('chat');
      setMenuOpen(false);
      setMoreId(null);
      // Máy tính: focus sẵn ô nhập; điện thoại không tự focus (tránh bật hẳn bàn phím ảo)
      if (window.matchMedia('(min-width: 768px)').matches) window.setTimeout(() => inputRef.current?.focus(), 60);
      return;
    }
    if (streamTimer.current) { window.clearTimeout(streamTimer.current); streamTimer.current = null; }
    setMsgs((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
  }, [isOpen]);

  /* Gỡ component: dọn mọi timer */
  useEffect(() => () => {
    if (streamTimer.current) window.clearTimeout(streamTimer.current);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
  }, []);

  /* Esc: đóng menu → thoát lịch sử → đóng khung */
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (menuOpen) { setMenuOpen(false); return; }
      if (moreId) { setMoreId(null); return; }
      if (view === 'history') { setView('chat'); return; }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, menuOpen, moreId, view, onClose]);

  /* Tự cuộn xuống cuối khi có tin mới / đang stream chữ — chỉ khi người dùng đang ở gần đáy */
  useEffect(() => {
    const el = bodyRef.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
  }, [msgs, pending, view]);

  const onBodyScroll = () => {
    const el = bodyRef.current;
    if (el) nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  };

  const showToast = (t: string) => {
    setToast(t);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1800);
  };

  /** Hiển thị câu trả lời từng phần (streaming) — ~1.5s cho câu dài */
  const streamReveal = (id: string, full: string) => new Promise<void>((resolve) => {
    const total = full.length;
    const step = Math.max(2, Math.ceil(total / 130));
    let shown = 0;
    const tick = () => {
      shown = Math.min(total, shown + step);
      const done = shown >= total;
      setMsgs((prev) => prev.map((m) => (m.id === id ? { ...m, text: full.slice(0, shown), streaming: !done } : m)));
      if (!done) streamTimer.current = window.setTimeout(tick, 16);
      else { streamTimer.current = null; resolve(); }
    };
    tick();
  });

  async function send(raw: string, regenFor?: string) {
    const text = raw.trim();
    if (!text || pending) return;
    setDraft('');

    if (!onSendMessage) {
      const note = 'Chưa gắn nguồn AI cho khung này (cần truyền prop onSendMessage khi dùng AskAiSheet).';
      setMsgs((prev) => regenFor
        ? prev.map((m) => (m.id === regenFor ? { ...m, text: note, failed: true, streaming: false } : m))
        : [...prev, { id: uid(), role: 'user', text }, { id: uid(), role: 'assistant', text: note, failed: true, prompt: text }]);
      return;
    }

    if (regenFor) {
      setMsgs((prev) => prev.map((m) => (m.id === regenFor ? { ...m, text: '', streaming: false, failed: false } : m)));
    } else {
      setMsgs((prev) => [...prev, { id: uid(), role: 'user', text }]);
    }
    setPending(true);
    try {
      const reply = await onSendMessage(text, contextData);
      const aid = regenFor ?? uid();
      if (regenFor) {
        await streamReveal(regenFor, String(reply));
      } else {
        setMsgs((prev) => [...prev, { id: aid, role: 'assistant', text: '', streaming: true, prompt: text }]);
        await streamReveal(aid, String(reply));
      }
    } catch (e) {
      const note = 'Không lấy được câu trả lời: ' + (e instanceof Error ? e.message : String(e));
      const aid = uid();
      setMsgs((prev) => [...prev, { id: aid, role: 'assistant', text: note, failed: true, prompt: text }]);
    } finally {
      setPending(false);
    }
  }

  const onInputKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(draft);
    }
  };

  const setFeedback = (id: string, v: 1 | -1) => {
    setMsgs((prev) => prev.map((m) => (m.id === id ? { ...m, feedback: m.feedback === v ? 0 : v } : m)));
  };

  const copyMsg = async (m: AskAiMsg) => {
    const ok = await copyText(m.text);
    showToast(ok ? 'Đã chép câu trả lời' : 'Chưa chép được');
  };

  const copyConversation = async () => {
    const ok = await copyText(msgs.map((m) => (m.role === 'user' ? 'Bạn: ' : 'AI: ') + m.text).join('\n\n'));
    showToast(ok ? 'Đã chép hội thoại' : 'Chưa chép được');
  };

  /** Hội thoại mới: lưu hội thoại hiện tại vào lịch sử (trong phiên) rồi mở trang trắng */
  const newChat = () => {
    if (msgs.length > 0) {
      const firstUser = msgs.find((m) => m.role === 'user');
      const entry: AskAiHistoryEntry = {
        id: uid(),
        title: (firstUser?.text ?? 'Cuộc trò chuyện').slice(0, 60),
        at: Date.now(),
        msgs,
      };
      setHistory((h) => [entry, ...h].slice(0, 20));
    }
    setMsgs([]);
    setView('chat');
    setMenuOpen(false);
    setMoreId(null);
    showToast('Đã tạo hội thoại mới');
  };

  const restoreHistory = (entry: AskAiHistoryEntry) => {
    setMsgs(entry.msgs.map((m) => ({ ...m, streaming: false })));
    setView('chat');
  };

  const clearContext = () => {
    setMsgs([]);
    setMenuOpen(false);
    showToast('Đã xóa ngữ cảnh hội thoại');
  };

  if (!isOpen) return null;

  const hasText = draft.trim().length > 0;

  return (
    <>
      <div className="askai-backdrop no-print" onClick={onClose} aria-hidden="true" />
      <section className="askai-sheet no-print" role="dialog" aria-modal="true" aria-label={heading}>
        {(menuOpen || moreId) && (
          <div className="askai-popaway" aria-hidden="true" onClick={() => { setMenuOpen(false); setMoreId(null); }} />
        )}

        {/* Header gọn nhẹ: icon sparkle gradient bên trái, menu / hội thoại mới / đóng bên phải */}
        <header className="askai-head">
          <div className="askai-head-left">
            <SparkIcon size={22} />
            <span className="askai-title">{heading}</span>
          </div>
          <div className="askai-head-right">
            <div className={menuOpen ? 'askai-menu-wrap open' : 'askai-menu-wrap'}>
              <button type="button" className="askai-icon-btn" aria-label="Tuỳ chọn" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
                <IconDotsV />
              </button>
              {menuOpen && (
                <div className="askai-pop askai-head-pop" role="menu" aria-label="Tuỳ chọn hội thoại">
                  <button type="button" role="menuitem" onClick={() => { setView('history'); setMenuOpen(false); }}>Lịch sử</button>
                  <button type="button" role="menuitem" onClick={clearContext}>Xóa ngữ cảnh</button>
                  <button type="button" role="menuitem" disabled title="Chưa kết nối nguồn chọn model">Đổi model</button>
                </div>
              )}
            </div>
            <button type="button" className="askai-icon-btn" aria-label="Hội thoại mới" title="Hội thoại mới" onClick={newChat}>
              <IconNewChat />
            </button>
            <button type="button" className="askai-icon-btn" aria-label="Đóng" title="Đóng (Esc)" onClick={onClose}>
              <IconX />
            </button>
          </div>
        </header>

        {view === 'history' ? (
          /* ------- Lịch sử hội thoại (lưu trong phiên) ------- */
          <div className="askai-body askai-history" ref={bodyRef}>
            <p className="askai-hist-title">Lịch sử — phiên này</p>
            {history.length === 0 ? (
              <p className="askai-empty-note">Chưa có hội thoại nào được lưu. Bấm nút sổ + bút để bắt đầu hội thoại mới — hội thoại cũ sẽ được lưu vào đây.</p>
            ) : (
              history.map((h) => (
                <div key={h.id} className="askai-hist-item">
                  <button type="button" className="askai-hist-open" onClick={() => restoreHistory(h)}>
                    <span className="askai-hist-t">{h.title}</span>
                    <span className="askai-hist-meta">{fmtTime(h.at)} · {h.msgs.length} tin</span>
                  </button>
                  <button type="button" className="askai-icon-btn" aria-label="Xóa mục lịch sử" title="Xóa mục này" onClick={() => setHistory((prev) => prev.filter((x) => x.id !== h.id))}>
                    <IconX size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        ) : (
          <>
            {/* ------- Vùng nội dung cuộn ------- */}
            <div className="askai-body" ref={bodyRef} onScroll={onBodyScroll}>
              {msgs.length === 0 && !pending && (
                <div className="askai-empty">
                  <SparkIcon size={34} />
                  <h2 className="askai-greet">{heading}</h2>
                  {ctxLabel && <p className="askai-ctx-chip">Ngữ cảnh: {ctxLabel}</p>}
                  <p className="askai-hint">Nhập câu hỏi bên dưới — Enter để gửi, Shift+Enter xuống dòng.</p>
                </div>
              )}

              {msgs.map((m) => (
                m.role === 'user' ? (
                  <div key={m.id} className="askai-msg askai-user">
                    <div className="askai-user-bubble">{m.text}</div>
                  </div>
                ) : (
                  <div key={m.id} className={m.failed ? 'askai-msg askai-assistant askai-failed' : 'askai-msg askai-assistant'}>
                    <div className="askai-answer">{renderBlocks(m.text)}</div>
                    {!m.streaming && (
                      <div className="askai-acts">
                        <button type="button" className={m.feedback === 1 ? 'askai-act on' : 'askai-act'} aria-label="Hữu ích" title="Hữu ích" onClick={() => setFeedback(m.id, 1)}>
                          <IconThumbUp />
                        </button>
                        <button type="button" className={m.feedback === -1 ? 'askai-act on' : 'askai-act'} aria-label="Không hữu ích" title="Không hữu ích" onClick={() => setFeedback(m.id, -1)}>
                          <IconThumbDown />
                        </button>
                        <button type="button" className="askai-act" aria-label="Tạo lại câu trả lời" title={onSendMessage ? 'Tạo lại câu trả lời' : 'Tạo lại: chưa gắn nguồn AI'} disabled={!onSendMessage || pending} onClick={() => void send(m.prompt ?? '', m.id)}>
                          <IconRefresh />
                        </button>
                        <button type="button" className="askai-act" aria-label="Sao chép" title="Sao chép" onClick={() => void copyMsg(m)}>
                          <IconCopy />
                        </button>
                        <div className={moreId === m.id ? 'askai-more-wrap open' : 'askai-more-wrap'}>
                          <button type="button" className="askai-act" aria-label="Thêm" aria-expanded={moreId === m.id} title="Thêm" onClick={() => setMoreId(moreId === m.id ? null : m.id)}>
                            <IconDotsH />
                          </button>
                          {moreId === m.id && (
                            <div className="askai-pop askai-msg-pop" role="menu" aria-label="Tuỳ chọn câu trả lời">
                              <button type="button" role="menuitem" onClick={() => { setMoreId(null); void copyConversation(); }}>Sao chép hội thoại</button>
                              <button type="button" role="menuitem" onClick={() => { setMoreId(null); setMsgs([]); showToast('Đã xóa hội thoại'); }}>Xóa hội thoại</button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                    {!m.streaming && <p className="askai-disclaimer">AI có thể mắc sai sót.</p>}
                  </div>
                )
              ))}

              {/* Skeleton khi đang chờ nguồn AI phản hồi */}
              {pending && (
                <div className="askai-msg askai-assistant">
                  <div className="askai-skeleton" aria-label="Đang soạn câu trả lời">
                    <span /><span /><span />
                  </div>
                </div>
              )}
            </div>

            {/* ------- Composer pill cố định dưới đáy ------- */}
            <form className="askai-composer" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
              <textarea
                ref={inputRef}
                className="askai-input"
                rows={1}
                value={draft}
                maxLength={4000}
                placeholder={placeholder ?? 'Hỏi AI'}
                aria-label="Nhập câu hỏi cho AI"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onInputKey}
              />
              <div className="askai-composer-acts">
                <button
                  type="button"
                  className={hasText ? 'askai-mic hidden' : 'askai-mic'}
                  aria-label="Trợ lý giọng nói"
                  title={onVoiceClick ? 'Trợ lý giọng nói' : 'Giọng nói: chưa gắn onVoiceClick'}
                  disabled={!onVoiceClick || pending}
                  onClick={() => onVoiceClick?.()}
                >
                  <IconMic />
                </button>
                <button
                  type="submit"
                  className={hasText && !pending ? 'askai-send show' : 'askai-send'}
                  aria-label="Gửi"
                  disabled={!hasText || pending}
                >
                  <IconArrowUp />
                </button>
              </div>
            </form>
            <div className="askai-safe-pad" aria-hidden="true" />

            {toast && <div className="askai-toast" role="status">{toast}</div>}
          </>
        )}
      </section>
    </>
  );
}
