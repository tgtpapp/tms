import { setUpdateWaiting, subscribeSafeState } from './safeActivity.ts';

const READY_BUILD_KEY = 'tms.update_ready_build';

/** Announce a fully installed waiting worker without activating it or interrupting active work. */
export function watchServiceWorker(reg: ServiceWorkerRegistration) {
  let announced: ServiceWorker | null = null;
  let checking = false;
  const check = () => {
    if (checking) return;
    checking = true;
    try {
      const waiting = reg.waiting;
      setUpdateWaiting(!!waiting);
      if (!waiting) {
        announced = null;
        try { localStorage.removeItem(READY_BUILD_KEY); } catch { /* storage may be blocked */ }
        if (typeof document !== 'undefined') document.dispatchEvent(new Event('tms-update-cleared'));
        return;
      }
      if (announced === waiting) return;
      announced = waiting;
      // The worker only acknowledges that installation completed. It never activates or claims clients.
      try { waiting.postMessage({ type: 'TMS_UPDATE_SAFE' }); } catch { announced = null; }
    } finally { checking = false; }
  };
  const ack = (ev: MessageEvent) => {
    if ((ev.data as { type?: string } | null)?.type !== 'TMS_UPDATE_READY') return;
    const build = String((ev.data as { build?: unknown }).build ?? '');
    try { localStorage.setItem(READY_BUILD_KEY, build); } catch { /* storage may be blocked */ }
    console.info(`[silent-update] bản mới ${build || '?'} đã tải đủ ở nền — chờ người dùng đóng tất cả tab TMS rồi mở lại`);
    document.dispatchEvent(new CustomEvent('tms-update-ready', { detail: { build } }));
  };
  const unsubscribe = subscribeSafeState(check);
  const found = () => { const worker = reg.installing; worker?.addEventListener('statechange', check); };
  reg.addEventListener('updatefound', found);
  navigator.serviceWorker.addEventListener('controllerchange', check);
  navigator.serviceWorker.addEventListener('message', ack);
  check();
  return () => {
    unsubscribe();
    reg.removeEventListener('updatefound', found);
    navigator.serviceWorker.removeEventListener('message', ack);
    navigator.serviceWorker.removeEventListener('controllerchange', check);
  };
}
