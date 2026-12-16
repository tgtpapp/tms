import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DRAFT_FILE_COUNT, DRAFT_FILE_LIMIT, checkoutPrivateChanged, checkoutSafe, draftToFile, fileSignature, fileToDraft, formChanged, mergeCheckout, mergeStaff, mergeValues, privateDocChanged, privateDocSnapshot, record, safeValues, staffSafe, strings, validDraftFile, validUuid } from '../../src/lib/businessDraft.ts';
import { draftKey, memoryStore, restoreDraft, saveDraft } from '../../src/lib/draftStore.ts';

const uuid = '00000000-0000-0000-0000-000000000123';
const now = 1_700_000_000_000;

test('business drafts isolate tenant, account, form and scope and require matching stored key', () => {
  const store = memoryStore();
  const key = draftKey('staff:new', 'user-a', 'tenant-a');
  const data = { id: uuid, name: 'Lan' };
  assert.notEqual(key, draftKey('staff:new', 'user-b', 'tenant-a'));
  assert.notEqual(key, draftKey('staff:new', 'user-a', 'tenant-b'));
  assert.notEqual(key, draftKey('staff:edit', 'user-a', 'tenant-a'));
  saveDraft(store, key, data, now, 'v1', { tenantId: 'tenant-a', userId: 'user-a', schemaVersion: 1, expiresAt: now + 1000 });
  assert.deepEqual(restoreDraft<typeof data>(store, key, { now: now + 1, tenantId: 'tenant-a', userId: 'user-a', schemaVersion: 1 }).draft?.data, data);
  assert.equal(restoreDraft(store, key, { now: now + 1, tenantId: 'tenant-b', userId: 'user-a', schemaVersion: 1 }).reason, 'hong-du-lieu');
  assert.equal(restoreDraft(store, key, { now: now + 1, tenantId: 'tenant-a', userId: 'user-b', schemaVersion: 1 }).reason, 'hong-du-lieu');
  assert.equal(restoreDraft(store, key, { now: now + 1, tenantId: 'tenant-a', userId: 'user-a', schemaVersion: 2 }).reason, 'hong-du-lieu');
  assert.equal(restoreDraft(store, key, { now: now + 1000, tenantId: 'tenant-a', userId: 'user-a', schemaVersion: 1 }).expired, true);
  const other = draftKey('staff:edit', 'user-a', 'tenant-a');
  store.setItem(other, store.getItem(key)!);
  assert.equal(restoreDraft(store, other, { now: now + 1, tenantId: 'tenant-a', userId: 'user-a', schemaVersion: 1 }).reason, 'hong-du-lieu');
});

test('business form baseline does not mark unchanged values dirty', () => {
  const baseline = { id: uuid, note: 'same' };
  assert.equal(formChanged(baseline, null), false);
  assert.equal(formChanged({ ...baseline }, baseline), false);
  assert.equal(formChanged({ ...baseline, note: 'changed' }, baseline), true);
  assert.equal(record({}), true);
  assert.equal(record([]), false);
  assert.equal(strings({ a: 'x' }, ['a']), true);
  assert.equal(strings({ a: 1 }, ['a']), false);
  assert.equal(validUuid(uuid), true);
  assert.equal(validUuid('invalid'), false);
});

test('staff draft excludes private profile fields and never merges them back', () => {
  const profile = { full_name: 'Lan', phone: '0901234567', birth_date: '2000-01-01', address: 'A', current_address: 'B', hometown: 'C', bhxh_no: '123', bank_account: '456', note: 'ordinary' };
  const safe = staffSafe(profile);
  assert.deepEqual(safe, { full_name: 'Lan', phone: '0901234567', birth_date: '', address: '', current_address: '', hometown: '', bhxh_no: '', bank_account: '', note: 'ordinary' });
  assert.deepEqual(mergeStaff(profile, { ...safe, full_name: 'Changed', birth_date: '1990-01-01', bank_account: '999' }), { ...profile, full_name: 'Changed' });
});

