// Kiểm thử luồng "chọn ảnh từ thư viện nhà xe → chèn vào Canvas" ở phần logic thuần.
// Chạy: node --test tests/unit/canvasPhotoLibrary.test.ts
// Trình duyệt thật (Playwright) không chạy được trong sandbox này, nên phần tải ảnh được
// mô phỏng bằng fetch giả (stubResponse) — cùng mã nguồn, cùng quy tắc lọc/quy đổi sang Blob.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LIBRARY_TEXT, PHOTO_LIBRARY_BUCKET, PHOTO_LIBRARY_LIMIT, PHOTO_LIBRARY_MAX_BYTES,
  isSameTenant, isStaleLinkStatus, joinSignedUrls, libraryStatus,
  selectErrorMessage, pickTenantAssets, resolveDownloadedPhotoMime, sniffPhotoMime, validatePhotoFile,
  type LibraryAsset,
} from '../../src/lib/photoLibrary.ts';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

const asset = (over: Partial<LibraryAsset> = {}): LibraryAsset => ({
  id: 'a1', tenant_id: TENANT_A, category: 'xe',
  original_path: `${TENANT_A}/a1/original.png`, original_mime: 'image/png',
  original_size: 2048, original_name: 'xe-giuong-nam.png', ...over,
});

// Ảnh PNG 1x1 hợp lệ (dùng cho phần mô phỏng tải tệp thật).
const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Mô phỏng phản hồi Storage: trả Blob theo bytes + mã HTTP. */
function stubResponse(bytes: Buffer, status = 200, mime = 'image/png'): Response {
  return new Response(bytes, { status, headers: { 'content-type': mime } });
}

/**
 * Bản sao tối thiểu của choosePhotoFromLibrary (BannerCanvasStudio) chỉ phần "tải ảnh đã chọn":
 * kiểm mã HTTP, kiểm tệp, rồi chuyển thành File để đưa vào Canvas.
 */
async function downloadPickedPhoto(
  photo: { url: string; original_name: string; original_mime: string },
  fetchImpl: (url: string) => Promise<Response>,
): Promise<{ ok: true; file: File } | { ok: false; message: string }> {
  const response = await fetchImpl(photo.url);
  if (!response.ok) return { ok: false, message: selectErrorMessage(response.status) };
  const blob = await response.blob();
  const declaredMime = resolveDownloadedPhotoMime(response.headers.get('content-type'), blob.type);
  if (!declaredMime) return { ok: false, message: LIBRARY_TEXT.tooBigOrEmpty };
  const actualMime = sniffPhotoMime(new Uint8Array(await blob.arrayBuffer()));
  if (!actualMime || actualMime !== declaredMime) return { ok: false, message: LIBRARY_TEXT.tooBigOrEmpty };
  const check = validatePhotoFile({ type: actualMime, size: blob.size });
  if (!check.ok) return { ok: false, message: LIBRARY_TEXT.tooBigOrEmpty };
  const file = new File([blob], photo.original_name, { type: actualMime });
  const fileCheck = validatePhotoFile(file);
  if (!fileCheck.ok) return { ok: false, message: fileCheck.message };
  return { ok: true, file };
}

test('mở thư viện: hiển thị đúng ảnh của nhà xe và giữ thứ tự mới nhất trước', () => {
  const rows = [asset({ id: 'a3' }), asset({ id: 'a2' }), asset({ id: 'a1' })];
  const signed = rows.map((r) => ({ path: r.original_path, signedUrl: `https://storage.local/${r.original_path}?token=t` }));
  const { photos, missing } = joinSignedUrls(rows, signed, TENANT_A);
  assert.deepEqual(photos.map((p) => p.id), ['a3', 'a2', 'a1'], 'giữ nguyên thứ tự truy vấn (mới nhất trước)');
  assert.equal(missing, 0);
  assert.ok(photos.every((p) => p.url.startsWith('https://storage.local/' + TENANT_A + '/')), 'liên kết xem ảnh trỏ đúng ảnh gốc của nhà xe');
  assert.equal(libraryStatus(rows.length, missing), LIBRARY_TEXT.ready);
});

test('cách ly nhà xe: ảnh của nhà xe khác không bao giờ hiện trong hộp chọn', () => {
  const rows = [
    asset({ id: 'a1' }),
    asset({ id: 'b1', tenant_id: TENANT_B, original_path: `${TENANT_B}/b1/original.png` }),
    asset({ id: 'b2', tenant_id: TENANT_B, original_path: `${TENANT_B}/b2/original.png` }),
  ];
  const signed = rows.map((r) => ({ path: r.original_path, signedUrl: `https://storage.local/${r.original_path}` }));
  const { photos, missing } = joinSignedUrls(rows, signed, TENANT_A);
  assert.deepEqual(photos.map((p) => p.id), ['a1'], 'chỉ ảnh của nhà xe A');
  assert.equal(missing, 0, 'ảnh nhà xe khác bị loại vì khác chủ, không tính là thiếu liên kết');
  assert.equal(pickTenantAssets(rows, TENANT_A).length, 1);
  assert.equal(isSameTenant(TENANT_B, TENANT_A), false);
  assert.equal(isSameTenant(undefined, TENANT_A), false, 'thiếu tenant_id thì từ chối (fail closed)');
  assert.equal(isSameTenant(TENANT_A, ''), false, 'không biết nhà xe hiện tại thì từ chối');
});

