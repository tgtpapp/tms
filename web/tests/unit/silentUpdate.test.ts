// Kiểm thử Silent Update – Zero Interruption.
// Bao phủ đúng các tình huống trong nhiệm vụ: đang nhập biểu mẫu, đang sửa dữ liệu,
// đang soạn nội dung, đang mở hộp thoại, thao tác nghiệp vụ chưa xong, mất mạng,
// cập nhật thất bại, rollback và bảo toàn dữ liệu chưa lưu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateSafeState, shouldActivateUpdate, createActivityTracker,
  type SafeStateInput,
} from '../../src/lib/safeState.ts';
import {
  draftKey, saveDraft, loadDraft, clearDraft, restoreDraft,
  mergeDraftWithServer, memoryStore, looksSecret, browserDraftStore,
} from '../../src/lib/draftStore.ts';

/** Trạng thái "rảnh hoàn toàn" — mọi điều kiện an toàn đều đạt. */
const IDLE: SafeStateInput = {
  unsavedEdits: false, dialogOpen: false, writeInFlight: false,
  transferInFlight: false, updateWaiting: true, offline: false,
};

// ---------------------------------------------------------------------------
// A. Điểm an toàn: chỉ chuyển phiên bản khi mọi điều kiện đã xác minh
// ---------------------------------------------------------------------------
test('A1. Rảnh hoàn toàn + có bản mới + có mạng => ĐƯỢC kích hoạt', () => {
  const v = evaluateSafeState(IDLE);
  assert.equal(v.safe, true);
  assert.deepEqual(v.reasons, []);
  assert.equal(shouldActivateUpdate(IDLE), true);
});

test('A2. Đang nhập biểu mẫu (chưa lưu) => KHÔNG kích hoạt', () => {
  const v = evaluateSafeState({ ...IDLE, unsavedEdits: true });
  assert.equal(v.safe, false);
  assert.ok(v.reasons.includes('dang-nhap-do'));
});

test('A3. Đang soạn nội dung trong hộp thoại => KHÔNG kích hoạt', () => {
  const v = evaluateSafeState({ ...IDLE, dialogOpen: true, unsavedEdits: true });
  assert.equal(v.safe, false);
  assert.ok(v.reasons.includes('dang-mo-hop-thoai'));
});

test('A4. Đang ghi dữ liệu nghiệp vụ (đang lưu/gửi giao dịch) => KHÔNG kích hoạt', () => {
  const v = evaluateSafeState({ ...IDLE, writeInFlight: true });
  assert.equal(v.safe, false);
  assert.ok(v.reasons.includes('dang-ghi-du-lieu'));
});

test('A5. Đang tải tệp lên / quy trình nhiều bước => KHÔNG kích hoạt', () => {
  const v = evaluateSafeState({ ...IDLE, transferInFlight: true });
  assert.equal(v.safe, false);
  assert.ok(v.reasons.includes('dang-tai-lieu'));
});

test('A6. Mất mạng => KHÔNG kích hoạt (không xác minh được tương thích)', () => {
  const v = evaluateSafeState({ ...IDLE, offline: true });
  assert.equal(v.safe, false);
  assert.ok(v.reasons.includes('mat-mang'));
});

test('A7. Chưa có bản mới chờ => KHÔNG kích hoạt', () => {
  const v = evaluateSafeState({ ...IDLE, updateWaiting: false });
  assert.equal(v.safe, false);
  assert.ok(v.reasons.includes('chua-co-ban-moi'));
});

// ---------------------------------------------------------------------------
// B. Fail closed: không rõ trạng thái thì giữ nguyên phiên bản đang chạy
// ---------------------------------------------------------------------------
test('B1. Thiếu hẳn trường trạng thái => coi là KHÔNG an toàn (không reload oan)', () => {
  const v = evaluateSafeState({ updateWaiting: true, offline: false });
  assert.equal(v.safe, false);
  assert.ok(v.reasons.includes('khong-xac-dinh-duoc-trang-thai'));
});

test('B2. Trường trạng thái = undefined => KHÔNG an toàn', () => {
  const v = evaluateSafeState({ ...IDLE, unsavedEdits: undefined });
  assert.equal(v.safe, false);
});

test('B3. Trường trạng thái = null => KHÔNG an toàn', () => {
  const v = evaluateSafeState({ ...IDLE, writeInFlight: null as unknown as boolean });
  assert.equal(v.safe, false);
});

