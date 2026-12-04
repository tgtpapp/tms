// Nút nổi "Hỏi AI" và khung hỗ trợ AI gọn nhẹ (dùng chung cho trình duyệt và PWA độc lập).
// - Bộ chọn chuyển đổi giữa 2 mô hình: Gemini và ChatGPT (GPT), lưu lựa chọn vào localStorage.
// - Gọi qua Edge Function `ai-chat` (không chứa API key ở client). Chỉ đọc & tư vấn, không sửa dữ liệu TMS.
// - Tắt nhanh bằng VITE_AI_CHAT=0 hoặc gỡ component này nếu cần rollback.
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  AI_MODELS, askAi, captureScreenContext, checkAiStatus,
  getSavedAiModel, getSavedSendCtx, setSavedAiModel, setSavedSendCtx,
  type AiModel, type AiStatus, type AiTurn,
} from '../lib/aiChat';

interface Msg {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  model?: AiModel;
  provider?: string;
  retryPrompt?: string;
}

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function quickPrompts(screenKey: string, screenLabel: string): { label: string; prompt: string }[] {
  const base = [
    { label: 'Tóm tắt màn hình này', prompt: `Hãy tóm tắt ngắn gọn nội dung và các thông tin chính đang có trên màn hình "${screenLabel}".` },
    { label: 'Hướng dẫn thao tác', prompt: `Hướng dẫn ngắn gọn từng bước các thao tác thường dùng ở mục "${screenLabel}".` },
    { label: 'Kiểm tra lỗi / lưu ý', prompt: `Kiểm tra giúp trên màn hình "${screenLabel}" hiện có lỗi, cảnh báo hay điểm nào cần lưu ý không.` },
  ];
  const extra: Record<string, { label: string; prompt: string }> = {
    docs: { label: 'Rà soát thể thức văn bản', prompt: 'Kiểm tra các điểm thể thức bắt buộc theo NĐ 30/2020/NĐ-CP khi ban hành văn bản (quốc hiệu, số ký hiệu, lề, nơi nhận, chữ ký).' },
    sell: { label: 'Xử lý đổi / hủy vé', prompt: 'Gợi ý quy trình và lưu ý nhanh khi nhân viên quầy đổi, hủy hoặc giữ ghế cho khách.' },
    trips: { label: 'Kiểm tra điều kiện chuyến', prompt: 'Nhắc nhanh các điều kiện bắt buộc để một chuyến xe hợp lệ trước khi xuất bến (giờ chạy, xe, lái xe, giấy tờ).' },
    fuel: { label: 'Soát bất thường nhiên liệu', prompt: 'Khi rà soát phiếu đổ dầu và mức tiêu hao nhiên liệu, cần chú ý những dấu hiệu bất thường nào?' },
    repairs: { label: 'Lưu ý lịch bảo dưỡng', prompt: 'Tóm tắt các hạng mục kiểm tra bảo dưỡng định kỳ quan trọng cho xe khách tuyến cố định.' },
    safety: { label: 'Hồ sơ giám sát ATGT', prompt: 'Liệt kê nhanh các đầu mục hồ sơ giám sát an toàn giao thông cần lưu theo ngày/tuần/tháng (ghi rõ điểm cần xác minh).' },
    archive: { label: 'Cách sắp xếp hồ sơ', prompt: 'Gợi ý cách phân loại, đặt tên và kiểm tra giấy tờ sắp hết hạn trong Lưu trữ hồ sơ.' },
    reports: { label: 'Giải thích số liệu báo cáo', prompt: 'Giải thích ý nghĩa các chỉ số chính đang hiển thị trên màn hình báo cáo này.' },
  };
  return [...base, extra[screenKey] ?? { label: 'Soạn nhanh thông báo', prompt: `Giúp tôi soạn một đoạn thông báo nội bộ ngắn gọn liên quan đến mục "${screenLabel}".` }];
}

/** Hiển thị văn bản an toàn (không dùng dangerouslySetInnerHTML): hỗ trợ **in đậm**, `mã` và xuống dòng. */
function renderInline(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('**')) out.push(<strong key={k++}>{tok.slice(2, -2)}</strong>);
    else out.push(<code key={k++} className="ai-code">{tok.slice(1, -1)}</code>);
    last = m.index + tok.length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

function RichText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {renderInline(line)}
          {i < lines.length - 1 && <br />}
        </Fragment>
      ))}
    </>
  );
}

function SparkIcon({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
    </svg>
  );
}

