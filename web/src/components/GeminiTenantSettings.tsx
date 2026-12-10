import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';

type ConnectionStatus = { connected: boolean; model?: string; connected_at?: string };

export function GeminiTenantSettings({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const [status, setStatus] = useState<ConnectionStatus>({ connected: false });
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('gemini-2.5-flash');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!canEdit) return;
    const { data, error } = await supabase.rpc('tenant_gemini_connection', {
      p_action: 'status', p_api_key: null, p_model: 'gemini-2.5-flash',
    });
    if (error) {
      if (!error.message.toLowerCase().includes('permission')) toast('error', error.message);
      return;
    }
    const next = (data ?? { connected: false }) as ConnectionStatus;
    setStatus(next);
    if (next.model) setModel(next.model);
  }, [canEdit, toast]);

  useEffect(() => { void load(); }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!canEdit) return toast('error', 'Bạn không có quyền cấu hình AI.');
    if (!apiKey.trim()) return toast('error', 'Nhập Gemini API Key.');
    setBusy(true);
    const { data, error } = await supabase.rpc('tenant_gemini_connection', {
      p_action: 'save', p_api_key: apiKey.trim(), p_model: model,
    });
    setBusy(false);
    setApiKey('');
    if (error) return toast('error', error.message);
    setStatus((data ?? { connected: true, model }) as ConnectionStatus);
    toast('ok', 'Đã kết nối Gemini cho riêng nhà xe này.');
  }

  async function disconnect() {
    if (!canEdit || !window.confirm('Ngắt kết nối Gemini của nhà xe này?')) return;
    setBusy(true);
    const { error } = await supabase.rpc('tenant_gemini_connection', {
      p_action: 'disconnect', p_api_key: null, p_model: model,
    });
    setBusy(false);
    if (error) return toast('error', error.message);
    setStatus({ connected: false });
    setApiKey('');
    toast('ok', 'Đã ngắt kết nối Gemini.');
  }

  return (
    <section className="card form">
      <h2>Hỏi AI · Gemini riêng của nhà xe</h2>
      <p>Mỗi nhà xe tự kết nối Google AI Studio bằng API Key của mình. Hỏi AI sẽ dùng hạn mức thuộc tài khoản Google đó; không dùng khóa Gemini của nhà xe khác.</p>
      <div className="actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <a className="btn" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Mở Google AI Studio · Tạo API Key ↗</a>
        <a className="btn" href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noreferrer">Xem hạn mức và chi phí Gemini ↗</a>
      </div>
      <p className="muted small">Đăng nhập Google của nhà xe, tạo API Key trong AI Studio rồi dán vào đây. Đăng nhập Gmail vào TMS không tự cấp API Key; đây là bước kết nối riêng.</p>
      <p><strong>Trạng thái:</strong> {status.connected ? 'Đã kết nối' : 'Chưa kết nối'}</p>
      {status.connected && <p className="muted small">Model: {status.model ?? model}. Khóa được lưu trong Supabase Vault, không hiển thị lại trên trình duyệt.</p>}
      <form onSubmit={(e) => void save(e)}>
        <label>Gemini API Key
          <input type="password" autoComplete="new-password" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
            placeholder={status.connected ? 'Dán khóa mới nếu muốn thay đổi' : 'Dán API Key từ Google AI Studio'} disabled={!canEdit || busy} />
        </label>
        <label>Model
          <select value={model} onChange={(e) => setModel(e.target.value)} disabled={!canEdit || busy}>
            <option value="gemini-2.5-flash">Gemini 2.5 Flash</option>
            <option value="gemini-2.5-flash-lite">Gemini 2.5 Flash-Lite</option>
          </select>
        </label>
        <div className="actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn primary" disabled={!canEdit || busy || !apiKey.trim()}>{busy ? 'Đang lưu…' : status.connected ? 'Cập nhật kết nối' : 'Kết nối Gemini'}</button>
          {status.connected && <button type="button" className="btn" disabled={!canEdit || busy} onClick={() => void disconnect()}>Ngắt kết nối</button>}
        </div>
      </form>
      {!canEdit && <p className="muted small">Cần quyền “Sửa cấu hình nhà xe” để kết nối hoặc thay đổi API Key.</p>}
      <p className="muted small">Lưu ý: Gemini có hạn mức miễn phí tùy tài khoản/model/khu vực. Không thể bảo đảm mọi yêu cầu đều miễn phí; hãy kiểm tra Google AI Studio và không bật billing nếu không muốn phát sinh phí. TMS không tự chuyển sang khóa của nhà xe khác.</p>
    </section>
  );
}
