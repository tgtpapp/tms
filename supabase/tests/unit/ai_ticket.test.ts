// Kiểm thử lõi "Nhắn tin cho AI để lưu vé + lịch chạy" (fetch giả, không gọi AI thật):
// đọc đúng một đối tượng JSON, chuẩn hóa ngày / giờ / SĐT / ghế / trạng thái / tiền cọc, thiếu thì hỏi lại
// chứ không đoán, chuyển AI lần lượt khi lỗi / quá 10 giây (không chạy song song), không lộ khóa.
import { assertEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@1';
import {
  AI_TURN_TIMEOUT_MS, extractObject, normDate, normMoney, normPhone, normSeat, normStatus, normTime, normTickets,
  normSchedules, oneQuestion, parseAiResult, readTicketMessage, resolveProviders, routeKey, seatKey,
  aiTicketPerms, permissionCodes, type ReadEnv,
} from '../../functions/_shared/ai_ticket.ts';
import { ReaderError } from '../../functions/_shared/doc_reader.ts';

const ENV: ReadEnv = { geminiApiKey: 'AIzaFakeKey1234567890', geminiModel: 'gemini-test', aiTimeoutMs: 1000 };
const TODAY = '2026-12-05';

const geminiReply = (obj: unknown) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200 });

Deno.test('Ngày: nhận 3 dạng Việt Nam, sai thì null', () => {
  assertEquals(normDate('2026-12-07', TODAY), '2026-12-07');
  assertEquals(normDate('7/12/2026', TODAY), '2026-12-07');
  assertEquals(normDate('07-12-2026', TODAY), '2026-12-07');
  assertEquals(normDate('ngày 7 tháng 12 năm 2026', TODAY), '2026-12-07');
  assertEquals(normDate('31/02/2026', TODAY), null);
  assertEquals(normDate('không rõ', TODAY), null);
  assertEquals(normDate('', TODAY), null);
});

Deno.test('Giờ: nhận HH:MM, 6h, 6h30, 6 giờ 30; sai thì null', () => {
  assertEquals(normTime('06:00'), '06:00');
  assertEquals(normTime('6:5'), '06:05');
  assertEquals(normTime('6h'), '06:00');
  assertEquals(normTime('6h30'), '06:30');
  assertEquals(normTime('18 giờ 30'), '18:30');
  assertEquals(normTime('0600'), '06:00');
  assertEquals(normTime('25:00'), null);
  assertEquals(normTime('chiều'), null);
});

Deno.test('SĐT: chỉ giữ chữ số, đổi +84 / 84 về 0', () => {
  assertEquals(normPhone('0901 111 111'), '0901111111');
  assertEquals(normPhone('+84 901 111 111'), '0901111111');
  assertEquals(normPhone('84901111111'), '0901111111');
  assertEquals(normPhone('090444444'), '090444444');
  assertEquals(normPhone(null), null);
});

Deno.test('Ghế: A2 → A02, so ghế theo ký tự', () => {
  assertEquals(normSeat('a2'), 'A02');
  assertEquals(normSeat('A02'), 'A02');
  assertEquals(normSeat('B 12'), 'B12');
  assertEquals(seatKey('A02'), 'A2');
  assertEquals(seatKey('a 2'), 'A2');
  assertEquals(normSeat(''), null);
});

Deno.test('Trạng thái vé: đã thanh toán / cọc / giữ chỗ', () => {
  assertEquals(normStatus('da_tt'), 'da_tt');
  assertEquals(normStatus('Đã thanh toán'), 'da_tt');
  assertEquals(normStatus('đã cọc'), 'coc');
  assertEquals(normStatus('giữ chỗ'), 'giu_cho');
  assertEquals(normStatus('chưa thanh toán'), 'giu_cho');
  assertEquals(normStatus('abc'), null);
});

Deno.test('Tiền cọc: 50k / 50.000đ / 50000', () => {
  assertEquals(normMoney('50k'), 50_000);
  assertEquals(normMoney('50.000đ'), 50_000);
  assertEquals(normMoney(50000), 50_000);
  assertEquals(normMoney(''), null);
  assertEquals(normMoney('cọc rồi'), null);
});

Deno.test('Khóa tuyến: bỏ dấu, bỏ BX / Bến xe, hai chiều cùng một khóa', () => {
  assertEquals(routeKey('Biên Hòa - Vũng Tàu'), routeKey('Vũng Tàu - Biên Hòa'));
  assertEquals(routeKey('BX Biên Hòa → BX Vũng Tàu'), routeKey('biên hòa - vũng tàu'));
  assertEquals(routeKey('Sài Gòn - Đà Lạt'), 'da lat - sai gon');
});