test('dữ liệu rỗng: báo đúng câu, không có ảnh nào để chọn', () => {
  assert.deepEqual(joinSignedUrls([], [], TENANT_A), { photos: [], missing: 0 });
  assert.equal(libraryStatus(0, 0), LIBRARY_TEXT.empty);
  assert.match(LIBRARY_TEXT.empty, /Thư viện chưa có ảnh/);
  assert.match(LIBRARY_TEXT.emptyPicker, /Chưa có ảnh để chọn/);
});

test('liên kết xem ảnh hết hạn: nhận diện mã 400/401/403/404 và báo đúng câu', () => {
  for (const status of [400, 401, 403, 404]) {
    assert.equal(isStaleLinkStatus(status), true, `HTTP ${status} là liên kết hết hạn`);
    assert.equal(selectErrorMessage(status), LIBRARY_TEXT.expired);
  }
  for (const status of [500, 502, 503, 504]) {
    assert.equal(isStaleLinkStatus(status), false);
    assert.equal(selectErrorMessage(status), LIBRARY_TEXT.pickFailed);
  }
  // Một số ảnh không tạo được liên kết: vẫn hiện các ảnh còn lại, nhưng báo rõ số ảnh thiếu.
  const rows = [asset({ id: 'a1' }), asset({ id: 'a2', original_path: `${TENANT_A}/a2/original.png` })];
  const signed = [{ path: rows[0]!.original_path, signedUrl: 'https://storage.local/a1' }];
  const { photos, missing } = joinSignedUrls(rows, signed, TENANT_A);
  assert.deepEqual(photos.map((p) => p.id), ['a1']);
  assert.equal(missing, 1);
  assert.match(libraryStatus(rows.length, missing), /1 ảnh chưa tạo được liên kết xem/);
});

test('tải ảnh thất bại hoặc ảnh không hợp lệ: báo lỗi rõ, không chèn vào Canvas', async () => {
  const photo = { url: 'https://storage.local/a1?token=t', original_name: 'xe.png', original_mime: 'image/png' };
  const failed = await downloadPickedPhoto(photo, async () => stubResponse(Buffer.alloc(0), 404));
  assert.equal(failed.ok, false);
  assert.equal(!failed.ok && failed.message, LIBRARY_TEXT.expired);

  const serverError = await downloadPickedPhoto(photo, async () => stubResponse(Buffer.alloc(0), 502));
  assert.equal(!serverError.ok && serverError.message, LIBRARY_TEXT.pickFailed);

  const empty = await downloadPickedPhoto(photo, async () => stubResponse(Buffer.alloc(0), 200));
  assert.equal(!empty.ok && empty.message, LIBRARY_TEXT.tooBigOrEmpty, 'tệp rỗng không được đưa vào Canvas');

  const wrongType = await downloadPickedPhoto(photo, async () => stubResponse(PNG_1x1, 200, 'application/pdf'));
  assert.equal(wrongType.ok, false, 'chỉ nhận JPG/PNG/WebP');
});

test('MIME thực tế của response/Blob thắng metadata; PDF giả PNG phải bị từ chối', async () => {
  const photo = { url: 'https://storage.local/a1?token=t', original_name: 'xe.png', original_mime: 'image/png' };
  const pdf = await downloadPickedPhoto(photo, async () => stubResponse(PNG_1x1, 200, 'application/pdf'));
  assert.equal(pdf.ok, false, 'metadata khai báo PNG không thể hợp thức hóa response PDF');
  assert.equal(!pdf.ok && pdf.message, LIBRARY_TEXT.tooBigOrEmpty);

  assert.equal(resolveDownloadedPhotoMime('application/pdf', 'application/pdf'), null);
  assert.equal(resolveDownloadedPhotoMime('application/pdf', 'image/png'), null, 'Content-Type và Blob.type không khớp thì từ chối');
  assert.equal(resolveDownloadedPhotoMime('image/png; charset=binary', 'image/png'), 'image/png');
  assert.equal(resolveDownloadedPhotoMime(null, ''), null, 'MIME thực tế bị thiếu thì từ chối');
  assert.equal(resolveDownloadedPhotoMime('image/jpeg', 'image/jpeg'), 'image/jpeg');
  assert.equal(sniffPhotoMime(new Uint8Array(PNG_1x1)), 'image/png');
  assert.equal(sniffPhotoMime(new Uint8Array([0x25, 0x50, 0x44, 0x46])), null, 'PDF bytes không được nhận là ảnh');
  const spoofed = await downloadPickedPhoto(photo, async () => stubResponse(Buffer.from('%PDF-1.7'), 200, 'image/png'));
  assert.equal(spoofed.ok, false, 'Content-Type và Blob.type giả PNG không thể hợp thức hóa nội dung PDF');
});

