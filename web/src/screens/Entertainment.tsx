// Giải trí YouTube: (1) tìm & xem ngay trong app; (2) danh sách phát trên xe cho khách (văn phòng chọn sẵn, phát toàn màn hình, lặp lại).
// Tìm kiếm qua Edge Function "youtube" (khóa API ở máy chủ). Danh sách phát lưu trong cấu hình nhà xe (giai_tri.ds).
// Lịch sử đã xem lưu trên máy (localStorage), tối đa 30 video gần nhất.
import { useEffect, useRef, useState } from 'react';
import { errMsg, supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { stopMusic } from '../lib/music';
import { TouchLock } from '../components/TouchLock';
import { Overlay } from '../lib/overlay';

interface Vid { id: string; title: string; channel?: string; thumb?: string }
const KEY = 'giai_tri.ds';
/** Chủ đề nhạc gợi ý: bấm là tìm ngay */
const TOPICS: { nhom: string; ds: string[] }[] = [
  { nhom: 'Việt Nam', ds: ['Nhạc trẻ hay nhất', 'Bolero trữ tình', 'Nhạc Trịnh Công Sơn', 'Nhạc vàng xưa', 'Nhạc quê hương', 'Nhạc cách mạng', 'Nhạc không lời Việt Nam', 'Nhạc Tết', 'Nhạc thiếu nhi', 'Lofi Việt chill'] },
  { nhom: 'Anh Quốc', ds: ['UK top hits', 'The Beatles', 'Adele', 'Ed Sheeran', 'Coldplay', 'Queen', 'Elton John', 'Dua Lipa', 'British rock classics', 'UK chill acoustic'] },
];
const HKEY = 'tms.yt.lich_su';
const HMAX = 30;
type Seen = Vid & { t: number; pos?: number; dur?: number };
type PlayItem = Vid & { start?: number };
/** Đã xem gần hết (còn ≤ 15 giây) */
const doneOf = (x: Seen) => !!x.dur && (x.pos ?? 0) >= x.dur - 15;
/** Vị trí cần xem tiếp (giây), 0 = xem từ đầu */
const resumeOf = (x: Seen) => (!doneOf(x) && (x.pos ?? 0) > 5 ? Math.floor(x.pos ?? 0) : 0);
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/** Lịch sử đã xem trên máy: video mới nhất đứng đầu */
function readHist(): Seen[] {
  try {
    const v = JSON.parse(localStorage.getItem(HKEY) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as Seen[]).filter((x) => x && /^[\w-]{11}$/.test(x.id)).slice(0, HMAX) : [];
  } catch { return []; }
}
function writeHist(l: Seen[]) {
  try { localStorage.setItem(HKEY, JSON.stringify(l.slice(0, HMAX))); } catch { /* máy không cho lưu thì thôi */ }
}
const thumbOf = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const embed = (id: string, q: Record<string, string>) => `https://www.youtube-nocookie.com/embed/${id}?${new URLSearchParams({ rel: '0', modestbranding: '1', playsinline: '1', enablejsapi: '1', origin: location.origin, ...q })}`;
/** Lấy mã video từ link YouTube (watch?v=, youtu.be/, shorts/, embed/) */
export function ytId(s: string): string | null {
  const t = s.trim();
  if (/^[\w-]{11}$/.test(t)) return t;
  const m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(t);
  return m ? m[1]! : null;
}

export function EntertainmentScreen({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const [mode, setMode] = useState<'xem' | 'xe'>('xem');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Vid[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [play, setPlay] = useState<PlayItem | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const prog = useRef<{ id: string; pos: number; dur: number; got: boolean } | null>(null);
  const [list, setList] = useState<Vid[]>([]);
  const [show, setShow] = useState(false);
  const [hist, setHist] = useState<Seen[]>(readHist);
  const [histAll, setHistAll] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [locked, setLocked] = useState(false);   // khóa chống chạm (vuốt qua phải để mở)

  // Đang phát thì giữ màn hình luôn sáng (máy hỗ trợ Wake Lock); quay lại app thì xin lại, dừng phát thì trả.
  const playing = !!play || show;
  useEffect(() => { if (playing) stopMusic(); }, [playing]);   // đang xem ở đây: tắt khung nhạc của trợ lý (không phát 2 tiếng cùng lúc)
  useEffect(() => {
    if (!playing) return;
    type Lock = { release: () => Promise<void> };
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Lock> } }).wakeLock;
    if (!wl) return;
    let lock: Lock | null = null;
    let off = false;
    const grab = () => {
      if (off || document.visibilityState !== 'visible') return;
      void wl.request('screen').then((l) => { if (off) void l.release().catch(() => undefined); else lock = l; }).catch(() => undefined);
    };
    grab();
    document.addEventListener('visibilitychange', grab);
    return () => { off = true; document.removeEventListener('visibilitychange', grab); void lock?.release().catch(() => undefined); };
  }, [playing]);

  useEffect(() => {
    void supabase.from('tenant_settings').select('value').eq('key', KEY).maybeSingle()
      .then((r) => setList(Array.isArray(r.data?.value) ? (r.data!.value as Vid[]).filter((x) => x && /^[\w-]{11}$/.test(x.id)) : []));
  }, []);

  // Lưu tạm kết quả tìm kiếm 12 tiếng trên máy: tìm lại cùng từ khóa không tốn lượt API YouTube.
  const CACHE = 'tms.yt.tim';
  const TTL = 12 * 3600 * 1000;
  const ckey = (qq: string, page?: string) => `${qq.trim().toLowerCase()}|${page ?? ''}`;
  function readCache(k: string): { items: Vid[]; next: string | null } | null {
    try {
      const all = JSON.parse(localStorage.getItem(CACHE) ?? '{}') as Record<string, { t: number; items: Vid[]; next: string | null }>;
      const e = all[k];
      return e && Date.now() - e.t < TTL ? e : null;
    } catch { return null; }
  }
  function writeCache(k: string, items: Vid[], next: string | null) {
    try {
      const all = JSON.parse(localStorage.getItem(CACHE) ?? '{}') as Record<string, { t: number; items: Vid[]; next: string | null }>;
      const now = Date.now();
      for (const [x, e] of Object.entries(all)) if (now - e.t >= TTL) delete all[x];
      all[k] = { t: now, items, next };
      const keys = Object.keys(all).sort((a, b) => all[b]!.t - all[a]!.t);
      for (const x of keys.slice(60)) delete all[x];
      localStorage.setItem(CACHE, JSON.stringify(all));
    } catch { /* máy không cho lưu thì thôi */ }
  }

  async function search(page?: string, term?: string) {
    const qq = term ?? q;
    const id = ytId(qq);
    if (id) { openVideo({ id, title: qq.trim() }); return; }
    if (!qq.trim()) return;
    setNote('');
    const k = ckey(qq, page);
    const c = readCache(k);
    if (c) { setHits((h) => (page ? [...(h ?? []), ...c.items] : c.items)); setNext(c.next); return; }
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('youtube', { body: { q: qq, page: page ?? '' } });
      const d = data as { items?: Vid[]; next?: string | null; error?: string; no_key?: boolean } | null;
      if (error || !d?.items) {
        let m = d?.error ?? '';
        try { m = m || ((await (error as { context?: Response })?.context?.json()) as { error?: string })?.error || ''; } catch { /* bỏ qua */ }
        setNote(m || errMsg(error)); if (!page) setHits([]); return;
      }
      writeCache(k, d.items, d.next ?? null);
      setHits((h) => (page ? [...(h ?? []), ...d.items!] : d.items!)); setNext(d.next ?? null);
    } catch (e) { setNote(errMsg(e)); } finally { setBusy(false); }
  }
  /** Mở video để xem: ghi vào lịch sử, xem tiếp từ chỗ dở nếu có */
  function openVideo(v: Vid) {
    const prev = readHist().find((x) => x.id === v.id);
    const start = prev ? resumeOf(prev) : 0;
    const entry: Seen = { id: v.id, title: v.title, channel: v.channel, thumb: v.thumb, t: Date.now(), pos: start, dur: prev?.dur ?? 0 };
    const l: Seen[] = [entry, ...readHist().filter((x) => x.id !== v.id)].slice(0, HMAX);
    writeHist(l); setHist(l); setPlay({ ...v, start });
  }
  /** Ghi vị trí đang xem của video đang phát (chỉ khi đã nhận được giây từ YouTube) */
  function saveProg() {
    const p = prog.current;
    if (!p || !p.got) return;
    const l = readHist().map((x) => (x.id === p.id ? { ...x, pos: p.pos, dur: p.dur || x.dur || 0 } : x));
    writeHist(l); setHist(l);
  }
  /** Khung YouTube vừa tải: hỏi vị trí phát cho đến khi có (tối đa ~10 giây) */
  function listenFrame(f: HTMLIFrameElement) {
    let n = 0;
    const t = window.setInterval(() => {
      if (++n > 40 || prog.current?.got || frameRef.current !== f) { window.clearInterval(t); return; }
      f.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
    }, 250);
  }
  useEffect(() => {
    if (!play) return;
    prog.current = { id: play.id, pos: play.start ?? 0, dur: 0, got: false };
    const onMsg = (e: MessageEvent) => {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow || !/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return;
      let d: { event?: string; info?: { currentTime?: number; duration?: number } | null };
      try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
      const info = d?.info;
      if (d?.event === 'infoDelivery' && info && typeof info.currentTime === 'number' && prog.current) {
        prog.current.pos = info.currentTime; prog.current.got = true;
        if (typeof info.duration === 'number' && info.duration > 0) prog.current.dur = info.duration;
      }
    };
    window.addEventListener('message', onMsg);
    const iv = window.setInterval(saveProg, 5000);
    return () => { window.removeEventListener('message', onMsg); window.clearInterval(iv); saveProg(); prog.current = null; };
  }, [play]);
  function clearHist() { writeHist([]); setHist([]); setHistAll(false); toast('ok', 'Đã xóa lịch sử đã xem'); }
  async function saveList(l: Vid[], msg: string) {
    const { error } = await supabase.from('tenant_settings').upsert([{ key: KEY, value: l.map(({ id, title }) => ({ id, title })) }], { onConflict: 'tenant_id,key' });
    if (error) { toast('error', error.message); return; }
    setList(l); toast('ok', msg);
  }
  const add = (v: Vid) => (list.some((x) => x.id === v.id) ? toast('ok', 'Video đã có trong danh sách') : void saveList([...list, { id: v.id, title: v.title }], 'Đã thêm vào danh sách phát trên xe'));
  const move = (i: number, d: number) => { const l = [...list]; const j = i + d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j]!, l[i]!]; void saveList(l, 'Đã đổi thứ tự'); };
  async function startShow() {
    if (!list.length) return;
    setShow(true);
    setTimeout(() => { void stage.current?.requestFullscreen?.().catch(() => undefined); }, 50);
  }

  return (
    <section className="card gt">
      <div className="gt-bar">
        <h2>Giải trí</h2>
        <div className="gt-bar-r">
          <div className="seg" role="group" aria-label="Chế độ">
            <button type="button" className={mode === 'xem' ? 'on' : ''} aria-pressed={mode === 'xem'} onClick={() => setMode('xem')}>Tìm & xem</button>
            <button type="button" className={mode === 'xe' ? 'on' : ''} aria-pressed={mode === 'xe'} onClick={() => setMode('xe')}>Phát trên xe ({list.length})</button>
          </div>
          <button type="button" className="btn small gt-lock-btn" onClick={() => setLocked(true)} aria-label="Khóa chạm">🔒 Khóa chạm</button>
        </div>
      </div>

      {mode === 'xem' && <>
        <form className="gt-search" onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm video YouTube hoặc dán link video…" aria-label="Tìm video YouTube" />
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Đang tìm…' : 'Tìm'}</button>
        </form>
        {note && <p className="small state-sap_het">{note}</p>}
        {!hits && !play && (
          <div className="gt-topics">
            {TOPICS.map((g) => (
              <div key={g.nhom}><b>{g.nhom}</b>
                <div className="gt-chips">{g.ds.map((t) => <button key={t} type="button" className="gt-chip" onClick={() => { setQ(t); void search(undefined, t); }}>{t}</button>)}</div>
              </div>
            ))}
          </div>
        )}
        {!play && hist.length > 0 && (
          <div className="gt-hist">
            <div className="gt-hist-h"><b>Đang xem dở ({hist.length})</b><button type="button" className="btn small link danger-text" onClick={clearHist}>Xóa lịch sử</button></div>
            <div className="gt-grid">
              {hist.slice(0, histAll ? HMAX : 6).map((v) => {
                const fin = doneOf(v), rs = resumeOf(v), pct = v.dur ? Math.min(100, ((v.pos ?? 0) / v.dur) * 100) : 0;
                return (
                  <div key={v.id} className="gt-item">
                    <button type="button" className="gt-th" onClick={() => { openVideo(v); window.scrollTo({ top: 0, behavior: 'smooth' }); }} aria-label={`${rs ? 'Xem tiếp' : 'Xem lại'} ${v.title}`}>
                      <img src={v.thumb || thumbOf(v.id)} alt="" loading="lazy" /><span className="gt-pl">▶</span>
                    </button>
                    <b className="gt-t">{v.title}</b>
                    <span className="small muted">{fin ? 'Đã xem xong' : rs ? `Xem tiếp từ ${fmt(rs)}` : v.channel}</span>
                    {pct > 0 && !fin && <div className="gt-prog"><i style={{ width: `${pct}%` }} /></div>}
                    {canEdit && <button type="button" className="btn small" onClick={() => add(v)}>+ Phát trên xe</button>}
                  </div>
                );
              })}
            </div>
            {hist.length > 6 && <div className="actions"><button type="button" className="btn small" onClick={() => setHistAll(!histAll)}>{histAll ? 'Thu gọn' : `Xem tất cả (${hist.length})`}</button></div>}
          </div>
        )}
        {play && (
          <div className="gt-player">
            <iframe key={play.id} ref={frameRef} src={embed(play.id, { autoplay: '1', ...(play.start ? { start: String(play.start) } : {}) })} title={play.title}
                    allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen onLoad={(e) => listenFrame(e.currentTarget)} />
            <div className="gt-ph"><b>{play.title}</b>
              <span className="actions">{canEdit && <button type="button" className="btn small" onClick={() => add(play)}>+ Thêm vào phát trên xe</button>}
                <button type="button" className="btn small" onClick={() => setPlay(null)}>Đóng</button></span></div>
          </div>
        )}
        {hits && hits.length === 0 && !note && <p className="muted">Không có</p>}
        <div className="gt-grid">
          {(hits ?? []).map((v) => (
            <div key={v.id} className="gt-item">
              <button type="button" className="gt-th" onClick={() => { openVideo(v); window.scrollTo({ top: 0, behavior: 'smooth' }); }} aria-label={`Xem ${v.title}`}>
                <img src={v.thumb || thumbOf(v.id)} alt="" loading="lazy" /><span className="gt-pl">▶</span>
              </button>
              <b className="gt-t">{v.title}</b><span className="small muted">{v.channel}</span>
              {canEdit && <button type="button" className="btn small" onClick={() => add(v)}>+ Phát trên xe</button>}
            </div>
          ))}
        </div>
        {next && hits && hits.length > 0 && <div className="actions"><button type="button" className="btn small" disabled={busy} onClick={() => void search(next)}>Xem thêm</button></div>}
      </>}

      {mode === 'xe' && <>
        <div className="actions">
          <button type="button" className="btn primary" disabled={!list.length} onClick={() => void startShow()}>▶ Phát toàn màn hình (lặp lại)</button>
        </div>
        {!list.length && <p className="muted">Chưa có video. {canEdit ? 'Vào Tìm & xem, bấm "+ Phát trên xe" để thêm.' : ''}</p>}
        <ol className="gt-list">
          {list.map((v, i) => (
            <li key={v.id}>
              <img src={thumbOf(v.id)} alt="" loading="lazy" /><span className="gt-t">{v.title}</span>
              {canEdit && <span className="actions">
                <button type="button" className="btn small" aria-label="Lên" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button type="button" className="btn small" aria-label="Xuống" disabled={i === list.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button type="button" className="btn small link danger-text" onClick={() => void saveList(list.filter((x) => x.id !== v.id), 'Đã bỏ khỏi danh sách')}>Bỏ</button>
              </span>}
            </li>
          ))}
        </ol>
      </>}

      {show && list.length > 0 && (
        <Overlay>
        <div className="gt-show" ref={stage}>
          <iframe src={embed(list[0]!.id, { autoplay: '1', loop: '1', playlist: list.map((x) => x.id).join(','), controls: '1' })} title="Phát trên xe"
                  allow="autoplay; encrypted-media; fullscreen" allowFullScreen />
          <button type="button" className="gt-x" onClick={() => { setShow(false); if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined); }}>✕ Thoát</button>
          {locked && <TouchLock onUnlock={() => setLocked(false)} />}
        </div>
        </Overlay>
      )}
      {locked && !(show && list.length > 0) && <Overlay><TouchLock onUnlock={() => setLocked(false)} /></Overlay>}
    </section>
  );
}
