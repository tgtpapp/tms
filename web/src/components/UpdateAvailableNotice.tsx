import { useEffect, useState } from 'react';
import { undismissedUpdateBuild } from '../lib/updateNoticeState.ts';

type UpdateReadyDetail = { build?: string };

export function UpdateAvailableNotice() {
  const [build, setBuild] = useState('');

  useEffect(() => {
    const dismissedBuild = () => {
      try { return sessionStorage.getItem('tms.update_notice_dismissed_build'); }
      catch { return null; }
    };
    const onReady = (event: Event) => {
      const detail = (event as CustomEvent<UpdateReadyDetail>).detail;
      setBuild(undismissedUpdateBuild(String(detail?.build ?? ''), dismissedBuild()));
    };
    const onCleared = () => setBuild('');
    document.addEventListener('tms-update-ready', onReady);
    document.addEventListener('tms-update-cleared', onCleared);
    try {
      const storedBuild = localStorage.getItem('tms.update_ready_build');
      const pending = undismissedUpdateBuild(storedBuild, dismissedBuild());
      if (pending) setBuild(pending);
    } catch { /* storage may be blocked; live events still work */ }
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