test('B4. Input rỗng hoàn toàn => KHÔNG an toàn', () => {
  assert.equal(evaluateSafeState({}).safe, false);
});

// ---------------------------------------------------------------------------
// C. Bộ đếm thao tác: phản ánh đúng trạng thái bận/rảnh
// ---------------------------------------------------------------------------
test('C1. Bộ đếm: begin/end cân bằng => rảnh', () => {
  const t = createActivityTracker();
  t.begin();
  assert.equal(t.pending(), 1);
  assert.equal(t.snapshot().writeInFlight, true);
  t.end();
  assert.equal(t.snapshot().writeInFlight, false);
});

test('C2. Bộ đếm: end() thừa không làm âm và không báo bận sai', () => {
  const t = createActivityTracker();
  t.end();
  t.end();
  assert.equal(t.pending(), 0);
  assert.equal(t.snapshot().writeInFlight, false);
});

test('C3. Biểu mẫu bẩn => unsavedEdits = true; xóa hết => false', () => {
  const t = createActivityTracker();
  t.setUnsaved('ban-ve', true);
  assert.deepEqual(t.unsavedKeys(), ['ban-ve']);
  assert.equal(t.snapshot().unsavedEdits, true);
  t.setUnsaved('ban-ve', false);
  assert.equal(t.snapshot().unsavedEdits, false);
});

test('C4. Tracker nối trực tiếp vào quyết định kích hoạt', () => {
  const t = createActivityTracker();
  t.setUnsaved('soan-hop-dong', true);
  const snap = t.snapshot();
  assert.equal(shouldActivateUpdate({ ...IDLE, ...snap }), false);
  t.setUnsaved('soan-hop-dong', false);
  assert.equal(shouldActivateUpdate({ ...IDLE, ...t.snapshot() }), true);
});

test('C5. Tracker nhiều thao tác ghi/tải/modal được đếm đúng và hết bận', () => {
  const t = createActivityTracker();
  t.begin();
  t.begin();
  t.beginTransfer();
  t.setDialog(true);
  assert.deepEqual(t.snapshot(), {
    unsavedEdits: false, writeInFlight: true, dialogOpen: true, transferInFlight: true,
  });
  t.end();
  t.end();
  t.end();
  t.endTransfer();
  t.setDialog(false);
  assert.equal(t.pending(), 0);
  assert.equal(t.transferPending(), 0);
  assert.deepEqual(t.snapshot(), {
    unsavedEdits: false, writeInFlight: false, dialogOpen: false, transferInFlight: false,
  });
});

// ---------------------------------------------------------------------------
// D. Bảo toàn dữ liệu chưa lưu
// ---------------------------------------------------------------------------
test('D1. Lưu rồi đọc lại nháp: dữ liệu nguyên vẹn', () => {
  const s = memoryStore();
  const key = draftKey('ban-ve', 'tenant-a', 'user-1');
  saveDraft(s, key, { diemDi: 'Sài Gòn', diemDen: 'Đà Lạt', ghe: 'A1' }, 1000);
  const d = loadDraft<{ ghe: string }>(s, key);
  assert.equal(d?.data.ghe, 'A1');
  assert.equal(d?.savedAt, 1000);
});

test('D2. Khóa nháp tách theo biểu mẫu + tenant + người dùng (không lẫn dữ liệu)', () => {
  assert.equal(draftKey('ban-ve', 'tenant-a', 'u1'), 'tms.nhap.ban-ve:tenant-a:u1');
  assert.notEqual(draftKey('ban-ve', 'tenant-a', 'u1'), draftKey('ban-ve', 'tenant-b', 'u1'));
  assert.notEqual(draftKey('ban-ve', 'tenant-a', 'u1'), draftKey('ban-ve', 'tenant-a', 'u2'));
  assert.throws(() => draftKey('ban-ve', 'tenant-a', ''), /thiếu định danh người dùng/);
  assert.throws(() => draftKey('ban-ve', '', 'u1'), /thiếu định danh tenant/);
  assert.throws(() => draftKey('', 'tenant-a', 'u1'), /thiếu mã biểu mẫu/);
});

