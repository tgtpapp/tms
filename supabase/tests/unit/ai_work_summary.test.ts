// Tái hiện lỗi Issue #278: "AI tổng hợp công việc của nhà xe" không hoạt động.
//
// Nguyên nhân: bộ nhận diện nhóm dữ liệu (detectAiResources) chỉ khớp các từ khoá hẹp
// ("doanh thu", "chuyến", "nhiên liệu"…) nên câu tổng hợp công việc — loại câu người quản lý
// hay hỏi nhất — KHÔNG khớp nhóm nào ⇒ máy chủ không truy vấn dữ liệu, AI trả lời chung chung
// hoặc "không có dữ liệu", đúng như báo lỗi trong issue.
//
// Các test dưới đây viết theo hành vi mong đợi (đỏ trước khi sửa, xanh sau khi sửa).
import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { detectAiResources, hasAiResourcePermissions, loadAiBusinessContext } from '../../functions/_shared/ai_business_context.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

Deno.test('#278 câu "tổng hợp công việc" phải khớp nhóm dữ liệu nghiệp vụ', () => {
  const cau = [
    'Tổng hợp công việc của nhà xe hôm nay',
    'Hôm nay nhà xe có việc gì cần làm?',
    'Những việc cần xử lý trong tuần này là gì?',
    'Tình hình hoạt động của nhà xe tháng này thế nào?',
    'Báo cáo tổng quan cho tôi',
    'Việc gì đang chờ xử lý?',
  ];
  for (const m of cau) {
    const found = detectAiResources(m);
    assertEquals(found.length > 0, true, `Không nhận diện được nhóm dữ liệu cho câu: "${m}"`);
  }
  // Câu tổng hợp công việc phải bao trùm các nhóm vận hành chính, không chỉ một nhóm
  const tongHop = detectAiResources('Tổng hợp công việc của nhà xe hôm nay');
  for (const nhom of ['trips', 'repairs', 'fuel'] as const) {
    assertEquals(tongHop.includes(nhom), true, `Câu tổng hợp công việc thiếu nhóm ${nhom}`);
  }
});

Deno.test('#278 câu hỏi ngoài nghiệp vụ vẫn KHÔNG bị coi là hỏi dữ liệu', () => {
  // Tránh hồi quy: không được biến mọi câu thành truy vấn dữ liệu
  for (const m of ['Hướng dẫn tôi cách đổi mật khẩu', 'Cách in phiếu K80?', 'Xin chào']) {
    assertEquals(detectAiResources(m), [], `Không được nhận diện nhầm: "${m}"`);
  }
  // Câu có từ khoá nghiệp vụ vẫn phải giữ nguyên kết quả cũ (expected copy từ hành vi trước khi sửa)
  assertEquals(detectAiResources('Doanh thu tháng này bao nhiêu?'), ['revenue']);
  assertEquals(detectAiResources('Hôm nay có bao nhiêu chuyến?'), ['trips']);
  assertEquals(detectAiResources('Xe nào sắp đến hạn bảo dưỡng?'), ['repairs', 'vehicles']);
});

Deno.test('#278 câu tổng hợp công việc chỉ chạy khi có đủ quyền của TỪNG nhóm', async () => {
  const goiY: string[] = [];
  // db giả: ghi lại nhóm dữ liệu nào bị truy vấn (không truy vấn thật)
  const db = {
    from(table: string) {
      goiY.push(table);
      const chain = {
        select: () => chain, gte: () => chain, lte: () => chain, order: () => chain, limit: () => chain,
        in: () => chain, then: (resolve: (v: unknown) => void) => resolve({ data: [], error: null, count: 0 }),
      };
      return chain;
    },
  } as unknown as SupabaseClient;

  // Chỉ có quyền xe + nhân sự: các nhóm khác (chuyến/sửa chữa/nhiên liệu) KHÔNG được truy vấn
  const coQuyen = await loadAiBusinessContext(db, 'Tổng hợp công việc của nhà xe', ['vehicle.view', 'staff.view']);
  assertStringIncludes(coQuyen, 'không có quyền toàn nhà xe', 'Phải nói rõ nhóm chưa được cấp quyền');

  // Không có quyền nào: KHÔNG truy vấn bảng nào (cách ly dữ liệu, không lộ số liệu)
  goiY.length = 0;
  const khongQuyen = await loadAiBusinessContext(db, 'Tổng hợp công việc của nhà xe', []);
  assertEquals(goiY, [], 'Không có quyền mà vẫn truy vấn dữ liệu');
  assertStringIncludes(khongQuyen, 'không có quyền toàn nhà xe');
});

Deno.test('#278 phân quyền theo nhóm không bị nới rộng khi thêm câu tổng hợp', () => {
  // Quyền chi nhánh/phòng vé (không phải tenant) không được coi là quyền xem toàn nhà xe
  assertEquals(hasAiResourcePermissions('Tổng hợp công việc của nhà xe', []), false);
  assertEquals(hasAiResourcePermissions('Tổng hợp công việc của nhà xe', ['trip.view', 'fuel.view']), false);
  assertEquals(hasAiResourcePermissions('Tổng hợp công việc của nhà xe',
    ['trip.view', 'vehicle.view', 'staff.view', 'repair.view', 'fuel.view', 'report.view']), true);
});
