// Mục kịch bản phục vụ tại quầy: mỗi tình huống có 2 tab: Hội thoại (bảng lời thoại) và Chuyển động (trục giờ + xe chạy).
// Thêm tình huống: thêm phần tử vào KICH_BAN_QUAY trong lib/kichBanQuay.ts.
import { useState, type CSSProperties } from 'react';
import { KICH_BAN_QUAY, type Motion, type Scenario } from '../lib/kichBanQuay';

/** Trục giờ hiển thị: 5 giờ đến 19 giờ */
const AXIS_FROM = 5 * 60;
const AXIS_TO = 19 * 60;
const HOURS = Array.from({ length: AXIS_TO / 60 - AXIS_FROM / 60 + 1 }, (_, i) => AXIS_FROM / 60 + i);

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const pct = (min: number) => `${(((min - AXIS_FROM) / (AXIS_TO - AXIS_FROM)) * 100).toFixed(2)}%`;

function MiniBus() {
  return (
    <svg className="kb-bus-svg" viewBox="0 0 120 56" aria-hidden="true">
      <rect x="2" y="6" width="112" height="38" rx="6" fill="#ffffff" />
      <rect x="10" y="12" width="20" height="13" rx="2" fill="#0f766e" opacity=".55" />
      <rect x="36" y="12" width="20" height="13" rx="2" fill="#0f766e" opacity=".55" />
      <rect x="62" y="12" width="20" height="13" rx="2" fill="#0f766e" opacity=".55" />
      <rect x="88" y="12" width="20" height="13" rx="2" fill="#0f766e" opacity=".55" />
      <rect x="2" y="32" width="112" height="4" fill="#f5b400" />
      <circle cx="26" cy="46" r="7" fill="#111" />
      <circle cx="94" cy="46" r="7" fill="#111" />
    </svg>
  );
}

/** Chuyển động: trục giờ, các mốc của tình huống và một xe chạy từ giờ xuất bến đến giờ tới nơi */
function MotionView({ motion }: { motion: Motion }) {
  const { trip, steps } = motion;
  const from = pct(toMin(trip.depart));
  const to = pct(toMin(trip.arrive));
  const hours = (toMin(trip.arrive) - toMin(trip.depart)) / 60;
  return (
    <div className="kb-motion">
      <div className="kb-track" role="img" aria-label={`Xe ${trip.from} đi ${trip.to} từ ${trip.depart} đến ${trip.arrive}`}>
        <div className="kb-road" />
        {steps.map((st) => (
          <span key={st.time + st.text} className={`kb-dot ${st.tone}`} style={{ left: pct(toMin(st.time)) }} />
        ))}
        <div className="kb-bus" style={{ '--from': from, '--to': to } as CSSProperties}>
          <MiniBus />
          <span className="kb-bus-tag">{trip.depart} → {trip.arrive}</span>
        </div>
      </div>
      <div className="kb-axis" aria-hidden="true">
        {HOURS.map((h) => (
          <span key={h} style={{ left: pct(h * 60) }}>{h}h</span>
        ))}
      </div>
      <ol className="kb-steps">
        {steps.map((st, i) => (
          <li key={st.time + st.text} className={`kb-step ${st.tone}`} style={{ animationDelay: `${i * 0.2}s` }}>
            <b>{st.time}</b> {st.text}
          </li>
        ))}
      </ol>
      <p className="muted small kb-note">Mô phỏng theo lịch mẫu: đi khoảng {hours} tiếng. Giờ chính thức theo lịch chạy của nhà xe.</p>
    </div>
  );
}

function ScenarioCard({ sc }: { sc: Scenario }) {
  const [tab, setTab] = useState<'hoi-thoai' | 'chuyen-dong'>('hoi-thoai');
  return (
    <details className="gt-script">
      <summary><b>{sc.title}</b><small className="muted">{sc.summary}</small></summary>
      <div className="kb-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'hoi-thoai'} className={tab === 'hoi-thoai' ? 'on' : ''} onClick={() => setTab('hoi-thoai')}>Hội thoại</button>
        <button type="button" role="tab" aria-selected={tab === 'chuyen-dong'} className={tab === 'chuyen-dong' ? 'on' : ''} onClick={() => setTab('chuyen-dong')}>Chuyển động</button>
      </div>
      {tab === 'hoi-thoai' ? sc.parts.map((pt, pi) => (
        <div key={pi} className="gt-script-part">
          {pt.caption ? <p className="gt-script-cap">{pt.caption}</p> : null}
          <div className="gt-script-wrap">
            <table className="gt-script-tbl">
              <thead><tr><th>Người nói</th><th>Lời thoại</th><th>Hành động / Thái độ</th></tr></thead>
              <tbody>
                {pt.rows.map((r, ri) => (
                  <tr key={ri} className={r.speaker === 'Nhân viên' ? 'staff' : 'guest'}>
                    <td>{r.speaker}</td>
                    <td>{r.text}</td>
                    <td className="muted">{r.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )) : <MotionView motion={sc.motion} />}
    </details>
  );
}

export function KichBanQuay() {
  return (
    <>
      {KICH_BAN_QUAY.map((sc) => <ScenarioCard key={sc.id} sc={sc} />)}
    </>
  );
}
