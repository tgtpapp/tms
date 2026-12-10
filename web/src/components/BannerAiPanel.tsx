// Cấu hình ảnh AI cho banner (chỉ người có settings.edit): bật/tắt tự động 24 giờ, hạn mức tháng, tạo ngay, nhật ký.
// Ảnh AI nằm trong kho như ảnh tải lên: thay, tắt hoặc gỡ ở "Quản lý kho ảnh".
import { useCallback, useEffect, useState } from 'react';
import { Modal } from './Modal';
import { errMsg, supabase } from '../lib/supabase';

interface LogRow { id: number; created_at: string; status: 'ok' | 'skipped' | 'error'; run_by: 'cron' | 'manual'; slot: number | null; reason: string | null }

const STATUS: Record<LogRow['status'], string> = { ok: 'Thành công', skipped: 'Bỏ qua', error: 'Lỗi' };
const TRIG: Record<LogRow['run_by'], string> = { cron: 'Tự động', manual: 'Thủ công' };

export function BannerAiPanel({ tenantId, onChanged, onClose }: { tenantId: string; onChanged: () => Promise<void>; onClose: () => void }) {
  const [enabled, setEnabled] = useState(false);
  const [cap, setCap] = useState(30);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const [st, lg] = await Promise.all([
      supabase.rpc('banner_ai_settings_get', { p_tenant_id: tenantId }),
      supabase.from('banner_ai_log').select('id, created_at, status, run_by, slot, reason').eq('tenant_id', tenantId)
        .order('created_at', { ascending: false }).limit(10),
    ]);
    if (st.error) throw st.error;
    if (lg.error) throw lg.error;
    const settings = Array.isArray(st.data) ? st.data[0] : st.data;
    setEnabled(!!settings?.ai_enabled);
    setCap(Number(settings?.ai_monthly_cap ?? 30));
    setLogs((lg.data ?? []) as LogRow[]);
  }, [tenantId]);

  useEffect(() => { void load().catch((e) => setMsg(errMsg(e))); }, [load]);

  async function save(patch: { ai_enabled?: boolean; ai_monthly_cap?: number }) {
    setBusy('Đang lưu…'); setMsg('');
    try {
      const r = await supabase.rpc('banner_ai_settings_set', {
        p_tenant_id: tenantId,
        p_ai_enabled: patch.ai_enabled ?? null,
        p_ai_monthly_cap: patch.ai_monthly_cap ?? null,
      });
      if (r.error) throw r.error;
      setMsg('Đã lưu.');
      await load();
    } catch (e) { setMsg(errMsg(e)); }
    finally { setBusy(''); }
  }

  async function runNow() {
    setBusy('Đang tạo ảnh AI…'); setMsg('');
    try {
      const r = await supabase.functions.invoke('banner-ai', { body: { action: 'manual' } });
      if (r.error) throw r.error;
      const d = (r.data ?? {}) as { status?: string; reason?: string };
      setMsg(d.status === 'ok' ? 'Đã tạo ảnh AI và thêm vào kho.' : (d.reason ?? 'Không tạo được ảnh.'));
      await onChanged();
      await load();
    } catch (e) { setMsg(errMsg(e)); }
    finally { setBusy(''); }
  }

  return (
    <Modal title="Ảnh AI cho banner" onClose={onClose}>
      <p className="muted small">Mỗi 24 giờ (03:00 giờ VN) hệ thống tạo 1 ảnh minh họa nếu đang bật. Giữ 10 ảnh AI gần nhất trong kho.</p>
      <p className="muted small">Lưu ý: cần quản trị viên cấu hình nhà cung cấp AI ở máy chủ trước khi bật. Nếu chưa có cấu hình, hệ thống ghi lỗi vào nhật ký và không tạo ảnh giả.</p>
      <label className="bn-ai-row">
        <input type="checkbox" checked={enabled} disabled={!!busy} onChange={(e) => void save({ ai_enabled: e.target.checked })} />
        Tự tạo ảnh AI mỗi ngày
      </label>
      <label className="bn-ai-row">
        Hạn mức ảnh AI mỗi tháng{' '}
        <input type="number" min={0} max={31} value={cap} disabled={!!busy} className="bn-ai-cap"
               onChange={(e) => setCap(Number(e.target.value))}
               onBlur={() => void save({ ai_monthly_cap: Math.min(31, Math.max(0, Math.round(cap || 0))) })} />
      </label>
      <button type="button" className="btn small" disabled={!!busy || !enabled} onClick={() => void runNow()}>Tạo ảnh AI ngay</button>
      {!enabled ? <p className="muted small">Bật “Tự tạo ảnh AI mỗi ngày” trước khi tạo ngay.</p> : null}
      {busy ? <p className="muted small">{busy}</p> : null}
      {msg ? <p className="muted small" role="status">{msg}</p> : null}
      <h4 className="bn-ai-h">Nhật ký gần đây</h4>
      {logs.length === 0 ? <p className="muted small">Chưa có lần chạy nào.</p> : (
        <ul className="bn-ai-log">
          {logs.map((l) => (
            <li key={l.id}>
              <span className="small">{new Date(l.created_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</span>{' '}
              <b>{STATUS[l.status]}</b> · {TRIG[l.run_by]}{l.slot ? ` · ảnh ${l.slot}` : ''}
              {l.reason ? <span className="muted small"> — {l.reason}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