test('staff document drafts exclude identifiers, addresses, birth date and health conclusions', () => {
  const values = { 'nv.ho_ten': 'Lan', 'nv.ngay_sinh': '2000-01-01', 'nv.noi_thuong_tru': 'A', que_quan: 'B', dac_diem_nhan_dang: 'C', so_giay: '123', ket_luan: 'D', ngay_cap: '2026-01-01', extra: 'ignored' };
  assert.deepEqual(safeValues(values, ['nv.ho_ten', 'nv.ngay_sinh', 'nv.noi_thuong_tru', 'que_quan', 'dac_diem_nhan_dang', 'so_giay', 'ket_luan', 'ngay_cap']), { 'nv.ho_ten': 'Lan', ngay_cap: '2026-01-01' });
  assert.deepEqual(mergeValues({ so_giay: 'server' }, { so_giay: 'draft', ngay_cap: '2026-01-01' }), { so_giay: 'server', ngay_cap: '2026-01-01' });
  assert.equal(privateDocChanged({ so_giay: '123' }), true);
  assert.notEqual(privateDocSnapshot({ cccd: { so_giay: '123' } }), privateDocSnapshot({ cccd: { so_giay: '' } }));
});

test('repair attachment data URL validation, size and round-trip are bounded', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const data = `data:application/pdf;base64,${Buffer.from(bytes).toString('base64')}`;
  const attachment = { name: 'invoice.pdf', type: 'application/pdf', data, size: 3 };
  assert.equal(validDraftFile(attachment), true);
  assert.equal(validDraftFile({ ...attachment, data: 'https://example.invalid/file' }), false);
  assert.equal(validDraftFile({ ...attachment, size: DRAFT_FILE_LIMIT + 1 }), false);
  assert.equal(validDraftFile({ ...attachment, data: 'data:application/pdf;base64,' + 'A'.repeat(DRAFT_FILE_LIMIT) }), false);
  const file = draftToFile(attachment)!;
  assert.equal(file.name, 'invoice.pdf');
  assert.equal(file.type, 'application/pdf');
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  assert.equal(draftToFile({ ...attachment, size: 4 }), null);
  assert.equal(DRAFT_FILE_COUNT, 20);
  assert.notEqual(fileSignature([file]), fileSignature([new File([bytes], 'different.pdf', { type: 'application/pdf', lastModified: file.lastModified })]));
});

test('fileToDraft serializes only accepted data and rejects oversize or read failures', async () => {
  const original = globalThis.FileReader;
  class Reader {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(file: File) { if (file.name === 'broken') { this.onerror?.(); return; } this.result = 'data:application/pdf;base64,AQID'; this.onload?.(); }
  }
  globalThis.FileReader = Reader as unknown as typeof FileReader;
  try {
    const file = new File([new Uint8Array([1, 2, 3])], 'invoice.pdf', { type: 'application/pdf' });
    assert.deepEqual(await fileToDraft(file), { name: 'invoice.pdf', type: 'application/pdf', data: 'data:application/pdf;base64,AQID', size: 3 });
    assert.equal(await fileToDraft(new File([new Uint8Array([1])], 'broken')), null);
    const oversized = { size: DRAFT_FILE_LIMIT + 1 } as File;
    assert.equal(await fileToDraft(oversized), null);
  } finally { globalThis.FileReader = original; }
});


test('checkout persists only operational choices and never restores stored contact or address data', () => {
  const value = { phone: '0901234567', name: 'Lan', pickup: '123 private address', dropoff: '456 private address', note: 'private note', mode: 'dat_cho', keep: true, reason: 'customer', tcDon: true, tcTra: false, coc: '', cocMethod: 'tien_mat' };
  const safe = checkoutSafe(value);
  assert.deepEqual(safe, { phone: '', name: '', pickup: '', dropoff: '', note: '', mode: 'dat_cho', keep: true, reason: 'customer', tcDon: true, tcTra: false, coc: '', cocMethod: 'tien_mat' });
  assert.deepEqual(mergeCheckout({ ...value }, { ...safe, phone: 'untrusted', pickup: 'untrusted', mode: 'thu_tien' }), { ...value, mode: 'thu_tien' });
  assert.equal(checkoutPrivateChanged(safe), false);
  assert.equal(checkoutPrivateChanged({ ...safe, pickup: 'private' }), true);
});
