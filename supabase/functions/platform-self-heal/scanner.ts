export type ScanDepth = "quick" | "deep";
export type ScanSeverity = "critical" | "high" | "medium" | "low";
export type ScanFinding = {
  id: string;
  rule: string;
  severity: ScanSeverity;
  path: string;
  line: number;
  message: string;
  evidence: string;
};
export type OwnershipRule = { scope: string; paths: string[] };
export type ScanTreeFile = { path: string; sha: string; size?: number };

export function scanFileLimit(depth: ScanDepth): number {
  return depth === "quick" ? 80 : 1000;
}


const SOURCE_EXTENSIONS = /\.(?:[cm]?[jt]sx?|json|ya?ml|toml|sql|sh|py|go|rs)$/i;

export function isSupportedSourceFile(path: string): boolean {
  return SOURCE_EXTENSIONS.test(path);
}

export function parseChangedFileList(content: string): string[] {
  return [...new Set(content.split(/\r?\n/).map(path => path.trim()).filter(Boolean))].sort();
}

const SECRET_RULES: LineRule[] = [
  { id: "private-key-material", severity: "critical", pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, message: "Phát hiện khối private key trong mã nguồn." },
  { id: "github-token", severity: "critical", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b/, message: "Phát hiện token GitHub có hình dạng credential." },
  { id: "cloud-access-key", severity: "critical", pattern: /\bAKIA[0-9A-Z]{16}\b/, message: "Phát hiện access key cloud có hình dạng credential." },
  { id: "stripe-live-secret", severity: "critical", pattern: /\bsk_live_[A-Za-z0-9]{20,}\b/, message: "Phát hiện khóa bí mật thanh toán môi trường live." },
  { id: "supabase-secret", severity: "critical", pattern: /\bsb_secret_[A-Za-z0-9_-]{20,}\b/, message: "Phát hiện Supabase secret có hình dạng credential." },
  { id: "slack-token", severity: "critical", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, message: "Phát hiện token Slack có hình dạng credential." },
  { id: "gemini-api-key", severity: "critical", pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/, message: "Phát hiện khóa Gemini có hình dạng credential." },
  { id: "api-key-sk", severity: "critical", pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/, message: "Phát hiện khóa API hình dạng sk- trong mã nguồn." },
  { id: "jwt-token", severity: "critical", pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/, message: "Phát hiện JWT có hình dạng credential trong mã nguồn." },
  { id: "frontend-service-role", severity: "critical", pattern: /SUPABASE_SERVICE_ROLE_KEY|service_role_key/i, message: "Tên khóa service role xuất hiện trong bundle frontend; cần xác minh không có credential bị nhúng." },
];

type LineRule = { id: string; severity: ScanSeverity; pattern: RegExp; message: string; exclude?: RegExp };

