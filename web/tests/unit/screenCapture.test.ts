import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestScreenCapture, screenCaptureErrorMessage } from '../../src/lib/screenCapture.ts';

test('screen capture request invokes getDisplayMedia immediately with constrained video', async () => {
  let called = false;
  let received: DisplayMediaStreamOptions | undefined;
  const stream = {} as MediaStream;
  const mediaDevices = {
    getDisplayMedia(options: DisplayMediaStreamOptions) {
      called = true;
      received = options;
      return Promise.resolve(stream);
    },
  } as unknown as Pick<MediaDevices, 'getDisplayMedia'>;

  const request = requestScreenCapture(mediaDevices);
  assert.equal(called, true, 'the browser API must be invoked synchronously in the click handler');
  assert.deepEqual(received, { video: { frameRate: { ideal: 1 } }, audio: false });
  assert.equal(await request, stream);
});

test('screen capture reports unsupported mobile/browser capability clearly', async () => {
  await assert.rejects(
    requestScreenCapture(undefined),
    (error: unknown) => error instanceof DOMException && error.name === 'NotSupportedError',
  );
  assert.match(screenCaptureErrorMessage(new DOMException('', 'NotSupportedError')), /không hỗ trợ chia sẻ màn hình/);
});

test('screen capture distinguishes user cancellation from missing capture source', () => {
  assert.match(screenCaptureErrorMessage(new DOMException('', 'NotAllowedError')), /đã hủy hộp thoại/);
  assert.match(screenCaptureErrorMessage(new DOMException('', 'NotFoundError')), /Không tìm thấy màn hình/);
});
