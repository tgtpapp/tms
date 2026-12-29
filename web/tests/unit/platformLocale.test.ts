import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPlatformError,
  platformActionLabel,
  platformCapabilityLabel,
  platformDateTimeInput,
  platformDateTimeToIso,
  platformPlanLabel,
  platformScopeLabel,
  platformStatusLabel,
  platformTypeLabel,
} from '../../src/lib/platformLocale.ts';

test('dịch trạng thái kỹ thuật thường gặp sang tiếng Việt', () => {
  assert.equal(platformStatusLabel('queued'), 'Đang chờ');
  assert.equal(platformStatusLabel('in_progress'), 'Đang thực hiện');
  assert.equal(platformStatusLabel('completed'), 'Hoàn tất');
  assert.equal(platformStatusLabel('unknown'), 'Chưa xác định');
  assert.equal(platformStatusLabel('unmapped_status'), 'Chưa xác định');
});

test('dịch phạm vi, loại tài sản, năng lực và gói dịch vụ', () => {
  assert.equal(platformScopeLabel('platform'), 'Toàn nền tảng');
  assert.equal(platformTypeLabel('edge_function'), 'Hàm xử lý phía máy chủ');
  assert.equal(platformCapabilityLabel('embedding'), 'Mô hình vector nhúng');
  assert.equal(platformPlanLabel('premium'), 'Cao cấp');
});

test('dịch các hành động kiểm toán Super Admin', () => {
  assert.equal(platformActionLabel('create_provider'), 'Thêm nhà cung cấp hạ tầng');
  assert.equal(platformActionLabel('lock_admin'), 'Thu hồi quyền Super Admin');
  assert.equal(platformActionLabel('unmapped_action'), 'Thao tác khác');
});

test('đổi ngày hết hạn gói dịch vụ theo giờ Việt Nam (UTC+7)', () => {
  assert.equal(platformDateTimeInput('2027-01-01T00:00:00Z'), '2027-01-01T07:00');
  assert.equal(platformDateTimeToIso('2027-01-01T07:00'), '2027-01-01T00:00:00.000Z');
  assert.equal(platformDateTimeInput(null), '');
  assert.equal(platformDateTimeToIso(''), null);
  assert.equal(platformDateTimeToIso('không hợp lệ'), null);
});

test('dịch lỗi PostgREST thiếu RPC Self-Healing', () => {
  assert.match(
    formatPlatformError(new Error('Could not find the function public.platform_self_heal_settings_get without parameters in the schema cache')),
    /Chưa tìm thấy hàm đọc cấu hình tự bảo trì/,
  );
});

test('dịch lỗi phân quyền và lỗi kết nối', () => {
  assert.match(formatPlatformError({ code: '42501', message: 'permission denied for table platform_self_heal_settings' }), /không đủ quyền/);
  assert.match(formatPlatformError(new Error('Failed to fetch')), /Không thể kết nối máy chủ/);
});

test('giữ nguyên thông báo tiếng Việt và không lộ thông báo lỗi tiếng Anh chưa phân loại', () => {
  assert.equal(formatPlatformError(new Error('Không tải được danh sách nhà xe')), 'Không tải được danh sách nhà xe');
  assert.equal(formatPlatformError({ code: 'XX000', message: 'internal server error' }), 'Lỗi kỹ thuật (XX000). Vui lòng kiểm tra nhật ký kỹ thuật.');
});
