// Nút nổi "Hỏi AI" và khung hỗ trợ AI gọn nhẹ (dùng chung cho trình duyệt và PWA độc lập).
// - Hai tab: "Gemini" (hỏi đáp dữ liệu màn hình, chỉ đọc) và "Messenger Fanpage" (soạn nháp trả lời tin khách
//   từ giá vé / giờ chạy thật, nhân viên sửa rồi gửi qua backend Fanpage / Meta Graph API). Lưu tab vào localStorage.
// - Gọi qua Edge Function `ai-chat` (không chứa API key ở client). Chỉ đọc & tư vấn, không sửa dữ liệu TMS.
// - Tắt nhanh bằng VITE_AI_CHAT=0 hoặc gỡ component này nếu cần rollback.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from 'react';
import './AiChatDock.css';
import {
  AI_TABS, askAi, captureScreenContext, checkAiStatus, draftMessengerReply,
  getSavedAiTab, getSavedSendCtx, setSavedAiTab, setSavedSendCtx,
  type AiStatus, type AiTab, type AiTurn,
} from '../lib/aiChat';
import {
  getFanpageStatus, listPendingInbox, queueAndSendInboxReply, sendDirectMessage,
  type FanpageStatus, type PendingInbox,
} from '../lib/messenger';
import {
  docTrangThaiMay, gopKetQuaNhieuNgay, hintTuCau, isLamMoiRequest, isVexereTabRequest, mayKhongTrucText, ngayTiepTheo, runTabCommand, SO_NGAY_TIEP_THEO,
  TAB_LAM_MOI_TIMEOUT_TEXT, TAB_TIMEOUT_TEXT, tabCmdResultText, tabCmdStatusText,
  type TabCmdKind, type TabCmdResult, type TrangThaiMay,
} from '../lib/tabCommand';
import { TAB_EXT_DOWNLOAD } from '../lib/tabBridge';
import { primeLiveAudio } from '../lib/liveAudio';
import { requestScreenCapture } from '../lib/screenCapture';
import { supabase } from '../lib/supabase';

/** Kiểu component Trợ lý Đa phương thức (nạp động) — chế độ nhúng trong khung Hỏi AI. */
type LiveProps = {
  screenKey: string; screenLabel: string; tenantName: string; tenantId: string;
  embedded?: boolean; wish?: 'open' | 'camera' | 'screen'; screenRequest?: Promise<MediaStream> | null; onExit?: () => void;
};

interface Msg {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  retryPrompt?: string;
}

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const fmtTime = (iso: string) => new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hour12: false });

// Nút gửi thẳng lệnh đọc lịch Vexere (không phụ thuộc cách nhận diện câu)
const VEXERE_CHIP = { label: 'Cập nhật lịch vé xe rẻ', prompt: 'Cập nhật lịch vé xe rẻ hôm nay điền vào app', tab: true };
// Nút chọn ngày cho lệnh đọc lịch (cùng cách gửi thẳng vào hàng đợi)
const VEXERE_MAI_CHIP = { label: 'Lịch vé xe rẻ ngày mai', prompt: 'Cập nhật lịch vé xe rẻ ngày mai điền vào app', tab: true };