Deno.test('extractObject: chỉ lấy đúng một đối tượng JSON, bỏ khối code và chữ thừa', () => {
  assertEquals(extractObject('```json\n{"kind":"ve"}\n```'), { kind: 've' });
  assertEquals(extractObject('Đây là kết quả: {"kind":"lich","tickets":[]} hết.'), { kind: 'lich', tickets: [] });
  assertEquals(extractObject('{"a":{"b":1}}'), { a: { b: 1 } });
  let threw = false;
  try { extractObject('không có json'); } catch { threw = true; }
  assertEquals(threw, true);
  threw = false;
  try { extractObject('{"a":1'); } catch { threw = true; }
  assertEquals(threw, true);
});

Deno.test('Chuẩn hóa vé: thiếu ngày / giờ / tuyến / ghế / trạng thái thì báo lại, không đoán', () => {
  const { rows, issues } = normTickets([
    { ngay: '2026-12-07', tuyen: 'Biên Hòa - Vũng Tàu', gio: '6h', ghe: 'A1', trang_thai: 'da_tt', sdt: '0901 111 111', coc: null },
    { ngay: '', tuyen: 'Biên Hòa - Vũng Tàu', gio: '06:00', ghe: 'A02', trang_thai: 'coc', coc: '50000' },
    { ngay: '2026-12-07', tuyen: 'Biên Hòa - Vũng Tàu', gio: '06:00', trang_thai: 'da_tt' },
  ], TODAY);
  assertEquals(rows.length, 1);
  assertEquals(rows[0].gio, '06:00');
  assertEquals(rows[0].ghe, 'A01');
  assertEquals(rows[0].sdt, '0901111111');
  assertEquals(issues.length, 2);
  assertStringIncludes(issues[0], 'ngày');
  assertStringIncludes(issues[1], 'số ghế');
});

Deno.test('Chuẩn hóa lịch chạy: thiếu ngày / tuyến thì báo lại; không nhận xe / lái xe', () => {
  const { rows, issues } = normSchedules([
    { ngay: '7/12/2026', tuyen: 'Biên Hòa - Vũng Tàu', gio: '06:00', loai_xe: 'Giường nằm 34 chỗ', xe: '60F-004.39', lai: 'Nguyễn Văn A' },
    { tuyen: 'Biên Hòa - Vũng Tàu', gio: '07:00' },
  ], TODAY);
  assertEquals(rows.length, 1);
  assertEquals(rows[0].ngay, '2026-12-07');
  assertEquals(rows[0].loai_xe, 'Giường nằm 34 chỗ');
  assertEquals('xe' in rows[0], false);
  assertEquals('lai' in rows[0], false);
  assertEquals(issues.length, 1);
});

Deno.test('parseAiResult: tự suy loại từ dữ liệu; thiếu hết thì hỏi lại một câu', () => {
  const ve = parseAiResult({ kind: 've', tickets: [{ ngay: '2026-12-07', tuyen: 'A - B', gio: '06:00', ghe: 'A1', trang_thai: 'coc', coc: '50000' }] }, 'gemini:test', TODAY);
  assertEquals(ve.kind, 've');
  assertEquals(ve.tickets[0].trang_thai, 'coc');
  assertEquals(ve.tickets[0].coc, 50000);

  const ca = parseAiResult({
    kind: 'ca_hai',
    tickets: [{ ngay: '2026-12-07', tuyen: 'A - B', gio: '06:00', ghe: 'A1', trang_thai: 'da_tt' }],
    schedules: [{ ngay: '2026-12-07', tuyen: 'A - B', gio: '06:00' }],
  }, 'gemini:test', TODAY);
  assertEquals(ca.kind, 'ca_hai');

  const hoi = parseAiResult({ kind: 'hoi_lai', question: 'Vé này chạy ngày nào?' }, 'gemini:test', TODAY);
  assertEquals(hoi.kind, 'hoi_lai');
  assertEquals(hoi.question, 'Vé này chạy ngày nào?');

  const trong = parseAiResult({ tickets: [{ ghe: 'A1' }] }, 'gemini:test', TODAY);
  assertEquals(trong.kind, 'hoi_lai');
  assertStringIncludes(trong.question!, 'ngày');
  assertEquals(trong.warnings.length, 1);
});

