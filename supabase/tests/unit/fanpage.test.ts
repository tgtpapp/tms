// Kiểm thử lõi Fanpage (không gọi Facebook thật): nhận ý, so khớp câu mẫu, soạn bài, chữ ký, đọc webhook, tuần ISO.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  addressReply, bestQa, classify, fareReply, fold, hotlineReply, money, parseWebhook, pickPhotos, postSlots,
  similarity, validAppId, validAppSecret, verifySignature, weekKey, weeklyPostText,
} from '../../functions/_shared/fanpage.ts';

Deno.test('Chuẩn hóa tiếng Việt: bỏ dấu, đ → d, gọn khoảng trắng', () => {
  assertEquals(fold('  Giá vé Đà Lạt?  '), 'gia ve da lat');
  assertEquals(fold('Số điện thoại'), 'so dien thoai');
});

Deno.test('Nhận ý: giá vé, hotline, địa chỉ tự động; giờ chạy và câu lạ thì không', () => {
  assertEquals(classify('Giá vé Dĩ An đi Đà Lạt bao nhiêu?'), 'gia_ve');
  assertEquals(classify('bao nhiêu tiền vậy shop'), 'gia_ve');
  assertEquals(classify('vé bao nhiêu'), 'gia_ve');
  assertEquals(classify('cho mình số điện thoại đặt vé'), 'hotline');
  assertEquals(classify('nhà xe ở đâu vậy'), 'dia_chi');
  assertEquals(classify('mấy giờ xe chạy'), null);            // giờ chạy: nhân viên trả lời
  assertEquals(classify('có cho hàng lên xe không'), null);
});

Deno.test('Độ giống và so khớp câu mẫu đã duyệt', () => {
  assertEquals(similarity('giá vé bao nhiêu?', 'Giá vé bao nhiêu'), 1);
  const bank = [
    { id: 'q1', question: 'Giá vé bao nhiêu', answer: 'Từ 150.000đ' },
    { id: 'q2', question: 'Có đón ở Dĩ An không', answer: 'Có ạ' },
  ];
  assertEquals(bestQa('giá vé bao nhiêu ạ', bank)?.id, 'q1');
  assertEquals(bestQa('Dĩ An đi Đà Lạt giá bao nhiêu', bank), null);   // chưa đủ giống: vào hàng chờ
  assertEquals(bestQa('xe có đón ở dĩ an không', bank)?.id, 'q2');
  assertEquals(bestQa('bất kỳ', []), null);
});

Deno.test('Tiền hiển thị kiểu Việt, cố định', () => {
  assertEquals(money(150000), '150.000đ');
  assertEquals(money(1200000), '1.200.000đ');
  assertEquals(money(950), '950đ');
});

Deno.test('Giá vé: chỉ dùng tuyến có giá thật, không có thì không trả lời', () => {
  assertEquals(fareReply([], '0901 234 567'), null);
  const t = fareReply([{ name: 'Dĩ An – Đà Lạt', price: 250000 }, { name: 'Dĩ An – Nha Trang', price: 190000 }], '0901 234 567');
  assert(t !== null);
  assert(t.includes('• Dĩ An – Đà Lạt: từ 250.000đ'));
  assert(t.includes('Đặt vé, hỏi thêm: 0901 234 567'));
  assertEquals(hotlineReply(null), null);
  assertEquals(addressReply('Nhà xe A', null), null);
  assertEquals(addressReply('Nhà xe A', '12 Đường X'), 'Nhà xe A - địa chỉ: 12 Đường X');
});

Deno.test('Bài tuần: không bịa số, không có giá thì không soạn', () => {
  assertEquals(weeklyPostText({ company: 'Thịnh Phát', routes: [], times: [], vehicleTypes: [], hotline: null, variant: 0 }), null);
  const t = weeklyPostText({ company: 'Thịnh Phát', routes: [{ name: 'A – B', price: 100000 }], times: [], vehicleTypes: [], hotline: null, variant: 1 });
  assert(t !== null);
  assert(t.startsWith('THỊNH PHÁT'));
  assert(t.includes('• A – B: từ 100.000đ'));
  assert(!t.includes('Giờ chạy:'));          // không có giờ chạy thì không ghi mục này
  assert(!t.includes('Đặt vé:'));            // không có hotline thì không ghi dòng này
  assert(!t.includes('\n\n\n'));              // không để dòng trống thừa
  assert(!t.endsWith('\n'));
});

Deno.test('Bài tuần: có giờ chạy và loại xe thì ghi, không có thì bỏ', () => {
  const t = weeklyPostText({
    company: 'Thịnh Phát', routes: [{ name: 'A – B', price: 100000 }],
    times: [{ name: 'A – B', times: ['06:00', '13:30'] }], vehicleTypes: ['Giường nằm 40 chỗ'], hotline: '0909000000', variant: 0,
  });
  assert(t !== null);
  assert(t.includes('Giờ chạy:\n• A – B: 06:00, 13:30'));
  assert(t.includes('Xe: Giường nằm 40 chỗ'));
  assert(t.includes('Đặt vé: 0909000000'));
});

