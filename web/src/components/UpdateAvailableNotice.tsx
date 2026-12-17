import { useEffect, useState } from 'react';
import { undismissedUpdateBuild } from '../lib/updateNoticeState.ts';

type UpdateReadyDetail = { build?: string };

export function UpdateAvailableNotice() {
  const [build, setBuild] = useState('');

  useEffect(() => {
    const dismissedBuild = () => {
      try { return sessionStorage.getItem('tms.update_notice_dismissed_build'); }
      catch { return null; /* storage may be blocked */ }
    };
    const onReady = (event: Event) => {
      const detail = (event as CustomEvent<UpdateReadyDetail>).detail;
      const nextBuild = String(detail?.build ?? '');
      setBuild(undismissedUpdateBuild(nextBuild, dismissedBuild()));
    };
    const onCleared = () => setBuild('');

    // Subscribe before reading persisted readiness to avoid missing a worker acknowledgement.
    document.addEventListener('tms-update-ready', onReady);
    document.addEventListener('tms-update-cleared', onCleared);
    try {
      const storedBuild = localStorage.getItem('tms.update_ready_build');
      const pending = undismissedUpdateBuild(storedBuild, dismissedBuild());
      if (pending) setBuild(pending);
    } catch { /* storage may be blocked; the live event listener still works */ }

    return () => {
      document.removeEventListener('tms-update-ready', onReady);
      document.removeEventListener('tms-update-cleared', onCleared);
    };
  }, []);

  if (!build) return null;

  const defer = () => {
    try { sessionStorage.setItem('tms.update_notice_dismissed_build', build); } catch { /* storage may be blocked */ }
    setBuild('');
  };

  return (
    <aside className="tms-update-notice" role="status" aria-live="polite">
      <div className="tms-update-notice__copy">
        <strong>Có phiên bản mới</strong>
        <span>Bản mới đã tải đủ ở nền. Để áp dụng, anh hãy đóng tất cả tab TMS đang mở rồi mở lại TMS. Nếu còn tab khác đang mở, trình duyệt sẽ tiếp tục giữ phiên bản cũ để tránh gián đoạn.</span>
      </div>
      <div className="tms-update-notice__actions">
        <button className="btn small" type="button" onClick={defer}>Để sau</button>
      </div>
    </aside>
  );
}
