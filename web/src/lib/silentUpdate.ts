import { shouldActivateUpdate } from './safeState.ts';
import { setUpdateWaiting, snapshot, subscribeSafeState } from './safeActivity.ts';

/** Coordinate with a waiting worker without claiming a tab or reloading it. Browser activation remains natural. */
export function watchServiceWorker(reg: ServiceWorkerRegistration) {
  let announced: ServiceWorker | null = null;
  let checking = false;
  const check = () => {
    if (checking) return;
    checking = true;
    try {
      const waiting = reg.waiting;
      setUpdateWaiting(!!waiting);
      if (!waiting) { announced = null; return; }
      if (announced === waiting || !shouldActivateUpdate(snapshot(true))) return;
      announced = waiting;
      try { waiting.postMessage({ type: 'TMS_UPDATE_SAFE' }); } catch { announced = null; }
    } finally { checking = false; }
  };
  const unsubscribe = subscribeSafeState(check);
  const found = () => { const worker = reg.installing; worker?.addEventListener('statechange', check); };
  reg.addEventListener('updatefound', found);
  navigator.serviceWorker.addEventListener('controllerchange', check);
  check();
  return () => { unsubscribe(); reg.removeEventListener('updatefound', found); navigator.serviceWorker.removeEventListener('controllerchange', check); };
}
