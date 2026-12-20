// Cấu hình phiên Gemini Live cho Trợ lý AI Đa phương thức (biết đọc màn hình, camera, chia sẻ màn hình).
// TỆP NÀY giữ phần khai báo công cụ + system instruction ở MÁY CHỦ (khóa trong ephemeral token):
// trình duyệt không thể tự ý tiêm tool/system prompt khác. Bản song song phía trình duyệt nằm ở
// web/src/utils/aiTransportTools.ts (phần khai báo tool phải khớp hệt nhau — xem bình luận ở đó).

export const LIVE_WS_PATH = '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
export const LIVE_MODEL_DEFAULT = 'gemini-3.8-live';
export const LIVE_VOICE_DEFAULT = 'Aoede';

/** Tên giọng prebuilt hợp lệ (PrebuiltVoiceConfig.voiceName): chữ cái đầu, còn lại chữ/số/_-. */
const LIVE_VOICE_SAFE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/**
 * Lọc giá trị GEMINI_LIVE_VOICE từ env: rỗng / ký tự lạ → dùng giọng mặc định.
 * Không để giá trị rác lọt vào speechConfig — API không nhận ra tên giọng thì có thể
 * tự chọn bừa giọng cho từng phiên (nguyên nhân "lúc nam lúc nữ").
 */
export function normalizeLiveVoice(raw: string | null | undefined): string {
  const v = (raw ?? '').trim();
  return LIVE_VOICE_SAFE.test(v) ? v : LIVE_VOICE_DEFAULT;
}

/** Quyền của người dùng đang mở phiên: quyết định công cụ nào được khai báo. */
export interface LivePermissions {
  /** ai.data.view — được tra cứu dữ liệu nhà xe qua AI */
  data: boolean;
  /** ticket.sell — được giữ chỗ / tạo đơn nháp */
  sell: boolean;
  /** trip.edit — được điều phối xe / tài xế */
  tripEdit: boolean;
}

interface JsonSchema {
  type: 'object';
  properties: Record<string, { type: string; description: string }>;
  required?: string[];
}

export interface LiveFunctionDeclaration {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface LiveToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface LiveActionSummary {
  title: string;
  lines: string[];
}

/** Khai báo công cụ tra cứu (chỉ đọc) — luôn kèm theo quyền dữ liệu. */
function readOnlyDeclarations(): LiveFunctionDeclaration[] {
  return [
    {
      name: 'search_trips',
      description: 'Tìm chuyến xe của nhà xe theo ngày (mặc định hôm nay), tên tuyến hoặc từ khóa. Trả về giờ chạy 24h, tuyến, biển số, trạng thái.',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Ngày chạy dạng YYYY-MM-DD; để trống = hôm nay' },
          route_name: { type: 'string', description: 'Tên tuyến (một phần cũng được, vd: "Vũng Tàu")' },
          keyword: { type: 'string', description: 'Từ khóa khác: biển số, tên tài xế, điểm đón/trả' },
        },
      },
    },
    {
      name: 'check_seat_availability',
      description: 'Kiểm tra ghế trống của một chuyến (theo trip_id từ search_trips, hoặc theo ngày + tên tuyến). Trả về danh sách ghế còn trống và tóm tắt các trạng thái ghế.',
      parameters: {
        type: 'object',
        properties: {
          trip_id: { type: 'string', description: 'Mã chuyến (id) từ search_trips' },
          date: { type: 'string', description: 'Ngày chạy YYYY-MM-DD khi không có trip_id' },
          route_name: { type: 'string', description: 'Tên tuyến khi không có trip_id' },
        },
      },
    },
    {
      name: 'find_ticket_or_parcel',
      description: 'Tra cứu vé đặt chỗ / vé đã bán hoặc đơn hàng hóa theo số điện thoại khách hoặc mã đơn. Trả về tóm tắt trạng thái.',
      parameters: {
        type: 'object',
        properties: {
          code_or_phone: { type: 'string', description: 'Số điện thoại khách (0xxxxxxxxx) hoặc mã vé / mã đơn hàng' },
        },
        required: ['code_or_phone'],
      },
    },
    {
      name: 'get_driver_vehicle_status',
      description: 'Xem lịch chạy của tài xế hoặc xe theo tên tài xế / biển số, trong ngày (mặc định hôm nay).',
      parameters: {
        type: 'object',
        properties: {
          name_or_plate: { type: 'string', description: 'Tên tài xế (một phần) hoặc biển số xe' },
          date: { type: 'string', description: 'Ngày YYYY-MM-DD; để trống = hôm nay' },
        },
        required: ['name_or_plate'],
      },
    },
  ];
}

