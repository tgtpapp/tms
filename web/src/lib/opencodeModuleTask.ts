// Pure helpers for the SA05 "Giao việc cho OpenCode" form.
// Client-side validation gives early feedback only; the Edge Function
// (supabase/functions/platform-self-heal/module-task.ts) re-validates.
// Keep the M01–M10/SYSTEM allowlist and limits in sync with that module.
//
// Nguồn gốc: port từ PR #574 (branch opencode/task-571), giữ nguyên pure logic;
// việc giao thật cho M01–M10/SYSTEM còn chờ workflow enforce theo scope (shared-ci #634).

export const OPENCODE_MODULE_TASK_KIND = 'opencode_module_task';
export const PROMPT_MIN_LENGTH = 10;
export const PROMPT_MAX_LENGTH = 12000;
export const SAVED_PROMPTS_STORAGE_KEY = 'sa05:opencode-prompts';
export const MAX_SAVED_PROMPTS = 5;

export type ModuleTaskDepth = 'quick' | 'deep' | 'full';
export type ModuleTaskBranchStrategy = 'new_branch';
export type OpenCodeTaskStatus = 'queued' | 'running' | 'failed' | 'blocked' | 'draft_pr_ready';

export interface ModuleTaskOption { code: string; name: string }

// Exact Vietnamese names from docs/MODULE-REGISTRY.md, plus SYSTEM.
export const MODULE_TASK_OPTIONS: readonly ModuleTaskOption[] = [
  { code: 'M01', name: 'Nhân sự' },
  { code: 'M02', name: 'Phương tiện' },
  { code: 'M03', name: 'Điều hành vận tải' },
  { code: 'M04', name: 'Kinh doanh' },
  { code: 'M05', name: 'Bảo dưỡng – nhiên liệu' },
  { code: 'M06', name: 'Văn bản – hồ sơ' },
  { code: 'M07', name: 'Quản trị hệ thống' },
  { code: 'M08', name: 'Giới thiệu nhà xe' },
  { code: 'M09', name: 'Trung tâm AI' },
  { code: 'M10', name: 'Tích hợp' },
  { code: 'SYSTEM', name: 'Hệ thống dùng chung (lỗi dùng chung/CI/tích hợp)' },
];

export const MODULE_TASK_DEPTH_OPTIONS: readonly { code: ModuleTaskDepth; label: string }[] = [
  { code: 'quick', label: 'Quét nhanh' },
  { code: 'deep', label: 'Quét sâu' },
  { code: 'full', label: 'Toàn bộ phạm vi module' },
];

export const DEFAULT_MODULE_TASK_PROMPT = [
  'Mô tả lỗi hoặc yêu cầu cần xử lý trong module đã chọn:',
  '',
  'Bằng chứng/hoàn cảnh phát hiện:',
  '',
  'File hoặc luồng nghi liên quan:',
  '',
  'Tiêu chí nghiệm thu và kiểm thử cần chạy:',
].join('\n');

export interface OpenCodeTaskFormInput {
  moduleCode: string;
  prompt: string;
  depth: string;
  branchStrategy: string;
}

export type OpenCodeTaskFormValidation =
  | { ok: true; value: { moduleCode: string; moduleName: string; prompt: string; depth: ModuleTaskDepth; branchStrategy: ModuleTaskBranchStrategy } }
  | { ok: false; error: string };

const SECRET_SHAPES = [
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /sb_secret_[A-Za-z0-9_-]{10,}/,
  /AIza[0-9A-Za-z_-]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bsk_live_[A-Za-z0-9]{20,}\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
];