test('chọn ảnh thành công: tải về đúng bytes, tạo tệp đúng tên/kiểu và sẵn sàng chèn vào Canvas', async () => {
  let requested = '';
  const result = await downloadPickedPhoto(
    { url: 'https://storage.local/a1?token=t', original_name: 'xe-giuong-nam.png', original_mime: 'image/png' },
    async (url) => { requested = url; return stubResponse(PNG_1x1, 200); },
  );
  assert.equal(requested, 'https://storage.local/a1?token=t', 'tải đúng liên kết của ảnh đã chọn');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.file.name, 'xe-giuong-nam.png');
  assert.equal(result.file.type, 'image/png');
  assert.equal(result.file.size, PNG_1x1.length);
  // Đây là đầu vào của chooseVehiclePhoto() → setVehiclePhoto() → draw() vẽ ảnh lên canvas.
  assert.deepEqual(validatePhotoFile(result.file), { ok: true });
});

test('vượt 12 MiB bị chặn ở cả tệp từ máy và ảnh tải từ thư viện', () => {
  const ok = validatePhotoFile({ type: 'image/webp', size: PHOTO_LIBRARY_MAX_BYTES });
  assert.deepEqual(ok, { ok: true });
  const tooBig = validatePhotoFile({ type: 'image/webp', size: PHOTO_LIBRARY_MAX_BYTES + 1 });
  assert.equal(tooBig.ok, false);
  assert.equal(!tooBig.ok && tooBig.message, 'Ảnh xe chỉ nhận JPG, PNG, WebP và tối đa 12 MiB.');
  assert.equal(validatePhotoFile(null).ok, false);
});

test('hằng số dùng chung đúng quy định của bucket riêng tư', () => {
  assert.equal(PHOTO_LIBRARY_BUCKET, 'company-photos');
  assert.equal(PHOTO_LIBRARY_LIMIT, 100);
});

test('BannerCanvasStudio dùng logic dùng chung và vẫn vẽ ảnh lên canvas', () => {
  const src = readFileSync(new URL('../../src/components/BannerCanvasStudio.tsx', import.meta.url), 'utf8');
  assert.match(src, /joinSignedUrls\(/, 'ghép liên kết xem ảnh bằng hàm dùng chung (đã kiểm thử ở trên)');
  assert.match(src, /selectErrorMessage\(/, 'báo lỗi hết hạn/thất bại bằng hàm dùng chung');
  assert.match(src, /validatePhotoFile\(/, 'kiểm tệp bằng hàm dùng chung');
  assert.match(src, /sniffPhotoMime\(bytes\)/, 'đối chiếu MIME với chữ ký nhị phân của nội dung');
  assert.match(src, /setVehiclePhoto\(img\)/, 'ảnh chọn xong được đưa vào trạng thái vẽ canvas');
  assert.match(src, /ctx\.drawImage\(vehiclePhoto/, 'ảnh xe thật được vẽ lên canvas (nguyên bản)');
  assert.match(src, /if \(selected\) setPhotoLibraryOpen\(false\)/, 'chỉ đóng hộp chọn khi ảnh đã vào Canvas thành công');
  assert.doesNotMatch(src, /service_role|SERVICE_ROLE/, 'giao diện không dùng khóa đặc quyền');
});

test('tên ảnh được giữ nguyên khi tải lên (không xoá nhầm chữ trong tên)', () => {
  // Lỗi thật phát hiện qua E2E: biểu thức lọc ký tự điều khiển bị escape thừa một lớp
  // (/[\\u0000-\\u001f\\u007f]/) nên xoá mọi chữ "u" → "xe-thu-vien.png" thành "xe-th-vien.png".
  const src = readFileSync(new URL('../../src/components/CompanyPhotoLibrary.tsx', import.meta.url), 'utf8');
  const match = src.match(/original_name: file\.name\.replace\(\/(\[[^\/]*\])\/g, ''\)/);
  assert.ok(match, 'phải tìm thấy biểu thức làm sạch tên tệp');
  // eslint-disable-next-line no-new-func
  const clean = new RegExp(match![1]!, 'g');
  const names = ['xe-thu-vien.png', 'Xe giường nằm (mặt trước).jpg', 'bus-u-2.webp', 'ảnh-đẹp.png'];
  for (const name of names) assert.equal(name.replace(clean, ''), name, `tên "${name}" phải giữ nguyên`);
  // Ký tự điều khiển vẫn phải bị bỏ (không nới lỏng việc làm sạch).
  assert.equal('xe\u0000thu\u001f.png'.replace(clean, ''), 'xethu.png');
});