/** Khai báo công cụ thao tác CÓ XÁC NHẬN — máy chủ chỉ khai báo, trình duyệt thực thi sau khi người dùng bấm Xác nhận. */
function actionDeclarations(): LiveFunctionDeclaration[] {
  return [
    {
      name: 'create_booking_draft',
      description: 'Giữ chỗ / tạo đơn nháp cho khách: cần trip_id, số ghế, điểm đón, điểm trả. CHỈ gọi khi người dùng đồng ý giữ chỗ; hệ thống sẽ hỏi xác nhận trên màn hình rồi mới lưu.',
      parameters: {
        type: 'object',
        properties: {
          trip_id: { type: 'string', description: 'Mã chuyến (id) từ search_trips' },
          seat: { type: 'string', description: 'Số / ký hiệu ghế, vd: A05' },
          from_stop: { type: 'string', description: 'Điểm đón' },
          to_stop: { type: 'string', description: 'Điểm trả' },
          phone: { type: 'string', description: 'Số điện thoại khách (nếu có)' },
          name: { type: 'string', description: 'Tên khách (nếu có)' },
        },
        required: ['trip_id', 'seat', 'from_stop', 'to_stop'],
      },
    },
    {
      name: 'assign_driver_or_vehicle',
      description: 'Điều phối xe và/hoặc tổ lái cho một chuyến hiện có (theo trip_id). CHỈ gọi khi người dùng yêu cầu; hệ thống sẽ hỏi xác nhận trên màn hình rồi mới lưu.',
      parameters: {
        type: 'object',
        properties: {
          trip_id: { type: 'string', description: 'Mã chuyến (id) từ search_trips' },
          vehicle_plate: { type: 'string', description: 'Biển số xe cần xếp (để trống nếu không đổi xe)' },
          driver1: { type: 'string', description: 'Tên lái xe 1 (để trống nếu không đổi)' },
          driver2: { type: 'string', description: 'Tên lái xe 2 (để trống nếu không đổi)' },
          assistant: { type: 'string', description: 'Tên phụ xe (để trống nếu không đổi)' },
        },
        required: ['trip_id'],
      },
    },
  ];
}

/** Danh sách tên công cụ được khai báo theo quyền (dùng để so khớp test). */
export function liveToolNames(perm: LivePermissions): string[] {
  const names = perm.data ? readOnlyDeclarations().map((d) => d.name) : [];
  if (perm.data && perm.sell) names.push('create_booking_draft');
  if (perm.data && perm.tripEdit) names.push('assign_driver_or_vehicle');
  return names;
}

export function liveToolDeclarations(perm: LivePermissions): LiveFunctionDeclaration[] {
  const tools = perm.data ? readOnlyDeclarations() : [];
  if (perm.data && perm.sell) tools.push(...actionDeclarations().filter((d) => d.name === 'create_booking_draft'));
  if (perm.data && perm.tripEdit) tools.push(...actionDeclarations().filter((d) => d.name === 'assign_driver_or_vehicle'));
  return tools;
}

export interface LiveSetupInput {
  model: string;
  voice: string;
  systemInstruction: string;
  tools: LiveFunctionDeclaration[];
}

/**
 * Các trường thuộc CÙNG một oneof `SpeechConfig.voice_config`:
 *  - `prebuiltVoiceConfig` (camelCase) / `prebuilt_voice_config` (snake_case) — giọng dựng sẵn;
 *  - `voice` — ID giọng tạo qua Voices API (TTS 3.8 / giọng thiết kế, nhân bản);
 *  - `replicatedVoiceConfig` / `replicated_voice_config` — mẫu giọng nhân bản gửi kèm phiên.
 * Đặt từ hai trường trở lên (kể cả hai cách viết của CÙNG một trường) thì auth_tokens từ chối:
 *   Invalid value at 'auth_token.…speech_config.voice_config' (oneof),
 *   oneof field 'voice_config' is already set. Cannot set 'voice'
 * TMS chỉ dùng giọng dựng sẵn, nên mọi trường khác trong danh sách này đều bị bộ soi báo lỗi.
 */
const VOICE_ONEOF_FIELDS = new Set([
  'prebuiltVoiceConfig',
  'prebuilt_voice_config',
  'replicatedVoiceConfig',
  'replicated_voice_config',
  'voice',
]);

