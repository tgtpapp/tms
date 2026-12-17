import { useCallback, useEffect, useRef, useState } from 'react';
import { browserDraftStore, clearDraft, draftKey, restoreDraft, saveDraft } from './draftStore.ts';
import { markUnsaved, registerDraftFlush } from './safeActivity.ts';

const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const VERSION = typeof document === 'undefined' ? 'test' : document.querySelector('meta[name="tms-build"]')?.getAttribute('content') ?? 'dev';
export type BusinessDraftOptions<T> = { form: string; scope?: string; tenantId?: string | null; userId?: string | null; schema: number; validate: (v: unknown) => v is T; sanitize?: (v: T) => T; maxAge?: number; active?: boolean };

/** Tenant/user-scoped versioned drafts for real business forms. No fallback memory store. */
export function useBusinessDraft<T>(options: BusinessDraftOptions<T>) {
  const { form, scope = 'new', tenantId, userId, schema, validate, sanitize, maxAge = MAX_AGE, active = true } = options;
  const [store] = useState(() => browserDraftStore());
  const [loaded, setLoaded] = useState('');
  const [restoredKey, setRestoredKey] = useState('');
  const [restored, setRestored] = useState<T | null>(null);
  const key = tenantId && userId ? draftKey(`${form}:${scope}`, userId, tenantId) : '';
  const latest = useRef<T | null>(null);
  const dirty = useRef(false);
  const loadedRef = useRef('');
  useEffect(() => {
    loadedRef.current = ''; setLoaded(''); setRestored(null); setRestoredKey(''); latest.current = null; dirty.current = false;
    if (!key || !active) return;
    if (store) {
      const r = restoreDraft<T>(store, key, { now: Date.now(), maxAgeMs: maxAge, appVersion: VERSION, schemaVersion: schema, tenantId: tenantId!, userId: userId!, validate });
      if (r.draft) { setRestored(r.draft.data); setRestoredKey(key); markUnsaved(key, true); }
    }
    loadedRef.current = key; setLoaded(key);
    return () => { if (key) markUnsaved(key, false); };
  }, [key, store, schema, maxAge, tenantId, userId, validate, active]);
  const flush = useCallback(() => {
    if (!key || !active || loadedRef.current !== key || !store || !dirty.current || latest.current === null) return;
    const now = Date.now();
    if (saveDraft(store, key, latest.current, now, VERSION, { schemaVersion: schema, expiresAt: now + maxAge, tenantId: tenantId!, userId: userId! })) dirty.current = false;
  }, [key, store, schema, maxAge, tenantId, userId, active]);
  useEffect(() => { if (!key || !active) return; const un = registerDraftFlush(key, flush); return () => { flush(); un(); }; }, [key, flush, active]);
  const save = useCallback((value: T) => {
    if (!key || !active || loadedRef.current !== key) return;
    latest.current = sanitize ? sanitize(value) : value; dirty.current = true; markUnsaved(key, true); flush();
  }, [key, sanitize, flush, active]);
  const clear = useCallback(() => {
    dirty.current = false; latest.current = null; setRestored(null); setRestoredKey('');
    if (key) { markUnsaved(key, false); if (store && (loadedRef.current === key || !active)) clearDraft(store, key); }
  }, [key, store, active]);
  return { key, restored: key && restoredKey === key ? restored : null, ready: !!active && !!key && loaded === key, save, clear };
}

export function discardBusinessDraft(form: string, scope: string, tenantId: string | null, userId: string | null) {
  if (!tenantId || !userId) return; const store = browserDraftStore(); if (store) { const key = draftKey(`${form}:${scope}`, userId, tenantId); clearDraft(store, key); markUnsaved(key, false); }
}