Deno.test('Chọn ảnh: khác lần trước khi còn đủ ảnh mới', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const all = ['a', 'b', 'c', 'd'];
  for (let i = 0; i < 100; i++) {
    const p = pickPhotos(all, 2, ['a', 'b'], rnd);
    assertEquals(p.length, 2);
    assert(p.every((x) => !['a', 'b'].includes(x)));
  }
  assertEquals(pickPhotos(['x'], 3, [], rnd), ['x']);
  assertEquals(pickPhotos([], 3, [], rnd), []);
});

Deno.test('Chữ ký webhook: đúng khóa và nội dung mới qua', async () => {
  const body = '{"object":"page","entry":[]}';
  // HMAC-SHA256(khóa "app-secret-test", nội dung trên) — tính bằng openssl để kiểm chứng độc lập
  const good = 'sha256=f99b2dd456cd4b1da80a1aae09559c62345b502a902b4572232aa489a8a8318a';
  assertEquals(await verifySignature('app-secret-test', body, good), true);
  assertEquals(await verifySignature('khoa-khac', body, good), false);
  assertEquals(await verifySignature('app-secret-test', body + ' ', good), false);
  assertEquals(await verifySignature('app-secret-test', body, null), false);
  assertEquals(await verifySignature('app-secret-test', body, good.replace('sha256=', 'md5=')), false);
  assertEquals(await verifySignature('', body, good), false);
});

Deno.test('Đọc webhook: nhận tin khách và bình luận, bỏ tin do Fanpage gửi', () => {
  const ev = parseWebhook({
    object: 'page',
    entry: [{
      id: '555000111',
      messaging: [
        { sender: { id: '901' }, message: { mid: 'm.1', text: 'Giá vé bao nhiêu?' } },
        { sender: { id: '555000111' }, message: { mid: 'm.2', text: 'Dạ chào', is_echo: true } },
        { sender: { id: '902' }, message: { mid: 'm.3' } },                       // không có chữ (ảnh, sticker)
      ],
      changes: [
        { field: 'feed', value: { item: 'comment', verb: 'add', comment_id: 'c.1', post_id: 'p.9', message: 'Xe mấy giờ chạy', from: { id: '777', name: 'Lan' } } },
        { field: 'feed', value: { item: 'comment', verb: 'add', comment_id: 'c.2', post_id: 'p.9', message: 'Dạ ạ', from: { id: '555000111' } } }, // của chính Fanpage
        { field: 'feed', value: { item: 'comment', verb: 'edited', comment_id: 'c.3', message: 'sửa', from: { id: '778' } } },
        { field: 'feed', value: { item: 'like', verb: 'add', from: { id: '779' } } },
      ],
    }],
  });
  assertEquals(ev.length, 2);
  assertEquals(ev[0]!.channel, 'tin_nhan');
  assertEquals(ev[0]!.ext_id, 'm.1');
  assertEquals(ev[0]!.thread_id, '901');
  assertEquals(ev[1]!.channel, 'binh_luan');
  assertEquals(ev[1]!.ext_id, 'c.1');
  assertEquals(ev[1]!.thread_id, 'p.9');
  assertEquals(ev[1]!.sender_name, 'Lan');
  assertEquals(parseWebhook({ object: 'instagram', entry: [] }), []);
  assertEquals(parseWebhook(null), []);
});

Deno.test('Tuần ISO và giờ đăng theo giờ Việt Nam', () => {
  // 30/11/2026 là thứ Hai, tuần 49
  assertEquals(weekKey(new Date('2026-11-30T03:00:00Z')), '2026-W49');
  // Chủ nhật 29/11 23:30 giờ VN vẫn là tuần 48
  assertEquals(weekKey(new Date('2026-11-29T16:30:00Z')), '2026-W48');
  // Đầu năm: 1/1/2027 là thứ Sáu thuộc tuần 53 của năm 2026
  assertEquals(weekKey(new Date('2027-01-01T03:00:00Z')), '2026-W53');
  const [wed, sat] = postSlots(new Date('2026-11-30T03:00:00Z'));
  assertEquals(wed!.toISOString(), '2026-12-02T12:00:00.000Z');   // thứ Tư 19:00 VN
  assertEquals(sat!.toISOString(), '2026-12-05T12:00:00.000Z');   // thứ Bảy 19:00 VN
});

Deno.test('Ứng dụng Meta riêng: App ID là chữ số, App Secret không có khoảng trắng', () => {
  assert(validAppId('1234567890'));
  assert(!validAppId('12ab56'));
  assert(!validAppId(''));
  assert(validAppSecret('0123456789abcdef0123456789abcdef'));
  assert(!validAppSecret('co khoang trang trong secret'));
  assert(!validAppSecret('ngan'));
});
