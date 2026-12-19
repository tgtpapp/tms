// Kết nối Gemini API Key riêng của từng nhà xe (Cấu hình → AI & Sáng tạo).
// - Khóa được nhập ở đây, lưu vào Supabase Vault qua RPC kiểm tra quyền `settings.edit` của chính nhà xe.
// - Sau khi lưu, khóa KHÔNG hiển thị lại trên trình duyệt (ô nhập luôn rỗng).
// - Không dùng khóa dùng chung / khóa của nhà xe khác; giữ đúng model đã chọn (không tự đổi model).
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { confirmInApp } from '../lib/confirm';
import { supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { verifyGeminiKey } from '../lib/aiChat';

type ConnectionStatus = { connected: boolean; model?: string; connected_at?: string };

const MODELS: [string, string][] = [
  ['gemini-3.8-flash', 'Gemini 3.8 Flash'],
  ['gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite'],
];

export function GeminiTenantSettings({ canEdit, canView = canEdit, showLiveToggle = false, liveOn = true, onLiveSaved }: {
  canEdit: boolean; canView?: boolean; showLiveToggle?: boolean; liveOn?: boolean; onLiveSaved?: () => void;
}) {
  const toast = useToast();
  const [status, setStatus] = useState<ConnectionStatus | null>(null);   // null: đang đọc trạng thái
  const [err, setErr] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(MODELS[0]![0]);
  const [busy, setBusy] = useState(false);
  const [liveBusy, setLiveBusy] = useState(false);

  // Bật/tắt Trợ lý AI Đa phương thức — cùng khối cấu hình; báo ngay cho nút trợ lý trên màn hình
  // (tắt = ẩn nút + ngừng phiên đang mở) bằng sự kiện, không cần tải lại trang.
  async function toggleLive(on: boolean) {
    setLiveBusy(true);
    const { error } = await supabase.from('tenant_settings').upsert([{ key: 'ai.tro_ly_da_phuong_thuc', value: on }], { onConflict: 'tenant_id,key' });
    setLiveBusy(false);
    if (error) return toast('error', error.message);
    window.dispatchEvent(new CustomEvent('tms:ai-live-switch', { detail: { on } }));
    toast('ok', on ? 'Đã bật Trợ lý AI Đa phương thức' : 'Đã tắt Trợ lý AI Đa phương thức');
    onLiveSaved?.();
  }

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('tenant_gemini_connection', { p_action: 'status', p_api_key: null, p_model: MODELS[0]![0] });
    if (error) { setErr(error.message); return; }
    const next = (data ?? { connected: false }) as ConnectionStatus;
    setStatus(next);
    if (next.model) setModel(next.model);
  }, []);

  // Chỉ người có quyền AI (hoặc quyền sửa cấu hình) mới gọi đọc trạng thái — tránh lỗi quyền ở màn Cấu hình.
  useEffect(() => { if (canView) void load(); }, [load, canView]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!canEdit) return toast('error', 'Bạn không có quyền cấu hình AI.');
    if (!apiKey.trim()) return toast('error', 'Dán Gemini API Key trước khi lưu.');
    setBusy(true);
    // Kiểm tra khóa với Google TRƯỚC khi lưu: khóa sai/hết hạn mức thì không lưu, nhà xe biết ngay.
    // Khóa chỉ đi tới máy chủ của chính hệ thống rồi tới Google, không gửi nơi khác, không ghi log.
    try {
      await verifyGeminiKey(apiKey.trim(), model);
    } catch (error) {
      setBusy(false);
      return toast('error', error instanceof Error ? error.message : 'Không kiểm tra được khóa Gemini.');
    }
    const { data, error } = await supabase.rpc('tenant_gemini_connection', { p_action: 'save', p_api_key: apiKey.trim(), p_model: model });
    setBusy(false);
    setApiKey('');   // không giữ khóa trong bộ nhớ trình duyệt sau khi lưu
    if (error) return toast('error', error.message);
    setStatus((data ?? { connected: true, model }) as ConnectionStatus);
    setErr('');
    toast('ok', 'Đã kiểm tra và lưu khóa Gemini riêng cho nhà xe này');
  }

  async function disconnect() {
    if (!canEdit || !await confirmInApp('Ngắt kết nối Gemini của nhà xe này? Sau khi ngắt, Hỏi AI sẽ tạm ngừng cho đến khi nhà xe kết nối lại API Key riêng.')) return;
    setBusy(true);
    const { error } = await supabase.rpc('tenant_gemini_connection', { p_action: 'disconnect', p_api_key: null, p_model: model });
    setBusy(false);
    if (error) return toast('error', error.message);
    setStatus({ connected: false });
    toast('ok', 'Đã ngắt kết nối Gemini của nhà xe');
  }

  return (
    <section className="card form">
      <h2>Hỏi AI &amp; Trợ lý AI Đa phương thức · Gemini riêng của nhà xe</h2>
      <p className="small">
        Mỗi nhà xe dùng API Key Google AI Studio của <b>chính mình</b>: hạn mức tính vào tài khoản Google của nhà xe,
        không dùng khóa của nhà xe khác. Khóa lưu trong Supabase Vault (mã hóa), không hiện lại trên trình duyệt.
      </p>
      <div className="actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <a className="btn" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Mở Google AI Studio · Tạo API Key ↗</a>
        <a className="btn" href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noreferrer">Xem hạn mức Gemini ↗</a>
      </div>
      {err && <p className="error-text small">Chưa đọc được trạng thái kết nối: {err}</p>}
      <p>
        <b>Trạng thái:</b>{' '}
        {status === null ? 'Đang kiểm tra…'
          : status.connected ? <>Đã kết nối · model <b>{status.model ?? model}</b></> : 'Chưa kết nối'}
      </p>
      {canView && <form onSubmit={(e) => void save(e)}>
        <label>Gemini API Key
          <input type="password" autoComplete="new-password" spellCheck={false} value={apiKey}
            onChange={(e) => setApiKey(e.target.value)} disabled={!canEdit || busy}
            placeholder={status?.connected ? 'Dán khóa mới nếu muốn thay — khóa cũ không hiện lại' : 'Dán API Key bắt đầu bằng AIza… hoặc AQ.…'} />
        </label>
        <label>Model dùng cho Hỏi AI
          <select value={model} onChange={(e) => setModel(e.target.value)} disabled={!canEdit || busy}>
            {MODELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <div className="actions">
          <button type="submit" className="btn primary" disabled={!canEdit || busy || !apiKey.trim()}>
            {busy ? 'Đang lưu…' : status?.connected ? 'Cập nhật khóa' : 'Kết nối Gemini'}
          </button>
          {status?.connected && <button type="button" className="btn" disabled={!canEdit || busy} onClick={() => void disconnect()}>Ngắt kết nối</button>}
        </div>
      </form>}
      {!canEdit && <p className="muted small">Cần quyền <b>Sửa cấu hình nhà xe</b> để kết nối hoặc đổi API Key.</p>}
      {!canView && <p className="muted small">Cần quyền <b>Sử dụng trợ lý AI</b> để xem trạng thái kết nối.</p>}

      {showLiveToggle && (
        <>
          <hr className="ai-card-sep" />
          <h3>Trợ lý AI Đa phương thức (giọng nói)</h3>
          <label className="check">
            <input type="checkbox" checked={liveOn} disabled={liveBusy}
              onChange={(e) => void toggleLive(e.target.checked)} /> Bật trợ lý: nghe, nói, camera, chia sẻ màn hình, tra cứu và thao tác có xác nhận
          </label>
          <p className="muted small">
            Dùng model Live riêng <b>gemini-3.8-live</b> — không cần chọn ở đây; khóa hiện tại:{' '}
            {status?.connected ? <b>sẵn sàng (đã kết nối)</b> : <b>chưa kết nối</b>}.
            Bật thì nút <b>Hỏi AI</b> có thêm nút 🎙; tắt thì ẩn nút giọng nói ngay (phiên đang mở ngừng ngay), nhân viên ở tab khác thấy sau khi tải lại.
            Tắt nhanh toàn hệ thống: đặt <code>VITE_AI_LIVE=0</code> lúc build.
          </p>
        </>
      )}
      <p className="muted small">
        Model đã chọn được giữ nguyên, hệ thống không tự chuyển khi lỗi; hạn mức miễn phí tùy tài khoản Google.
        Trợ lý giọng nói báo lỗi ngay trên màn hình nếu khóa không dùng được Gemini Live — sửa gói/hạn mức rồi thử lại.
      </p>
    </section>
  );
}
