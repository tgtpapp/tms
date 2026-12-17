import { useCallback, useEffect, useRef, useState } from 'react';
import { browserDraftStore, clearDraft, draftKey, restoreDraft, saveDraft } from './draftStore';
import { supabase } from './supabase';
import { markUnsaved, registerDraftFlush } from './safeActivity';

/** Nháp AI chỉ được khôi phục trong đúng nhà xe và tài khoản; không lưu dữ liệu chứa bí mật. */
export function useAiDraft<T>(form: string, scope = 'new', tenantId?: string | null, validate?: (value: unknown) => value is T) {
  const [owner, setOwner] = useState('');
  const [restored, setRestored] = useState<T | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const loaded = useRef('');
  const latest = useRef<T | null>(null);
  const dirty = useRef(false);
  const [restoredKey, setRestoredKey] = useState('');
  const [store] = useState(() => browserDraftStore());
  const key = owner && tenantId ? draftKey(`${form}:${scope}`, owner, tenantId) : '';

  useEffect(() => {
    let live = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (live) setOwner(data.session?.user.id ?? '');
    }).catch(() => { if (live) setOwner(''); });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => { if (live) setOwner(session?.user.id ?? ''); });
    return () => { live = false; data.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    loaded.current = ''; latest.current = null; dirty.current = false;
    setLoadedKey(''); setRestored(null); setRestoredKey('');
    if (!key) return;
    if (store) {
      const r = restoreDraft<T>(store, key, { now: Date.now(), appVersion: 'ai-center-1', schemaVersion: 1, tenantId: tenantId!, userId: owner, validate });
      if (r.draft) { setRestored(r.draft.data); setRestoredKey(key); markUnsaved(key, true); }
    }
    loaded.current = key; setLoadedKey(key);
    return () => { markUnsaved(key, false); };
  }, [key, owner, tenantId, store, validate]);

  const flush = useCallback(() => {
    if (!key || loaded.current !== key || !store || !dirty.current || latest.current === null) return;
    if (saveDraft(store, key, latest.current, Date.now(), 'ai-center-1', { schemaVersion: 1, tenantId: tenantId!, userId: owner })) dirty.current = false;
  }, [key, owner, tenantId, store]);
  useEffect(() => { if (!key) return; const un = registerDraftFlush(key, flush); return () => { flush(); un(); }; }, [key, flush]);

  const save = useCallback((value: T) => {
    if (!key || loaded.current !== key || !store || (validate && !validate(value))) return;
    latest.current = value; dirty.current = true; markUnsaved(key, true); flush();
  }, [key, store, validate, flush]);
  const read = useCallback(() => {
    if (!key || loaded.current !== key || !store) return null;
    return restoreDraft<T>(store, key, { now: Date.now(), appVersion: 'ai-center-1', schemaVersion: 1, tenantId: tenantId!, userId: owner, validate }).draft?.data ?? null;
  }, [key, owner, tenantId, store, validate]);
  const clear = useCallback(() => {
    latest.current = null; dirty.current = false; setRestored(null); setRestoredKey('');
    if (key && loaded.current === key) { markUnsaved(key, false); if (store) clearDraft(store, key); }
  }, [key, store]);
  return { key, owner, restored: key && restoredKey === key ? restored : null, ready: !!key && loadedKey === key, save, read, clear };
}