export function AiChatDock({ screenKey, screenLabel, tenantName }: { screenKey: string; screenLabel: string; tenantName: string }) {
  const [open, setOpen] = useState(false);
  const [model, setModelState] = useState<AiModel>(() => getSavedAiModel());
  const [sendCtx, setSendCtxState] = useState<boolean>(() => getSavedSendCtx());
  const [draft, setDraft] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const ctrlRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const checkedRef = useRef(false);

  const label = screenLabel || 'TMS';
  const suggestions = useMemo(() => quickPrompts(screenKey, label), [screenKey, label]);
  const modelMeta = AI_MODELS.find((x) => x.id === model)!;

  const pickModel = (m: AiModel) => {
    setModelState(m);
    setSavedAiModel(m);
  };
  const toggleCtx = (on: boolean) => {
    setSendCtxState(on);
    setSavedSendCtx(on);
  };

  // Kiểm tra trạng thái khóa trên server đúng 1 lần khi mở khung chat lần đầu (không gọi nền khi chưa dùng)
  useEffect(() => {
    if (!open || checkedRef.current) return;
    checkedRef.current = true;
    const ac = new AbortController();
    void checkAiStatus(ac.signal).then((s) => { if (s) setStatus(s); });
    return () => ac.abort();
  }, [open]);

  // Chừa khoảng trống nhỏ dưới trang để nút nổi không che nút thao tác ở dòng cuối cùng
  useEffect(() => {
    document.body.classList.add('has-ai-fab');
    return () => { document.body.classList.remove('has-ai-fab'); };
  }, []);

  // Cuộn xuống tin nhắn mới nhất + đưa con trỏ vào ô nhập khi mở
  useEffect(() => {
    if (!open) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [open, msgs, busy]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => { document.removeEventListener('keydown', onKey); window.clearTimeout(t); };
  }, [open]);

  // Hủy request nếu component bị gỡ (ví dụ đăng xuất)
  useEffect(() => () => { ctrlRef.current?.abort(); }, []);

  function stop() {
    ctrlRef.current?.abort();
    ctrlRef.current = null;
    setBusy(false);
  }

  async function send(rawText?: string) {
    const text = (rawText ?? draft).trim();
    if (!text || busy) return;
    const chosen = model;
    const history: AiTurn[] = msgs
      .filter((m): m is Msg & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    setDraft('');
    setMsgs((prev) => [...prev, { id: uid(), role: 'user', text }]);
    setBusy(true);

    const ac = new AbortController();
    ctrlRef.current = ac;
    try {
      const ctxText = sendCtx ? captureScreenContext() : undefined;
      const res = await askAi({
        model: chosen,
        message: text,
        history,
        screen: label,
        context: ctxText,
        tenant: tenantName || undefined,
        signal: ac.signal,
      });
      setMsgs((prev) => [...prev, { id: uid(), role: 'assistant', text: res.reply, model: res.model, provider: res.provider }]);
      setStatus((prev) => (prev ? { ...prev, [chosen]: true } : prev));
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        setMsgs((prev) => [...prev, { id: uid(), role: 'error', text: 'Đã dừng câu trả lời.', model: chosen, retryPrompt: text }]);
      } else {
        const message = e instanceof Error ? e.message : 'Không gọi được AI, vui lòng thử lại.';
        setMsgs((prev) => [...prev, { id: uid(), role: 'error', text: message, model: chosen, retryPrompt: text }]);
        if (/chưa cấu hình khóa/i.test(message)) {
          setStatus((prev) => ({ gemini: prev?.gemini ?? true, gpt: prev?.gpt ?? true, [chosen]: false }));
        }
      }
    } finally {
      if (ctrlRef.current === ac) ctrlRef.current = null;
      setBusy(false);
    }
  }

  function onInputKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  }

  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    } catch { /* trình duyệt không cho copy */ }
  }

  const missingSelected = status !== null && !status[model];
  const otherModel: AiModel = model === 'gemini' ? 'gpt' : 'gemini';
  const otherReady = status !== null && status[otherModel];

  return (
    <div className="ai-dock no-print" data-open={open ? '1' : '0'}>
      {open && (
        <section className="ai-panel" role="dialog" aria-label="Hỏi AI" aria-modal="false">
          <header className="ai-head">
            <div className="ai-title">
              <SparkIcon size={16} />
              <b>Hỏi AI</b>
              <span className="ai-screen-tag" title={`Màn hình đang xem: ${label}`}>{label}</span>
            </div>
            <div className="ai-head-acts">
              {msgs.length > 0 && !busy && (
                <button type="button" className="ai-icon-btn" title="Xóa cuộc trò chuyện" aria-label="Xóa cuộc trò chuyện" onClick={() => setMsgs([])}>
                  Xóa
                </button>
              )}
              <button type="button" className="ai-icon-btn" title="Thu gọn (Esc)" aria-label="Thu gọn khung Hỏi AI" onClick={() => setOpen(false)}>
                ✕
              </button>
            </div>
          </header>

          <div className="ai-model-bar" role="radiogroup" aria-label="Chọn mô hình AI">
            {AI_MODELS.map((m) => {
              const on = model === m.id;
              const avail = status ? status[m.id] : null;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={on ? 'ai-seg on' : 'ai-seg'}
                  onClick={() => pickModel(m.id)}
                  title={avail === false ? `${m.label}: chưa cấu hình khóa trên server` : avail === true ? `${m.label}: sẵn sàng` : m.label}
                >
                  {avail !== null && <span className={`ai-dot ${avail ? 'ok' : 'off'}`} aria-hidden="true" />}
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          {missingSelected && (
            <div className="ai-warn" role="status">
              Máy chủ chưa cấu hình khóa <b>{modelMeta.label}</b> (<code>{model === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY'}</code> hoặc <code>AI_PROVIDERS</code>).
              {otherReady && (
                <>
                  {' '}
                  <button type="button" className="ai-link-btn" onClick={() => pickModel(otherModel)}>
                    Chuyển sang {otherModel === 'gemini' ? 'Gemini' : 'ChatGPT (GPT)'}
                  </button>
                </>
              )}
            </div>
          )}

          <div className="ai-msgs" ref={listRef}>
            {msgs.length === 0 ? (
              <div className="ai-empty">
                <p className="ai-hello">
                  Đang dùng <b>{modelMeta.label}</b> cho mục <b>{label}</b>. Chọn nhanh hoặc nhập câu hỏi bên dưới:
                </p>
                <div className="ai-chips">
                  {suggestions.map((s) => (
                    <button key={s.label} type="button" className="ai-chip" disabled={busy} onClick={() => void send(s.prompt)}>
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              msgs.map((m) => (
                <div key={m.id} className={`ai-msg ${m.role}`}>
                  {m.role === 'assistant' && (
                    <div className="ai-msg-meta">
                      <span>{m.model === 'gpt' ? 'ChatGPT' : 'Gemini'}</span>
                      <button type="button" className="ai-copy" onClick={() => void copy(m.id, m.text)}>
                        {copiedId === m.id ? 'Đã chép' : 'Sao chép'}
                      </button>
                    </div>
                  )}
                  <div className="ai-bubble">
                    <RichText text={m.text} />
                  </div>
                  {m.role === 'error' && m.retryPrompt && !busy && (
                    <button type="button" className="ai-retry" onClick={() => void send(m.retryPrompt)}>
                      Thử lại với {modelMeta.short}
                    </button>
                  )}
                </div>
              ))
            )}
            {busy && (
              <div className="ai-msg assistant">
                <div className="ai-bubble ai-typing" aria-live="polite">
                  <span className="ai-dots" aria-hidden="true"><i /><i /><i /></span>
                  <span>{modelMeta.short} đang trả lời…</span>
                  <button type="button" className="ai-stop" onClick={stop}>Dừng</button>
                </div>
              </div>
            )}
          </div>

          <form className="ai-foot" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <label className="ai-ctx-opt">
              <input type="checkbox" checked={sendCtx} onChange={(e) => toggleCtx(e.target.checked)} />
              <span>Gửi kèm nội dung màn hình đang xem (che số 12 chữ số)</span>
            </label>
            <div className="ai-compose">
              <textarea
                ref={inputRef}
                rows={2}
                value={draft}
                maxLength={4000}
                disabled={busy}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onInputKey}
                placeholder={`Hỏi ${modelMeta.short}… (Enter để gửi, Shift+Enter xuống dòng)`}
                aria-label="Nhập câu hỏi cho AI"
              />
              <button type="submit" className="btn primary small ai-send" disabled={busy || !draft.trim()}>
                Gửi
              </button>
            </div>
            <div className="ai-note">Chỉ đọc & tư vấn, không tự thay đổi dữ liệu TMS.</div>
          </form>
        </section>
      )}

      <button
        type="button"
        className={open ? 'ai-fab on' : 'ai-fab'}
        aria-expanded={open}
        aria-label={open ? 'Đóng khung Hỏi AI' : 'Mở trợ lý Hỏi AI'}
        onClick={() => setOpen((v) => !v)}
      >
        <SparkIcon size={17} />
        <span>{open ? 'Thu gọn' : 'Hỏi AI'}</span>
      </button>
    </div>
  );
}
