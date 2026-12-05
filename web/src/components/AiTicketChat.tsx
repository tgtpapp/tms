// Khung nhắn tin cho AI để lưu vé vào database (dùng ở màn Điều hành và màn Bán vé).
// - Dán / gõ nội dung vé (tin khách gửi, bảng Vexere…) rồi gửi: máy chủ đọc bằng AI, kiểm tra dữ liệu rồi mới ghi.
// - Vé đọc rõ: hiện kết quả ngay trong khung chat kèm nút Hoàn tác.
// - Nội dung có lịch chạy: hiện bảng so sánh (mới thêm / đã có sẵn / khác biệt) + nút "Cập nhật"
//   ghi cả lịch chạy lẫn vé trong một lần.
// - Thiếu / mơ hồ: AI hỏi lại đúng một câu ngắn, không đoán.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';
import { fmtDate } from './Documents';
import { useToast } from '../lib/toast';
import { errMsg } from '../lib/supabase';
import {
  applyTickets, money, PREVIEW_TEXT, readTickets, STATUS_TEXT, undoTickets,
  type AiApplied, type AiLoi, type AiPreviewRow, type AiReadResult, type AiScheduleRow, type AiTicketRow,
} from '../lib/aiTicket';

interface Msg {
  id: number;
  role: 'user' | 'ai' | 'error';
  text: string;
  result?: AiReadResult;
  /** Đã ghi (vé hoặc lịch) và chưa hoàn tác */
  actionId?: string | null;
  undone?: boolean;
  applied?: AiApplied;
}

const intro = 'Dán nội dung vé hoặc tin khách gửi vào ô dưới rồi gửi. AI đọc, kiểm tra rồi lưu vé vào database; không rõ thì hỏi lại.';

const loiList = (list: AiLoi[] | undefined) =>
  (list ?? []).map((x) => `${x.ghe ? `Ghế ${x.ghe}: ` : ''}${x.loi}`);

function AppliedBox({ applied }: { applied: AiApplied }) {
  const ve = applied.ve;
  const lich = applied.lich;
  const lines: string[] = [];
  if (ve) lines.push(`Đã lưu ${ve.saved} vé`);
  if (lich) lines.push(`Lịch chạy: thêm ${lich.moi} chuyến${lich.cap_nhat ? `, điền loại xe ${lich.cap_nhat} chuyến` : ''}`);
  const errs = [...loiList(ve?.loi), ...loiList(lich?.loi)];
  return (
    <div className="ai-ticket-res">
      <div>{lines.join(' · ')}</div>
      {errs.length > 0 && <ul className="ai-ticket-loi">{errs.map((e, i) => <li key={i}>{e}</li>)}</ul>}
    </div>
  );
}