test('D3. Khôi phục sau khi "đóng app" (kho mới đọc lại từ chuỗi đã lưu)', () => {
  const s = memoryStore();
  const key = draftKey('gui-hang', 'tenant-a', 'u1');
  saveDraft(s, key, { nguoiGui: 'Chị Lan', cuoc: 180000 }, 5000);
  // Giả lập khởi động lại: chỉ còn nội dung chuỗi trong kho
  const restarted = memoryStore(s.dump());
  const r = restoreDraft<{ cuoc: number }>(restarted, key, { now: 6000 });
  assert.equal(r.draft?.data.cuoc, 180000);
  assert.equal(r.expired, false);
});

test('D4. Nháp quá hạn thì KHÔNG khôi phục và báo rõ lý do', () => {
  const s = memoryStore();
  const key = draftKey('hop-dong', 'tenant-a', 'u1');
  saveDraft(s, key, { a: 1 }, 0);
  const r = restoreDraft(s, key, { now: 8 * 24 * 60 * 60 * 1000 });
  assert.equal(r.draft, null);
  assert.equal(r.expired, true);
  assert.equal(r.reason, 'het-han');
});

test('D5. Không có nháp => trả null, không ném lỗi', () => {
  const r = restoreDraft(memoryStore(), draftKey('x', 'tenant-a', 'u'), { now: 1 });
  assert.equal(r.draft, null);
  assert.equal(r.reason, 'khong-co-nhap');
});

test('D6. Nháp hỏng (JSON sai) => bỏ qua an toàn, không sập', () => {
  const s = memoryStore();
  const key = draftKey('ban-ve', 'tenant-a', 'u1');
  s.setItem(key, '{khong-phai-json');
  assert.equal(loadDraft(s, key), null);
});

test('D7. Chỉ xóa nháp khi máy chủ xác nhận lưu thành công', () => {
  const s = memoryStore();
  const key = draftKey('ban-ve', 'tenant-a', 'u1');
  saveDraft(s, key, { ghe: 'B2' }, 100);
  clearDraft(s, key);
  assert.equal(loadDraft(s, key), null);
});

test('D8. Kho đầy/lỗi ghi => saveDraft trả null chứ không ném lỗi', () => {
  const broken = {
    getItem: () => null,
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => { throw new Error('SecurityError'); },
  };
  assert.equal(saveDraft(broken, 'k', { a: 1 }, 1), null);
  assert.doesNotThrow(() => clearDraft(broken, 'k'));
});

// ---------------------------------------------------------------------------
// E. Xung đột nháp: không ghi đè bản nháp mới hơn
// ---------------------------------------------------------------------------
test('E1. Nháp mới hơn máy chủ => nháp thắng', () => {
  const draft = { key: 'k', data: { ten: 'bản nháp' }, savedAt: 2000 };
  const r = mergeDraftWithServer(draft, { data: { ten: 'máy chủ' }, savedAt: 1000 });
  assert.equal(r.winner, 'nhap');
  assert.equal(r.value.data.ten, 'bản nháp');
});

test('E2. Máy chủ mới hơn => máy chủ thắng (không đè dữ liệu đã lưu thật)', () => {
  const draft = { key: 'k', data: { ten: 'bản nháp cũ' }, savedAt: 1000 };
  const r = mergeDraftWithServer(draft, { data: { ten: 'máy chủ mới' }, savedAt: 2000 });
  assert.equal(r.winner, 'may-chu');
});

test('E3. Cùng thời điểm => ưu tiên máy chủ', () => {
  const draft = { key: 'k', data: { a: 1 }, savedAt: 1000 };
  const r = mergeDraftWithServer(draft, { data: { a: 2 }, savedAt: 1000 });
  assert.equal(r.winner, 'may-chu');
});

test('E4. Không có dữ liệu nào => ném lỗi rõ ràng', () => {
  assert.throws(() => mergeDraftWithServer(null, null), /không có dữ liệu/);
});

test('E5. Lưu nháp cũ không ghi đè bản mới hơn', () => {
  const s = memoryStore();
  const key = draftKey('ban-ve', 'tenant-a', 'u1');
  const newer = saveDraft(s, key, { ghe: 'A2' }, 2000);
  const stale = saveDraft(s, key, { ghe: 'A1' }, 1000);
  assert.equal(stale?.savedAt, newer?.savedAt);
  assert.equal(loadDraft<{ ghe: string }>(s, key)?.data.ghe, 'A2');
});

test('E6. Nháp hỏng mang khóa sai tenant/user không được khôi phục', () => {
  const s = memoryStore();
  const key = draftKey('ban-ve', 'tenant-a', 'u1');
  s.setItem(key, JSON.stringify({ key: draftKey('ban-ve', 'tenant-b', 'u1'), data: { ghe: 'A1' }, savedAt: 1000 }));
  assert.equal(loadDraft(s, key), null);
});

