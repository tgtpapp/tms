/** Request display capture synchronously from the user's click handler. Browsers require transient activation. */
export function requestScreenCapture(
  mediaDevices: Pick<MediaDevices, 'getDisplayMedia'> | undefined,
): Promise<MediaStream> {
  if (!mediaDevices || typeof mediaDevices.getDisplayMedia !== 'function') {
    return Promise.reject(new DOMException('Display capture is not supported', 'NotSupportedError'));
  }
  try {
    return mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 1 } }, audio: false });
  } catch (error) {
    return Promise.reject(error);
  }
}

export function screenCaptureErrorMessage(error: unknown): string {
  const name = error && typeof error === 'object' && 'name' in error
    ? String((error as { name?: unknown }).name ?? '')
    : '';
  if (name === 'NotSupportedError' || name === 'TypeError') {
    return 'Trình duyệt hoặc thiết bị này không hỗ trợ chia sẻ màn hình. Hãy dùng Chrome trên máy tính hoặc gửi ảnh chụp màn hình.';
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Chưa cấp quyền chia sẻ màn hình hoặc bạn đã hủy hộp thoại. Chạm lại nút 🖥 và chọn tab/cửa sổ cần chia sẻ.';
  }
  if (name === 'NotFoundError') {
    return 'Không tìm thấy màn hình hoặc cửa sổ có thể chia sẻ.';
  }
  return 'Không mở được chia sẻ màn hình. Hãy thử lại hoặc gửi ảnh chụp màn hình.';
}