export function validateOpenCodeTaskForm(input: OpenCodeTaskFormInput): OpenCodeTaskFormValidation {
  const option = MODULE_TASK_OPTIONS.find((item) => item.code === input.moduleCode);
  if (!option) {
    return { ok: false, error: 'Hãy chọn module thuộc danh sách M01–M10/SYSTEM trước khi giao việc.' };
  }
  const prompt = input.prompt.trim();
  if (prompt.length < PROMPT_MIN_LENGTH) {
    return { ok: false, error: `Prompt quá ngắn; cần ít nhất ${PROMPT_MIN_LENGTH} ký tự.` };
  }
  if (prompt.length > PROMPT_MAX_LENGTH) {
    return { ok: false, error: `Prompt quá dài; giới hạn ${PROMPT_MAX_LENGTH} ký tự mỗi lần giao việc.` };
  }
  if (prompt.includes('<!--') || prompt.includes('-->')) {
    return { ok: false, error: 'Prompt không được chứa HTML comment hoặc marker điều khiển workflow.' };
  }
  if (SECRET_SHAPES.some((pattern) => pattern.test(prompt))) {
    return { ok: false, error: 'Prompt có vẻ chứa khóa bí mật; hãy loại bỏ trước khi giao việc.' };
  }
  if (input.depth !== 'quick' && input.depth !== 'deep' && input.depth !== 'full') {
    return { ok: false, error: 'Hãy chọn độ sâu quét: quét nhanh, quét sâu hoặc toàn bộ phạm vi module.' };
  }
  if (input.branchStrategy !== 'new_branch') {
    return { ok: false, error: 'Chỉ hỗ trợ tạo nhánh riêng an toàn cho task này.' };
  }
  return {
    ok: true,
    value: {
      moduleCode: option.code,
      moduleName: option.name,
      prompt,
      depth: input.depth,
      branchStrategy: 'new_branch',
    },
  };
}

export function createModuleTaskId(): string {
  return crypto.randomUUID();
}

export function openCodeTaskStatusLabel(status: OpenCodeTaskStatus): string {
  switch (status) {
    case 'queued': return 'Đang chờ';
    case 'running': return 'Đang chạy';
    case 'failed': return 'Thất bại';
    case 'blocked': return 'Bị chặn';
    case 'draft_pr_ready': return 'Draft PR đã sẵn sàng';
  }
}

const TASK_STATUSES: readonly OpenCodeTaskStatus[] = [
  'queued', 'running', 'failed', 'blocked', 'draft_pr_ready',
];

export function mapOpenCodeTaskStatus(
  runStatus: string,
  details: Record<string, unknown> | null | undefined,
): OpenCodeTaskStatus {
  // A persisted URL is staleable; the server verifies live GitHub state first.
  if (runStatus === 'cancelled') return 'blocked';
  const recorded = details?.module_task_status;
  if (typeof recorded === 'string' && recorded !== 'draft_pr_ready' && (TASK_STATUSES as readonly string[]).includes(recorded)) {
    return recorded as OpenCodeTaskStatus;
  }
  switch (runStatus) {
    case 'queued':
    case 'dispatching': return 'queued';
    case 'running': return 'running';
    case 'failure': return 'failed';
    case 'cancelled': return 'blocked';
    case 'success': return 'blocked';
    default: return 'queued';
  }
}

export interface ModuleRunDetails {
  moduleCode: string;
  moduleName: string;
  depth: string;
  prompt: string;
  issueNumber: number | null;
  issueUrl: string | null;
  draftPrUrl: string | null;
  error: string | null;
}

function textOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function readModuleRunDetails(details: Record<string, unknown> | null | undefined): ModuleRunDetails {
  const issueUrl = textOrEmpty(details?.issue_url) || null;
  const draftPrUrl = textOrEmpty(details?.draft_pr_url) || null;
  return {
    moduleCode: textOrEmpty(details?.module_code),
    moduleName: textOrEmpty(details?.module_name),
    depth: textOrEmpty(details?.depth),
    prompt: textOrEmpty(details?.prompt),
    issueNumber: typeof details?.issue_number === 'number' ? details.issue_number : null,
    issueUrl,
    draftPrUrl,
    error: textOrEmpty(details?.error) || null,
  };
}

// Saved prompts stay in this browser only (localStorage); never sent anywhere
// except as the prompt of a task the admin explicitly submits.
export function normalizeSavedPrompts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const prompt = item.trim();
    if (!prompt || seen.has(prompt)) continue;
    seen.add(prompt);
    result.push(prompt);
    if (result.length >= MAX_SAVED_PROMPTS) break;
  }
  return result;
}

export function addSavedPrompt(list: readonly string[], prompt: string): string[] {
  const normalized = normalizeSavedPrompts([prompt.trim(), ...list]);
  return normalized;
}