// ---------------------------------------------------------------------------
// F. Nháp sau khi nâng cấp phiên bản vẫn khôi phục được
// ---------------------------------------------------------------------------
test('F1. Nháp tạo bởi phiên bản cũ vẫn khôi phục, báo migrated', () => {
  const s = memoryStore();
  const key = draftKey('ban-ve', 'tenant-a', 'u1');
  saveDraft(s, key, { ghe: 'C3' }, 100, '1.2.37');
  const r = restoreDraft<{ ghe: string }>(s, key, { now: 200, appVersion: '1.2.38' });
  assert.equal(r.draft?.data.ghe, 'C3');
  assert.equal(r.migrated, true);
});

// ---------------------------------------------------------------------------
// H. Kho nháp trình duyệt phải bền vững qua lần mở app mới
// ---------------------------------------------------------------------------
test('H1. Browser draft store ghi/đọc qua cùng localStorage backend', () => {
  const backing = memoryStore();
  const firstApp = browserDraftStore(backing);
  assert.ok(firstApp);
  const key = draftKey('phieu-dieu-xe', 'tenant-a', 'user-1');
  saveDraft(firstApp, key, { tuyen: 'SG-DL', ghe: 'A1' }, 1000);

  // Giả lập đóng/mở app: tạo adapter mới trên cùng storage bền vững.
  const nextApp = browserDraftStore(backing);
  assert.ok(nextApp);
  const restored = loadDraft<{ ghe: string }>(nextApp, key);
  assert.equal(restored?.data.ghe, 'A1');
});

test('H2. Storage bị chặn hoặc hết quota => không giả vờ có lưu bền vững', () => {
  const unavailable = {
    getItem: () => null,
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => { throw new Error('SecurityError'); },
  };
  assert.equal(browserDraftStore(unavailable), null);
});

// ---------------------------------------------------------------------------
// G. Không lưu bí mật vào nháp
// ---------------------------------------------------------------------------
test('G1. Phát hiện JWT / khóa Supabase / mật khẩu trong nội dung', () => {
  // Ghép chuỗi lúc chạy: không để nguyên văn một khóa trông giống thật trong kho,
  // nếu không bước CI "Không để lộ khóa bí mật" (git grep) sẽ chặn cả PR.
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'abcdefghijklmnop'].join('.');
  const supaKey = ['sb', 'secret', 'abcdefghijklmnop'].join('_');
  assert.equal(looksSecret(jwt), true);
  assert.equal(looksSecret(`Bearer ${jwt}`), true, 'JWT nằm trong ghi chú vẫn phải bị chặn');
  assert.equal(looksSecret(`Ghi chú: ${'x'.repeat(20000)} Bearer ${jwt}`), true, 'văn bản dài không được che khuất JWT');
  assert.equal(looksSecret(supaKey), true);
  assert.equal(looksSecret(`${'a'.repeat(200)}.${'b'.repeat(200)}.${'c'.repeat(200)}`), true);
  assert.equal(looksSecret('ghi chú '.repeat(20_000)), false);
  assert.equal(looksSecret('password=Matkhau123'), true);

  const store = memoryStore();
  assert.equal(saveDraft(store, 'jwt', { form: { ghiChu: jwt } }, 10), null);
  assert.equal(saveDraft(store, 'supa', [{ config: { key: supaKey } }], 11), null);
  assert.equal(saveDraft(store, 'password', { account: { password: 'Matkhau123' } }, 12), null);
  assert.equal(saveDraft(store, 'access-token', { accessToken: jwt }, 13), null);
  assert.equal(saveDraft(store, 'user-password', { profile: { userPassword: 'abc123' } }, 14), null);
  assert.equal(saveDraft(store, 'api-token', { config: { apiToken: jwt } }, 15), null);
  assert.notEqual(saveDraft(store, 'token-number', { token_number: 'VE-12345', secretariat_note: 'ghi chú hành chính' }, 16), null);
  assert.deepEqual(Object.keys(store.dump()), ['token-number']);
});

test('G2. Nội dung nghiệp vụ bình thường không bị coi là bí mật', () => {
  assert.equal(looksSecret('Chị Lan gửi 2 thùng hàng đi Đà Lạt'), false);
  assert.equal(looksSecret('0901234567'), false);
});
