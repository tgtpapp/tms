import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { getDailyBannerRotationIndex, getNextVietnamNoonDelay, getVietnamDayKey } from '../lib/dailyAiBanner';
import './DailyAiHeroBanner.css';

type DailyBannerSlide = { position: number; url: string; title: string; alt_text: string };
type DailyBannerBundle = { day: string; ready_at: string; images: DailyBannerSlide[] };
type CachedBundle = { bundle: DailyBannerBundle; clockOffsetMs: number; cachedAt: number };

const CACHE_KEY = 'tms.ai-command-center.daily-hero.bundle.v3';
const EXPECTED_SLIDES = 7;
const RETRY_WHEN_NOT_READY_MS = 60_000;
const BUNDLE_ROTATION_MS = 10_000;

function readCache(): CachedBundle | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedBundle;
    const bundle = parseBundle(parsed.bundle);
    if (!bundle || !Number.isFinite(parsed.clockOffsetMs) || Math.abs(parsed.clockOffsetMs) > 24 * 60 * 60 * 1000) return null;
    if (!Number.isFinite(parsed.cachedAt) || Date.now() - parsed.cachedAt > 35 * 24 * 60 * 60 * 1000 || parsed.cachedAt > Date.now() + 5 * 60 * 1000) return null;
    return { bundle, clockOffsetMs: parsed.clockOffsetMs, cachedAt: parsed.cachedAt };
  } catch {
    return null;
  }
}

function parseBundle(value: unknown): DailyBannerBundle | null {
  if (!value || typeof value !== 'object') return null;
  const bundle = value as Partial<DailyBannerBundle>;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bundle.day ?? '') || !Array.isArray(bundle.images) || bundle.images.length !== EXPECTED_SLIDES) return null;
  const images = bundle.images.map((image, index) => {
    if (!image || typeof image !== 'object') return null;
    const item = image as DailyBannerSlide;
    if (item.position !== index + 1 || typeof item.url !== 'string' || !item.url.startsWith('https://') || !item.alt_text) return null;
    return { position: item.position, url: item.url, title: String(item.title ?? ''), alt_text: item.alt_text };
  });
  if (images.some((image) => !image) || new Set(images.map((image) => image?.url)).size !== EXPECTED_SLIDES) return null;
  return { day: bundle.day!, ready_at: String(bundle.ready_at ?? ''), images: images as DailyBannerSlide[] };
}

async function fetchDailyBundle(signal: AbortSignal): Promise<{ bundle: DailyBannerBundle | null; clockOffsetMs: number }> {
  const { data, error } = await supabase.functions.invoke('daily-ai-banner', { body: {} });
  if (signal.aborted) return { bundle: null, clockOffsetMs: 0 };
  if (error) throw error;
  const payload = data as { bundle?: unknown; server_now?: string } | null;
  const bundle = parseBundle(payload?.bundle);
  const serverNow = Date.parse(payload?.server_now ?? '');
  return { bundle, clockOffsetMs: Number.isFinite(serverNow) ? serverNow - Date.now() : 0 };
}

export function DailyAiHeroBanner() {
  const [cached, setCached] = useState<CachedBundle | null>(null);
  const [clockNow, setClockNow] = useState(() => new Date());
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setCached(readCache());
  }, []);

  useEffect(() => {
    let disposed = false;
    let noonTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let clockTimer: ReturnType<typeof setInterval> | undefined;
    let requestController: AbortController | undefined;

    const loadBundle = async () => {
      const expectedDay = getVietnamDayKey();
      requestController?.abort();
      requestController = new AbortController();
      try {
        const result = await fetchDailyBundle(requestController.signal);
        if (disposed || requestController.signal.aborted) return;
        if (result.bundle) {
          const next: CachedBundle = { bundle: result.bundle, clockOffsetMs: result.clockOffsetMs, cachedAt: Date.now() };
          setCached(next);
          setFailedUrls(new Set());
          try { localStorage.setItem(CACHE_KEY, JSON.stringify(next)); } catch { /* local cache is optional */ }
        }
        const shownDay = result.bundle?.day ?? cached?.bundle.day;
        if (!disposed && shownDay !== expectedDay) {
          retryTimer = setTimeout(loadBundle, RETRY_WHEN_NOT_READY_MS);
        }
      } catch {
        if (!disposed && !requestController?.signal.aborted) {
          retryTimer = setTimeout(loadBundle, RETRY_WHEN_NOT_READY_MS);
        }
      }
    };

    const scheduleNoon = () => {
      noonTimer = setTimeout(() => {
        void loadBundle();
        if (!disposed) scheduleNoon();
      }, getNextVietnamNoonDelay());
    };

    void loadBundle();
    scheduleNoon();
    clockTimer = setInterval(() => setClockNow(new Date()), 1000);
    return () => {
      disposed = true;
      requestController?.abort();
      if (noonTimer) clearTimeout(noonTimer);
      if (retryTimer) clearTimeout(retryTimer);
      if (clockTimer) clearInterval(clockTimer);
    };
  }, []);

  const bundle = cached?.bundle ?? null;
  const serverNow = useMemo(() => new Date(clockNow.getTime() + (cached?.clockOffsetMs ?? 0)), [clockNow, cached?.clockOffsetMs]);
  const activeIndex = bundle ? getDailyBannerRotationIndex(bundle.day, serverNow, EXPECTED_SLIDES, BUNDLE_ROTATION_MS) : 0;
  const active = bundle?.images[activeIndex] ?? null;

  return (
    <section className="tms-ai-daily-banner" aria-label="Góc cảm hứng AI hằng ngày">
      <div className="tms-ai-daily-banner-slides">
        {bundle?.images.map((slide, index) => (
          <img
            key={`${bundle.day}-${slide.position}`}
            className={`tms-ai-daily-banner-image${index === activeIndex ? ' is-active' : ''}${failedUrls.has(slide.url) ? ' is-failed' : ''}`}
            src={slide.url}
            alt={slide.alt_text}
            aria-hidden={index !== activeIndex}
            loading={index === activeIndex ? 'eager' : 'lazy'}
            decoding="async"
            onError={() => setFailedUrls((previous) => new Set(previous).add(slide.url))}
          />
        ))}
      </div>
      <div className="tms-ai-daily-banner-shade" />
      <div className="tms-ai-daily-banner-content">
        <span className="tms-ai-daily-banner-kicker">TMS AI · GÓC CẢM HỨNG HÀNG NGÀY</span>
        <strong>Ý tưởng cho trí tuệ nhân tạo</strong>
        <span className="tms-ai-daily-banner-caption">Bộ 7 hình ảnh AI · Tự đổi lúc 12:00 trưa</span>
      </div>
      {bundle && active && (
        <div className="tms-ai-daily-banner-indicator" aria-label={`Ảnh ${activeIndex + 1} trên ${EXPECTED_SLIDES}`}>
          <span className="tms-ai-daily-banner-dots" aria-hidden="true">
            {bundle.images.map((slide, index) => <i key={slide.position} className={index === activeIndex ? 'is-current' : ''} />)}
          </span>
          <span>{activeIndex + 1}/{EXPECTED_SLIDES}</span>
        </div>
      )}
    </section>
  );
}
