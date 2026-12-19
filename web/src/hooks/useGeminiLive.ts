// Lõi kết nối Gemini Live cho Trợ lý AI Đa phương thức:
// - WebSocket BidiGenerateContentConstrained bằng ephemeral token (Edge Function sinh, cấu hình phiên khóa trong token).
// - Micro 16kHz PCM (echoCancellation/noiseSuppression/autoGainControl) + phát phản hồi 24kHz PCM.
// - Barge-in: người dùng cất tiếng là dừng phát ngay tại máy (dò năng lượng mic) + xử lý tín hiệu "interrupted" của máy chủ.
// - Tự kết nối lại khi mạng chập chờn / máy chủ báo goAway (xin token mới, tiêm lại tóm tắt mạch hội thoại).
// - Gọi công cụ nghiệp vụ qua utils/aiTransportTools (chỉ đọc chạy ngay; thao tác ghi dữ liệu chờ người dùng Xác nhận).
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  closeMicCtx, getMicCtx, getPlayCtx, parseAudioRate, primeLiveAudio, resamplePcm16,
} from '../lib/liveAudio';
import { decodeWsFrame } from '../lib/wsFrame';
import {
  isConfirmTool,
  prepareAction,
  runConfirmedAction,
  runReadOnlyTool,
  saveAiLiveSession,
  type AiActionLogEntry,
  type AiActionSummary,
  type AiToolCall,
  type AiTranscriptLine,
} from '../utils/aiTransportTools';

// Phải khớp supabase/functions/_shared/ai_live.ts (đường dẫn WebSocket phiên có ràng buộc token).
const LIVE_WS_PATH = '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
const INPUT_RATE = 16000;
const PLAY_RATE = 24000;
const SEND_INTERVAL_MS = 120;        // gom mic thành gói ~120ms
const KEEPALIVE_MS = 20_000;         // giữ phiên khi tắt mic (gửi im lặng)
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000];
const BARGE_IN_RMS = 0.06;           // ngưỡng năng lượng mic coi như người dùng cất tiếng — chỉ tiếng RÕ mới cắt lời AI
const BARGE_IN_SUSTAIN_MS = 250;     // phải duy trì trên ngưỡng liên tục250ms mới cắt — chớp nhiễu không cắt nữa
const VOICE_GATE_RMS = 0.02;         // lọc nhiễu: dưới ngưỡng này thay bằng số0 (im lặng kỹ thuật) trước khi gửi lên
const VOICE_GATE_HANG_MS = 400;      // giữ gửi thêm400ms sau tiếng nói cuối để không cắt cụm từ

export type LiveStatus = 'off' | 'connecting' | 'listening' | 'observing' | 'working' | 'speaking';

export interface LivePendingAction {
  call: AiToolCall;
  summary: AiActionSummary;
  /** Tham số đã chuẩn bị sẵn lúc hiện thẻ — xác nhận thì chạy đúng tham số này. */
  runArgs: Record<string, unknown>;
}

export interface GeminiLiveApi {
  status: LiveStatus;
  muted: boolean;
  transcript: AiTranscriptLine[];
  pendingAction: LivePendingAction | null;
  error: string | null;
  /** Trình duyệt đang chặn phát âm thanh (context 'suspended'): cần người dùng chạm để bật tiếng. */
  audioBlocked: boolean;
  start: () => Promise<void>;
  end: () => Promise<void>;
  toggleMute: () => void;
  sendVideoFrame: (jpegBase64: string) => void;
  notifyScreen: (screen: string) => void;
  confirmPending: () => Promise<void>;
  cancelPending: () => void;
  clearError: () => void;
  /** Người dùng bấm "Chạm để bật tiếng" (bản thân nút bấm = gesture hợp lệ để resume). */
  unblockAudio: () => void;
}

interface SetupPayload { token: string; model: string; setup: Record<string, unknown>; expiresAt: string }

// ---------- Bộ mã hóa âm thanh ----------

