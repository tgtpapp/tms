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
  // Worker đang chờ xác nhận đã nhận tín hiệu an toàn (TMS_UPDATE_READY): chỉ ghi nhận để chẩn đoán
  // (mục 7 tài liệu Silent Update — có log phiên bản và kết quả cập nhật), KHÔNG tự kích hoạt hay tải lại;
  // việc kích hoạt vẫn theo vòng đời chuẩn: mọi tab dùng worker cũ đóng tự nhiên thì worker mới chiếm phiên.
  const ack = (ev: MessageEvent) => {
    if ((ev.data as { type?: string } | null)?.type !== 'TMS_UPDATE_READY') return;
    const build = String((ev.data as { build?: unknown }).build ?? '');
    try { localStorage.setItem('tms.update_ready_build', build); } catch { /* trình duyệt chặn lưu */ }
    console.info(`[silent-update] bản mới ${build || '?' } đã tải đủ ở nền và sẵn sàng — chỉ kích hoạt khi an toàn (đóng app tự nhiên)`);
    document.dispatchEvent(new CustomEvent('tms-update-ready', { detail: { build } }));
  };
  const unsubscribe = subscribeSafeState(check);
  const found = () => { const worker = reg.installing; worker?.addEventListener('statechange', check); };
  reg.addEventListener('updatefound', found);
  navigator.serviceWorker.addEventListener('controllerchange', check);
  navigator.serviceWorker.addEventListener('message', ack);
  check();
  return () => { unsubscribe(); reg.removeEventListener('updatefound', found); navigator.serviceWorker.removeEventListener('message', ack); navigator.serviceWorker.removeEventListener('controllerchange', check); };
}
