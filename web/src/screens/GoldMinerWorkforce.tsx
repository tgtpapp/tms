import { useEffect, useMemo, useState } from 'react';

export type GoldMinerWorker = {
  title?: string;
  status?: string;
  conclusion?: string | null;
  url?: string;
  runId?: string;
  branch?: string;
  workflowBranch?: string;
  verificationStatus?: string;
  id?: number;
  workflow?: string;
  event?: string;
  prNumber?: number;
  headSha?: string;
  createdAt?: string;
  updatedAt?: string;
  runNumber?: number;
  jobName?: string;
  stage?: string;
  stageStatus?: string;
  stageConclusion?: string | null;
  stageStartedAt?: string;
  stageCompletedAt?: string;
  activityError?: string;
};

type ThemeName = 'cyber' | 'emerald' | 'violet' | 'light';
const THEMES: { id: ThemeName; label: string }[] = [
  { id: 'cyber', label: 'Cyber Blue' },
  { id: 'emerald', label: 'Emerald Ops' },
  { id: 'violet', label: 'Violet Aurora' },
  { id: 'light', label: 'Light Enterprise' },
];

const statusText = (worker: GoldMinerWorker) => {
  if (worker.verificationStatus === 'passed') return 'Verification Gate · PASS';
  if (worker.conclusion === 'success') return 'CI thành công · chờ Verification Gate';
  if (worker.conclusion === 'failure' || worker.conclusion === 'startup_failure') return 'CI thất bại';
  if (worker.conclusion === 'skipped') return 'Bỏ qua · worker không thực thi';
  if (worker.conclusion === 'action_required') return 'Cần thao tác';
  if (worker.conclusion === 'neutral') return 'Kết thúc không kết luận';
  if (worker.conclusion === 'cancelled') return 'Đã hủy';
  if (worker.conclusion === 'timed_out') return 'Quá thời gian';
  if (worker.status === 'in_progress') return 'Đang làm việc';
  if (worker.status === 'queued') return 'Đang chờ';
  if (worker.status === 'completed') return 'Đã hoàn tất · chờ kết luận';
  return 'Chưa có trạng thái';
};

