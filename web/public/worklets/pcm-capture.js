// Worklet micro cho Trợ lý AI Đa phương thức: nhận PCM Float32 từ AudioContext, gửi về luồng chính.
// Nằm trong public/ để nạp bằng URL cùng origin — CSP "script-src 'self'" cho phép,
// KHÔNG dùng blob: URL (trình duyệt chặn worklet blob dưới CSP chặt).
class TmsPcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) this.port.postMessage(new Float32Array(ch));
    return true;
  }
}
registerProcessor('tms-pcm-capture', TmsPcmCapture);