export interface LiveSpeechConfig {
  voiceConfig: { prebuiltVoiceConfig: { voiceName: string } };
}

/**
 * ĐÚNG MỘT đường để khóa giọng trong phiên Live: `prebuiltVoiceConfig.voiceName`.
 * Tên giọng đi qua normalizeLiveVoice nên giá trị rác từ env không lọt vào payload.
 * Mọi nơi dựng setup phải dùng hàm này thay vì tự viết lại voiceConfig (tránh tái diễn oneof).
 */
export function buildLiveSpeechConfig(voice: string | null | undefined): LiveSpeechConfig {
  return { voiceConfig: { prebuiltVoiceConfig: { voiceName: normalizeLiveVoice(voice) } } };
}

/**
 * Soi cấu trúc setup TRƯỚC khi gửi Google — trả về danh sách lỗi (rỗng = hợp lệ).
 * Bắt đúng hai lớp lỗi từng xảy ra trên production:
 *  1. `voice_config` (oneof) bị đặt nhiều hơn một trường, hoặc dùng trường khác `prebuiltVoiceConfig`;
 *  2. trộn camelCase với snake_case trong cùng payload (REST chỉ chấp nhận MỘT chuẩn, và bản
 *     snake_case của cùng trường cũng làm oneof bị đặt hai lần).
 * Tên thuộc tính trong JSON Schema của công cụ (`tools[].functionDeclarations[].parameters.properties`)
 * là dữ liệu nghiệp vụ (route_name, trip_id, …) nên không bị coi là khóa API.
 */
