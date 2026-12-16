import { createActivityTracker, evaluateSafeState, type SafeStateInput } from './safeState.ts';

const activity = createActivityTracker();
const dialogs = new Set<symbol>();
const transfers = new Set<symbol>();
const flushers = new Map<string, () => void>();
const listeners = new Set<() => void>();
let waiting = false;
let initialized = false;

function emit() {
  for (const fn of listeners) { try { fn(); } catch { /* one listener must never interrupt a business request */ } }
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.tmsSafeState = evaluateSafeState(snapshot(waiting)).safe ? 'safe' : 'busy';
    document.dispatchEvent(new Event('tms-safe-state'));
  }
}
export function subscribeSafeState(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function snapshot(updateWaiting = waiting): SafeStateInput {
  return { ...activity.snapshot(), dialogOpen: dialogs.size > 0, transferInFlight: transfers.size > 0, updateWaiting, offline: typeof navigator === 'undefined' ? true : !navigator.onLine };
}
export function setUpdateWaiting(value: boolean) { if (waiting !== value) { waiting = value; emit(); } }
export function markUnsaved(key: string, dirty: boolean) { activity.setUnsaved(key, dirty); emit(); }
export function beginWrite() { activity.begin(); emit(); let active = true; return () => { if (!active) return; active = false; activity.end(); emit(); }; }
export function beginTransfer() { const key = Symbol(); transfers.add(key); emit(); return () => { transfers.delete(key); emit(); }; }
export function openDialog() { const key = Symbol(); dialogs.add(key); emit(); return () => { dialogs.delete(key); emit(); }; }
export function registerDraftFlush(key: string, fn: () => void) { flushers.set(key, fn); return () => { if (flushers.get(key) === fn) flushers.delete(key); }; }
export function flushDrafts() { for (const fn of flushers.values()) { try { fn(); } catch { /* never interrupt closing */ } } }
export function initSafeActivity() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  (window as unknown as { __tmsSilentUpdate?: { safe: () => boolean } }).__tmsSilentUpdate = { safe: () => evaluateSafeState(snapshot(true)).safe };
  window.addEventListener('online', emit); window.addEventListener('offline', emit);
  window.addEventListener('pagehide', flushDrafts);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDrafts(); emit(); });
  emit();
}
/** Supabase fetch wrapper: writes and storage uploads are conservatively tracked, including direct table writes. */
export const trackedFetch: typeof fetch = async (input, init) => {
  const method = (init?.method ?? (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')).toUpperCase();
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const storage = /\/storage\/v1\//.test(url);
  const write = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  const endWrite = write ? beginWrite() : () => {};
  const endTransfer = storage && write ? beginTransfer() : () => {};
  try { return await globalThis.fetch(input, init); } finally { endTransfer(); endWrite(); }
};