Deno.test('oneQuestion: chỉ một câu ngắn', () => {
  assertEquals(oneQuestion('Vé này\nchạy ngày nào'), 'Vé này chạy ngày nào?');
  assertEquals(oneQuestion('Tuyến nào?'), 'Tuyến nào?');
  assertEquals(oneQuestion(null).endsWith('?'), true);
});

Deno.test('Gộp AI: khóa riêng + AI_PROVIDERS, bỏ trùng', () => {
  const list = resolveProviders({
    geminiApiKey: 'k1',
    geminiModel: 'm1',
    aiProviders: JSON.stringify([
      { type: 'gemini', model: 'm1', keys: ['k1'] },
      { type: 'openai', model: 'gpt-x', keys: ['o1'] },
    ]),
  });
  assertEquals(list.length, 2);
  assertEquals(list[1].type, 'openai');
});

Deno.test('Đọc tin có vé: gọi AI tuần tự, trả vé đã chuẩn hóa', async () => {
  const urls: string[] = [];
  const res = await readTicketMessage(
    'Khách 0901 111 111 ghế A2 chuyến 6h ngày 7/12/2026 tuyến Biên Hòa - Vũng Tàu đã cọc 50k, đón VP Cty',
    ENV,
    (u) => {
      urls.push(u);
      return Promise.resolve(geminiReply({
        kind: 've',
        tickets: [{ ngay: '7/12/2026', tuyen: 'Biên Hòa - Vũng Tàu', gio: '6h', ten: 'Khách', sdt: '0901 111 111', ghe: 'A2',
          trang_thai: 'coc', coc: '50k', don: 'VP Cty', tra: 'BX Vũng Tàu' }],
        schedules: [],
      }));
    },
  );
  assertEquals(urls.length, 1);
  assertStringIncludes(urls[0], 'generativelanguage.googleapis.com');
  assertEquals(res.kind, 've');
  assertEquals(res.tickets[0].ngay, '2026-12-07');
  assertEquals(res.tickets[0].coc, 50000);
  assertEquals(res.provider, 'gemini:gemini-test');
});

Deno.test('AI đầu lỗi → chuyển AI sau (lần lượt, không song song)', async () => {
  const order: string[] = [];
  const env: ReadEnv = {
    ...ENV,
    aiProviders: JSON.stringify([{ type: 'openai', model: 'gpt-x', keys: ['o1'], base_url: 'https://api.example.test/v1' }]),
  };
  const res = await readTicketMessage('vé A1 đã thanh toán ngày 7/12/2026 6h tuyến A - B sđt 0901111111', env, (u) => {
    order.push(u.includes('generativelanguage') ? 'gemini' : 'openai');
    if (u.includes('generativelanguage')) return Promise.resolve(new Response('{"error":{"message":"boom"}}', { status: 500 }));
    return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      kind: 've', tickets: [{ ngay: '2026-12-07', tuyen: 'A - B', gio: '06:00', ghe: 'A1', trang_thai: 'da_tt' }],
    }) } }] }), { status: 200 }));
  });
  assertEquals(order, ['gemini', 'openai']);
  assertEquals(res.provider, 'openai:gpt-x');
  assertEquals(res.kind, 've');
  assertEquals(res.attempts.length, 2);
  assertEquals(res.attempts[0].ok, false);
  assertEquals(res.attempts[1].ok, true);
});

