import { useEffect, useState } from 'react';
import { undismissedUpdateBuild } from '../lib/updateNoticeState.ts';

type UpdateReadyDetail = { build?: string };

export function UpdateAvailableNotice() {
  const [build, setBuild] = useState('');
  const [safe, setSafe] = useState(() => document.documentElement.dataset.tmsSafeState === 'safe');

  useEffect(() => {
    const dismissedBuild = () => {
      try { return sessionStorage.getItem('tms.update_notice_dismissed_build'); }
      catch { return null; /* storage may be blocked */ }
    };
    const onReady = (event: Event) => {
      const detail = (event as CustomEvent<UpdateReadyDetail>).detail;
      const nextBuild = String(detail?.build ?? '');
      const pending = undismissedUpdateBuild(nextBuild, dismissedBuild());
      setBuild(pending);
    };
    const onCleared = () => setBuild('');
    const onSafeState = () => setSafe(document.documentElement.dataset.tmsSafeState === 'safe');

    // Subscribe before reading the persisted acknowledgement: this closes the race where
    // the worker responds between React render and this effect being installed.
    document.addEventListener('tms-update-ready', onReady);
    document.addEventListener('tms-update-cleared', onCleared);
    document.addEventListener('tms-safe-state', onSafeState);
    onSafeState();
    try {
      const storedBuild = localStorage.getItem('tms.update_ready_build');
      const pending = undismissedUpdateBuild(storedBuild, dismissedBuild());
      if (pending) setBuild(pending);
    } catch { /* storage may be blocked; the live event listener still works */ }

    return () => {
      document.removeEventListener('tms-update-ready', onReady);
      document.removeEventListener('tms-update-cleared', onCleared);
      document.removeEventListener('tms-safe-state', onSafeState);
    };
  }, []);

  if (!build) return null;

  const defer = () => {
    try { sessionStorage.setItem('tms.update_notice_dismissed_build', build); } catch { /* storage may be blocked */ }
    setBuild('');
  };

  const reloadWhenSafe = () => {
    // Re-check at click time; never reload while a form, dialog, write or transfer is active.
    if (document.documentElement.dataset.tmsSafeState !== 'safe' || !navigator.onLine) {
      setSafe(false);
      return;
    }
    window.location.reload();
  };

  return (
    <aside className="tms-update-notice" role="status" aria-live="polite">
      <div className="tms-update-notice__copy">
        <strong>Có phiên bản mới</strong>
        <span>{safe ? 'Bản mới đã tải sẵn. Anh có thể cập nhật khi thuận tiện.' : 'Ứng dụng đang có thao tác chưa an toàn để tải lại. Anh cứ làm tiếp, thông báo sẽ được giữ lại.'}</span>
      </div>
      <div className="tms-update-notice__actions">
        <button className="btn primary small" type="button" onClick={reloadWhenSafe} disabled={!safe}>Cập nhật ngay</button>
        <button className="btn small" type="button" onClick={defer}>Để sau</button>
      </div>
    </aside>
  );
}