function TicketTable({ rows }: { rows: AiTicketRow[] }) {
  return (
    <div className="table-wrap ai-ticket-tbl">
      <table className="plist">
        <thead><tr><th>Ngày</th><th>Tuyến</th><th>Giờ</th><th>Ghế</th><th>Khách</th><th>Trạng thái</th><th>Đón / trả</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{r.ngay ? fmtDate(r.ngay) : '?'}</td>
              <td>{r.tuyen}</td>
              <td>{r.gio}</td>
              <td>{r.ghe}</td>
              <td>{r.ten ?? '—'}{r.sdt ? <div className="small muted">{r.sdt}</div> : null}</td>
              <td>{STATUS_TEXT[r.trang_thai]}{r.trang_thai === 'coc' && r.coc ? <div className="small muted">Cọc {money(r.coc)}</div> : null}</td>
              <td>{r.don || '—'} / {r.tra || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AiTicketChat({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void | Promise<void> }) {
  const toast = useToast();
  const [msgs, setMsgs] = useState<Msg[]>([{ id: 0, role: 'ai', text: intro }]);
  const [txt, setTxt] = useState('');
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const seq = useRef(1);

  useEffect(() => {
    const el = boxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs, busy]);

  const add = useCallback((m: Omit<Msg, 'id'>) => {
    setMsgs((list) => [...list, { ...m, id: seq.current++ }]);
  }, []);

  async function send() {
    const text = txt.trim();
    if (!text || busy) return;
    add({ role: 'user', text });
    setTxt('');
    setBusy(true);
    try {
      const r = await readTickets(text);
      if (r.kind === 'hoi_lai' || r.kind === 'khong_co') {
        add({ role: 'ai', text: r.question ?? 'Bạn dán lại nội dung vé giúp mình nhé?', result: r });
      } else if (r.applied) {
        add({ role: 'ai', text: '', result: r, actionId: r.applied.action_id ?? null, applied: r.applied });
        void onChanged?.();
      } else {
        add({ role: 'ai', text: '', result: r });
      }
    } catch (e) {
      add({ role: 'error', text: errMsg(e) });
    } finally {
      setBusy(false);
    }
  }

  async function update(m: Msg) {
    if (!m.result || busy) return;
    setBusy(true);
    try {
      const r = await applyTickets(m.result.tickets ?? [], m.result.schedules ?? []);
      const applied = r.applied ?? {};
      setMsgs((list) => list.map((x) => (x.id === m.id
        ? { ...x, applied, actionId: applied.action_id ?? null, result: { ...x.result!, preview: undefined } }
        : x)));
      toast('ok', 'Đã cập nhật lịch chạy và vé');
      void onChanged?.();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function undo(m: Msg) {
    if (busy) return;
    setBusy(true);
    try {
      await undoTickets(m.actionId ?? null);
      setMsgs((list) => list.map((x) => (x.id === m.id ? { ...x, undone: true } : x)));
      toast('ok', 'Đã hoàn tác lần ghi gần nhất');
      void onChanged?.();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal wide title="Nhắn tin cho AI để lưu vé" onClose={onClose}>
      <div className="ai-ticket">
        <div className="ai-msgs ai-ticket-msgs" ref={boxRef}>
          {msgs.map((m) => (
            <div key={m.id} className={`ai-msg ${m.role === 'user' ? 'user' : m.role === 'error' ? 'error' : 'assistant'}`}>
              {m.role !== 'user' && <div className="ai-msg-meta"><b>AI</b>{m.result?.provider ? <span>{m.result.provider}</span> : null}</div>}
              {m.text ? <div className="ai-bubble">{m.text}</div> : null}
              {m.role === 'ai' && m.result && (m.result.tickets?.length ?? 0) > 0 && (
                <div className="ai-bubble ai-ticket-body">
                  <TicketTable rows={m.result.tickets!} />
                </div>
              )}
              {m.role === 'ai' && m.result && (m.result.preview?.length ?? 0) > 0 && !m.applied && (
                <div className="ai-bubble ai-ticket-body">
                  <PreviewTable rows={m.result.preview!} schedules={m.result.schedules ?? []} />
                </div>
              )}
              {m.applied && <div className="ai-bubble ai-ticket-body"><AppliedBox applied={m.applied} /></div>}
              {(m.result?.warnings?.length ?? 0) > 0 && (
                <div className="ai-bubble ai-ticket-body ai-ticket-warn">
                  {m.result!.warnings!.map((w, i) => <div key={i}>{w}</div>)}
                </div>
              )}
              {m.role === 'ai' && m.result && ((m.result.preview?.length ?? 0) > 0 || m.applied) && (
                <div className="ai-msg-acts">
                  {!m.applied && (m.result.preview?.length ?? 0) > 0 && (
                    <button type="button" className="btn small primary" disabled={busy} onClick={() => void update(m)}>Cập nhật</button>
                  )}
                  {m.applied && !m.undone && (
                    <button type="button" className="btn small" disabled={busy} onClick={() => void undo(m)}>Hoàn tác</button>
                  )}
                  {m.undone && <span className="small muted">Đã hoàn tác</span>}
                </div>
              )}
            </div>
          ))}
          {busy && <div className="ai-typing"><span className="ai-dots"><i /><i /><i /></span> AI đang đọc…</div>}
        </div>
        <div className="ai-foot">
          <textarea
            className="ai-textarea" rows={3} value={txt} disabled={busy}
            aria-label="Nội dung vé hoặc lịch chạy gửi cho AI"
            placeholder="Dán nội dung vé / tin khách gửi (hoặc bảng lịch chạy) vào đây"
            onChange={(e) => setTxt(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
          />
          <div className="ai-compose">
            <button type="button" className="btn primary" disabled={busy || !txt.trim()} onClick={() => void send()}>Gửi</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function PreviewTable({ rows, schedules }: { rows: AiPreviewRow[]; schedules: AiScheduleRow[] }) {
  return (
    <div className="table-wrap ai-ticket-tbl">
      <table className="plist">
        <thead><tr><th>Ngày</th><th>Tuyến</th><th>Giờ</th><th>Loại xe</th><th>Kết quả</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{r.ngay ? fmtDate(r.ngay) : '?'}</td>
              <td>{r.tuyen}</td>
              <td>{r.gio}</td>
              <td>{schedules[i]?.loai_xe ?? '—'}</td>
              <td>
                <span className={`imp-st ${r.trang_thai === 'moi' ? 'warn' : r.trang_thai === 'khac' ? 'warn' : r.trang_thai === 'co' ? 'ok' : 'bad'}`}>
                  {PREVIEW_TEXT[r.trang_thai]}
                </span>
                {r.ly_do ? <div className="small muted">{r.ly_do}</div> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
