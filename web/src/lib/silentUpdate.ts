import { shouldActivateUpdate } from './safeState.ts';
import { setUpdateWaiting, snapshot, subscribeSafeState } from './safeActivity.ts';

/** Coordinate with a waiting worker without claiming a tab or reloading it. Browser activation remains natural. */
export function watchServiceWorker(reg: ServiceWorkerRegistration) {
  let announced: ServiceWorker | null = null;
  const check = () => {
    const waiting = reg.waiting;
    setUpdateWaiting(!!waiting);
    if (!waiting) { announced = null; return; }
    if (announced === waiting || !shouldActivateUpdate(snapshot(true))) return;
    announced = waiting;
    try { waiting.postMessage({ type: 'TMS_UPDATE_SAFE' }); } catch { announced = null; }
  };
  const unsubscribe = subscribeSafeState(check);
  reg.addEventListener('updatefound', () => {
    const worker = reg.installing;
    worker?.addEventListener('statechange', check);
  });
  navigator.serviceWorker.addEventListener('controllerchange', check);
  check();
  return () => { unsubscribe(); navigator.serviceWorker.removeEventListener('controllerchange', check); };
}
