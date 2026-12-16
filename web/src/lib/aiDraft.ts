import { useCallback, useEffect, useRef, useState } from 'react';
import { browserDraftStore, clearDraft, draftKey, restoreDraft, saveDraft } from './draftStore';
import { supabase } from './supabase';

/** Nháp AI theo tài khoản; không lưu khi chưa xác định được người dùng hoặc dữ liệu chứa bí mật. */
export function useAiDraft<T>(form: string, scope = 'new') {
  const [owner, setOwner] = useState('');
  const [restored, setRestored] = useState<T | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const loaded = useRef('');
  const [restoredKey, setRestoredKey] = useState('');
  const [store] = useState(() => browserDraftStore());
  const key = owner ? draftKey(`${form}:${scope}`, owner) : '';

  useEffect(() => {
    let live = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (live) setOwner(data.session?.user.id ?? '');
    }).catch(() => { if (live) setOwner(''); });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => { if (live) setOwner(session?.user.id ?? ''); });
    return () => { live = false; data.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    loaded.current = '';
    setLoadedKey('');
    setRestored(null);
    setRestoredKey('');
    if (!key) return;
    if (store) {
      const r = restoreDraft<T>(store, key, { now: Date.now(), appVersion: 'ai-center-1' });
      if (r.draft) { setRestored(r.draft.data); setRestoredKey(key); }
    }
    loaded.current = key;
    setLoadedKey(key);
  }, [key]);

  const save = useCallback((value: T) => {
    if (key && loaded.current === key && store) saveDraft(store, key, value, Date.now(), 'ai-center-1');
  }, [key]);
  const clear = useCallback(() => {
    setRestored(null);
    setRestoredKey('');
    if (key && loaded.current === key && store) clearDraft(store, key);
  }, [key]);
  return { restored: key && restoredKey === key ? restored : null, ready: !!key && loadedKey === key, save, clear };
}