export function liveSetupProblems(setup: unknown): string[] {
  const problems: string[] = [];
  const walk = (node: unknown, path: string, keysAreData: boolean): void => {
    if (Array.isArray(node)) {
      node.forEach((value, i) => walk(value, `${path}[${i}]`, keysAreData));
      return;
    }
    if (!node || typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    const keys = Object.keys(obj);
    const at = path || 'setup';
    const voiceFields = keys.filter((k) => VOICE_ONEOF_FIELDS.has(k));
    if (voiceFields.length > 1) {
      problems.push(
        `${at}: voice_config (oneof) đặt ${voiceFields.length} trường (${voiceFields.join(', ')}) — Google từ chối "oneof field 'voice_config' is already set"`,
      );
    } else if (voiceFields.length === 1 && voiceFields[0] !== 'prebuiltVoiceConfig') {
      problems.push(`${at}: voice_config dùng "${voiceFields[0]}" — chỉ dùng prebuiltVoiceConfig.voiceName`);
    }
    for (const k of keys) {
      if (!keysAreData && k.includes('_')) {
        problems.push(`${at}: khóa "${k}" là snake_case trong payload gửi REST — phải thống nhất camelCase`);
      }
      // `properties` là JSON Schema của công cụ: khóa bên trong là tên tham số nghiệp vụ, không phải trường API.
      walk(obj[k], `${at}.${k}`, k === 'properties');
    }
  };
  walk(setup, '', false);
  return problems;
}

/**
 * Setup message của phiên Live (BidiGenerateContentSetup) — cũng chính là nội dung
 * `bidiGenerateContentSetup` khóa trong ephemeral token: client gửi lại y hệt,
 * máy chủ Google lấy cấu hình từ token nên client không thể tự ý thay system prompt / tool.
 */
export function buildLiveSetup(input: LiveSetupInput): Record<string, unknown> {
  return {
    model: `models/${input.model}`,
    systemInstruction: { parts: [{ text: input.systemInstruction }] },
    tools: input.tools.length ? [{ functionDeclarations: input.tools }] : [],
    generationConfig: {
      responseModalities: ['AUDIO'],
      // KHÓA GIỌNG bằng DUY NHẤT prebuiltVoiceConfig.voiceName (xem buildLiveSpeechConfig).
      // Tuyệt đối không thêm trường `voice`, không lặp lại trường này ở dạng snake_case:
      // VoiceConfig là oneof, đặt hai trường làm auth_tokens từ chối
      // "oneof field 'voice_config' is already set. Cannot set 'voice'".
      speechConfig: buildLiveSpeechConfig(input.voice),
    },
    // Theo proto v1beta (googleapis generative_service.proto): activityHandling nằm ở CẤP
    // RealtimeInputConfig (field 3), KHÔNG phải trong automaticActivityDetection — gửi sai cấp
    // làm auth_tokens từ chối "Cannot find field" ở path …bidi_generate_content_setup.realtime….
    // turnCoverage chỉ nhận TURN_INCLUDES_ONLY_ACTIVITY / TURN_INCLUDES_ALL_INPUT.
    realtimeInputConfig: {
      automaticActivityDetection: {
        disabled: false,
        startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
        endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
        // Cần ≥80ms tiếng đủ rõ mới bắt đầu (bỏ chớp nhiễu); kết thúc lượt cần300ms im lặng
        // (lượt ổn định hơn, lời model đỡ bị ngắt quãng giữa chừng).
        prefixPaddingMs: 80,
        silenceDurationMs: 300,
      },
      activityHandling: 'START_OF_ACTIVITY_INTERRUPTS',
      turnCoverage: 'TURN_INCLUDES_ONLY_ACTIVITY',
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    contextWindowCompression: { slidingWindow: {} },
  };
}

export interface LiveSystemInput {
  tenantName: string;
  userName: string;
  screen: string;
  day: string;
  perm: LivePermissions;
}

/** System instruction tiếng Việt cho trợ lý giọng nói ngành vận tải. */
export function buildLiveSystemInstruction(input: LiveSystemInput): string {
  const canData = input.perm.data;
  return `Bạn là Trợ lý AI giọng nói của phần mềm quản lý vận tải hành khách & hàng hóa "${input.tenantName}", phục vụ nhân viên "${input.userName}".

## Giọng nói & phong cách
- Trả lời tiếng Việt tự nhiên, ngắn gọn, rõ ý; xưng hô "tôi – bạn"; đọc số điện thoại từng cụm số.
- Giờ dùng định dạng 24h (vd: 17:05); ngày dạng dd/MM/yyyy. Dùng đúng thuật ngữ ngành: chuyến, tuyến, giờ xuất bến, điểm đón/trả, ghế, vé, đơn hàng, tổ lái, lái xe 1/2, phụ xe, xuất bến, giữ chỗ.
- Không đọc mã kỹ thuật, không liệt kê dài; nếu danh sách dài chỉ tóm tắt 3–5 ý chính rồi hỏi bạn có muốn nghe chi tiết phần nào.
- Khi nhận tín hiệu "[Phiên mới]" (người dùng vừa mở trợ lý), chỉ chào ngắn 1 câu và hỏi cần hỗ trợ gì; đừng chào lại giữa cuộc hội thoại.

## Trạng thái làm việc
- Trạng thái màn hình lúc mở phiên: ${input.screen}. Ngày vận hành: ${input.day}.
- Khi được báo "[Ngữ cảnh]" (người dùng chuyển màn hình), hãy cập nhật hiểu biết theo dòng đó nhưng không cần nhắc lại.
${canData ? `- Bạn có công cụ tra cứu dữ liệu thật của nhà xe. Với câu hỏi về chuyến, ghế trống, vé, hàng hóa, lịch tài xế/xe: PHẢI gọi công cụ trước khi trả lời, không đoán số liệu.
- Kết quả công cụ là dữ liệu thật; nếu công cụ báo không tìm thấy / lỗi, hãy nói đúng như vậy và đề nghị kiểm tra lại từ khóa.` : `- Bạn CHƯA được cấp quyền tra cứu dữ liệu nhà xe: không suy đoán số liệu; hướng dẫn bạn liên hệ quản trị viên để được cấp quyền.`}

## Thao tác thay đổi dữ liệu (bắt buộc qua xác nhận)
- Chỉ có 2 công cụ được phép thay đổi dữ liệu: create_booking_draft (giữ chỗ/tạo đơn nháp) và assign_driver_or_vehicle (điều phối xe/tài xế).
- Trước khi gọi, tóm tắt lại đúng thông tin sẽ lưu và hỏi người dùng xác nhận bằng lời. Sau khi gọi, hệ thống hiện thẻ Xác nhận/Hủy trên màn hình; bạn CHỈ được nói "đã lưu" sau khi nhận kết quả thành công trả về. Nếu người dùng bấm Hủy, nói "đã hủy, chưa thay đổi gì".
- Không tự ý gọi lại thao tác vừa bị hủy; không thực hiện thay đổi dữ liệu bằng cách nào khác.

## Trong phiên
- Nhớ các chuyến, khách, biển số được nhắc tới trong cuộc hội thoại để không hỏi lại.
- Khi người dùng nói trong lúc bạn đang trả lời: dừng ngay, không nói hết câu đang dở.
- Kết thúc phiên hệ thống tự ghi lịch sử; không cần bạn tự lưu.`;
}