function quickPrompts(screenKey: string, screenLabel: string): { label: string; prompt: string; tab?: boolean }[] {
  const base = [
    { label: 'Tóm tắt màn hình này', prompt: `Hãy tóm tắt ngắn gọn nội dung và các thông tin chính đang có trên màn hình "${screenLabel}".` },
    { label: 'Hướng dẫn thao tác', prompt: `Hướng dẫn ngắn gọn từng bước các thao tác thường dùng ở mục "${screenLabel}".` },
    { label: 'Kiểm tra lỗi / lưu ý', prompt: `Kiểm tra giúp trên màn hình "${screenLabel}" hiện có lỗi, cảnh báo hay điểm nào cần lưu ý không.` },
  ];
  const extra: Record<string, { label: string; prompt: string; tab?: boolean }> = {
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

export function AiChatDock({ screenKey, screenLabel, tenantName, tenantId, liveEnabled = true, hideFab = false }: {
  screenKey: string; screenLabel: string; tenantName: string; tenantId?: string | null; liveEnabled?: boolean; hideFab?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Trợ lý AI Đa phương thức (giọng nói) gom vào CÙNG khung này — composer kiểu ChatGPT:
  // text = chat chữ (Gemini), voice = nhúng phiên Live (nghe/nói/camera/chia sẻ màn hình) rồi trở lại chat.
  const [voiceOn, setVoiceOn] = useState(false);
  const [voiceWish, setVoiceWish] = useState<'open' | 'camera' | 'screen'>('open');
  const [screenRequest, setScreenRequest] = useState<Promise<MediaStream> | null>(null);
  const [liveAllowed, setLiveAllowed] = useState<boolean | null>(null);   // null = đang đọc công tắc
  const [plusOpen, setPlusOpen] = useState(false);
  const [LiveComp, setLiveComp] = useState<ComponentType<LiveProps> | null>(null);
  const liveLoadingRef = useRef(false);
  // Màn khác (vd Dashboard Premium) nhờ mở/đóng khung chat có sẵn bằng sự kiện, không dựng lại chat.
  useEffect(() => {
    const onOpen = () => setOpen(true);
    const onToggle = () => setOpen((v) => !v);
    window.addEventListener('tms:mo-hoi-ai', onOpen);
    window.addEventListener('tms:doi-hoi-ai', onToggle);
    return () => { window.removeEventListener('tms:mo-hoi-ai', onOpen); window.removeEventListener('tms:doi-hoi-ai', onToggle); };
  }, []);

  // Công tắc Trợ lý Đa phương thức (Cấu hình → AI & Sáng tạo): đọc 1 lần + nghe đổi tức thì.
  // Fail-open như cũ: hỏng truy vấn vẫn cho dùng — Edge Function tự chặn khi công tắc tắt.
  // VITE_AI_LIVE=0 (liveEnabled=false) → ẩn luôn nút giọng nói, Hỏi AI chữ vẫn chạy bình thường.
  useEffect(() => {
    if (!liveEnabled) { setLiveAllowed(false); return; }
    let alive = true;
    const onSwitch = (e: Event) => {
      const d = (e as CustomEvent<{ on?: unknown }>).detail;
      if (alive && d && typeof d.on === 'boolean') setLiveAllowed(d.on);
    };
    window.addEventListener('tms:ai-live-switch', onSwitch);
    void (async () => {
      try {
        const { data } = await supabase.from('tenant_settings').select('value').eq('key', 'ai.tro_ly_da_phuong_thuc').maybeSingle();
        if (alive) setLiveAllowed(!(data && (data as { value?: unknown }).value === false));
      } catch { if (alive) setLiveAllowed(true); }
    })();
    return () => { alive = false; window.removeEventListener('tms:ai-live-switch', onSwitch); };
  }, [liveEnabled]);

  // Nạp chunk trợ lý khi được bật — khi tắt thì giữ chunk (bật lại là dùng ngay), không tự đóng phiên.
  const loadLive = useCallback(() => {
    if (LiveComp || liveLoadingRef.current) return;
    liveLoadingRef.current = true;
    void import('../components/GeminiLiveAssistant')
      .then((m) => setLiveComp(() => m.GeminiLiveAssistant as ComponentType<LiveProps>))
      .catch(() => { liveLoadingRef.current = false; });
  }, [LiveComp]);
  useEffect(() => {
    if (liveAllowed !== true || LiveComp) return;
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const idleId = w.requestIdleCallback ? w.requestIdleCallback(() => loadLive(), { timeout: 5000 }) : 0;
    const timer = w.requestIdleCallback ? 0 : window.setTimeout(loadLive, 2000);
    return () => {
      if (idleId && w.cancelIdleCallback) w.cancelIdleCallback(idleId);
      if (timer) window.clearTimeout(timer);
    };
  }, [liveAllowed, LiveComp, loadLive]);

  // Đóng menu "+" khi bấm ra ngoài.
  useEffect(() => {
    if (!plusOpen) return;
    const onDown = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('.ai-plus-wrap')) return;
      setPlusOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [plusOpen]);

  const enterVoice = (wish: 'open' | 'camera' | 'screen') => {
    if (!liveAllowed) return;
    // getDisplayMedia phải được gọi ngay trong sự kiện chạm/click, trước lazy import và kết nối Live.
    // Nếu chờ tới useEffect của GeminiLiveAssistant thì Chromium mất transient user activation.
    let requestedScreen: Promise<MediaStream> | null = null;
    if (wish === 'screen') {
      requestedScreen = requestScreenCapture(navigator.mediaDevices);
      // Mark rejection handled while the lazy-loaded child is still being imported; the original
      // promise remains rejected and useMediaVision will display the precise user-facing reason.
      void requestedScreen.catch(() => undefined);
    }
    // Prime AudioContext NGAY trong thao tác chạm này (gesture hợp lệ với trình duyệt di động).
    primeLiveAudio();
    setPlusOpen(false);
    setVoiceWish(wish);
    setScreenRequest(requestedScreen);
    setVoiceOn(true);
    if (!LiveComp) loadLive();   // bấm ngay khi idle chưa nạp xong
  };
  // Thoát chế độ giọng nói: unmount phiên Live (WS tự đóng, camera tự tắt) — lịch sử chat chữ giữ nguyên.
  const exitVoice = useCallback(() => {
    setVoiceOn(false);
    setScreenRequest(null);
  }, []);
  const [tab, setTabState] = useState<AiTab>(() => getSavedAiTab());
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

  // Tab Messenger Fanpage
  const [inbox, setInbox] = useState<PendingInbox[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [fanpage, setFanpage] = useState<FanpageStatus | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [manualMsg, setManualMsg] = useState('');
  const [recipientId, setRecipientId] = useState('');
  const [replyDraft, setReplyDraft] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);
  const [msgInfo, setMsgInfo] = useState<string | null>(null);
  const [msgError, setMsgError] = useState<string | null>(null);
  const msgCtrlRef = useRef<AbortController | null>(null);
  const messengerLoadedRef = useRef(false);

  const label = screenLabel || 'TMS';
  const suggestions = useMemo(() => quickPrompts(screenKey, label), [screenKey, label]);
  // Mục Điều hành: nút cập nhật lịch vé luôn sẵn trên khung chat
  const vexereChip = screenKey === 'trips' ? VEXERE_CHIP : null;
  const [ngayChon, setNgayChon] = useState('');
  // Trạng thái máy văn phòng (tiện ích đọc tab Vexere) để báo trước khi gửi lệnh
  const [may, setMay] = useState<TrangThaiMay | null>(null);
  const [mayDaDoc, setMayDaDoc] = useState(false);
  const selected = inbox.find((x) => x.id === selectedId) ?? null;
  const customerMessage = (selected?.message ?? manualMsg).trim();
  const messengerBusy = drafting || sending;

  const pickTab = (t: AiTab) => {
    setVoiceOn(false);   // rời khỏi tab Gemini thì kết thúc phiên Live nhúng (nếu đang mở)
    setTabState(t);
    setSavedAiTab(t);
  };
  const closeDock = () => { setVoiceOn(false); setOpen(false); };
  const toggleCtx = (on: boolean) => {
    setSendCtxState(on);
    setSavedSendCtx(on);
  };

  // Mục Điều hành: đọc trạng thái máy văn phòng để báo ngay khi không có máy nào trực.
  // Làm mới mỗi 30 giây khi khung mở, vì máy văn phòng báo trực theo cùng nhịp đó.
  useEffect(() => {
    if (screenKey !== 'trips' || !open) return;
    let huy = false;
    const doc = async () => {
      const t = await docTrangThaiMay();
      if (!huy) { setMay(t); setMayDaDoc(true); }
    };
    void doc();
    const nhac = setInterval(() => void doc(), 30_000);
    return () => { huy = true; clearInterval(nhac); };
  }, [screenKey, open]);

  // Kiểm tra trạng thái khóa trên server đúng 1 lần khi mở khung chat lần đầu (không gọi nền khi chưa dùng)
  useEffect(() => {
    if (!open || checkedRef.current) return;
    checkedRef.current = true;
    const ac = new AbortController();
    void checkAiStatus(ac.signal).then((s) => { if (s) setStatus(s); });
    return () => ac.abort();
  }, [open]);

  // Chừa khoảng trống nhỏ dưới trang khi nút nổi hiển thị (ẩn trên Tổng quan vì đã có khối AI điều hành)
  useEffect(() => {
    if (hideFab) {
      document.body.classList.remove('has-ai-fab');
      return;
    }
    document.body.classList.add('has-ai-fab');
    return () => { document.body.classList.remove('has-ai-fab'); };
  }, [hideFab]);

  // Chế độ mở: đánh dấu lên body để bố cục responsive dịch nội dung chính ra khỏi cột "Hỏi AI" (desktop ≥1280px).
  useEffect(() => {
    document.body.classList.toggle('ai-panel-open', open);
    return () => document.body.classList.remove('ai-panel-open');
  }, [open]);

  // Cuộn xuống tin nhắn mới nhất + đưa con trỏ vào ô nhập khi mở
  useEffect(() => {
    if (!open) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [open, tab, msgs, busy]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') closeDock();
    };
    document.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => { document.removeEventListener('keydown', onKey); window.clearTimeout(t); };
  }, [open]);

  // Hủy request nếu component bị gỡ (ví dụ đăng xuất)
  useEffect(() => () => { ctrlRef.current?.abort(); msgCtrlRef.current?.abort(); }, []);

  async function loadMessenger() {
    setInboxLoading(true);
    try {
      const [list, st] = await Promise.all([
        listPendingInbox().catch(() => [] as PendingInbox[]),
        getFanpageStatus().catch(() => null),
      ]);
      setInbox(list);
      setFanpage(st);
    } finally {
      setInboxLoading(false);
    }
  }

  // Tải tin chờ trả lời + trạng thái Fanpage khi mở tab Messenger lần đầu
  useEffect(() => {
    if (!open || tab !== 'messenger' || messengerLoadedRef.current) return;
    messengerLoadedRef.current = true;
    void loadMessenger();
  }, [open, tab]);

  function stop() {
    ctrlRef.current?.abort();
    ctrlRef.current = null;
    setBusy(false);
  }

  async function send(rawText?: string, viaTab = false, kind: TabCmdKind = 'doc_lich_tab') {
    const text = (rawText ?? draft).trim();
    if (!text || busy) return;
    const history: AiTurn[] = msgs
      .filter((m): m is Msg & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    setDraft('');
    setMsgs((prev) => [...prev, { id: uid(), role: 'user', text }]);
    setBusy(true);

    if (viaTab || kind === 'lam_moi_tab' || isVexereTabRequest(text) || isLamMoiRequest(text)) {
      // Đọc trạng thái máy trước khi gửi: nếu không có máy nào trực thì hết giờ sẽ báo đúng lý do.
      // Vẫn gửi lệnh: tiện ích bản cũ chưa biết báo trực nhưng vẫn nhận được lệnh.
      const t = await docTrangThaiMay();
      setMay(t);
      setMayDaDoc(true);
      // Đọc tab Vexere trên máy văn phòng qua hàng đợi, không đi qua AI
      const slot = uid();
      const patch = (id: string, fn: (m: Msg) => Msg) => setMsgs((prev) => prev.map((m) => (m.id === id ? fn(m) : m)));
      setMsgs((prev) => [...prev, { id: slot, role: 'assistant', text: tabCmdStatusText('cho') }]);
      // Câu "làm mới tab Vexere" do người dùng gõ cũng chạy như nút bấm
      const loai: TabCmdKind = kind === 'lam_moi_tab' || (isLamMoiRequest(text) && !isVexereTabRequest(text)) ? 'lam_moi_tab' : 'doc_lich_tab';
      const hetGio = loai === 'lam_moi_tab' ? TAB_LAM_MOI_TIMEOUT_TEXT : TAB_TIMEOUT_TEXT;
      const onLateTab = (late: string) => setMsgs((prev) => [...prev, { id: uid(), role: 'assistant', text: late }]);
      const onStatusTab = (st: Parameters<Parameters<typeof runTabCommand>[1]>[0]) => patch(slot, (m) => ({ ...m, text: tabCmdStatusText(st) }));
      const hint = loai === 'lam_moi_tab' ? 'vexere' : hintTuCau(text);
      let r: Awaited<ReturnType<typeof runTabCommand>>;
      if (loai === 'doc_lich_tab' && hint === 'vexere') {
        // Câu không ghi ngày: đọc hôm nay và ngày mai theo tuần tự (mỗi ngày một lệnh
        // trên hàng đợi, máy văn phòng tự chuyển ngày tab giữa hai lệnh), rồi gom kết quả.
        const cacNgay: TabCmdResult[] = [];
        const loiNgay: string[] = [];
        let loiDau: string | null = null;
        const danhSachNgay = ngayTiepTheo(SO_NGAY_TIEP_THEO);
        for (const [i, d] of danhSachNgay.entries()) {
          if (i > 0) patch(slot, (m) => ({ ...m, text: `Đã đọc xong ngày ${danhSachNgay[0]?.slice(8)}/${danhSachNgay[0]?.slice(5, 7)}, đang đọc ngày ${d.slice(8)}/${d.slice(5, 7)}…` }));
          const rr = await runTabCommand(`vexere ngay:${d}`, onStatusTab, onLateTab, loai);
          if (rr.ok) cacNgay.push(rr.result);
          else { loiDau ??= rr.error; loiNgay.push(`Ngày ${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}: ${rr.error}`); }
        }
        if (cacNgay.length) {
          const gop = gopKetQuaNhieuNgay(cacNgay);
          if (loiNgay.length) gop.loi = [...gop.loi, ...loiNgay];
          r = { ok: true, result: gop };
        } else {
          r = { ok: false, error: loiDau ?? 'Không đọc được lịch Vexere.' };
        }
      } else {
        r = await runTabCommand(hint, onStatusTab, onLateTab, loai);
      }
      if (r.ok) {
        patch(slot, (m) => ({ ...m, text: loai === 'lam_moi_tab' ? 'Đã làm mới tab Vexere trên máy văn phòng. Giờ gửi lại lệnh lấy lịch.' : tabCmdResultText(r.result) }));
      } else {
        // Hết giờ mà biết máy văn phòng không trực: nói rõ máy báo lần cuối khi nào, thay câu chung chung
        const loi = r.error === hetGio && t && !t.truc ? mayKhongTrucText(t) : r.error;
        patch(slot, (m) => ({ ...m, role: 'error', text: loi, retryPrompt: text }));
      }
      setBusy(false);
      return;
    }

    const ac = new AbortController();
    ctrlRef.current = ac;
    try {
      const ctxText = sendCtx ? captureScreenContext() : undefined;
      const res = await askAi({
        message: text,
        history,
        screen: label,
        context: ctxText,
        tenant: tenantName || undefined,
        signal: ac.signal,
      });
      setMsgs((prev) => [...prev, { id: uid(), role: 'assistant', text: res.reply }]);
      setStatus((prev) => (prev ? { ...prev, gemini: true } : prev));
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        setMsgs((prev) => [...prev, { id: uid(), role: 'error', text: 'Đã dừng câu trả lời.', retryPrompt: text }]);
      } else {
        const message = e instanceof Error ? e.message : 'Không gọi được AI, vui lòng thử lại.';
        setMsgs((prev) => [...prev, { id: uid(), role: 'error', text: message, retryPrompt: text }]);
        if (/chưa cấu hình khóa/i.test(message)) {
          setStatus({ gemini: false });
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

  function pickInbox(id: string | null) {
    setSelectedId(id);
    setReplyDraft('');
    setMsgInfo(null);
    setMsgError(null);
  }

  async function draftReply() {
    if (!customerMessage || messengerBusy) return;
    setMsgInfo(null);
    setMsgError(null);
    setDrafting(true);
    const ac = new AbortController();
    msgCtrlRef.current = ac;
    try {
      const res = await draftMessengerReply({
        customerMessage,
        tenant: tenantName || undefined,
        signal: ac.signal,
      });
      setReplyDraft(res.reply);
      setStatus((prev) => (prev ? { ...prev, gemini: true } : prev));
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        setMsgError('Đã dừng soạn nháp.');
      } else {
        setMsgError(e instanceof Error ? e.message : 'Không soạn được nháp, vui lòng thử lại.');
        if (e instanceof Error && /chưa cấu hình khóa/i.test(e.message)) setStatus({ gemini: false });
      }
    } finally {
      if (msgCtrlRef.current === ac) msgCtrlRef.current = null;
      setDrafting(false);
    }
  }

  async function sendToMessenger() {
    const text = replyDraft.trim();
    if (!text || messengerBusy) return;
    setMsgInfo(null);
    setMsgError(null);
    setSending(true);
    try {
      if (selected) {
        await queueAndSendInboxReply(selected.id, text);
        setInbox((prev) => prev.filter((x) => x.id !== selected.id));
        pickInbox(null);
        setMsgInfo('Đã gửi tới Messenger.');
      } else if (recipientId.trim()) {
        await sendDirectMessage(recipientId.trim(), text);
        setReplyDraft('');
        setMsgInfo('Đã gửi tới Messenger.');
      } else {
        setMsgError('Chọn tin trong danh sách hoặc nhập PSID khách để gửi.');
      }
    } catch (e) {
      setMsgError(e instanceof Error ? e.message : 'Gửi không thành công, vui lòng thử lại.');
    } finally {
      setSending(false);
    }
  }

  const missingGemini = status !== null && !status.gemini;

  if (hideFab && !open) return null;

  return (
    <>
    {open && <div className="ai-scrim no-print" aria-hidden="true" onClick={closeDock} />}
    <div className="ai-dock no-print" data-open={open ? '1' : '0'}>
      {open && (
        <section className={voiceOn ? 'ai-panel ai-voice-open' : 'ai-panel'} role="dialog" aria-label="Hỏi AI" aria-modal="false">
          <header className="ai-head">
            <div className="ai-title">
              <SparkIcon size={16} />
              <b>Hỏi AI</b>
              <span className="ai-screen-tag" title={`Màn hình đang xem: ${label}`}>{label}</span>
            </div>
            <div className="ai-head-acts">
              {tab === 'gemini' && msgs.length > 0 && !busy && (
                <button type="button" className="ai-icon-btn" title="Xóa cuộc trò chuyện" aria-label="Xóa cuộc trò chuyện" onClick={() => setMsgs([])}>
                  Xóa
                </button>
              )}
              <button type="button" className="ai-icon-btn" title="Thu gọn (Esc)" aria-label="Thu gọn khung Hỏi AI" onClick={closeDock}>
                ✕
              </button>
            </div>
          </header>

          <div className="ai-model-bar" role="radiogroup" aria-label="Chọn tab">
            {AI_TABS.map((t) => {
              const on = tab === t.id;
              const avail = t.id === 'gemini' ? (status ? status.gemini : null) : (fanpage ? fanpage.connected : null);
              const title = t.id === 'gemini'
                ? (avail === false ? 'Gemini: chưa cấu hình khóa trên server' : avail === true ? 'Gemini: sẵn sàng' : 'Gemini')
                : (avail === false ? 'Messenger Fanpage: chưa kết nối Fanpage' : avail === true ? `Messenger Fanpage: đã kết nối ${fanpage?.page_name ?? ''}` : 'Messenger Fanpage');
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={on ? 'ai-seg on' : 'ai-seg'}
                  onClick={() => pickTab(t.id)}
                  title={title}
                >
                  {avail !== null && <span className={`ai-dot ${avail ? 'ok' : 'off'}`} aria-hidden="true" />}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {tab === 'gemini' ? (
            <>
              {voiceOn ? (
                <div className="ai-voice">
                  {LiveComp && liveAllowed
                    ? <LiveComp embedded wish={voiceWish} screenRequest={screenRequest} onExit={exitVoice} screenKey={screenKey} screenLabel={screenLabel} tenantName={tenantName} tenantId={tenantId ?? ''} />
                    : <p className="ai-hello">Đang nạp Trợ lý AI Đa phương thức…</p>}
                </div>
              ) : (
              <div className="ai-msgs" ref={listRef}>
                {missingGemini && (
                  <div className="ai-warn ai-gemini-warn" role="status">
                    Chưa có khóa <b>Gemini</b>: nhà xe chưa kết nối API Key riêng và máy chủ cũng chưa cấu hình khóa chung.
                    Người có quyền <b>Sửa cấu hình nhà xe</b> vào <b>Cấu hình → AI &amp; Sáng tạo</b> để kết nối khóa của chính nhà xe.
                  </div>
                )}
                {msgs.length === 0 ? (
                  <div className="ai-empty">
                    <p className="ai-hello">
                      Đang dùng <b>Gemini</b> cho mục <b>{label}</b>. Chọn nhanh hoặc nhập câu hỏi bên dưới:
                    </p>
                    <div className="ai-chips ai-chips-grid">
                      {suggestions.filter((s) => !s.tab).map((s) => (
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
                          <span>Gemini</span>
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
                          Thử lại với Gemini
                        </button>
                      )}
                    </div>
                  ))
                )}
                {busy && (
                  <div className="ai-msg assistant">
                    <div className="ai-bubble ai-typing" aria-live="polite">
                      <span className="ai-dots" aria-hidden="true"><i /><i /><i /></span>
                      <span>Gemini đang trả lời…</span>
                      <button type="button" className="ai-stop" onClick={stop}>Dừng</button>
                    </div>
                  </div>
                )}
                {vexereChip && !voiceOn && (
                  <details className="ai-vexere-card">
                    <summary className="ai-vexere-sum" title="Trạng thái máy văn phòng & các nút lấy lịch Vexere — bấm để mở/thu gọn">
                      <span className="ai-vexere-title">Lịch Vexere</span>
                      {mayDaDoc && may ? (
                        <span className={`ai-may-trangthai ${may.truc ? 'truc' : 'nghi'}`} role="status">
                          {may.truc ? (
                            <>
                              <b>Máy văn phòng đang trực</b>
                              {may.version && <span> (tiện ích {may.version})</span>}
                              {may.loi && <span className="ai-may-loi"> — lỗi gần nhất: {may.loi}</span>}
                            </>
                          ) : (
                            <>
                              <b>Máy văn phòng không trực</b>
                              <span>
                                {may.giay == null
                                  ? ' — chưa lần nào bật tiện ích đọc tab Vexere.'
                                  : ` — báo lần cuối ${may.giay < 120 ? `${may.giay} giây` : `${Math.round(may.giay / 60)} phút`} trước.`}
                              </span>
                            </>
                          )}
                        </span>
                      ) : (
                        <span className="ai-may-trangthai" role="status"><b>Máy văn phòng</b><span> — đang kiểm tra…</span></span>
                      )}
                      <span className="ai-vexere-chev" aria-hidden="true" />
                    </summary>
                    <div className="ai-chips ai-chips-fixed">
                      {mayDaDoc && may && !may.truc && (
                        <span className="ai-may-hint">
                          Bật Chrome và đăng nhập tiện ích trên máy văn phòng.
                          <a className="ai-may-tai" href={TAB_EXT_DOWNLOAD} download>Tải tiện ích</a>
                        </span>
                      )}
                      <button type="button" className="ai-chip" disabled={busy} onClick={() => void send(vexereChip.prompt, true)}>
                        {vexereChip.label}
                      </button>
                      <button type="button" className="ai-chip" disabled={busy} onClick={() => void send(VEXERE_MAI_CHIP.prompt, true)}>
                        {VEXERE_MAI_CHIP.label}
                      </button>
                      <button
                        type="button"
                        className="ai-chip"
                        disabled={busy}
                        title="Tải lại trang Vexere trên máy văn phòng khi trang bị treo hoặc hiện dữ liệu cũ"
                        onClick={() => void send('Làm mới tab Vexere trên máy văn phòng', false, 'lam_moi_tab')}
                      >
                        Làm mới tab Vexere
                      </button>
                      <div className="ai-date-row">
                        <input
                          type="date"
                          aria-label="Chọn ngày lấy lịch vé xe rẻ"
                          value={ngayChon}
                          disabled={busy}
                          onChange={(e) => setNgayChon(e.target.value)}
                        />
                        <button
                          type="button"
                          className="ai-chip"
                          disabled={busy || !ngayChon}
                          onClick={() => {
                            const [y, mo, d] = ngayChon.split('-');
                            void send(`Cập nhật lịch vé xe rẻ ngày ${d}/${mo}/${y} điền vào app`, true);
                          }}
                        >
                          Lấy lịch ngày đã chọn
                        </button>
                      </div>
                    </div>
                  </details>
                )}
              </div>
              )}

              <form className="ai-foot" onSubmit={(e) => { e.preventDefault(); void send(); }}>
                {/* Composer kiểu ChatGPT: [+] ô nhập [công cụ] [Gửi] [🎙] — 1 thanh duy nhất cho chữ & giọng nói */}
                <div className="ai-compose ai-compose2">
                  <div className="ai-plus-wrap">
                    <button type="button" className="ai-plus" aria-label="Thêm công cụ" title="Đính kèm / công cụ nhanh"
                      aria-expanded={plusOpen} onClick={() => setPlusOpen((v) => !v)}>+</button>
                    {plusOpen && (
                      <div className="ai-plus-menu" role="menu" aria-label="Công cụ nhanh">
                        <button type="button" role="menuitemcheckbox" aria-checked={sendCtx} className="ai-plus-item"
                          onClick={() => toggleCtx(!sendCtx)}>
                          🖥 Gửi kèm nội dung màn hình {sendCtx ? '✓' : ''}
                          <small>Che nội dung màn hình (12 chữ số cuối)</small>
                        </button>
                        {liveAllowed && (
                          <>
                            <button type="button" role="menuitem" className="ai-plus-item" onClick={() => enterVoice('camera')}>📷 Mở camera</button>
                            <button type="button" role="menuitem" className="ai-plus-item" onClick={() => enterVoice('screen')}>🖥 Chia sẻ màn hình</button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <textarea
                    ref={inputRef}
                    rows={1}
                    value={draft}
                    maxLength={4000}
                    disabled={busy || voiceOn}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={onInputKey}
                    placeholder={voiceOn ? 'Đang ở chế độ giọng nói — bấm ⌨ hoặc 🎙 để trở lại chat chữ' : 'Hỏi Gemini…'}
                    title="Enter để gửi · Shift+Enter xuống dòng"
                    aria-label="Nhập câu hỏi cho AI"
                  />
                  <div className="ai-compose-acts">
                    <button type="button" className={`ai-chip ai-ctx-chip${sendCtx ? ' on' : ''}`} aria-pressed={sendCtx}
                      aria-label="Gửi kèm nội dung màn hình đang xem" title="Gửi kèm nội dung màn hình đang xem (che số 12 chữ số)"
                      onClick={() => toggleCtx(!sendCtx)}>🖥</button>
                    <button type="submit" className="btn primary small ai-send" disabled={busy || voiceOn || !draft.trim()}>
                      Gửi
                    </button>
                    {liveAllowed !== false && (
                      <button type="button" className={`ai-voice-btn${voiceOn ? ' on' : ''}`}
                        aria-label="Giọng nói / Trợ lý Đa phương thức"
                        title={voiceOn ? 'Đang bật giọng nói — bấm để trở lại chat chữ' : 'Giọng nói / Trợ lý Đa phương thức'}
                        disabled={!liveAllowed}
                        onClick={() => { if (voiceOn) exitVoice(); else enterVoice('open'); }}>🎙</button>
                    )}
                  </div>
                </div>
              </form>
            </>
          ) : (
            <div className="ai-msgs" ref={listRef}>
              <div className="ai-messenger">
                {fanpage && !fanpage.connected && (
                  <div className="ai-warn" role="status">
                    Fanpage chưa kết nối. Kết nối ở <b>Cài đặt › Công ty › Fanpage Facebook</b> để gửi tin.
                  </div>
                )}
                {missingGemini && (
                  <div className="ai-warn" role="status">
                    Máy chủ chưa cấu hình khóa <b>Gemini</b> (<code>GEMINI_API_KEY</code> hoặc <code>AI_PROVIDERS</code>), chưa soạn nháp bằng AI được.
                  </div>
                )}

                <div className="ai-label-row">
                  <p className="ai-label">Tin khách chưa trả lời</p>
                  <button type="button" className="ai-link-btn" disabled={inboxLoading} onClick={() => void loadMessenger()}>
                    {inboxLoading ? 'Đang tải…' : 'Tải lại'}
                  </button>
                </div>
                {inbox.length === 0 ? (
                  <p className="ai-hello">Chưa có tin chờ trả lời. Bạn có thể dán nội dung tin khách bên dưới.</p>
                ) : (
                  <div className="ai-inbox-list">
                    {inbox.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={m.id === selectedId ? 'ai-inbox-item on' : 'ai-inbox-item'}
                        onClick={() => pickInbox(m.id === selectedId ? null : m.id)}
                      >
                        <span className="ai-inbox-meta">
                          <span>{m.channel === 'tin_nhan' ? 'Tin nhắn' : 'Bình luận'} · {m.sender_name || 'Khách'}</span>
                          <span>{fmtTime(m.received_at)}</span>
                        </span>
                        <span className="ai-inbox-text">{m.message}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="ai-label-row">
                  <p className="ai-label">Tin khách</p>
                  {selected && (
                    <button type="button" className="ai-link-btn" onClick={() => pickInbox(null)}>Bỏ chọn</button>
                  )}
                </div>
                {selected ? (
                  <div className="ai-customer-box">{selected.message}</div>
                ) : (
                  <textarea
                    className="ai-textarea"
                    rows={3}
                    value={manualMsg}
                    maxLength={2000}
                    disabled={messengerBusy}
                    onChange={(e) => setManualMsg(e.target.value)}
                    placeholder="Hoặc dán nội dung tin khách gửi từ Fanpage…"
                    aria-label="Nội dung tin khách"
                  />
                )}
                {!selected && (
                  <input
                    className="ai-input"
                    value={recipientId}
                    maxLength={200}
                    disabled={messengerBusy}
                    onChange={(e) => setRecipientId(e.target.value)}
                    placeholder="PSID khách (để gửi trực tiếp, tùy chọn)"
                    aria-label="PSID khách"
                  />
                )}

                <p className="ai-label">Câu trả lời (sửa trước khi gửi)</p>
                <textarea
                  className="ai-textarea"
                  rows={4}
                  value={replyDraft}
                  maxLength={2000}
                  disabled={messengerBusy}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  placeholder="Nháp trả lời của AI hiện ở đây, sửa lại rồi bấm Gửi tới Messenger…"
                  aria-label="Câu trả lời"
                />
                <div className="ai-actions">
                  <button type="button" className="btn small" disabled={messengerBusy || !customerMessage} onClick={() => void draftReply()}>
                    {drafting ? 'Đang soạn…' : 'Soạn bằng AI'}
                  </button>
                  <button type="button" className="btn small" disabled={!replyDraft.trim()} onClick={() => void copy('messenger-reply', replyDraft)}>
                    {copiedId === 'messenger-reply' ? 'Đã chép' : 'Sao chép'}
                  </button>
                  <button
                    type="button"
                    className="btn primary small"
                    disabled={messengerBusy || !replyDraft.trim() || fanpage?.connected === false}
                    onClick={() => void sendToMessenger()}
                  >
                    {sending ? 'Đang gửi…' : 'Gửi tới Messenger'}
                  </button>
                </div>
                {msgError && <p className="ai-error" role="alert">{msgError}</p>}
                {msgInfo && <p className="ai-info" role="status">{msgInfo}</p>}
                <p className="ai-note">AI soạn nháp từ giá vé / giờ chạy thật của nhà xe. Kiểm tra và sửa trước khi gửi; không tự sửa dữ liệu TMS.</p>
              </div>
            </div>
          )}
        </section>
      )}

      <button
        type="button"
        className={open ? 'ai-fab on' : 'ai-fab'}
        aria-expanded={open}
        aria-label={open ? 'Đóng khung Hỏi AI' : 'Mở trợ lý Hỏi AI'}
        onClick={() => { if (open) setVoiceOn(false); setOpen((v) => !v); }}
      >
        <SparkIcon size={16} />
        <span>{open ? 'Thu gọn' : 'Hỏi AI'}</span>
      </button>
    </div>
    </>
  );
}