Deno.test('Model cấu hình đã bị Google khóa (404) → tự chuyển model Flash còn hoạt động', async () => {
  const tried: string[] = [];
  const res = await readTicketMessage(
    'vé A1 đã thanh toán ngày 7/12/2026 6h tuyến A - B sđt 0901111111',
    ENV,
    (u) => {
      if (u.includes('/models?pageSize')) {
        return Promise.resolve(new Response(JSON.stringify({ models: [
          { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
        ] }), { status: 200 }));
      }
      const m = decodeURIComponent(u.match(/models\/([^:]+):generateContent/)?.[1] ?? '');
      tried.push(m);
      if (m === 'gemini-test') {
        return Promise.resolve(new Response('{"error":{"code":404,"message":"models/gemini-test is not found"}}', { status: 404 }));
      }
      return Promise.resolve(geminiReply({
        kind: 've',
        tickets: [{ ngay: '2026-12-07', tuyen: 'A - B', gio: '06:00', ghe: 'A1', trang_thai: 'da_tt', sdt: '0901111111' }],
      }));
    },
  );
  assertEquals(tried[0], 'gemini-test');
  assertStringIncludes(tried[1], 'flash');
  assertEquals(res.provider, `gemini:${tried[1]}`);
  assertEquals(res.kind, 've');
  assertEquals(res.attempts[0].ok, false);
  assertStringIncludes(res.attempts[0].error ?? '', '404');
});

Deno.test(`AI chậm quá ${AI_TURN_TIMEOUT_MS / 1000} giây → chuyển AI sau`, async () => {
  const env: ReadEnv = {
    ...ENV,
    aiTimeoutMs: 20,
    aiProviders: JSON.stringify([{ type: 'openai', model: 'gpt-x', keys: ['o1'], base_url: 'https://api.example.test/v1' }]),
  };
  let n = 0;
  const res = await readTicketMessage('vé A1 ngày 7/12/2026 6h tuyến A - B đã thanh toán sđt 0901111111', env, (_u, init) => {
    n++;
    if (n === 1) {
      // mô phỏng AI không trả lời: chỉ hết giờ khi bị hủy
      return new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      kind: 've', tickets: [{ ngay: '2026-12-07', tuyen: 'A - B', gio: '06:00', ghe: 'A1', trang_thai: 'giu_cho' }],
    }) } }] }), { status: 200 }));
  });
  assertEquals(res.provider, 'openai:gpt-x');
  assertStringIncludes(res.attempts[0].error ?? '', 'giây');
});

Deno.test('AI trả chữ thừa / JSON sai → chuyển AI sau, hết AI thì báo lỗi rõ', async () => {
  await assertRejects(
    () => readTicketMessage('nội dung', { ...ENV, aiTimeoutMs: 500 }, () =>
      Promise.resolve(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'xin chào, không có JSON' }] } }] }), { status: 200 }))),
    ReaderError,
    'Các AI đều chưa đọc được',
  );
});

Deno.test('Thiếu khóa AI → 503 dễ hiểu; không lộ khóa khi AI báo lỗi', async () => {
  await assertRejects(() => readTicketMessage('nội dung', {}, () => Promise.resolve(new Response('{}'))), ReaderError, 'Chưa cấu hình khóa AI');
  const err = await assertRejects(
    () => readTicketMessage('nội dung', ENV, () =>
      Promise.resolve(new Response(JSON.stringify({ error: { message: 'API key AIzaFakeKey1234567890 not valid' } }), { status: 401 }))),
    ReaderError,
  ) as ReaderError;
  assertEquals(err.message.includes('AIzaFakeKey1234567890'), false);
  assertStringIncludes(err.message, 'khóa API không hợp lệ');
});

Deno.test('Nội dung rỗng / quá dài bị chặn', async () => {
  await assertRejects(() => readTicketMessage('   ', ENV, () => Promise.resolve(new Response('{}'))), ReaderError, 'Vui lòng dán nội dung');
  await assertRejects(() => readTicketMessage('x'.repeat(20_001), ENV, () => Promise.resolve(new Response('{}'))), ReaderError, 'quá dài');
});

Deno.test('Quyền của khung nhắn tin AI: đọc đúng permission_code từ my_permissions', () => {
  // my_permissions trả về các dòng có cột permission_code (không phải mảng chuỗi)
  const rows = [
    { permission_code: 'sell.add', scope_type: 'tenant', scope_id: null },
    { permission_code: 'trip.edit', scope_type: 'tenant', scope_id: null },
  ];
  assertEquals([...permissionCodes(rows)].sort(), ['sell.add', 'trip.edit']);
  const perms = aiTicketPerms(rows);
  assertEquals(perms.ticketSell, true);
  assertEquals(perms.tripManage, true);
  assertEquals(perms.tripEdit, true);
  // Nhân viên chỉ có quyền đọc vé: không được dùng khung nhắn tin để ghi
  const only = aiTicketPerms([{ permission_code: 'sell.view' }]);
  assertEquals(only.ticketSell, false);
  assertEquals(only.tripManage, false);
  assertEquals(only.orderAdd, false);
  // Dữ liệu lạ (null, chuỗi, thiếu cột) không làm hỏng việc đọc quyền
  assertEquals([...permissionCodes(null)], []);
  assertEquals([...permissionCodes(['sell.add', { other: 1 }])], ['sell.add']);
});