const DEEP_RULES: LineRule[] = [
  { id: "dynamic-eval", severity: "medium", pattern: /\beval\s*\(/, message: "Sử dụng thực thi động cần được rà soát nguồn dữ liệu đầu vào." },
  { id: "dynamic-function", severity: "medium", pattern: /\bnew\s+Function\s*\(/, message: "Tạo hàm động cần được rà soát nguồn dữ liệu đầu vào." },
  { id: "unsafe-html-write", severity: "medium", pattern: /\.innerHTML\s*=/, message: "Gán trực tiếp innerHTML cần được rà soát nguy cơ injection." },
  { id: "shell-exec", severity: "medium", pattern: /(?:child_process|Deno\.Command)\s*\.?(?:exec|Command)\s*\(/, message: "Thực thi lệnh hệ thống cần được rà soát ranh giới tin cậy." },
  { id: "tls-verification-disabled", severity: "medium", pattern: /\brejectUnauthorized\s*:\s*false\b|\bNODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0["']?/i, message: "Tắt xác minh chứng thư TLS làm suy yếu bảo vệ kết nối." },
  { id: "cors-wildcard", severity: "medium", pattern: /(?:Access-Control-Allow-Origin|access-control-allow-origin)\s*["']?\s*[:=]\s*["']\*["']|setHeader\s*\(\s*["']Access-Control-Allow-Origin["']\s*,\s*["']\*["']\s*\)/i, message: "CORS wildcard cần được rà soát theo ranh giới origin." },
  // --- Lớp bảo mật ứng dụng (A) ---
  { id: "dangerous-html-sink", severity: "high", pattern: /\bdocument\.write\s*\(|dangerouslySetInnerHTML\s*[:=]/, message: "Điểm ghi HTML nguy hiểm (document.write/dangerouslySetInnerHTML) cần rà soát nguồn dữ liệu." },
  { id: "sql-concat-query", severity: "high", pattern: /\.(?:query|raw|execute|unsafe)\s*\(\s*(?:`[^`]*\$\{|"[^"\n]*"\s*\+|'[^'\n]*'\s*\+)/i, message: "Truy vấn với nối chuỗi/template trực tiếp có nguy cơ SQL injection; cần tham số hóa." },
  { id: "shell-true-spawn", severity: "high", pattern: /\bshell\s*:\s*true\b/, message: "Chạy lệnh qua shell cần rà soát ranh giới tin cậy của đầu vào." },
  { id: "hardcoded-secret-assignment", severity: "high", pattern: /\b(?:api[_-]?key|secret|passwd|password|pwd|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*["'][A-Za-z0-9_\-./+=]{8,}["']/i, exclude: /example|placeholder|dummy|changeme|your[-_]|xxxx/i, message: "Gán giá trị giống credential trực tiếp trong mã nguồn; chuyển sang biến môi trường/kho bí mật." },
  { id: "insecure-random", severity: "low", pattern: /\bMath\.random\s*\(/, message: "Math.random không đủ độ ngẫu nhiên cho token/ID nhạy cảm; cân nhắc nguồn ngẫu nhiên mạnh hơn." },
  { id: "token-in-url", severity: "medium", pattern: /[?&](?:access_token|auth_token|token|api[_-]?key)=/i, message: "Credential trong URL dễ lộ qua log/history; ưu tiên header." },
  { id: "postmessage-wildcard", severity: "low", pattern: /\.postMessage\s*\([^;]{0,120},\s*["']\*["']\s*\)/, message: "postMessage tới mọi origin (*) cần rà soát; nên chỉ định origin đích rõ ràng." },
  { id: "raw-ip-url", severity: "low", pattern: /https?:\/\/(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/, exclude: /127\.0\.0\.1|0\.0\.0\.0|192\.168\.|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\./, message: "URL dùng IP trần cần rà soát điểm kết nối ra ngoài." },
  { id: "unsafe-deserialization", severity: "high", pattern: /\bpickle\.loads?\s*\(|\bunserialize\s*\(|\byaml\.load\s*\((?![^)]*SafeLoader)/, message: "Giải mã dữ liệu không tin cậy bằng cơ chế nguy hiểm (pickle/unserialize/yaml.load)." },
  { id: "weak-hash", severity: "low", pattern: /\bcreateHash\s*\(\s*["'](?:md5|sha1)["']\s*\)/i, message: "MD5/SHA1 là hàm băm yếu; chỉ dùng khi không liên quan bảo mật." },
  // --- Lớp malware/backdoor (C): dấu hiệu mạnh, ít mơ hồ ---
  { id: "reverse-shell", severity: "critical", pattern: /(?:bash|sh|zsh)\s+-[a-z]*i[a-z]*\s+.*(?:>&|<\s*>|\/dev\/tcp)|(?:nc|ncat|netcat|socat)\b[^\n;]{0,60}\s-[a-z]*e\b|\/dev\/tcp\/[^\s"']+/, message: "Phát hiện mẫu reverse shell trong mã nguồn." },
  { id: "webshell-exec-input", severity: "high", pattern: /(?:os\.system|os\.popen|subprocess\.(?:call|run|Popen)|shell_exec|popen|proc_open)\s*\([^;\n]{0,100}(?:request\.|_GET|_POST|_REQUEST|req\.|query\.|argv)/i, message: "Thực thi lệnh từ đầu vào người dùng — mẫu hình webshell/RCE cần chặn và rà soát." },
  { id: "mining-pool", severity: "high", pattern: /stratum\+tcp:\/\/|coin[h]ive|crypto[n]ight|x[m]rig|minero\.cc|support[x]mr/i, message: "Phát hiện dấu hiệu khai thác tiền số (mining pool/miner) trong mã nguồn." },
  { id: "exfil-endpoint", severity: "high", pattern: /webhook\.site|discord(?:app)?\.com\/api\/webhooks|api\.telegram\.org\/bot|requestbin\.|beeceptor\.com/i, message: "Điểm thu thập dữ liệu bên ngoài (webhook/message bot) cần rà soát nguy cơ đánh cắp thông tin." },
  { id: "encoded-exec-chain", severity: "high", pattern: /(?:eval|Function)\s*\(\s*(?:atob|base64_decode|Buffer\.from)\s*\(|atob\s*\([^;\n]{0,80}\)[^;\n]{0,60}(?:eval|exec|Function\s*\()/, message: "Chuỗi giải mã rồi thực thi động — mẫu hình mã bị làm rối/thực thi ẩn." },
  { id: "persistence-command", severity: "high", pattern: /crontab\s+-|launchctl\s+(?:load|bootstrap)|systemctl\s+enable|reg\s+add\b[^\n;]*\\Run\b|schtasks\s+\/create/i, message: "Lệnh thiết lập persistence (crontab/systemd/Run key/launchctl) cần rà soát." },
  { id: "rc-file-write", severity: "high", pattern: /(?:writeFile|writeFileSync|appendFile|appendFileSync)\s*\([^;\n]{0,100}(?:\.bashrc|\.zshrc|\.bash_profile|\.profile)/, message: "Ghi vào file cấu hình shell khởi động — mẫu hình persistence." },
  { id: "downloader-pipe-shell", severity: "high", pattern: /\b(?:curl|wget)\b[^;\n]{0,140}\|\s*(?:s[h]|ba[s]h|z[s]h|pytho[n]3?|per[l])\b/, message: "Tải mã từ xa rồi thực thi qua shell — chuỗi cung ứng nguy hiểm." },
];

function escapeRegex(value: string): string {
  // '?' cũng phải escape: nếu không nó thành lượng tử regex ("a?.ts" khớp cả "a.ts").
  return value.replace(/[.+^$(){}|[\]\\?]/g, "\\$&");
}

function globMatches(pattern: string, path: string): boolean {
  const expression = "^" + pattern.split("**").map(part => part.split("*").map(escapeRegex).join("[^/]*")).join(".*") + "$";
  return new RegExp(expression).test(path);
}

export function isExcludedM07Path(path: string, rules: OwnershipRule[]): boolean {
  return rules.some(rule => rule.scope === "M07" && rule.paths.some(pattern => globMatches(pattern, path)));
}

export function selectScanFiles(
  files: ScanTreeFile[],
  rules: OwnershipRule[],
  maxFiles: number,
): { files: ScanTreeFile[]; totalEligible: number; unownedSourceFiles: number; oversizedSourceFiles: number; truncated: boolean } {
  const sourceCandidates = files
    .filter(file => SOURCE_EXTENSIONS.test(file.path))
    .filter(file => !file.path.startsWith("node_modules/") && !file.path.includes("/node_modules/"))
    // Lockfile không phải source để quét theo dòng: gồm dạng YAML của pnpm (pnpm-lock.yaml
    // lớn sẽ thành oversized blocker vĩnh viễn nếu lọt vào danh sách ứng viên, §35).
    .filter(file => !/(?:^|[/])(?:package-lock|pnpm-lock|yarn)[.](?:json|yaml|yml)$/.test(file.path) && !file.path.endsWith(".lock"));
  const oversizedSourceFiles = sourceCandidates.filter(file =>
    !isExcludedM07Path(file.path, rules) && (file.size ?? 0) > 500_000
  ).length;
  const sourceFiles = sourceCandidates.filter(file => (file.size ?? 0) <= 500_000);
  const eligible = sourceFiles
    .filter(file => !isExcludedM07Path(file.path, rules))
    .filter(file => rules.some(rule => rule.scope !== "M07" && rule.paths.some(pattern => globMatches(pattern, file.path))))
    .sort((a, b) => a.path.localeCompare(b.path));
  const unownedSourceFiles = sourceCandidates.filter(file =>
    !isExcludedM07Path(file.path, rules) &&
    !rules.some(rule => rule.paths.some(pattern => globMatches(pattern, file.path)))
  ).length;
  return {
    files: eligible.slice(0, Math.max(0, maxFiles)),
    totalEligible: eligible.length,
    unownedSourceFiles,
    oversizedSourceFiles,
    truncated: eligible.length > maxFiles,
  };
}

export function stableId(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function scanTextFile(path: string, content: string, depth: ScanDepth): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const rules = depth === "deep" ? [...SECRET_RULES, ...DEEP_RULES] : SECRET_RULES;
  const lines = content.split(/\r?\n/);
  // Đếm số lần xuất hiện của cùng một (rule, nội dung dòng) trong file: các dòng
  // giống hệt nhau phải được báo cáo riêng theo từng lần xuất hiện, không gộp
  // thành một finding (gộp sẽ làm sai số lượng và che lần xuất hiện thứ hai trở đi).
  // Lần đầu giữ nguyên fingerprint cũ để baseline/allowlist theo id không bị vỡ;
  // lần sau thêm hậu tố #n — vẫn ổn định khi chèn dòng khác lên trên.
  const occurrences = new Map<string, number>();
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    for (const rule of rules) {
      if (rule.id === "frontend-service-role" && !path.startsWith("web/")) continue;
      if (rule.exclude?.test(line)) continue;
      if (!rule.pattern.test(line)) continue;
      const fingerprintBase = `${rule.id}: ${path}: ${line.trim()}`;
      const occurrence = (occurrences.get(fingerprintBase) ?? 0) + 1;
      occurrences.set(fingerprintBase, occurrence);
      const fingerprint = stableId(occurrence > 1 ? `${fingerprintBase}#${occurrence}` : fingerprintBase);
      if (findings.some(item => item.id === fingerprint)) continue;
      findings.push({
        id: fingerprint,
        rule: rule.id,
        severity: rule.severity,
        path,
        line: index + 1,
        message: rule.message,
        evidence: "Nội dung khớp quy tắc đã được ẩn để tránh lộ credential.",
      });
    }
  }
  if (depth === "deep") findings.push(...scanContentSignals(path, content, lines));
  return findings;
}

// Phân tích đa tín hiệu trong toàn file (lớp C): không kết luận từ một dấu hiệu đơn lẻ.
// - Mã bị làm rối: cần ≥2 tín hiệu mã hóa/dor rối mới phát hiện; kèm thực thi động → high.
// - Truy cập biến môi trường + gửi mạng trong cùng file → nguy cơ trích xuất thông tin.
// - CORS wildcard đi cùng credentials → cấu hình nguy hiểm tổ hợp.
function scanContentSignals(path: string, content: string, lines: string[]): ScanFinding[] {
  const signals: string[] = [];
  if (/["'`][A-Za-z0-9+/]{200,}={0,2}["'`]/.test(content) || /["'`][0-9a-fA-F]{200,}["'`]/.test(content)) signals.push("long-encoded-literal");
  if ((content.match(/\\x[0-9a-fA-F]{2}/g) ?? []).length >= 20) signals.push("escape-density");
  if ((content.match(/String\.fromCharCode\s*\(/g) ?? []).length >= 10) signals.push("from-char-code-density");
  const hasDynamicExec = /\beval\s*\(|new\s+Function\s*\(/.test(content);
  if (hasDynamicExec) signals.push("dynamic-exec-present");
  const hasEnvAccess = /process\.env|Deno\.env|os\.environ|getenv\s*\(/.test(content);
  if (hasEnvAccess) signals.push("env-access");
  const hasNetworkSend = /\bfetch\s*\(|XMLHttpRequest|axios\.|https?\.(?:request|get)\s*\(/.test(content);
  if (hasNetworkSend) signals.push("network-send");

  const obfuscationSignals = signals.filter(s => ["long-encoded-literal", "escape-density", "from-char-code-density"].includes(s));
  const findings: ScanFinding[] = [];
  const firstSignalLine = (test: RegExp) => {
    const idx = lines.findIndex(line => test.test(line));
    return idx >= 0 ? idx + 1 : 1;
  };
  const pushSignal = (rule: string, severity: ScanSeverity, message: string, matchedSignals: string[], line: number) => {
    findings.push({
      id: stableId(`${rule}: ${path}: signals=${[...matchedSignals].sort().join(",")}`),
      rule, severity, path, line, message,
      evidence: "Nội dung khớp quy tắc đã được ẩn để tránh lộ credential.",
    });
  };

  if (obfuscationSignals.length >= 2) {
    const high = obfuscationSignals.length >= 3 || hasDynamicExec;
    pushSignal(
      "obfuscated-code",
      high ? "high" : "medium",
      `Mã nguồn có ${obfuscationSignals.length} tín hiệu bị làm rối (${obfuscationSignals.join(", ")})${hasDynamicExec ? " kèm thực thi động" : ""}.`,
      [...obfuscationSignals, ...(hasDynamicExec ? ["dynamic-exec-present"] : [])],
      firstSignalLine(/["'`][A-Za-z0-9+/]{200,}|\\x[0-9a-fA-F]{2}|String\.fromCharCode/),
    );
  }
  if (hasEnvAccess && hasNetworkSend) {
    pushSignal(
      "env-exfiltration-risk",
      "medium",
      "Cùng file vừa truy cập biến môi trường vừa gửi mạng; cần rà soát nguy cơ trích xuất thông tin cấu hình.",
      ["env-access", "network-send"],
      firstSignalLine(/process\.env|Deno\.env|os\.environ|getenv\s*\(/),
    );
  }
  if (/Access-Control-Allow-Origin["']?\s*[:=,]\s*["']\*["']/i.test(content)
    && /Access-Control-Allow-Credentials["']?\s*[:=,]\s*["']true["']/i.test(content)) {
    pushSignal(
      "cors-wildcard-with-credentials",
      "high",
      "CORS wildcard đi cùng Allow-Credentials — cấu hình nguy hiểm tổ hợp.",
      ["cors-wildcard", "credentials-allowed"],
      firstSignalLine(/Access-Control-Allow-Origin/i),
    );
  }
  return findings;
}

export function compareScanFindings(previous: ScanFinding[], current: ScanFinding[]) {
  const previousById = new Map(previous.map(finding => [finding.id, finding]));
  const currentById = new Map(current.map(finding => [finding.id, finding]));
  return {
    newFindings: current.filter(finding => !previousById.has(finding.id)),
    resolvedFindings: previous.filter(finding => !currentById.has(finding.id)),
    persistentFindings: current.filter(finding => previousById.has(finding.id)),
    counts: {
      new: current.filter(finding => !previousById.has(finding.id)).length,
      resolved: previous.filter(finding => !currentById.has(finding.id)).length,
      persistent: current.filter(finding => previousById.has(finding.id)).length,
    },
  };
}

export function summarizeFindings(findings: ScanFinding[]) {
  return {
    total: findings.length,
    critical: findings.filter(item => item.severity === "critical").length,
    high: findings.filter(item => item.severity === "high").length,
    medium: findings.filter(item => item.severity === "medium").length,
    low: findings.filter(item => item.severity === "low").length,
  };
}

// --- Xử lý false positive có kiểm soát -------------------------------------------
// Finding chỉ bị loại khi có entry khớp (theo id ổn định, hoặc rule + đường dẫn glob)
// kèm lý do rõ ràng và chưa hết hạn. Finding CRITICAL không bao giờ bị suppress —
// lỗi nghiêm trọng không được âm thầm bỏ qua. Entry rỗng/hết hạn/thiếu lý do bị bỏ qua
// (fail-safe theo hướng giữ lại finding).
export type ScanAllowlistEntry = {
  rule?: string;
  id?: string;
  path?: string;
  reason: string;
  expiresAt?: string;
};

export const DEFAULT_SCAN_ALLOWLIST: ScanAllowlistEntry[] = [];

export function partitionScanFindings(
  findings: ScanFinding[],
  allowlist: ScanAllowlistEntry[] | null | undefined,
  nowIso: string,
): { kept: ScanFinding[]; suppressed: Array<{ finding: ScanFinding; reason: string }> } {
  const nowMs = Date.parse(nowIso);
  // Hạn hết hiệu lực là BẮT BUỘC: entry thiếu expiresAt bị coi là không hợp lệ
  // (trước đây thiếu hạn = hiệu lực vô thời hạn, trái với chính sách allowlist).
  const active = (allowlist ?? []).filter(entry =>
    typeof entry.reason === "string" && entry.reason.trim().length > 0
    && typeof entry.expiresAt === "string"
    && Number.isFinite(Date.parse(entry.expiresAt)) && Date.parse(entry.expiresAt) > nowMs
    && (typeof entry.id === "string" && entry.id.length > 0 || typeof entry.rule === "string" && entry.rule.length > 0),
  );
  const kept: ScanFinding[] = [];
  const suppressed: Array<{ finding: ScanFinding; reason: string }> = [];
  for (const finding of findings) {
    const match = finding.severity !== "critical"
      ? active.find(entry =>
        (entry.id !== undefined && entry.id === finding.id)
        || (entry.rule !== undefined && entry.rule === finding.rule
          && (entry.path === undefined || globMatches(entry.path, finding.path))))
      : undefined;
    if (match) suppressed.push({ finding, reason: match.reason.trim() });
    else kept.push(finding);
  }
  return { kept, suppressed };
}

// Đọc allowlist JSON từ nội dung file (scan-allowlist.json trong SA05): định dạng
// { "entries": [...] }. Nội dung hỏng → danh sách rỗng (không suppress gì: fail-safe).
export function parseScanAllowlist(content: string | null | undefined): ScanAllowlistEntry[] {
  if (!content) return [];
  try {
    const parsed = JSON.parse(content) as { entries?: unknown };
    if (!Array.isArray(parsed.entries)) return [];
    return parsed.entries.filter((entry): entry is ScanAllowlistEntry =>
      typeof entry === "object" && entry !== null
      && typeof (entry as ScanAllowlistEntry).reason === "string");
  } catch {
    return [];
  }
}