export function record(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
export const validUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const STAFF_PRIVATE = new Set(['birth_date','address','current_address','hometown','bhxh_no','bank_account']);
const DOC_PRIVATE = new Set(['so_giay','nv.ngay_sinh','nv.noi_thuong_tru','que_quan','dac_diem_nhan_dang','ket_luan']);
const CHECKOUT_PRIVATE = new Set(['phone','name','pickup','dropoff','note']);
export function checkoutSafe<T extends Record<string, unknown>>(value: T): T { return { ...value, ...Object.fromEntries([...CHECKOUT_PRIVATE].map((k) => [k, ''])) } as T; }
export function mergeCheckout<T extends Record<string, unknown>>(cur: T, stored: T): T { return { ...cur, ...Object.fromEntries(Object.entries(stored).filter(([k]) => !CHECKOUT_PRIVATE.has(k))) } as T; }
export function checkoutPrivateChanged(value: Record<string, unknown>): boolean { return [...CHECKOUT_PRIVATE].some((k) => typeof value[k] === 'string' && !!(value[k] as string).trim()); }
export function staffSafe<T extends Record<string, unknown>>(value: T): T { return { ...value, ...Object.fromEntries([...STAFF_PRIVATE].map((k) => [k, ''])) } as T; }
export function mergeStaff<T extends Record<string, unknown>>(cur: T, stored: T): T { return { ...cur, ...Object.fromEntries(Object.entries(stored).filter(([k]) => !STAFF_PRIVATE.has(k))) } as T; }
export function safeValues(value: Record<string, string>, allowed?: string[]): Record<string, string> { return Object.fromEntries(Object.entries(value).filter(([k]) => !DOC_PRIVATE.has(k) && (!allowed || allowed.includes(k)))); }
export function mergeValues(cur: Record<string, string>, stored: Record<string, string>): Record<string, string> { return { ...cur, ...safeValues(stored) }; }
export function privateValues(value: Record<string, string>): Record<string, string> { return Object.fromEntries(Object.entries(value).filter(([k]) => DOC_PRIVATE.has(k))); }
export function privateDocChanged(value: Record<string, string>): boolean { return Object.values(privateValues(value)).some(Boolean); }
export function privateDocSnapshot(value: Record<string, Record<string, string>>): string { return JSON.stringify(Object.fromEntries(Object.entries(value).map(([k, v]) => [k, privateValues(v)]))); }
export function strings(value: unknown, fields: string[]): value is Record<string, string> { return record(value) && fields.every((k) => typeof value[k] === 'string'); }
export function formChanged<T>(value: T, baseline: T | null): boolean { return baseline !== null && JSON.stringify(value) !== JSON.stringify(baseline); }
export interface DraftFile { name: string; type: string; data: string; size: number }
export const DRAFT_FILE_LIMIT = 2 * 1024 * 1024;
export const DRAFT_FILE_COUNT = 20;
export function validDraftFile(value: unknown): value is DraftFile {
  return record(value) && typeof value.name === 'string' && value.name.length <= 255 && typeof value.type === 'string' && value.type.length <= 255 && typeof value.data === 'string' && value.data.length <= DRAFT_FILE_LIMIT && /^data:[^,]*;base64,[A-Za-z0-9+/]*={0,2}$/.test(value.data) && typeof value.size === 'number' && Number.isInteger(value.size) && value.size >= 0 && value.size <= DRAFT_FILE_LIMIT;
}
export function fileSignature(files: File[]): string { return JSON.stringify(files.map((f) => [f.name, f.size, f.lastModified])); }
export function fileToDraft(file: File): Promise<DraftFile | null> {
  if (file.size > DRAFT_FILE_LIMIT) return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => { const value = { name: file.name, type: file.type, data: typeof reader.result === 'string' ? reader.result : '', size: file.size }; resolve(validDraftFile(value) ? value : null); };
    reader.onerror = () => resolve(null); reader.readAsDataURL(file);
  });
}
export function draftToFile(file: DraftFile): File | null {
  if (!validDraftFile(file)) return null;
  try { const bytes = atob(file.data.split(',')[1]); const out = Uint8Array.from(bytes, (c) => c.charCodeAt(0)); if (out.length !== file.size) return null; return new File([out], file.name, { type: file.type || 'application/octet-stream' }); } catch { return null; }
}
