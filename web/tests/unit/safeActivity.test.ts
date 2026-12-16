import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beginTransfer, beginWrite, flushDrafts, markUnsaved, openDialog, registerDraftFlush, setUpdateWaiting, snapshot, trackedFetch } from '../../src/lib/safeActivity.ts';
import { shouldActivateUpdate } from '../../src/lib/safeState.ts';

test('safe activity tracks nested writes, dialogs and transfers without going negative', () => {
  const endWriteA = beginWrite(); const endWriteB = beginWrite();
  const endTransferA = beginTransfer(); const endTransferB = beginTransfer();
  const closeA = openDialog(); const closeB = openDialog();
  markUnsaved('form-a', true); markUnsaved('form-b', true);
  assert.equal(snapshot().writeInFlight, true); assert.equal(snapshot().transferInFlight, true); assert.equal(snapshot().dialogOpen, true); assert.equal(snapshot().unsavedEdits, true);
  endWriteA(); endWriteA(); endWriteB(); endTransferA(); endTransferA(); endTransferB(); closeA(); closeA(); closeB(); markUnsaved('form-a', false); markUnsaved('form-b', false);
  assert.equal(snapshot().writeInFlight, false); assert.equal(snapshot().transferInFlight, false); assert.equal(snapshot().dialogOpen, false); assert.equal(snapshot().unsavedEdits, false);
});

test('safe activity only permits a waiting update when all explicit signals are safe', () => {
  setUpdateWaiting(false);
  assert.equal(shouldActivateUpdate({ ...snapshot(), offline: false }), false);
  setUpdateWaiting(true);
  assert.equal(shouldActivateUpdate({ ...snapshot(), offline: false }), true);
  markUnsaved('draft', true);
  assert.equal(shouldActivateUpdate({ ...snapshot(), offline: false }), false);
  markUnsaved('draft', false); setUpdateWaiting(false);
});

test('draft flush callbacks are scoped and can be removed safely', () => {
  let a = 0; let b = 0;
  const removeA = registerDraftFlush('a', () => { a++; });
  const removeB = registerDraftFlush('b', () => { b++; });
  flushDrafts(); assert.deepEqual([a, b], [1, 1]);
  removeA(); removeA(); flushDrafts(); assert.deepEqual([a, b], [1, 2]);
  removeB(); flushDrafts(); assert.deepEqual([a, b], [1, 2]);
});

test('tracked Supabase fetch marks writes and storage uploads only while they are pending', async () => {
  const original = globalThis.fetch;
  let release: (() => void) | undefined;
  globalThis.fetch = async () => await new Promise<Response>((resolve) => { release = () => resolve(new Response('{}')); });
  try {
    const pending = trackedFetch('https://local.invalid/storage/v1/object/bucket/file', { method: 'POST' });
    assert.equal(snapshot().writeInFlight, true); assert.equal(snapshot().transferInFlight, true);
    release?.(); await pending;
    assert.equal(snapshot().writeInFlight, false); assert.equal(snapshot().transferInFlight, false);
    const read = trackedFetch('https://local.invalid/rest/v1/example', { method: 'GET' });
    assert.equal(snapshot().writeInFlight, false); assert.equal(snapshot().transferInFlight, false);
    release?.(); await read;
  } finally { globalThis.fetch = original; }
});
