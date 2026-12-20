// Quản lý thị giác trực tiếp cho Trợ lý AI: camera (getUserMedia, lật trước/sau) và
// chia sẻ màn hình (getDisplayMedia). Trích khung hình JPEG/WebP ~1 FPS để tiết kiệm băng thông,
// trả về base64 cho useGeminiLive gửi qua realtimeInput. Tự dọn luồng media khi kết thúc.
import { useCallback, useEffect, useRef, useState } from 'react';
import { screenCaptureErrorMessage } from '../lib/screenCapture';

export type VisionMode = 'off' | 'screen' | 'camera';
export type CameraFacing = 'user' | 'environment';

const FRAME_INTERVAL_MS = 1000;   // ~1 FPS
const FRAME_MAX_WIDTH = 768;      // đủ đọc biển số / chứng từ, nhẹ băng thông

export interface MediaVision {
  mode: VisionMode;
  facing: CameraFacing;
  error: string | null;
  /** Phần tử video ẩn để nhúng stream (khung xem trước nhỏ có thể dùng chung). */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Optional promise must be created synchronously by the originating click handler. */
  startScreen: (request?: Promise<MediaStream>) => Promise<boolean>;
  startCamera: () => Promise<boolean>;
  flipCamera: () => Promise<void>;
  stop: () => void;
}

export function useMediaVision(onFrame: (jpegBase64: string) => void): MediaVision {
  const [mode, setMode] = useState<VisionMode>('off');
  const [facing, setFacing] = useState<CameraFacing>('environment');
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const frameRef = useRef(onFrame);
  const facingRef = useRef<CameraFacing>(facing);
  const mountedRef = useRef(true);
  frameRef.current = onFrame;
  facingRef.current = facing;

  const teardown = useCallback(() => {
    if (timerRef.current !== null) { window.clearInterval(timerRef.current); timerRef.current = null; }
    for (const t of streamRef.current?.getTracks() ?? []) t.stop();
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const beginCapture = useCallback((stream: MediaStream, next: VisionMode) => {
    teardown();
    streamRef.current = stream;
    const video = videoRef.current;
    if (video) {
      video.srcObject = stream;
      video.muted = true;
      void video.play().catch(() => undefined);
    }
    const canvas = document.createElement('canvas');
    timerRef.current = window.setInterval(() => {
      const v = videoRef.current;
      if (!v) return;
      // Tự gắn lại stream nếu <video> vừa được mount sau khi bắt đầu (React render bất đồng bộ):
      // nếu không, srcObject không bao giờ được gán và camera/màn hình gửi khung rỗng.
      if (v.srcObject !== streamRef.current && streamRef.current) {
        v.srcObject = streamRef.current;
        v.muted = true;
        void v.play().catch(() => undefined);
      }
      if (v.readyState < 2 || v.videoWidth === 0) return;
      const scale = Math.min(1, FRAME_MAX_WIDTH / v.videoWidth);
      canvas.width = Math.round(v.videoWidth * scale);
      canvas.height = Math.round(v.videoHeight * scale);
      canvas.getContext('2d')?.drawImage(v, 0, 0, canvas.width, canvas.height);
      frameRef.current(canvas.toDataURL('image/jpeg', 0.65).replace(/^data:image\/jpeg;base64,/, ''));
    }, FRAME_INTERVAL_MS);
    setMode(next);
    setError(null);
  }, [teardown]);

  const startScreen = useCallback(async (request?: Promise<MediaStream>) => {
    try {
      // For the embedded entry path, the request is initiated in AiChatDock's click handler
      // before lazy loading / connecting Live. Calling getDisplayMedia here would lose the
      // browser's transient user activation and be rejected by Chromium.
      const stream = await (request ?? navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 1 } },
        audio: false,
      }));
      if (!mountedRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return false;
      }
      const videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack) {
        for (const track of stream.getTracks()) track.stop();
        throw new DOMException('No video track selected', 'NotFoundError');
      }
      videoTrack.addEventListener('ended', () => { teardown(); setMode('off'); });
      beginCapture(stream, 'screen');
      return true;
    } catch (cause) {
      if (mountedRef.current) setError(screenCaptureErrorMessage(cause));
      return false;
    }
  }, [beginCapture, teardown]);

  const startCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facingRef.current, width: { ideal: 640 } },
        audio: false,
      });
      beginCapture(stream, 'camera');
      return true;
    } catch {
      setError('Không mở được camera (kiểm tra quyền truy cập camera của trình duyệt).');
      return false;
    }
  }, [beginCapture]);

  const flipCamera = useCallback(async () => {
    const next: CameraFacing = facingRef.current === 'user' ? 'environment' : 'user';
    setFacing(next);
    facingRef.current = next;
    if (streamRef.current && mode === 'camera') await startCamera();
  }, [mode, startCamera]);

  const stop = useCallback(() => {
    teardown();
    setMode('off');
    setError(null);
  }, [teardown]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      teardown();
    };
  }, [teardown]);

  return { mode, facing, error, videoRef, startScreen, startCamera, flipCamera, stop };
}
