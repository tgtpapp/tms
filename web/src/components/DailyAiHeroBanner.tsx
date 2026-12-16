import { useEffect, useState } from 'react';
import './DailyAiHeroBanner.css';

type DailyHeroImage = { url: string; title: string; pageUrl: string; day: string; artist?: string; license?: string };

const THEMES = [
  { query: 'futuristic artificial intelligence data center blue server room', label: 'AI Infrastructure' },
  { query: 'artificial intelligence neural network visualization blue', label: 'AI Intelligence' },
  { query: 'robotics automation industrial technology blue', label: 'AI Automation' },
  { query: 'digital collaboration connected people technology network', label: 'AI Collaboration' },
  { query: 'futuristic command center control room technology', label: 'AI Command Center' },
  { query: 'humanoid robot artificial intelligence future technology', label: 'AI Workforce' },
  { query: 'abstract digital cyber security network blue technology', label: 'AI Operations' },
] as const;

const CACHE_KEY = 'tms.ai-command-center.daily-hero.v1';
const DAY_MS = 24 * 60 * 60 * 1000;

function vietnamParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

export function getVietnamDayKey(date: Date = new Date()): string {
  const p = vietnamParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

export function getNextVietnamNoonDelay(now: Date = new Date()): number {
  const p = vietnamParts(now);
  const [year, month, day] = [Number(p.year), Number(p.month), Number(p.day)];
  const todayNoonUtc = Date.UTC(year, month - 1, day, 5, 0, 0);
  const target = now.getTime() < todayNoonUtc ? todayNoonUtc : todayNoonUtc + DAY_MS;
  return Math.max(1000, target - now.getTime());
}

function hash(value: string): number {
  let result = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    result ^= value.charCodeAt(i);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

function readCache(day: string): DailyHeroImage | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as DailyHeroImage & { cachedAt: number };
    if (cached.day !== day || Date.now() - cached.cachedAt > DAY_MS) return null;
    return cached.url && cached.pageUrl ? cached : null;
  } catch {
    return null;
  }
}

async function fetchDailyImage(day: string, signal: AbortSignal): Promise<DailyHeroImage | null> {
  const theme = THEMES[hash(day) % THEMES.length];
  const params = new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: theme.query, gsrnamespace: '6',
    gsrlimit: '30', prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '2000',
    format: 'json', origin: '*',
  });
  const response = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
    signal, headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Wikimedia Commons HTTP ${response.status}`);
  const payload = await response.json() as {
    query?: { pages?: Record<string, { title?: string; imageinfo?: Array<{ thumburl?: string; url?: string; extmetadata?: Record<string, { value?: string }> }> }> };
  };
  const pages = Object.values(payload.query?.pages ?? {})
    .filter((page) => page.imageinfo?.[0]?.thumburl && page.title)
    .sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''));
  if (!pages.length) return null;
  const page = pages[hash(`${day}:${theme.label}`) % pages.length];
  const image = page.imageinfo?.[0];
  const title = page.title ?? 'Wikimedia Commons image';
  const metadata = image?.extmetadata ?? {};
  const stripHtml = (value?: string) => value?.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
  const artist = stripHtml(metadata.Artist?.value) || 'Wikimedia Commons contributor';
  const license = stripHtml(metadata.LicenseShortName?.value) || 'See file license';
  return {
    url: image?.thumburl ?? image?.url ?? '', title, artist, license,
    pageUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`, day,
  };
}

export function DailyAiHeroBanner() {
  const [image, setImage] = useState<DailyHeroImage | null>(null);

  useEffect(() => {
    let disposed = false;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let requestController: AbortController | undefined;

    const loadForToday = async () => {
      const day = getVietnamDayKey();
      const cached = readCache(day);
      if (cached) { setImage(cached); return; }
      requestController?.abort();
      requestController = new AbortController();
      try {
        const next = await fetchDailyImage(day, requestController.signal);
        if (disposed || !next?.url) return;
        setImage(next);
        try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ...next, cachedAt: Date.now() })); } catch { /* storage optional */ }
      } catch { /* Keep previous image or CSS fallback; banner never blocks the command center. */ }
    };

    const scheduleNoonRefresh = () => {
      refreshTimer = setTimeout(async () => {
        await loadForToday();
        if (!disposed) scheduleNoonRefresh();
      }, getNextVietnamNoonDelay());
    };

    void loadForToday();
    scheduleNoonRefresh();
    return () => {
      disposed = true;
      requestController?.abort();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, []);

  return (
    <section className="tms-ai-daily-banner" aria-label="Hình ảnh chủ đề AI mỗi ngày">
      {image?.url && <img className="tms-ai-daily-banner-image" src={image.url} alt="Ảnh chủ đề công nghệ AI trong ngày" loading="eager" decoding="async" />}
      <div className="tms-ai-daily-banner-shade" />
      <div className="tms-ai-daily-banner-content">
        <span className="tms-ai-daily-banner-kicker">TMS AI · DAILY INSPIRATION</span>
        <strong>Ideas that move intelligence forward.</strong>
        <span className="tms-ai-daily-banner-caption">Mỗi ngày một góc nhìn mới về trí tuệ nhân tạo</span>
      </div>
      {image?.pageUrl && <a className="tms-ai-daily-banner-credit" href={image.pageUrl} target="_blank" rel="noreferrer">Ảnh: {image.artist} · {image.license}</a>}
    </section>
  );
}
