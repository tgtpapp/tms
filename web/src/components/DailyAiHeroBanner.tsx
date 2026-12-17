import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { getNextVietnamNoonDelay, getVietnamDayKey } from '../lib/dailyAiBanner';
import './DailyAiHeroBanner.css';

type DailyHeroImage = { url: string; title: string; pageUrl: string; day: string; artist?: string; license?: string };

const CACHE_KEY = 'tms.ai-command-center.daily-hero.v2';
const DAY_MS = 24 * 60 * 60 * 1000;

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
  // Bộ nhớ singleton phía máy chủ bảo đảm mọi người dùng cùng ngày Việt Nam thấy cùng một ảnh.
  const { data, error } = await supabase.functions.invoke('daily-ai-banner', { body: {} });
  if (signal.aborted) return null;
  if (error) throw error;
  const payload = data as { image?: {
    day: string; image_url: string; page_url: string; image_title: string; artist: string; license: string;
  } } | null;
  const shared = payload?.image;
  if (!shared || shared.day !== day || !shared.image_url || !shared.page_url) return null;
  return {
    url: shared.image_url,
    title: shared.image_title,
    pageUrl: shared.page_url,
    day: shared.day,
    artist: shared.artist,
    license: shared.license,
  };
}

/**
 * Banner cảm hứng AI hằng ngày của AI Command Center.
 * Đổi ảnh lúc 12:00 trưa giờ Việt Nam, không reload ứng dụng; lỗi nguồn ảnh thì
 * giữ ảnh cũ hoặc nền gradient — banner không bao giờ chặn thao tác nghiệp vụ.
 */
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
        try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ...next, cachedAt: Date.now() })); } catch { /* storage tùy chọn */ }
      } catch { /* Giữ ảnh cũ hoặc nền gradient; banner không được chặn AI Command Center. */ }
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
        <span className="tms-ai-daily-banner-kicker">TMS AI · GÓC CẢM HỨNG HÀNG NGÀY</span>
        <strong>Ý tưởng cho trí tuệ nhân tạo</strong>
        <span className="tms-ai-daily-banner-caption">Mỗi ngày một góc nhìn mới · Đổi ảnh lúc 12:00 trưa</span>
      </div>
      {image?.pageUrl && <a className="tms-ai-daily-banner-credit" href={image.pageUrl} target="_blank" rel="noreferrer">Ảnh: {image.artist} · {image.license}</a>}
    </section>
  );
}