export function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Lấy mẫu tuyến tính từ tần số của AudioContext về 16kHz PCM16. */
export class Resampler16k {
  private readonly step: number;
  private buf: number[] = [];
  private pos = 0;
  constructor(inputRate: number) {
    this.step = inputRate / INPUT_RATE;
  }
  push(input: Float32Array): Int16Array {
    for (let i = 0; i < input.length; i++) this.buf.push(input[i]);
    const out: number[] = [];
    while (this.pos + 1 < this.buf.length) {
      const i = Math.floor(this.pos);
      const frac = this.pos - i;
      const v = this.buf[i] + (this.buf[i + 1] - this.buf[i]) * frac;
      out.push(Math.max(-1, Math.min(1, v)) * 0x7fff);
      this.pos += this.step;
    }
    const drop = Math.floor(this.pos);
    if (drop > 0) { this.buf.splice(0, drop); this.pos -= drop; }
    return Int16Array.from(out.map((x) => x | 0));
  }
}

// Worklet micro nạp từ tệp cùng origin (CSP 'self' cho phép; blob: URL bị CSP chặt chặn).
const WORKLET_URL = '/worklets/pcm-capture.js';

// ---------- Hook ----------

export function useGeminiLive(opts: { screenLabel: string; day: string; tenantId: string }): GeminiLiveApi {
  const [status, setStatusRaw] = useState<LiveStatus>('off');
  const [muted, setMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [transcript, setTranscript] = useState<AiTranscriptLine[]>([]);
  const [pendingAction, setPendingAction] = useState<LivePendingAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const setupRef = useRef<SetupPayload | null>(null);
  const userEndedRef = useRef(false);
  const readyRef = useRef(false);
  const attemptRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const keepaliveRef = useRef<number | null>(null);
  const mutedRef = useRef(false);
  const audioBlockedRef = useRef(false);
  const statusRef = useRef<LiveStatus>('off');
  const optsRef = useRef(opts);
  optsRef.current = opts;

  // Mic
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const resamplerRef = useRef<Resampler16k | null>(null);
  const micBufRef = useRef<number[]>([]);
  const micRmsRef = useRef(0);
  const lastVoiceAtRef = useRef(0);   // mốc lần cuối mic thấy tiếng đủ rõ (noise gate)
  const bargeAtRef = useRef(0);       // mốc tiếng đủ rõ liên tục để quyết định cắt lời AI

  // Phát lời AI
  const playCtxRef = useRef<AudioContext | null>(null);
  const playSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const playNextRef = useRef(0);
  const generatingRef = useRef(false);
  const playingRef = useRef(0);
  const turnDoneRef = useRef(true);

  // Transcript đang mở (chưa chốt)
  const openLineRef = useRef<{ role: 'user' | 'model'; index: number } | null>(null);
  const actionsLogRef = useRef<AiActionLogEntry[]>([]);
  const startedAtRef = useRef<Date>(new Date());
  const pendingActionRef = useRef<LivePendingAction | null>(null);
  const transcriptRef = useRef<AiTranscriptLine[]>([]);
  const greetedRef = useRef(false);
  const resumingRef = useRef(false);
  pendingActionRef.current = pendingAction;
  transcriptRef.current = transcript;

  const setStatus = useCallback((s: LiveStatus) => { statusRef.current = s; setStatusRaw(s); }, []);

  // Trạng thái nền của hook (component ghép với vision để ra 5 trạng thái hiển thị).
  const settleStatus = useCallback(() => {
    if (statusRef.current === 'off' || statusRef.current === 'connecting') return;
    if (generatingRef.current || playingRef.current > 0) return setStatus('speaking');
    setStatus('listening');
  }, [setStatus]);

  // ---------- Ghi transcript ----------

  const pushTranscription = useCallback((role: 'user' | 'model', text: string, finished: boolean) => {
    setTranscript((list) => {
      const next = [...list];
      const open = openLineRef.current;
      if (open && open.role === role) {
        next[open.index] = { ...next[open.index], text: next[open.index].text + text, final: finished };
        if (finished) openLineRef.current = null;
      } else {
        next.push({ role, text, final: finished });
        if (!finished) openLineRef.current = { role, index: next.length - 1 };
      }
      return next.slice(-300);
    });
  }, []);

  const closeOpenLines = useCallback(() => {
    setTranscript((list) => {
      const open = openLineRef.current;
      openLineRef.current = null;
      if (!open) return list;
      const next = [...list];
      next[open.index] = { ...next[open.index], final: true };
      return next;
    });
  }, []);

  // ---------- Phát âm thanh 24kHz ----------

  const clearPlayback = useCallback(() => {
    for (const s of playSourcesRef.current) { try { s.stop(); } catch { /* đã dừng */ } }
    playSourcesRef.current.clear();
    playingRef.current = 0;
    playNextRef.current = 0;
    generatingRef.current = false;
  }, []);

  const enqueueAudio = useCallback((b64: string, mime?: string) => {
    let ctx = playCtxRef.current;
    if (!ctx || ctx.state === 'closed') {
      ctx = getPlayCtx();
      playCtxRef.current = ctx;
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    // Trình duyệt còn treo 'suspended' (bỏ lỡ cửa gesture) → báo rõ để người dùng chạm bật tiếng,
    // KHÔNG im lặng nuốt mất tiếng AI. Lịch phát giữ nguyên theo ctx.currentTime (đứng yên khi
    // suspended) nên khi được resume, các gói đã xếp sẽ phát bù đúng thứ tự.
    if (ctx.state !== 'running') { audioBlockedRef.current = true; setAudioBlocked(true); }
    else if (audioBlockedRef.current) { audioBlockedRef.current = false; setAudioBlocked(false); }
    const raw = b64ToBytes(b64);
    // Model có thể trả audio/pcm với rate khác 24kHz — quy đổi trước khi phát, tránh méo
    // cao độ (giọng nữ nghe thành giọng nam và ngược lại).
    const bytes = resamplePcm16(raw, parseAudioRate(mime), PLAY_RATE);
    const n = Math.floor(bytes.length / 2);
    if (!n) return;
    const f32 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let v = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
      if (v & 0x8000) v -= 0x10000;
      f32[i] = v / 32768;
    }
    const buf = ctx.createBuffer(1, n, PLAY_RATE);
    buf.getChannelData(0).set(f32);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime + 0.02, playNextRef.current || 0);
    src.start(startAt);
    playNextRef.current = startAt + buf.duration;
    playingRef.current += 1;
    playSourcesRef.current.add(src);
    src.onended = () => {
      playSourcesRef.current.delete(src);
      playingRef.current = Math.max(0, playingRef.current - 1);
      if (playingRef.current === 0 && turnDoneRef.current && !generatingRef.current) settleStatus();
    };
    if (statusRef.current === 'listening' || statusRef.current === 'observing') setStatus('speaking');
  }, [setStatus, settleStatus]);

  // ---------- Gửi xuống WebSocket ----------

  const send = useCallback((msg: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && readyRef.current) ws.send(JSON.stringify(msg));
  }, []);

  const sendToolResponse = useCallback((id: string, name: string, output: Record<string, unknown>) => {
    send({ toolResponse: { functionResponses: [{ id, name, response: { output } }] } });
  }, [send]);

  // ---------- Công cụ ----------

  const runTool = useCallback(async (call: AiToolCall) => {
    if (isConfirmTool(call.name)) {
      const prep = await prepareAction(call);
      if ('error' in prep) {
        sendToolResponse(call.id, call.name, { loi: prep.error });
        return;
      }
      setPendingAction({ call, summary: prep.summary, runArgs: prep.runArgs });
      return;
    }
    setStatus('working');
    const out = await runReadOnlyTool(call);
    sendToolResponse(call.id, call.name, out);
    settleStatus();
  }, [sendToolResponse, setStatus, settleStatus]);

  const confirmPending = useCallback(async () => {
    const pending = pendingActionRef.current;
    if (!pending) return;
    setPendingAction(null);
    setStatus('working');
    // Dùng đúng runArgs đã chuẩn bị lúc hiện thẻ Xác nhận (không chuẩn bị lại — tránh "xác nhận A, lưu B").
    const out = await runConfirmedAction(pending.call, pending.runArgs);
    actionsLogRef.current.push({
      tool: pending.call.name,
      status: String(out.trang_thai ?? '') === 'da_luu' ? 'confirmed' : 'failed',
      detail: String(out.noi_dung ?? ''),
      at: new Date().toISOString(),
    });
    sendToolResponse(pending.call.id, pending.call.name, out);
    settleStatus();
  }, [sendToolResponse, setStatus, settleStatus]);

  const cancelPending = useCallback(() => {
    const pending = pendingActionRef.current;
    if (!pending) return;
    setPendingAction(null);
    actionsLogRef.current.push({ tool: pending.call.name, status: 'cancelled', detail: 'Người dùng bấm Hủy', at: new Date().toISOString() });
    sendToolResponse(pending.call.id, pending.call.name, { trang_thai: 'huy', noi_dung: 'Người dùng đã hủy thao tác, chưa thay đổi gì' });
    settleStatus();
  }, [sendToolResponse, settleStatus]);

  // ---------- Mic pipeline ----------

  const flushMic = useCallback(() => {
    const buf = micBufRef.current;
    if (!buf.length) return;
    micBufRef.current = [];
    const bytes = new Uint8Array(buf.length * 2);
    for (let i = 0; i < buf.length; i++) {
      const v = Math.max(-1, Math.min(1, buf[i]));
      const s = (v * 0x7fff) | 0;
      bytes[i * 2] = s & 0xff;
      bytes[i * 2 + 1] = (s >> 8) & 0xff;
    }
    send({ realtimeInput: { audio: { data: bytesToB64(bytes), mimeType: `audio/pcm;rate=${INPUT_RATE}` } } });
  }, [send]);

  const startMic = useCallback(async () => {
    if (micStreamRef.current) return true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      micStreamRef.current = stream;
      const ctx = getMicCtx();
      micCtxRef.current = ctx;
      if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
      await ctx.audioWorklet.addModule(WORKLET_URL);
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, 'tms-pcm-capture');
      workletRef.current = node;
      resamplerRef.current = new Resampler16k(ctx.sampleRate);
      let sinceSend = 0;
      node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        const chunk = ev.data;
        if (!chunk?.length) return;
        let sum = 0;
        for (let i = 0; i < chunk.length; i++) sum += chunk[i] * chunk[i];
        const rms = Math.sqrt(sum / chunk.length);
        micRmsRef.current = rms;
        const now = performance.now();
        // Barge-in cục bộ: chỉ cắt lời AI khi tiếng RÕ và DUY TRÌ liên tục BARGE_IN_SUSTAIN_MS —
        // tiếng ồn chớp (ti vi, va đập) không còn cắt giữa câu nữa.
        if (!mutedRef.current && (generatingRef.current || playingRef.current > 0)) {
          if (rms > BARGE_IN_RMS) {
            if (bargeAtRef.current === 0) bargeAtRef.current = now;
            else if (now - bargeAtRef.current >= BARGE_IN_SUSTAIN_MS) {
              bargeAtRef.current = 0;
              clearPlayback();
              closeOpenLines();
              settleStatus();
            }
          } else bargeAtRef.current = 0;
        } else bargeAtRef.current = 0;
        if (mutedRef.current) return;
        // Lọc nhiễu (noise gate): âm nhỏ hơn VOICE_GATE_RMS bị thay bằng SỐ0 (im lặng kỹ thuật)
        // nhưng vẫn bơm đều vào luồng — máy chủ chỉ "nghe" tiếng nói thật, hết tự thoại với nhiễu
        // (nguyên nhân "mở lên tự hỏi tự trả lời" khi môi trường ồn).
        if (rms >= VOICE_GATE_RMS) lastVoiceAtRef.current = now;
        const voiced = now - lastVoiceAtRef.current <= VOICE_GATE_HANG_MS;
        const pcm16 = resamplerRef.current!.push(chunk);
        for (let i = 0; i < pcm16.length; i++) micBufRef.current.push(voiced ? pcm16[i] / 32768 : 0);
        sinceSend += chunk.length / ctx.sampleRate;
        if (sinceSend >= SEND_INTERVAL_MS / 1000) { sinceSend = 0; flushMic(); }
      };
      source.connect(node);
      return true;
    } catch {
      setError('Không mở được micro (kiểm tra quyền truy cập micro của trình duyệt).');
      return false;
    }
  }, [clearPlayback, closeOpenLines, flushMic, settleStatus]);

  const stopMic = useCallback(() => {
    workletRef.current?.port.close();
    workletRef.current?.disconnect();
    workletRef.current = null;
    for (const t of micStreamRef.current?.getTracks() ?? []) t.stop();
    micStreamRef.current = null;
    closeMicCtx();
    micCtxRef.current = null;
    micBufRef.current = [];
  }, []);

  // ---------- Kết nối / kết nối lại ----------

  const fetchToken = useCallback(async (): Promise<SetupPayload> => {
    const { data, error: fnErr } = await supabase.functions.invoke('gemini-live-token', {
      body: { screen: optsRef.current.screenLabel, day: optsRef.current.day },
    });
    if (fnErr) {
      let msg = 'Không mở được phiên Trợ lý giọng nói';
      if (typeof fnErr === 'object' && fnErr !== null && 'context' in fnErr) {
        const payload = await (fnErr as { context: Response }).context.json().catch(() => null) as { error?: string } | null;
        msg = payload?.error ?? msg;
      }
      throw new Error(msg);
    }
    return data as SetupPayload;
  }, []);

  const handleServerMessage = useCallback((raw: string) => {
    let msg: Record<string, unknown>;
    try { msg = JSON.parse(raw) as Record<string, unknown>; } catch { return; }

    // Máy chủ báo lỗi (model/khóa/hạn mức): hiện đúng thông báo rồi DỪNG — retry cũng chỉ thất bại.
    if (msg.error) {
      const e = msg.error as { message?: string; status?: string };
      readyRef.current = false;
      userEndedRef.current = true;
      setError(`Gemini từ chối phiên: ${e.message ?? e.status ?? 'không rõ lỗi'}. Nếu lỗi liên quan model/hạn mức, kiểm tra khóa Gemini của nhà xe dùng được Gemini Live (gemini-3.8-live) tại Google AI Studio.`);
      try { wsRef.current?.close(1000); } catch { /* đã đóng */ }
      stopMic();
      setStatus('off');
      return;
    }
    const sc = msg.serverContent as Record<string, unknown> | undefined;

    if (msg.setupComplete) {
      readyRef.current = true;
      attemptRef.current = 0;
      settleStatus();
      // Gợi lời chào đầu phiên (system instruction quy định chỉ chào 1 câu); nối lại thì không chào lại.
      if (!greetedRef.current) {
        greetedRef.current = true;
        send({
          clientContent: {
            turns: [{ role: 'user', parts: [{ text: '[Phiên mới]' }] }],
            turnComplete: true,
          },
        });
      }
      return;
    }

    if (sc) {
      if (sc.interrupted === true) {
        clearPlayback();
        closeOpenLines();
        turnDoneRef.current = true;
        settleStatus();
      }
      const modelTurn = sc.modelTurn as { parts?: { inlineData?: { data?: string; mimeType?: string }; text?: string }[] } | undefined;
      if (modelTurn?.parts) {
        for (const p of modelTurn.parts) {
          if (p.inlineData?.data) {
            generatingRef.current = true;
            turnDoneRef.current = false;
            enqueueAudio(p.inlineData.data, p.inlineData.mimeType);
          }
          if (p.text) pushTranscription('model', p.text, false);
        }
      }
      if (sc.generationComplete === true) generatingRef.current = false;
      if (sc.turnComplete === true) {
        turnDoneRef.current = true;
        generatingRef.current = false;
        closeOpenLines();
        settleStatus();
      }
      const it = (sc.inputTranscription ?? sc.interimInputTranscription) as { text?: string; finished?: boolean } | undefined;
      if (it?.text) pushTranscription('user', it.text, it.finished === true);
      const ot = sc.outputTranscription as { text?: string; finished?: boolean } | undefined;
      if (ot?.text) pushTranscription('model', ot.text, ot.finished === true);
      return;
    }

    const tc = msg.toolCall as { functionCalls?: AiToolCall[] } | undefined;
    if (tc?.functionCalls?.length) {
      for (const call of tc.functionCalls) void runTool({ id: call.id, name: call.name, args: call.args ?? {} });
      return;
    }
    const cancel = msg.toolCallCancellation as { ids?: string[] } | undefined;
    if (cancel?.ids?.length) {
      const pending = pendingActionRef.current;
      if (pending && cancel.ids.includes(pending.call.id)) {
        setPendingAction(null);
        actionsLogRef.current.push({ tool: pending.call.name, status: 'cancelled', detail: 'Phiên hủy yêu cầu', at: new Date().toISOString() });
      }
      return;
    }
    const goAway = msg.goAway as { timeLeft?: string } | undefined;
    if (goAway) {
      // Máy chủ báo sắp đóng: kết nối lại sớm để không rơi phiên giữa chừng.
      if (reconnectTimerRef.current === null && !userEndedRef.current) {
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          const ws = wsRef.current;
          readyRef.current = false;
          ws?.close();
        }, 5000);
      }
    }
  }, [clearPlayback, closeOpenLines, enqueueAudio, pushTranscription, runTool, send, settleStatus, setStatus, stopMic]);

  const connect = useCallback(async () => {
    if (userEndedRef.current) return;
    setStatus('connecting');
    readyRef.current = false;
    try {
      // Mỗi kết nối WebSocket là một SESSION MỚI (token uses:1); không dùng được sessionResumption
      // vì setup khóa toàn bộ trong token → luôn xin token mới, kể cả khi tự nối lại.
      const t = await fetchToken();
      setupRef.current = t;
      const ws = new WebSocket(`wss://generativelanguage.googleapis.com${LIVE_WS_PATH}?access_token=${encodeURIComponent(t.token)}`);
      // Gemini gửi frame JSON dạng binary: nhận ArrayBuffer (đồng bộ) để giữ nguyên thứ tự tin.
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ setup: setupRef.current!.setup }));
      };
      // Chuỗi tuần tự: mỗi khung giải xong mới tới khung kế (setupComplete phải xử lý
      // trước serverContent dù khung sau về sớm hơn dạng async).
      let inbound: Promise<void> = Promise.resolve();
      ws.onmessage = (ev) => {
        inbound = inbound.then(async () => {
          const raw = await decodeWsFrame(ev.data);
          if (raw !== null) handleServerMessage(raw);
        });
      };
      ws.onerror = () => { /* onclose sẽ lo kết nối lại */ };
      ws.onclose = (ev) => {
        readyRef.current = false;
        if (userEndedRef.current) return;
        // Lỗi cấu hình / bị từ chối: nối lại cũng vô ích — báo rõ nguyên nhân rồi dừng hẳn.
        if (ev.code === 1007 || ev.code === 1008) {
          userEndedRef.current = true;
          setError('Phiên Trợ lý bị từ chối (cấu hình model/khóa không hợp lệ). Khóa Gemini của nhà xe cần dùng được Gemini Live (gemini-3.8-live) — kiểm tra gói/hạn mức tại Google AI Studio rồi mở lại trợ lý.');
          stopMic();
          setStatus('off');
          return;
        }
        if (ev.code === 1011) {
          userEndedRef.current = true;
          setError('Dịch vụ Gemini đang quá tải hoặc nhà xe đã hết hạn mức API. Vui lòng thử lại sau ít phút.');
          stopMic();
          setStatus('off');
          return;
        }
        resumingRef.current = true;
        setStatus('connecting');
        const delay = RECONNECT_DELAYS_MS[Math.min(attemptRef.current, RECONNECT_DELAYS_MS.length - 1)];
        attemptRef.current += 1;
        // Báo rõ cho người dùng thay vì im lặng treo ở "Đang kết nối".
        if (attemptRef.current >= 3) setError('Kết nối Trợ lý bị gián đoạn, đang thử lại…');
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          void connect();
        }, delay);
      };
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('off');
      userEndedRef.current = true;
      stopMic();
    }
  }, [fetchToken, handleServerMessage, setStatus, stopMic]);

  // Sau khi nối lại: tiêm tóm tắt mạch hội thoại (token khóa nguyên setup nên không giữ được handle phiên cũ).
  useEffect(() => {
    if ((status !== 'listening' && status !== 'observing') || !resumingRef.current) return;
    resumingRef.current = false;
    const last = transcriptRef.current.slice(-6).map((t) => `${t.role === 'user' ? 'Khách' : 'Trợ lý'}: ${t.text}`).join(' / ');
    if (last) send({ clientContent: { turns: [{ role: 'user', parts: [{ text: `[Ngữ cảnh nối lại] ${last}` }] }], turnComplete: false } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  // ---------- Vòng đời phiên ----------

  const start = useCallback(async () => {
    userEndedRef.current = false;
    greetedRef.current = false;
    resumingRef.current = false;
    startedAtRef.current = new Date();
    actionsLogRef.current = [];
    setTranscript([]);
    openLineRef.current = null;
    setError(null);
    clearPlayback();
    // Tạo/cấp phép AudioContext NGAY TRONG thao tác chạm (primeLiveAudio được gọi từ
    // handler bấm chạm trước khi mở phiên); nếu lỡ tạo ngoài gesture thì lưới tự resume
    // trong armAutoResume sẽ cứu khi người dùng chạm bất kỳ.
    primeLiveAudio();
    playCtxRef.current = getPlayCtx();
    micCtxRef.current = getMicCtx();
    const ok = await startMic();
    if (!ok) { setStatus('off'); return; }
    await connect();
  }, [clearPlayback, connect, setStatus, startMic]);

  const end = useCallback(async () => {
    userEndedRef.current = true;
    if (reconnectTimerRef.current !== null) { window.clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
    if (keepaliveRef.current !== null) { window.clearInterval(keepaliveRef.current); keepaliveRef.current = null; }
    readyRef.current = false;
    try { wsRef.current?.close(1000); } catch { /* đã đóng */ }
    wsRef.current = null;
    clearPlayback();
    stopMic();
    setStatus('off');
    // Ghi lịch sử phiên (best-effort; lỗi không làm phiền người dùng).
    try {
      const lines = transcriptRef.current;
      const summary = actionsLogRef.current.length
        ? actionsLogRef.current.map((a) => `${a.tool}: ${a.status} — ${a.detail}`).join('\n').slice(0, 4000)
        : lines.slice(-6).map((t) => `${t.role === 'user' ? 'Khách' : 'Trợ lý'}: ${t.text}`).join(' / ').slice(0, 4000);
      await saveAiLiveSession({
        tenantId: optsRef.current.tenantId,
        startedAt: startedAtRef.current,
        screenStart: optsRef.current.screenLabel,
        summary,
        transcript: lines,
        actions: actionsLogRef.current,
      });
    } catch { /* bỏ qua lỗi lưu lịch sử */ }
  }, [clearPlayback, setStatus, stopMic]);

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      const next = !m;
      mutedRef.current = next;
      if (next) micBufRef.current = [];
      return next;
    });
  }, []);

  const sendVideoFrame = useCallback((jpegBase64: string) => {
    send({ realtimeInput: { video: { data: jpegBase64, mimeType: 'image/jpeg' } } });
  }, [send]);

  const notifyScreen = useCallback((screen: string) => {
    send({ clientContent: { turns: [{ role: 'user', parts: [{ text: `[Ngữ cảnh] Người dùng đang ở màn hình: ${screen}` }] }], turnComplete: false } });
  }, [send]);

  const clearError = useCallback(() => setError(null), []);

  // Người dùng bấm "Chạm để bật tiếng": bản thân cú bấm là gesture hợp lệ — resume context ngay.
  const unblockAudio = useCallback(() => {
    primeLiveAudio();
    audioBlockedRef.current = false;
    setAudioBlocked(false);
  }, []);

  // Keepalive: khi tắt mic mà phiên vẫn mở, bơm im lặng để máy chủ không đóng phiên (120s không hoạt động).
  useEffect(() => {
    if (status === 'off') return;
    keepaliveRef.current = window.setInterval(() => {
      if (!mutedRef.current || !readyRef.current) return;
      const samples = Math.round(INPUT_RATE * 0.2);
      const bytes = new Uint8Array(samples * 2); // toàn số 0 = im lặng PCM16
      send({ realtimeInput: { audio: { data: bytesToB64(bytes), mimeType: `audio/pcm;rate=${INPUT_RATE}` } } });
    }, KEEPALIVE_MS);
    return () => { if (keepaliveRef.current !== null) { window.clearInterval(keepaliveRef.current); keepaliveRef.current = null; } };
  }, [status, send]);

  // Dọn dẹp khi unmount.
  useEffect(() => () => {
    userEndedRef.current = true;
    try { wsRef.current?.close(1000); } catch { /* đã đóng */ }
    clearPlayback();
    stopMic();
    if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
    if (keepaliveRef.current !== null) window.clearInterval(keepaliveRef.current);
  }, [clearPlayback, stopMic]);

  return {
    status, muted, transcript, pendingAction, error, audioBlocked,
    start, end, toggleMute, sendVideoFrame, notifyScreen, confirmPending, cancelPending, clearError, unblockAudio,
  };
}
