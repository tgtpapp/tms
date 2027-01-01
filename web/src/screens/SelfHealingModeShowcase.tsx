import { useEffect, useMemo, useState } from 'react';
import type { GoldMinerWorker } from './GoldMinerWorkforce';

type Mode = 'command' | 'neural' | 'radar' | 'lab';
const MODES: Array<{ id: Mode; label: string; description: string }> = [
  { id: 'command', label: 'AI Command Center', description: 'Lõi điều phối và luồng trạng thái hệ thống' },
  { id: 'neural', label: 'Neural Network', description: 'Đồ thị kết nối và vùng đang phân tích' },
  { id: 'radar', label: 'Cyber Radar', description: 'Các lớp quét và tín hiệu cảnh báo thực tế' },
  { id: 'lab', label: 'AI Engineering Lab', description: 'Tiếp nhận · phân tích · sửa · kiểm thử' },
];

const styles = `
  .shm{--sh-accent:#20b9d2;--sh-good:#16a36a;--sh-warn:#d28a1e;--sh-bad:#d64d55;color:var(--text);background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:clamp(12px,2vw,18px);margin:0 0 16px;overflow:hidden}
  .shm *{box-sizing:border-box}.shm-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}
  .shm-title{font-size:17px;font-weight:800}.shm-sub{font-size:12px;color:var(--muted);margin-top:4px}
  .shm-tabs{display:flex;gap:7px;flex-wrap:wrap;margin:13px 0}
  .shm-tabs button{border:1px solid var(--line);border-radius:9px;padding:8px 11px;background:var(--surface);color:var(--text);font:inherit;font-size:12px;cursor:pointer}
  .shm-tabs button[aria-pressed=true]{border-color:var(--sh-accent);background:color-mix(in srgb,var(--sh-accent) 12%,var(--surface));box-shadow:inset 0 0 0 1px var(--sh-accent)}
  .shm-tabs button:focus-visible{outline:2px solid var(--sh-accent);outline-offset:2px}
  .shm-stage{position:relative;min-height:220px;border:1px solid var(--line);border-radius:13px;overflow:hidden;background:linear-gradient(145deg,color-mix(in srgb,var(--sh-accent) 9%,var(--surface)),var(--surface));display:grid;place-items:center}
  .shm-stage svg{display:block;width:100%;height:100%;min-height:220px;max-height:310px}
  .shm-status{position:absolute;left:12px;top:12px;padding:6px 9px;border:1px solid var(--line);border-radius:8px;background:var(--surface);font-size:10px;font-weight:800;letter-spacing:.07em}
  .shm-idle{position:absolute;right:12px;top:12px;color:var(--muted);font-size:10px}
  .shm-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:10px}
  .shm-stat{border:1px solid var(--line);border-radius:10px;padding:9px 11px;background:var(--surface)}
  .shm-stat strong{display:block;font-size:18px}.shm-stat span{font-size:11px;color:var(--muted)}
  .shm-lab{width:min(900px,94%);display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;padding:44px 0 18px}
  .shm-step{min-height:86px;border:1px solid var(--line);border-radius:10px;padding:10px;background:var(--surface);display:flex;flex-direction:column;justify-content:center;gap:6px;position:relative}
  .shm-step b{font-size:12px}.shm-step small{font-size:10px;color:var(--muted)}
  .shm-step[data-current=true]{border-color:var(--sh-accent);box-shadow:0 0 0 1px var(--sh-accent)}
  .shm-step[data-state=passed]{border-color:var(--sh-good)}.shm-step[data-state=failed]{border-color:var(--sh-bad)}
  .shm-note{font-size:11px;color:var(--muted);margin-top:9px}
  .shm-active .shm-orbit{animation:shm-orbit 9s linear infinite;transform-origin:400px 145px}
  .shm-active .shm-pulse{animation:shm-pulse 1.8s ease-in-out infinite}
  .shm-active .shm-flow{stroke-dasharray:8 13;animation:shm-flow 1.5s linear infinite}
  .shm-active .shm-sweep{transform-origin:400px 145px;animation:shm-sweep 4s linear infinite}
  .shm-active .shm-node-active{animation:shm-pulse 1.3s ease-in-out infinite}
  @keyframes shm-orbit{to{transform:rotate(360deg)}}@keyframes shm-pulse{0%,100%{opacity:.55}50%{opacity:1}}
  @keyframes shm-flow{to{stroke-dashoffset:-42}}@keyframes shm-sweep{to{transform:rotate(360deg)}}
  @media(max-width:650px){.shm-stage{min-height:205px}.shm-stage svg{min-height:205px}.shm-idle{top:46px;right:12px;font-size:9px;white-space:nowrap}.shm-lab{grid-template-columns:repeat(2,minmax(0,1fr));padding-top:48px}.shm-stats{grid-template-columns:repeat(3,minmax(0,1fr))}.shm-stat{padding:8px}.shm-stat strong{font-size:16px}}
  @media(prefers-reduced-motion:reduce){.shm *{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;

function CommandScene({ active }: { active: boolean }) {
  return <svg viewBox="0 0 800 290" role="img" aria-label="Lõi AI trung tâm với các luồng dữ liệu">
    <defs><radialGradient id="shm-core"><stop stopColor="#a9f5ff"/><stop offset=".45" stopColor="#20b9d2"/><stop offset="1" stopColor="#12617c"/></radialGradient></defs>
    <g fill="none" stroke="var(--line)" strokeWidth="2"><path className="shm-flow" d="M45 70 C180 70 205 145 330 145 S590 70 755 70"/><path className="shm-flow" d="M45 220 C180 220 205 145 330 145 S590 220 755 220"/><path className="shm-flow" d="M400 18 V272"/></g>
    <g className={active ? 'shm-orbit' : ''} fill="none" stroke="#20b9d2" strokeWidth="2" opacity=".7"><ellipse cx="400" cy="145" rx="170" ry="74"/><ellipse cx="400" cy="145" rx="220" ry="104" transform="rotate(-25 400 145)"/></g>
    <circle cx="400" cy="145" r="57" fill="url(#shm-core)" className={active ? 'shm-pulse' : ''}/><circle cx="400" cy="145" r="68" fill="none" stroke="#20b9d2" strokeWidth="2" opacity=".65"/>
    <g fill="var(--text)" fontSize="13" textAnchor="middle" fontWeight="700"><text x="400" y="150">TMS AI</text><text x="105" y="58">GITHUB ACTIONS</text><text x="690" y="58">OPENCODE</text><text x="105" y="246">SELF-HEALING</text><text x="690" y="246">VERIFICATION</text></g>
    <g fill="#20b9d2"><circle cx="45" cy="70" r="6"/><circle cx="755" cy="70" r="6"/><circle cx="45" cy="220" r="6"/><circle cx="755" cy="220" r="6"/></g>
  </svg>;
}

function NeuralScene({ active }: { active: boolean }) {
  const nodes = [[120,70],[270,45],[270,145],[270,245],[450,65],[450,145],[450,225],[650,85],[650,205]];
  const links = [[0,1],[0,2],[0,3],[1,4],[1,5],[2,5],[3,6],[4,7],[5,7],[5,8],[6,8],[2,4],[2,6]];
  return <svg viewBox="0 0 800 290" role="img" aria-label="Mạng nơ-ron kết nối các thành phần hệ thống">
    <g stroke="var(--line)" strokeWidth="2" fill="none">{links.map(([a,b],i)=><line key={i} x1={nodes[a][0]} y1={nodes[a][1]} x2={nodes[b][0]} y2={nodes[b][1]} className={active ? 'shm-flow' : ''}/>)}</g>
    {nodes.map(([x,y],i)=><g key={i}><circle cx={x} cy={y} r={i===5?19:12} fill={i===5?'#20b9d2':'var(--surface)'} stroke="#20b9d2" strokeWidth="3" className={active && i===5?'shm-node-active':''}/>{i===5?<circle cx={x} cy={y} r="27" fill="none" stroke="#20b9d2" opacity=".55"/>:null}</g>)}
    <g fill="var(--text)" fontSize="12"><text x="78" y="35">SOURCE</text><text x="235" y="280">ANALYSIS</text><text x="420" y="35">REPAIR</text><text x="620" y="255">VERIFY</text></g>
  </svg>;
}

function RadarScene({ active }: { active: boolean }) {
  return <svg viewBox="0 0 800 290" role="img" aria-label="Radar nhiều lớp hiển thị tín hiệu quét và cảnh báo">
    <g transform="translate(400 145)" fill="none" stroke="#20b9d2"><circle r="42"/><circle r="82"/><circle r="122"/><circle r="160"/><path d="M-175 0H175M0 -175V175M-124 -124L124 124M-124 124L124 -124" opacity=".45"/><path d="M0 0L0 -158" strokeWidth="3" className={active?'shm-sweep':''}/></g>
    <g fill="#20b9d2"><circle cx="400" cy="145" r="5"/>{active?<><circle cx="455" cy="100" r="5" className="shm-pulse"/><circle cx="332" cy="190" r="4" className="shm-pulse"/></>:null}</g>
    <g fill="var(--text)" fontSize="12"><text x="24" y="30">SOURCE SCAN</text><text x="24" y="52" fill="var(--muted)">Không hiển thị finding giả</text><text x="620" y="30">RUNTIME</text><text x="620" y="52" fill="var(--muted)">Không quét Production</text></g>
  </svg>;
}

export function SelfHealingModeShowcase({ workers, activityLabel, workerSyncError, workerFetchedAt }: { workers: GoldMinerWorker[]; activityLabel?: string; workerSyncError?: string|null; workerFetchedAt?: string|null }) {
  const [mode, setMode] = useState<Mode>('command');
  const activeWorker = workers.find(worker => worker.status === 'in_progress');
  const queuedWorkers = workers.filter(worker => worker.status === 'queued').length;
  const passed = workers.filter(worker => worker.verificationStatus === 'passed').length;
  const failed = workers.filter(worker => worker.conclusion === 'failure' || worker.conclusion === 'timed_out').length;
  const isActive = Boolean(activityLabel || activeWorker);
  const hasSession = isActive || queuedWorkers > 0;
  const status = activityLabel ?? (activeWorker ? 'ĐANG THỰC THI WORKER' : queuedWorkers ? 'WORKER ĐANG CHỜ' : 'KHÔNG CÓ PHIÊN ĐANG CHẠY');
  const currentStage = activityLabel?.toLocaleLowerCase().includes('quét') ? 'scan' : activeWorker ? 'repair' : queuedWorkers ? 'task' : '';
  const uniqueWorkers = useMemo(() => workers.filter((worker,index,all)=>all.findIndex(other=>other.runId===worker.runId&&other.title===worker.title)===index),[workers]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('tms-sa05-visual-mode') as Mode | null;
      if (saved && MODES.some(item=>item.id===saved)) setMode(saved);
    } catch { /* keep default when browser storage is unavailable */ }
  }, []);
  useEffect(() => {
    try { window.localStorage.setItem('tms-sa05-visual-mode',mode); } catch { /* preference is optional */ }
  }, [mode]);

  return <section className={`shm ${isActive?'shm-active':''}`} aria-label="AI Self-Healing visual modes">
    <style>{styles}</style>
    <div className="shm-head"><div><div className="shm-title">AI Self-Healing · Trung tâm điều phối</div><div className="shm-sub">Chọn một trong bốn kiểu hiển thị. Hoạt cảnh chỉ chuyển động khi có thao tác hoặc worker thực tế đang hoạt động.</div></div></div>
    <div className="shm-tabs" role="group" aria-label="Chọn kiểu hoạt cảnh">
      {MODES.map(item=><button key={item.id} type="button" title={item.description} aria-pressed={mode===item.id} onClick={()=>setMode(item.id)}>{item.label}</button>)}
    </div>
    <div className="shm-stage">
      <span className="shm-status" aria-live="polite">{status}</span>
      {!hasSession?<span className="shm-idle">IDLE · KHÔNG GIẢ LẬP TIẾN TRÌNH</span>:null}
      {mode==='command'?<CommandScene active={isActive}/>:mode==='neural'?<NeuralScene active={isActive}/>:mode==='radar'?<RadarScene active={isActive}/>:<div className="shm-lab">
        <div className="shm-step" data-current={currentStage==='task'} data-state="idle"><b>01 · Tiếp nhận</b><small>{queuedWorkers?'Có worker đang chờ':'Chưa có tác vụ chờ'}</small></div>
        <div className="shm-step" data-current={currentStage==='scan'} data-state="idle"><b>02 · Phân tích / quét</b><small>{currentStage==='scan'?activityLabel:'Chỉ hiển thị khi có hoạt động thật'}</small></div>
        <div className="shm-step" data-current={currentStage==='repair'} data-state={failed?'failed':'idle'}><b>03 · Sửa lỗi</b><small>{activeWorker?.title??(failed?'Có worker lỗi':'Chưa có worker đang sửa')}</small></div>
        <div className="shm-step" data-current={false} data-state={passed?'passed':'idle'}><b>04 · Kiểm thử</b><small>{passed?passed+' Verification Gate PASS':'Chưa có kết quả PASS'}</small></div>
      </div>}
    </div>
    <div className="shm-stats" aria-live="polite">
      <div className="shm-stat"><strong>{uniqueWorkers.length}</strong><span>Worker có dữ liệu CI</span></div>
      <div className="shm-stat"><strong>{passed}</strong><span>Verification Gate PASS</span></div>
      <div className="shm-stat"><strong>{failed}</strong><span>Worker lỗi / timeout</span></div>
    </div>
    <div className="shm-worker-feed" aria-live="polite" style={{marginTop:12,border:'1px solid var(--line)',borderRadius:11,padding:12}}>
      <div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        <b style={{fontSize:13}}>Trạng thái AI Worker theo GitHub Actions</b>
        <span style={{fontSize:10,color:'var(--muted)'}}>{workerFetchedAt ? "Đồng bộ lúc " + new Date(workerFetchedAt).toLocaleTimeString('vi-VN') : 'Chưa có lần đồng bộ thành công'}</span>
      </div>
      {workerSyncError?<div role="alert" style={{marginTop:8,color:'var(--sh-bad)',fontSize:12}}>Không đồng bộ được trạng thái mới: {workerSyncError}. Dữ liệu cũ (nếu có) được giữ lại và không được coi là trạng thái hiện tại.</div>:null}
      {uniqueWorkers.length===0?<div className="shm-note">Chưa tìm thấy run của workflow AI Auto Repair trong lịch sử gần đây. Không có hoạt cảnh giả lập worker.</div>:<div style={{display:'grid',gap:8,marginTop:10}}>
        {uniqueWorkers.map((worker,index)=>{
          const active=worker.status==='in_progress'||worker.status==='queued';
          const statusLabel=worker.status==='in_progress'?'ĐANG CHẠY':worker.status==='queued'?'ĐANG CHỜ':worker.conclusion==='success'?'HOÀN TẤT':worker.conclusion==='failure'?'THẤT BẠI':worker.conclusion==='cancelled'?'ĐÃ HỦY':worker.conclusion==='timed_out'?'QUÁ THỜI GIAN':worker.status==='completed'?'ĐÃ KẾT THÚC':'CHƯA XÁC MINH';
          return <div key={worker.runId??worker.id??worker.title??index} style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) auto',gap:8,alignItems:'start',padding:'9px 10px',border:'1px solid var(--line)',borderRadius:9}}>
            <div style={{minWidth:0}}>
              <b style={{fontSize:12,display:'block',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{worker.title??'TMS AI Auto Repair'}</b>
              <div style={{fontSize:11,marginTop:4,color:active?'var(--sh-accent)':worker.conclusion==='failure'?'var(--sh-bad)':'var(--muted)'}}>{statusLabel}{worker.prNumber?' · PR #'+worker.prNumber:''}{worker.branch?' · '+worker.branch:''}</div>
              <div style={{fontSize:11,marginTop:4}}><b>Bước thực tế:</b> {worker.stage??(worker.status==='queued'?'Đang chờ runner':'Chưa lấy được thông tin bước chạy')}</div>
              {worker.jobName?<div style={{fontSize:10,color:'var(--muted)',marginTop:3}}>Job: {worker.jobName}{worker.stageStatus?' · '+worker.stageStatus:''}{worker.stageConclusion?' · '+worker.stageConclusion:''}</div>:null}
              {worker.activityError?<div style={{fontSize:10,color:'var(--sh-warn)',marginTop:3}}>{worker.activityError}</div>:null}
              {worker.updatedAt?<div style={{fontSize:10,color:'var(--muted)',marginTop:3}}>Cập nhật: {new Date(worker.updatedAt).toLocaleString('vi-VN')}</div>:null}
              {worker.headSha?<div style={{fontSize:10,color:'var(--muted)',marginTop:3}}>SHA: {worker.headSha.slice(0,12)}</div>:null}
            </div>
            {worker.url?<a href={worker.url} target="_blank" rel="noreferrer" style={{fontSize:11,whiteSpace:'nowrap'}}>Mở log ↗</a>:null}
          </div>;
        })}
      </div>}
    </div>
    {uniqueWorkers.length ? <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:8,marginTop:10}}>
      {uniqueWorkers.map((worker,index)=><div key={worker.runId??worker.title??index} style={{border:'1px solid var(--line)',borderRadius:9,padding:10,minWidth:0}}>
        <b style={{display:'block',fontSize:12,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{worker.title??'OpenCode Worker'}</b>
        <span style={{display:'block',fontSize:10,color:'var(--muted)',marginTop:4}}>{worker.conclusion==='success'?'CI thành công':worker.conclusion==='failure'?'CI thất bại':worker.conclusion==='cancelled'?'Đã hủy':worker.status==='in_progress'?'Đang thực thi':worker.status==='queued'?'Đang chờ':'Chưa có kết luận'}{worker.branch?' · '+worker.branch:''}</span>
        {worker.url?<a href={worker.url} target="_blank" rel="noreferrer" style={{fontSize:11}}>Mở GitHub Actions</a>:null}
      </div>)}
    </div>:null}
    <div className="shm-note">{MODES.find(item=>item.id===mode)?.description}. {uniqueWorkers.length?'Thông tin worker lấy từ lịch sử Self-Healing hiện có.':'Chưa có dữ liệu worker; hệ thống đang chờ phiên chạy thực tế.'} Radar không đại diện cho quét Production hoặc dữ liệu tenant.</div>
  </section>;
}