export function GoldMinerWorkforce({ workers, activityLabel }: { workers: GoldMinerWorker[]; activityLabel?: string }) {
  const [theme, setTheme] = useState<ThemeName>('cyber');
  const [motion, setMotion] = useState(true);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('tms-sa-gold-miner-theme') as ThemeName | null;
      if (saved && THEMES.some(item => item.id === saved)) setTheme(saved);
    } catch { /* storage may be unavailable; keep the safe default */ }
  }, []);
  useEffect(() => {
    try { window.localStorage.setItem('tms-sa-gold-miner-theme', theme); } catch { /* optional preference */ }
  }, [theme]);

  const active = workers.filter(w => w.status === 'in_progress' || w.status === 'queued');
  const passed = workers.filter(w => w.verificationStatus === 'passed').length;
  const failed = workers.filter(w => w.conclusion === 'failure' || w.conclusion === 'timed_out').length;
  const current = active.find(w => w.status === 'in_progress') ?? active[0];
  const isWorking = Boolean(activityLabel) || workers.some(w => w.status === 'in_progress');
  const sceneLabel = activityLabel ?? (current ? (current.status === 'in_progress' ? 'ĐANG KHAI THÁC' : 'ĐANG CHỜ') : 'HẦM MỎ ĐANG CHỜ');
  const uniqueWorkers = useMemo(() => workers.filter((worker, index, all) =>
    all.findIndex(candidate => candidate.runId === worker.runId && candidate.title === worker.title) === index
  ), [workers]);

  return <section className="gmw" data-theme={theme} aria-label="Gold Miner AI Workforce">
    <style>{`
      .gmw{--gm-bg:#071b31;--gm-panel:#0d2944;--gm-line:#1d4967;--gm-text:#e8f5ff;--gm-muted:#9ab6ca;--gm-accent:#43d9ef;--gm-gold:#ffc94d;--gm-good:#55d6a0;--gm-bad:#ff7777;color:var(--gm-text);background:var(--gm-bg);border:1px solid var(--gm-line);border-radius:18px;padding:clamp(12px,2vw,20px);margin:0 0 16px;overflow:hidden}
      .gmw[data-theme=emerald]{--gm-bg:#071f1b;--gm-panel:#10352d;--gm-line:#246454;--gm-text:#e6fff4;--gm-muted:#9cc8b8;--gm-accent:#5de0b0;--gm-gold:#f5ce63}
      .gmw[data-theme=violet]{--gm-bg:#17132d;--gm-panel:#29214b;--gm-line:#51417e;--gm-text:#f4efff;--gm-muted:#b7acd6;--gm-accent:#b99aff;--gm-gold:#ffd16d}
      .gmw[data-theme=light]{--gm-bg:#f3f7fc;--gm-panel:#fff;--gm-line:#d4dfec;--gm-text:#18304b;--gm-muted:#61758c;--gm-accent:#087eaa;--gm-gold:#d99a16}
      .gmw *{box-sizing:border-box}.gmw-head{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:12px}
      .gmw-title{font-size:18px;font-weight:800;letter-spacing:.01em}.gmw-sub{font-size:12px;color:var(--gm-muted);margin-top:3px}
      .gmw-tools{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.gmw select,.gmw button{font:inherit;color:var(--gm-text);background:var(--gm-panel);border:1px solid var(--gm-line);border-radius:9px;padding:7px 10px;font-size:12px}
      .gmw button{cursor:pointer}.gmw button:focus-visible,.gmw select:focus-visible{outline:2px solid var(--gm-accent);outline-offset:2px}
      .gmw-status{font-size:10px;font-weight:800;letter-spacing:.1em;color:var(--gm-accent);border:1px solid var(--gm-line);background:var(--gm-panel);border-radius:999px;padding:7px 10px}
      .gmw-scene{position:relative;border:1px solid var(--gm-line);border-radius:14px;overflow:hidden;background:#102b43;aspect-ratio:16/7;min-height:210px}
      .gmw-scene svg{display:block;width:100%;height:100%}.gmw-scene .rope{transform-origin:50% 0}
      .gmw-scene .miner{transform-origin:50% 100%}.gmw-scene .cart{transform-box:fill-box;transform-origin:center}
      .gmw-scene.is-idle .rope{animation:gmw-idle-swing 5s ease-in-out infinite alternate}.gmw-scene.is-idle .miner{animation:gmw-idle-breathe 2.8s ease-in-out infinite alternate}
      .gmw-scene.is-idle .spark{animation:gmw-spark 2.4s ease-in-out infinite}.gmw-scene.is-idle .gold-pulse{animation:gmw-idle-glow 3.2s ease-in-out infinite alternate}
      .gmw-scene.is-active .rope{animation:gmw-swing 2.1s ease-in-out infinite alternate}.gmw-scene.is-active .miner{animation:gmw-work .8s ease-in-out infinite alternate}
      .gmw-scene.is-active .spark{animation:gmw-spark .8s ease-in-out infinite}.gmw-scene.is-active .gold-pulse{animation:gmw-glow 1.1s ease-in-out infinite alternate}.gmw-scene.is-active .cart{animation:gmw-cart 3.8s ease-in-out infinite alternate}
      .gmw-scene.is-paused *{animation:none!important}
      @keyframes gmw-swing{from{transform:rotate(-12deg)}to{transform:rotate(15deg)}}@keyframes gmw-idle-swing{from{transform:rotate(-3deg)}to{transform:rotate(4deg)}}@keyframes gmw-work{from{transform:translateY(0)}to{transform:translateY(5px)}}@keyframes gmw-idle-breathe{from{transform:translateY(0)}to{transform:translateY(2px)}}
      @keyframes gmw-spark{0%,100%{opacity:.2}50%{opacity:1}}@keyframes gmw-glow{from{opacity:.65}to{opacity:1}}@keyframes gmw-idle-glow{from{opacity:.75}to{opacity:1}}@keyframes gmw-cart{from{translate:0 0}to{translate:18px 0}}
      .gmw-scene-label{position:absolute;left:12px;top:12px;background:#071b31d9;color:#e8f5ff;border:1px solid #47718b;border-radius:8px;padding:7px 10px;font-size:10px;font-weight:800;letter-spacing:.1em}
      .gmw-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin-top:10px}
      .gmw-stat{background:var(--gm-panel);border:1px solid var(--gm-line);border-radius:11px;padding:10px 12px;min-width:0}
      .gmw-stat strong{display:block;font-size:20px;line-height:1.2}.gmw-stat span{font-size:11px;color:var(--gm-muted)}
      .gmw-roster{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-top:10px}
      .gmw-worker{display:flex;align-items:center;gap:10px;background:var(--gm-panel);border:1px solid var(--gm-line);border-radius:10px;padding:10px;min-width:0}
      .gmw-avatar{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:#d99a1622;color:var(--gm-gold);font-size:19px;flex:none}
      .gmw-worker-main{min-width:0;flex:1}.gmw-worker-main b{display:block;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .gmw-worker-main small{display:block;color:var(--gm-muted);font-size:10px;margin-top:3px}.gmw-worker a{color:var(--gm-accent);font-size:11px}
      .gmw-empty{padding:12px;border:1px dashed var(--gm-line);border-radius:10px;color:var(--gm-muted);font-size:12px;margin-top:10px}
      @media(max-width:700px){.gmw-scene{aspect-ratio:4/3;min-height:230px}.gmw-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.gmw-roster{grid-template-columns:1fr}}
      @media(prefers-reduced-motion:reduce){.gmw-scene *{animation:none!important;transition:none!important}}
    `}</style>
    <div className="gmw-head">
      <div><div className="gmw-title">Gold Miner – AI Workforce</div><div className="gmw-sub">Bản đồ hầm mỏ mô phỏng đội ngũ OpenCode theo dữ liệu CI thực tế</div></div>
      <div className="gmw-tools">
        <label style={{fontSize:11,color:'var(--gm-muted)'}}>Giao diện <select aria-label="Chọn giao diện Gold Miner" value={theme} onChange={e=>setTheme(e.target.value as ThemeName)}>{THEMES.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <button type="button" onClick={()=>setMotion(value=>!value)} aria-pressed={motion}>{motion?'Tắt hoạt ảnh':'Bật hoạt ảnh'}</button>
      </div>
    </div>
    <div className={`gmw-scene ${!motion ? 'is-paused' : isWorking ? 'is-active' : 'is-idle'}`}>
      <span className="gmw-scene-label" aria-live="polite">{sceneLabel}</span>
      <svg viewBox="0 0 1200 520" role="img" aria-label="Bản đồ hầm mỏ với thợ mỏ, móc kéo, vàng, kim cương và xe goòng" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="gmw-sky" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#173c59"/><stop offset="1" stopColor="#081b2b"/></linearGradient>
          <linearGradient id="gmw-earth" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#75502f"/><stop offset="1" stopColor="#2b2630"/></linearGradient>
          <linearGradient id="gmw-gold" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff0a3"/><stop offset=".45" stopColor="#ffc83d"/><stop offset="1" stopColor="#a85b16"/></linearGradient>
          <filter id="gmw-shadow"><feGaussianBlur stdDeviation="5"/></filter>
        </defs>
        <rect width="1200" height="520" fill="url(#gmw-sky)"/>
        <path d="M0 92 Q120 30 250 90 T520 80 T820 92 T1200 65 V520 H0Z" fill="#132f46"/>
        <path d="M0 190 L120 132 205 180 310 110 415 168 510 120 625 178 730 118 835 170 950 110 1060 165 1200 112 V520 H0Z" fill="url(#gmw-earth)" stroke="#b17b48" strokeWidth="5"/>
        <path d="M0 300 Q160 245 300 300 T590 292 T880 300 T1200 275 V520 H0Z" fill="#382b2b" opacity=".95"/>
        <path d="M55 205 Q160 145 270 218 T470 210 T670 210 T870 205 T1080 195" fill="none" stroke="#a97749" strokeWidth="12" opacity=".5"/>
        <path d="M90 360 Q220 305 340 360 T590 350 T840 350 T1100 330" fill="none" stroke="#a97749" strokeWidth="10" opacity=".35"/>
        {Array.from({length:18},(_,i)=><circle key={i} cx={55+i*66} cy={135+(i%4)*68} r={2+(i%3)} fill="#f4c879" opacity=".5"/>)}
        <g className="gold-pulse">
          <path d="M205 390 l35 -45 48 12 10 42 -42 27 -45 -10Z" fill="url(#gmw-gold)" stroke="#ffe99a" strokeWidth="4"/>
          <path d="M500 420 l26 -35 38 8 16 36 -30 26 -40 -8Z" fill="url(#gmw-gold)" stroke="#ffe99a" strokeWidth="4"/>
          <path d="M850 385 l34 -42 48 10 10 42 -42 25 -44 -9Z" fill="url(#gmw-gold)" stroke="#ffe99a" strokeWidth="4"/>
          <path d="M1030 455 l25 -35 40 8 12 35 -31 24 -38 -8Z" fill="url(#gmw-gold)" stroke="#ffe99a" strokeWidth="4"/>
        </g>
        <g transform="translate(690 355)"><path d="M0 0 l24 -42 24 42 -24 44Z" fill="#6de7ff" stroke="#d8faff" strokeWidth="4"/><path d="M24 -42 V44" stroke="#fff" strokeWidth="2" opacity=".65"/></g>
        <g transform="translate(100 440)" fill="#6c747b" stroke="#aab2b9" strokeWidth="4"><path d="M0 25 l30 -48 42 6 22 43 -35 22 -47 -4Z"/><path d="M35 -10 l15 -20 15 22" fill="none"/></g>
        <g transform="translate(970 295)" fill="#68666a" stroke="#aaa0a0" strokeWidth="4"><path d="M0 22 l30 -52 50 8 20 46 -44 24 -48 -5Z"/><path d="M38 -20 l18 -18 16 23" fill="none"/></g>
        <g className="miner" transform="translate(365 78)">
          <ellipse cx="42" cy="104" rx="38" ry="8" fill="#000" opacity=".25" filter="url(#gmw-shadow)"/>
          <circle cx="42" cy="20" r="17" fill="#e8b58b"/><path d="M22 16 Q24 -5 49 0 Q66 4 60 20Z" fill="#e9a92e" stroke="#6d421f" strokeWidth="4"/>
          <path d="M17 18 Q42 1 65 18" fill="none" stroke="#ffe58a" strokeWidth="7"/>
          <path d="M20 43 Q42 32 64 44 L74 94 10 94Z" fill="#d94d37" stroke="#7c2d29" strokeWidth="4"/>
          <path d="M23 91 L18 122 M58 91 L66 122" stroke="#d8e2e8" strokeWidth="13" strokeLinecap="round"/>
          <path d="M17 56 L-4 84 M65 55 L89 75" stroke="#e8b58b" strokeWidth="12" strokeLinecap="round"/>
          <path d="M-8 84 L-20 70" stroke="#e5b53d" strokeWidth="7" strokeLinecap="round"/>
          <circle cx="42" cy="20" r="2.5" fill="#342b2b"/>
        </g>
        <g className="rope" transform="translate(410 166)">
          <path d="M0 0 Q-15 70 5 145 T5 270" fill="none" stroke="#e8d7b5" strokeWidth="5"/>
          <path d="M5 270 q-18 18 0 31 q18 -13 4 -27" fill="none" stroke="#d7e2e9" strokeWidth="8" strokeLinecap="round"/>
          <circle className="spark" cx="5" cy="270" r="15" fill="#ffe07a" opacity=".4"/>
        </g>
        <g className="cart" transform="translate(780 445)">
          <path d="M0 0 H180 L160 55 H20Z" fill="#9c6735" stroke="#e4b16c" strokeWidth="6"/>
          <path d="M15 8 L40 -22 H148 L170 8" fill="none" stroke="#d7a05d" strokeWidth="7"/>
          <circle cx="42" cy="62" r="17" fill="#222b32" stroke="#aebbc4" strokeWidth="7"/><circle cx="145" cy="62" r="17" fill="#222b32" stroke="#aebbc4" strokeWidth="7"/>
          {passed > 0 ? <path d="M45 -3 l25 -24 28 18 22 -22 28 28" fill="none" stroke="#ffc94d" strokeWidth="9"/> : null}
        </g>
        <path d="M0 505 H1200" stroke="#d3a36a" strokeWidth="8" opacity=".6"/>
      </svg>
    </div>
    <div className="gmw-stats" aria-live="polite">
      <div className="gmw-stat"><strong>{active.length}</strong><span>Worker đang chờ / chạy</span></div>
      <div className="gmw-stat"><strong>{passed}</strong><span>Verification Gate PASS</span></div>
      <div className="gmw-stat"><strong>{failed}</strong><span>Worker lỗi / hết thời gian</span></div>
      <div className="gmw-stat"><strong>{uniqueWorkers.length}</strong><span>Worker có bản ghi CI</span></div>
    </div>
    {uniqueWorkers.length ? <div className="gmw-roster">{uniqueWorkers.map((worker,index)=><div className="gmw-worker" key={worker.runId ?? worker.title ?? index}>
      <div className="gmw-avatar" aria-hidden="true">{worker.conclusion==='success'?'✦':worker.conclusion==='failure'?'⚠':'⛏'}</div>
      <div className="gmw-worker-main"><b>{worker.title || 'OpenCode Repair Agent'}</b><small>{statusText(worker)}{worker.branch ? ' · '+worker.branch : ''}</small></div>
      {worker.url ? <a href={worker.url} target="_blank" rel="noreferrer">Mở CI ↗</a> : null}
    </div>)}</div> : <div className="gmw-empty">Chưa có dữ liệu worker từ GitHub Actions trong các lượt chạy hiện có. Bản đồ đang ở trạng thái nghỉ; chưa mô phỏng Agent đang khai thác.</div>}
    <div className="gmw-sub" style={{marginTop:10}}>Vàng chỉ được tính là thành quả sau khi có kết luận PASS. Hoạt ảnh chạy khi quét mã nguồn/CI hoặc worker có trạng thái đang thực thi. Dữ liệu lấy từ lịch sử Self-Healing hiện có.</div>
  </section>;
}
